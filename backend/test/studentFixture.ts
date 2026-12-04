import request from "supertest";
import type { Express } from "express";
import { authed, loginToken, prisma } from "./helpers.js";
import { account, publishSmallWeek } from "./weekFixture.js";
import { hashPassword } from "../src/auth/password.js";
import { syncCatalog } from "../src/services/classCatalog.js";
import { resetPassword } from "../src/services/studentAccounts.js";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export type Client = Awaited<ReturnType<typeof authed>>;

/** The small week, BCA 2 A, three students (Asha and Bina in 1 A, Chand in 2 A) and staff sign-ins. */
export async function college(app: Express) {
  const tt = await publishSmallWeek();
  const config = tt.config as any;
  config.sections.push({ id: "bca2a", name: "BCA 3rd sem · A", program: "bca", year: 2, section: "A" });
  const cells = tt.cells as any;
  cells["bca2a|Wednesday|1"] = { subjectId: "m", teacherId: "mr-rohan", roomId: "r1", locked: false, note: "" };
  await prisma.timetable.update({ where: { id: tt.id }, data: { config, cells } });
  await syncCatalog();
  const a = await prisma.section.findFirstOrThrow({ where: { yearNumber: 1, label: "A" } });
  const b = await prisma.section.findFirstOrThrow({ where: { yearNumber: 2, label: "A" } });
  const student = async (serial: number, name: string, sectionId: string) => {
    const s = await prisma.student.create({
      data: { rollNo: `26BCA${String(serial).padStart(3, "0")}`, admissionYear: 2026, serial, name, sectionId, phone: `98765${String(serial).padStart(5, "0")}`, fatherName: "Father " + name },
    });
    await prisma.studentPlacement.create({ data: { studentId: s.id, sectionId, fromDay: day("2026-09-01") } });
    return s;
  };
  const asha = await student(1, "Asha Kumari", a.id);
  const bina = await student(2, "Bina Das", a.id);
  const chand = await student(3, "Chand Oraon", b.id);
  const staff: Record<string, Client> = {};
  const users: Record<string, { id: string; teacherId: string | null }> = {};
  for (const [name, code] of [["sara", "SARA"], ["rohan", "ROHAN"], ["meena", "MEENA"]]) {
    const u = await account(name, "teacher", code);
    users[name] = u;
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(`${name}12345`) } });
    staff[name] = await authed(app, name, `${name}12345`);
  }
  const office = await account("office", "registrar");
  await prisma.user.update({ where: { id: office.id }, data: { passwordHash: await hashPassword("office12345") } });
  staff.office = await authed(app, "office", "office12345");
  const dev = await authed(app);
  return { a, b, asha, bina, chand, users, dev, sara: staff.sara, rohan: staff.rohan, meena: staff.meena, office: staff.office };
}

/** A student's own sign-in: get/post/put helpers. */
export async function studentClient(app: Express, studentId: string) {
  const d = await prisma.user.findUniqueOrThrow({ where: { username: "dev" } });
  const { username, password } = await resetPassword(d.id, studentId);
  const token = await loginToken(app, username, password);
  const auth = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
  return { get: (u: string) => auth(request(app).get(u)), post: (u: string) => auth(request(app).post(u)), put: (u: string) => auth(request(app).put(u)), token };
}

/** Every key name anywhere in a JSON value. */
export function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); allKeys(x, out); }
  return out;
}
