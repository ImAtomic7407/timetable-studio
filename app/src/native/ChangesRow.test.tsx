import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { changesLine, whenText } from "./changesLine";
import { ChangesView, type ChangesState } from "./ChangesRow";
import type { Waiting } from "./queue";

const now = new Date(2026, 10, 20, 15, 40);
const look = { line: "s-meta", button: "s-btn quiet" };

const refused = (id: string, message?: string): Waiting => ({
  item: { itemId: id } as Waiting["item"],
  storedAt: now.toISOString(),
  answer: { outcome: "refused", status: 409, message },
});

const draw = (state: ChangesState, open = false) =>
  renderToStaticMarkup(<ChangesView state={state} now={now} look={look} open={open} onOpen={() => {}} onOk={() => {}} />);

describe("when the phone's copy was last brought up to date", () => {
  it("shows only the time today, and the day and date before today", () => {
    expect(whenText(new Date(2026, 10, 20, 13, 2), now)).toBe("13:02");
    expect(whenText(new Date(2026, 10, 19, 13, 2), now)).toBe("Thu 19 Nov 13:02");
    expect(whenText(new Date(2025, 10, 20, 9, 5), now)).toBe("Thu 20 Nov 09:05");
  });
});

describe("the small line on Settings", () => {
  it("says up to date with the time when nothing is waiting", () => {
    expect(changesLine({ toSend: 0, notApplied: 0, lastUpdated: new Date(2026, 10, 20, 13, 2), now })).toEqual({ text: "Up to date · 13:02", notAccepted: null });
  });

  it("counts changes still to send, one or many", () => {
    expect(changesLine({ toSend: 1, notApplied: 0, lastUpdated: null, now })?.text).toBe("1 change waiting to send");
    expect(changesLine({ toSend: 3, notApplied: 0, lastUpdated: new Date(), now })?.text).toBe("3 changes waiting to send");
  });

  it("names changes the college did not accept", () => {
    expect(changesLine({ toSend: 0, notApplied: 2, lastUpdated: null, now })?.notAccepted).toBe("2 changes were not accepted");
    expect(changesLine({ toSend: 0, notApplied: 1, lastUpdated: null, now })?.notAccepted).toBe("1 change was not accepted");
  });

  it("says nothing before the phone has kept anything", () => {
    expect(changesLine({ toSend: 0, notApplied: 0, lastUpdated: null, now })).toBeNull();
    expect(draw({ toSend: 0, notApplied: [], lastUpdated: null })).toBe("");
  });

  it("opens a list with the college's own words and an OK", () => {
    const state = { toSend: 0, notApplied: [refused("a", "Marks for this class were changed by Asha at 13:02"), refused("b")], lastUpdated: now };
    const shut = draw(state);
    expect(shut).toContain("2 changes were not accepted");
    expect(shut).not.toContain("<li");
    const open = draw(state, true);
    expect(open).toContain("Not applied: Marks for this class were changed by Asha at 13:02");
    expect(open).toContain(">Not applied<");
    expect(open).toContain(">OK<");
  });
});
