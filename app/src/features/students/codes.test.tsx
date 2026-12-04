import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { checkLine, groupCode } from "./codes";
import { CodeCard } from "./StudentCodesPage";
import type { Student } from "../../data/api/students";

const asha = { studentId: "s1", rollNo: "26BCA235", name: "Asha Devi" };

describe("student codes page", () => {
  it("writes a signed code as three groups of nine, an old card's as three of six", () => {
    expect(groupCode("ABCDEFGHIJKLMNOPQRSTUVWXYZ1")).toBe("ABCDEFGHI JKLMNOPQR STUVWXYZ1");
    expect(groupCode("ABCDEFGHIJKLMNOPQR")).toBe("ABCDEF GHIJKL MNOPQR");
  });

  it("says plainly whether a code still counts", () => {
    expect(checkLine({ result: "good", student: asha })).toEqual({ tone: "ok", text: "Asha Devi (26BCA235) · this is their current code" });
    expect(checkLine({ result: "old", student: asha }).text).toMatch(/replaced by a newer code/);
    expect(checkLine({ result: "unsigned", student: asha }).text).toMatch(/print their new card/);
    // A forged code never names the student, only the roll number it claims.
    expect(checkLine({ result: "forged", student: asha }).text).toBe("Roll no. 26BCA235 · this code was not made by the college");
    expect(checkLine({ result: "unknown", student: null }).tone).toBe("bad");
    expect(checkLine({ result: "not_a_code", student: null }).text).toMatch(/not a student code/);
  });

  it("shows the server's code on the card, and a quiet square while it loads", () => {
    const s = { id: "s1", name: "Asha Devi", rollNo: "26BCA235", streamCode: "BCA", year: 1, section: "A" } as Student;
    const shown = renderToStaticMarkup(<CodeCard student={s} code="ABCDEFGHIJKLMNOPQRSTUVWXYZ1" onRenew={() => {}} />);
    expect(shown).toContain("ABCDEFGHI JKLMNOPQR STUVWXYZ1");
    expect(shown).toContain("New code");
    const waiting = renderToStaticMarkup(<CodeCard student={s} code={null} onRenew={() => {}} />);
    expect(waiting).toContain("sqr-wait");
    expect(waiting).not.toContain("sqr-code");
  });
});
