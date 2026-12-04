/**
 * The Google Drive page (`/drive.html`) runs apart from the app: Google's
 * sign-in and file picker need popups and frames that the app's cross-origin
 * isolation (COOP/COEP, for the face reader) and its strict CSP would block.
 * The live server (backend/src/http/web.ts) and the dev server
 * (app/vite.config.ts) both send exactly these headers for that one page, and
 * the app's own pages keep theirs.
 *
 * The Google token lives only in that tab's memory; this server never sees it.
 */

export const DRIVE_PAGE = "/drive.html";

export const DRIVE_CSP = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com https://apis.google.com",
  "frame-src https://accounts.google.com https://docs.google.com https://drive.google.com",
  "connect-src 'self' https://www.googleapis.com https://content.googleapis.com https://accounts.google.com",
  "img-src 'self' data: https://*.googleusercontent.com https://ssl.gstatic.com https://drive-thirdparty.googleusercontent.com",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/**
 * Google's picker checks the API key against the page's address, so this page
 * sends its origin (never the path or the #c= part, which no browser sends).
 */
export const DRIVE_REFERRER = "strict-origin";

/**
 * Google's sign-in popup answers the page that opened it, which the app's
 * "same-origin" would forbid; this still keeps other sites' windows apart.
 */
export const DRIVE_COOP = "same-origin-allow-popups";

/** The app's isolation header this page leaves off (the picker is a Google frame). */
export const DRIVE_DROPS = ["cross-origin-embedder-policy"] as const;

/** Is this request path the Drive page? (query and hash ignored, case as sent) */
export const isDrivePage = (url: string | undefined) => (url ?? "").split(/[?#]/)[0] === DRIVE_PAGE;
