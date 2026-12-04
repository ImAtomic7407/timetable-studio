// Teacher app: every tab at 390/768/1280, light + dark, plus a contrast scan of visible text.
// Run against a lane server only (never the live one):
//   PLAYWRIGHT=<path to playwright> TT_URL=https://localhost:5181 TT_USER=<teacher> TT_PASS=<password> \
//   node scripts/contrast-scan.cjs [Today,Attendance] [390,768]
// Screenshots go to app/.shots/contrast (git-ignored); low-contrast text is printed.
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const OUT = require("path").join(__dirname, "../.shots/contrast/");
for (const k of ["TT_URL", "TT_USER", "TT_PASS"]) if (!process.env[k]) { console.error(`set ${k}`); process.exit(1); }
require("fs").mkdirSync(OUT, { recursive: true });
const TABS = ["Today", "Timetable", "Attendance", "Messages", "Doubts", "Leave", "Material", "Homework", "Settings"];
const SIZES = [[1280, 860], [768, 1024], [390, 844]];
const only = process.argv[2] ? process.argv[2].split(",") : null;
const sizes = process.argv[3] ? SIZES.filter(([w]) => process.argv[3].split(",").includes(String(w))) : SIZES;

const scan = () => {
  const lum = (c) => { const m = c.match(/[\d.]+/g); if (!m) return null; let [r, g, b, a = 1] = m.map(Number); if (c.startsWith("color(")) { r *= 255; g *= 255; b *= 255; }
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return { L: 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b), a }; };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; const l = lum(c); if (l && l.a > 0.6) return l; } return lum("rgb(255,255,255)"); };
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!el.offsetParent && getComputedStyle(el).position !== "fixed") continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").trim();
    if (!own) continue;
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const cs = getComputedStyle(el); if (cs.visibility === "hidden" || +cs.opacity < 0.5) continue;
    const fg = lum(cs.color), bg = bgOf(el); if (!fg || !bg) continue;
    const ratio = (Math.max(fg.L, bg.L) + 0.05) / (Math.min(fg.L, bg.L) + 0.05);
    const big = parseFloat(cs.fontSize) >= 18.6 || (parseFloat(cs.fontSize) >= 14 && +cs.fontWeight >= 700);
    if (ratio < (big ? 3 : 4.5)) out.push(`${ratio.toFixed(2)} ${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${own.slice(0, 40)}"`);
  }
  return [...new Set(out)].slice(0, 12);
};

const seen = {};
(async () => {
  const browser = await chromium.launch();
  for (const [w, h] of sizes) for (const theme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, ignoreHTTPSErrors: true, colorScheme: theme, hasTouch: w < 900 });
    for (const u of ["**/api/auth/login", "**/api/auth/me"]) await ctx.route(u, async (r) => {
      const res = await r.fetch(); const j = await res.json().catch(() => null);
      if (!j) return r.fulfill({ response: res });
      const fix = (o) => { if (o && typeof o === "object") { if ("mustChangePassword" in o) o.mustChangePassword = false; Object.values(o).forEach(fix); } };
      fix(j); return r.fulfill({ response: res, json: j });
    });
    const page = await ctx.newPage();
    await page.goto(process.env.TT_URL);
    await page.getByLabel(/username/i).fill(process.env.TT_USER);
    await page.getByLabel(/password/i).fill(process.env.TT_PASS);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForTimeout(2500);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    for (const t of TABS) {
      if (only && !only.includes(t)) continue;
      const menu = page.getByRole("button", { name: "Open menu" });
      if (await menu.count()) { await menu.click(); await page.waitForTimeout(350); }
      const b = page.getByRole("button", { name: new RegExp(`^${t}`) }).first();
      if (!(await b.count())) { console.log("no tab", t); continue; }
      await b.click();
      await page.waitForTimeout(1100);
      const tag = `${t}-${w}-${theme}`;
      await page.screenshot({ path: `${OUT}${tag}.png` });
      const bad = await page.evaluate(scan);
      for (const x of bad) (seen[x] ??= []).push(tag);
    }
    await ctx.close();
  }
  await browser.close();
  for (const [k, v] of Object.entries(seen)) console.log(k, "<-", v.length > 4 ? v.slice(0, 4).join(" ") + ` +${v.length - 4}` : v.join(" "));
  console.log("done");
})().catch((e) => { console.error(e.message.split("\n").slice(0, 6).join("\n")); process.exit(1); });
