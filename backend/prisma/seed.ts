/**
 * Seed script — populates the two tables the codebase OWNS (not the admin UI).
 *
 * There are exactly two things we seed:
 *
 *  1. ConstraintRule catalog. This is layer 1 of the constraints-as-data
 *     design — each row corresponds to a function in the solver that knows
 *     how to add THAT type of constraint. Adding or removing a rule TYPE
 *     is a real code change (both this list AND the solver function), so
 *     this list lives in code, not the admin UI.
 *
 *  2. PeriodSlot grid. The (day, period, wall-clock time) grid. Seeded with
 *     the college's actual schedule (Mon–Fri: P1–P5, Sat: P1–P4). Editable
 *     via the admin UI later, but a fresh database needs something sensible
 *     to start with so the solver has slots to fill.
 *
 * Everything else — Streams, Sections, Subjects, Teachers, ConstraintConfig
 * rows, TeacherAvailability, SectionLabAssignment — is admin-UI territory
 * (data that reflects THIS SPECIFIC college's actual staff and curriculum).
 * A seed that hardcoded those would be a landmine: someone would run the
 * seed a second time by accident and either duplicate or clobber real data.
 *
 * Idempotency: this script uses `upsert` keyed on the natural unique field
 * of each table (`ConstraintRule.key`, `PeriodSlot.(dayOfWeek, periodNumber)`).
 * Running it twice does nothing new; running it after an admin has edited
 * `ConstraintConfig` weights does NOT touch those overrides — the catalog
 * `ConstraintRule` rows are metadata (default weights, hard-by-default), not
 * the active config.
 *
 * How this is invoked:
 *   `prisma db seed` — Prisma reads the "prisma.seed" script from
 *   package.json (configured to `ts-node prisma/seed.ts`) and runs it. Also
 *   auto-runs at the end of `prisma migrate reset`.
 */

import { DayOfWeek } from "@prisma/client";
import { newPrismaClient } from "../src/db/connect.js";
import { PERMISSIONS, DEFAULT_ROLES, SEED_GRANTS } from "../src/auth/permissions.js";
import { hashPassword, defaultPasswordFor } from "../src/auth/password.js";

const prisma = newPrismaClient();

// -----------------------------------------------------------------------------
// Rule catalog — the constraint TYPES this project's solver will implement.
// Keep this in sync with the solver's dispatch table: the `key` must match
// the function name (or dispatch key) the solver looks up. Full rationale
// on hard/soft classification and default weights is next to each entry.
// -----------------------------------------------------------------------------

type RuleSeed = {
  key: string;
  description: string;
  isHardByDefault: boolean;
  defaultWeight: number | null; // meaningful only when isHardByDefault=false
};

const RULES: RuleSeed[] = [
  // ---- Structural hard constraints (the timetable is invalid without these) --
  {
    key: "teacher_clash",
    description: "A teacher cannot be in two places in the same period.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "section_clash",
    description: "A section cannot have two subjects in the same period.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "room_clash",
    description: "A room cannot be assigned to two sections in the same period.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "pinned_lab_room",
    description:
      "A lab (or the lab component of a combined subject) must use the room " +
      "pinned in SectionLabAssignment for that (section, subject).",
    isHardByDefault: true,
    defaultWeight: null,
  },

  // ---- Curriculum-quota hard constraints ------------------------------------
  {
    key: "subject_weekly_quota",
    description:
      "Each SectionSubjectOffering gets exactly its theory + lab weekly counts " +
      "(from Subject, or from the offering's override).",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "subject_semester_cap",
    description:
      "Cumulative periods for a subject across the semester must not exceed " +
      "semesterTotalPeriods (or the offering's override).",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "combined_same_teacher",
    description:
      "The theory and lab components of one COMBINED subject in one section " +
      "must be assigned to the same teacher.",
    isHardByDefault: true,
    defaultWeight: null,
  },

  // ---- Teacher hard constraints ---------------------------------------------
  {
    key: "teacher_weekly_cap",
    description:
      "A teacher's total teaching periods per week must not exceed " +
      "Teacher.maxPeriodsPerWeek.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "teacher_daily_cap",
    description:
      "A teacher's periods on any single day must not exceed " +
      "Teacher.maxClassesPerDay.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "teacher_availability",
    description:
      "A teacher cannot be scheduled in any (day, period) they have blocked " +
      "via TeacherAvailability.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "teacher_eligibility",
    description:
      "Only teachers with a TeacherSubjectSpecialization row for the subject " +
      "may be assigned to it.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "max_consecutive",
    description:
      "A teacher cannot teach more than Teacher.maxConsecutivePeriods classes " +
      "in a row on any day.",
    isHardByDefault: true,
    defaultWeight: null,
  },

  // ---- Free-period placement (mix of hard and soft) -------------------------
  {
    key: "free_period_per_day_max",
    description:
      "Each section has at most ONE free period per day (spreads the section's " +
      "weekly free periods across days rather than clumping).",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "free_period_not_first",
    description: "A section's free period cannot be the first period of the day.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "free_period_prefer_last",
    description:
      "Prefer a section's free period as the LAST period of its day, so " +
      "students can leave early. Soft — the solver may violate this to satisfy " +
      "harder placement constraints.",
    isHardByDefault: false,
    defaultWeight: 30,
  },

  // ---- Subject-flow rules (added 2026-09-01 after tiny-fixture output) ------
  {
    key: "same_subject_not_consecutive",
    description:
      "The same subject cannot be scheduled in adjacent periods for a section, " +
      "with one exception: two lab-type slots (pure LAB, or the LAB half of a " +
      "COMBINED subject) may sit adjacent when they are a designated double.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "lab_slots_spread_across_days",
    description:
      "For each (section, subject, day), at most ONE lab-type slot. Multiple " +
      "lab periods per week for the same subject must land on different days. " +
      "This college's preference: retention builds better with spacing than " +
      "with back-to-back lab doubles.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "subject_spread_across_days",
    description:
      "Penalize every theory-type slot beyond the first per (section, subject, " +
      "day). Pushes 5-per-week subjects onto 5 different days rather than " +
      "clumping. Labs are exempt (they have their own hard spread rule). Soft.",
    isHardByDefault: false,
    defaultWeight: 40,
  },
  {
    key: "free_period_spread_days",
    description:
      "Penalize adjacent days that both hold a free period for the same " +
      "section, pushing free periods to spread across the week (e.g. Mon/Wed/Fri " +
      "rather than Thu/Fri/Sat). Complements free_period_prefer_last (which " +
      "governs placement within a day). Soft.",
    isHardByDefault: false,
    defaultWeight: 35,
  },
  {
    key: "subject_period_rotation",
    description:
      "Penalize when the same subject lands at the same period-of-day on " +
      "two consecutive working days for a section (Maths at P1 every day is " +
      "monotonous). Rotates the time a subject appears at across the week. " +
      "Analogue of ITC-2007 curriculum-compactness rotation. Soft.",
    isHardByDefault: false,
    defaultWeight: 20,
  },
  {
    key: "teacher_mixed_day",
    description:
      "On a day a teacher teaches, classes and free periods alternate rather " +
      "than bunching (three taught, then three free). Params: { max } — the " +
      "longest run of either allowed. Distinct from max_consecutive, which " +
      "only limits taught runs. Soft.",
    isHardByDefault: false,
    defaultWeight: 40,
  },
  {
    key: "section_free_periods_max",
    description:
      "Total free periods per section per week must not exceed " +
      "Section.freePeriodsPerWeek. Hard upper bound (admin-tunable via the " +
      "column). Prior to this rule, free count was implicit — determined by " +
      "curriculum sum vs. total slots. This makes it explicit and admin-editable.",
    isHardByDefault: true,
    defaultWeight: null,
  },
  {
    key: "minimize_free_periods",
    description:
      "Soft companion to section_free_periods_max: penalize each free-period " +
      "slot in a section's week. Encourages the solver to keep sections " +
      "fully packed unless placement forces gaps. In a fixed-curriculum " +
      "setup this contributes a constant penalty; it matters when curricula " +
      "have flex or when the max-cap is loose.",
    isHardByDefault: false,
    defaultWeight: 15,
  },

  // ---- Preference / fairness soft constraints -------------------------------
  {
    key: "specialization_primary",
    description:
      "Prefer teachers with PRIMARY specialization over SECONDARY when both " +
      "are eligible for a subject.",
    isHardByDefault: false,
    defaultWeight: 60,
  },
  {
    key: "daily_load_evenness",
    description:
      "Penalize uneven distribution of a teacher's weekly periods across working " +
      "days (stddev-style). Prevents the failure mode where all load is dumped " +
      "on Mon–Wed and Thu–Sat are light. Hard daily-minimum was considered and " +
      "rejected: it fights the solver on legitimate light days.",
    isHardByDefault: false,
    defaultWeight: 50,
  },
  {
    key: "staggered_teacher_breaks",
    description:
      "Penalize many teachers going free in the SAME period (e.g. most of the " +
      "faculty taking a break together in P4). Encourages the solver to spread " +
      "breaks across periods so coverage stays even through the day.",
    isHardByDefault: false,
    defaultWeight: 25,
  },
  {
    key: "teacher_preferred_slot",
    description:
      "A specific teacher prefers a specific time-of-day range. Params: " +
      "{ preferredPeriods: number[] }. Only meaningful when scoped to a " +
      "TEACHER via a ConstraintConfig row.",
    isHardByDefault: false,
    defaultWeight: 20,
  },

  // ---- Completeness and fairness rules the app's rule book already had ------
  //
  // The 26 rules above were written from the solver's side and describe what
  // the CP-SAT model will enforce. The six below come from the other side: the
  // app's Rule manager has checked them since before this API existed, and a
  // registrar can already see and re-weight them. None of them has an honest
  // counterpart in the list above — `teacher_assigned` is not `teacher_clash`,
  // and `teacher_load_fairness` is not `daily_load_evenness` (one compares
  // teachers to each other, the other compares one teacher's days) — so they
  // get their own catalog rows rather than being aliased onto a near-miss.
  //
  // Their defaultWeight is the app's DEFAULT_RULES weight, unchanged, so a
  // fresh database and a fresh browser agree on where every rule starts.
  {
    key: "teacher_assigned",
    description:
      "Every scheduled class has a teacher. A slot with a subject and nobody " +
      "to teach it is unfinished, not merely untidy.",
    isHardByDefault: false,
    defaultWeight: 95,
  },
  {
    key: "room_assigned",
    description:
      "Every scheduled class has a room. A slot with a subject and nowhere to " +
      "sit is unfinished.",
    isHardByDefault: false,
    defaultWeight: 95,
  },
  {
    key: "subject_once_a_day",
    description:
      "A section does not meet the same subject twice in one day. Distinct " +
      "from subject_spread_across_days, which penalises clumping across the " +
      "week rather than counting a section's repeats within one day.",
    isHardByDefault: false,
    defaultWeight: 85,
  },
  {
    key: "no_double_free",
    description:
      "A section never has two free periods in a row. One gap is a break; two " +
      "is half a morning gone.",
    isHardByDefault: false,
    defaultWeight: 75,
  },
  {
    key: "teacher_load_fairness",
    description:
      "No teacher carries far more periods per week than the average of all " +
      "teachers. Params: { spread } — how many periods above the mean is " +
      "tolerated. Compares teachers to each other; daily_load_evenness " +
      "compares one teacher's days to each other.",
    isHardByDefault: false,
    defaultWeight: 65,
  },
  {
    key: "free_period_fairness",
    description:
      "Every section gets a comparable number of free periods per week, in " +
      "both directions — far more than everyone else is as much of a problem " +
      "as far fewer. Params: { spread }.",
    isHardByDefault: false,
    defaultWeight: 60,
  },
  {
    key: "preferred_periods",
    description: "Classes land in the periods a class asked for.",
    isHardByDefault: false,
    defaultWeight: 40,
  },
  {
    key: "teacher_day_balance",
    description: "A teacher's week is spread across the days.",
    isHardByDefault: false,
    defaultWeight: 45,
  },
];

// -----------------------------------------------------------------------------
// Period grid — the college's actual schedule.
//
// Baseline: 5 periods/day Mon–Fri, 4 periods/day Sat. Wall-clock times are
// placeholders below — an admin can edit them in the UI later. They are
// deliberately real-looking (not "00:00 / 00:45") so that a screenshot or
// a smart-board preview is legible from the moment the schema is populated.
//
// NOTE: These times are guesses. If the college's real bell schedule differs,
// change them here BEFORE the first admin edit, or via the admin UI after.
// -----------------------------------------------------------------------------

type PeriodSeed = {
  dayOfWeek: DayOfWeek;
  periodNumber: number;
  startTime: string;
  endTime: string;
};

const WEEKDAY_PERIODS: Pick<PeriodSeed, "periodNumber" | "startTime" | "endTime">[] = [
  { periodNumber: 1, startTime: "09:00", endTime: "09:55" },
  { periodNumber: 2, startTime: "09:55", endTime: "10:50" },
  { periodNumber: 3, startTime: "11:05", endTime: "12:00" }, // 15-min break before P3
  { periodNumber: 4, startTime: "12:00", endTime: "12:55" },
  { periodNumber: 5, startTime: "13:40", endTime: "14:35" }, // 45-min lunch before P5
];

const SATURDAY_PERIODS: Pick<PeriodSeed, "periodNumber" | "startTime" | "endTime">[] = [
  { periodNumber: 1, startTime: "09:00", endTime: "09:55" },
  { periodNumber: 2, startTime: "09:55", endTime: "10:50" },
  { periodNumber: 3, startTime: "11:05", endTime: "12:00" },
  { periodNumber: 4, startTime: "12:00", endTime: "12:55" },
];

const WEEKDAYS: DayOfWeek[] = [
  DayOfWeek.MONDAY,
  DayOfWeek.TUESDAY,
  DayOfWeek.WEDNESDAY,
  DayOfWeek.THURSDAY,
  DayOfWeek.FRIDAY,
];

const PERIOD_ROWS: PeriodSeed[] = [
  ...WEEKDAYS.flatMap((day) =>
    WEEKDAY_PERIODS.map((p) => ({ dayOfWeek: day, ...p })),
  ),
  ...SATURDAY_PERIODS.map((p) => ({ dayOfWeek: DayOfWeek.SATURDAY, ...p })),
];

// -----------------------------------------------------------------------------

async function seedConstraintRules(): Promise<void> {
  for (const r of RULES) {
    // upsert on the natural unique key. If a rule already exists we refresh
    // description / defaults (harmless — active ConstraintConfig rows carry
    // their own isHard/weight/params and are NOT touched here).
    await prisma.constraintRule.upsert({
      where: { key: r.key },
      create: r,
      update: {
        description: r.description,
        isHardByDefault: r.isHardByDefault,
        defaultWeight: r.defaultWeight,
      },
    });
  }
  console.log(`  seeded ${RULES.length} constraint rules`);
}

async function seedPeriodSlots(): Promise<void> {
  for (const p of PERIOD_ROWS) {
    await prisma.periodSlot.upsert({
      where: {
        dayOfWeek_periodNumber: {
          dayOfWeek: p.dayOfWeek,
          periodNumber: p.periodNumber,
        },
      },
      create: p,
      update: { startTime: p.startTime, endTime: p.endTime },
    });
  }
  console.log(`  seeded ${PERIOD_ROWS.length} period slots (5 weekdays × 5 + Sat × 4)`);
}

/**
 * Access control seed — the same "catalog is code-owned, assignment is data"
 * shape as the constraint rules above.
 *
 *  1. Permission catalog: upserted from src/auth/permissions.ts. Code owns it;
 *     each key maps to a requirePermission() call in a route.
 *  2. Default roles: dev/registrar/teacher, a convenient STARTING point, not a
 *     fixed set — the dev may add/rename/delete roles at runtime. Only `dev` is
 *     isSystem. Re-running refreshes each role's name/description and the
 *     `dev` role's grants (always all permissions), but does NOT clobber the
 *     permissions an admin has since tuned on registrar/teacher — those are
 *     seeded only when the role is first created.
 *  3. Bootstrap admin: a `dev` / `dev123` account, created ONLY when the users
 *     table is empty, so a fresh database has a way in and an existing one is
 *     never disturbed.
 */
/** Keys this run added to the catalog — the default roles that list them get them once. */
const newPermissionKeys = new Set<string>();

async function seedPermissions(): Promise<void> {
  for (const p of PERMISSIONS) {
    if (!(await prisma.permission.findUnique({ where: { key: p.key } }))) newPermissionKeys.add(p.key);
    await prisma.permission.upsert({
      where: { key: p.key },
      create: p,
      update: { description: p.description, category: p.category },
    });
  }
  console.log(`  seeded ${PERMISSIONS.length} permissions`);
}

async function seedRoles(): Promise<void> {
  for (const r of DEFAULT_ROLES) {
    const existing = await prisma.role.findUnique({ where: { key: r.key } });
    if (!existing) {
      await prisma.role.create({
        data: {
          key: r.key, name: r.name, description: r.description, isSystem: r.isSystem, forKind: r.forKind ?? null,
          permissions: { create: r.permissions.map((permissionKey) => ({ permissionKey })) },
        },
      });
    } else {
      // Refresh label/description always. For the system role only, re-assert
      // that it holds every permission (it must never be short a capability);
      // non-system default roles keep whatever an admin has tuned.
      await prisma.role.update({
        where: { key: r.key },
        data: { name: r.name, description: r.description, isSystem: r.isSystem, forKind: r.forKind ?? null },
      });
      if (r.isSystem) {
        await prisma.rolePermission.deleteMany({ where: { roleId: existing.id } });
        await prisma.rolePermission.createMany({
          data: r.permissions.map((permissionKey) => ({ roleId: existing.id, permissionKey })),
        });
      } else {
        // A capability that did not exist before this run is new to everyone,
        // so there is no admin choice to respect yet: give it where the
        // default role says. After this it is the admin's to take away.
        const fresh = r.permissions.filter((k) => newPermissionKeys.has(k));
        if (fresh.length) {
          await prisma.rolePermission.createMany({
            data: fresh.map((permissionKey) => ({ roleId: existing.id, permissionKey })),
            skipDuplicates: true,
          });
        }
      }
    }
  }
  // One-time grants to a role that already exists: applied once, marked in the
  // audit log, never again, so an admin who later takes one away is respected.
  for (const g of SEED_GRANTS) {
    const done = await prisma.auditLog.findFirst({ where: { action: "seed.grant", targetId: g.id }, select: { id: true } });
    if (done) continue;
    const role = await prisma.role.findUnique({ where: { key: g.roleKey }, select: { id: true } });
    if (role) {
      await prisma.rolePermission.createMany({
        data: g.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })),
        skipDuplicates: true,
      });
    }
    await prisma.auditLog.create({ data: { action: "seed.grant", targetType: "grant", targetId: g.id, detail: { role: g.roleKey, permissions: g.permissions } } });
    console.log(`  one-time grant ${g.id} applied`);
  }
  console.log(`  seeded ${DEFAULT_ROLES.length} default roles (dev/registrar/teacher)`);
}

import { issueQr } from "../src/services/qr.js";
import { createAccount } from "../src/services/accounts.js";

async function seedBootstrapAdmin(): Promise<void> {
  const userCount = await prisma.user.count();
  if (userCount > 0) {
    console.log("  users already exist — bootstrap admin skipped");
    return;
  }
  const devRole = await prisma.role.findUniqueOrThrow({ where: { key: "dev" } });
  const username = "dev";
  const user = await createAccount(
    { username, name: "Developer", roleId: devRole.id, passwordHash: await hashPassword(defaultPasswordFor(username)), owner: { kind: "STAFF", designation: "Developer" } },
    { id: true },
  );
  const qrRes = await issueQr(user.id);
  console.log(`  created bootstrap admin: ${username} / ${defaultPasswordFor(username)} | QR: ${qrRes.payload}`);
}


async function main(): Promise<void> {
  console.log("seeding ConstraintRule catalog...");
  await seedConstraintRules();
  console.log("seeding PeriodSlot grid...");
  await seedPeriodSlots();
  console.log("seeding permission catalog...");
  await seedPermissions();
  console.log("seeding default roles...");
  await seedRoles();
  console.log("ensuring bootstrap admin...");
  await seedBootstrapAdmin();
  console.log("done.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
