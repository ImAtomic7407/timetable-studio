import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DRIVE_COOP, DRIVE_CSP, DRIVE_DROPS, DRIVE_PAGE, DRIVE_REFERRER } from "@core";
import { drivePage } from "../../scripts/drive-page.mjs";

type Mw = (req: { url?: string }, res: FakeRes, next: () => void) => void;
type FakeRes = {
  headers: Record<string, string>;
  head: Record<string, string> | null;
  setHeader(n: string, v: string): FakeRes;
  writeHead(s: number, h?: Record<string, string>): FakeRes;
};

const fakeRes = (): FakeRes => {
  const r: FakeRes = {
    headers: {},
    head: null,
    setHeader(n, v) { r.headers[n.toLowerCase()] = v; return r; },
    writeHead(_s, h) { r.head = h ?? null; return r; },
  };
  return r;
};

function middlewareOf(hook: "configureServer" | "configurePreviewServer"): Mw {
  let mw: Mw | null = null;
  const plugin = drivePage({ page: DRIVE_PAGE, csp: DRIVE_CSP, coop: DRIVE_COOP, referrer: DRIVE_REFERRER, drops: DRIVE_DROPS });
  (plugin[hook] as (s: unknown) => void)({ middlewares: { use: (f: Mw) => { mw = f; } } });
  if (!mw) throw new Error("no middleware");
  return mw;
}

// What Vite does after our middleware: the app's isolation headers on every answer.
const viteSends = (res: FakeRes) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
  res.writeHead(200, { "Cross-Origin-Embedder-Policy": "credentialless", "Content-Security-Policy": "default-src *", "X-Other": "kept" });
};

describe("dev and preview servers give the Drive page its own headers", () => {
  for (const hook of ["configureServer", "configurePreviewServer"] as const) {
    it(`${hook}: the Drive page loses the isolation, whatever Vite sets after`, () => {
      const res = fakeRes();
      let went = false;
      middlewareOf(hook)({ url: "/drive.html#c=abc" }, res, () => { went = true; });
      viteSends(res);
      expect(went).toBe(true);
      expect(res.headers["content-security-policy"]).toBe(DRIVE_CSP);
      expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
      expect(res.headers["cross-origin-embedder-policy"]).toBeUndefined();
      expect(res.headers["referrer-policy"]).toBe("strict-origin");
      expect(res.head).toEqual({ "Content-Security-Policy": DRIVE_CSP, "X-Other": "kept" });
    });

    it(`${hook}: every other page keeps the app's isolation and gets no Google rules`, () => {
      for (const url of ["/", "/index.html", "/drive", "/drive.html/x", "/src/drive/main.ts"]) {
        const res = fakeRes();
        middlewareOf(hook)({ url }, res, () => {});
        viteSends(res);
        expect(res.headers["cross-origin-embedder-policy"], url).toBe("credentialless");
        expect(res.headers["cross-origin-opener-policy"], url).toBe("same-origin");
        expect(res.headers["content-security-policy"], url).toBeUndefined();
      }
    });
  }

  it("vite.config.ts uses it with the shared rules, and builds the Drive page too", () => {
    const config = fs.readFileSync(path.resolve(__dirname, "../../vite.config.ts"), "utf8");
    expect(config).toMatch(/drivePage\(\{\s*page: DRIVE_PAGE, csp: DRIVE_CSP, coop: DRIVE_COOP, referrer: DRIVE_REFERRER, drops: DRIVE_DROPS\s*\}\)/);
    expect(config).toMatch(/drive: path\.resolve\(__dirname, "drive\.html"\)/);
  });

  it("drive.html has no inline script (its CSP would block it; the server refuses to start)", () => {
    const html = fs.readFileSync(path.resolve(__dirname, "../../drive.html"), "utf8");
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      expect(m[1]).toMatch(/\bsrc=/);
      expect(m[2].trim()).toBe("");
    }
    expect(html).toContain('src="/src/drive/main.ts"');
  });
});
