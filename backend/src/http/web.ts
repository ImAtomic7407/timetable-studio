import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { DRIVE_COOP, DRIVE_CSP, DRIVE_REFERRER, isDrivePage } from "@core";

/**
 * The live web server's safety headers and, when APP_DIR points at the built
 * app (`cd app && npm run build` → app/dist), the app itself on the same
 * address as /api: one origin, so no CORS, no mixed content, and the sign-in
 * token is only ever sent to the place that issued it.
 *
 * Content-Security-Policy: only this server's own scripts run. The one inline
 * script in index.html (it paints the last light/dark look before anything
 * loads) is allowed by its hash, worked out from the real file when the
 * server starts, so a rebuilt page can never leave a stale hash behind.
 * 'wasm-unsafe-eval' is for the face reader (WebAssembly), nothing else.
 * Styles allow inline because React sets style attributes; fonts come from
 * Google Fonts. Images may be blob: (student photos are shown from memory)
 * or data: (the tab icon).
 *
 * COOP/COEP make the page cross-origin isolated so the face reader can use
 * every processor thread (docs/design-face-login.md §10); "credentialless"
 * keeps Google Fonts loading. HSTS tells browsers to use https only.
 */
export function appDir(): string | null {
  const dir = process.env.APP_DIR?.trim();
  if (!dir) return null;
  const abs = path.resolve(dir);
  if (!fs.existsSync(path.join(abs, "index.html"))) {
    throw new Error(`APP_DIR is set to ${abs}, but there is no index.html there. Build the app first (cd app && npm run build).`);
  }
  return abs;
}

/** sha256 hashes of the inline <script> blocks in a page, in CSP form. */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1]) || !m[2].trim()) continue;
    out.push(`'sha256-${createHash("sha256").update(m[2], "utf8").digest("base64")}'`);
  }
  return out;
}

/**
 * Every page gets the app's headers except the Google Drive page
 * (`/drive.html`, @core drivePage.ts), which gets its own: Google's sign-in
 * and picker scripts and frames, no COEP, and its origin as referrer so the
 * API key's address check passes. The Google token stays in that tab; nothing
 * of it reaches this server.
 */
export function securityHeaders(indexHtml: string | null, driveHtml: string | null = null) {
  if (driveHtml && inlineScriptHashes(driveHtml).length) {
    throw new Error("drive.html has an inline script, which its CSP blocks. Move it into src/drive/main.ts.");
  }
  const appHeaders = appSecurityHeaders(indexHtml);
  const driveHelmet = helmet({
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: { policy: DRIVE_COOP },
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: { maxAge: 365 * 24 * 60 * 60, includeSubDomains: true },
    referrerPolicy: { policy: DRIVE_REFERRER },
  });
  return (req: Request, res: Response, next: NextFunction) => {
    if (!isDrivePage(req.path)) return appHeaders(req, res, next);
    res.setHeader("Content-Security-Policy", DRIVE_CSP);
    driveHelmet(req, res, next);
  };
}

function appSecurityHeaders(indexHtml: string | null) {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'wasm-unsafe-eval'", ...(indexHtml ? inlineScriptHashes(indexHtml) : [])],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:"],
        mediaSrc: ["'self'", "blob:"],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", "blob:"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
    crossOriginOpenerPolicy: { policy: "same-origin" },
    crossOriginEmbedderPolicy: { policy: "credentialless" },
    strictTransportSecurity: { maxAge: 365 * 24 * 60 * 60, includeSubDomains: true },
    referrerPolicy: { policy: "no-referrer" },
  });
}

/**
 * The built app's files, then index.html for any other page address (the app
 * picks the page itself). /api and /health are never answered with the page,
 * so a mistyped API call still gets a JSON refusal, not HTML.
 */
export function serveApp(app: Express, dir: string, indexHtml: string) {
  app.use(
    express.static(dir, {
      index: false,
      dotfiles: "ignore",
      fallthrough: true,
      setHeaders(res, file) {
        // Built files carry their content hash in the name, so they can be kept a year.
        const immutable = file.startsWith(path.join(dir, "assets") + path.sep);
        res.setHeader("Cache-Control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
      },
    }),
  );
  app.use((req, res, next) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || req.path.startsWith("/api/") || req.path === "/api" || req.path === "/health") return next();
    res.setHeader("Cache-Control", "no-cache");
    res.type("html").send(indexHtml);
  });
}
