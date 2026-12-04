/**
 * Dev and preview servers: the Google Drive page (/drive.html) gets the same
 * headers the live server gives it (backend/src/http/web.ts), not the app's
 * cross-origin isolation. Runs before Vite's own middlewares and catches the
 * isolation headers however Vite sets them (setHeader or writeHead).
 *
 * @param {{ page: string, csp: string, coop: string, referrer: string, drops: readonly string[] }} rules
 */
export function drivePage(rules) {
  const isPage = (url) => (url ?? "").split(/[?#]/)[0] === rules.page;
  const drops = new Set(rules.drops.map((h) => h.toLowerCase()));
  const fixed = {
    "content-security-policy": rules.csp,
    "cross-origin-opener-policy": rules.coop,
    "referrer-policy": rules.referrer,
  };

  /** Our value wins for our headers; dropped ones never go out. */
  const pick = (name) => {
    const n = String(name).toLowerCase();
    if (drops.has(n)) return { drop: true };
    if (n in fixed) return { value: fixed[n] };
    return null;
  };

  function middleware(req, res, next) {
    if (!isPage(req.url)) return next();
    const setHeader = res.setHeader.bind(res);
    res.setHeader = (name, value) => {
      const p = pick(name);
      if (p?.drop) return res;
      return setHeader(name, p ? p.value : value);
    };
    const writeHead = res.writeHead.bind(res);
    res.writeHead = (status, ...rest) => {
      const i = rest.findIndex((a) => a && typeof a === "object");
      if (i >= 0) {
        const headers = { ...rest[i] };
        for (const k of Object.keys(headers)) {
          const p = pick(k);
          if (p?.drop) delete headers[k];
          else if (p) headers[k] = p.value;
        }
        rest[i] = headers;
      }
      return writeHead(status, ...rest);
    };
    for (const [k, v] of Object.entries(fixed)) setHeader(k, v);
    next();
  }

  return {
    name: "drive-page",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
