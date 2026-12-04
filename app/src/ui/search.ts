// Rules for the search box in the top bar: what matches a typed word, and in which order.
// Pure, so it is checked without a browser (search.test.ts).

/** One thing the search can open: a page, an action, a teacher, a class, a student. */
export type Hit = {
  id: string;
  label: string;
  /** A second line, e.g. "Teacher" or "26BCA235 · BCA 1 A". */
  sub?: string;
  /** The heading it is listed under: "Pages", "Teachers", "Classes"... */
  group: string;
  /** Other words people use for it ("classroom" for Classes, "cover" for Substitutions). Not shown. */
  words?: string[];
};

/** Lower case, no accents, single spaces. */
export function plain(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const wordsOf = (s: string) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);

/** How well one typed word fits a hit; 0 = not at all. */
function tokenScore(t: string, h: Hit): number {
  const label = plain(h.label);
  if (wordsOf(h.label).some((w) => w.startsWith(t))) return label.startsWith(t) ? 60 : 50;
  if ((h.words ?? []).some((w) => wordsOf(w).some((x) => x.startsWith(t)))) return 35;
  if (label.includes(t)) return 25;
  if (h.sub && plain(h.sub).includes(t)) return 15;
  if ((h.words ?? []).some((w) => plain(w).includes(t))) return 10;
  return 0;
}

/**
 * The best `max` hits for what was typed. Every typed word has to fit somewhere
 * (name, second line or other words); a name that starts with the whole text comes first.
 * Nothing typed: the first `max` in the order given (the suggestions).
 */
export function rank(list: Hit[], q: string, max = 8): Hit[] {
  const text = plain(q);
  if (!text) return list.slice(0, max);
  const tokens = text.split(" ");
  const scored: { h: Hit; s: number; i: number }[] = [];
  list.forEach((h, i) => {
    let s = 0;
    for (const t of tokens) {
      const one = tokenScore(t, h);
      if (!one) return;
      s += one;
    }
    if (plain(h.label) === text) s += 200;
    else if (plain(h.label).startsWith(text)) s += 100;
    scored.push({ h, s, i });
  });
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.slice(0, max).map((x) => x.h);
}

/** Hits under their headings, headings in the order they first appear. */
export function byGroup(hits: Hit[]): [string, Hit[]][] {
  const out = new Map<string, Hit[]>();
  for (const h of hits) out.set(h.group, [...(out.get(h.group) ?? []), h]);
  return [...out];
}

/** The list the arrow keys walk: grouped order, so the highlight moves the way the eye reads. */
export function flatOrder(hits: Hit[]): Hit[] {
  return byGroup(hits).flatMap(([, list]) => list);
}

/** Next highlighted row for an arrow key; wraps round at either end. -1 = none. */
export function step(at: number, count: number, key: string): number {
  if (count === 0) return -1;
  if (key === "ArrowDown") return at < 0 ? 0 : (at + 1) % count;
  if (key === "ArrowUp") return at <= 0 ? count - 1 : at - 1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return at;
}

/** The one shortcut that opens search anywhere: Ctrl+K, or ⌘K on a Mac. */
export function isSearchKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey?: boolean }): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k";
}

/** Typed text long enough to ask the server for people (students) by name or roll no. */
export const FIND_FROM = 2;
export const wantsFind = (q: string) => plain(q).length >= FIND_FROM;

