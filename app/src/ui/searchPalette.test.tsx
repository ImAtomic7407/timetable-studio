import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SearchPalette } from "./SearchPalette";

describe("the search box", () => {
  const html = renderToStaticMarkup(<SearchPalette open={false} onClose={() => {}} items={[]} onPick={() => {}} />);

  it("closes on the first Esc: a plain text box, since Chrome's search box only clears on Esc", () => {
    expect(html).toContain('type="text"');
    expect(html).not.toContain('type="search"');
    expect(html).toContain('inputMode="search"');
  });

  it("lives in the office only: the teacher and student apps have no search", () => {
    for (const f of ["../features/teacherApp/TeacherApp.tsx", "../features/studentApp/StudentApp.tsx", "./AppTop.tsx"]) {
      const src = readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
      expect(src, f).not.toMatch(/SearchPalette|useSearchKey|onSearch/);
    }
  });

  it("is a native dialog that closes on a tap outside, named for screen readers", () => {
    expect(html).toMatch(/<dialog[^>]*closedby="any"/);
    expect(html).toMatch(/<dialog[^>]*aria-labelledby=/);
  });
});
