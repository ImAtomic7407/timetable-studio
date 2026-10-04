import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { rebuildSheets } from "../scripts/lib/sheets.mjs";
import type { ManifestRow } from "../scripts/lib/cardHealth.mjs";

/**
 * The bug this guards against: a card re-issued for one person leaves the
 * category sheet — the page the index links to and people actually print —
 * showing the code that was just revoked.
 */
describe("printable sheets", () => {
  let dir = "";

  const row = (username: string): ManifestRow => ({
    username,
    name: username,
    role: "dev",
    file: `dev/${username}.svg`,
  });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "qr-sheets-"));
    fs.mkdirSync(path.join(dir, "dev"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("redraws the sheet from the cards on disk, dropping the old code", () => {
    fs.writeFileSync(path.join(dir, "dev", "dev.svg"), "<svg>NEW-CODE</svg>");
    fs.writeFileSync(path.join(dir, "dev", "index.html"), "<html>OLD-CODE</html>");

    const rebuilt = rebuildSheets(dir, [row("dev")], { dev: "Developer" });

    const sheet = fs.readFileSync(path.join(dir, "dev", "index.html"), "utf8");
    expect(rebuilt).toEqual(["dev"]);
    expect(sheet).toContain("NEW-CODE");
    expect(sheet).not.toContain("OLD-CODE");
    expect(sheet).toContain("Developer");
  });

  it("keeps everyone else's card on the sheet", () => {
    fs.writeFileSync(path.join(dir, "dev", "dev.svg"), "<svg>NEW-CODE</svg>");
    fs.writeFileSync(path.join(dir, "dev", "other.svg"), "<svg>OTHER-CODE</svg>");

    rebuildSheets(dir, [row("dev"), row("other")], { dev: "Developer" });

    const sheet = fs.readFileSync(path.join(dir, "dev", "index.html"), "utf8");
    expect(sheet).toContain("NEW-CODE");
    expect(sheet).toContain("OTHER-CODE");
    expect(sheet).toContain("2 cards");
  });

  it("leaves out a card whose file is gone", () => {
    fs.writeFileSync(path.join(dir, "dev", "dev.svg"), "<svg>NEW-CODE</svg>");

    rebuildSheets(dir, [row("dev"), row("missing")], { dev: "Developer" });

    const sheet = fs.readFileSync(path.join(dir, "dev", "index.html"), "utf8");
    expect(sheet).toContain("1 card.");
  });
});
