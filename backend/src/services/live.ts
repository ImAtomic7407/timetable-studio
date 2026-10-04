/**
 * The live feed: who needs to look again, right now. Anything that changes the
 * college's day calls `announce` with what changed ("leave", "messages", …);
 * the WebSocket at /api/live (http/live.ts) passes it to every open page, and
 * each page reloads the part it shows. Only the name of what changed goes out,
 * never the data — a page still fetches through its normal, permission-checked
 * route, so nobody sees anything they couldn't before.
 *
 * `users` narrows it to those accounts (a notice for one teacher); without it
 * everyone signed in hears it.
 */
export type Change = { topics: string[]; users?: string[] };

const listeners = new Set<(c: Change) => void>();

export function announce(topics: string[], users?: string[]) {
  if (!topics.length || (users && !users.length)) return;
  const change: Change = users ? { topics, users } : { topics };
  for (const l of listeners) l(change);
}

export function onChange(listener: (c: Change) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What a write under /api/<area> announces. Setup areas share one topic. */
const SETUP = new Set(["streams", "sections", "rooms", "subjects", "teachers", "rules", "catalog"]);
export function topicsFor(path: string): string[] {
  const area = /^\/api\/([a-z-]+)/.exec(path)?.[1];
  if (!area || area === "auth" || area === "logs" || area === "live") return [];
  if (SETUP.has(area)) return ["setup"];
  if (area === "roles" || area === "permissions") return ["users"];
  // A teacher turning down a cover, and the office's answer, go through messages.
  if (area === "messages") return ["messages", "cover"];
  return [area];
}
