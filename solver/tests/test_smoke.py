"""
End-to-end smoke test. Runs the solver on the tiny fixture and asserts that
the resulting schedule satisfies every hard constraint the solver claims to
enforce. If the solver has a bug — a rule function that no-ops when it
shouldn't, or a variable indexing error that silently produces an invalid
schedule — this test catches it.

This is deliberately paranoid: for each hard constraint, we re-verify it
against the solver's output rather than trusting the solver. If any solver
change silently drops a constraint, this test fails loudly.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from pathlib import Path

import pytest

from solver.engine import solve
from solver.models import (
    DayOfWeek,
    SolverInput,
    SolverOutcome,
    SubjectComponent,
    SubjectKind,
)

FIXTURE = Path(__file__).parent / "fixtures" / "tiny_input.json"


@pytest.fixture(scope="module")
def solved():
    inp = SolverInput.model_validate(json.loads(FIXTURE.read_text()))
    out = solve(inp)
    return inp, out


def test_outcome_is_feasible_or_optimal(solved):
    _inp, out = solved
    assert out.outcome in (SolverOutcome.OPTIMAL, SolverOutcome.FEASIBLE), (
        f"solver returned {out.outcome}, diagnostics={out.diagnostics}"
    )


def test_diagnostics_empty(solved):
    """No rule function should have raised during build."""
    _inp, out = solved
    assert out.diagnostics == [], out.diagnostics


def test_each_offering_hits_exact_weekly_count(solved):
    """subject_weekly_quota — every offering fills exactly its (theory + lab)
    weekly count."""
    inp, out = solved
    slots_by_offering = Counter(s.offering_id for s in out.schedule)
    for off in inp.offerings:
        want = off.theory_periods_per_week + off.lab_periods_per_week
        got = slots_by_offering[off.id]
        assert got == want, f"{off.id}: got {got} slots, want {want}"


def test_combined_subject_component_counts(solved):
    """COMBINED offerings: theory-component slots = theory_periods, lab = lab."""
    inp, out = solved
    for off in inp.offerings:
        if off.subject_kind != SubjectKind.COMBINED:
            continue
        theory_ct = sum(
            1
            for s in out.schedule
            if s.offering_id == off.id and s.component == SubjectComponent.THEORY
        )
        lab_ct = sum(
            1
            for s in out.schedule
            if s.offering_id == off.id and s.component == SubjectComponent.LAB
        )
        assert theory_ct == off.theory_periods_per_week
        assert lab_ct == off.lab_periods_per_week


def test_no_section_double_booked(solved):
    """section_clash — at most one slot per (section, day, period)."""
    _inp, out = solved
    seen: set[tuple[str, DayOfWeek, int]] = set()
    for s in out.schedule:
        key = (s.section_id, s.day_of_week, s.period_number)
        assert key not in seen, f"section {s.section_id} double-booked at {key}"
        seen.add(key)


def test_no_teacher_double_booked(solved):
    """teacher_clash."""
    _inp, out = solved
    seen: set[tuple[str, DayOfWeek, int]] = set()
    for s in out.schedule:
        key = (s.teacher_id, s.day_of_week, s.period_number)
        assert key not in seen, f"teacher {s.teacher_id} double-booked at {key}"
        seen.add(key)


def test_no_room_double_booked(solved):
    """room_clash — lab rooms cannot be assigned to two sections in the same
    period. (Theory rooms are None in v1; nothing to check for those.)"""
    _inp, out = solved
    seen: set[tuple[str, DayOfWeek, int]] = set()
    for s in out.schedule:
        if s.room_id is None:
            continue
        key = (s.room_id, s.day_of_week, s.period_number)
        assert key not in seen, f"room {s.room_id} double-booked at {key}"
        seen.add(key)


def test_teacher_weekly_and_daily_caps(solved):
    """teacher_weekly_cap + teacher_daily_cap."""
    inp, out = solved
    teachers_by_id = {t.id: t for t in inp.teachers}
    weekly: Counter[str] = Counter()
    daily: Counter[tuple[str, DayOfWeek]] = Counter()
    for s in out.schedule:
        weekly[s.teacher_id] += 1
        daily[(s.teacher_id, s.day_of_week)] += 1
    for tid, ct in weekly.items():
        assert ct <= teachers_by_id[tid].max_periods_per_week, (
            f"teacher {tid}: weekly {ct} > cap"
        )
    for (tid, day), ct in daily.items():
        assert ct <= teachers_by_id[tid].max_classes_per_day, (
            f"teacher {tid} on {day}: daily {ct} > cap"
        )


def test_max_consecutive(solved):
    """max_consecutive: no teacher teaches more than
    teacher.max_consecutive_periods in a row EXCEPT ≤ 1 exception day per
    week (the "full day" to hit weekly load — see engine._rule_max_consecutive).
    """
    inp, out = solved
    teachers_by_id = {t.id: t for t in inp.teachers}
    by_teacher_day: dict[tuple[str, DayOfWeek], list[int]] = defaultdict(list)
    for s in out.schedule:
        by_teacher_day[(s.teacher_id, s.day_of_week)].append(s.period_number)
    # For each teacher, count the number of days where the longest run
    # exceeds their cap. That count must be ≤ 1 (the WEEKLY_EXCEPTION_BUDGET
    # in engine._rule_max_consecutive).
    exception_days_per_teacher: dict[str, int] = defaultdict(int)
    for (tid, day), periods in by_teacher_day.items():
        periods.sort()
        limit = teachers_by_id[tid].max_consecutive_periods
        run = 1
        best = 1
        for i in range(1, len(periods)):
            if periods[i] == periods[i - 1] + 1:
                run += 1
                best = max(best, run)
            else:
                run = 1
        if best > limit:
            exception_days_per_teacher[tid] += 1
    for tid, ct in exception_days_per_teacher.items():
        assert ct <= 1, (
            f"teacher {tid}: {ct} days exceed max_consecutive cap; "
            f"only 1 exception day/week is allowed"
        )


def test_free_periods_per_day_at_most_one_per_section(solved):
    """free_period_per_day_max."""
    inp, out = solved
    # Build the set of (section, day, period) that ARE assigned.
    assigned = {(s.section_id, s.day_of_week, s.period_number) for s in out.schedule}
    # Group PeriodSlots by day
    slots_by_day: dict[DayOfWeek, list[int]] = defaultdict(list)
    for ps in inp.period_slots:
        slots_by_day[ps.day_of_week].append(ps.period_number)
    for section in inp.sections:
        for day, periods in slots_by_day.items():
            frees = sum(
                1 for p in periods if (section.id, day, p) not in assigned
            )
            assert frees <= 1, f"section {section.id} on {day}: {frees} frees > 1"


def test_no_free_period_at_first_period(solved):
    """free_period_not_first."""
    inp, out = solved
    assigned = {(s.section_id, s.day_of_week, s.period_number) for s in out.schedule}
    slots_by_day: dict[DayOfWeek, list[int]] = defaultdict(list)
    for ps in inp.period_slots:
        slots_by_day[ps.day_of_week].append(ps.period_number)
    for section in inp.sections:
        for day, periods in slots_by_day.items():
            if not periods:
                continue
            first = min(periods)
            if first != 1:
                continue  # this day has no P1 slot; skip
            assert (section.id, day, first) in assigned, (
                f"section {section.id} on {day}: P1 is free (violates not_first)"
            )


def test_combined_same_teacher(solved):
    """combined_same_teacher — theory and lab components of one COMBINED
    offering are taught by the same teacher (v1: trivially true because one
    pinned_teacher_id per offering; test verifies the output still reflects
    it)."""
    inp, out = solved
    for off in inp.offerings:
        if off.subject_kind != SubjectKind.COMBINED:
            continue
        teachers_seen = {s.teacher_id for s in out.schedule if s.offering_id == off.id}
        assert len(teachers_seen) == 1, (
            f"offering {off.id}: {len(teachers_seen)} teachers across components"
        )


def test_same_subject_not_consecutive(solved):
    """same_subject_not_consecutive (hard): no adjacent slots share the same
    offering, UNLESS both are lab-type (labs may be doubles). Now that we
    also enforce lab_slots_spread_across_days as hard, the lab-lab exception
    is dead code — no violation should occur in the output either way."""
    inp, out = solved
    offs_by_id = {o.id: o for o in inp.offerings}
    from collections import defaultdict as _dd
    by_sec_day = _dd(list)
    for s in out.schedule:
        by_sec_day[(s.section_id, s.day_of_week)].append(s)
    for slots in by_sec_day.values():
        slots.sort(key=lambda s: s.period_number)
        for i in range(len(slots) - 1):
            a, b = slots[i], slots[i + 1]
            if b.period_number != a.period_number + 1:
                continue  # non-adjacent
            if a.offering_id != b.offering_id:
                continue  # different subjects — fine
            # Same offering, adjacent — allowed only if both lab.
            off = offs_by_id[a.offering_id]
            def is_lab(comp):
                return off.subject_kind == SubjectKind.LAB or (
                    off.subject_kind == SubjectKind.COMBINED
                    and comp == SubjectComponent.LAB
                )
            assert is_lab(a.component) and is_lab(b.component), (
                f"section {a.section_id} on {a.day_of_week}: "
                f"same-subject non-lab adjacent slots at P{a.period_number}/P{b.period_number} "
                f"for {a.offering_id} (components {a.component!r} / {b.component!r})"
            )


def test_lab_slots_spread_across_days(solved):
    """lab_slots_spread_across_days (hard): at most one lab-type slot per
    (section, subject, day). A multi-lab-period subject lands on multiple
    different days rather than clumping on one day."""
    inp, out = solved
    offs_by_id = {o.id: o for o in inp.offerings}
    from collections import Counter as _C
    lab_counts: _C[tuple[str, str, DayOfWeek]] = _C()
    for s in out.schedule:
        off = offs_by_id[s.offering_id]
        is_lab = off.subject_kind == SubjectKind.LAB or (
            off.subject_kind == SubjectKind.COMBINED and s.component == SubjectComponent.LAB
        )
        if is_lab:
            lab_counts[(s.section_id, s.offering_id, s.day_of_week)] += 1
    for key, count in lab_counts.items():
        assert count <= 1, f"{key}: {count} lab slots on one day"


def test_lab_slots_use_pinned_room(solved):
    """pinned_lab_room — LAB component slots use their pinned room."""
    inp, out = solved
    offs_by_id = {o.id: o for o in inp.offerings}
    for s in out.schedule:
        off = offs_by_id[s.offering_id]
        is_lab = off.subject_kind == SubjectKind.LAB or (
            off.subject_kind == SubjectKind.COMBINED and s.component == SubjectComponent.LAB
        )
        if is_lab:
            assert s.room_id == off.pinned_lab_room_id, (
                f"offering {off.id} lab slot in wrong room: {s.room_id!r}"
            )
        else:
            assert s.room_id is None  # v1 doesn't schedule theory rooms
