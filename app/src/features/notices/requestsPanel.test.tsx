import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AskKind, MustPill } from "./RequestsPanel";

describe("Ask or Must answer", () => {
  it("offers both ways, with the chosen one checked", () => {
    const html = renderToStaticMarkup(<AskKind mandatory={false} onChange={() => undefined} />);
    expect(html).toContain("Must answer");
    expect(html).toContain("Ask");
    expect(html).toMatch(/checked=""[^>]*value="ask"|value="ask"[^>]*checked=""/);
    expect(renderToStaticMarkup(<AskKind mandatory onChange={() => undefined} />)).toMatch(/checked=""[^>]*value="must"|value="must"[^>]*checked=""/);
  });
  it("marks a must-answer request in the list, and only that one", () => {
    expect(renderToStaticMarkup(<MustPill mandatory />)).toContain("Must answer");
    expect(renderToStaticMarkup(<MustPill mandatory={false} />)).toBe("");
  });
});
