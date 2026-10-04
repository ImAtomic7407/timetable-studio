from typing import Dict, Any, List
from ortools.sat.python import cp_model
from ..build import ModelBuildContext
from ..models import SolverTeacher, SolverClass

def apply_teacher_clash(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    # For each non-pool teacher and each slot
    all_slot_ids = {s.i for s in ctx.data.slots}
    
    for t in ctx.data.teachers:
        if t.pool:
            continue
        # Classes taught by this teacher
        t_classes = [c for c in ctx.data.classes if c.teacherId == t.id]
        if len(t_classes) <= 1:
            continue
            
        for slot_id in all_slot_ids:
            # Active variables for this teacher at this slot
            active_vars = [ctx.x[(c.id, slot_id)] for c in t_classes if (c.id, slot_id) in ctx.x]
            if len(active_vars) <= 1:
                continue
                
            if weight >= 100:
                model.Add(sum(active_vars) <= 1)
            else:
                # Soft penalty for clash
                clash_var = model.NewIntVar(0, len(active_vars), f"clash_{t.id}_{slot_id}")
                model.Add(clash_var >= sum(active_vars) - 1)
                scale = len(all_slot_ids)
                ctx.objective_terms.append((clash_var, weight, "teacher-clash", scale))

def apply_room_clash(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    all_slot_ids = {s.i for s in ctx.data.slots}
    
    # Theory rooms with pinned roomId
    non_shared_rooms = [r for r in ctx.data.rooms if not r.shared and r.kind != "lab"]
    for r in non_shared_rooms:
        r_classes = [c for c in ctx.data.classes if c.roomId == r.id]
        if len(r_classes) <= 1:
            continue
            
        for slot_id in all_slot_ids:
            active_vars = [ctx.x[(c.id, slot_id)] for c in r_classes if (c.id, slot_id) in ctx.x]
            if len(active_vars) <= 1:
                continue
                
            if weight >= 100:
                model.Add(sum(active_vars) <= 1)
            else:
                clash_var = model.NewIntVar(0, len(active_vars), f"r_clash_{r.id}_{slot_id}")
                model.Add(clash_var >= sum(active_vars) - 1)
                scale = len(all_slot_ids)
                ctx.objective_terms.append((clash_var, weight, "room-clash", scale))

def apply_teacher_unavailable(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    for t in ctx.data.teachers:
        if t.pool or not t.unavailableSlotIds:
            continue
        t_classes = [c for c in ctx.data.classes if c.teacherId == t.id]
        for slot_id in t.unavailableSlotIds:
            for c in t_classes:
                if (c.id, slot_id) in ctx.x:
                    model.Add(ctx.x[(c.id, slot_id)] == 0)

def apply_teacher_daily_load(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    # Group slots by day
    slots_by_day: Dict[str, List[int]] = {}
    for s in ctx.data.slots:
        slots_by_day.setdefault(s.day, []).append(s.i)
        
    for t in ctx.data.teachers:
        if t.pool:
            continue
        t_classes = [c for c in ctx.data.classes if c.teacherId == t.id]
        if not t_classes:
            continue
        max_daily = t.maxPerDay
        
        for day, slot_ids in slots_by_day.items():
            day_vars = [ctx.x[(c.id, s_id)] for c in t_classes for s_id in slot_ids if (c.id, s_id) in ctx.x]
            if not day_vars:
                continue
                
            if weight >= 100:
                model.Add(sum(day_vars) <= max_daily)
            else:
                excess_var = model.NewIntVar(0, len(day_vars), f"t_daily_{t.id}_{day}")
                model.Add(excess_var >= sum(day_vars) - max_daily)
                scale = len(slots_by_day) * len(ctx.data.teachers)
                ctx.objective_terms.append((excess_var, weight, "teacher-daily-load", scale))

def apply_subject_once_a_day(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    slots_by_day: Dict[str, List[int]] = {}
    for s in ctx.data.slots:
        slots_by_day.setdefault(s.day, []).append(s.i)
        
    for sec in ctx.data.sections:
        sec_classes = [c for c in ctx.data.classes if c.sectionId == sec.id]
        for day, slot_ids in slots_by_day.items():
            valid_slot_ids = [s_id for s_id in slot_ids if s_id in sec.slotIds]
            if not valid_slot_ids:
                continue
            for c in sec_classes:
                c_vars = [ctx.x[(c.id, s_id)] for s_id in valid_slot_ids if (c.id, s_id) in ctx.x]
                if len(c_vars) <= 1:
                    continue
                if weight >= 100:
                    model.Add(sum(c_vars) <= 1)
                else:
                    mult_var = model.NewIntVar(0, len(c_vars), f"sub_once_{c.id}_{day}")
                    model.Add(mult_var >= sum(c_vars) - 1)
                    scale = len(ctx.data.sections) * len(slots_by_day) * 5
                    ctx.objective_terms.append((mult_var, weight, "subject-once-a-day", scale))

def apply_no_first_period_free(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    slots_by_day_p1: Dict[str, int] = {}
    for s in ctx.data.slots:
        if s.period == 1:
            slots_by_day_p1[s.day] = s.i
            
    for sec in ctx.data.sections:
        sec_classes = [c for c in ctx.data.classes if c.sectionId == sec.id]
        for day, p1_slot_id in slots_by_day_p1.items():
            if p1_slot_id not in sec.slotIds:
                continue
            p1_vars = [ctx.x[(c.id, p1_slot_id)] for c in sec_classes if (c.id, p1_slot_id) in ctx.x]
            if not p1_vars:
                continue
            
            # Penalty if sum(p1_vars) == 0 (free P1)
            free_p1 = model.NewBoolVar(f"free_p1_{sec.id}_{day}")
            model.Add(sum(p1_vars) == 0).OnlyEnforceIf(free_p1)
            model.Add(sum(p1_vars) >= 1).OnlyEnforceIf(free_p1.Not())
            
            if weight >= 100:
                model.Add(free_p1 == 0)
            else:
                scale = len(ctx.data.sections) * 6
                ctx.objective_terms.append((free_p1, weight, "no-first-period-free", scale))

def apply_no_double_free(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    # Find consecutive periods for each section and day
    slots_by_day: Dict[str, List[SolverSlot]] = {}
    for s in ctx.data.slots:
        slots_by_day.setdefault(s.day, []).append(s)
        
    for sec in ctx.data.sections:
        sec_classes = [c for c in ctx.data.classes if c.sectionId == sec.id]
        
        for day, day_slots in slots_by_day.items():
            valid_slots = sorted([s for s in day_slots if s.i in sec.slotIds], key=lambda x: x.period)
            if len(valid_slots) < 2:
                continue
                
            for k in range(len(valid_slots) - 1):
                s1 = valid_slots[k]
                s2 = valid_slots[k + 1]
                if s2.period != s1.period + 1:
                    continue
                    
                v1 = [ctx.x[(c.id, s1.i)] for c in sec_classes if (c.id, s1.i) in ctx.x]
                v2 = [ctx.x[(c.id, s2.i)] for c in sec_classes if (c.id, s2.i) in ctx.x]
                
                # Double free if both s1 and s2 are empty
                db_free = model.NewBoolVar(f"db_free_{sec.id}_{day}_{s1.period}")
                model.Add(sum(v1) + sum(v2) == 0).OnlyEnforceIf(db_free)
                model.Add(sum(v1) + sum(v2) >= 1).OnlyEnforceIf(db_free.Not())
                
                if weight >= 100:
                    model.Add(db_free == 0)
                else:
                    scale = len(ctx.data.sections) * 6 * 4
                    ctx.objective_terms.append((db_free, weight, "no-double-free", scale))

def apply_free_period_placement(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    lunch_after = ctx.data.lunchAfter
    slots_by_day: Dict[str, List[SolverSlot]] = {}
    for s in ctx.data.slots:
        slots_by_day.setdefault(s.day, []).append(s)
        
    for sec in ctx.data.sections:
        sec_classes = [c for c in ctx.data.classes if c.sectionId == sec.id]
        
        for day, day_slots in slots_by_day.items():
            valid_slots = sorted([s for s in day_slots if s.i in sec.slotIds], key=lambda x: x.period)
            if not valid_slots:
                continue
            max_p = valid_slots[-1].period
            
            for s in valid_slots:
                p = s.period
                if p == max_p or p == lunch_after or p == lunch_after + 1:
                    continue
                # Stranded free period penalty if empty
                p_vars = [ctx.x[(c.id, s.i)] for c in sec_classes if (c.id, s.i) in ctx.x]
                stranded = model.NewBoolVar(f"stranded_{sec.id}_{day}_{p}")
                model.Add(sum(p_vars) == 0).OnlyEnforceIf(stranded)
                model.Add(sum(p_vars) >= 1).OnlyEnforceIf(stranded.Not())
                
                scale = len(ctx.data.sections) * 6 * 3
                ctx.objective_terms.append((stranded, weight, "free-period-placement", scale))

def apply_preferred_periods(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    for c in ctx.data.classes:
        sec = ctx.section_by_id.get(c.sectionId)
        if not sec:
            continue
        for s_id in sec.slotIds:
            if (c.id, s_id) not in ctx.x:
                continue
            slot = ctx.slot_by_id[s_id]
            period = slot.period
            
            is_avoided = period in c.avoidPeriods
            is_not_preferred = bool(c.preferredPeriods) and (period not in c.preferredPeriods)
            
            if is_avoided or is_not_preferred:
                if weight >= 100:
                    model.Add(ctx.x[(c.id, s_id)] == 0)
                else:
                    scale = len(ctx.data.classes) * 5
                    ctx.objective_terms.append((ctx.x[(c.id, s_id)], weight, "preferred-periods", scale))

def apply_teacher_day_balance(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    spread_cap = int(params.get("spread", 2))
    slots_by_day: Dict[str, List[int]] = {}
    for s in ctx.data.slots:
        slots_by_day.setdefault(s.day, []).append(s.i)
        
    for t in ctx.data.teachers:
        if t.pool:
            continue
        t_classes = [c for c in ctx.data.classes if c.teacherId == t.id]
        if not t_classes:
            continue
            
        day_load_vars: List[cp_model.IntVar] = []
        for day, slot_ids in slots_by_day.items():
            day_vars = [ctx.x[(c.id, s_id)] for c in t_classes for s_id in slot_ids if (c.id, s_id) in ctx.x]
            if day_vars:
                d_sum = model.NewIntVar(0, t.maxPerDay, f"load_{t.id}_{day}")
                model.Add(d_sum == sum(day_vars))
                day_load_vars.append(d_sum)
                
        if len(day_load_vars) >= 2:
            max_load = model.NewIntVar(0, t.maxPerDay, f"max_load_{t.id}")
            min_load = model.NewIntVar(0, t.maxPerDay, f"min_load_{t.id}")
            model.AddMaxEquality(max_load, day_load_vars)
            model.AddMinEquality(min_load, day_load_vars)
            
            diff = model.NewIntVar(0, t.maxPerDay, f"diff_load_{t.id}")
            model.Add(diff == max_load - min_load)
            
            excess = model.NewIntVar(0, t.maxPerDay, f"excess_balance_{t.id}")
            model.Add(excess >= diff - spread_cap)
            model.Add(excess >= 0)
            
            scale = len(ctx.data.teachers) * 5
            ctx.objective_terms.append((excess, weight, "teacher-day-balance", scale))

def apply_teacher_breaks(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    model = ctx.model
    cap = int(params.get("max", params.get("max_consecutive", 3)))
    if cap <= 0:
        cap = 3

    slots_by_day: Dict[str, List[SolverSlot]] = {}
    for s in ctx.data.slots:
        slots_by_day.setdefault(s.day, []).append(s)

    for t in ctx.data.teachers:
        if t.pool:
            continue
        t_classes = [c for c in ctx.data.classes if c.teacherId == t.id]
        if not t_classes:
            continue

        for day, day_slots in slots_by_day.items():
            sorted_slots = sorted(day_slots, key=lambda x: x.period)
            n = len(sorted_slots)
            for i in range(n):
                if i + cap >= n:
                    break
                window_slots = sorted_slots[i : i + cap + 1]
                is_consecutive = all(window_slots[k + 1].period == window_slots[k].period + 1 for k in range(cap))
                if not is_consecutive:
                    continue

                slot_has_t = []
                for s in window_slots:
                    s_vars = [ctx.x[(c.id, s.i)] for c in t_classes if (c.id, s.i) in ctx.x]
                    if s_vars:
                        slot_has_t.append(sum(s_vars))

                if len(slot_has_t) < cap + 1:
                    continue

                window_active = model.NewBoolVar(f"t_break_{t.id}_{day}_{sorted_slots[i].period}")
                model.Add(sum(slot_has_t) == cap + 1).OnlyEnforceIf(window_active)
                model.Add(sum(slot_has_t) < cap + 1).OnlyEnforceIf(window_active.Not())

                if weight >= 100:
                    model.Add(window_active == 0)
                else:
                    scale = float(len(ctx.data.teachers) * len(slots_by_day) * 3)
                    ctx.objective_terms.append((window_active, weight, "teacher-breaks", scale))

def apply_spread_across_periods(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    """A subject should move around the day rather than sit at one hour all week.

    For each class and each period of the day, every meeting after the first at
    that period counts against the timetable, so the same subject at period 1 on
    Monday, Tuesday and Wednesday costs twice.
    """
    model = ctx.model
    slots_by_period: Dict[int, List[int]] = {}
    for s in ctx.data.slots:
        slots_by_period.setdefault(s.period, []).append(s.i)

    for c in ctx.data.classes:
        sec = ctx.section_by_id.get(c.sectionId)
        if not sec or c.periods <= 1:
            continue
        sec_slots = set(sec.slotIds)
        for period in sorted(slots_by_period):
            here = [ctx.x[(c.id, s_id)] for s_id in slots_by_period[period]
                    if s_id in sec_slots and (c.id, s_id) in ctx.x]
            if len(here) <= 1:
                continue
            if weight >= 100:
                model.Add(sum(here) <= 1)
                continue
            repeats = model.NewIntVar(0, len(here), f"repeat_period_{c.id}_{period}")
            model.Add(repeats >= sum(here) - 1)
            scale = len(ctx.data.classes) * len(slots_by_period)
            ctx.objective_terms.append((repeats, weight, "spread-across-periods", scale))

def apply_teacher_mixed_day(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    """On a day a teacher comes in, classes and free periods should take turns.

    Every window of max+1 back-to-back periods that is all classes, or all free
    on a day the teacher teaches, counts once. A day off costs nothing.
    """
    model = ctx.model
    cap = int(params.get("max", 2) or 2)
    k = cap + 1
    slots_by_day: Dict[str, List[Any]] = {}
    for s in ctx.data.slots:
        slots_by_day.setdefault(s.day, []).append(s)
    scale = float(len(ctx.data.teachers) * len(slots_by_day) * 3)

    for t in ctx.data.teachers:
        if t.pool:
            continue
        t_classes = [c for c in ctx.data.classes if c.teacherId == t.id]
        if not t_classes:
            continue
        for day, day_slots in slots_by_day.items():
            ordered = sorted(day_slots, key=lambda x: x.period)
            # (period, 1 if the teacher teaches then) — one flag per period, so two
            # classes sitting together still count as one taught period.
            busy = []
            for s in ordered:
                s_vars = [ctx.x[(c.id, s.i)] for c in t_classes if (c.id, s.i) in ctx.x]
                if not s_vars:
                    busy.append((s.period, 0))
                    continue
                occ = model.NewBoolVar(f"mix_occ_{t.id}_{s.i}")
                for v in s_vars:
                    model.Add(occ >= v)
                model.Add(occ <= sum(s_vars))
                busy.append((s.period, occ))
            if len(busy) < k or all(isinstance(b, int) for _, b in busy):
                continue
            teaches_today = model.NewBoolVar(f"mix_day_{t.id}_{day}")
            for _, b in busy:
                if not isinstance(b, int):
                    model.Add(teaches_today >= b)
            for i in range(len(busy) - k + 1):
                window = busy[i:i + k]
                if any(window[j + 1][0] != window[j][0] + 1 for j in range(k - 1)):
                    continue
                total = sum(b for _, b in window)
                all_busy = model.NewBoolVar(f"mix_busy_{t.id}_{day}_{i}")
                all_free = model.NewBoolVar(f"mix_free_{t.id}_{day}_{i}")
                model.Add(all_busy >= total - (k - 1))
                model.Add(all_free >= teaches_today - total)
                if weight >= 100:
                    model.Add(all_busy + all_free == 0)
                else:
                    ctx.objective_terms.append((all_busy, weight, "teacher-mixed-day", scale))
                    ctx.objective_terms.append((all_free, weight, "teacher-mixed-day", scale))

def apply_noop(ctx: ModelBuildContext, weight: int, params: Dict[str, Any]):
    pass

REGISTRY = {
    "teacher-clash": apply_teacher_clash,
    "room-clash": apply_room_clash,
    "teacher-unavailable": apply_teacher_unavailable,
    "teacher-daily-load": apply_teacher_daily_load,
    "subject-once-a-day": apply_subject_once_a_day,
    "no-first-period-free": apply_no_first_period_free,
    "no-double-free": apply_no_double_free,
    "free-period-placement": apply_free_period_placement,
    "preferred-periods": apply_preferred_periods,
    "teacher-day-balance": apply_teacher_day_balance,
    "required-classes": apply_noop,
    "teacher-assigned": apply_noop,
    "room-assigned": apply_noop,
    "lab-in-lab": apply_noop,
    "teacher-weekly-load": apply_noop,
    "teacher-load-fairness": apply_noop,
    "free-period-fairness": apply_noop,
    "teacher-breaks": apply_teacher_breaks,
    "spread-across-periods": apply_spread_across_periods,
    "teacher-mixed-day": apply_teacher_mixed_day,
}
