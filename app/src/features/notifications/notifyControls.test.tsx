import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { forText, switchable, type CategoryLine } from "./notifyControls";
import { SwitchTable } from "./NotificationsPage";
import { CategorySwitches } from "./NotifySwitches";

const CATS: CategoryLine[] = [
  { key: "homework", label: "Homework", mutable: true, kinds: [{ kind: "homework.posted", label: "Homework set for a class", for: ["student"], on: true }] },
  { key: "notices", label: "Notices", mutable: true, kinds: [{ kind: "notice.posted", label: "A notice is posted", for: ["student", "teacher", "office"], on: false }] },
  { key: "security", label: "Sign-in and security", mutable: false, kinds: [{ kind: "faceLogin.clash", label: "A face matches another person's", for: ["office"], on: true }] },
];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("who a kind reaches, in words", () => {
  it("names students, teachers and the office", () => {
    expect(forText(["student"])).toBe("Students");
    expect(forText(["student", "teacher", "office"])).toBe("Students, teachers and the office");
    expect(forText(["teacher", "office"])).toBe("Teachers and the office");
  });
  it("only sign-in and security can never be switched off", () => {
    expect(switchable(CATS[0])).toBe(true);
    expect(switchable(CATS[2])).toBe(false);
  });
});

describe("Management › Notifications", () => {
  it("lists every kind under its category, with its switch and who it reaches", () => {
    const html = renderToStaticMarkup(<SwitchTable categories={CATS} busy={null} onSwitch={() => {}} />);
    const t = text(html);
    expect(t).toContain("Homework set for a class");
    expect(t).toContain("Students, teachers and the office");
    expect(html.match(/role="switch"/g)?.length).toBe(3);
    // The notice switch is off; the security one is on and cannot be changed.
    expect(html).toMatch(/aria-label="A notice is posted"(?![^>]*checked)/);
    expect(html).toMatch(/<input[^>]*disabled[^>]*aria-label="A face matches another person&#x27;s"|aria-label="A face matches another person&#x27;s"[^>]*disabled/);
    expect(t).toContain("Always sent");
  });
});

describe("Settings: a person's own switches", () => {
  const MIXED: CategoryLine = {
    key: "leave", label: "Leave and cover", mutable: true, kinds: [
      { kind: "cover.assigned", label: "A cover is given", for: ["teacher"], on: false },
      { kind: "leave.approved", label: "Leave approved", for: ["teacher"], on: true },
    ],
  };

  it("one switch per category a person can stop; a muted one is off; security has no switch", () => {
    const html = renderToStaticMarkup(<CategorySwitches categories={[CATS[0], MIXED, CATS[2]]} muted={["homework"]} busy={null} locked={false} onMute={() => {}} />);
    expect(html.match(/role="switch"/g)?.length).toBe(2);
    expect(html).toMatch(/aria-label="Homework"(?![^>]*checked)/);
    expect(html).toMatch(/aria-label="Leave and cover"[^>]*checked|checked[^>]*aria-label="Leave and cover"/);
    expect(html).not.toMatch(/aria-label="Sign-in and security"/);
    expect(text(html)).toContain("Always sent");
  });
  it("a category the college switched off completely is locked, with no switch", () => {
    const html = renderToStaticMarkup(<CategorySwitches categories={CATS} muted={[]} busy={null} locked={false} onMute={() => {}} />);
    expect(html).not.toMatch(/aria-label="Notices"/);
    expect(text(html)).toContain("Switched off by the college");
  });
  it("a kind the college switched off says so under its category", () => {
    const html = renderToStaticMarkup(<CategorySwitches categories={[MIXED]} muted={[]} busy={null} locked={false} onMute={() => {}} />);
    expect(text(html)).toMatch(/college has switched off: A cover is given/i);
  });
  it("viewing as someone shows their switches but none can be changed", () => {
    const html = renderToStaticMarkup(<CategorySwitches categories={[CATS[0], MIXED]} muted={[]} busy={null} locked onMute={() => {}} />);
    expect(html.match(/disabled/g)?.length).toBe(2);
  });
});
