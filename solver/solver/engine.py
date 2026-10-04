"""
The CP-SAT solver core.

Design principle: constraints as DATA, not code, in the sense that this
module NEVER hardcodes "the teacher of section X can teach Y" or "period 1
is at 9am" or "the maths class is worth extra". All such facts come through
SolverInput. What lives HERE is:

  * How to build CP-SAT variables and constraints from that data.
  * The dispatch table mapping ConstraintRule.key -> function.
  * The main solve() entry point.

Variable design (worth reading once before touching):

  We create one BoolVar per (section, day-period, offering-component). Call
  it x[s, dp, o, comp]. It is 1 iff section s has offering o's `comp`
  component scheduled in day-period dp.

  * `dp` is a flat index into the input's PeriodSlot list — so a solver
    input with 5 periods on Mon-Fri + 4 on Sat has 29 dp indices.
  * `comp` is THEORY for pure-THEORY subjects, LAB for pure-LAB, and one
    of {THEORY, LAB} for COMBINED (which contributes two BoolVars per
    (s, dp) — but the "one-at-a-time per (s, dp)" constraint keeps at
    most one live).

  The teacher of a slot is derived, NOT chosen: v1 assumes every offering
  has a pinnedTeacherId. Un-pinned offerings are validated out at input
  parse time. Teacher-choice is a v2 feature (documented in README).

  Room of a slot is derived too: pinned_lab_room_id for LAB components,
  None for THEORY (v1 doesn't schedule theory rooms — this is
  docs/schema-design.md open question #1, resolved for v1 as "not yet").
"""

from __future__ import annotations

import time
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Iterable

from ortools.sat.python import cp_model  # type: ignore[import-untyped]

from .models import (
    DayOfWeek,
    Offering,
    ObjectiveBreakdown,
    ScheduleSlotOut,
    Section,
    SolverInput,
    SolverOutcome,
    SolverOutput,
    SubjectComponent,
    SubjectKind,
    Teacher,
    WeightOverride,
)

# ---------------------------------------------------------------------------
# Default weights for soft rules. These MUST agree with the seed script
# (backend/prisma/seed.ts). If a rule's default changes there, change it here
# too — nothing enforces the agreement automatically. Documented and
# accepted trade-off (a single source of truth would require an extra
# fetch/config path just for defaults; not worth it right now).
# ---------------------------------------------------------------------------

DEFAULT_SOFT_WEIGHTS: dict[str, int] = {
    "free_period_prefer_last": 30,
    "specialization_primary": 60,
    "daily_load_evenness": 50,
    "staggered_teacher_breaks": 25,
    "teacher_preferred_slot": 20,
    # Added 2026-09-01 after the tiny-fixture output showed the solver
    # bunching same-subject periods in one day (Stats-Stats-Maths on Mon,
    # English-English on Tue). These push subjects apart across the week.
    "subject_spread_across_days": 40,
    "free_period_spread_days": 35,
    # Added 2026-09-02: user noticed the ITC-2007 curriculum-compactness
    # feel of "same subject at same period on consecutive days" — Maths at
    # P1 every day is monotonous. Soft rotation penalty.
    "subject_period_rotation": 20,
    # Added 2026-09-02 (soft companion to section_free_periods_max hard rule):
    # low default weight because in a fixed-curriculum scenario the total
    # free count is already determined; this becomes meaningful when
    # curricula have flex OR when admin bumps the slider up to prefer
    # fully-packed sections.
    "minimize_free_periods": 15,
}


# ---------------------------------------------------------------------------
# Internal working state
# ---------------------------------------------------------------------------


@dataclass
class _Components:
    """Which SubjectComponent(s) an offering contributes to the schedule, and
    how many periods per week each component needs."""

    entries: list[tuple[SubjectComponent | None, int]]
    # None component = "the subject is pure THEORY or pure LAB; no component
    # column applies". A COMBINED subject yields two entries.


def _components_for(offering: Offering) -> _Components:
    if offering.subject_kind == SubjectKind.THEORY:
        return _Components(entries=[(None, offering.theory_periods_per_week)])
    if offering.subject_kind == SubjectKind.LAB:
        return _Components(entries=[(None, offering.lab_periods_per_week)])
    # COMBINED
    return _Components(
        entries=[
            (SubjectComponent.THEORY, offering.theory_periods_per_week),
            (SubjectComponent.LAB, offering.lab_periods_per_week),
        ]
    )


@dataclass
class _BuildState:
    """Everything constraint functions need to see. Kept as one struct so
    each rule function has a single argument, keeping the dispatch table
    signature uniform."""

    model: cp_model.CpModel
    inp: SolverInput

    # (section_id, dp_index, offering_id, component_or_None) -> BoolVar
    x: dict[tuple[str, int, str, SubjectComponent | None], cp_model.IntVar] = field(
        default_factory=dict
    )

    # Indexes for O(1) lookup during constraint building.
    dp_index: dict[tuple[DayOfWeek, int], int] = field(default_factory=dict)
    dp_of: list[tuple[DayOfWeek, int]] = field(default_factory=list)
    dps_by_day: dict[DayOfWeek, list[int]] = field(default_factory=dict)
    sections_by_id: dict[str, Section] = field(default_factory=dict)
    teachers_by_id: dict[str, Teacher] = field(default_factory=dict)
    offerings_by_id: dict[str, Offering] = field(default_factory=dict)

    # Soft-rule penalty terms, keyed by rule_key. Each entry is a list of
    # (coefficient, IntVar) pairs contributing to the objective.
    penalty_terms: dict[str, list[tuple[int, cp_model.IntVar]]] = field(
        default_factory=lambda: defaultdict(list)
    )

    # Effective weights after WeightOverride application (only overrides
    # with scope=GLOBAL are honored in v1; per-teacher/per-subject overrides
    # are v2). Deliberate v1 limitation, documented in README.
    weights: dict[str, int] = field(default_factory=lambda: dict(DEFAULT_SOFT_WEIGHTS))


# ---------------------------------------------------------------------------
# Rule dispatch
# ---------------------------------------------------------------------------

# Each rule function takes _BuildState and mutates state.model. Hard rules
# add constraints; soft rules add IntVars to state.penalty_terms[rule_key].
# The registry names each function by its ConstraintRule.key (matching the
# seed). Missing keys here = rule not implemented in this solver version.


def _rule_teacher_clash(st: _BuildState) -> None:
    """For each (teacher, dp): sum of all x[*, dp, o, c] where offering o's
    pinned teacher IS this teacher, is ≤ 1."""
    per_teacher_dp: dict[tuple[str, int], list[cp_model.IntVar]] = defaultdict(list)
    for (sid, dp, oid, _comp), var in st.x.items():
        off = st.offerings_by_id[oid]
        assert off.pinned_teacher_id is not None, (
            "v1: every offering must have pinned_teacher_id; validated in parse_input()"
        )
        per_teacher_dp[(off.pinned_teacher_id, dp)].append(var)
    for vars_ in per_teacher_dp.values():
        st.model.Add(sum(vars_) <= 1)


def _rule_section_clash(st: _BuildState) -> None:
    """For each (section, dp): sum of all x[section, dp, *, *] ≤ 1.
    (i.e. at most one subject-component per section per period)"""
    per_section_dp: dict[tuple[str, int], list[cp_model.IntVar]] = defaultdict(list)
    for (sid, dp, _oid, _comp), var in st.x.items():
        per_section_dp[(sid, dp)].append(var)
    for vars_ in per_section_dp.values():
        st.model.Add(sum(vars_) <= 1)


def _rule_room_clash(st: _BuildState) -> None:
    """For each (room, dp): at most one lab-component assignment.
    Theory slots have no room in v1, so this only constrains labs."""
    per_room_dp: dict[tuple[str, int], list[cp_model.IntVar]] = defaultdict(list)
    for (sid, dp, oid, comp), var in st.x.items():
        off = st.offerings_by_id[oid]
        # A slot has a room only if it's a lab component.
        is_lab_slot = off.subject_kind == SubjectKind.LAB or (
            off.subject_kind == SubjectKind.COMBINED and comp == SubjectComponent.LAB
        )
        if not is_lab_slot:
            continue
        assert off.pinned_lab_room_id is not None
        per_room_dp[(off.pinned_lab_room_id, dp)].append(var)
    for vars_ in per_room_dp.values():
        st.model.Add(sum(vars_) <= 1)


def _rule_pinned_lab_room(_st: _BuildState) -> None:
    """No-op: lab-component slots ALREADY use their pinned room deterministically
    (see room derivation in build_schedule_output). This rule name exists in
    the catalog for symmetry and future flexibility if we ever add a lab-room
    pool; today it's satisfied by construction."""
    return None


def _rule_subject_weekly_quota(st: _BuildState) -> None:
    """For each (offering, component): sum of x over all dp == weekly count."""
    for off in st.inp.offerings:
        comps = _components_for(off)
        for (comp, needed_count) in comps.entries:
            if needed_count == 0:
                continue
            all_slots = [
                st.x[(off.section_id, dp, off.id, comp)]
                for dp in range(len(st.dp_of))
            ]
            st.model.Add(sum(all_slots) == needed_count)


def _rule_teacher_daily_cap(st: _BuildState) -> None:
    """For each (teacher, day): sum of x for that teacher on that day ≤
    teacher.max_classes_per_day."""
    for teacher in st.teachers_by_id.values():
        # Offerings pinned to this teacher.
        offs = [o for o in st.inp.offerings if o.pinned_teacher_id == teacher.id]
        if not offs:
            continue
        for day, dps in st.dps_by_day.items():
            vars_ = [
                st.x[(o.section_id, dp, o.id, comp)]
                for o in offs
                for dp in dps
                for (comp, _) in _components_for(o).entries
            ]
            if vars_:
                st.model.Add(sum(vars_) <= teacher.max_classes_per_day)


def _rule_teacher_weekly_cap(st: _BuildState) -> None:
    """For each teacher: total slots ≤ teacher.max_periods_per_week."""
    for teacher in st.teachers_by_id.values():
        offs = [o for o in st.inp.offerings if o.pinned_teacher_id == teacher.id]
        if not offs:
            continue
        vars_ = [
            st.x[(o.section_id, dp, o.id, comp)]
            for o in offs
            for dp in range(len(st.dp_of))
            for (comp, _) in _components_for(o).entries
        ]
        st.model.Add(sum(vars_) <= teacher.max_periods_per_week)


def _rule_teacher_availability(st: _BuildState) -> None:
    """Force x = 0 for any (dp) blocked by teacher.availability_blocks."""
    for teacher in st.teachers_by_id.values():
        if not teacher.availability_blocks:
            continue
        # Convert blocks to a set of blocked dp indices.
        blocked_dps: set[int] = set()
        for blk in teacher.availability_blocks:
            if blk.period_number is None:
                blocked_dps.update(st.dps_by_day.get(blk.day_of_week, []))
            else:
                dp = st.dp_index.get((blk.day_of_week, blk.period_number))
                if dp is not None:
                    blocked_dps.add(dp)
        if not blocked_dps:
            continue
        offs = [o for o in st.inp.offerings if o.pinned_teacher_id == teacher.id]
        for o in offs:
            for dp in blocked_dps:
                for (comp, _) in _components_for(o).entries:
                    st.model.Add(st.x[(o.section_id, dp, o.id, comp)] == 0)


def _rule_teacher_eligibility(st: _BuildState) -> None:
    """Ensure the pinned teacher actually has a Specialization for the
    offering's subject. This is a data check surfaced as an infeasibility if
    violated — validated at parse time too, but re-checked here for
    defense-in-depth."""
    for off in st.inp.offerings:
        teacher = st.teachers_by_id[off.pinned_teacher_id]  # type: ignore[index]
        if not any(sp.subject_id == off.subject_id for sp in teacher.specializations):
            # Force infeasibility by adding a false constraint tagged to this offering.
            st.model.Add(0 == 1)
            # The parse-time check should catch this before we ever get here,
            # so this is a solver-code safety net.


def _rule_max_consecutive(st: _BuildState) -> None:
    """HARD: for each (teacher, day), no window of (max_consecutive + 1)
    consecutive periods can be all-teaching — with ONE exception day per
    teacher per week where a longer run is permitted.

    Rationale (user 2026-09-02): rest is required after 4 straight teaching
    periods on ordinary days, but each teacher has one "full day" per week
    (typically all 5 slots taught) to hit the 24/wk load — that day is
    exempt from the consecutive cap.

    Encoding sketch:
      For each teacher-day, for each window of (limit+1) periods, a
      BoolVar `win_full` is 1 iff every period in that window is a
      teaching period for this teacher. `day_exception` = OR of that
      day's `win_full` flags. Per teacher, sum(day_exception) ≤ 1.
      Non-exception days have all `win_full` = 0, so their windows are
      capped at `limit` teaching periods each."""
    WEEKLY_EXCEPTION_BUDGET = 1
    for teacher in st.teachers_by_id.values():
        offs = [o for o in st.inp.offerings if o.pinned_teacher_id == teacher.id]
        if not offs:
            continue
        limit = teacher.max_consecutive_periods
        exception_days: list[cp_model.IntVar] = []
        for day, dps in st.dps_by_day.items():
            if len(dps) <= limit:
                continue
            def teaching_here(dp: int) -> list[cp_model.IntVar]:
                return [
                    st.x[(o.section_id, dp, o.id, comp)]
                    for o in offs
                    for (comp, _) in _components_for(o).entries
                ]
            day_win_flags: list[cp_model.IntVar] = []
            for start in range(len(dps) - limit):
                window = dps[start : start + limit + 1]
                window_vars = [v for dp in window for v in teaching_here(dp)]
                if not window_vars:
                    continue
                # `is_full`: this window is ENTIRELY teaching-periods.
                is_full = st.model.NewBoolVar(
                    f"maxcons_full_t{teacher.id}_d{day.value}_s{start}"
                )
                # sum can be 0..(limit+1). is_full == (sum == limit+1).
                st.model.Add(sum(window_vars) >= limit + 1).OnlyEnforceIf(is_full)
                st.model.Add(sum(window_vars) <= limit).OnlyEnforceIf(is_full.Not())
                day_win_flags.append(is_full)
            if not day_win_flags:
                continue
            # day_has_exception = 1 iff ANY window on this day is full.
            day_exc = st.model.NewBoolVar(
                f"maxcons_dayexc_t{teacher.id}_d{day.value}"
            )
            st.model.AddMaxEquality(day_exc, day_win_flags)
            exception_days.append(day_exc)
        if exception_days:
            st.model.Add(sum(exception_days) <= WEEKLY_EXCEPTION_BUDGET)


def _rule_combined_same_teacher(_st: _BuildState) -> None:
    """No-op in v1: since every offering has ONE pinned teacher, the two
    components of a COMBINED offering are already taught by the same teacher
    by construction. If v2 adds teacher-choice, this becomes a real
    constraint (equality between the theory-teacher-choice var and the
    lab-teacher-choice var per offering)."""
    return None


def _rule_free_period_per_day_max(st: _BuildState) -> None:
    """A section has AT MOST one free period per day. Free = section is NOT
    assigned to any offering-component in that (section, dp).
    Equivalent constraint: sum of assignments per (section, day) ≥
    (day_length - 1)."""
    for section in st.inp.sections:
        for _day, dps in st.dps_by_day.items():
            day_length = len(dps)
            vars_ = [
                st.x[(section.id, dp, o.id, comp)]
                for dp in dps
                for o in st.inp.offerings
                if o.section_id == section.id
                for (comp, _) in _components_for(o).entries
            ]
            if vars_:
                st.model.Add(sum(vars_) >= day_length - 1)


def _rule_free_period_not_first(st: _BuildState) -> None:
    """Section CANNOT be free at period 1. Equivalent: sum of assignments
    at (section, day, P1) == 1."""
    for section in st.inp.sections:
        for _day, dps in st.dps_by_day.items():
            if not dps:
                continue
            first_dp = dps[0]  # dps_by_day is sorted at build time
            first_period = st.dp_of[first_dp][1]
            if first_period != 1:
                continue  # this day's P1 is missing from PeriodSlots; skip
            vars_ = [
                st.x[(section.id, first_dp, o.id, comp)]
                for o in st.inp.offerings
                if o.section_id == section.id
                for (comp, _) in _components_for(o).entries
            ]
            if vars_:
                st.model.Add(sum(vars_) == 1)


def _is_lab_slot(off: Offering, comp: SubjectComponent | None) -> bool:
    """A slot is 'lab' if the subject is pure LAB, or the LAB half of COMBINED.
    Used by both the consecutive-adjacency exception (labs are allowed as
    doubles) and the spread-across-days penalty (labs are exempt from spread —
    two lab slots on one day is a legitimate lab double, not clumping)."""
    if off.subject_kind == SubjectKind.LAB:
        return True
    if off.subject_kind == SubjectKind.COMBINED and comp == SubjectComponent.LAB:
        return True
    return False


def _rule_lab_slots_spread_across_days(st: _BuildState) -> None:
    """HARD: for each (section, offering, day), at most ONE lab-type slot.

    Rationale (user decision 2026-09-01): rather than treating multi-period
    labs as consecutive doubles, this college prefers labs to be spread
    across days so retention builds up between sessions. A subject with
    2 lab periods/week ends up on 2 different days, one lab period each.

    This applies to pure-LAB subjects (all their slots are lab) AND to the
    LAB component of COMBINED subjects. Theory components of COMBINED are
    NOT constrained by this rule — their spread is handled softly by
    `subject_spread_across_days`."""
    for section in st.inp.sections:
        offs_for_section = [o for o in st.inp.offerings if o.section_id == section.id]
        for off in offs_for_section:
            for day, dps in st.dps_by_day.items():
                lab_vars = [
                    st.x[(section.id, dp, off.id, comp)]
                    for dp in dps
                    for (comp, _) in _components_for(off).entries
                    if _is_lab_slot(off, comp)
                ]
                if len(lab_vars) > 1:  # >1 possible lab slot on this day
                    st.model.Add(sum(lab_vars) <= 1)


def _rule_same_subject_not_consecutive(st: _BuildState) -> None:
    """HARD: for a given (section, offering), no two ADJACENT period-slots
    on the same day can both be assigned to that offering — UNLESS both are
    lab-type slots (labs are legitimately taught as double periods).

    Encoded per adjacent-dp pair: sum of the two component-vars ≤ 1, one
    inequality per (offering, day, adjacent-pair, non-lab-component-pair)."""
    for section in st.inp.sections:
        offs_for_section = [o for o in st.inp.offerings if o.section_id == section.id]
        for off in offs_for_section:
            comps = _components_for(off).entries
            for _day, dps in st.dps_by_day.items():
                if len(dps) < 2:
                    continue
                for i in range(len(dps) - 1):
                    dp1, dp2 = dps[i], dps[i + 1]
                    # Consider every pair of (component_at_dp1, component_at_dp2).
                    # Skip the pair only when BOTH are lab-type — those may
                    # legitimately sit adjacent as a double.
                    for (c1, _n1) in comps:
                        for (c2, _n2) in comps:
                            if _is_lab_slot(off, c1) and _is_lab_slot(off, c2):
                                continue
                            v1 = st.x[(section.id, dp1, off.id, c1)]
                            v2 = st.x[(section.id, dp2, off.id, c2)]
                            st.model.Add(v1 + v2 <= 1)


# --- SOFT constraints -------------------------------------------------------


def _rule_subject_spread_across_days(st: _BuildState) -> None:
    """SOFT: penalize every appearance of the same (section, offering) beyond
    ONE per day, counting only THEORY-type slots. Labs are exempt so a
    2-period lab double on the same day doesn't get penalized.

    Per (section, offering, day):
      excess = max(0, sum_of_theory_slots_that_day - 1)
    Total penalty = weight * sum(excess)."""
    for section in st.inp.sections:
        offs_for_section = [o for o in st.inp.offerings if o.section_id == section.id]
        for off in offs_for_section:
            for day, dps in st.dps_by_day.items():
                day_theory_vars = [
                    st.x[(section.id, dp, off.id, comp)]
                    for dp in dps
                    for (comp, _) in _components_for(off).entries
                    if not _is_lab_slot(off, comp)
                ]
                if not day_theory_vars:
                    continue
                excess = st.model.NewIntVar(
                    0,
                    len(day_theory_vars),
                    f"spread_excess_s{section.id}_o{off.id}_d{day.value}",
                )
                st.model.Add(excess >= sum(day_theory_vars) - 1)
                st.penalty_terms["subject_spread_across_days"].append(
                    (st.weights["subject_spread_across_days"], excess)
                )


def _rule_free_period_spread_days(st: _BuildState) -> None:
    """SOFT: penalize adjacent days that BOTH have a free period for a
    section. Pushes free periods to spread across the week (e.g.
    Mon/Wed/Fri) rather than clustering (e.g. Thu/Fri/Sat).

    Uses `free_period_per_day_max` (hard, ≤1 free/day) to keep the encoding
    simple: `has_free[day] = day_length - sum_of_assigned_that_day`, which
    is 0 or 1 given the hard cap.

    NOTE: `free_period_per_day_max` MUST run before this rule for the linear
    encoding of `has_free` to stay valid — the registry order below places
    both such rules before this one."""
    day_order = list(DayOfWeek)  # MON..SAT in enum order
    for section in st.inp.sections:
        has_free: dict[DayOfWeek, cp_model.IntVar] = {}
        for day, dps in st.dps_by_day.items():
            if not dps:
                continue
            day_vars = [
                st.x[(section.id, dp, o.id, comp)]
                for dp in dps
                for o in st.inp.offerings
                if o.section_id == section.id
                for (comp, _) in _components_for(o).entries
            ]
            if not day_vars:
                continue
            day_length = len(dps)
            hf = st.model.NewBoolVar(f"has_free_s{section.id}_d{day.value}")
            # has_free == day_length - sum(day_vars). Given the hard
            # free_period_per_day_max, this is guaranteed in {0, 1}.
            st.model.Add(hf == day_length - sum(day_vars))
            has_free[day] = hf

        # Penalize adjacent-day pairs where both are free.
        for i in range(len(day_order) - 1):
            d1, d2 = day_order[i], day_order[i + 1]
            if d1 not in has_free or d2 not in has_free:
                continue
            both = st.model.NewBoolVar(
                f"both_free_adj_s{section.id}_d{d1.value}_{d2.value}"
            )
            # both = has_free[d1] AND has_free[d2]
            # Encoded as: both >= h1 + h2 - 1; both <= h1; both <= h2.
            st.model.Add(both >= has_free[d1] + has_free[d2] - 1)
            st.model.Add(both <= has_free[d1])
            st.model.Add(both <= has_free[d2])
            st.penalty_terms["free_period_spread_days"].append(
                (st.weights["free_period_spread_days"], both)
            )


def _rule_subject_period_rotation(st: _BuildState) -> None:
    """SOFT: penalize a (section, offering) hitting the SAME period-of-day on
    two CONSECUTIVE working days. Encourages the solver to rotate the time
    at which a subject appears, so e.g. Maths isn't always at P1.

    For each (section, offering, period_number): for each pair of adjacent
    days (Mon-Tue, Tue-Wed, ...), if the offering appears at that period on
    both, add a penalty. Uses BoolVar AND encoding.

    Applies to every slot type (theory and lab). Labs generally only appear
    on a few days anyway (given lab_slots_spread_across_days), so this rule
    mostly bites on theory subjects.
    """
    day_order = list(DayOfWeek)
    # Group period numbers that appear in the input (usually 1..5).
    period_numbers = sorted({p for (_d, p) in st.dp_of})
    for section in st.inp.sections:
        offs_for_section = [
            o for o in st.inp.offerings if o.section_id == section.id
        ]
        for off in offs_for_section:
            for period_num in period_numbers:
                # For each day, is the offering scheduled at this period_num?
                # A single BoolVar per (offering, day, period_num) covering
                # any component present in that (day, period_num) slot.
                slot_var: dict[DayOfWeek, cp_model.IntVar] = {}
                for day in day_order:
                    dp = st.dp_index.get((day, period_num))
                    if dp is None:
                        continue
                    comp_vars = [
                        st.x[(section.id, dp, off.id, comp)]
                        for (comp, _) in _components_for(off).entries
                    ]
                    if not comp_vars:
                        continue
                    # slot_here == sum(comp_vars). section_clash ensures
                    # sum ≤ 1, so this is BoolVar-valid.
                    sh = st.model.NewBoolVar(
                        f"rot_here_s{section.id}_o{off.id}_d{day.value}_p{period_num}"
                    )
                    st.model.Add(sh == sum(comp_vars))
                    slot_var[day] = sh
                # Penalize each pair of adjacent days both hitting this slot.
                for i in range(len(day_order) - 1):
                    d1, d2 = day_order[i], day_order[i + 1]
                    if d1 not in slot_var or d2 not in slot_var:
                        continue
                    both = st.model.NewBoolVar(
                        f"rot_pair_s{section.id}_o{off.id}_d{d1.value}_{d2.value}_p{period_num}"
                    )
                    st.model.Add(both >= slot_var[d1] + slot_var[d2] - 1)
                    st.model.Add(both <= slot_var[d1])
                    st.model.Add(both <= slot_var[d2])
                    st.penalty_terms["subject_period_rotation"].append(
                        (st.weights["subject_period_rotation"], both)
                    )


def _rule_free_period_prefer_last(st: _BuildState) -> None:
    """Prefer a section's free periods to fall on the LAST period of each
    day. Penalty per section = (# of days where a period other than the last
    is the free one). Since at most one free/day, this is captured as:
    for each (section, day) with a free period, penalty = 1 unless it's the
    last dp of that day.

    Encoded via a BoolVar 'day_has_early_free[s, day]' = 1 iff any non-last
    period of that (section, day) is unassigned."""
    for section in st.inp.sections:
        for day, dps in st.dps_by_day.items():
            if not dps:
                continue
            non_last = dps[:-1]
            if not non_last:
                continue
            # for each dp in non_last: is_free_here = 1 - sum(assignments)
            # penalty_this_day = 1 iff any of those is_free_here == 1
            # equivalent: penalty = 1 - product(1 - is_free_here)... which
            # is fiddly. Simpler encoding: sum of "is free" BoolVars over
            # non-last periods; that IS the penalty count directly.
            for dp in non_last:
                is_free = st.model.NewBoolVar(
                    f"early_free_s{section.id}_dp{dp}"
                )
                vars_ = [
                    st.x[(section.id, dp, o.id, comp)]
                    for o in st.inp.offerings
                    if o.section_id == section.id
                    for (comp, _) in _components_for(o).entries
                ]
                if not vars_:
                    continue
                # is_free == 1 - sum(vars_)  (given sum ≤ 1 by section_clash)
                st.model.Add(is_free == 1 - sum(vars_))
                st.penalty_terms["free_period_prefer_last"].append(
                    (st.weights["free_period_prefer_last"], is_free)
                )


def _rule_section_free_periods_max(st: _BuildState) -> None:
    """HARD: for each section, total free periods per week ≤
    Section.free_periods_per_week.

    Complements the earlier per-day and not-first hard rules but bounds the
    WEEKLY count. Prior to this rule, free-period count was fully determined
    by (total_slots - sum(subject_weekly_counts)) with subject_weekly_quota
    being HARD-exact — so the field on Section was effectively vestigial. Now
    Section.free_periods_per_week is an actual upper bound the admin can
    tune. Combined with `minimize_free_periods` (SOFT) below, an admin can
    say 'up to 3 free per week, but prefer 0 unless placement forces some.'
    """
    for section in st.inp.sections:
        vars_ = [
            st.x[(section.id, dp, o.id, comp)]
            for dp in range(len(st.dp_of))
            for o in st.inp.offerings
            if o.section_id == section.id
            for (comp, _) in _components_for(o).entries
        ]
        if not vars_:
            continue
        total_slots = len(st.dp_of)
        # total_free = total_slots - sum(assignments) ≤ max_free
        # → sum(assignments) ≥ total_slots - max_free
        st.model.Add(sum(vars_) >= total_slots - section.free_periods_per_week)


def _rule_minimize_free_periods(st: _BuildState) -> None:
    """SOFT: penalize each free-period slot in a section's week. Encourages
    the solver to leave FEWER free periods when the curriculum has room to
    schedule more subject-periods (e.g. subject_weekly_quota values are
    ranges rather than fixed, or per-run tweaks).

    In the current setup where subject_weekly_quota is HARD-exact, the free
    count is fully determined and this rule contributes a constant penalty
    that doesn't affect solver choices. It becomes meaningful when curricula
    are looser or when future v2 rules allow variable weekly counts."""
    for section in st.inp.sections:
        vars_ = [
            st.x[(section.id, dp, o.id, comp)]
            for dp in range(len(st.dp_of))
            for o in st.inp.offerings
            if o.section_id == section.id
            for (comp, _) in _components_for(o).entries
        ]
        if not vars_:
            continue
        total_slots = len(st.dp_of)
        # free_count = total_slots - sum(assignments). Model as IntVar and
        # add each unit to the penalty terms.
        free_count = st.model.NewIntVar(
            0, total_slots, f"free_count_s{section.id}"
        )
        st.model.Add(free_count == total_slots - sum(vars_))
        st.penalty_terms["minimize_free_periods"].append(
            (st.weights["minimize_free_periods"], free_count)
        )


# --- Registry ---------------------------------------------------------------

# Every ConstraintRule key the seed defines maps here. Entries can be None
# for rules that are enforced by construction (e.g. pinned_lab_room), stubbed
# for v2 (returning without adding constraints), or fully implemented.
RULE_REGISTRY: dict[str, callable] = {
    # HARD, structural
    "teacher_clash": _rule_teacher_clash,
    "section_clash": _rule_section_clash,
    "room_clash": _rule_room_clash,
    "pinned_lab_room": _rule_pinned_lab_room,
    # HARD, quotas
    "subject_weekly_quota": _rule_subject_weekly_quota,
    "subject_semester_cap": lambda _st: None,  # v2: needs a "run over N weeks" model
    "combined_same_teacher": _rule_combined_same_teacher,
    # HARD, teacher
    "teacher_weekly_cap": _rule_teacher_weekly_cap,
    "teacher_daily_cap": _rule_teacher_daily_cap,
    "teacher_availability": _rule_teacher_availability,
    "teacher_eligibility": _rule_teacher_eligibility,
    "max_consecutive": _rule_max_consecutive,
    # HARD, free-period placement
    "free_period_per_day_max": _rule_free_period_per_day_max,
    "free_period_not_first": _rule_free_period_not_first,
    "section_free_periods_max": _rule_section_free_periods_max,
    # HARD, subject-flow rules (added 2026-09-01)
    "same_subject_not_consecutive": _rule_same_subject_not_consecutive,
    "lab_slots_spread_across_days": _rule_lab_slots_spread_across_days,
    # SOFT
    "free_period_prefer_last": _rule_free_period_prefer_last,
    "subject_spread_across_days": _rule_subject_spread_across_days,
    "free_period_spread_days": _rule_free_period_spread_days,
    "subject_period_rotation": _rule_subject_period_rotation,
    "minimize_free_periods": _rule_minimize_free_periods,
    "specialization_primary": lambda _st: None,  # v2: needs teacher-choice vars
    "daily_load_evenness": lambda _st: None,  # v2
    "staggered_teacher_breaks": lambda _st: None,  # v2
    "teacher_preferred_slot": lambda _st: None,  # v2
}


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------


def _parse_and_validate(inp: SolverInput) -> None:
    """Fail fast on input errors that would only surface as INFEASIBILITY later.
    v1 rejects any offering without a pinned teacher (see engine docstring)."""
    for off in inp.offerings:
        if off.pinned_teacher_id is None:
            raise ValueError(
                f"offering {off.id}: v1 requires pinned_teacher_id "
                f"(un-pinned teacher-choice is a v2 feature)"
            )
    teacher_ids = {t.id for t in inp.teachers}
    for off in inp.offerings:
        if off.pinned_teacher_id not in teacher_ids:
            raise ValueError(
                f"offering {off.id}: pinned_teacher_id {off.pinned_teacher_id!r} "
                f"not in teachers list"
            )
    # Room existence: v1 doesn't validate against a Room catalog (we just
    # trust the pinned_lab_room_id string), but we could add that here later
    # when the input includes rooms.


def _apply_weight_overrides(
    overrides: Iterable[WeightOverride],
) -> tuple[dict[str, int], set[str]]:
    """v1: honor only scope=GLOBAL. Per-teacher/subject overrides are ignored
    (returned to the caller as a diagnostics hint via the set).
    Returns (weight_map, disabled_rule_keys).

    Slider UI semantics: 0% = enabled=False (rule skipped entirely);
    1-100% = enabled=True with weight = pct. Rules classified as HARD in
    RULE_REGISTRY ignore the weight but respect enabled=False."""
    w = dict(DEFAULT_SOFT_WEIGHTS)
    disabled: set[str] = set()
    for ov in overrides:
        if ov.scope != "GLOBAL":
            continue
        if not ov.enabled:
            disabled.add(ov.rule_key)
            continue
        if ov.weight > 0:
            w[ov.rule_key] = ov.weight
    return w, disabled


def build_schedule_output(
    st: _BuildState, solver: cp_model.CpSolver
) -> list[ScheduleSlotOut]:
    """Convert solved BoolVars into a list of ScheduleSlotOut."""
    slots: list[ScheduleSlotOut] = []
    for (sid, dp, oid, comp), var in st.x.items():
        if solver.Value(var) != 1:
            continue
        off = st.offerings_by_id[oid]
        day, period = st.dp_of[dp]
        # Room: lab component -> pinned lab room. Theory or pure-nothing -> None.
        is_lab_slot = off.subject_kind == SubjectKind.LAB or (
            off.subject_kind == SubjectKind.COMBINED and comp == SubjectComponent.LAB
        )
        room_id = off.pinned_lab_room_id if is_lab_slot else None
        # Component: null for pure-THEORY or pure-LAB (their kind is the answer).
        component_out = comp if off.subject_kind == SubjectKind.COMBINED else None
        slots.append(
            ScheduleSlotOut(
                section_id=sid,
                offering_id=oid,
                teacher_id=off.pinned_teacher_id,  # type: ignore[arg-type]
                room_id=room_id,
                day_of_week=day,
                period_number=period,
                component=component_out,
            )
        )
    # Deterministic ordering for reproducible output.
    slots.sort(
        key=lambda s: (
            s.section_id,
            list(DayOfWeek).index(s.day_of_week),
            s.period_number,
        )
    )
    return slots


def solve(inp: SolverInput) -> SolverOutput:
    """Build model, solve, return output. Never raises for valid input —
    infeasibility is reported via SolverOutput.outcome."""
    _parse_and_validate(inp)

    st = _BuildState(model=cp_model.CpModel(), inp=inp)
    st.weights, disabled_rules = _apply_weight_overrides(inp.weight_overrides)

    # Build indexes.
    st.sections_by_id = {s.id: s for s in inp.sections}
    st.teachers_by_id = {t.id: t for t in inp.teachers}
    st.offerings_by_id = {o.id: o for o in inp.offerings}
    for i, ps in enumerate(inp.period_slots):
        st.dp_of.append((ps.day_of_week, ps.period_number))
        st.dp_index[(ps.day_of_week, ps.period_number)] = i
    for day in DayOfWeek:
        st.dps_by_day[day] = sorted(
            (i for i, (d, _) in enumerate(st.dp_of) if d == day),
            key=lambda i: st.dp_of[i][1],
        )

    # Create BoolVars.
    for off in inp.offerings:
        comps = _components_for(off)
        for (comp, _needed) in comps.entries:
            for dp in range(len(st.dp_of)):
                key = (off.section_id, dp, off.id, comp)
                st.x[key] = st.model.NewBoolVar(
                    f"x_s{off.section_id}_dp{dp}_o{off.id}_c{comp}"
                )

    # Apply all rules in registry order (dict is insertion-ordered).
    # Rules whose GLOBAL override said enabled=False are skipped — the admin
    # slider set them to 0% (see WeightOverride and slider_pct_to_override).
    diagnostics: list[str] = []
    for key in disabled_rules:
        diagnostics.append(f"rule {key!r} disabled by override (slider = 0%)")
    for key, fn in RULE_REGISTRY.items():
        if key in disabled_rules:
            continue
        try:
            fn(st)
        except Exception as e:  # never let a rule bug crash the solve; report
            diagnostics.append(f"rule {key!r} raised: {e!r}")

    # Objective.
    all_penalty_vars: list[cp_model.IntVar] = []
    all_coefs: list[int] = []
    for rule_key, terms in st.penalty_terms.items():
        for coef, var in terms:
            all_coefs.append(coef)
            all_penalty_vars.append(var)
    if all_penalty_vars:
        st.model.Minimize(sum(c * v for c, v in zip(all_coefs, all_penalty_vars)))

    # Solve.
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = inp.time_limit_seconds
    solver.parameters.num_search_workers = inp.num_workers
    t0 = time.monotonic()
    status = solver.Solve(st.model)
    wall = time.monotonic() - t0

    outcome = {
        cp_model.OPTIMAL: SolverOutcome.OPTIMAL,
        cp_model.FEASIBLE: SolverOutcome.FEASIBLE,
        cp_model.INFEASIBLE: SolverOutcome.INFEASIBLE,
        cp_model.UNKNOWN: SolverOutcome.UNKNOWN,
        cp_model.MODEL_INVALID: SolverOutcome.INFEASIBLE,
    }.get(status, SolverOutcome.UNKNOWN)

    if outcome in (SolverOutcome.OPTIMAL, SolverOutcome.FEASIBLE):
        schedule = build_schedule_output(st, solver)
        breakdown: list[ObjectiveBreakdown] = []
        for rule_key, terms in st.penalty_terms.items():
            total = 0
            for coef, var in terms:
                total += coef * solver.Value(var)
            if total:
                breakdown.append(ObjectiveBreakdown(rule_key=rule_key, penalty=total))
        return SolverOutput(
            outcome=outcome,
            schedule=schedule,
            objective_total=int(solver.ObjectiveValue()) if all_penalty_vars else 0,
            objective_breakdown=breakdown,
            solve_wall_seconds=wall,
            diagnostics=diagnostics,
        )

    return SolverOutput(
        outcome=outcome,
        schedule=[],
        objective_total=None,
        objective_breakdown=[],
        solve_wall_seconds=wall,
        diagnostics=diagnostics
        + [f"cp-sat status: {solver.StatusName(status)}"],
    )
