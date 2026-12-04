import { toggleClass, toggleStream, type Draft, type FoundPeople, type Person, type Targets } from "./noticeBoard";

/**
 * Rules of the notice's To box: one line of chosen names (all students, streams,
 * classes, students, teachers) and the suggestions offered while typing.
 */

export type Pick = { kind: "everyone" | "stream" | "class" | Person["kind"]; id: string; name: string };
export type Suggestion = Pick & { hint: string };

export const ALL_STUDENTS: Pick = { kind: "everyone", id: "everyone", name: "All students" };
const MAX_SHOWN = 12;
const GONE = "Not on the timetable";

/** What is chosen, in a fixed order: all students, streams, classes, students, teachers. */
export function picksOf(d: Draft, t: Targets): Pick[] {
  const stream = (id: string) => t.streams.find((s) => s.id === id)?.name ?? GONE;
  const klass = (id: string) => t.classes.find((c) => c.id === id)?.name ?? GONE;
  return [
    ...(d.everyone ? [ALL_STUDENTS] : []),
    ...d.streamIds.map((id) => ({ kind: "stream" as const, id, name: stream(id) })),
    ...d.classIds.map((id) => ({ kind: "class" as const, id, name: klass(id) })),
    ...d.people.filter((p) => p.kind === "student"),
    ...d.people.filter((p) => p.kind === "teacher"),
  ];
}

const samePerson = (a: Person, b: Pick) => a.kind === b.kind && a.id === b.id;

export function addPick(d: Draft, p: Pick, t: Targets): Draft {
  switch (p.kind) {
    case "everyone":
      // Every student is covered, so only the teachers stay as named.
      return { ...d, everyone: true, streamIds: [], classIds: [], people: d.people.filter((x) => x.kind === "teacher") };
    case "stream":
      return d.streamIds.includes(p.id) ? d : toggleStream(d, p.id, t);
    case "class": {
      const streamId = t.classes.find((c) => c.id === p.id)?.streamId;
      return d.classIds.includes(p.id) || (streamId && d.streamIds.includes(streamId)) ? d : toggleClass(d, p.id);
    }
    default:
      return d.people.some((x) => samePerson(x, p)) ? d : { ...d, people: [...d.people, { kind: p.kind, id: p.id, name: p.name }] };
  }
}

export function removePick(d: Draft, p: Pick): Draft {
  switch (p.kind) {
    case "everyone": return { ...d, everyone: false };
    case "stream": return { ...d, streamIds: d.streamIds.filter((x) => x !== p.id) };
    case "class": return { ...d, classIds: d.classIds.filter((x) => x !== p.id) };
    default: return { ...d, people: d.people.filter((x) => !samePerson(x, p)) };
  }
}

/**
 * What to offer for the typed text: with nothing typed, all students and the
 * streams; otherwise matching streams and classes, then the people the server
 * found. Anything already chosen, or covered by a choice, is left out.
 */
export function suggestions(text: string, d: Draft, t: Targets, found: FoundPeople | null): Suggestion[] {
  const q = text.trim().toLowerCase();
  const local: Suggestion[] = [
    { ...ALL_STUDENTS, hint: "Every current student" },
    ...t.streams.map((s) => ({ kind: "stream" as const, id: s.id, name: s.name, hint: "Stream" })),
    ...(q ? t.classes.map((c) => ({ kind: "class" as const, id: c.id, name: c.name, hint: "Class" })) : []),
  ].filter((s) => (q ? s.name.toLowerCase().includes(q) : true));
  const people: Suggestion[] = [
    ...(found?.students ?? []).map((s) => ({ kind: "student" as const, id: s.id, name: `${s.name} (${s.rollNo})`, hint: s.className || "Student" })),
    ...(found?.teachers ?? []).map((x) => ({ kind: "teacher" as const, id: x.id, name: x.name, hint: "Teacher" })),
  ];
  const chosen = new Set(picksOf(d, t).map((p) => `${p.kind}:${p.id}`));
  const covered = (s: Suggestion) => {
    if (chosen.has(`${s.kind}:${s.id}`)) return true;
    if (d.everyone && s.kind !== "teacher") return true;
    if (s.kind === "class") return d.streamIds.includes(t.classes.find((c) => c.id === s.id)?.streamId ?? "");
    return false;
  };
  return [...local, ...people].filter((s) => !covered(s)).slice(0, MAX_SHOWN);
}
