import type { PassCheck } from "../../data/api/students";

/** A code in groups, easier to read out or type: 27 characters as three of nine, an old 18 as three of six. */
export const groupCode = (code: string) => code.match(new RegExp(`.{1,${code.length % 9 === 0 && code.length > 18 ? 9 : 6}}`, "g"))!.join(" ");

/** What the "Read a code" box says about a code the server checked. */
export function checkLine(c: PassCheck): { tone: "ok" | "bad"; text: string } {
  const who = c.student ? `${c.student.name} (${c.student.rollNo})` : "";
  switch (c.result) {
    case "good": return { tone: "ok", text: `${who} · this is their current code` };
    case "old": return { tone: "bad", text: `${who} · replaced by a newer code; this one no longer marks attendance` };
    case "unsigned": return { tone: "bad", text: `${who} · printed before codes were checked; print their new card` };
    case "forged": return { tone: "bad", text: `Roll no. ${c.student?.rollNo ?? ""} · this code was not made by the college` };
    case "unknown": return { tone: "bad", text: "No student with this roll number here" };
    default: return { tone: "bad", text: "This is not a student code. Check every character." };
  }
}
