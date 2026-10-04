// The API is reached on the page's own address ("/api/..."), so moving to a new
// IP or domain needs no change here. In development the dev server forwards it
// (API_PROXY_TARGET in vite.config.ts); a deployed app puts the API behind the
// same domain. VITE_API_URL is only for a built app whose API lives elsewhere.
export const API_URL = import.meta.env.DEV ? "" : (import.meta.env.VITE_API_URL ?? "");

const domains = (import.meta.env.VITE_BACKEND_DOMAINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
export const BACKEND_DOMAINS = new Set(domains);

// (The interim dev-login constants are gone: a session now belongs to whoever
// signed in, and nothing signs in on their behalf.)
