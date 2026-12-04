/**
 * Wording studio rules (no screen, no DOM): which saved words belong to a line of
 * text on a page, and what the edit box sends. The server holds the changes
 * (`GET /api/ui-text`); `layer.ts` applies what these functions decide.
 */

export type UiApp = "office" | "teacher" | "student" | "signin";

export type Change = {
  id: string;
  app: UiApp;
  /** A page (office route, teacher/student tab, `login`) or `*` for every page of the app. */
  place: string;
  original: string;
  text: string | null;
  hidden: boolean;
  version: number;
};

export type Index = Map<string, Change>;

/** Trim and collapse whitespace: the way a line is matched. */
export const squeeze = (s: string): string => s.replace(/\s+/g, " ").trim();

const key = (app: string, place: string, original: string) => `${app}\u0000${place}\u0000${squeeze(original)}`;

export function buildIndex(changes: readonly Change[]): Index {
  const m: Index = new Map();
  for (const c of changes) m.set(key(c.app, c.place, c.original), c);
  return m;
}

/** The change for this page if any, else the app's `*` change, else null. */
export function lookup(index: Index | null, app: string, place: string, original: string): Change | null {
  if (!index || !squeeze(original)) return null;
  return index.get(key(app, place, original)) ?? index.get(key(app, "*", original)) ?? null;
}

/** The change saved at exactly this place (no fallback), for its version. */
export function exact(index: Index | null, app: string, place: string, original: string): Change | null {
  return index?.get(key(app, place, original)) ?? null;
}

export type Decision = { kind: "same" } | { kind: "text"; value: string } | { kind: "hide" };

/**
 * What to do with one text node's text. The new words keep the node's own leading
 * and trailing whitespace. The value is only ever used as plain text.
 */
export function decide(raw: string, app: string, place: string, index: Index | null): Decision {
  const c = lookup(index, app, place, raw);
  if (!c) return { kind: "same" };
  if (c.hidden) return { kind: "hide" };
  if (c.text === null) return { kind: "same" };
  const lead = /^\s*/.exec(raw)?.[0] ?? "";
  const trail = /\s*$/.exec(raw)?.[0] ?? "";
  return { kind: "text", value: lead + c.text + trail };
}

/** Tags whose text is never reworded; the box's own parts carry `data-ui-skip`. */
export const SKIP_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "SCRIPT", "STYLE", "NOSCRIPT"]);
export const SKIP_SELECTOR = [...SKIP_TAGS].map((t) => t.toLowerCase()).join(",") + ",[contenteditable],[data-ui-skip]";
export const ATTRS = ["placeholder", "title", "aria-label"] as const;

export type Scope = "page" | "every";
export const scopePlace = (scope: Scope, place: string): string => (scope === "every" ? "*" : place);

export type SaveBody = { app: UiApp; place: string; original: string; text: string | null; hidden: boolean; version?: number };

/** The exact body of `PUT /api/ui-text`. Hide sends no words; a change that exists sends its version. */
export function saveBody(a: {
  app: UiApp; place: string; original: string; text: string; hidden: boolean; existing: Change | null;
}): SaveBody {
  const body: SaveBody = {
    app: a.app, place: a.place, original: squeeze(a.original),
    text: a.hidden ? null : a.text.replace(/\s+/g, " ").trim(), hidden: a.hidden,
  };
  if (a.existing) body.version = a.existing.version;
  return body;
}

/** One line for the Words page: what it was, and what it is now. */
export function describeChange(c: Pick<Change, "text" | "hidden">): string {
  return c.hidden ? "Hidden" : (c.text ?? "");
}

export const APP_NAMES: Record<UiApp, string> = {
  office: "Office", teacher: "Teacher app", student: "Student app", signin: "Sign-in page",
};
