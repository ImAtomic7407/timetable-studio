import "fake-indexeddb/auto";
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { signedText } from "@core";
import { clearNotApplied, counts, enqueue, notAppliedLine, readResults, saveMarkKey, sendBatches, sendWaiting, sendWhenPossible, signItem, waiting, type Waiting } from "./queue";
import { createVault, setRoundsForTests, wipeAll, wipePerson } from "./vault";
import { deviceId } from "./device";
import { db } from "./store";

const T0 = new Date("2026-11-20T10:00:00.000Z");
const ana = { userId: "u1", username: "ana", name: "Ana", kind: "teacher" as const, secret: "pass-one", birthDate: "2006-01-01", token: "tok-1", user: { id: "u1" } };
const KEY = "k-AbC_123-markkey";
const scan = { date: "2026-11-20", period: 1, classId: "bca1a", code: "CODE123" };

beforeEach(async () => {
  setRoundsForTests(1000);
  await wipeAll();
});

const reply = (results: unknown[], ok = true) => (async () => ({ ok, status: ok ? 200 : 429, json: async () => ({ results }) }) as unknown as Response) as unknown as typeof fetch;

describe("signing", () => {
  it("signs exactly what the server checks: HMAC-SHA256 of the shared text, base64url", async () => {
    const parts = { itemId: "item-0001-abcd", kind: "attendance.scan" as const, userId: "u1", deviceId: "d".repeat(22), madeAt: T0.toISOString(), payload: JSON.stringify(scan) };
    const item = await signItem(parts, KEY);
    expect(item.sig).toBe(createHmac("sha256", KEY).update(signedText(parts)).digest("base64url"));
    // Any changed field gives another signature.
    for (const change of [{ userId: "u2" }, { deviceId: "e".repeat(22) }, { madeAt: "2026-11-20T10:00:01.000Z" }, { payload: "{}" }, { kind: "attendance.mark" as const }]) {
      expect((await signItem({ ...parts, ...change }, KEY)).sig).not.toBe(item.sig);
    }
    expect((await signItem(parts, "other-key")).sig).not.toBe(item.sig);
  });
});

describe("batches and answers", () => {
  const w = (id: string, madeAt: string, answer?: Waiting["answer"]): Waiting => ({
    item: { itemId: id, kind: "attendance.scan", userId: "u1", deviceId: "d", madeAt, payload: "{}", sig: "s" }, storedAt: madeAt, answer,
  });
  it("sends the oldest first, 20 at a time, and never an item that already has an answer", () => {
    const many = Array.from({ length: 45 }, (_, i) => w(`i${String(i).padStart(2, "0")}`, `2026-11-20T10:${String(59 - i).padStart(2, "0")}:00.000Z`));
    many.push(w("answered", "2026-11-20T09:00:00.000Z", { outcome: "refused", status: 403 }));
    const b = sendBatches(many);
    expect(b.map((x) => x.length)).toEqual([20, 20, 5]);
    expect(b[0][0].itemId).toBe("i44");
    expect(b.flat().some((i) => i.itemId === "answered")).toBe(false);
    expect(sendBatches([])).toEqual([]);
  });

  it.each([
    ["applied", { drop: ["a"], keep: [] }],
    ["already", { drop: ["a"], keep: [] }],
  ] as const)("%s takes the item off the phone", (outcome, want) => {
    const sent = [w("a", "t").item];
    expect(readResults(sent, [{ itemId: "a", outcome, status: 200 }])).toEqual(want);
  });

  it("keeps a refused or not-accepted item with its answer, and leaves an unanswered one", () => {
    const sent = [w("a", "t").item, w("b", "t").item, w("c", "t").item, w("d", "t").item];
    const out = readResults(sent, [
      { itemId: "a", outcome: "refused", status: 409, code: "changed", message: "changed by Meena at 09:30" },
      { itemId: "b", outcome: "not_accepted", status: 401 },
      { itemId: "d", outcome: "refused", status: 429 },
    ]);
    expect(out.drop).toEqual([]);
    expect(out.keep.map((k) => k.itemId)).toEqual(["a", "b"]);
    expect(notAppliedLine(out.keep[0].answer)).toBe("Not applied: changed by Meena at 09:30");
    expect(notAppliedLine(out.keep[1].answer)).not.toMatch(/offline|sync|connection|internet|server is/i);
  });
});

describe("on the phone", () => {
  it("makes nothing without a key, and with one keeps a signed item holding only ids, codes and times", async () => {
    expect(await enqueue("attendance.scan", scan, T0)).toBeNull();
    await createVault(ana, T0);
    expect(await enqueue("attendance.scan", scan, T0)).toBeNull(); // no key yet
    await saveMarkKey(KEY, T0);
    const item = await enqueue("attendance.scan", scan, T0);
    expect(item).not.toBeNull();
    expect(item!.sig).toBe(createHmac("sha256", KEY).update(signedText(item!)).digest("base64url"));
    expect(item!.deviceId).toBe(deviceId());
    expect(item!.userId).toBe("u1");
    const kept = JSON.stringify(await waiting());
    expect(kept).not.toMatch(/phone|Ana|photo|father|tok-1/i);
    // The key itself is not written in the open.
    expect(JSON.stringify(await (await db()).getAll("meta"))).not.toContain(KEY);
    expect(await counts()).toMatchObject({ toSend: 1, notApplied: [] });
  });

  it("another person's key is not used for this person", async () => {
    await createVault(ana, T0);
    await saveMarkKey(KEY, T0);
    await createVault({ ...ana, userId: "u2", username: "ben", name: "Ben", secret: "pass-ben", token: "tok-2" }, T0);
    expect(await enqueue("attendance.scan", scan, T0)).toBeNull();
  });

  it("sends with no sign-in (locked, wiped, signed out), drops what was done, keeps what was refused", async () => {
    await createVault(ana, T0);
    await saveMarkKey(KEY, T0);
    const a = (await enqueue("attendance.scan", scan, T0))!;
    const b = (await enqueue("attendance.mark", { date: "2026-11-20", period: 1, classId: "bca1a", studentId: "s1", present: true }, new Date(T0.getTime() + 1000)))!;
    await wipePerson(); // signed out, or five wrong tries: the marks stay and nobody is signed in
    expect(await waiting()).toHaveLength(2);
    let seen: { url: string; headers: Record<string, string>; items: string[] } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, items: JSON.parse(String(init.body)).items.map((i: { itemId: string }) => i.itemId) };
      return { ok: true, status: 200, json: async () => ({ results: [
        { itemId: a.itemId, outcome: "applied", status: 200 },
        { itemId: b.itemId, outcome: "refused", status: 409, message: "changed by Meena at 09:30" },
      ] }) } as unknown as Response;
    }) as unknown as typeof fetch;
    expect(await sendWaiting(f, () => T0)).toBe(2);
    expect(seen!.url).toMatch(/\/api\/queue\/send$/);
    expect(seen!.headers["X-Sent-At"]).toBe(T0.toISOString());
    expect(seen!.headers.Authorization).toBeUndefined();
    expect(seen!.items).toEqual([a.itemId, b.itemId]);
    const c = await counts();
    expect(c.toSend).toBe(0);
    expect(c.notApplied.map((e) => e.item.itemId)).toEqual([b.itemId]);
    // A second send does not repeat what has an answer.
    let calls = 0;
    await sendWaiting((async () => { calls++; return reply([])(""); }) as unknown as typeof fetch, () => T0);
    expect(calls).toBe(0);
    await clearNotApplied();
    expect(await waiting()).toEqual([]);
  });

  it("an unreachable or busy server keeps everything for next time", async () => {
    await createVault(ana, T0);
    await saveMarkKey(KEY, T0);
    await enqueue("attendance.scan", scan, T0);
    expect(await sendWaiting((async () => { throw new TypeError("network"); }) as unknown as typeof fetch)).toBe(0);
    expect(await sendWaiting(reply([], false))).toBe(0);
    expect(await sendWaiting((async () => ({ ok: true, json: async () => { throw new SyntaxError("x"); } }) as unknown as Response) as unknown as typeof fetch)).toBe(0);
    expect((await counts()).toSend).toBe(1);
  });

  it("runs one send at a time", async () => {
    await createVault(ana, T0);
    await saveMarkKey(KEY, T0);
    await enqueue("attendance.scan", scan, T0);
    let calls = 0;
    const f = (async () => { calls++; return { ok: true, status: 200, json: async () => ({ results: [] }) } as unknown as Response; }) as unknown as typeof fetch;
    await Promise.all([sendWaiting(f), sendWaiting(f), sendWaiting(f)]);
    expect(calls).toBe(1);
  });
});

describe("when to send", () => {
  it("sends at start, on 'online' and when shown again, and stops when asked", () => {
    const listeners: Record<string, () => void> = {};
    const docListeners: Record<string, () => void> = {};
    const target = {
      addEventListener: (n: string, f: () => void) => { listeners[n] = f; },
      removeEventListener: (n: string) => { delete listeners[n]; },
      document: {
        visibilityState: "visible" as DocumentVisibilityState,
        addEventListener: (n: string, f: () => void) => { docListeners[n] = f; },
        removeEventListener: (n: string) => { delete docListeners[n]; },
      },
    };
    let sends = 0;
    const stop = sendWhenPossible(() => { sends++; }, target as never);
    expect(sends).toBe(1);
    listeners.online();
    expect(sends).toBe(2);
    docListeners.visibilitychange();
    expect(sends).toBe(3);
    (target.document as { visibilityState: string }).visibilityState = "hidden";
    docListeners.visibilitychange();
    expect(sends).toBe(3);
    stop();
    expect(Object.keys(listeners)).toEqual([]);
    expect(Object.keys(docListeners)).toEqual([]);
  });
});
