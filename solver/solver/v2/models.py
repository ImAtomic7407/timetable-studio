from typing import List, Optional, Dict, Any, Literal
from pydantic import BaseModel, ConfigDict, Field

class SolverSlot(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    i: int
    day: str
    period: int

class SolverSection(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    id: str
    year: int
    slotIds: List[int]

class SolverTeacher(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    id: str
    pool: bool = False
    maxPerDay: int = 4
    maxPerWeek: int = 24
    unavailableSlotIds: List[int] = Field(default_factory=list)

class SolverRoom(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    id: str
    kind: Literal["room", "lab", "hall"]
    shared: bool = False

class SolverClass(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    id: str
    sectionId: str
    subjectId: str
    kind: Literal["theory", "lab", "fixed"]
    teacherId: Optional[str] = None
    periods: int
    roomId: Optional[str] = None
    roomKind: Literal["room", "lab", "hall"] = "room"
    preferredPeriods: List[int] = Field(default_factory=list)
    avoidPeriods: List[int] = Field(default_factory=list)
    combinedWithSectionId: Optional[str] = None
    labRoomIds: Optional[List[str]] = None

class SolverLockedPlacement(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    sectionId: str
    slotId: int
    subjectId: str
    teacherId: Optional[str] = None
    roomId: Optional[str] = None

class SolverBannedPlacement(BaseModel):
    """
    A slot the person asked to keep clear of something. With a subjectId, that
    subject may not sit in that slot for that section; without one, the section's
    slot must stay free.
    """
    model_config = ConfigDict(frozen=True, extra="forbid")
    sectionId: str
    slotId: int
    subjectId: Optional[str] = None

class SolverKeepPlacement(BaseModel):
    """
    Where a class already sits. Moving it is allowed, but costs something, so a
    variation that changes three periods beats one that reshuffles thirty.

    `weight` is what moving this one costs. Leaving it out means the request's
    own keepWeight, which is how the periods the person picked are priced; the
    rest of the week is sent at a higher price, so it only shifts when there is
    no other way.
    """
    model_config = ConfigDict(frozen=True, extra="forbid")
    sectionId: str
    slotId: int
    subjectId: str
    weight: Optional[int] = None
    """The lab it sits in now, when the generator is free to choose one. Kept at
    the same price as the period itself, so a class that has not moved does not
    quietly turn up in a different lab."""
    roomId: Optional[str] = None

class SolverRuleInput(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    id: str
    weight: int
    params: Dict[str, Any] = Field(default_factory=dict)

class SolverInputV2(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    slots: List[SolverSlot]
    lunchAfter: int = 3
    sections: List[SolverSection]
    teachers: List[SolverTeacher]
    rooms: List[SolverRoom]
    classes: List[SolverClass]
    locked: List[SolverLockedPlacement] = Field(default_factory=list)
    banned: List[SolverBannedPlacement] = Field(default_factory=list)
    keepIfPossible: List[SolverKeepPlacement] = Field(default_factory=list)
    keepWeight: int = 70
    rules: List[SolverRuleInput]
    timeLimitSeconds: int = 60
    # Stop once no better week has turned up for this long (0 = run to the limit).
    stallSeconds: float = 20
    workers: int = 8
    seed: int = 0

class SolverPlacement(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    sectionId: str
    slotId: int
    subjectId: str
    teacherId: Optional[str] = None
    roomId: Optional[str] = None

class RuleBreakdown(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    ruleId: str
    weight: int
    penalty: float
    count: int

class SolverOutputV2(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    outcome: Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "UNKNOWN", "ERROR"]
    placements: List[SolverPlacement] = Field(default_factory=list)
    score: Optional[float] = None
    breakdown: List[RuleBreakdown] = Field(default_factory=list)
    hardRulesBroken: int = 0
    diagnostics: List[str] = Field(default_factory=list)
    seconds: float = 0.0
