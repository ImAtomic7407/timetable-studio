import { adapter } from "../../adapter";
import type { Rule } from "../../../domain/types";
import type { RulePort } from "./rulePort";

/**
 * The rule book as it has always worked: kept in the local snapshot, which is
 * what the app runs on with no backend at all.
 */
export class MockRulePort implements RulePort {
  async list(): Promise<Rule[]> {
    const snap = await adapter.load();
    return snap.rules;
  }

  async update(id: string, patch: Partial<Rule>): Promise<Rule> {
    const snap = await adapter.load();
    const existing = snap.rules.find((r) => r.id === id);
    if (!existing) {
      throw new Error(`Rule with id ${id} not found`);
    }
    const updated: Rule = { ...existing, ...patch, id };
    await adapter.save({ rules: snap.rules.map((r) => (r.id === id ? updated : r)) });
    return updated;
  }
}

export const mockRulePort = new MockRulePort();
