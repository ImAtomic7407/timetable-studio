// The loading screen and browser colours in index.html are painted before any CSS file arrives,
// so they cannot use var(--…). Instead the build fills them in from src/styles/tokens.css
// (Vite plugin in vite.config.ts): tokens.css stays the one place every colour is set, for the
// web and for the phone app, which loads its pages from the server.

/** Which token each loading-screen colour copies. */
export const BOOT_FROM = {
  "boot-bg": "bg",
  "boot-ink": "ink",
  "boot-mute": "mute",
  "boot-seal": "brand",
  "boot-on": "on-brand",
  "boot-track": "line",
};

const HEX = /^#[0-9a-fA-F]{6}$/;

function block(css, start) {
  const i = css.indexOf(start);
  if (i < 0) throw new Error(`tokens.css has no ${start} block`);
  const open = css.indexOf("{", i);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

function pick(body, name, where) {
  const m = body.match(new RegExp(`--${name}\\s*:\\s*([^;]+);`));
  const value = m?.[1].trim();
  if (!value || !HEX.test(value)) throw new Error(`tokens.css ${where} --${name} must be a #rrggbb colour`);
  return value.toLowerCase();
}

/** The loading-screen colours for light and dark, read from tokens.css. */
export function bootColours(css) {
  const light = block(css, ":root{");
  const dark = block(css, ':root[data-theme="dark"]{');
  const out = { light: {}, dark: {} };
  for (const [boot, token] of Object.entries(BOOT_FROM)) {
    out.light[boot] = pick(light, token, "light");
    out.dark[boot] = pick(dark, token, "dark");
  }
  return out;
}

const vars = (set) => Object.entries(set).map(([k, v]) => `--${k}: ${v};`).join(" ");

/** Fills the %BOOT_…% places in index.html. Refuses a page with a place left over. */
export function fillIndex(html, css) {
  const c = bootColours(css);
  const out = html
    .replaceAll("%BOOT_LIGHT%", vars(c.light))
    .replaceAll("%BOOT_DARK%", vars(c.dark))
    .replaceAll("%BG_LIGHT%", c.light["boot-bg"])
    .replaceAll("%BG_DARK%", c.dark["boot-bg"])
    .replaceAll("%BRAND_URL%", encodeURIComponent(c.light["boot-seal"]))
    .replaceAll("%ON_BRAND_URL%", encodeURIComponent(c.light["boot-on"]));
  const left = out.match(/%(BOOT|BG|BRAND|ON_BRAND)[A-Z_]*%/);
  if (left) throw new Error(`index.html still has ${left[0]}`);
  return out;
}
