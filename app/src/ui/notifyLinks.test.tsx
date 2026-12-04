import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { placeFor } from "./notifyLinks";
import { NotificationList } from "./NotificationSheet";
import type { Notice } from "../features/ops/leaveApi";

describe("where a notification opens in the student app", () => {
  it("each kind a student gets opens its own place", () => {
    expect(placeFor("homework.posted")).toBe("homework");
    expect(placeFor("notice.posted")).toBe("notices");
    expect(placeFor("material.shared")).toBe("material");
    expect(placeFor("attendance.present")).toBe("attendance");
    expect(placeFor("library.given")).toBe("home");
    expect(placeFor("library.done")).toBe("home");
    expect(placeFor("doubt.answered")).toBe("doubts");
  });
  it("a kind it does not know opens nothing", () => {
    expect(placeFor("leave.approved")).toBeNull();
    expect(placeFor("")).toBeNull();
    expect(placeFor("library")).toBeNull();
  });
});

const N = (over: Partial<Notice>): Notice => ({
  id: "n1", kind: "material.shared", title: "New material: Data Structures", body: "Notes on trees",
  link: null, read: false, createdAt: new Date().toISOString(), ...over,
});

describe("the bell's list", () => {
  it("shows each notification with its title and words, unread ones marked", () => {
    const html = renderToStaticMarkup(<NotificationList items={[N({}), N({ id: "n2", title: "Homework: Maths", read: true })]} onOpen={() => {}} />);
    expect(html).toContain("New material: Data Structures");
    expect(html).toContain("Notes on trees");
    expect(html.match(/class="[^"]*\bunread\b/g)?.length).toBe(1);
  });
  it("says so when there is nothing", () => {
    const html = renderToStaticMarkup(<NotificationList items={[]} onOpen={() => {}} />);
    expect(html).toMatch(/Nothing yet/);
  });
});
