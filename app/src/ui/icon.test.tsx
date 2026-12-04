import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ICON_NAMES, Icon } from "./Icon";
import { NAV } from "../shell/nav";

describe("icons", () => {
  it("every icon is a 24×24 line drawing in the text colour, so it follows the theme", () => {
    for (const name of ICON_NAMES) {
      const html = renderToStaticMarkup(<Icon name={name} />);
      expect(html, name).toContain('viewBox="0 0 24 24"');
      expect(html, name).toContain('fill="none"');
      expect(html, name).toContain('stroke="currentColor"');
      expect(html, name).toContain('aria-hidden="true"');
      expect(html, name).not.toMatch(/#[0-9a-f]{3,8}|rgb|hsl/i);
      const d = html.match(/ d="([^"]*)"/)?.[1] ?? "";
      expect(d, name).toMatch(/^M[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/);
    }
  });

  it("has the Tabler icons the library, profile and notices need", () => {
    for (const name of ["library", "clock", "hourglass", "id-badge", "phone", "map-pin", "users-group", "school", "calendar-stats", "message", "speakerphone", "clipboard-check", "typography"]) {
      expect(ICON_NAMES, name).toContain(name);
    }
  });

  it("uses the books for the library desk, not the plain book of study material", () => {
    const all = NAV.flatMap((g) => g.items);
    expect(all.find((i) => i.route === "library")?.icon).toBe("library");
    expect(all.find((i) => i.route === "material")?.icon).toBe("book");
    expect(all.find((i) => i.route === "messages")?.icon).toBe("message");
    expect(all.find((i) => i.route === "notices")?.icon).toBe("speakerphone");
  });

  it("keeps Tabler's MIT licence beside the icons", () => {
    const text = readFileSync(new URL("./TABLER-LICENSE.txt", import.meta.url), "utf8");
    expect(text).toMatch(/MIT License/);
    expect(text).toMatch(/Paweł Kuna/);
  });
});
