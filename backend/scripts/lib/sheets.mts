/**
 * Rebuild the printable sheets from the cards already on disk.
 *
 * Every card carries its code in three places: the person's own `.svg`, their
 * one-up `.html`, and the category sheet `<role>/index.html` that the top-level
 * index links to. Issuing a card again rewrites the first two and used to leave
 * the third alone — so the sheet an operator actually prints from went on
 * showing a code the database had just revoked. It scans perfectly and is then
 * refused, which reads as a broken reader.
 *
 * The sheet is therefore never written from memory: it is assembled from the
 * SVG files sitting in the folder, which are the same files `qr:check` verifies
 * against the database. If a card on disk is good, the sheet showing it is good.
 */
import fs from "node:fs";
import path from "node:path";
import { sheetHtml, type CardPerson } from "./qrCard.mjs";
import { type ManifestRow } from "./cardHealth.mjs";

/** Names shown on a sheet, by role key — the manifest records no role name. */
export type RoleNames = Record<string, string>;

/**
 * Write `<role>/index.html` for each role named, from the SVGs on disk.
 * Returns the roles it rebuilt. A role whose cards have all been removed is
 * skipped rather than written empty.
 */
export function rebuildSheets(
  outDir: string,
  manifest: ManifestRow[],
  roleNames: RoleNames,
  onlyRoles?: string[]
): string[] {
  const roles = onlyRoles ?? [...new Set(manifest.map((r) => r.role))];
  const done: string[] = [];

  for (const roleKey of roles) {
    const rows = manifest
      .filter((r) => r.role === roleKey)
      .filter((r) => fs.existsSync(path.join(outDir, r.file)))
      .sort((a, b) => a.username.localeCompare(b.username));
    if (rows.length === 0) continue;

    const roleName = roleNames[roleKey] ?? roleKey;
    const people: CardPerson[] = rows.map((r) => ({
      username: r.username,
      name: r.name,
      roleKey,
      roleName,
      // The sheet renders the SVG it is given; it never re-draws the code, so
      // the secret stays where it already is — inside the file on disk.
      payload: "",
    }));
    const cards = rows.map((r) => fs.readFileSync(path.join(outDir, r.file), "utf8"));

    fs.writeFileSync(path.join(outDir, roleKey, "index.html"), sheetHtml(roleName, people, cards));
    done.push(roleKey);
  }

  return done;
}
