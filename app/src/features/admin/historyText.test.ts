import { describe, expect, it } from "vitest";
import { undoPromise, undoState, type ChangeRow } from "./historyText";

const row = (over: Partial<ChangeRow> = {}): ChangeRow => ({
  id: "c1", at: "2026-10-14T10:00:00.000Z", actorName: "Rekha", area: "students", action: "student.import",
  summary: "Added 30 students to BCA 1 A", count: 30, undoOfId: null, undoneAt: null, undoneByName: null, canUndo: true, ...over,
});

describe("the undo column of a change", () => {
  it("offers Undo while the server says it can be undone", () => {
    expect(undoState(row())).toEqual({ kind: "undo" });
  });
  it("names who undid it, and never offers it twice", () => {
    const s = undoState(row({ undoneAt: "2026-10-14T11:00:00.000Z", undoneByName: "Dev", canUndo: false }));
    expect(s).toMatchObject({ kind: "note", text: "Undone by Dev" });
    expect(undoState(row({ undoneAt: "2026-10-14T11:00:00.000Z", undoneByName: null, canUndo: true }))).toMatchObject({ kind: "note", text: "Undone by a removed account" });
  });
  it("says when it is too old", () => {
    expect(undoState(row({ canUndo: false }))).toEqual({ kind: "note", text: "Older than 30 days" });
  });
});

describe("what the undo window promises", () => {
  it("says the change goes back, only if nothing changed since", () => {
    expect(undoPromise(row())).toContain("Everything this change did goes back as it was.");
    expect(undoPromise(row())).toContain("nothing it touched has been changed since");
  });
  it("reads as a redo for an undo", () => {
    expect(undoPromise(row({ undoOfId: "c0" }))).toContain("puts back what the earlier undo took away");
  });
});
