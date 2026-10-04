"""
Pivot the master timetable (per-section) into per-teacher timetables.

The solver output already carries `teacher_id` on every ScheduleSlotOut,
so this is a pure regrouping — no re-solving, no new constraints. This is
the shape the backend API endpoint /api/teachers/{id}/schedule would
serve to a teacher's own view of their week.

USAGE:
    python3 tests/teacher_view.py <solver_out.json> [solver_in.json]

Without inp: produces JSON of every teacher's assignments.
With inp: also includes teacher metadata and a summary (weekly load,
         days worked, gap-period count).
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict


DAY_ORDER = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"]


def pivot_by_teacher(solver_out: dict, solver_in: dict | None = None) -> dict:
    """Return { teacher_id: { day: { period_number: slot } } }.

    Every slot is enriched with subject_id and stream_id when solver_in is
    given (backend has this context; the solver output alone doesn't).
    """
    # Build lookup: offering_id -> subject_id (from inp if given).
    off_subject: dict[str, str] = {}
    off_section: dict[str, str] = {}
    section_stream: dict[str, str] = {}
    if solver_in is not None:
        off_subject = {o["id"]: o["subject_id"] for o in solver_in["offerings"]}
        off_section = {o["id"]: o["section_id"] for o in solver_in["offerings"]}
        section_stream = {
            s["id"]: s["stream_id"] for s in solver_in["sections"]
        }

    by_teacher: dict[str, dict[str, dict[int, dict]]] = defaultdict(
        lambda: defaultdict(dict)
    )
    for s in solver_out["schedule"]:
        enriched = dict(s)
        subj_id = off_subject.get(s["offering_id"])
        if subj_id:
            enriched["subject_id"] = subj_id
        sec_id = off_section.get(s["offering_id"], s["section_id"])
        stream_id = section_stream.get(sec_id)
        if stream_id:
            enriched["stream_id"] = stream_id
        by_teacher[s["teacher_id"]][s["day_of_week"]][s["period_number"]] = enriched

    # Convert nested defaultdicts to plain dicts for JSON.
    return {
        tid: {day: dict(periods) for day, periods in days.items()}
        for tid, days in by_teacher.items()
    }


def teacher_summary(pivot: dict, solver_in: dict | None = None) -> dict:
    """Per-teacher summary: total periods/wk, days worked, gap periods,
    subjects taught, sections touched."""
    day_period_grid: dict[str, list[int]] = defaultdict(list)
    if solver_in is not None:
        for ps in solver_in["period_slots"]:
            day_period_grid[ps["day_of_week"]].append(ps["period_number"])
        for d in day_period_grid:
            day_period_grid[d] = sorted(set(day_period_grid[d]))

    result: dict[str, dict] = {}
    for tid, days in pivot.items():
        total_periods = 0
        gap_periods = 0
        subjects: set[str] = set()
        sections: set[str] = set()
        for day, periods in days.items():
            active = sorted(periods.keys())
            total_periods += len(active)
            for p, slot in periods.items():
                subjects.add(slot.get("subject_id") or slot["offering_id"])
                sections.add(slot["section_id"])
            if active and day_period_grid:
                # Gap periods = between-teaching frees inside teacher's day.
                lo, hi = min(active), max(active)
                for p in range(lo + 1, hi):
                    if p not in periods and p in day_period_grid.get(day, []):
                        gap_periods += 1
        result[tid] = {
            "total_periods_per_week": total_periods,
            "days_worked": len(days),
            "gap_periods": gap_periods,
            "unique_subjects": len(subjects),
            "unique_sections": len(sections),
        }
    return result


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("usage: teacher_view.py <solver_out.json> [solver_in.json]", file=sys.stderr)
        sys.exit(1)
    out = json.load(open(sys.argv[1]))
    inp = json.load(open(sys.argv[2])) if len(sys.argv) > 2 else None
    pivot = pivot_by_teacher(out, inp)
    summary = teacher_summary(pivot, inp)
    print(json.dumps({"pivot": pivot, "summary": summary}, indent=2, default=str))
