/**
 * Reasons the office can send with its answer to a teacher who asked to be let
 * off a cover. One tap sends; "Write my own" is always there too.
 */
export type Answer = "let_off" | "keep";

export const ANSWER_LABEL: Record<Answer, string> = { let_off: "Let them off", keep: "They keep it" };

export const ANSWER_REASONS: Record<Answer, string[]> = {
  let_off: ["Understood, thanks for telling us", "Someone else is free then"],
  keep: ["No one else is free then", "Only you teach this subject", "It’s too late to change it now"],
};
