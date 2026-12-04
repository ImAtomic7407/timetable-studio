import { apiRequest } from "../../data/api/apiClient";

/**
 * Which notifications go out. The server's catalogue (`notificationKinds.ts`)
 * is the only list: the admin page reads every kind with the college's switch,
 * and Settings reads the categories that can reach the person signed in.
 */

export type Audience = "student" | "teacher" | "office";
export type KindLine = { kind: string; label: string; for: Audience[]; on: boolean };
export type CategoryLine = { key: string; label: string; mutable: boolean; kinds: KindLine[] };
export type Mine = { categories: CategoryLine[]; muted: string[] };

const WORD: Record<Audience, string> = { student: "students", teacher: "teachers", office: "the office" };

/** "Students, teachers and the office". */
export function forText(to: Audience[]): string {
  const words = to.map((a) => WORD[a]);
  const joined = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0] ?? "";
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/** Sign-in and security always go: neither the college nor a person can stop them. */
export const switchable = (c: Pick<CategoryLine, "mutable">) => c.mutable;

/** Kinds in this category the college has switched off, for the line under a person's switch. */
export const offByCollege = (c: CategoryLine) => c.kinds.filter((k) => !k.on).map((k) => k.label);

/** Staff read through /api/notifications; a student's sign-in only reaches /api/student. */
export type Side = "staff" | "student";
const base = (side: Side) => (side === "student" ? "/api/student/notifications" : "/api/notifications");
const put = (body: unknown): RequestInit => ({ method: "PUT", body: JSON.stringify(body) });

export const controlsApi = {
  switches: () => apiRequest<{ categories: CategoryLine[] }>("/api/notifications/switches"),
  setSwitch: (kind: string, on: boolean) =>
    apiRequest<{ categories: CategoryLine[] }>(`/api/notifications/switches/${encodeURIComponent(kind)}`, put({ on })),
  mine: (side: Side) => apiRequest<Mine>(`${base(side)}/kinds`),
  setMute: (side: Side, category: string, muted: boolean) =>
    apiRequest<Mine>(`${base(side)}/mutes/${encodeURIComponent(category)}`, put({ muted })),
};
