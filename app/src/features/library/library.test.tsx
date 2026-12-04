import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cameraWords, clockOf, dayLines, elapsed, monthBar, scanLine, showMine, type LibraryCard, type ScanOut } from "./library";
import { WHEEL_STEPS, indexOf, stepBy, valueAt } from "./wheel";
import { InsideList, ScanStrip } from "./DeskParts";
import { LibraryPart } from "./LibraryPart";
import { HourWheelView } from "./HourWheel";

// Local times, so the words match whatever zone the test runs in.
const at = (h: number, m: number) => new Date(2026, 11, 7, h, m).toISOString();
const student = { id: "s1", name: "Asha Kumari", rollNo: "26BCA001", className: "BCA 1 A", hasPhoto: false };
const scan = (over: Partial<ScanOut>): ScanOut => ({
  action: "in", student, visit: { id: "v1", state: "IN", inAt: at(10, 2), outAt: null, minutes: null }, waitUntil: null, ...over,
});

describe("the desk's words", () => {
  it("says a clock time and the time so far", () => {
    expect(clockOf(at(9, 5))).toBe("09:05");
    expect(elapsed(at(10, 2), new Date(at(10, 14)))).toBe("12 m");
    expect(elapsed(at(10, 2), new Date(at(11, 7)))).toBe("1 h 5 m");
    // A clock a little behind the server never shows a negative time.
    expect(elapsed(at(10, 2), new Date(at(10, 1)))).toBe("0 m");
  });

  it("first scan: in", () => {
    const l = scanLine(scan({}));
    expect(l.tone).toBe("in");
    expect(l.title).toBe("Asha Kumari is in");
    expect(l.body).toContain("10:02");
  });

  it("scan again within five minutes: nothing changes, and it says when the card works again", () => {
    const l = scanLine(scan({ action: "wait", waitUntil: at(10, 7) }));
    expect(l.tone).toBe("wait");
    expect(l.body).toBe("Came in at 10:02. Scan again after 10:07 to leave.");
    const back = scanLine(scan({ action: "wait", waitUntil: at(10, 35), visit: { id: "v1", state: "OUT", inAt: at(10, 2), outAt: at(10, 30), minutes: 28 } }));
    expect(back.body).toBe("Left at 10:30. Scan again after 10:35 to come back in.");
  });

  it("a later scan: out, with the time counted", () => {
    const l = scanLine(scan({ action: "out", visit: { id: "v1", state: "OUT", inAt: at(10, 2), outAt: at(11, 37), minutes: 95 } }));
    expect(l.tone).toBe("out");
    expect(l.title).toBe("Asha Kumari is out");
    expect(l.body).toBe("1 h 35 m counted (10:02 to 11:37)");
  });
});

describe("the hour wheel", () => {
  it("runs from half an hour to 40 hours in half-hour steps", () => {
    expect(WHEEL_STEPS[0]).toBe(30);
    expect(WHEEL_STEPS.at(-1)).toBe(2400);
    expect(WHEEL_STEPS).toHaveLength(80);
    expect(WHEEL_STEPS.every((v, i) => i === 0 || v - WHEEL_STEPS[i - 1] === 30)).toBe(true);
  });
  it("snaps a scroll position to the nearest step, never past either end", () => {
    expect(valueAt(0, 44)).toBe(30);
    expect(valueAt(44, 44)).toBe(60);
    expect(valueAt(44 * 3 + 20, 44)).toBe(120);
    expect(valueAt(44 * 3 + 23, 44)).toBe(150);
    expect(valueAt(-80, 44)).toBe(30);
    expect(valueAt(999999, 44)).toBe(2400);
    expect(valueAt(100, 0)).toBe(30);
  });
  it("finds a value's place and steps by keys without leaving the range", () => {
    expect(indexOf(120)).toBe(3);
    expect(indexOf(130)).toBe(3);
    expect(indexOf(5000)).toBe(79);
    expect(stepBy(60, 1)).toBe(90);
    expect(stepBy(30, -1)).toBe(30);
    expect(stepBy(2400, 4)).toBe(2400);
  });
  it("is one spin button that says its value in words", () => {
    const html = renderToStaticMarkup(<HourWheelView value={90} label="Hours to add" />);
    expect(html).toContain('role="spinbutton"');
    expect(html).toContain('aria-valuenow="90"');
    expect(html).toContain('aria-valuemin="30"');
    expect(html).toContain('aria-valuemax="2400"');
    expect(html).toContain('aria-valuetext="1 h 30 m"');
    expect(html).toContain('aria-label="Hours to add"');
    expect(html).toContain('tabindex="0"');
    // The steps themselves are pictures of the value, not more controls.
    expect(html).not.toContain("<button");
  });
});

describe("the desk", () => {
  const rows = [
    { id: "v1", student, inAt: at(10, 2) },
    { id: "v2", student: { ...student, id: "s2", name: "Bina Das", rollNo: "26BCA002" }, inAt: at(10, 40) },
  ];
  it("lists who is in with the time so far and a Cancel for each", () => {
    const html = renderToStaticMarkup(<InsideList rows={rows} now={new Date(at(11, 0))} asking={null} busy={null} onAsk={() => {}} onCancel={() => {}} />);
    expect(html).toContain("Asha Kumari");
    expect(html).toContain("Bina Das");
    expect(html).toContain("58 m");
    expect(html).toContain("20 m");
    expect(html.match(/>Cancel visit</g)).toHaveLength(2);
  });
  it("asks once before cancelling, and only on that row", () => {
    const html = renderToStaticMarkup(<InsideList rows={rows} now={new Date(at(11, 0))} asking="v2" busy={null} onAsk={() => {}} onCancel={() => {}} />);
    expect(html.match(/>Cancel visit</g)).toHaveLength(1);
    expect(html).toContain("Not counted at all?");
    expect(html).toContain(">Yes, cancel<");
    expect(html).toContain(">Keep<");
  });
  it("says so when nobody is in", () => {
    const html = renderToStaticMarkup(<InsideList rows={[]} now={new Date()} asking={null} busy={null} onAsk={() => {}} onCancel={() => {}} />);
    expect(html).toContain("Nobody is in the library.");
  });
  it("tells a screen reader each scan as it happens", () => {
    const html = renderToStaticMarkup(<ScanStrip shown={{ tone: "in", title: "Asha Kumari is in", body: "Came in at 10:02", photo: null }} />);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Asha Kumari is in");
    const empty = renderToStaticMarkup(<ScanStrip shown={null} />);
    expect(empty).toContain('aria-live="polite"');
  });
});

const card = (over: Partial<LibraryCard> = {}): LibraryCard => ({
  months: [
    { month: "2026-11", carried: 0, given: 300, owed: 300, done: 180, left: 120 },
    { month: "2026-12", carried: 120, given: 600, owed: 720, done: 90, left: 630 },
  ],
  pace: { daysLeft: 21, perDay: 30 },
  grants: [
    { id: "g2", month: "2026-12", minutes: 600, reason: null, by: "Ms. Rina", at: at(9, 0) },
    { id: "g1", month: "2026-11", minutes: 300, reason: null, by: "Ms. Rina", at: at(9, 0) },
  ],
  days: [
    { day: "2026-12-07", total: 60, fixed: { minutes: 60, reason: "Forgot to scan out", by: "Ms. Rina", at: at(12, 0) },
      fixes: [{ minutes: 60, reason: "Forgot to scan out", by: "Ms. Rina", at: at(12, 0) }],
      visits: [{ id: "v9", state: "NOT_SCANNED_OUT", inAt: at(10, 0), outAt: null, minutes: null }] },
    { day: "2026-12-05", total: 30, fixed: null, fixes: [], visits: [{ id: "v8", state: "OUT", inAt: at(14, 0), outAt: at(14, 30), minutes: 30 }] },
  ],
  ...over,
});

describe("a student's library hours on their page", () => {
  it("gives the month's numbers and how full the bar is", () => {
    expect(monthBar(card().months[1])).toEqual({ owed: "12 h", done: "1 h 30 m", left: "10 h 30 m", percent: 13 });
    expect(monthBar({ month: "2026-12", carried: 0, given: 0, owed: 0, done: 0, left: 0 }).percent).toBe(0);
    expect(monthBar({ month: "2026-12", carried: 0, given: 60, owed: 60, done: 90, left: 0 }).percent).toBe(100);
  });
  it("shows a changed day with what the scans said and who changed it", () => {
    const [changed, plain] = dayLines(card().days);
    expect(changed.total).toBe("1 h");
    expect(changed.note).toBe("Set by Ms. Rina: Forgot to scan out");
    expect(changed.visits).toEqual(["10:00 to (not scanned out)"]);
    expect(plain.note).toBe("");
    expect(plain.visits).toEqual(["14:00 to 14:30 · 30 m"]);
  });
  it("offers Add hours only with the power to give them, Change only to the desk", () => {
    const both = renderToStaticMarkup(<LibraryPart card={card()} today="2026-12-07" canGive canFix onGive={() => {}} onFix={() => {}} />);
    expect(both).toContain(">Add library hours<");
    expect(both.match(/>Change</g)).toHaveLength(2);
    expect(both).toContain("10 h 30 m");
    expect(both).toContain("21 days left");
    const look = renderToStaticMarkup(<LibraryPart card={card()} today="2026-12-07" canGive={false} canFix={false} onGive={() => {}} onFix={() => {}} />);
    expect(look).not.toContain("Add library hours");
    expect(look).not.toContain(">Change<");
  });
  it("says when nothing was ever given", () => {
    const html = renderToStaticMarkup(<LibraryPart card={card({ months: [], grants: [], days: [] })} today="2026-12-07" canGive canFix onGive={() => {}} onFix={() => {}} />);
    expect(html).toContain("No library hours given.");
    expect(html).toContain(">Add library hours<");
  });
});

describe("the student's own card", () => {
  const month = { month: "2026-12", carried: 0, given: 120, owed: 120, done: 30, left: 90 };
  it("shows only while something is owed or done this month", () => {
    expect(showMine({ month, pace: { daysLeft: 3, perDay: 30 }, days: [] })).toBe(true);
    expect(showMine({ month: null, pace: { daysLeft: 3, perDay: 0 }, days: [] })).toBe(false);
    expect(showMine({ month: { ...month, given: 0, owed: 0, done: 0, left: 0 }, pace: { daysLeft: 3, perDay: 0 }, days: [] })).toBe(false);
  });
});

describe("the camera's words (desk and Scan a card)", () => {
  it("says what is wrong in plain words and when to try again", () => {
    expect(cameraWords("unavailable", null, false)).toEqual({ text: "No camera found. Plug in a webcam, then try again.", retry: true });
    expect(cameraWords("denied", null, false).text).toContain("Allow it in the browser");
    expect(cameraWords("denied", null, true).text).toContain("Settings → Apps → DMU");
    expect(cameraWords("error", "Busy", false)).toEqual({ text: "Busy", retry: true });
    expect(cameraWords("starting", null, false)).toEqual({ text: "Starting the camera…", retry: false });
    expect(cameraWords("insecure", null, false).retry).toBe(false);
  });
});
