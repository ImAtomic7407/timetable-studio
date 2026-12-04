import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bootColours, fillIndex } from "../../scripts/boot-colours.mjs";

// tokens.css is the one place a colour is set; the loading screen in index.html copies it at build.
const tokens = readFileSync(resolve(__dirname, "tokens.css"), "utf8");
const index = readFileSync(resolve(__dirname, "../../index.html"), "utf8");

describe("loading screen colours", () => {
  it("index.html sets no colour of its own", () => {
    expect(index.match(/#[0-9a-fA-F]{6}\b|%23[0-9a-fA-F]{6}/g) ?? []).toEqual([]);
  });

  it("copies the page, text and brand tokens for light and dark", () => {
    const c = bootColours(tokens);
    const tok = (block: string, name: string) => block.match(new RegExp(`--${name}:([^;]+);`))![1].trim().toLowerCase();
    const light = tokens.slice(tokens.indexOf(":root{"), tokens.indexOf(':root[data-theme="dark"]{'));
    const dark = tokens.slice(tokens.indexOf(':root[data-theme="dark"]{'));
    expect(c.light["boot-bg"]).toBe(tok(light, "bg"));
    expect(c.light["boot-seal"]).toBe(tok(light, "brand"));
    expect(c.dark["boot-bg"]).toBe(tok(dark, "bg"));
    expect(c.dark["boot-ink"]).toBe(tok(dark, "ink"));
  });

  it("fills every place in the built page", () => {
    const html = fillIndex(index, tokens);
    const c = bootColours(tokens);
    expect(html).not.toMatch(/%(BOOT|BG|BRAND|ON_BRAND)[A-Z_]*%/);
    expect(html).toContain(`content="${c.light["boot-bg"]}" media="(prefers-color-scheme: light)"`);
    expect(html).toContain(`content="${c.dark["boot-bg"]}" media="(prefers-color-scheme: dark)"`);
    expect(html).toContain(`--boot-seal: ${c.dark["boot-seal"]};`);
    expect(html).toContain(`fill='%23${c.light["boot-seal"].slice(1)}'`);
  });

  it("refuses a token that is not a plain colour, or a place left unfilled", () => {
    expect(() => fillIndex(index, tokens.replace(/--bg:#[0-9a-f]{6};/, "--bg:red;"))).toThrow(/--bg/);
    expect(() => fillIndex(index + "%BOOT_OTHER%", tokens)).toThrow(/BOOT_OTHER/);
  });
});
