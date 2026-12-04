import { describe, expect, it } from "vitest";
import { afterSave, closeForm, formFrom } from "./dialogs";
import type { Student } from "../../data/api/students";

const s = { id: "st1", name: "Arjun Roy" } as Student;

describe("where a student form leads when it closes", () => {
  it("goes back to the student's page when the form was opened from it", () => {
    expect(closeForm(formFrom("edit", s, "st1"))).toEqual({ kind: "profile", id: "st1" });
    expect(closeForm(formFrom("status", s, "st1"))).toEqual({ kind: "profile", id: "st1" });
  });
  it("goes back to the list when the form was opened from a row", () => {
    expect(closeForm(formFrom("edit", s))).toBeNull();
    expect(closeForm(formFrom("status", s))).toBeNull();
  });
  it("leaves anything that is not a form as it is, so a second close keeps the page open", () => {
    const page = closeForm(formFrom("edit", s, "st1"));
    expect(closeForm(page)).toEqual({ kind: "profile", id: "st1" });
    expect(closeForm({ kind: "add" })).toEqual({ kind: "add" });
    expect(closeForm(null)).toBeNull();
  });
  it("after a save goes back to the page the form came from, and closes a new student's form", () => {
    expect(afterSave(formFrom("edit", s, "st1"))).toEqual({ kind: "profile", id: "st1" });
    expect(afterSave(formFrom("status", s))).toBeNull();
    expect(afterSave({ kind: "add" })).toBeNull();
  });
});
