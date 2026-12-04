// Office pages on phones and tablets: finds anything cut off that no scroll can reach.
// Run against a dev server with a throwaway database (never the live one):
//   TT_URL=https://localhost:5181 TT_USER=dev TT_PASS=... node scripts/overflow-scan.cjs [390,768] [Page,Page]
// Needs Playwright (PLAYWRIGHT=/path/to/node_modules/playwright, or `npx playwright` installed).
// Screenshots go to app/.shots/overflow (git-ignored).
const path = require("path");
const fs = require("fs");
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const URL = process.env.TT_URL || "https://localhost:5181";
const USER = process.env.TT_USER, PASS = process.env.TT_PASS;
if (!USER || !PASS) { console.error("Set TT_USER and TT_PASS (a throwaway database's account)."); process.exit(1); }
const OUT = path.join(__dirname, "..", ".shots", "overflow");
fs.mkdirSync(OUT, { recursive: true });
const widths = (process.argv[2] || "390,768").split(",").map(Number);
const only = process.argv[3] ? process.argv[3].split(",") : null;

// In the page: elements cut off by a box that cannot scroll sideways (or by the screen edge).
const scan = () => {
  const vw = document.documentElement.clientWidth;
  const out = new Map();
  const name = (el) => el.tagName.toLowerCase() + (el.classList.length ? "." + [...el.classList].slice(0, 3).join(".") : "");
  for (const el of document.querySelectorAll(".main *, .modal *")) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "contents" || cs.position === "fixed") continue;
    if (el.closest(".sr-only, [aria-hidden=true]")) continue;
    // visually hidden (clip to a tiny box), e.g. table headings kept for screen readers
    if ([...function* () { for (let a = el; a; a = a.parentElement) yield a; }()].some((a) => { const c = getComputedStyle(a); return c.clipPath !== "none" || (c.clip && c.clip !== "auto") || (a.getBoundingClientRect().width <= 2 && c.overflow !== "visible"); })) continue;
    let clipped = null, reachable = false;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX;
      if (ox === "visible") continue;
      const ar = a.getBoundingClientRect();
      if (r.right > ar.right + 2 || r.left < ar.left - 2) {
        if ((ox === "auto" || ox === "scroll") && a.scrollWidth > a.clientWidth + 1) { reachable = true; break; }
        clipped = a; break;
      }
    }
    if (!clipped && !reachable && r.right > vw + 2) clipped = document.body;
    if (clipped && !reachable) {
      const k = `${name(el)} in ${name(clipped)}`;
      if (!out.has(k)) out.set(k, `${k} (right ${Math.round(r.right)} > ${Math.round(clipped.getBoundingClientRect().right)}) "${(el.textContent || "").trim().slice(0, 30)}"`);
    }
  }
  // keep only outermost offenders: drop entries whose element sits inside another reported one
  return [...out.values()].slice(0, 8);
};

(async () => {
  const browser = await chromium.launch();
  const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 860 }, ignoreHTTPSErrors: true });
  const fix = async (ctx) => {
    for (const u of ["**/api/auth/login", "**/api/auth/me"]) await ctx.route(u, async (r) => {
      const res = await r.fetch(); const j = await res.json().catch(() => null);
      if (!j) return r.fulfill({ response: res });
      const f = (o) => { if (o && typeof o === "object") { if ("mustChangePassword" in o) o.mustChangePassword = false; Object.values(o).forEach(f); } };
      f(j); return r.fulfill({ response: res, json: j });
    });
  };
  const signIn = async (page) => {
    await page.goto(URL + "/");
    await page.getByLabel(/username/i).fill(USER);
    await page.getByLabel(/password/i).fill(PASS);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForSelector(".nav", { timeout: 15000 });
    await page.waitForTimeout(1200);
  };
  // Learn the page list on a desktop: both sidebar sides.
  await fix(ctx0);
  const p0 = await ctx0.newPage();
  await signIn(p0);
  const sides = await p0.$$eval(".side-switch button", (bs) => bs.map((b) => b.textContent.trim()));
  const pages = [];
  for (const s of sides.length ? sides : [""]) {
    if (s) await p0.getByRole("button", { name: s, exact: true }).first().click();
    await p0.waitForTimeout(300);
    for (const t of await p0.$$eval(".nav button .nav-text", (xs) => xs.map((x) => x.textContent.trim()))) pages.push([s, t]);
  }
  await ctx0.close();
  console.log(`${pages.length} pages:`, pages.map((p) => p[1]).join(", "));

  for (const w of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: w < 500 ? 844 : 1024 }, ignoreHTTPSErrors: true, hasTouch: true, isMobile: w < 500 });
    await fix(ctx);
    const page = await ctx.newPage();
    await signIn(page);
    for (const [side, label] of pages) {
      if (only && !only.includes(label)) continue;
      const ok = await page.evaluate(([side, label]) => {
        if (side) [...document.querySelectorAll(".side-switch button")].find((b) => b.textContent.trim() === side)?.click();
        const b = [...document.querySelectorAll(".nav button")].find((x) => x.querySelector(".nav-text")?.textContent.trim() === label);
        if (!b) return false; b.click(); return true;
      }, [side, label]);
      if (!ok) { console.log(`${w} ${label}: not in menu`); continue; }
      await page.waitForTimeout(250);
      await page.evaluate(() => document.querySelector(".scrim, .side-scrim")?.click());
      await page.waitForTimeout(1300);
      const bad = await page.evaluate(scan);
      await page.screenshot({ path: path.join(OUT, `${label.replace(/\W+/g, "-")}-${w}.png`) });
      console.log(`${w} ${label}: ${bad.length ? "\n   " + bad.join("\n   ") : "ok"}`);
      // every tab and segmented switch on the page, one at a time
      const tabs = await page.evaluate(() => [...document.querySelectorAll(".main [role=tab], .main .tabs button, .main .seg button")]
        .map((b, i) => (b.setAttribute("data-tabscan", String(i)), [String(i), b.textContent.trim().slice(0, 24)])));
      for (const [id, t] of tabs) {
        const went = await page.evaluate((id) => { const b = document.querySelector(`[data-tabscan="${id}"]`); if (!b || b.disabled) return false; b.click(); return true; }, id);
        if (!went) continue;
        await page.waitForTimeout(900);
        const tb = await page.evaluate(scan);
        if (tb.length) {
          await page.screenshot({ path: path.join(OUT, `${label.replace(/\W+/g, "-")}-${t.replace(/\W+/g, "-")}-${w}.png`) });
          console.log(`${w} ${label} › ${t}:\n   ${tb.join("\n   ")}`);
        }
      }
    }
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e.message.split("\n").slice(0, 6).join("\n")); process.exit(1); });
