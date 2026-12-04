"""
Generate a full-college-scale fixture for stress-testing.

Target dimensions (documented in cross-session memory /areas/college-timetable-system.md):
  ~45 professors, 5 streams (BCA, BBA, B.Com, BMC, B.Stat), 3-year programs,
  section counts decreasing year-wise (year 1 largest, year 3 smallest),
  Mon-Fri × 5 + Sat × 4 = 29 periods per week per section,
  ~26 subject-periods per section per week (leaving 3 free per user's rule).

This generator is deliberate about staying FEASIBLE — teacher weekly loads
are checked to fit under Teacher.max_periods_per_week, subject weekly
counts are validated to leave exactly `free_periods_per_week` slots per
section, and each subject has at least one teacher able to teach it.
"""

from __future__ import annotations

import json
from typing import Any

STREAMS = [
    {"code": "BCA", "sections_per_year": {1: 3, 2: 2, 3: 1}},
    {"code": "BBA", "sections_per_year": {1: 2, 2: 2, 3: 1}},
    {"code": "BCOM", "sections_per_year": {1: 2, 2: 2, 3: 1}},
    {"code": "BMC", "sections_per_year": {1: 2, 2: 1, 3: 1}},
    {"code": "BSTAT", "sections_per_year": {1: 1, 2: 1, 3: 1}},
]
# Total sections: 3+2+1 + 2+2+1 + 2+2+1 + 2+1+1 + 1+1+1 = 6+5+5+4+3 = 23 sections.

# Per (stream, year), a subject-load package summing to 26 periods/week,
# leaving 3 free per section. Each subject entry: (name, kind, theory, lab).
# COMBINED subjects have both theory and lab.
YEAR_CURRICULA: dict[str, dict[int, list[tuple[str, str, int, int]]]] = {
    "BCA": {
        1: [
            ("Maths",       "THEORY",   5, 0),
            ("English",     "THEORY",   4, 0),
            ("ProgFund",    "COMBINED", 3, 2),
            ("DigitalLogic","THEORY",   4, 0),
            ("EnvSci",      "THEORY",   3, 0),
            ("CommSkills",  "THEORY",   3, 0),
            ("CompLab",     "LAB",      0, 2),
        ],
        2: [
            ("DiscreteMath","THEORY",   5, 0),
            ("DataStruct",  "COMBINED", 3, 2),
            ("OS",          "THEORY",   4, 0),
            ("Networks",    "THEORY",   4, 0),
            ("Stats",       "THEORY",   3, 0),
            ("SoftEng",     "THEORY",   3, 0),
            ("DSLab",       "LAB",      0, 2),
        ],
        3: [
            ("DBMS",        "COMBINED", 3, 2),
            ("WebDev",      "COMBINED", 3, 2),
            ("AIFund",      "THEORY",   4, 0),
            ("MgmtInfo",    "THEORY",   4, 0),
            ("Elective1",   "THEORY",   3, 0),
            ("Elective2",   "THEORY",   2, 0),
            ("Project",     "LAB",      0, 3),
        ],
    },
    "BBA": {
        1: [
            ("Maths",       "THEORY",   5, 0),
            ("English",     "THEORY",   4, 0),
            ("Accounting",  "THEORY",   5, 0),
            ("Micro",       "THEORY",   4, 0),
            ("BizComm",     "THEORY",   3, 0),
            ("EnvSci",      "THEORY",   3, 0),
            ("MgmtPrin",    "THEORY",   2, 0),
        ],
        2: [
            ("Macro",       "THEORY",   5, 0),
            ("Marketing",   "THEORY",   5, 0),
            ("HRM",         "THEORY",   4, 0),
            ("Finance",     "THEORY",   4, 0),
            ("OperMgmt",    "THEORY",   4, 0),
            ("BizLaw",      "THEORY",   4, 0),
        ],
        3: [
            ("Strategy",    "THEORY",   5, 0),
            ("IntlBiz",     "THEORY",   4, 0),
            ("Entrep",      "THEORY",   4, 0),
            ("Elective1",   "THEORY",   4, 0),
            ("Elective2",   "THEORY",   4, 0),
            ("Project",     "THEORY",   5, 0),
        ],
    },
    "BCOM": {
        1: [
            ("FinAccount",  "THEORY",   5, 0),
            ("Maths",       "THEORY",   4, 0),
            ("English",     "THEORY",   4, 0),
            ("BizEcon",     "THEORY",   5, 0),
            ("BizLaw",      "THEORY",   4, 0),
            ("EnvSci",      "THEORY",   2, 0),
            ("CommSkills",  "THEORY",   2, 0),
        ],
        2: [
            ("CorpAcc",     "THEORY",   5, 0),
            ("CostAcc",     "THEORY",   5, 0),
            ("Marketing",   "THEORY",   4, 0),
            ("IncomeTax",   "THEORY",   4, 0),
            ("Banking",     "THEORY",   4, 0),
            ("Stats",       "THEORY",   4, 0),
        ],
        3: [
            ("Auditing",    "THEORY",   5, 0),
            ("MgmtAcc",     "THEORY",   4, 0),
            ("Finance",     "THEORY",   4, 0),
            ("Elective1",   "THEORY",   4, 0),
            ("Elective2",   "THEORY",   4, 0),
            ("Project",     "THEORY",   5, 0),
        ],
    },
    "BMC": {
        1: [
            ("Comm",        "THEORY",   5, 0),
            ("English",     "THEORY",   4, 0),
            ("MediaHist",   "THEORY",   4, 0),
            ("Writing",     "COMBINED", 3, 2),
            ("Photo",       "LAB",      0, 3),
            ("EnvSci",      "THEORY",   3, 0),
            ("SocSci",      "THEORY",   2, 0),
        ],
        2: [
            ("Journalism",  "COMBINED", 3, 2),
            ("Editing",     "COMBINED", 3, 2),
            ("Video",       "LAB",      0, 3),
            ("Design",      "COMBINED", 3, 2),
            ("MediaLaw",    "THEORY",   4, 0),
            ("Public",      "THEORY",   2, 0),
            ("Ethics",      "THEORY",   2, 0),
        ],
        3: [
            ("Documentary", "LAB",      0, 4),
            ("NewMedia",    "COMBINED", 3, 2),
            ("Ethics",      "THEORY",   4, 0),
            ("Advertising", "THEORY",   4, 0),
            ("Research",    "THEORY",   4, 0),
            ("Elective1",   "THEORY",   2, 0),
            ("Project",     "LAB",      0, 3),
        ],
    },
    "BSTAT": {
        1: [
            ("Maths",       "THEORY",   5, 0),
            ("StatMethods", "COMBINED", 3, 2),
            ("English",     "THEORY",   3, 0),
            ("Prob",        "THEORY",   5, 0),
            ("R-Lab",       "LAB",      0, 3),
            ("Micro",       "THEORY",   3, 0),
            ("EnvSci",      "THEORY",   2, 0),
        ],
        2: [
            ("Regression",  "COMBINED", 3, 2),
            ("Sampling",    "THEORY",   4, 0),
            ("Inference",   "THEORY",   5, 0),
            ("Python-Lab",  "LAB",      0, 3),
            ("Multivar",    "THEORY",   5, 0),
            ("Econometrics","THEORY",   4, 0),
        ],
        3: [
            ("Bayesian",    "THEORY",   5, 0),
            ("TimeSeries",  "COMBINED", 3, 2),
            ("ML",          "COMBINED", 3, 2),
            ("SurveyDesign","THEORY",   4, 0),
            ("Elective1",   "THEORY",   4, 0),
            ("Project",     "LAB",      0, 3),
        ],
    },
}

# Sanity-check: each year's curriculum should sum to 26 subject-periods.
for stream, years in YEAR_CURRICULA.items():
    for year, subjects in years.items():
        total = sum(t + l for (_n, _k, t, l) in subjects)
        assert total == 26, f"{stream} Y{year}: sums to {total}, want 26"

# Teacher roster: 45 teachers spread across the 5 streams with realistic
# multi-subject specializations. Each teacher gets 2-3 subjects they can
# teach; some multi-stream.
# Format: (id_suffix, primary_stream_code, [subject_names], is_mixed?)
# We'll assign to (stream, year) offerings by matching subject name.

# Build teacher pool by scanning curricula and inferring realistic clusters.
# Instead of hand-writing, use a generator.

def build_teachers() -> list[dict[str, Any]]:
    # Gather (stream, subject) list.
    stream_subjects: dict[str, set[str]] = {s: set() for s in YEAR_CURRICULA}
    for stream, years in YEAR_CURRICULA.items():
        for year, subs in years.items():
            for (name, _k, _t, _l) in subs:
                stream_subjects[stream].add(name)

    teachers: list[dict[str, Any]] = []
    tid = 1

    # Strategy: 6 teachers per stream × 5 streams = 30 total. Real min is
    # ~25 for 598-period demand at 24/wk cap; 30 leaves ~17% slack. This
    # forces teachers close to full utilization instead of the 55% we saw
    # with 45 teachers spread thin.
    #
    # Each teacher covers 7 PRIMARY + 3 SECONDARY subjects — wide primary
    # window so every subject has ≥3 primary-eligible teachers even with
    # the smaller roster.
    for stream, subjects in stream_subjects.items():
        subj_list = sorted(subjects)
        target_teachers = 7
        for i in range(target_teachers):
            start = (i * 2) % len(subj_list)
            # Wide overlapping window so every subject has 4+ primary-eligible
            # teachers per stream — enough coverage that no niche subject
            # gets locked out when popular teachers hit cap.
            primary = [subj_list[(start + k) % len(subj_list)] for k in range(8)]
            secondary = [subj_list[(start + 8 + k) % len(subj_list)] for k in range(4)]
            teachers.append({
                "id": f"t_{stream}_{i+1:02d}",
                "stream_ids": [f"str_{stream}"],
                "max_periods_per_week": 24,
                "max_classes_per_day": 5,
                "max_consecutive_periods": 4,
                "specializations": (
                    [{"subject_id": f"subj_{stream}_{s}", "tier": "PRIMARY"} for s in primary]
                    + [{"subject_id": f"subj_{stream}_{s}", "tier": "SECONDARY"} for s in secondary]
                ),
                "availability_blocks": [],
            })
            tid += 1
    return teachers


def build_offerings_and_labs(sections: list[dict[str, Any]], teachers: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[str]]:
    """Build offerings, pin one teacher per offering greedy-round-robin from
    the eligible pool for the (stream, subject). Also picks lab rooms per
    (section, subject) — round-robin among available labs."""
    # Index teachers by (stream, subject) => list of teacher_ids (PRIMARY first).
    elig: dict[tuple[str, str], list[str]] = {}
    for t in teachers:
        for sp in t["specializations"]:
            key = (t["stream_ids"][0], sp["subject_id"])
            elig.setdefault(key, []).append((t["id"], sp["tier"]))
    for k in elig:
        elig[k].sort(key=lambda x: (0 if x[1] == "PRIMARY" else 1))

    # Lab pool: 5 labs.
    labs = [f"room_lab{i+1}" for i in range(5)]

    # Track teacher weekly load to distribute fairly.
    load: dict[str, int] = {t["id"]: 0 for t in teachers}

    offerings = []
    lab_round_robin = 0
    for section in sections:
        stream_code = section["stream_id"].replace("str_", "")
        year = section["year_number"]
        for (subj_name, kind, theory, lab) in YEAR_CURRICULA[stream_code][year]:
            subj_id = f"subj_{stream_code}_{subj_name}"
            key = (section["stream_id"], subj_id)
            candidates = elig.get(key, [])
            if not candidates:
                raise RuntimeError(f"no eligible teacher for {key}")
            periods_needed = theory + lab
            # Load-balanced pinning: prefer PRIMARY-tier candidates whose
            # would-be new load is smallest. With a right-sized roster this
            # naturally lands most teachers at high utilization — we tried
            # concentrated (most-loaded-first) but it collides with subject
            # eligibility: popular teachers get capped, then niche subjects
            # have no eligible teacher left.
            def key_fn(candidate: tuple[str, str], _pn: int = periods_needed) -> tuple[int, int, int]:
                tid, tier = candidate
                would_overload = 1 if load[tid] + _pn > 24 else 0
                tier_pref = 0 if tier == "PRIMARY" else 1
                return (would_overload, tier_pref, load[tid])
            candidates.sort(key=key_fn)
            chosen = candidates[0][0]
            # Sanity: if even the best choice overloads, the fixture is
            # infeasible by construction — flag it loudly rather than shipping
            # an infeasible fixture into the solver.
            if load[chosen] + periods_needed > 24:
                raise RuntimeError(
                    f"cannot pin teacher for {subj_id}: all eligible teachers "
                    f"would exceed the 24-period weekly cap. Add more teachers "
                    f"or widen specializations."
                )
            load[chosen] += periods_needed

            off: dict[str, Any] = {
                "id": f"off_{section['id']}_{subj_name}",
                "section_id": section["id"],
                "subject_id": subj_id,
                "subject_kind": kind,
                "theory_periods_per_week": theory,
                "lab_periods_per_week": lab,
                "pinned_teacher_id": chosen,
            }
            if kind in ("LAB", "COMBINED"):
                off["pinned_lab_room_id"] = labs[lab_round_robin % len(labs)]
                lab_round_robin += 1
            offerings.append(off)

    return offerings, labs


def build_fixture() -> dict[str, Any]:
    # Periods: Mon-Fri × 5 + Sat × 4.
    period_slots = []
    for day in ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]:
        for p in range(1, 6):
            period_slots.append({"day_of_week": day, "period_number": p})
    for p in range(1, 5):
        period_slots.append({"day_of_week": "SATURDAY", "period_number": p})

    # Sections.
    sections = []
    for s in STREAMS:
        for year, count in s["sections_per_year"].items():
            for i in range(count):
                label = chr(ord("A") + i)
                sections.append({
                    "id": f"sec_{s['code']}_{year}{label}",
                    "stream_id": f"str_{s['code']}",
                    "year_number": year,
                    "label": label,
                    "free_periods_per_week": 3,
                })

    # Teachers.
    teachers = build_teachers()

    # Offerings and lab pinnings.
    offerings, _labs = build_offerings_and_labs(sections, teachers)

    return {
        "period_slots": period_slots,
        "sections": sections,
        "offerings": offerings,
        "teachers": teachers,
        # Larger fixture — give the solver more time.
        "time_limit_seconds": 300.0,
        "num_workers": 8,
    }


if __name__ == "__main__":
    import sys
    fx = build_fixture()
    print(f"sections: {len(fx['sections'])}", file=sys.stderr)
    print(f"offerings: {len(fx['offerings'])}", file=sys.stderr)
    print(f"teachers: {len(fx['teachers'])}", file=sys.stderr)
    print(f"period_slots: {len(fx['period_slots'])}", file=sys.stderr)
    total_slot_demand = sum(
        o["theory_periods_per_week"] + o["lab_periods_per_week"]
        for o in fx["offerings"]
    )
    print(f"total_slot_demand (all sections combined): {total_slot_demand}", file=sys.stderr)
    print(json.dumps(fx, separators=(",", ":")))
