// Who is this? Pure rules, no camera and no model, so they can be tested alone.

/** Both templates are unit length, so the dot product is the cosine. */
const cosine = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** Every registered person's best score against this face template, highest first. */
export function scorePeople(template, people, model) {
  const rows = [];
  for (const p of people) {
    const list = p.templates?.[model];
    if (!list || !list.length) continue;
    let best = -1;
    for (const t of list) best = Math.max(best, cosine(template, t));
    rows.push({ id: p.id, name: p.name, score: best });
  }
  return rows.sort((a, b) => b.score - a.score);
}

/**
 * One frame's verdict.
 *  match   top score is high enough and clearly ahead of the next person
 *  unsure  high enough, but the next person is too close (look-alike)
 *  unknown the best score is too low: not someone registered
 */
export function decide(rows, { threshold, margin }) {
  const top = rows[0], next = rows[1];
  if (!top || top.score < threshold) return { kind: "unknown", top, next, gap: null };
  const gap = top.score - (next ? next.score : 0);
  if (gap < margin) return { kind: "unsure", top, next, gap };
  return { kind: "match", top, next, gap };
}

/** Needs `need` of the last `window` frames to agree before it commits. */
export class Stabiliser {
  constructor(window = 5, need = 3) { this.window = window; this.need = need; this.items = []; }
  reset() { this.items = []; }
  push(decision) {
    this.items.push(decision);
    if (this.items.length > this.window) this.items.shift();
    return this.verdict();
  }
  verdict() {
    const counts = new Map();
    for (const d of this.items) {
      const key = d.kind === "match" ? `match:${d.top.id}` : d.kind;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    let best = null;
    for (const [key, n] of counts) if (n >= this.need && (!best || n > best.n)) best = { key, n };
    const last = this.items[this.items.length - 1];
    if (!best || !last) return { kind: "unsure", top: last?.top, next: last?.next, gap: last?.gap ?? null, steady: false };
    if (best.key.startsWith("match:")) {
      const mine = [...this.items].reverse().find((d) => d.kind === "match" && `match:${d.top.id}` === best.key);
      return { ...mine, steady: true };
    }
    const mine = [...this.items].reverse().find((d) => d.kind === best.key);
    return { ...mine, steady: true };
  }
}

/** What a logged attempt counts as, given who was really there. */
export function classify(truth, verdict) {
  const named = verdict.kind === "match";
  if (truth.kind === "person") {
    if (named && verdict.top.id === truth.id) return "correct";
    if (named) return "wrong_person";
    return "handed_to_card";
  }
  if (truth.kind === "stranger") return named ? "wrong_person" : "correct_refusal";
  return named ? "photo_accepted" : "photo_refused"; // truth.kind === "photo"
}

export const OUTCOME_TEXT = {
  correct: "Right person marked",
  wrong_person: "Wrong person marked",
  handed_to_card: "Handed to the card",
  correct_refusal: "Stranger refused",
  photo_accepted: "Photo or screen accepted",
  photo_refused: "Photo or screen refused",
};

/** Totals and score ranges for one model's logged attempts. */
export function summarise(logs, model) {
  const rows = logs.filter((l) => l.model === model);
  const counts = Object.fromEntries(Object.keys(OUTCOME_TEXT).map((k) => [k, 0]));
  let lowestRight = null, highestWrong = null;
  for (const r of rows) {
    counts[r.outcome] = (counts[r.outcome] || 0) + 1;
    if (r.genuineScore != null) lowestRight = lowestRight == null ? r.genuineScore : Math.min(lowestRight, r.genuineScore);
    if (r.impostorScore != null) highestWrong = highestWrong == null ? r.impostorScore : Math.max(highestWrong, r.impostorScore);
  }
  const people = rows.filter((r) => r.truth.kind === "person").length;
  return { attempts: rows.length, people, counts, lowestRight, highestWrong };
}
