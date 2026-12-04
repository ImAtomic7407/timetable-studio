import json
import os
import pytest
from solver.v2.models import SolverInputV2
from solver.v2.solve import solve_v2

FIXTURE_PATH = os.path.join(os.path.dirname(__file__), "fixtures", "cs_school.json")

def test_cs_school_full_solve():
    assert os.path.exists(FIXTURE_PATH), "CS school fixture must exist"
    with open(FIXTURE_PATH, "r") as f:
        data = json.load(f)
    
    input_data = SolverInputV2.model_validate(data)
    input_data = input_data.model_copy(update={"timeLimitSeconds": 30})
    
    res = solve_v2(input_data)
    
    assert res.outcome in ("OPTIMAL", "FEASIBLE"), f"Expected OPTIMAL or FEASIBLE, got {res.outcome}. Diags: {res.diagnostics}"
    assert res.hardRulesBroken == 0, "Zero weight-100 rules broken"
    assert len(res.placements) > 0, "Must return placements"
    
    # Check placement counts
    placed_counts = {}
    for p in res.placements:
        key = f"{p.sectionId}::{p.subjectId}"
        placed_counts[key] = placed_counts.get(key, 0) + 1
        
    for c in input_data.classes:
        assert placed_counts.get(c.id, 0) == c.periods, f"Class {c.id} expected {c.periods} periods, got {placed_counts.get(c.id, 0)}"

    # Check lab rooms for lab classes
    lab_room_ids = {r.id for r in input_data.rooms if r.kind == "lab"}
    for p in res.placements:
        cls = next((c for c in input_data.classes if c.sectionId == p.sectionId and c.subjectId == p.subjectId), None)
        if cls and (cls.kind == "lab" or cls.roomKind == "lab"):
            assert p.roomId in lab_room_ids, f"Lab placement {p.subjectId} for {p.sectionId} must be in a lab room, got {p.roomId}"

def test_stops_once_nothing_better_turns_up():
    # The mixed-day rule leaves a gap the search can't close, so only the
    # no-improvement stop ends it before the limit.
    with open(FIXTURE_PATH, "r") as f:
        data = json.load(f)
    data["rules"] = [r for r in data["rules"] if r["id"] != "teacher-mixed-day"]
    data["rules"].append({"id": "teacher-mixed-day", "weight": 40, "params": {"max": 2}})
    data.update({"timeLimitSeconds": 90, "stallSeconds": 3})
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome in ("OPTIMAL", "FEASIBLE")
    assert res.hardRulesBroken == 0
    assert res.seconds < 60


def test_weight_100_hard_constraint():
    # Tiny fixture where teacher clash would occur
    data = {
        "slots": [{"i": 0, "day": "Monday", "period": 1}],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0]},
            {"id": "SEC-B", "year": 1, "slotIds": [0]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": True}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"},
            {"id": "SEC-B::SUB2", "sectionId": "SEC-B", "subjectId": "SUB2", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"}
        ],
        "locked": [],
        "rules": [
            {"id": "teacher-clash", "weight": 100, "params": {}}
        ],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    input_data = SolverInputV2.model_validate(data)
    res = solve_v2(input_data)
    assert res.outcome == "INFEASIBLE"

def test_impossible_precheck():
    # 5 periods needed, 4 slots available
    data = {
        "slots": [
            {"i": 0, "day": "Monday", "period": 1},
            {"i": 1, "day": "Monday", "period": 2},
            {"i": 2, "day": "Monday", "period": 3},
            {"i": 3, "day": "Monday", "period": 4}
        ],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0, 1, 2, 3]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": False}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 5, "roomId": "R1", "roomKind": "room"}
        ],
        "locked": [],
        "rules": [
            {"id": "required-classes", "weight": 100, "params": {}}
        ],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    input_data = SolverInputV2.model_validate(data)
    res = solve_v2(input_data)
    assert res.outcome == "INFEASIBLE"
    assert len(res.diagnostics) > 0

def test_locked_placement_respected():
    data = {
        "slots": [
            {"i": 0, "day": "Monday", "period": 1},
            {"i": 1, "day": "Monday", "period": 2}
        ],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0, 1]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": False}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"}
        ],
        "locked": [
            {"sectionId": "SEC-A", "slotId": 1, "subjectId": "SUB1", "teacherId": "T1", "roomId": "R1"}
        ],
        "rules": [],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    input_data = SolverInputV2.model_validate(data)
    res = solve_v2(input_data)
    assert res.outcome in ("OPTIMAL", "FEASIBLE")
    assert len(res.placements) == 1
    assert res.placements[0].slotId == 1

def test_room_clash_hard_constraint():
    data = {
        "slots": [{"i": 0, "day": "Monday", "period": 1}],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0]},
            {"id": "SEC-B", "year": 1, "slotIds": [0]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []},
            {"id": "T2", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": False}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"},
            {"id": "SEC-B::SUB2", "sectionId": "SEC-B", "subjectId": "SUB2", "kind": "theory", "teacherId": "T2", "periods": 1, "roomId": "R1", "roomKind": "room"}
        ],
        "locked": [],
        "rules": [
            {"id": "room-clash", "weight": 100, "params": {}}
        ],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome == "INFEASIBLE"

def test_teacher_unavailable_hard_constraint():
    data = {
        "slots": [{"i": 0, "day": "Monday", "period": 1}],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": [0]}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": True}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"}
        ],
        "locked": [],
        "rules": [
            {"id": "teacher-unavailable", "weight": 100, "params": {}}
        ],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome == "INFEASIBLE"

def test_subject_once_a_day_hard_constraint():
    data = {
        "slots": [
            {"i": 0, "day": "Monday", "period": 1},
            {"i": 1, "day": "Monday", "period": 2}
        ],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0, 1]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": True}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 2, "roomId": "R1", "roomKind": "room"}
        ],
        "locked": [],
        "rules": [
            {"id": "subject-once-a-day", "weight": 100, "params": {}}
        ],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome == "INFEASIBLE"

def test_teacher_daily_load_hard_constraint():
    data = {
        "slots": [
            {"i": 0, "day": "Monday", "period": 1},
            {"i": 1, "day": "Monday", "period": 2}
        ],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0, 1]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 1, "maxPerWeek": 24, "unavailableSlotIds": []}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": True}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"},
            {"id": "SEC-A::SUB2", "sectionId": "SEC-A", "subjectId": "SUB2", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"}
        ],
        "locked": [],
        "rules": [
            {"id": "teacher-daily-load", "weight": 100, "params": {}}
        ],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome == "INFEASIBLE"

def test_weight_0_disables_rule():
    data = {
        "slots": [
            {"i": 0, "day": "Monday", "period": 1},
            {"i": 1, "day": "Monday", "period": 2}
        ],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0, 1]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 1, "maxPerWeek": 24, "unavailableSlotIds": []}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": True}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"},
            {"id": "SEC-A::SUB2", "sectionId": "SEC-A", "subjectId": "SUB2", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"}
        ],
        "locked": [],
        "rules": [
            {"id": "teacher-daily-load", "weight": 0, "params": {}}
        ],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome in ("OPTIMAL", "FEASIBLE")

def test_rule_weight_priority():
    # Slot 0 avoids SUB1 under preferred-periods at weight 90, P1 free under no-first-period-free at weight 30
    data = {
        "slots": [
            {"i": 0, "day": "Monday", "period": 1},
            {"i": 1, "day": "Monday", "period": 2}
        ],
        "lunchAfter": 3,
        "sections": [
            {"id": "SEC-A", "year": 1, "slotIds": [0, 1]}
        ],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []}
        ],
        "rooms": [
            {"id": "R1", "kind": "room", "shared": True}
        ],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory", "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room", "avoidPeriods": [1]}
        ],
        "locked": [],
        "rules": [
            {"id": "preferred-periods", "weight": 90, "params": {}},
            {"id": "no-first-period-free", "weight": 30, "params": {}}
        ],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome in ("OPTIMAL", "FEASIBLE")
    assert len(res.placements) == 1
    # Weight 90 rule (avoid period 1) should be respected over weight 30 rule (no first period free)
    assert res.placements[0].slotId == 1


def _two_lab_sections(locked, rooms):
    return {
        "slots": [{"i": 0, "day": "Monday", "period": 1}, {"i": 1, "day": "Monday", "period": 2}],
        "lunchAfter": 3,
        "sections": [{"id": "SEC-A", "year": 1, "slotIds": [0, 1]}, {"id": "SEC-B", "year": 2, "slotIds": [0]}],
        "teachers": [
            {"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []},
            {"id": "T2", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []},
        ],
        "rooms": rooms,
        "classes": [
            {"id": "SEC-A::LAB", "sectionId": "SEC-A", "subjectId": "LAB", "kind": "lab", "teacherId": "T1", "periods": 1, "roomId": None, "roomKind": "lab"},
            {"id": "SEC-B::LAB2", "sectionId": "SEC-B", "subjectId": "LAB2", "kind": "lab", "teacherId": "T2", "periods": 1, "roomId": None, "roomKind": "lab"},
        ],
        "locked": locked,
        "rules": [{"id": "room-clash", "weight": 100, "params": {}}, {"id": "teacher-clash", "weight": 100, "params": {}}],
        "timeLimitSeconds": 5, "workers": 2, "seed": 0,
    }

def test_locked_lab_keeps_its_lab_and_nobody_else_takes_it():
    rooms = [{"id": "LAB-1", "kind": "lab", "shared": False}, {"id": "LAB-2", "kind": "lab", "shared": False}]
    locked = [{"sectionId": "SEC-A", "slotId": 0, "subjectId": "LAB", "teacherId": "T1", "roomId": "LAB-1"}]
    res = solve_v2(SolverInputV2.model_validate(_two_lab_sections(locked, rooms)))
    assert res.outcome in ("OPTIMAL", "FEASIBLE")
    rooms_at_0 = {p.sectionId: p.roomId for p in res.placements if p.slotId == 0}
    assert rooms_at_0 == {"SEC-A": "LAB-1", "SEC-B": "LAB-2"}

def test_a_lab_class_keeps_to_the_labs_it_may_use():
    rooms = [{"id": "LAB-1", "kind": "lab", "shared": False}, {"id": "LAB-2", "kind": "lab", "shared": False}]
    data = _two_lab_sections([], rooms)
    data["classes"][0]["labRoomIds"] = ["LAB-2"]
    data["classes"][1]["labRoomIds"] = ["LAB-2"]
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome in ("OPTIMAL", "FEASIBLE")
    assert {p.roomId for p in res.placements} == {"LAB-2"}
    assert len({p.slotId for p in res.placements}) == 2  # one lab, so the two classes cannot share a slot
    data["classes"][0]["labRoomIds"] = []  # no lab allowed: cannot be placed
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome not in ("OPTIMAL", "FEASIBLE")

def test_a_locked_cell_outside_the_plan_still_holds_its_teacher_and_section():
    data = _two_lab_sections(
        [{"sectionId": "SEC-B", "slotId": 0, "subjectId": "EXTRA", "teacherId": "T1", "roomId": None}],
        [{"id": "LAB-1", "kind": "lab", "shared": False}, {"id": "LAB-2", "kind": "lab", "shared": False}],
    )
    # SEC-B's only slot is taken by the locked cell, so its planned lab cannot fit.
    assert solve_v2(SolverInputV2.model_validate(data)).outcome == "INFEASIBLE"
    # T1 is busy in slot 0, so SEC-A's lab must move to slot 1.
    data["classes"] = data["classes"][:1]
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome in ("OPTIMAL", "FEASIBLE")
    assert [p.slotId for p in res.placements if p.sectionId == "SEC-A"] == [1]


def test_banned_placement_keeps_a_subject_out_of_a_slot():
    """Someone looked at the week and said: not that subject, not there."""
    data = {
        "slots": [
            {"i": 0, "day": "Monday", "period": 1},
            {"i": 1, "day": "Monday", "period": 2},
        ],
        "lunchAfter": 3,
        "sections": [{"id": "SEC-A", "year": 1, "slotIds": [0, 1]}],
        "teachers": [{"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []}],
        "rooms": [{"id": "R1", "kind": "room", "shared": False}],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory",
             "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"}
        ],
        "banned": [{"sectionId": "SEC-A", "slotId": 0, "subjectId": "SUB1"}],
        "rules": [],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0,
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome in ("OPTIMAL", "FEASIBLE")
    assert [p.slotId for p in res.placements] == [1]


def test_banned_placement_without_a_subject_keeps_the_slot_free():
    """Nothing at all in that period, whatever the generator would rather do."""
    data = {
        "slots": [
            {"i": 0, "day": "Monday", "period": 1},
            {"i": 1, "day": "Monday", "period": 2},
        ],
        "lunchAfter": 3,
        "sections": [{"id": "SEC-A", "year": 1, "slotIds": [0, 1]}],
        "teachers": [{"id": "T1", "pool": False, "maxPerDay": 4, "maxPerWeek": 24, "unavailableSlotIds": []}],
        "rooms": [{"id": "R1", "kind": "room", "shared": False}],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory",
             "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"},
            {"id": "SEC-A::SUB2", "sectionId": "SEC-A", "subjectId": "SUB2", "kind": "theory",
             "teacherId": "T1", "periods": 1, "roomId": "R1", "roomKind": "room"},
        ],
        "banned": [{"sectionId": "SEC-A", "slotId": 0}],
        "rules": [],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0,
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    # Two classes, one usable slot: nothing can fit, which is the honest answer.
    assert res.outcome == "INFEASIBLE"

def test_teacher_mixed_day_takes_turns():
    """Three classes in a six-period day: never three taught, nor three free, in a row."""
    data = {
        "slots": [{"i": i, "day": "Monday", "period": i + 1} for i in range(6)],
        "lunchAfter": 3,
        "sections": [{"id": "SEC-A", "year": 1, "slotIds": list(range(6))}],
        "teachers": [{"id": "T1", "pool": False, "maxPerDay": 6, "maxPerWeek": 24, "unavailableSlotIds": []}],
        "rooms": [{"id": "R1", "kind": "room", "shared": True}],
        "classes": [
            {"id": "SEC-A::SUB1", "sectionId": "SEC-A", "subjectId": "SUB1", "kind": "theory",
             "teacherId": "T1", "periods": 3, "roomId": "R1", "roomKind": "room"},
        ],
        "locked": [],
        "rules": [{"id": "teacher-mixed-day", "weight": 100, "params": {"max": 2}}],
        "timeLimitSeconds": 5,
        "workers": 2,
        "seed": 0,
    }
    res = solve_v2(SolverInputV2.model_validate(data))
    assert res.outcome in ("OPTIMAL", "FEASIBLE")
    slot_period = {s["i"]: s["period"] for s in data["slots"]}
    taught = {slot_period[p.slotId] for p in res.placements}
    assert len(taught) == 3
    day = [n in taught for n in range(1, 7)]
    for i in range(4):
        assert len(set(day[i:i + 3])) == 2, f"three alike in a row: {sorted(taught)}"
