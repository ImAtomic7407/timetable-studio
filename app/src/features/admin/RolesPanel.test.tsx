import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RoleGrid } from "./RolesPanel";

// The registrar's permissions as the server seeds them.
const REGISTRAR = ["setup.read", "timetable.read", "attendance.mark", "leave.approve", "face.enrol", "signin.face", "material.view",
  "students.read", "students.contacts", "students.accounts", "students.memberships"];

const pressed = (html: string) => [...html.matchAll(/aria-label="([^"]+): access"[^>]*>(.*?)<\/div>/g)]
  .map(([, tab, buttons]) => `${tab} = ${/aria-pressed="true"[^>]*>([^<]+)/.exec(buttons)?.[1]}`);

describe("the role window's tab grid", () => {
  it("shows each tab at the level the role's permissions give", () => {
    const html = renderToStaticMarkup(<RoleGrid keys={REGISTRAR} onChange={() => {}} />);
    expect(pressed(html)).toEqual(expect.arrayContaining([
      "Rooms = View only",
      "Students = View only",
      "Teacher attendance, Substitutions, Messages = Can edit",
      "Leave = Can edit",
      "Users &amp; roles = No access",
      "Audit log = No access",
    ]));
    // Seeing phone numbers is offered at view only; changing student fields needs "can edit".
    expect(html).toContain("Can see phone numbers");
    expect(html).not.toContain("Can change student fields");
    // Rows with nothing to change say so instead of offering a button.
    expect(html).toMatch(/Overview, Reports &amp; print<\/span><span class="role-tab-fixed muted">View only/);
  });

  it("hides a shared area's tabs while it is switched off", () => {
    const html = renderToStaticMarkup(<RoleGrid keys={[]} onChange={() => {}} />);
    expect(html).not.toContain("Rooms");
    expect(html).toContain("Open these tabs");
  });
});
