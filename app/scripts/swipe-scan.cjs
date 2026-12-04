// Office pages on a phone: every box that is wider than its frame must move when swiped.
//   TT_URL=https://localhost:5181 TT_USER=dev TT_PASS=... node scripts/swipe-scan.cjs [390] [Page,Page]
// Uses Chrome's touch gesture (CDP Input.synthesizeScrollGesture), so it is a real finger swipe.
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const URL = process.env.TT_URL || "https://localhost:5181";
const USER = process.env.TT_USER, PASS = process.env.TT_PASS;
if (!USER || !PASS) { console.error("Set TT_USER and TT_PASS (a throwaway database's account)."); process.exit(1); }
const widths = (process.argv[2] || "390").split(",").map(Number);
const only = process.argv[3] ? process.argv[3].split(",") : null;

(async () => {
  const browser = await chromium.launch();
  for (const w of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: w < 500 ? 844 : 1024 }, ignoreHTTPSErrors: true, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    for (const u of ["**/api/auth/login", "**/api/auth/me"]) await ctx.route(u, async (r) => {
      const res = await r.fetch(); const j = await res.json().catch(() => null);
      if (!j) return r.fulfill({ response: res });
      const f = (o) => { if (o && typeof o === "object") { if ("mustChangePassword" in o) o.mustChangePassword = false; Object.values(o).forEach(f); } };
      f(j); return r.fulfill({ response: res, json: j });
    });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await page.goto(URL + "/");
    await page.getByLabel(/username/i).fill(USER);
    await page.getByLabel(/password/i).fill(PASS);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForSelector(".nav", { state: "attached", timeout: 15000 });
    await page.waitForTimeout(1200);
    const pages = await page.evaluate(async () => {
      const out = [];
      const sides = [...document.querySelectorAll(".side-switch button")];
      for (const s of sides.length ? sides : [null]) {
        s?.click(); await new Promise((r) => setTimeout(r, 200));
        for (const t of document.querySelectorAll(".nav button .nav-text")) out.push([s ? s.textContent.trim() : "", t.textContent.trim()]);
      }
      return out;
    });
    for (const [side, label] of pages) {
      if (only && !only.includes(label)) continue;
      await page.evaluate(([side, label]) => {
        if (side) [...document.querySelectorAll(".side-switch button")].find((b) => b.textContent.trim() === side)?.click();
        [...document.querySelectorAll(".nav button")].find((x) => x.querySelector(".nav-text")?.textContent.trim() === label)?.click();
      }, [side, label]);
      await page.waitForTimeout(1300);
      // wide boxes: anything whose content is wider than itself and not hidden
      const boxes = await page.evaluate(() => {
        const name = (el) => el.tagName.toLowerCase() + (el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "");
        const res = [];
        document.querySelectorAll(".main *, .main").forEach((el, i) => {
          const c = getComputedStyle(el);
          if (el.scrollWidth <= el.clientWidth + 8 || c.overflowX === "visible") return;
          const r = el.getBoundingClientRect();
          if (r.width < 40 || r.height < 30) return;
          el.setAttribute("data-swipe", String(i));
          res.push({ id: String(i), name: name(el), ox: c.overflowX, sw: el.scrollWidth, cw: el.clientWidth, ta: c.touchAction });
        });
        return res;
      });
      const lines = [];
      for (const b of boxes) {
        const box = await page.evaluate((id) => {
          const el = document.querySelector(`[data-swipe="${id}"]`);
          el.scrollIntoView({ block: "center" });
          const r = el.getBoundingClientRect();
          const top = Math.max(r.top, 0), bot = Math.min(r.bottom, innerHeight);
          return { x: r.left + r.width * 0.75, y: (top + bot) / 2, before: el.scrollLeft };
        }, b.id);
        await page.waitForTimeout(150);
        await cdp.send("Input.synthesizeScrollGesture", { x: Math.round(box.x), y: Math.round(box.y), xDistance: -160, yDistance: 0, gestureSourceType: "touch", speed: 800 });
        await page.waitForTimeout(250);
        const after = await page.evaluate((id) => document.querySelector(`[data-swipe="${id}"]`).scrollLeft, b.id);
        const hit = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName.toLowerCase() + "." + [...e.classList].slice(0, 2).join(".") : "-"; }, [Math.round(box.x), Math.round(box.y)]);
        lines.push(`${after > box.before ? "moves" : "STUCK"} ${b.name} (${b.ox}, ${b.sw}>${b.cw}, touch-action ${b.ta}, finger on ${hit})`);
      }
      console.log(`${w} ${label}: ${lines.length ? "\n   " + lines.join("\n   ") : "nothing wide"}`);
    }
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e.message.split("\n").slice(0, 6).join("\n")); process.exit(1); });
