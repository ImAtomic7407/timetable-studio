/**
 * The live feed: who needs to look again, right now. Anything that changes the
 * college's day calls `announce` with what changed ("leave", "messages", …);
 * the WebSocket at /api/live (http/live.ts) passes it on, and each page reloads
 * the part it shows. Only the name of what changed goes out (and the ids of the
 * records touched, so a page can reload just those), never the data — a page
 * still fetches through its normal, permission-checked route, so nobody sees
 * anything they couldn't before.
 *
 * Who hears it: `users` narrows it to those accounts (a notice for one
 * teacher); otherwise a topic goes to those whose permissions let them see it
 * (`AUDIENCE`), and a topic not listed there to everyone signed in.
 */
export type Change = { topics: string[]; users?: string[]; ids?: string[] };

const listeners = new Set<(c: Change) => void>();

export function announce(topics: string[], users?: string[], ids?: string[]) {
  if (!topics.length || (users && !users.length)) return;
  const change: Change = { topics };
  if (users) change.users = users;
  if (ids?.length) change.ids = [...new Set(ids)];
  for (const l of listeners) l(change);
}

export function onChange(listener: (c: Change) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * A topic only staff with one of these permissions can open a page for. Kept to
 * pages that are plainly office-only; anything a teacher or student screen also
 * shows (timetables, cover, messages, leave, setup) stays open to all.
 */
const AUDIENCE: Record<string, string[]> = {
  students: ["students.read", "students.manage", "students.accounts", "students.memberships"],
  "student-fields": ["students.settings", "students.read", "students.manage"],
  attendance: ["attendance.mark", "leave.approve", "face.enrol", "face.manage", "attendance.records"],
  face: ["face.enrol", "face.manage", "attendance.mark"],
  materials: ["material.manage", "material.view"],
  "field-requests": ["notices.manage"],
  audit: ["audit.read"],
  history: ["audit.read"],
  library: ["library.desk", "library.hours"],
};

/** The topics in `topics` that someone holding `permissions` should hear. */
export function topicsHeard(topics: string[], permissions: ReadonlySet<string>): string[] {
  return topics.filter((t) => !AUDIENCE[t] || AUDIENCE[t].some((p) => permissions.has(p)));
}

/** What a write under /api/<area> announces. Setup areas share one topic. */
const SETUP = new Set(["streams", "sections", "rooms", "subjects", "teachers", "rules", "catalog"]);
export function topicsFor(path: string): string[] {
  const area = /^\/api\/([a-z-]+)/.exec(path)?.[1];
  if (!area || area === "auth" || area === "logs" || area === "live") return [];
  // A student's own writes (doubts, answers) and teachers' doubts replies are announced by the
  // service to the two people concerned; never to everyone signed in.
  if (area === "student" || area === "doubts") return [];
  // A file sent but not yet on a post is the sender's alone; the post that takes it announces itself.
  if (area === "uploads") return [];
  // A phone's waiting marks, sent later, are class attendance marks like any other.
  if (area === "queue") return ["class-attendance"];
  if (SETUP.has(area)) return ["setup"];
  if (area === "roles" || area === "permissions") return ["users"];
  // A card or a sign-in made for a student shows on the students list.
  if (area === "student-accounts" || area === "student-codes") return ["students"];
  // A field added or changed reshapes the student form and list; a club request shows on the list.
  if (area === "student-fields") return ["students", "student-fields"];
  if (area === "memberships") return ["students"];
  // Reading a scanned card changes nothing.
  if (path.startsWith("/api/students/by-code")) return [];
  // A teacher turning down a cover, and the office's answer, go through messages.
  if (area === "messages") return ["messages", "cover"];
  // A face mark is an attendance mark, so the attendance list looks again too.
  if (area === "face") return ["face", "attendance"];
  // An undo puts back students, accounts, roles or a timetable.
  if (area === "history") return ["history", "students", "users", "timetables"];
  // Homework, notices and shared files show on the students' first page.
  if (area === "notice-board" && path.startsWith("/api/notice-board/requests")) return ["class-board", "field-requests"];
  if (area === "class-board" || area === "notice-board") return ["class-board"];
  if (area === "materials") return ["materials", "class-board"];
  return [area];
}

/** Record ids are cuids or uuids; "day", "count" and other path words are not. */
const ID = /^(c[a-z0-9]{20,32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * The records a write touched: ids in its path (`/api/students/:id/status`)
 * and the `id` of what it answered with (a new record). Empty when it can't
 * tell, and then a page reloads everything it shows.
 */
export function idsFor(path: string, body: unknown): string[] {
  const ids = path.split("?")[0].split("/").filter((s) => ID.test(s));
  const id = body && typeof body === "object" && !Array.isArray(body) ? (body as { id?: unknown }).id : undefined;
  if (typeof id === "string" && ID.test(id)) ids.push(id);
  return [...new Set(ids)];
}
