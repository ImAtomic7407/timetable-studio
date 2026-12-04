import { describe, expect, it } from "vitest";
import { DRIVE_CSP, isDrivePage } from "../src/drivePage";

const directive = (name: string) => DRIVE_CSP.split("; ").find((d) => d.startsWith(name + " "));

describe("the Drive page's own rules", () => {
  it("lets in Google's sign-in and picker and nothing else", () => {
    expect(directive("script-src")).toBe("script-src 'self' https://accounts.google.com https://apis.google.com");
    expect(directive("frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive("object-src")).toBe("object-src 'none'");
    expect(DRIVE_CSP).not.toContain("'unsafe-eval'");
    expect(directive("script-src")).not.toContain("'unsafe-inline'");
    // Downloads go only to Google's file address; nothing posts anywhere but here.
    expect(directive("connect-src")).toBe("connect-src 'self' https://www.googleapis.com https://content.googleapis.com https://accounts.google.com");
  });

  it("names exactly one page", () => {
    expect(isDrivePage("/drive.html")).toBe(true);
    expect(isDrivePage("/drive.html?x=1")).toBe(true);
    expect(isDrivePage("/drive.html#c=abc")).toBe(true);
    for (const p of ["/", "/index.html", "/drive", "/drive.html/x", "/assets/drive.html", "/DRIVE.HTML", undefined]) expect(isDrivePage(p)).toBe(false);
  });
});
