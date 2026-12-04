/**
 * On a phone, office tables with a few columns read better as one card per row,
 * each value under its column name, than as a table cut off at the screen edge.
 * This marks such tables (class `stack`) and copies each column heading onto its
 * cells (`data-label`); the CSS in app.css draws the cards below 900px.
 * Wide grids (a week, a register) and tables with their own phone layout keep
 * sideways scrolling.
 */

/** Most columns a table may have (its buttons column included) and still become cards. */
export const STACK_MAX_COLUMNS = 8;

/** Tables that already arrange themselves on a phone (`week`: day grids that scroll in their frame;
 *  `stacked`: hand-made phone rows with their own labels). */
const OWN_LAYOUT = ["students-table", "week", "stacked"];

const DAY = /^(mon|tue|wed|thu|fri|sat|sun)/i;

/** Whether a table with these classes and these column headings becomes cards. A week grid
 *  (days across the top) stays a grid: it is read across, not row by row. */
export function shouldStack(classes: readonly string[], labels: readonly string[]): boolean {
  if (!classes.includes("data")) return false;
  if (OWN_LAYOUT.some((c) => classes.includes(c))) return false;
  if (labels.filter((l) => DAY.test(l)).length >= 3) return false;
  return labels.length > 1 && labels.length <= STACK_MAX_COLUMNS;
}

/** Longest word that still fits half a phone card without breaking. */
const LONG_WORD = 14;

/** A value with a word too long for half a card (an email address) gets the card's full width. */
export function isLongValue(text: string): boolean {
  return text.trim().split(/\s+/).some((word) => word.length > LONG_WORD);
}

/** Heading text for each column, spreading a heading over the columns it spans. */
export function columnLabels(heads: readonly { text: string; span: number }[]): string[] {
  const out: string[] = [];
  for (const h of heads) for (let i = 0; i < Math.max(1, h.span); i++) out.push(h.text.replace(/\s+/g, " ").trim());
  return out;
}

function label(table: HTMLTableElement): void {
  const headRow = table.tHead?.rows[table.tHead.rows.length - 1];
  if (!headRow) return;
  const labels = columnLabels([...headRow.cells].map((c) => ({ text: c.textContent ?? "", span: c.colSpan })));
  if (!shouldStack([...table.classList], labels)) {
    table.classList.remove("stack");
    return;
  }
  table.classList.add("stack");
  for (const body of table.tBodies) {
    for (const row of body.rows) {
      let col = 0;
      for (const cell of row.cells) {
        if (cell.colSpan > 1) cell.setAttribute("data-wide", "");
        else if (labels[col] && cell.getAttribute("data-label") !== labels[col]) cell.setAttribute("data-label", labels[col]);
        cell.toggleAttribute("data-long", isLongValue(cell.textContent ?? ""));
        col += Math.max(1, cell.colSpan);
      }
    }
  }
}

/** Labels every office table under `root` now and whenever the page changes. */
export function watchTables(root: HTMLElement): () => void {
  let queued = 0;
  const run = () => { queued = 0; root.querySelectorAll<HTMLTableElement>("table.data").forEach(label); };
  const observer = new MutationObserver(() => { if (!queued) queued = requestAnimationFrame(run); });
  run();
  observer.observe(root, { childList: true, subtree: true });
  return () => { observer.disconnect(); if (queued) cancelAnimationFrame(queued); };
}
