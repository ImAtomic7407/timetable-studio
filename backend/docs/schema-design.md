# Database schema — design notes

Status: **domain revision 2 (2026-09-01)**, now migrated and in use. The initial
migration (`prisma/migrations/20260903143959_init`) is committed and applied; the
seed populates the constraint-rule catalog and period grid; a service layer +
Express API + `vitest` suite cover the stable domain (see `../README.md`). Still
no solver code and no admin UI.

## The domain, captured in the schema

- **Stream → Year → Section.** A section is one physical class of students,
  all following one timetable. Sections per year decrease year-wise; that's
  just how many `Section` rows exist per (stream, year), not a schema
  special-case.
- **Subjects are per-(stream, year), NOT a shared catalog.** User's call
  2026-09-01: "Discrete Mathematics for BCA Y2" is a distinct row from
  "Discrete Mathematics for BBA Y1", because syllabi and load can differ
  even under the same name. A shared catalog was considered and rejected
  for exactly this reason.
- **Subjects have three shapes: THEORY, LAB, COMBINED.** A COMBINED subject
  carries BOTH `theoryPeriodsPerWeek` and `labPeriodsPerWeek`; both halves
  are taught by the SAME teacher for the same section (user decision) —
  enforced by the solver via a `combined_same_teacher` hard constraint. No
  separate row per component; `ScheduleSlot.component` distinguishes which
  half a scheduled slot represents (null for pure-THEORY or pure-LAB).
- **Subject quotas are both weekly and semester-total.** `weeklyPeriods` is
  authoritative for a normal week; `semesterTotalPeriods` is the ~6-month
  cap (holidays/exams mean `weekly * 26` overcounts). Sections can override
  either via `SectionSubjectOffering`.
- **Teachers have PRIMARY and SECONDARY subject specialization.** A teacher
  can have multiple PRIMARY subjects (their real expertise) and multiple
  SECONDARY (they can teach it, but only as fallback). Solver prefers
  PRIMARY via a soft `specialization_primary` constraint.
- **Labs are pinned per (section, subject), not pool-picked.** User's setup:
  different sections have entirely different timetables, so they can share
  labs across the semester without collision — the solver just needs to
  respect the fixed section-to-lab mapping. `SectionLabAssignment` holds
  this pinning; the solver reads it, doesn't pick.
- **Free periods: 3 per week per section, spread across days.** Stored as
  `Section.freePeriodsPerWeek` (default 3, editable per section). Placement
  rules (at-most-one-per-day, never P1, prefer last-of-day) are constraint
  rules the solver enforces, NOT schema columns — this keeps the placement
  policy tunable via ConstraintConfig weights without a schema change.
- **Teacher load: hard weekly cap + soft daily evenness.** `maxPeriodsPerWeek`
  is the hard ceiling. Daily distribution is a SOFT constraint
  (`daily_load_evenness`) that penalizes stddev of daily counts —
  deliberately not a hard daily-minimum, because that fights the solver on
  legitimate light days while a soft stddev penalty captures the real intent
  ("don't dump all load on Mon-Wed") without brittleness.
- **Timing grid is data.** `PeriodSlot` has rows for Mon-Fri P1-P5 and Sat
  P1-P4. A schedule change is an admin edit, never a code change (direct
  lesson from cover-system's AUDIT.md finding F8 — hardcoded "Monday" and
  PERIOD_TIMES broke that app for anything but its baked-in day).

## The three-layer constraints-as-data design, in schema form

- **Layer 1** = `ConstraintRule`. One row per constraint TYPE the solver
  code knows how to apply. Full catalog we intend to seed is listed in a
  doc-comment on that model.
- **Layer 2** = `ConstraintConfig`. One row per active instance, optionally
  scoped to a teacher/subject/section/stream, with `notes` — the project's
  stated goal ("preferences and favoritism should be visible plain data, not
  hidden in code") made concrete: any override explains itself in the row.
- **Layer 3** = admin UI, not in this file — thin CRUD over layer 2.

## Why Prisma pinned to 6.19.3

Prisma's own `latest` npm tag currently resolves to `8.0.0-rc.12`, a preview
of a restructured "Prisma Developer Platform" CLI tied to their hosted
product — a materially different tool from the self-hosted `schema.prisma`
+ `migrate` + `generate` workflow this project uses. `6.19.3` is the last
version before that restructuring. Don't bump without deciding deliberately
what "latest" means at the time.

## Open questions / trade-offs, not silently decided

1. **Room-scheduling for THEORY periods.** `ScheduleSlot.roomId` is nullable
   for theory slots — undecided whether the first solver pass assigns theory
   rooms or leaves them free. Lab slots have their room pinned via
   `SectionLabAssignment` regardless.
2. **`ConstraintConfig.scopeId` has no DB-level FK.** Meant to point at a
   Teacher/Subject/Section/Stream row depending on `scope`, but Prisma
   doesn't support polymorphic FKs. Enforced in application code — a bad
   `scopeId` silently applies to nothing. Defensive check needed wherever
   ConstraintConfig rows are created/edited.
3. **`SectionLabAssignment` cross-row validity** (the subject must be LAB or
   COMBINED, and its `requiredLabRoomType` must match `Room.type`) is also
   application-code-enforced. Prisma can't express a conditional cross-row
   check.
4. **Only one PUBLISHED `TimetableRun` at a time isn't enforced by this
   schema.** Needs a raw-SQL follow-up migration adding a partial unique
   index (`WHERE status = 'PUBLISHED'`) once a real migration is generated.
5. **No `User`/auth model yet.** Nothing tracks "who changed this weight
   when" beyond `ConstraintConfig.updatedAt` and the `notes` field. Whether
   this generator gets its own auth or shares Cover's is undecided.
6. **`PeriodSlot` times are plain "HH:MM" strings, not `DateTime`.** No
   validation against garbage input. Revisit if time-arithmetic (e.g.
   "minutes remaining" for the smart-board layer) needs more than string
   parsing at read time.

## Not yet done

- No CP-SAT solver, and no write path for `TimetableRun` / `ScheduleSlot`. The
  generation pipeline is intentionally deferred — it will change most as the
  solver is built.
- Open question #4 (only one PUBLISHED `TimetableRun` at a time) still needs its
  raw-SQL partial-unique-index follow-up migration; deferred with the run path.
- No admin UI, no WebSocket layer, and no wiring into the React app (the app runs
  on its own mock adapter; connecting them is a separate job).
- `_to_delete/` in the repo root holds harmless git lock-file cruft. Not in git;
  delete by hand in Finder when convenient.

## Revision history

- **2026-09-01, v1** — initial schema: shared Subject catalog, no
  theory/lab shape, single-tier teacher eligibility, no lab pinning, no
  free-period rules. Validated but never used.
- **2026-09-01, v2 (current)** — reshaped for real domain requirements:
  subjects scoped per (stream, year), THEORY/LAB/COMBINED kinds with
  weekly + semester quotas, primary/secondary teacher specialization,
  `SectionLabAssignment` for pinned labs, `Section.freePeriodsPerWeek`,
  hard weekly teacher cap + soft daily-evenness constraint, expanded
  `ConstraintRule` catalog covering the placement/fairness rules.
  Superseded v1 models were removed outright (not deprecated), because
  no migration or app code depended on them.
