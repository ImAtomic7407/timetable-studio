#!/usr/bin/env node
/**
 * Writes data/other-streams-2026-27.json: the B.Com and BSc streams, sized from
 * the BCA data (same teachers per class, same periods per teacher, same share of
 * outside-department periods). Seeded, so running it twice gives identical bytes.
 *
 * Run:  node shared/timetable-core/scripts/generate-streams.mjs
 * To add a stream (e.g. BBA) add an entry to STREAMS below and run again; the
 * loader and validator need no change.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "other-streams-2026-27.json");

// ---- seeded random (mulberry32) -------------------------------------------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FEMALE = ["Ananya", "Priya", "Kavya", "Meera", "Divya", "Neha", "Shruti", "Pooja", "Ritika", "Swati", "Nandini", "Isha", "Tanvi", "Aditi", "Lakshmi", "Sunita", "Rekha", "Anjali"];
const MALE = ["Rohan", "Arjun", "Vikram", "Karthik", "Sanjay", "Manish", "Deepak", "Nitin", "Rahul", "Suresh", "Ajay", "Harish", "Gaurav", "Pranav", "Varun", "Mohan", "Imran", "Tarun"];
const SURNAME = ["Iyer", "Nair", "Sharma", "Nair", "Reddy", "Menon", "Gupta", "Pillai", "Joshi", "Bansal", "Khanna", "Das", "Mishra", "Kulkarni", "Chauhan", "Bhatt", "Rao", "Saxena", "Tiwari", "Malhotra", "Sinha", "Kapoor", "Naidu", "Ghosh", "Singh", "Patel", "Mehta", "Agarwal"];

// ---- the streams ----------------------------------------------------------
// A subject line: [id suffix, name, kind, weekly periods, department | "pool:<pool teacher id>", pairedLabOf?]
// Real subjects go to a department's teachers; pool subjects go to the college's
// outside departments (already in the BCA data), as BCA does. A lab is taught by
// the teacher of its theory subject, as in BCA.
const STREAMS = [
  {
    id: "bcom", code: "BCOM", name: "B.Com", seed: 20260901,
    sectionsPerYear: { 1: 4, 2: 4, 3: 3 },
    departments: { "Accounting & Finance": 5, "Business & Management": 4, "Economics & Law": 3, "Commerce Computing": 2 },
    rooms: { first: 501, labs: [["BCOM-LAB-1", "Commerce Computer Lab 1"], ["BCOM-LAB-2", "Commerce Computer Lab 2"]], hall: ["BCOM-HALL", "Commerce Hall"] },
    years: {
      1: [
        ["FA", "Financial Accounting", "theory", 4, "Accounting & Finance"],
        ["BO", "Business Organisation", "theory", 3, "Business & Management"],
        ["BE", "Business Economics", "theory", 4, "Economics & Law"],
        ["BM", "Business Mathematics", "theory", 3, "Economics & Law"],
        ["CF", "Computer Fundamentals", "theory", 3, "Commerce Computing"],
        ["CFL", "Computer Fundamentals Lab", "lab", 2, "Commerce Computing", "CF"],
        ["ENG", "English", "theory", 2, "pool:pool-english"],
        ["EVS", "Environmental Studies", "theory", 2, "pool:pool-evs"],
        ["HIN", "Hindi", "theory", 2, "pool:pool-hindi"],
      ],
      2: [
        ["CA", "Corporate Accounting", "theory", 4, "Accounting & Finance"],
        ["CO", "Cost Accounting", "theory", 3, "Accounting & Finance"],
        ["CL", "Company Law", "theory", 3, "Economics & Law"],
        ["IT", "Income Tax", "theory", 4, "Accounting & Finance"],
        ["BK", "Banking and Insurance", "theory", 3, "Economics & Law"],
        ["TL", "Tally and Accounting Software Lab", "lab", 3, "Commerce Computing"],
        ["BC", "Business Communication", "theory", 3, "pool:pool-english"],
        ["HIN", "Hindi", "theory", 2, "pool:pool-hindi"],
        ["UHV", "Universal Human Values", "theory", 2, "pool:pool-psychology"],
      ],
      3: [
        ["AU", "Auditing", "theory", 4, "Accounting & Finance"],
        ["FIN", "Financial Management", "theory", 4, "Accounting & Finance"],
        ["MK", "Marketing Management", "theory", 4, "Business & Management"],
        ["GS", "GST and Indirect Taxes", "theory", 3, "Economics & Law"],
        ["MA", "Management Accounting", "theory", 4, "Accounting & Finance"],
        ["EC", "E-Commerce", "theory", 3, "Commerce Computing"],
        ["PE", "Professional English", "theory", 4, "pool:pool-english"],
      ],
    },
  },
  {
    id: "bsc", code: "BSC", name: "BSc", seed: 20260902,
    sectionsPerYear: { 1: 3, 2: 3, 3: 2 },
    departments: { Physics: 3, Chemistry: 3, Mathematics: 2, "Computer Science": 2 },
    rooms: { first: 601, labs: [["BSC-PHY-LAB-1", "Physics Lab 1"], ["BSC-PHY-LAB-2", "Physics Lab 2"], ["BSC-CHEM-LAB-1", "Chemistry Lab 1"], ["BSC-CHEM-LAB-2", "Chemistry Lab 2"], ["BSC-COMP-LAB-1", "Science Computer Lab"]], hall: ["BSC-HALL", "Science Hall"] },
    years: {
      1: [
        ["MEC", "Mechanics and Properties of Matter", "theory", 4, "Physics"],
        ["PHL", "Physics Lab I", "lab", 2, "Physics", "MEC", "BSC-PHY-LAB"],
        ["INO", "Inorganic Chemistry", "theory", 4, "Chemistry"],
        ["CHL", "Chemistry Lab I", "lab", 2, "Chemistry", "INO", "BSC-CHEM-LAB"],
        ["CAL", "Calculus", "theory", 4, "Mathematics"],
        ["CPR", "Programming in C", "theory", 3, "Computer Science"],
        ["ENG", "English", "theory", 2, "pool:pool-english"],
        ["EVS", "Environmental Studies", "theory", 2, "pool:pool-evs"],
        ["HIN", "Hindi", "theory", 2, "pool:pool-hindi"],
      ],
      2: [
        ["EMG", "Electricity and Magnetism", "theory", 4, "Physics"],
        ["PHL", "Physics Lab II", "lab", 2, "Physics", "EMG", "BSC-PHY-LAB"],
        ["ORG", "Organic Chemistry", "theory", 4, "Chemistry"],
        ["CHL", "Chemistry Lab II", "lab", 2, "Chemistry", "ORG", "BSC-CHEM-LAB"],
        ["DEQ", "Differential Equations", "theory", 4, "Mathematics"],
        ["PYS", "Python for Science", "theory", 3, "Computer Science"],
        ["HIN", "Hindi", "theory", 2, "pool:pool-hindi"],
        ["UHV", "Universal Human Values", "theory", 2, "pool:pool-psychology"],
        ["CEN", "Communicative English", "theory", 3, "pool:pool-english"],
      ],
      3: [
        ["QNT", "Quantum Mechanics", "theory", 4, "Physics"],
        ["PHL", "Physics Lab III", "lab", 3, "Physics", "QNT", "BSC-PHY-LAB"],
        ["PCH", "Physical Chemistry", "theory", 4, "Chemistry"],
        ["CHL", "Chemistry Lab III", "lab", 2, "Chemistry", "PCH", "BSC-CHEM-LAB"],
        ["RAN", "Real Analysis", "theory", 4, "Mathematics"],
        ["NUM", "Numerical Methods", "theory", 2, "Computer Science"],
        ["PE", "Professional English", "theory", 4, "pool:pool-english"],
      ],
    },
  },
];

// ---- generation -----------------------------------------------------------
const stream = (s) => ({ id: s.id, code: s.code, name: s.name, durationYears: 3, periodsPerDay: 6, daysPerWeek: 6, note: "" });

function build(streams) {
  const out = { note: "Generated by scripts/generate-streams.mjs (seeded). Do not edit by hand; edit the script and run it again.", streams: [], sections: [], teachers: [], rooms: [], subjects: [], batchSubjects: [] };
  const usedIds = new Set();
  const uniq = (id) => { if (usedIds.has(id.toLowerCase())) throw new Error(`duplicate id ${id}`); usedIds.add(id.toLowerCase()); return id; };

  for (const s of streams) {
    const rand = rng(s.seed);
    out.streams.push(stream(s));
    const P = s.code; // id prefix, e.g. BCOM

    // teachers, grouped by department
    const deptTeachers = {};
    const names = new Set();
    for (const [dept, n] of Object.entries(s.departments)) {
      deptTeachers[dept] = [];
      for (let i = 0; i < n; i++) {
        let first, last, female, key;
        do {
          female = rand() < 0.5;
          const pool = female ? FEMALE : MALE;
          first = pool[Math.floor(rand() * pool.length)];
          last = SURNAME[Math.floor(rand() * SURNAME.length)];
          key = `${first}-${last}`.toLowerCase();
        } while (names.has(key));
        names.add(key);
        const title = rand() < 0.3 ? "Dr" : female ? (rand() < 0.5 ? "Ms" : "Mrs") : "Mr";
        const id = uniq(`${title.toLowerCase()}-${key}`);
        const t = { id, name: `${title}. ${first} ${last}`, department: dept, email: uniq(`${first}.${last}@demo.college.edu`.toLowerCase()), maxPerDay: 4, maxPerWeek: 24, unavailable: [], prefersEarly: false, note: "Demo teacher (generated)", primarySubjectIds: [], pool: false, aliases: [] };
        out.teachers.push(t);
        deptTeachers[dept].push(t);
      }
    }
    const teacherById = new Map(out.teachers.map((t) => [t.id, t]));

    // rooms
    const sectionList = [];
    for (const [y, n] of Object.entries(s.sectionsPerYear)) for (let i = 0; i < n; i++) sectionList.push({ year: Number(y), letter: "ABCDEF"[i] });
    const homeRooms = sectionList.map((_, i) => uniq(`R-${s.rooms.first + i}`));
    homeRooms.forEach((id) => out.rooms.push({ id, name: `Room ${id.slice(2)}`, kind: "room", capacity: 60, shared: false }));
    for (const [id, name] of s.rooms.labs) out.rooms.push({ id: uniq(id), name, kind: "lab", capacity: 40, shared: false, program: s.name });
    out.rooms.push({ id: uniq(s.rooms.hall[0]), name: s.rooms.hall[1], kind: "hall", capacity: 200, shared: true });

    // subjects: one per (year, suffix); eligible = 3 teachers of the department (rotating)
    const subjects = {};
    let rot = 0;
    for (const [y, lines] of Object.entries(s.years)) {
      for (const [suffix, name, kind, weekly, dept, pairedWith] of lines) {
        const id = uniq(`${P}-${y}-${suffix}`);
        let eligible;
        if (dept.startsWith("pool:")) eligible = [dept.slice(5)];
        else if (pairedWith) eligible = subjects[`${y}-${pairedWith}`].eligibleTeacherIds;
        else {
          const members = deptTeachers[dept];
          const k = Math.min(3, members.length);
          eligible = Array.from({ length: k }, (_, i) => members[(rot + i) % members.length].id);
          rot += 1;
        }
        const sub = { id, name, code: id, kind, programs: [s.name], weeklyCount: weekly, eligibleTeacherIds: eligible, credits: dept.startsWith("pool:") ? 2 : kind === "lab" ? 3 : 4, category: dept.startsWith("pool:") ? "pool" : "core" };
        subjects[`${y}-${suffix}`] = sub;
        out.subjects.push(sub);
        for (const tid of eligible) { const t = teacherById.get(tid); if (t && !t.primarySubjectIds.includes(id)) t.primarySubjectIds.push(id); }
      }
    }
    // Foundation & Mentoring and Activity (first year, Saturday), as in BCA
    // Each first-year class has its own guide (they all meet on Saturday period 3,
    // so a teacher can guide only one class); guides come from the whole stream.
    const guideTeachers = Object.values(deptTeachers).flat();
    const guidesUsed = new Set();
    const fm = { id: uniq(`${P}-FM`), name: "Foundation & Mentoring", code: `${P}-FM`, kind: "fixed", programs: [s.name], weeklyCount: 1, eligibleTeacherIds: guideTeachers.map((t) => t.id), credits: 0, category: "core" };
    const act = { id: uniq(`${P}-ACT`), name: "Activity", code: `${P}-ACT`, kind: "fixed", programs: [s.name], weeklyCount: 1, eligibleTeacherIds: [], credits: 0, category: "core" };
    out.subjects.push(fm, act);

    // sections + batchSubjects
    const load = new Map(out.teachers.map((t) => [t.id, 0]));
    const pick = (ids, w) => ids.slice().sort((a, b) => load.get(a) - load.get(b) || a.localeCompare(b))[0];
    const yearTh = { 1: "1st", 2: "3rd", 3: "5th" };
    const labRound = {};
    const base = (secId, subjectId, weekly, teacherId, roomId) => ({ sectionId: secId, subjectId, weeklyCount: weekly, teacherId, roomId, preferredPeriods: [], avoidPeriods: [], requiresConsecutive: false, combinedWithSectionId: null, note: "" });

    // guides first so they spread over the first-year sections
    sectionList.forEach((sec, i) => {
      const secId = uniq(`${P}-${sec.year}-${sec.letter}`);
      out.sections.push({ id: secId, name: `${s.name} ${yearTh[sec.year]} sem · ${sec.letter}`, program: s.name, year: sec.year, section: sec.letter, homeRoomId: homeRooms[i] });
      const chosen = {};
      for (const [suffix, , kind, weekly, dept, pairedWith, labPrefix] of s.years[sec.year]) {
        const sub = subjects[`${sec.year}-${suffix}`];
        let teacherId, roomId = homeRooms[i];
        if (dept.startsWith("pool:")) teacherId = dept.slice(5);
        else if (pairedWith) teacherId = chosen[pairedWith];
        else { teacherId = pick(sub.eligibleTeacherIds); chosen[suffix] = teacherId; }
        if (!dept.startsWith("pool:")) load.set(teacherId, load.get(teacherId) + weekly);
        if (kind === "lab") {
          const labs = s.rooms.labs.map(([id]) => id).filter((id) => !labPrefix || id.startsWith(labPrefix));
          // science labs differ by subject, so they are pinned and rotate within that subject's labs;
          // a lab with no prefix (B.Com's computer labs) is left loose for the solver to place
          const key = labPrefix || "";
          labRound[key] = (labRound[key] ?? 0);
          roomId = labPrefix ? labs[labRound[key]++ % labs.length] : null;
        }
        out.batchSubjects.push(base(secId, sub.id, weekly, teacherId, roomId));
      }
      if (sec.year === 1) {
        const guide = pick(fm.eligibleTeacherIds.filter((id) => !guidesUsed.has(id)));
        guidesUsed.add(guide);
        load.set(guide, load.get(guide) + 1);
        out.batchSubjects.push({ ...base(secId, fm.id, 1, guide, homeRooms[i]), note: "Taken by the class guide, the same teacher all year.", fixedSlots: [{ day: "Saturday", period: 3 }] });
        out.batchSubjects.push({ ...base(secId, act.id, 1, null, s.rooms.hall[0]), note: "The whole first year together in the hall. College ends after it.", fixedSlots: [{ day: "Saturday", period: 4 }] });
      }
    });
  }
  return out;
}

const text = JSON.stringify(build(STREAMS), null, 2) + "\n";
writeFileSync(OUT, text);
console.log(`wrote ${OUT} (${text.length} bytes)`);
