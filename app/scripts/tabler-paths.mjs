#!/usr/bin/env node
// Turns chosen Tabler outline icons (MIT, licence in src/ui/TABLER-LICENSE.txt) into the
// one-line path entries of src/ui/Icon.tsx. Not run by the build; paste what it prints.
//
//   node scripts/tabler-paths.mjs "<folder with tabler-outline/>" library=books clock id-badge=id-badge-2
//
// Each argument is `ourName=tablerName` or just `tablerName`. Only <path> elements are
// allowed (Tabler's invisible 24×24 frame path is dropped); anything else is refused so
// an icon never arrives half drawn.
import { readFileSync } from "node:fs";
import path from "node:path";

const [folder, ...picks] = process.argv.slice(2);
if (!folder || !picks.length) {
  console.error('usage: node scripts/tabler-paths.mjs "<icons folder>" ourName=tablerName …');
  process.exit(2);
}

let failed = false;
for (const pick of picks) {
  const [ours, tabler = ours] = pick.split("=");
  const file = path.join(folder, "tabler-outline", `${tabler}.svg`);
  let svg;
  try { svg = readFileSync(file, "utf8"); } catch { console.error(`missing: ${file}`); failed = true; continue; }
  const body = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const shapes = body.match(/<[a-z]+\b[^>]*>/g) ?? [];
  const other = shapes.filter((s) => !s.startsWith("<path"));
  if (other.length) { console.error(`${tabler}: has ${other.map((s) => s.split(/\s/)[0]).join(", ")}, only <path> is allowed`); failed = true; continue; }
  const d = shapes
    .filter((s) => !/stroke="none"/.test(s))
    .map((s) => s.match(/\sd="([^"]+)"/)?.[1] ?? "")
    .filter(Boolean)
    .join("");
  const key = /^[a-z]+$/.test(ours) ? ours : `"${ours}"`;
  console.log(`  ${key}: "${d}",`);
}
process.exit(failed ? 1 : 0);
