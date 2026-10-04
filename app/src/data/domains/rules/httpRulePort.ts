import { apiRequest } from "../../api/apiClient";
import { DEFAULT_RULES } from "../../../domain/rules";
import type { Rule } from "../../../domain/types";
import type { RulePort } from "./rulePort";
import {
  keyForRuleId,
  toAppRule,
  toAppRules,
  toWriteBody,
  type BackendRuleDTO,
} from "./ruleMap";

/**
 * The GLOBAL rule book, in Postgres.
 *
 * `update` takes a patch the way the other ports do, but the API's PUT carries
 * a whole setting — so a weight-only patch is laid over what is already stored,
 * read back first, rather than over the built-in default. Without that read, a
 * registrar nudging a weight would silently erase their own note.
 */
export class HttpRulePort implements RulePort {
  async list(): Promise<Rule[]> {
    const dtos = await apiRequest<BackendRuleDTO[]>("/api/rules");
    return toAppRules(dtos);
  }

  async update(id: string, patch: Partial<Rule>): Promise<Rule> {
    const key = keyForRuleId(id);
    if (!key) throw new Error(`No backend rule matches “${id}”`);

    const base = DEFAULT_RULES.find((r) => r.id === id);
    if (!base) throw new Error(`Unknown rule “${id}”`);

    const stored = toAppRule(await apiRequest<BackendRuleDTO>(`/api/rules/${key}`)) ?? base;
    const merged: Rule = { ...stored, ...patch, id };

    const dto = await apiRequest<BackendRuleDTO>(`/api/rules/${key}`, {
      method: "PUT",
      body: JSON.stringify(toWriteBody(merged)),
    });
    return toAppRule(dto) ?? merged;
  }
}

export const httpRulePort = new HttpRulePort();
