import type { Rule } from "../../../domain/types";

/**
 * The rule book, as the app reads and writes it.
 *
 * Deliberately NOT the create/update/remove shape the other domains use. The
 * sixteen rules are fixed — a registrar re-weights one, annotates it or turns it
 * off with a zero, but never adds or deletes one — so a port that offered
 * `create` and `remove` would be advertising doors that do not exist.
 */
export interface RulePort {
  /** The whole book, in the app's own order and wording. */
  list(): Promise<Rule[]>;
  /** Save one rule's weight, note and params. Returns the rule as stored. */
  update(id: string, patch: Partial<Rule>): Promise<Rule>;
}
