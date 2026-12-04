/**
 * Face sign-in: choose the similarity threshold from pilot scores.
 *
 *   npx tsx scripts/face-login-roc.mts scores.json
 *
 * scores.json: { "genuine": [0.71, ...], "impostor": [0.08, ...] }
 *   genuine  = the score of a person's own tries (what `scoreProbes` returns),
 *   impostor = the score of every other person's tries against that person.
 * Prints, for each threshold, how many right-person tries would be turned away
 * (false reject) and how many wrong-person tries would get in (false accept),
 * and the lowest threshold that keeps false accepts at or under the target.
 * Scores are numbers only: the pilot never needs pictures or templates.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Scores = { genuine: number[]; impostor: number[] };
export type RocRow = { threshold: number; falseReject: number; falseAccept: number };

/** Rates at each threshold from `from` to `to` in `step`s. */
export function rocTable(s: Scores, from = 0.3, to = 0.8, step = 0.05): RocRow[] {
  const rows: RocRow[] = [];
  for (let t = from; t <= to + 1e-9; t += step) {
    const threshold = Math.round(t * 100) / 100;
    rows.push({
      threshold,
      falseReject: s.genuine.length ? s.genuine.filter((x) => x < threshold).length / s.genuine.length : 0,
      falseAccept: s.impostor.length ? s.impostor.filter((x) => x >= threshold).length / s.impostor.length : 0,
    });
  }
  return rows;
}

/** The lowest threshold whose false-accept rate is at or under `maxFalseAccept`; null when none is. */
export function recommend(rows: RocRow[], maxFalseAccept: number): RocRow | null {
  return rows.find((r) => r.falseAccept <= maxFalseAccept) ?? null;
}

const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: npx tsx scripts/face-login-roc.mts scores.json [maxFalseAccept=0.0001]");
    process.exit(1);
  }
  const scores = JSON.parse(readFileSync(file, "utf8")) as Scores;
  const target = Number(process.argv[3] ?? 0.0001);
  const rows = rocTable(scores);
  console.log(`${scores.genuine.length} right-person tries, ${scores.impostor.length} wrong-person tries`);
  for (const r of rows) console.log(`threshold ${r.threshold.toFixed(2)}  turned away ${pct(r.falseReject).padStart(7)}  let in wrongly ${pct(r.falseAccept).padStart(7)}`);
  const pick = recommend(rows, target);
  console.log(
    pick
      ? `Lowest threshold at or under ${pct(target)} wrongly let in: ${pick.threshold.toFixed(2)} (turns away ${pct(pick.falseReject)} of right-person tries)`
      : `No threshold up to ${rows[rows.length - 1].threshold.toFixed(2)} reaches ${pct(target)}; more pilot data or a better camera set-up is needed`,
  );
  if (scores.impostor.length < 30_000 && target < 1 / scores.impostor.length) {
    console.log(`Note: ${scores.impostor.length} wrong-person tries cannot show a rate below about 1 in ${Math.ceil(scores.impostor.length / 3)}; treat this as a check, not a proof.`);
  }
}
