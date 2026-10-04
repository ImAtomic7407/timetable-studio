"""
Standard timetable-quality metrics computed against a solved SolverOutput.

Metric names / conventions borrowed from the ITC-2007 curriculum-based
timetabling benchmark (RoomStability, MinimumWorkingDays,
CurriculumCompactness, RoomCapacity) adapted to this project's shape, plus
a few we already care about internally (subject spread across days,
same-period-across-days, teacher fragmentation, free-period placement).

USAGE:
    python3 tests/metrics.py <solver_out.json> [solver_in.json]

The input JSON is optional; if provided, metrics that need input context
(e.g. how many periods the section actually has, which subject an
offering represents) become richer. Without it, metrics infer from the
output alone.
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from statistics import mean, pstdev


DAY_ORDER = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"]


def load(path: str) -> dict:
    return json.load(open(path))


def metric_subject_spread(out: dict, inp: dict | None) -> dict:
    """MinimumWorkingDays analogue: for each (section, offering), fraction of
    weekly slots landing on distinct days. 1.0 = every slot on a different
    day (best). Lower = clumped.

    Reports mean, min, and count of offerings with spread < 1.0."""
    slots_by_off: dict[tuple[str, str], list[str]] = defaultdict(list)
    for s in out["schedule"]:
        slots_by_off[(s["section_id"], s["offering_id"])].append(s["day_of_week"])
    ratios = []
    imperfect: list[tuple[str, str, float]] = []
    for (sec, off), days in slots_by_off.items():
        if not days:
            continue
        r = len(set(days)) / len(days)
        ratios.append(r)
        if r < 1.0:
            imperfect.append((sec, off, r))
    return {
        "offerings_measured": len(ratios),
        "spread_ratio_mean": round(mean(ratios), 3) if ratios else None,
        "spread_ratio_min": round(min(ratios), 3) if ratios else None,
        "offerings_with_repeated_day": len(imperfect),
        "worst_examples": sorted(imperfect, key=lambda x: x[2])[:5],
    }


def metric_curriculum_compactness(out: dict, inp: dict | None) -> dict:
    """ITC-2007 CurriculumCompactness: 2 penalty units per ISOLATED lecture
    for a section — a scheduled slot with no adjacent-period scheduled slot
    for the same section, i.e. sandwiched by free periods on both sides.

    Applied per (section, day). Adjacent = period_number ± 1."""
    # Group by section-day, list of period_numbers occupied.
    by_sd: dict[tuple[str, str], set[int]] = defaultdict(set)
    for s in out["schedule"]:
        by_sd[(s["section_id"], s["day_of_week"])].add(s["period_number"])

    total_isolated = 0
    total_slots = sum(len(v) for v in by_sd.values())
    for (sec, day), periods in by_sd.items():
        for p in periods:
            neighbors_occupied = ((p - 1) in periods) or ((p + 1) in periods)
            if not neighbors_occupied:
                total_isolated += 1
    return {
        "total_scheduled_slots": total_slots,
        "isolated_lectures": total_isolated,
        "isolated_pct": round(100.0 * total_isolated / total_slots, 2) if total_slots else 0.0,
        "penalty_score_ITC": total_isolated * 2,  # ITC-2007 formula
    }


def metric_same_period_across_consecutive_days(out: dict, inp: dict | None) -> dict:
    """User's requested metric: penalty for the same subject hitting the
    same period on two consecutive days (Maths at P1 both Mon and Tue is
    monotonous). Counts such (section, offering, period) events."""
    slots_by_key: dict[tuple[str, str, int], set[str]] = defaultdict(set)
    for s in out["schedule"]:
        slots_by_key[(s["section_id"], s["offering_id"], s["period_number"])].add(
            s["day_of_week"]
        )
    consec_events = 0
    examples: list[tuple[str, str, int, str, str]] = []
    for (sec, off, period), days in slots_by_key.items():
        for i in range(len(DAY_ORDER) - 1):
            d1, d2 = DAY_ORDER[i], DAY_ORDER[i + 1]
            if d1 in days and d2 in days:
                consec_events += 1
                if len(examples) < 5:
                    examples.append((sec, off, period, d1, d2))
    return {
        "consecutive_same_period_events": consec_events,
        "examples": examples,
    }


def metric_teacher_gaps(out: dict, inp: dict | None) -> dict:
    """Teacher fragmentation: for each teacher-day, count free periods
    SANDWICHED between two teaching periods for that teacher. Lower = better.

    Uses the input's period_slots list (if given) to establish which
    periods exist on which day; otherwise infers from the output alone."""
    day_period_grid: dict[str, list[int]] = defaultdict(list)
    if inp is not None:
        for ps in inp["period_slots"]:
            day_period_grid[ps["day_of_week"]].append(ps["period_number"])
    else:
        for s in out["schedule"]:
            day_period_grid[s["day_of_week"]].append(s["period_number"])
    for d in day_period_grid:
        day_period_grid[d] = sorted(set(day_period_grid[d]))

    by_td: dict[tuple[str, str], set[int]] = defaultdict(set)
    for s in out["schedule"]:
        by_td[(s["teacher_id"], s["day_of_week"])].add(s["period_number"])

    total_gaps = 0
    total_teacher_days = 0
    max_gap = 0
    for (tid, day), periods in by_td.items():
        if not periods:
            continue
        total_teacher_days += 1
        # Any period between min and max that is NOT taught is a gap.
        lo, hi = min(periods), max(periods)
        gaps = 0
        for p in range(lo + 1, hi):
            if p not in periods and p in day_period_grid.get(day, []):
                gaps += 1
        total_gaps += gaps
        max_gap = max(max_gap, gaps)
    return {
        "total_teacher_gap_periods": total_gaps,
        "teacher_days_active": total_teacher_days,
        "avg_gap_per_teacher_day": round(total_gaps / total_teacher_days, 3) if total_teacher_days else 0.0,
        "max_gap_in_one_teacher_day": max_gap,
    }


def metric_teacher_load_balance(out: dict, inp: dict | None) -> dict:
    """Standard deviation of daily period count per teacher, averaged across
    teachers. Lower = more balanced (matches our soft `daily_load_evenness`)."""
    by_td: Counter[tuple[str, str]] = Counter()
    for s in out["schedule"]:
        by_td[(s["teacher_id"], s["day_of_week"])] += 1
    per_teacher_daily_counts: dict[str, list[int]] = defaultdict(list)
    for (tid, day), cnt in by_td.items():
        per_teacher_daily_counts[tid].append(cnt)
    stddevs = []
    for tid, counts in per_teacher_daily_counts.items():
        if len(counts) < 2:
            stddevs.append(0.0)
        else:
            stddevs.append(pstdev(counts))
    return {
        "teachers_analyzed": len(stddevs),
        "avg_daily_load_stddev": round(mean(stddevs), 3) if stddevs else 0.0,
        "worst_teacher_stddev": round(max(stddevs), 3) if stddevs else 0.0,
    }


def metric_free_period_placement(out: dict, inp: dict) -> dict:
    """% of section free-periods that land as the LAST period of their day
    (higher = more student-friendly). Requires inp for period grid."""
    day_period_grid: dict[str, list[int]] = defaultdict(list)
    for ps in inp["period_slots"]:
        day_period_grid[ps["day_of_week"]].append(ps["period_number"])
    for d in day_period_grid:
        day_period_grid[d] = sorted(set(day_period_grid[d]))
    last_of_day: dict[str, int] = {d: max(ps) for d, ps in day_period_grid.items()}

    scheduled: set[tuple[str, str, int]] = set()
    for s in out["schedule"]:
        scheduled.add((s["section_id"], s["day_of_week"], s["period_number"]))

    total_free = 0
    end_of_day_free = 0
    for section in inp["sections"]:
        for day, periods in day_period_grid.items():
            for p in periods:
                if (section["id"], day, p) not in scheduled:
                    total_free += 1
                    if p == last_of_day[day]:
                        end_of_day_free += 1
    return {
        "total_free_periods": total_free,
        "end_of_day_free_periods": end_of_day_free,
        "end_of_day_pct": round(100.0 * end_of_day_free / total_free, 2) if total_free else 0.0,
    }


def metric_free_period_spread(out: dict, inp: dict) -> dict:
    """Count of adjacent-day pairs where BOTH days have a free period for
    the same section. Lower = better spread."""
    day_period_grid: dict[str, list[int]] = defaultdict(list)
    for ps in inp["period_slots"]:
        day_period_grid[ps["day_of_week"]].append(ps["period_number"])
    for d in day_period_grid:
        day_period_grid[d] = sorted(set(day_period_grid[d]))

    scheduled: set[tuple[str, str, int]] = set()
    for s in out["schedule"]:
        scheduled.add((s["section_id"], s["day_of_week"], s["period_number"]))

    def section_has_free(section_id: str, day: str) -> bool:
        for p in day_period_grid.get(day, []):
            if (section_id, day, p) not in scheduled:
                return True
        return False

    adjacent_clumps = 0
    for section in inp["sections"]:
        for i in range(len(DAY_ORDER) - 1):
            if section_has_free(section["id"], DAY_ORDER[i]) and section_has_free(
                section["id"], DAY_ORDER[i + 1]
            ):
                adjacent_clumps += 1
    return {
        "adjacent_free_day_pairs": adjacent_clumps,
    }


def metric_specialization_use(out: dict, inp: dict) -> dict:
    """% of assignments where the teacher had PRIMARY specialization for the
    subject (rest are SECONDARY). Higher = better teacher-subject match."""
    # Build teacher_id + subject_id -> tier
    tier_of: dict[tuple[str, str], str] = {}
    for t in inp["teachers"]:
        for sp in t["specializations"]:
            tier_of[(t["id"], sp["subject_id"])] = sp["tier"]
    off_subject: dict[str, str] = {o["id"]: o["subject_id"] for o in inp["offerings"]}
    primary = secondary = unknown = 0
    for s in out["schedule"]:
        subj = off_subject.get(s["offering_id"])
        if subj is None:
            unknown += 1
            continue
        tier = tier_of.get((s["teacher_id"], subj))
        if tier == "PRIMARY":
            primary += 1
        elif tier == "SECONDARY":
            secondary += 1
        else:
            unknown += 1
    total = primary + secondary + unknown
    return {
        "assignments_primary": primary,
        "assignments_secondary": secondary,
        "assignments_uncategorized": unknown,
        "primary_pct": round(100.0 * primary / total, 2) if total else 0.0,
    }


def all_metrics(out: dict, inp: dict) -> dict:
    return {
        "solve": {
            "outcome": out["outcome"],
            "assignments": len(out["schedule"]),
            "objective_total": out["objective_total"],
            "solve_wall_seconds": round(out["solve_wall_seconds"], 3),
        },
        "subject_spread": metric_subject_spread(out, inp),
        "curriculum_compactness_ITC": metric_curriculum_compactness(out, inp),
        "same_period_across_consecutive_days": metric_same_period_across_consecutive_days(out, inp),
        "teacher_gaps": metric_teacher_gaps(out, inp),
        "teacher_load_balance": metric_teacher_load_balance(out, inp),
        "free_period_placement": metric_free_period_placement(out, inp),
        "free_period_spread": metric_free_period_spread(out, inp),
        "specialization_use": metric_specialization_use(out, inp),
    }


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("usage: metrics.py <solver_out.json> [solver_in.json]", file=sys.stderr)
        sys.exit(1)
    out = load(sys.argv[1])
    inp = load(sys.argv[2]) if len(sys.argv) > 2 else {"period_slots": [], "sections": [], "teachers": [], "offerings": []}
    print(json.dumps(all_metrics(out, inp), indent=2, default=str))
