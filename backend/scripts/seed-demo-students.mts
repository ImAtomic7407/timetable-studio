/**
 * Fill every class with made-up students, so the Students page can be tried on
 * a realistic list (40 to 70 per class).
 *
 *   DATABASE_URL=postgresql://...:55433/... npm run seed:students            # shows what it would add
 *   DATABASE_URL=postgresql://...:55433/... npm run seed:students -- --yes   # adds them
 *
 * Everything here is invented. The pattern is fixed so nobody mistakes it for a
 * real person:
 *   - names are drawn from two short lists, so they are common but not anyone's;
 *   - the student's phone is 90000 + 5 digits, the father's 91000 + 5 digits and
 *     the mother's 92000 + 5 digits (the five digits count up from 00001);
 *   - the email is first.last.<number>@example.com (a domain reserved for examples);
 *   - the address is a made-up house number on a made-up street.
 * The same seed always gives the same students. A class that already has students
 * is left alone. Roll numbers are given by the system, exactly as when a person
 * adds a class list.
 *
 * It refuses to run unless the database is the throwaway copy the connect
 * worktree uses (port 55433): never point it at the real database.
 */
import { prisma } from "../src/db/client.js";
import { importMany, type ImportRow } from "../src/services/students.js";

const COPY_PORT = "55433";
const FIRST = [
  "Aarav", "Aditi", "Ananya", "Arjun", "Bhavna", "Chirag", "Deepa", "Dev", "Divya", "Farhan", "Gauri", "Harsh", "Isha", "Jatin",
  "Kavya", "Kunal", "Lakshmi", "Manish", "Meera", "Nikhil", "Neha", "Om", "Pooja", "Pranav", "Priya", "Rahul", "Riya", "Rohan",
  "Sakshi", "Sameer", "Sana", "Tanvi", "Uday", "Vikram", "Vidya", "Yash", "Zoya", "Ayesha", "Karan", "Simran",
];
const LAST = [
  "Kumar", "Kumari", "Sharma", "Nair", "Singh", "Mahto", "Prasad", "Mishra", "Gupta", "Das", "Sinha", "Jha", "Munda", "Oraon",
  "Toppo", "Khan", "Ansari", "Pandey", "Yadav", "Thakur", "Roy", "Ghosh", "Patel", "Nair", "Reddy", "Bhatt", "Soren", "Hansda",
];
const STREETS = ["Lake Road", "Station Road", "Market Lane", "College Road", "Temple Street", "Garden Colony", "Canal Road", "Hill View"];
const TOWNS = ["Ranchi", "Jamshedpur", "Dhanbad", "Bokaro", "Hazaribagh", "Deoghar", "Giridih", "Ramgarh"];
const BLOOD = ["O+", "O+", "O+", "B+", "B+", "A+", "A+", "AB+", "O-", "B-", "A-", "AB-"];

/** A small fixed-seed random number generator, so a re-run gives the same list. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  const apply = process.argv.includes("--yes");
  const url = new URL(process.env.DATABASE_URL ?? "postgresql://unset@unset/unset");
  if (url.port !== COPY_PORT) {
    console.error(`Refusing to run: the database is on port ${url.port || "(none)"}, not ${COPY_PORT}. This only fills the worktree's throwaway copy.`);
    process.exitCode = 1;
    return;
  }

  const actor = await prisma.user.findUnique({ where: { username: "dev" }, select: { id: true } });
  if (!actor) throw new Error("There is no dev account to record this under");
  const sections = await prisma.section.findMany({
    where: { retiredAt: null },
    include: { stream: true, _count: { select: { students: true } } },
    orderBy: [{ stream: { code: "asc" } }, { yearNumber: "asc" }, { label: "asc" }],
  });

  const rand = seeded(20261007);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  // Carry on after the made-up phones and emails already given out, so a second run never collides with the first.
  let counter = await prisma.student.count();
  let total = 0;
  for (const sec of sections) {
    const where = `${sec.stream.code} year ${sec.yearNumber} ${sec.label}`;
    if (sec._count.students > 0) { console.log(`${where}: already has ${sec._count.students}, left alone`); continue; }
    const n = 40 + Math.floor(rand() * 31);
    if (!apply) { console.log(`${where}: would add ${n}`); total += n; continue; }

    const used = new Set<string>();
    const rows: ImportRow[] = [];
    while (rows.length < n) {
      const first = pick(FIRST), last = pick(LAST);
      const name = `${first} ${last}`;
      if (used.has(name)) continue;
      used.add(name);
      counter += 1;
      const num = String(counter).padStart(5, "0");
      const house = 1 + Math.floor(rand() * 240);
      rows.push({
        name,
        sectionId: sec.id,
        phone: `90000${num}`,
        fatherPhone: `91000${num}`,
        motherPhone: `92000${num}`,
        email: `${first}.${last}.${counter}@example.com`.toLowerCase(),
        bloodGroup: pick(BLOOD),
        address: `${house}, ${pick(STREETS)}\n${pick(TOWNS)}, Jharkhand`,
      });
    }
    const r = await importMany(actor.id, rows);
    total += r.added;
    console.log(`${where}: added ${r.added}${r.skipped.length ? `, skipped ${r.skipped.length} (first: ${JSON.stringify(r.skipped[0]).slice(0, 160)})` : ""}${r.made.length ? ` (${r.made[0].rollNo} to ${r.made[r.made.length - 1].rollNo})` : ""}`);
  }
  console.log(apply ? `Added ${total} made-up students.` : `Would add ${total} made-up students. Run again with --yes.`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
