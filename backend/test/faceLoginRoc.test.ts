import { describe, expect, it } from "vitest";
import { recommend, rocTable } from "../scripts/face-login-roc.mjs";

describe("face sign-in threshold table", () => {
  const scores = {
    genuine: [0.9, 0.8, 0.7, 0.6, 0.55, 0.45],
    impostor: [0.05, 0.1, 0.12, 0.2, 0.35, 0.52],
  };

  it("counts turned-away and wrongly-let-in tries at each threshold", () => {
    const rows = rocTable(scores, 0.3, 0.6, 0.1);
    const at = (t: number) => rows.find((r) => r.threshold === t)!;
    expect(at(0.3).falseAccept).toBeCloseTo(2 / 6);
    expect(at(0.5).falseAccept).toBeCloseTo(1 / 6);
    expect(at(0.5).falseReject).toBeCloseTo(1 / 6);
    expect(at(0.6).falseAccept).toBe(0);
    expect(at(0.6).falseReject).toBeCloseTo(2 / 6);
  });

  it("recommends the lowest threshold that stays under the target, or none", () => {
    const rows = rocTable(scores, 0.3, 0.7, 0.1);
    expect(recommend(rows, 0)?.threshold).toBe(0.6);
    expect(recommend(rows, 0.2)?.threshold).toBe(0.4);
    expect(recommend(rocTable({ genuine: [0.9], impostor: [0.95] }), 0)).toBeNull();
  });
});
