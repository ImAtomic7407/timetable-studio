"""
Pydantic models for the solver's JSON input and output.

Design principle: the solver is STATELESS. Everything it needs comes in one
JSON payload, and everything it produces comes out as another JSON payload.
No database connection, no environment lookups, no file paths — deliberate,
so:
  * the solver can be tested with static fixture JSON, no DB needed;
  * the Node/TypeScript backend fully controls the transaction boundary
    (fetch inputs, hand to solver, write outputs) rather than the solver
    reaching into shared state;
  * a bad run can be reproduced from its input JSON alone.

These types mirror the Prisma schema shape (see backend/prisma/schema.prisma)
but only the fields the solver ACTUALLY needs. Anything the solver doesn't
read (createdAt, updatedAt, notes, cosmetic labels) is deliberately omitted
so a schema change that doesn't affect solving doesn't force a solver bump.
"""

from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class DayOfWeek(str, Enum):
    MONDAY = "MONDAY"
    TUESDAY = "TUESDAY"
    WEDNESDAY = "WEDNESDAY"
    THURSDAY = "THURSDAY"
    FRIDAY = "FRIDAY"
    SATURDAY = "SATURDAY"


class SubjectKind(str, Enum):
    THEORY = "THEORY"
    LAB = "LAB"
    COMBINED = "COMBINED"


class SubjectComponent(str, Enum):
    THEORY = "THEORY"
    LAB = "LAB"


class SpecializationTier(str, Enum):
    PRIMARY = "PRIMARY"
    SECONDARY = "SECONDARY"


# --- Rigid, disallow-extra base so a typo in JSON keys becomes a loud error ---
class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


# ---------------------------------------------------------------------------
# Input models
# ---------------------------------------------------------------------------


class PeriodSlot(_StrictModel):
    """One (day, period) grid cell. The set of these DEFINES the timetable
    grid; the solver never assumes a shape (Mon-Fri × 5, Sat × 4, etc.) —
    it just fills the cells that exist."""

    day_of_week: DayOfWeek
    period_number: int = Field(ge=1)


class Section(_StrictModel):
    """One class of students, taking one timetable."""

    id: str
    stream_id: str
    year_number: int = Field(ge=1)
    label: str
    free_periods_per_week: int = Field(ge=0, default=3)


class Offering(_StrictModel):
    """A subject offered to a section, with the fields the solver needs to
    place it on the timetable. Flattens Subject + SectionSubjectOffering into
    one row: the backend does that join before handing us data, so the
    solver never needs to reason about override precedence."""

    id: str  # SectionSubjectOffering.id
    section_id: str
    subject_id: str
    subject_kind: SubjectKind
    theory_periods_per_week: int = Field(ge=0)
    lab_periods_per_week: int = Field(ge=0)
    # None means "solver picks from teachers with a Specialization for
    # subject_id filtered to teachers assigned to section.stream_id".
    pinned_teacher_id: str | None = None
    # If subject_kind is LAB or COMBINED, the physical room the lab component
    # must be scheduled in (from SectionLabAssignment). If None on a lab-
    # capable subject, the solver treats it as an input error.
    pinned_lab_room_id: str | None = None

    @model_validator(mode="after")
    def _check_counts_match_kind(self) -> "Offering":
        if self.subject_kind == SubjectKind.THEORY and self.lab_periods_per_week != 0:
            raise ValueError(
                f"offering {self.id}: THEORY subject cannot have lab periods"
            )
        if self.subject_kind == SubjectKind.LAB and self.theory_periods_per_week != 0:
            raise ValueError(
                f"offering {self.id}: LAB subject cannot have theory periods"
            )
        if self.subject_kind == SubjectKind.COMBINED and (
            self.theory_periods_per_week == 0 or self.lab_periods_per_week == 0
        ):
            raise ValueError(
                f"offering {self.id}: COMBINED subject must have BOTH theory>0 and lab>0"
            )
        if (
            self.subject_kind in (SubjectKind.LAB, SubjectKind.COMBINED)
            and self.pinned_lab_room_id is None
        ):
            raise ValueError(
                f"offering {self.id}: {self.subject_kind.value} subject requires "
                f"pinned_lab_room_id (from SectionLabAssignment)"
            )
        return self


class TeacherAvailabilityBlock(_StrictModel):
    """A (day, period) the teacher cannot be scheduled in. period_number=None
    means the whole day is blocked."""

    day_of_week: DayOfWeek
    period_number: int | None = None


class TeacherSpecialization(_StrictModel):
    """A subject this teacher is qualified to teach, at PRIMARY or SECONDARY
    tier. Solver prefers PRIMARY via a soft constraint."""

    subject_id: str
    tier: SpecializationTier


class Teacher(_StrictModel):
    id: str
    stream_ids: list[str] = Field(min_length=1)  # streams this teacher belongs to
    max_periods_per_week: int = Field(ge=0, default=24)
    max_classes_per_day: int = Field(ge=0, default=5)
    max_consecutive_periods: int = Field(ge=1, default=3)
    specializations: list[TeacherSpecialization] = Field(default_factory=list)
    availability_blocks: list[TeacherAvailabilityBlock] = Field(default_factory=list)


# --- Constraint config (subset the solver actually consumes) ----------------

# In the Prisma schema, ConstraintConfig is a fully polymorphic table (any
# rule, any scope, any weight). The solver v1 consumes it via a FLAT list of
# WeightOverride rows: "for this rule key, at this scope, use this weight".
# Hard/soft classification is NOT overridable here (it's a code-level property
# of each rule function); only weight is. If we later want per-instance
# hard/soft toggling we'll extend this shape.
class WeightOverride(_StrictModel):
    rule_key: str
    scope: Literal["GLOBAL", "TEACHER", "SUBJECT", "SECTION", "STREAM"] = "GLOBAL"
    scope_id: str | None = None
    # Enable flag. False = skip this rule entirely (equivalent to slider = 0%).
    # v1 honors scope=GLOBAL only, so setting enabled=False in a GLOBAL override
    # disables the rule for the whole solve.
    enabled: bool = True
    # Soft-rule weight, ignored for structural hard rules. 0 = no penalty.
    # In slider UI terms: 1-74 = soft (bigger = more important), 75-100 = would
    # promote to hard (see RuleOverride.hard for that path).
    weight: int = Field(ge=0, default=0)


def slider_pct_to_override(rule_key: str, pct: int) -> "WeightOverride":
    """Helper: translate a 0-100 slider value from the admin UI into the
    WeightOverride shape the solver consumes. Kept beside the model as the
    canonical mapping — the UI, the backend, and the solver's own tests all
    call this so the semantics stay consistent."""
    if not 0 <= pct <= 100:
        raise ValueError(f"slider pct must be 0..100, got {pct}")
    if pct == 0:
        return WeightOverride(rule_key=rule_key, enabled=False, weight=0)
    return WeightOverride(rule_key=rule_key, enabled=True, weight=pct)


class SolverInput(_StrictModel):
    """Everything the solver needs, in one blob. Nothing else is consulted."""

    period_slots: list[PeriodSlot] = Field(min_length=1)
    sections: list[Section] = Field(min_length=1)
    offerings: list[Offering] = Field(min_length=1)
    teachers: list[Teacher] = Field(min_length=1)

    # Optional per-run weight overrides. Rules not mentioned use their
    # default weight from the ConstraintRule catalog (which the solver
    # keeps its own copy of in rules.py, since it knows their code paths).
    weight_overrides: list[WeightOverride] = Field(default_factory=list)

    # Solver runtime knobs. Sane defaults for a college-scale run.
    time_limit_seconds: float = Field(gt=0, default=60.0)
    num_workers: int = Field(ge=1, default=4)


# ---------------------------------------------------------------------------
# Output models
# ---------------------------------------------------------------------------


class ScheduleSlotOut(_StrictModel):
    """One assigned cell in the finished timetable."""

    section_id: str
    offering_id: str
    teacher_id: str
    room_id: str | None  # None for theory periods (v1 doesn't schedule theory rooms)
    day_of_week: DayOfWeek
    period_number: int
    component: SubjectComponent | None  # None for pure-THEORY or pure-LAB


class SolverOutcome(str, Enum):
    OPTIMAL = "OPTIMAL"
    FEASIBLE = "FEASIBLE"
    INFEASIBLE = "INFEASIBLE"
    UNKNOWN = "UNKNOWN"  # time limit hit without finding a solution


class ObjectiveBreakdown(_StrictModel):
    """Per-soft-rule contribution to the objective (higher = worse). Empty on
    INFEASIBLE. Order not significant."""

    rule_key: str
    penalty: int


class SolverOutput(_StrictModel):
    outcome: SolverOutcome
    schedule: list[ScheduleSlotOut] = Field(default_factory=list)
    objective_total: int | None = None
    objective_breakdown: list[ObjectiveBreakdown] = Field(default_factory=list)
    solve_wall_seconds: float
    diagnostics: list[str] = Field(default_factory=list)  # human-readable notes
