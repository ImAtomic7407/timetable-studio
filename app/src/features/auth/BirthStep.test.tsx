import { describe, expect, it } from "vitest";
import { firstName } from "./BirthStep";

describe("the greeting's name", () => {
  it("is the first name, past a title", () => {
    expect(firstName("Ms. Sara")).toBe("Sara");
    expect(firstName("Dr Anil Kumar")).toBe("Anil");
    expect(firstName("prof. R. K. Sinha")).toBe("R.");
    expect(firstName("Ana Rao")).toBe("Ana");
  });
  it("keeps a name that is only a title, without a second full stop", () => {
    expect(firstName("Ms.")).toBe("Ms");
    expect(firstName("  ")).toBe("");
  });
});
