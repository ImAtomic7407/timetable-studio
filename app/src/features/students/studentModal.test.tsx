import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Student } from "../../data/api/students";
import { DetailsFieldset, detailsDraft } from "./DetailsFieldset";

const student: Student = {
  id: "s1", rollNo: "26BCA235", admissionYear: 2026, serial: 235, name: "Asha Kumari", status: "ACTIVE", statusOn: null, statusReason: null,
  sectionId: "sec", streamCode: "BCA", stream: "BCA", year: 1, section: "A", classId: "c", className: "BCA 1 A", retired: false,
  account: null,
  details: { phone: null, email: null, fatherPhone: null, motherPhone: null, bloodGroup: null, address: null, fatherName: null, dateOfBirth: "2008-03-05" },
  fields: {}, memberships: [],
};
const form = () => renderToStaticMarkup(<DetailsFieldset d={detailsDraft(student.details)} off={false} onChange={() => {}} />);

describe("the student form", () => {
  it("lets the office see and change the date of birth", () => {
    const html = form();
    expect(html).toContain("Date of birth");
    expect(html).toMatch(/type="date"[^>]*value="2008-03-05"/);
  });
  it("starts blank for a new student, and keeps every detail the server sends", () => {
    expect(detailsDraft(null).dateOfBirth).toBe("");
    expect(detailsDraft(student.details).dateOfBirth).toBe("2008-03-05");
  });
  it("does not allow a day in the future or before 1940", () => {
    const html = form();
    expect(html).toContain('min="1940-01-01"');
    expect(html).toMatch(/max="\d{4}-\d{2}-\d{2}"/);
  });
});
