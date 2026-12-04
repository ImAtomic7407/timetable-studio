import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/http/server.js";
import { inlineScriptHashes } from "../src/http/web.js";
import { redirectToHttps, startServer } from "../src/http/listen.js";
import { DRIVE_CSP } from "@core";

const THEME = `\n      (function () { document.documentElement.dataset.theme = "dark"; })();\n    `;
const INDEX = `<!doctype html><html><head><script>${THEME}</script><script type="module" src="/assets/index-abc.js"></script></head><body><div id="root"></div></body></html>`;
const DRIVE = `<!doctype html><html><head><script type="module" src="/assets/drive-abc.js"></script></head><body><main id="drive"></main></body></html>`;
const hashOf = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;

let dir: string;
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctt-web-"));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "index.html"), INDEX);
  fs.writeFileSync(path.join(dir, "assets", "index-abc.js"), "console.log(1)");
  fs.writeFileSync(path.join(dir, "drive.html"), DRIVE);
  fs.writeFileSync(path.join(dir, ".env"), "DATABASE_URL=secret");
  fs.writeFileSync(path.join(os.tmpdir(), "ctt-web-outside.txt"), "outside");
  process.env.APP_DIR = dir;
  app = createApp();
  delete process.env.APP_DIR;
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the live web server", () => {
  it("serves the app with a strict CSP that allows exactly the inline theme script", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.text).toContain('<div id="root">');
    const csp = res.headers["content-security-policy"];
    expect(csp).toContain(`script-src 'self' 'wasm-unsafe-eval' ${hashOf(THEME)}`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(res.headers["cross-origin-embedder-policy"]).toBe("credentialless");
    expect(res.headers["strict-transport-security"]).toContain("max-age=31536000");
    expect(res.headers["cache-control"]).toBe("no-cache");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("answers any page address with the app, and keeps built files for a year", async () => {
    expect((await request(app).get("/students/26BCA235")).text).toContain('<div id="root">');
    const js = await request(app).get("/assets/index-abc.js");
    expect(js.status).toBe(200);
    expect(js.headers["cache-control"]).toContain("immutable");
  });

  it("never answers the API with the page: unknown or unsigned API calls get a JSON refusal", async () => {
    const res = await request(app).get("/api/students");
    expect(res.status).toBe(401);
    expect(res.headers["content-type"]).toContain("json");
    expect((await request(app).get("/api/no-such-thing")).headers["content-type"]).toContain("json");
    expect((await request(app).get("/health")).body.ok).toBe(true);
  });

  it("does not hand out hidden files or anything outside the app folder", async () => {
    const env = await request(app).get("/.env");
    expect(env.text).not.toContain("DATABASE_URL");
    for (const p of ["/../ctt-web-outside.txt", "/assets/../../ctt-web-outside.txt", "/%2e%2e/ctt-web-outside.txt"]) {
      expect((await request(app).get(p)).text).not.toContain("outside");
    }
  });

  it("gives another site's page no access to the API", async () => {
    const res = await request(app).post("/api/auth/login").set("Origin", "https://evil.example").send({ username: "x", password: "y" });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("refuses to start with an APP_DIR that holds no built app", () => {
    process.env.APP_DIR = path.join(dir, "assets");
    try {
      expect(() => createApp()).toThrow(/no index.html/);
    } finally {
      delete process.env.APP_DIR;
    }
  });

  it("without APP_DIR serves no page, only the API (development behind Vite)", async () => {
    const plain = createApp();
    expect((await request(plain).get("/")).text).not.toContain('<div id="root">');
    expect((await request(plain).get("/")).headers["content-security-policy"]).toContain("default-src 'self'");
  });

  it("hashes only inline scripts with content", () => {
    expect(inlineScriptHashes(`<script src="/a.js"></script><script> </script><script>x()</script>`)).toEqual([hashOf("x()")]);
  });
});

describe("the Google Drive page", () => {
  it("is served apart: Google's sign-in and picker may run there, and the app's isolation is off", async () => {
    for (const p of ["/drive.html", "/drive.html?x=1"]) {
      const res = await request(app).get(p);
      expect(res.status).toBe(200);
      expect(res.text).toContain('<main id="drive">');
      expect(res.headers["content-security-policy"]).toBe(DRIVE_CSP);
      // Google's sign-in popup answers its opener; the face reader's isolation would cut that line.
      expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
      expect(res.headers["cross-origin-embedder-policy"]).toBeUndefined();
      // The picker checks the API key against the page's origin; the path and #c= never leave.
      expect(res.headers["referrer-policy"]).toBe("strict-origin");
      expect(res.headers["strict-transport-security"]).toContain("max-age=31536000");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["cache-control"]).toBe("no-cache");
    }
  });

  it("lets Google into no other page: the app, its routes and the API keep their own rules", async () => {
    for (const p of ["/", "/index.html", "/teacher", "/drive", "/assets/index-abc.js", "/api/drive/config", "/drive.html/x", "/assets/drive.html"]) {
      const res = await request(app).get(p);
      expect(res.headers["content-security-policy"], p).not.toMatch(/google\.com|googleapis\.com\/drive|accounts\.google/);
      expect(res.headers["cross-origin-opener-policy"], p).toBe("same-origin");
      expect(res.headers["cross-origin-embedder-policy"], p).toBe("credentialless");
      expect(res.headers["referrer-policy"], p).toBe("no-referrer");
    }
  });

  it("a Drive page with an inline script is refused at start, not quietly broken", () => {
    const bad = fs.mkdtempSync(path.join(os.tmpdir(), "ctt-web-bad-"));
    fs.writeFileSync(path.join(bad, "index.html"), INDEX);
    fs.writeFileSync(path.join(bad, "drive.html"), `<html><script>alert(1)</script></html>`);
    process.env.APP_DIR = bad;
    try {
      expect(() => createApp()).toThrow(/drive.html.*inline script/);
    } finally {
      delete process.env.APP_DIR;
      fs.rmSync(bad, { recursive: true, force: true });
    }
  });
});

describe("plain http to https", () => {
  it("sends visitors to the same path on https", async () => {
    const res = await request(redirectToHttps(443)).get("/students?x=1").set("Host", "timetable.example.edu:80");
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe("https://timetable.example.edu/students?x=1");
    const other = await request(redirectToHttps(8443)).get("/").set("Host", "10.0.0.5");
    expect(other.headers.location).toBe("https://10.0.0.5:8443/");
  });

  it("refuses a made-up Host that would send the visitor elsewhere", async () => {
    for (const host of ["evil.example/@x", "a b", "x\"y"]) {
      expect((await request(redirectToHttps(443)).get("/").set("Host", host)).status).toBe(400);
    }
  });

  it("refuses half a certificate setting instead of quietly serving plain http", () => {
    process.env.TLS_CERT = "/nowhere/cert.pem";
    try {
      expect(() => startServer(createApp(), 0, () => {})).toThrow(/both TLS_CERT and TLS_KEY/);
    } finally {
      delete process.env.TLS_CERT;
    }
  });
});
