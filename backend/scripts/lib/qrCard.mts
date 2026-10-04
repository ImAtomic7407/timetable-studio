/**
 * Rendering for the printable QR cards. Pure functions: payload in, markup out.
 * Nothing here touches the database or the filesystem, so the card design can be
 * changed without going near credential handling.
 */
import qrcode from "qrcode-generator";

export type CardPerson = {
  username: string;
  name: string;
  roleKey: string;
  roleName: string;
  payload: string;
  /** The short code for typing in by hand. Cards issued before it existed have none. */
  cardCode?: string;
};

/** ID-1 card, portrait, in millimetres — the size of a bank or student card. */
const CARD_W = 54;
const CARD_H = 86;
/** Four empty modules on every side, as the QR spec requires to stay scannable. */
const QUIET = 4;

/**
 * The QR itself, as one <path> of dark modules. Error correction M survives a
 * scuffed or partly covered card while staying dense enough to read fast.
 */
function qrPath(payload: string): { d: string; count: number } {
  const qr = qrcode(0, "M");
  qr.addData(payload);
  qr.make();
  const count = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) d += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
    }
  }
  return { d, count };
}

/** Escapes text going into markup — names come from the database. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** One person's card as a standalone, print-ready SVG at true physical size. */
export function cardSvg(p: CardPerson): string {
  const { d, count } = qrPath(p.payload);
  const side = count + QUIET * 2;
  // The QR occupies the top of the card; the name block sits under it.
  const qrSize = 40;
  const qrX = (CARD_W - qrSize) / 2;
  const qrY = 8;
  const scale = qrSize / side;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}mm" height="${CARD_H}mm"
  viewBox="0 0 ${CARD_W} ${CARD_H}" role="img"
  aria-label="Sign-in card for ${esc(p.name)}">
  <rect width="${CARD_W}" height="${CARD_H}" rx="3" fill="#ffffff" stroke="#d8d3ca" stroke-width="0.3"/>
  <text x="${CARD_W / 2}" y="5.2" text-anchor="middle" font-family="Georgia, serif"
    font-size="2.6" fill="#8a8279" letter-spacing="0.45">TIMETABLE STUDIO</text>
  <g transform="translate(${qrX} ${qrY}) scale(${scale})">
    <rect width="${side}" height="${side}" fill="#ffffff"/>
    <path d="${d}" fill="#14110d"/>
  </g>
${p.cardCode ? `  <text x="${CARD_W / 2}" y="52.6" text-anchor="middle" font-family="ui-monospace, Menlo, monospace"
    font-size="3.3" font-weight="700" fill="#14110d" letter-spacing="0.35">${esc(p.cardCode)}</text>
` : ""}  <line x1="7" y1="55.5" x2="${CARD_W - 7}" y2="55.5" stroke="#e6e1d8" stroke-width="0.3"/>
  <text x="${CARD_W / 2}" y="62" text-anchor="middle" font-family="Georgia, serif"
    font-size="4" fill="#14110d">${esc(p.name)}</text>
  <text x="${CARD_W / 2}" y="67.6" text-anchor="middle" font-family="ui-monospace, Menlo, monospace"
    font-size="2.9" fill="#6b6359">${esc(p.username)}</text>
  <text x="${CARD_W / 2}" y="74.5" text-anchor="middle" font-family="Helvetica, Arial, sans-serif"
    font-size="2.5" fill="#8a8279" letter-spacing="0.6">${esc(p.roleName.toUpperCase())}</text>
  <text x="${CARD_W / 2}" y="81" text-anchor="middle" font-family="Helvetica, Arial, sans-serif"
    font-size="2.1" fill="#a9a298">${p.cardCode ? "Scan it, or type the code" : "Show at sign-in"} · do not photograph</text>
</svg>`;
}

/** A printable sheet of every card in one category, laid out at true size. */
export function sheetHtml(roleName: string, people: CardPerson[], cards: string[]): string {
  const items = people.map((p, i) => `    <figure class="slot">
${cards[i].split("\n").map((l) => "      " + l).join("\n")}
    </figure>`).join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(roleName)} sign-in cards</title>
<style>
  @page { size: A4; margin: 10mm; }
  :root { color-scheme: light; }
  body { margin: 0; padding: 12mm; background: #f7f5f1; color: #14110d;
    font-family: Georgia, "Times New Roman", serif; }
  header { max-width: 190mm; margin: 0 auto 10mm; }
  h1 { margin: 0 0 2mm; font-size: 22px; font-weight: 400; }
  p { margin: 0; font-family: Helvetica, Arial, sans-serif; font-size: 12px; color: #6b6359; }
  .sheet { display: flex; flex-wrap: wrap; gap: 6mm; max-width: 190mm; margin: 0 auto; }
  .slot { margin: 0; }
  .slot svg { display: block; }
  @media print {
    body { background: #fff; padding: 0; }
    header { display: none; }
    .slot { break-inside: avoid; }
  }
</style>
</head>
<body>
  <header>
    <h1>${esc(roleName)} — sign-in cards</h1>
    <p>${people.length} card${people.length === 1 ? "" : "s"}. Print at 100% scale; each card is 54 × 86 mm.
       Anyone holding a card can sign in as that person — hand them out in person and re-issue if one is lost.</p>
  </header>
  <div class="sheet">
${items}
  </div>
</body>
</html>`;
}

/** The index across categories. */
export function indexHtml(groups: { roleKey: string; roleName: string; count: number }[], issuedAt: string): string {
  const rows = groups.map((g) => `      <li>
        <a href="./${esc(g.roleKey)}/index.html">${esc(g.roleName)}</a>
        <span>${g.count} card${g.count === 1 ? "" : "s"}</span>
      </li>`).join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Sign-in cards</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; padding: 40px 24px; background: #f7f5f1; color: #14110d;
    font-family: Georgia, "Times New Roman", serif; }
  main { max-width: 560px; margin: 0 auto; }
  h1 { font-size: 26px; font-weight: 400; margin: 0 0 4px; }
  .sub { font-family: Helvetica, Arial, sans-serif; font-size: 13px; color: #6b6359; margin: 0 0 28px; }
  ul { list-style: none; margin: 0; padding: 0; border-top: 1px solid #e6e1d8; }
  li { display: flex; justify-content: space-between; align-items: baseline;
    padding: 14px 0; border-bottom: 1px solid #e6e1d8; }
  a { color: #14110d; text-decoration: none; font-size: 18px; }
  a:hover { text-decoration: underline; }
  span { font-family: Helvetica, Arial, sans-serif; font-size: 12px; color: #8a8279; }
</style>
</head>
<body>
  <main>
    <h1>Sign-in cards</h1>
    <p class="sub">Issued ${esc(issuedAt)}. Every card here is live — issuing again replaces it.</p>
    <ul>
${rows}
    </ul>
  </main>
</body>
</html>`;
}
