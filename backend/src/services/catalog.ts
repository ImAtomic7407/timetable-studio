import { prisma } from "../db/client.js";

/**
 * Read-only views of the two tables the codebase owns and the seed populates:
 * the constraint-rule catalog (the constraint TYPES the future solver knows how
 * to apply) and the period grid (day/period/wall-clock). Editing these belongs
 * with the solver work, not here — so this service only reads.
 */

export function listConstraintRules() {
  return prisma.constraintRule.findMany({ orderBy: { key: "asc" } });
}

export function listPeriodSlots() {
  return prisma.periodSlot.findMany({
    orderBy: [{ dayOfWeek: "asc" }, { periodNumber: "asc" }],
  });
}
