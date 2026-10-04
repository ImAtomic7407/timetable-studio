import { describe, expect, it } from "vitest";
import * as catalog from "../src/services/catalog.js";

/** The seed owns these two tables; resetDomain never touches them. */
describe("seeded catalog", () => {
  it("has the full constraint-rule catalog", async () => {
    const rules = await catalog.listConstraintRules();
    expect(rules.length).toBe(35);
    expect(rules.some((r) => r.key === "teacher_clash")).toBe(true);
    // The six added for the app's rule book, which the solver list never had.
    expect(rules.some((r) => r.key === "teacher_assigned")).toBe(true);
    expect(rules.some((r) => r.key === "free_period_fairness")).toBe(true);
  });

  it("has the period grid (Mon-Fri x5 + Sat x4 = 29)", async () => {
    const slots = await catalog.listPeriodSlots();
    expect(slots.length).toBe(29);
  });
});
