import { prisma } from "../src/db/client.js";
import { createAccount } from "../src/services/accounts.js";
import { hashPassword } from "../src/auth/password.js";
import { syncTeacherAccounts } from "../src/services/teacherAccounts.js";
import { loadCsSchoolConfig, teacherCodeFor, fixedCells } from "../../shared/timetable-core/src/index.js";

function usernameFor(id: string, name: string): string {
  if (id === "dr-pranav-v") return "pranavv";
  if (id === "new-teacher-01") return "newteacher01";
  if (id === "fr-joseph") return "joseph";
  const stripped = id.replace(/^(dr|mr|mrs|ms|fr|sr|prof)-/, "");
  return stripped.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export async function importCsSchool() {
  const config = loadCsSchoolConfig();

  const roles = await prisma.role.findMany({
    include: { permissions: true },
  });
  const roleByKey = new Map(roles.map((r) => [r.key, r] as const));
  const teacherRole = roleByKey.get("teacher");
  const registrarRole = roleByKey.get("registrar");

  if (!teacherRole || !registrarRole) {
    throw new Error("Default roles are missing — run seed first");
  }

  // Ensure registrar role has timetable.read
  const registrarHasRead = registrarRole.permissions.some(
    (p) => p.permissionKey === "timetable.read"
  );
  if (!registrarHasRead) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionKey: {
          roleId: registrarRole.id,
          permissionKey: "timetable.read",
        },
      },
      create: {
        roleId: registrarRole.id,
        permissionKey: "timetable.read",
      },
      update: {},
    });
  }

  // Ensure registrar user exists
  const existingRegistrar = await prisma.user.findUnique({
    where: { username: "registrar" },
  });
  if (!existingRegistrar) {
    await createAccount(
      { username: "registrar", name: "Registrar", roleId: registrarRole.id, passwordHash: await hashPassword("registrar123"), owner: { kind: "STAFF", designation: "Registrar" } },
      { id: true },
    );
    console.log("  created registrar / registrar123");
  }

  // Real CS teachers
  const realTeachers = config.teachers.filter((t) => !t.pool);
  const existingUsers = await prisma.user.findMany({ select: { username: true } });
  const takenUsernames = new Set(existingUsers.map((u) => u.username));

  for (const t of realTeachers) {
    const code = teacherCodeFor(t.id);
    const existingTeacher = await prisma.teacher.findUnique({
      where: { employeeCode: code },
      include: { account: true },
    });

    let teacherId = existingTeacher?.id;

    if (!existingTeacher) {
      const newTeacher = await prisma.teacher.create({
        data: {
          employeeCode: code,
          name: t.name,
          designation: "FACULTY",
          employmentType: "FULL_TIME",
          maxPeriodsPerWeek: t.maxPerWeek || 24,
          maxClassesPerDay: t.maxPerDay || 4,
        },
      });
      teacherId = newTeacher.id;
      console.log(`  upserted teacher row for ${t.name} (${code})`);
    }

    if (existingTeacher && !existingTeacher.account) {
      teacherId = existingTeacher.id;
    }

    // The timetable's id for this teacher points at the row; a link made earlier (a merge, a pick) is kept.
    if (teacherId) await prisma.teacherKey.upsert({ where: { key: t.id }, create: { key: t.id, teacherId }, update: {} });

    // Check user account for this teacher
    const userForTeacher = teacherId ? await prisma.teacherAccount.findUnique({ where: { teacherId } }) : null;

    if (!userForTeacher && teacherId) {
      const uname = usernameFor(t.id, t.name);
      let targetUname = uname;
      if (takenUsernames.has(targetUname)) {
        targetUname = `${uname}_cs`;
      }

      await createAccount(
        { username: targetUname, name: t.name, roleId: teacherRole.id, passwordHash: await hashPassword(`${targetUname}123`), owner: { kind: "TEACHER", teacherId } },
        { id: true },
      );
      takenUsernames.add(targetUname);
      console.log(`  created teacher user: ${targetUname} / ${targetUname}123`);
    }
  }

  // Create default CS draft timetable if none exists
  const timetableCount = await prisma.timetable.count();
  if (timetableCount === 0) {
    await prisma.timetable.create({
      data: {
        name: "School of CS — 2026–27 (Jul–Dec)",
        note: "Initial School of CS timetable draft",
        stage: "DRAFT",
        // The college's fixed Saturday blocks belong to the week from the
        // moment it exists, not from the first time someone generates.
        cells: fixedCells(config) as any,
        config: config as any,
        createdByName: "Developer",
        version: 1,
      },
    });
    console.log("  created initial draft: 'School of CS — 2026–27 (Jul–Dec)'");
  }
}

async function main() {
  await importCsSchool();
  // Teachers added or renamed in a timetable since the import need logins too.
  const added = await syncTeacherAccounts();
  for (const u of added) console.log(`  created teacher user: ${u} / ${u}123`);
}

if (process.argv[1]?.includes("import-cs-school")) {
  main()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
