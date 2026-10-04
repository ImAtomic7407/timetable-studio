import threading
import time
from typing import List, Dict, Any
from ortools.sat.python import cp_model
from .models import (
    SolverInputV2, SolverOutputV2, SolverPlacement, RuleBreakdown
)
from .build import build_base_model
from .rules import apply_rule
from .objective import build_objective


class _LastBetter(cp_model.CpSolverSolutionCallback):
    """Remembers when the last better week turned up."""

    def __init__(self):
        super().__init__()
        self.at = None

    def on_solution_callback(self):
        self.at = time.monotonic()


def _solve_until_stalled(solver: cp_model.CpSolver, model: cp_model.CpModel, stall: float):
    """Solve, but stop once `stall` seconds pass without a better week.

    Some rules (a teacher's mixed day) leave a gap the search can never prove
    closed, so without this it would always run to the time limit even when
    the answer stopped improving long before.
    """
    if stall <= 0:
        return solver.Solve(model)
    seen = _LastBetter()
    done = threading.Event()

    def watch():
        while not done.wait(0.5):
            if seen.at is not None and time.monotonic() - seen.at > stall:
                solver.stop_search()
                return

    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    try:
        return solver.Solve(model, seen)
    finally:
        done.set()
        watcher.join()

def pre_check(data: SolverInputV2) -> List[str]:
    diagnostics = []
    
    # 1. Section slots vs class period demands
    sec_slot_counts = {s.id: len(s.slotIds) for s in data.sections}
    sec_demands: Dict[str, int] = {}
    for c in data.classes:
        sec_demands[c.sectionId] = sec_demands.get(c.sectionId, 0) + c.periods

    for sec_id, demand in sec_demands.items():
        avail = sec_slot_counts.get(sec_id, 0)
        if demand > avail:
            diagnostics.append(f"Section {sec_id} needs {demand} periods but has only {avail} slots")

    # 2. Teacher weekly caps
    teacher_demands: Dict[str, int] = {}
    for c in data.classes:
        if c.teacherId:
            teacher_demands[c.teacherId] = teacher_demands.get(c.teacherId, 0) + c.periods

    for t in data.teachers:
        if t.pool:
            continue
        demand = teacher_demands.get(t.id, 0)
        if demand > t.maxPerWeek:
            diagnostics.append(f"Teacher {t.id} needs {demand} periods but maxPerWeek is {t.maxPerWeek}")

    # 3. Lab room capacity vs demand
    lab_rooms = [r for r in data.rooms if r.kind == "lab"]
    total_lab_slots = len(lab_rooms) * len(data.slots)
    lab_demand = sum(c.periods for c in data.classes if c.kind == "lab" or c.roomKind == "lab")
    if lab_demand > total_lab_slots:
        diagnostics.append(f"Total lab demand is {lab_demand} periods but available lab slots capacity is {total_lab_slots}")

    return diagnostics

def solve_v2(data: SolverInputV2) -> SolverOutputV2:
    start_time = time.time()

    # Run Python pre-check
    diags = pre_check(data)
    # Check if any rule at weight 100 caused precheck failure
    rule_weights = {r.id: r.weight for r in data.rules}
    if diags and (rule_weights.get("required-classes", 100) >= 100 or rule_weights.get("teacher-weekly-load", 85) >= 100):
        return SolverOutputV2(
            outcome="INFEASIBLE",
            placements=[],
            score=None,
            breakdown=[],
            hardRulesBroken=len(diags),
            diagnostics=diags,
            seconds=round(time.time() - start_time, 2),
        )

    ctx = build_base_model(data)

    # Apply rules
    for r in data.rules:
        apply_rule(ctx, r.id, r.weight, r.params)

    # Build objective
    build_objective(ctx)

    # Solve
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(data.timeLimitSeconds)
    solver.parameters.num_workers = max(1, int(data.workers))
    solver.parameters.random_seed = int(data.seed)

    status = _solve_until_stalled(solver, ctx.model, float(data.stallSeconds))
    elapsed = round(time.time() - start_time, 2)

    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        outcome = "OPTIMAL" if status == cp_model.OPTIMAL else "FEASIBLE"
        placements: List[SolverPlacement] = []

        for c in data.classes:
            sec = ctx.section_by_id.get(c.sectionId)
            if not sec:
                continue
            for s_id in sec.slotIds:
                if (c.id, s_id) in ctx.x and solver.Value(ctx.x[(c.id, s_id)]) == 1:
                    assigned_room = c.roomId
                    if c.kind == "lab" or c.roomKind == "lab":
                        for r in ctx.lab_rooms:
                            if (c.id, s_id, r.id) in ctx.y and solver.Value(ctx.y[(c.id, s_id, r.id)]) == 1:
                                assigned_room = r.id
                                break

                    placements.append(
                        SolverPlacement(
                            sectionId=c.sectionId,
                            slotId=s_id,
                            subjectId=c.subjectId,
                            teacherId=c.teacherId,
                            roomId=assigned_room,
                        )
                    )

        # Compute objective breakdown
        breakdown: List[RuleBreakdown] = []
        for expr, weight, rule_id, scale in ctx.objective_terms:
            val = solver.Value(expr)
            if val > 0:
                scale_val = max(float(scale), 1.0)
                pen = round(weight * (1000.0 * val / scale_val), 1)
                breakdown.append(
                    RuleBreakdown(
                        ruleId=rule_id,
                        weight=weight,
                        penalty=pen,
                        count=val,
                    )
                )

        all_diags = list(diags) + ctx.diagnostics
        rule_map = {r.id: r for r in data.rules}

        if "teacher-weekly-load" in rule_map and rule_map["teacher-weekly-load"].weight > 0:
            rw = rule_map["teacher-weekly-load"]
            violations = 0
            for t in data.teachers:
                if t.pool:
                    continue
                assigned = sum(c.periods for c in data.classes if c.teacherId == t.id)
                if assigned > t.maxPerWeek:
                    violations += (assigned - t.maxPerWeek)
            scale_val = float(len(data.teachers))
            pen = round(rw.weight * (1000.0 * violations / max(scale_val, 1.0)), 1)
            breakdown.append(RuleBreakdown(ruleId="teacher-weekly-load", weight=rw.weight, penalty=pen, count=violations))
            all_diags.append("Rule 'teacher-weekly-load' is determined by batch teacher assignments; assignments fix total weekly periods.")

        if "teacher-load-fairness" in rule_map and rule_map["teacher-load-fairness"].weight > 0:
            rw = rule_map["teacher-load-fairness"]
            spread_param = int(rw.params.get("spread", 5))
            loads = [sum(c.periods for c in data.classes if c.teacherId == t.id) for t in data.teachers if not t.pool]
            violations = 0
            if loads:
                avg = sum(loads) / len(loads)
                violations = sum(1 for l in loads if l - avg > spread_param)
            scale_val = float(len(data.teachers))
            pen = round(rw.weight * (1000.0 * violations / max(scale_val, 1.0)), 1)
            breakdown.append(RuleBreakdown(ruleId="teacher-load-fairness", weight=rw.weight, penalty=pen, count=violations))
            all_diags.append("Rule 'teacher-load-fairness' is determined by batch teacher assignments.")

        if "free-period-fairness" in rule_map and rule_map["free-period-fairness"].weight > 0:
            rw = rule_map["free-period-fairness"]
            spread_param = int(rw.params.get("spread", 3))
            sec_free = {sec.id: len(sec.slotIds) - sum(c.periods for c in data.classes if c.sectionId == sec.id) for sec in data.sections}
            max_free = max(sec_free.values()) if sec_free else 0
            min_free = min(sec_free.values()) if sec_free else 0
            violations = max(0, (max_free - min_free) - spread_param)
            scale_val = float(len(data.sections))
            pen = round(rw.weight * (1000.0 * violations / max(scale_val, 1.0)), 1)
            breakdown.append(RuleBreakdown(ruleId="free-period-fairness", weight=rw.weight, penalty=pen, count=violations))
            all_diags.append("Rule 'free-period-fairness' is determined by section slot allocations.")

        score = solver.ObjectiveValue() if ctx.objective_terms else 0.0

        return SolverOutputV2(
            outcome=outcome,
            placements=placements,
            score=score,
            breakdown=breakdown,
            hardRulesBroken=0,
            diagnostics=all_diags,
            seconds=elapsed,
        )

    elif status == cp_model.INFEASIBLE:
        return SolverOutputV2(
            outcome="INFEASIBLE",
            placements=[],
            score=None,
            breakdown=[],
            hardRulesBroken=1,
            diagnostics=diags or ["The rules set to 100 cannot all be met at once — lower one of them, or change the setup"],
            seconds=elapsed,
        )
    else:
        return SolverOutputV2(
            outcome="UNKNOWN",
            placements=[],
            score=None,
            breakdown=[],
            hardRulesBroken=0,
            diagnostics=["3 minutes ran out before any week was found — lower a rule set to 100 or ease the setup"],
            seconds=elapsed,
        )
