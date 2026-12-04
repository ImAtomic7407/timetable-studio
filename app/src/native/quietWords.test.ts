import { describe, expect, it } from "vitest";

/**
 * Students and teachers are never told about a "connection", "offline" or "sync".
 * What the phone kept simply shows. This reads the words a person can see (quoted
 * text and text between tags) in both apps' screens, the sign-in screens and the phone shell.
 */
const FORBIDDEN = [/offline/i, /\bsync/i, /connection/i, /no internet/i, /not synced/i, /server is/i, /\bout of date\b/i];

const files = import.meta.glob(
  [
    "../features/studentApp/**/*.{ts,tsx}",
    "../features/teacherApp/**/*.{ts,tsx}",
    "../features/auth/**/*.{ts,tsx}",
    "./**/*.{ts,tsx}",
    "!./**/*.test.{ts,tsx}",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

/** The words a screen can show: string literals and text between tags, comments removed. */
function visibleWords(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const found: string[] = [];
  for (const m of code.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) found.push(m[1] ?? m[2] ?? m[3]);
  for (const m of code.matchAll(/>([^<>{}=\n][^<>{}\n]*)</g)) found.push(m[1]);
  return found;
}

describe("the words people see", () => {
  it("reads the screens it is meant to check", () => {
    const names = Object.keys(files);
    expect(names.some((n) => n.includes("studentApp/StudentApp"))).toBe(true);
    expect(names.some((n) => n.includes("teacherApp/TeacherApp"))).toBe(true);
    expect(names.some((n) => n.includes("auth/SignIn"))).toBe(true);
    expect(names.some((n) => n.endsWith("native/pack.ts") || n.endsWith("/pack.ts"))).toBe(true);
  });

  it("never name a connection, offline, sync or a server that is down", () => {
    const hits: string[] = [];
    for (const [file, source] of Object.entries(files)) {
      for (const w of visibleWords(source)) {
        if (FORBIDDEN.some((re) => re.test(w))) hits.push(`${file}: ${w.slice(0, 80)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("the check itself catches such words", () => {
    expect(visibleWords('const a = "You are offline";').some((w) => FORBIDDEN.some((re) => re.test(w)))).toBe(true);
    expect(visibleWords("<p>Not synced yet</p>").some((w) => FORBIDDEN.some((re) => re.test(w)))).toBe(true);
    expect(visibleWords("// offline here\nconst a = 1;").length).toBe(0);
  });
});
