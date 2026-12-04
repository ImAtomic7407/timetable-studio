from typing import Dict, Tuple, List, Set
from ortools.sat.python import cp_model
from .models import SolverInputV2, SolverClass, SolverSection, SolverTeacher, SolverRoom, SolverSlot

class ModelBuildContext:
    def __init__(self, data: SolverInputV2):
        self.data = data
        self.model = cp_model.CpModel()
        
        # Lookups
        self.slot_by_id: Dict[int, SolverSlot] = {s.i: s for s in data.slots}
        self.section_by_id: Dict[str, SolverSection] = {sec.id: sec for sec in data.sections}
        self.teacher_by_id: Dict[str, SolverTeacher] = {t.id: t for t in data.teachers}
        self.room_by_id: Dict[str, SolverRoom] = {r.id: r for r in data.rooms}
        self.class_by_id: Dict[str, SolverClass] = {c.id: c for c in data.classes}
        
        # Lab rooms
        self.lab_rooms: List[SolverRoom] = [r for r in data.rooms if r.kind == "lab"]
        self.lab_room_ids: Set[str] = {r.id for r in self.lab_rooms}
        
        # Variables: x[(class_id, slot_id)] -> BoolVar
        self.x: Dict[Tuple[str, int], cp_model.BoolVar] = {}
        
        # Variables: y[(class_id, slot_id, room_id)] -> BoolVar (for lab assignments)
        self.y: Dict[Tuple[str, int, str], cp_model.BoolVar] = {}
        
        # Soft penalty terms to be added to objective: List of (penalty_var_or_expr, weight_term)
        self.objective_terms: List[Tuple[cp_model.LinearExpr, int, str, float]] = []
        self.diagnostics: List[str] = []

def build_base_model(data: SolverInputV2) -> ModelBuildContext:
    ctx = ModelBuildContext(data)
    model = ctx.model
    
    # 1. Decision Variables x[class_id, slot_id]
    for c in data.classes:
        sec = ctx.section_by_id.get(c.sectionId)
        if not sec:
            continue
        for slot_id in sec.slotIds:
            ctx.x[(c.id, slot_id)] = model.NewBoolVar(f"x_{c.id}_{slot_id}")
            
    # 2. Structural Constraint: Every class gets exactly its required number of periods
    for c in data.classes:
        sec = ctx.section_by_id.get(c.sectionId)
        if not sec:
            continue
        vars_for_class = [ctx.x[(c.id, s_id)] for s_id in sec.slotIds if (c.id, s_id) in ctx.x]
        model.Add(sum(vars_for_class) == c.periods)
        
    # 3. Structural Constraint: Section Occupancy (At most one class per section per slot)
    for sec in data.sections:
        sec_classes = [c for c in data.classes if c.sectionId == sec.id]
        for slot_id in sec.slotIds:
            sec_slot_vars = [ctx.x[(c.id, slot_id)] for c in sec.classes if (c.id, slot_id) in ctx.x] if hasattr(sec, 'classes') else [ctx.x[(c.id, slot_id)] for c in sec_classes if (c.id, slot_id) in ctx.x]
            model.Add(sum(sec_slot_vars) <= 1)
            
    # 4. Locked Placements: the slot is taken, exactly as it stands in the grid.
    for lp in data.locked:
        class_id = f"{lp.sectionId}::{lp.subjectId}"
        if (class_id, lp.slotId) in ctx.x:
            model.Add(ctx.x[(class_id, lp.slotId)] == 1)
        # The section has no room for anything else in that slot, even when the
        # locked cell is not one of its planned classes.
        for c in data.classes:
            if c.sectionId == lp.sectionId and c.id != class_id and (c.id, lp.slotId) in ctx.x:
                model.Add(ctx.x[(c.id, lp.slotId)] == 0)


    # 4b. Banned placements: what the person asked to keep out of a slot.
    for bp in data.banned:
        for c in data.classes:
            if c.sectionId != bp.sectionId:
                continue
            if bp.subjectId is not None and c.subjectId != bp.subjectId:
                continue
            if (c.id, bp.slotId) in ctx.x:
                model.Add(ctx.x[(c.id, bp.slotId)] == 0)

    # 5. Lab Room Variables & Lab Room Clash
    for c in data.classes:
        if c.kind == "lab" or c.roomKind == "lab":
            sec = ctx.section_by_id.get(c.sectionId)
            if not sec:
                continue
            for slot_id in sec.slotIds:
                if (c.id, slot_id) not in ctx.x:
                    continue
                
                # If room is pinned to a specific lab
                if c.roomId and c.roomId in ctx.lab_room_ids:
                    lab_vars = []
                    for r in ctx.lab_rooms:
                        y_var = model.NewBoolVar(f"y_{c.id}_{slot_id}_{r.id}")
                        ctx.y[(c.id, slot_id, r.id)] = y_var
                        if r.id == c.roomId:
                            lab_vars.append(y_var)
                            model.Add(y_var == ctx.x[(c.id, slot_id)])
                        else:
                            model.Add(y_var == 0)
                else:
                    # Can be any available lab room
                    lab_vars = []
                    allowed = None if c.labRoomIds is None else set(c.labRoomIds)
                    for r in ctx.lab_rooms:
                        if allowed is not None and r.id not in allowed:
                            continue
                        y_var = model.NewBoolVar(f"y_{c.id}_{slot_id}_{r.id}")
                        ctx.y[(c.id, slot_id, r.id)] = y_var
                        lab_vars.append(y_var)
                    model.Add(sum(lab_vars) == ctx.x[(c.id, slot_id)])
                    
    block_locked_teachers_and_rooms(ctx)

    # Keep what is already there, where that costs nothing else. This is what
    # makes a variation a variation rather than a fresh timetable. It comes
    # after the lab room variables above, because keeping a class in the lab it
    # already uses means holding one of those.
    # Each placement can carry its own price: the periods the person picked are
    # cheap to move, the rest of the week is dear, and a placement priced at 100
    # is one nobody may move at all.
    stay_by_weight: dict[int, list] = {}
    for kp in data.keepIfPossible:
        var = ctx.x.get((f"{kp.sectionId}::{kp.subjectId}", kp.slotId))
        if var is None:
            continue
        w = data.keepWeight if kp.weight is None else kp.weight
        if w >= 100:
            model.Add(var == 1)
            continue
        if w <= 0:
            continue
        group = stay_by_weight.setdefault(w, [])
        group.append(1 - var)
        y = ctx.y.get((f"{kp.sectionId}::{kp.subjectId}", kp.slotId, kp.roomId)) if kp.roomId else None
        if y is not None:
            group.append(1 - y)
    # Every group is scaled the same way, by the size of the request itself.
    # Scaling each group by its own size would price the big group — the rest of
    # the week — cheaper per period than the few the person actually picked,
    # which is the opposite of what the setting says.
    if stay_by_weight:
        scale = float(len(stay_by_weight.get(data.keepWeight, []))) or float(
            sum(len(t) for t in stay_by_weight.values())
        )
        for w, terms in sorted(stay_by_weight.items()):
            ctx.objective_terms.append((sum(terms), w, "keep-as-is", scale))


    # Lab room double-booking constraint
    all_slot_ids = {s.i for s in data.slots}
    for lab_room in ctx.lab_rooms:
        for slot_id in all_slot_ids:
            y_vars_at_slot = [
                ctx.y[(c.id, slot_id, lab_room.id)]
                for c in data.classes
                if (c.id, slot_id, lab_room.id) in ctx.y
            ]
            if y_vars_at_slot:
                model.Add(sum(y_vars_at_slot) <= 1)

    add_greedy_hints(ctx)

    return ctx

def block_locked_teachers_and_rooms(ctx: ModelBuildContext):
    """
    A locked cell keeps its own teacher and room, so while the clash rules are
    set to 100 nobody else may use that teacher or room in that slot. A locked
    lab class is pinned to the lab it already sits in. The same subject and
    teacher in another section is a combined class and is left alone.
    """
    model = ctx.model
    weights = {r.id: r.weight for r in ctx.data.rules}
    teachers_are_walls = weights.get("teacher-clash", 0) >= 100
    rooms_are_walls = weights.get("room-clash", 0) >= 100
    shared_rooms = {r.id for r in ctx.data.rooms if r.shared}

    for lp in ctx.data.locked:
        own_id = f"{lp.sectionId}::{lp.subjectId}"
        slot = lp.slotId
        if lp.roomId in ctx.lab_room_ids:
            for r in ctx.lab_rooms:
                y = ctx.y.get((own_id, slot, r.id))
                if y is not None:
                    model.Add(y == (1 if r.id == lp.roomId else 0))

        for c in ctx.data.classes:
            if c.id == own_id or (c.id, slot) not in ctx.x:
                continue
            combined = c.subjectId == lp.subjectId and c.teacherId == lp.teacherId
            if combined:
                continue
            teacher = ctx.teacher_by_id.get(lp.teacherId) if lp.teacherId else None
            if teachers_are_walls and teacher and not teacher.pool and c.teacherId == lp.teacherId:
                model.Add(ctx.x[(c.id, slot)] == 0)
            if not rooms_are_walls or not lp.roomId or lp.roomId in shared_rooms:
                continue
            if lp.roomId in ctx.lab_room_ids:
                y = ctx.y.get((c.id, slot, lp.roomId))
                if y is not None:
                    model.Add(y == 0)
            elif c.roomId == lp.roomId:
                model.Add(ctx.x[(c.id, slot)] == 0)

def add_greedy_hints(ctx: ModelBuildContext):
    occupied_teacher: Set[Tuple[str, int]] = set()
    occupied_section: Set[Tuple[str, int]] = set()
    occupied_room: Set[Tuple[str, int]] = set()

    for lp in ctx.data.locked:
        class_id = f"{lp.sectionId}::{lp.subjectId}"
        occupied_section.add((lp.sectionId, lp.slotId))
        if lp.teacherId:
            occupied_teacher.add((lp.teacherId, lp.slotId))
        if lp.roomId:
            occupied_room.add((lp.roomId, lp.slotId))

    for c in ctx.data.classes:
        sec = ctx.section_by_id.get(c.sectionId)
        if not sec:
            continue

        t = ctx.teacher_by_id.get(c.teacherId) if c.teacherId else None
        needed = c.periods
        placed = 0

        for s_id in sec.slotIds:
            if (c.id, s_id) not in ctx.x:
                continue

            if (c.sectionId, s_id) in occupied_section:
                continue
            if t and not t.pool and (t.id, s_id) in occupied_teacher:
                continue
            if t and t.unavailableSlotIds and s_id in t.unavailableSlotIds:
                continue
            if c.roomId and (c.roomId, s_id) in occupied_room:
                continue

            ctx.model.AddHint(ctx.x[(c.id, s_id)], 1)
            occupied_section.add((c.sectionId, s_id))
            if t and not t.pool:
                occupied_teacher.add((t.id, s_id))
            if c.roomId:
                occupied_room.add((c.roomId, s_id))
            placed += 1
            if placed >= needed:
                break

