/** Screen rules for the Students pages, kept apart from the screens so they can be checked on their own. */
import type { ClassLetter, ClassStream, Student, StatusFilter, StudentStatus } from "../../data/api/students";

/**
 * What the column headings have chosen. Each column has its own choice and none
 * depends on another: an empty one means "all". The year is the year of study
 * (1, 2, 3), the section is the class letter, `joined` is the year they joined.
 */
export type Filter = { stream: string; year: number | null; section: string; joined: number | null };

export const NO_FILTER: Filter = { stream: "", year: null, section: "", joined: null };

/** "BCA · year 1 · A" — the one way a class is written, in cells, lists and the caption. */
export const classLabel = (stream: string, year: number, letter: string) => `${stream} · year ${year} · ${letter}`;

export const students = (n: number) => `${n} ${n === 1 ? "student" : "students"}`;

const live = (s: ClassLetter) => s.students;

export function streamTotals(catalogue: ClassStream[]): { code: string; name: string; count: number }[] {
  return catalogue.map((st) => ({
    code: st.code, name: st.name,
    count: st.years.reduce((n, y) => n + y.sections.reduce((m, s) => m + live(s), 0), 0),
  }));
}

export const headCount = (catalogue: ClassStream[]) => streamTotals(catalogue).reduce((n, t) => n + t.count, 0);

// ---- What each column heading offers -----------------------------------------------------
// Every list is the sorted, unique values of its column across the whole college, so a
// heading never hides a value that exists. A class dropped from the timetable still counts
// while students are in it.

const inUse = (s: ClassLetter) => !s.retired || s.students > 0;
const unique = <T,>(xs: T[]) => [...new Set(xs)];
const byNumber = (a: number, b: number) => a - b;
const byText = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export const streamOptions = (catalogue: ClassStream[]): string[] => catalogue.map((c) => c.code).sort(byText);

export const yearOptions = (catalogue: ClassStream[]): number[] =>
  unique(catalogue.flatMap((c) => c.years.filter((y) => y.sections.some(inUse)).map((y) => y.year))).sort(byNumber);

export const sectionOptions = (catalogue: ClassStream[]): string[] =>
  unique(catalogue.flatMap((c) => c.years.flatMap((y) => y.sections.filter(inUse).map((s) => s.label)))).sort(byText);

/** The years students joined in (from the server), always including the one chosen, so a choice never vanishes from its own list. */
export const joinedOptions = (years: number[], chosen: number | null): number[] =>
  unique(chosen === null ? years : [...years, chosen]).sort(byNumber);

/** How many columns are narrowing the list. */
export const filterCount = (f: Filter) => [f.stream, f.year !== null, f.section, f.joined !== null].filter(Boolean).length;

// ---- Classes in the add and change forms ---------------------------------------------------

/**
 * The class letters a student can be put in: the ones that exist for that stream
 * and year. A class that has been dropped from the timetable is only offered to
 * the student who is still in it (`keep`).
 */
export function lettersFor(catalogue: ClassStream[], code: string, year: number, keep = ""): ClassLetter[] {
  const y = catalogue.find((c) => c.code === code)?.years.find((x) => x.year === year);
  return (y?.sections ?? []).filter((s) => !s.retired || s.id === keep);
}

/** The years a stream has classes in. */
export const yearsFor = (catalogue: ClassStream[], code: string) =>
  (catalogue.find((c) => c.code === code)?.years ?? []).map((y) => y.year);

/** Where a section id sits in the catalogue, or null when it is not there. */
export function locate(catalogue: ClassStream[], sectionId: string): { stream: string; year: number; letter: string } | null {
  for (const st of catalogue) for (const y of st.years) for (const s of y.sections) {
    if (s.id === sectionId) return { stream: st.code, year: y.year, letter: s.label };
  }
  return null;
}

/** Every class once, for a single "pick a class" list, grouped by stream and year. */
export function classGroups(catalogue: ClassStream[]): { label: string; options: { id: string; text: string }[] }[] {
  return catalogue.flatMap((st) => st.years.map((y) => ({
    label: `${st.code} · year ${y.year}`,
    options: y.sections.map((s) => ({ id: s.id, text: `${classLabel(st.code, y.year, s.label)}${s.retired ? " (no longer in the timetable)" : ""}` })),
  })));
}

/** Does this student still belong in the list the headings ask for? (After changing one.) */
export function matches(s: Pick<Student, "streamCode" | "year" | "section" | "admissionYear">, f: Filter): boolean {
  return (!f.stream || s.streamCode === f.stream) && (f.year === null || s.year === f.year)
    && (!f.section || s.section === f.section) && (f.joined === null || s.admissionYear === f.joined);
}

// ---- Year joined ---------------------------------------------------------------------------

/** The year the current session began (it starts in June), from a day written "2026-10-07". Same rule as the server. */
export function sessionYear(day: string): number {
  const [y, m] = day.split("-").map(Number);
  return m >= 6 ? y : y - 1;
}

/** The year a student in year N of their course joined, in this session: a first-year joined this session, a second-year the one before. */
export const joinedYearFor = (session: number, studyYear: number) => session - (Math.max(studyYear, 1) - 1);

/** A kept 10-digit number as it is written and read: "98765 43210". Anything else is shown as it is; none is "". */
export function phoneText(p: string | null | undefined): string {
  if (!p) return "";
  return /^\d{10}$/.test(p) ? `${p.slice(0, 5)} ${p.slice(5)}` : p;
}

// ---- Status --------------------------------------------------------------------------------

const STATUS_WORD: Record<StudentStatus, string> = { ACTIVE: "Current", LEFT: "Left", PASSED_OUT: "Passed out" };
export const statusWord = (s: StudentStatus) => STATUS_WORD[s];

export const STATUS_CHOICES: { value: StatusFilter; label: string }[] = [
  { value: "active", label: "Current" },
  { value: "left", label: "Left" },
  { value: "passed", label: "Passed out" },
  { value: "all", label: "All" },
];

export type ChipKey = "stream" | "year" | "section" | "joined" | "status";
export type Chip = { key: ChipKey; text: string };

/** One chip for each narrowing in force, in the order of the column headings; status only when it is not "Current". */
export function activeChips(f: Filter, status: StatusFilter): Chip[] {
  const chips: Chip[] = [];
  if (f.stream) chips.push({ key: "stream", text: f.stream });
  if (f.year !== null) chips.push({ key: "year", text: `Year ${f.year}` });
  if (f.section) chips.push({ key: "section", text: `Section ${f.section}` });
  if (f.joined !== null) chips.push({ key: "joined", text: `Joined ${f.joined}` });
  if (status !== "active") chips.push({ key: "status", text: status === "all" ? "Current or not" : status === "left" ? "Left" : "Passed out" });
  return chips;
}

/** Whether anything narrows the list: a heading list, the search box, or a status other than "Current". */
export const isNarrowed = (f: Filter, search: string, status: StatusFilter) => filterCount(f) > 0 || !!search || status !== "active";

/** The line above the table: how many students the filter finds in all (null while the server is still counting). */
export function resultsLine(total: number | null, narrowed: boolean, search: string): string {
  if (total === null) return "Finding students…";
  if (!narrowed) return `All ${total} current ${total === 1 ? "student" : "students"}`;
  return `${students(total)}${search ? ` matching “${search}”` : ""}`;
}

/** "Showing 50 of 312" while the list has more pages than are on screen; "" once everything is shown. */
export const showingText = (shown: number, total: number | null) => (total !== null && shown > 0 && shown < total ? `Showing ${shown} of ${total}` : "");

/** The status cell: nothing for a current student (unless "All" is chosen), the word and the day for the rest. */
export function stateText(status: StudentStatus, on: string | null, showCurrent: boolean): string {
  if (status === "ACTIVE") return showCurrent ? "Current" : "";
  return on ? `${STATUS_WORD[status]} · ${shortDay(on)}` : STATUS_WORD[status];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-03-05" as "5 Mar 2026". Anything unreadable is shown as it came. */
export function shortDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : iso;
}

/** Which classes have students but are not in the published timetable: a sentence, or "" when all are. */
export function notInTimetable(catalogue: ClassStream[]): string {
  const rows = catalogue.flatMap((st) => st.years.flatMap((y) => y.sections.filter((s) => s.students > 0).map((s) => ({ s, text: classLabel(st.code, y.year, s.label) }))));
  const bad = rows.filter((r) => r.s.retired || r.s.className === null);
  if (bad.length === 0) return "";
  if (bad.length === rows.length) return "No class here is in the published timetable yet.";
  const names = bad.slice(0, 4).map((r) => r.text);
  const more = bad.length > 4 ? ` and ${bad.length - 4} more` : "";
  return `Not in the published timetable yet: ${names.join(", ")}${more}.`;
}

/** Today as the college writes a day (YYYY-MM-DD), in the browser's own clock. */
export function todayIso(now = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}
