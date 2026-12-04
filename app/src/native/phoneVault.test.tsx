import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BirthStep, UnlockStep } from "../features/auth/BirthStep";
import { createVault, lockNow, seal, setRoundsForTests, unlock, unseal, vaultOwner, wipeAll } from "./vault";
import { enqueue, signItem } from "./queue";

vi.mock("./platform", () => ({ isNative: () => true, keepsCopy: () => true, usesCopy: () => true }));
vi.mock("../data/api/apiClient", () => ({ getToken: () => "tok" }));

import { studentCode } from "@core/studentCode";
import { birthCheckWanted, finishWithDate, nextSignInStep, offerUnlock, unlockAtOnce, rememberOnPhone, switchLinksShown, vaultKindFor } from "./phoneVault";

const CODE_A = studentCode("26BCA001");
const CODE_B = studentCode("26BCA002");

const who = (over: Partial<{ id: string; username: string; role: string; roleKey: string }> = {}) =>
  ({ id: "u1", name: "Ana Rao", username: "ana", role: "student", roleKey: "student", ...over });
const FORBIDDEN = /offline|no internet|not synced|connection|server is|server|network/i;

beforeEach(async () => {
  setRoundsForTests(1000);
  await wipeAll();
});

describe("who gets a vault", () => {
  it("students and teachers only", () => {
    expect(vaultKindFor({ role: "student", roleKey: "student" })).toBe("student");
    expect(vaultKindFor({ role: "teacher", roleKey: "teacher" })).toBe("teacher");
    expect(vaultKindFor({ role: "registrar", roleKey: "registrar" })).toBeNull();
    expect(vaultKindFor({ role: "developer", roleKey: "developer" })).toBeNull();
  });
  it("an office account never gets one, even in the phone app", async () => {
    const r = await rememberOnPhone({ who: who({ role: "registrar", roleKey: "registrar" }), secret: "x", usesCard: false, birthDate: null, user: {} });
    expect(r).toBe("skipped");
    expect(await vaultOwner()).toBeNull();
  });
  it("a browser that cannot keep a copy never builds one", async () => {
    const r = await rememberOnPhone({ who: who(), secret: "x", usesCard: false, birthDate: "2006-01-01", user: {}, keeps: false });
    expect(r).toBe("skipped");
    expect(await vaultOwner()).toBeNull();
  });
});

describe("asking the date of birth", () => {
  it("asks when the phone has no vault", async () => {
    expect(await birthCheckWanted({ method: "password", username: "ana" })).toBe(true);
    expect(await birthCheckWanted({ method: "card", code: CODE_A })).toBe(true);
  });
  it("asks when the vault is someone else's, not when it is theirs", async () => {
    await createVault({ userId: "u1", username: "Ana", name: "Ana", kind: "student", secret: "pw", birthDate: "2006-01-01", token: "t", user: {} });
    expect(await birthCheckWanted({ method: "password", username: " ANA " })).toBe(false);
    expect(await birthCheckWanted({ method: "password", username: "ben" })).toBe(true);
    // A card cannot say who it is before it is read: a password person's phone asks.
    expect(await birthCheckWanted({ method: "card", code: CODE_A })).toBe(true);
  });
  it("a card person's phone does not ask again for a card", async () => {
    await createVault({ userId: "u1", username: "ana", name: "Ana", kind: "student", secret: "CARD", birthDate: "2006-01-01", token: "t", user: {}, usesCard: true, rollNo: "26BCA001" });
    expect(await birthCheckWanted({ method: "card", code: CODE_A })).toBe(false);
  });
});

describe("building the vault", () => {
  it("a student with a date builds it at once; another person's replaces it", async () => {
    expect(await rememberOnPhone({ who: who(), secret: "pw", usesCard: false, birthDate: "2006-01-01", user: {} })).toBe("made");
    expect((await vaultOwner())?.userId).toBe("u1");
    expect(await rememberOnPhone({ who: who({ id: "u2", username: "ben" }), secret: "pw2", usesCard: false, birthDate: "2006-12-31", user: {} })).toBe("made");
    expect((await vaultOwner())?.userId).toBe("u2");
  });
  it("a student with no date waits for the must-answer screen", async () => {
    expect(await rememberOnPhone({ who: who(), secret: "pw", usesCard: false, birthDate: null, user: {} })).toBe("waiting");
    expect(await vaultOwner()).toBeNull();
    await finishWithDate("2006-01-01");
    expect((await vaultOwner())?.userId).toBe("u1");
  });
  it("a teacher builds it with no date", async () => {
    expect(await rememberOnPhone({ who: who({ id: "t1", role: "teacher", roleKey: "teacher" }), secret: "pw", usesCard: false, birthDate: null, user: {} })).toBe("made");
    expect((await vaultOwner())?.kind).toBe("teacher");
  });
});

describe("the mark key from the sign-in reply", () => {
  const teacher = who({ id: "t1", username: "sara", role: "teacher", roleKey: "teacher" });
  const signedWith = async (key: string) => {
    const item = await enqueue("attendance.mark", { x: 1 });
    if (!item) return false;
    const { sig, ...parts } = item;
    return (await signItem(parts, key)).sig === sig;
  };

  it("a teacher's phone keeps it, so marks can be signed", async () => {
    await rememberOnPhone({ who: teacher, secret: "pw", usesCard: false, birthDate: null, user: {}, markKey: "key-one" });
    expect(await signedWith("key-one")).toBe(true);
  });
  it("a student's phone does not keep one (students make no marks)", async () => {
    await rememberOnPhone({ who: who(), secret: "pw", usesCard: false, birthDate: "2006-01-01", user: {}, markKey: "key-one" });
    expect(await enqueue("attendance.mark", { x: 1 })).toBeNull();
  });
  it("the same teacher signing in again takes the new key, even after the 30 minutes", async () => {
    await rememberOnPhone({ who: teacher, secret: "pw", usesCard: false, birthDate: null, user: {}, markKey: "key-one" });
    lockNow();
    expect(await rememberOnPhone({ who: teacher, secret: "pw", usesCard: false, birthDate: null, user: {}, markKey: "key-two" })).toBe("skipped");
    expect(await signedWith("key-two")).toBe(true);
  });
  it("the same teacher with a changed password: the store is kept and the new password opens it", async () => {
    await rememberOnPhone({ who: teacher, secret: "old-pw", usesCard: false, birthDate: null, user: {}, markKey: "key-one" });
    const kept = await seal({ note: "kept" });
    lockNow();
    expect(await rememberOnPhone({ who: teacher, secret: "new-pw", usesCard: false, birthDate: null, user: {}, markKey: "key-one" })).toBe("skipped");
    expect(await signedWith("key-one")).toBe(true);
    lockNow();
    expect(await unlock("old-pw", null)).toBe("wrong");
    expect(await unlock("new-pw", null)).toBe("ok");
    expect(await unseal(kept)).toEqual({ note: "kept" });
  });
  it("same teacher signs in by staff card after a password vault: kept, not rebuilt, and both open it", async () => {
    await rememberOnPhone({ who: teacher, secret: "pw", usesCard: false, birthDate: null, user: {}, markKey: "key-one" });
    const kept = await seal({ note: "kept" });
    lockNow();
    expect(await rememberOnPhone({ who: teacher, secret: "CTS1STAFFCARD", usesCard: true, birthDate: null, user: {}, markKey: "key-one" })).toBe("skipped");
    lockNow();
    expect((await vaultOwner())?.doors.sort()).toEqual(["card", "password"]);
    expect(await unlock("CTS1STAFFCARD", null, undefined, "card")).toBe("ok");
    expect(await unseal(kept)).toEqual({ note: "kept" });
    lockNow();
    expect(await unlock("pw", null, undefined, "password")).toBe("ok");
  });
  it("a teacher card vault offers the saved sign-in to a staff card, never to a student card", async () => {
    await rememberOnPhone({ who: teacher, secret: "CTS1STAFFCARD", usesCard: true, birthDate: null, user: {}, markKey: "key-one" });
    const o = await vaultOwner();
    expect(offerUnlock(o, { method: "card", code: "CTS1OTHER" })).toBe(true);
    expect(offerUnlock(o, { method: "card", code: CODE_A })).toBe(false);
    expect(offerUnlock(o, { method: "password", username: "sara" })).toBe(false);
  });
  it("a student who signed in by password and then by card (with the date) keeps the copy", async () => {
    await rememberOnPhone({ who: who(), secret: "pw", usesCard: false, birthDate: "2006-01-01", user: {}, markKey: "key-s" });
    const kept = await seal({ note: "kept" });
    lockNow();
    expect(await rememberOnPhone({ who: who(), secret: CODE_A, usesCard: true, birthDate: "2006-01-01", user: {}, markKey: "key-s" })).toBe("skipped");
    lockNow();
    expect(await unlock(CODE_A, "2006-01-01", undefined, "card")).toBe("ok");
    expect(await unseal(kept)).toEqual({ note: "kept" });
    expect((await vaultOwner())?.rollNo).toBe("26BCA001");
  });
});

describe("sign-in screens", () => {
  it("the date step is one date field and plain words", () => {
    const html = renderToStaticMarkup(<BirthStep name="Ana Rao" onSubmit={() => {}} onBack={() => {}} />);
    expect(html).toContain("Hi Ana");
    expect(html.match(/type="date"/g)?.length).toBe(1);
    expect(html).not.toMatch(FORBIDDEN);
  });
  it("saved sign-in shows the owner's name and the password field", () => {
    const html = renderToStaticMarkup(<UnlockStep name="Ana Rao" usesCard={false} needsDate onSubmit={() => {}} />);
    expect(html).toContain("Welcome back, Ana");
    expect(html).toContain('type="password"');
    expect(html).not.toContain("Scan my card");
    expect(html).not.toMatch(FORBIDDEN);
  });
  it("a card owner is offered scanning the card, with the date", () => {
    const html = renderToStaticMarkup(<UnlockStep name="Ana Rao" usesCard needsDate onSubmit={() => {}} onScan={() => {}} />);
    expect(html).toContain("Scan my card");
    expect(html).toContain("Code on your card");
    expect(html).toContain('type="date"');
    expect(html).not.toMatch(FORBIDDEN);
  });
  it("a teacher is not asked for a date", () => {
    const html = renderToStaticMarkup(<UnlockStep name="Sara K" usesCard={false} needsDate={false} onSubmit={() => {}} />);
    expect(html).not.toContain('type="date"');
  });
});

describe("a card person's phone and another student's card (F3)", () => {
  it("asks for the date when a different student's card is used, not for the owner's own", async () => {
    await rememberOnPhone({ who: who(), secret: CODE_A, usesCard: true, birthDate: "2006-01-01", user: {} });
    expect((await vaultOwner())?.rollNo).toBe("26BCA001");
    expect(await birthCheckWanted({ method: "card", code: CODE_A })).toBe(false);
    expect(await birthCheckWanted({ method: "card", code: CODE_B })).toBe(true);
    expect(await birthCheckWanted({ method: "card", code: "garbage" })).toBe(true);
  });
});

describe("who is offered the saved sign-in (F2)", () => {
  const owner = { userId: "u1", username: "ana", name: "Ana Rao", usesCard: false, kind: "student" as const, rollNo: null, doors: ["password"] as ("password" | "card")[] };
  const cardOwner = { ...owner, usesCard: true, rollNo: "26BCA001", doors: ["card"] as ("password" | "card")[] };
  it("only the owner's own username, in any case", () => {
    expect(offerUnlock(owner, { method: "password", username: " ANA " })).toBe(true);
    expect(offerUnlock(owner, { method: "password", username: "ben" })).toBe(false);
    expect(offerUnlock(owner, { method: "password", username: "" })).toBe(false);
  });
  it("a card only when it is the owner's own", () => {
    expect(offerUnlock(cardOwner, { method: "card", code: CODE_A })).toBe(true);
    expect(offerUnlock(cardOwner, { method: "card", code: CODE_B })).toBe(false);
    expect(offerUnlock(cardOwner, { method: "card", code: "nonsense" })).toBe(false);
    expect(offerUnlock(owner, { method: "card", code: CODE_A })).toBe(false);
    expect(offerUnlock(null, { method: "card", code: CODE_A })).toBe(false);
  });
});

describe("the next step after a sign-in tried (F4)", () => {
  const owner = { userId: "u1", username: "ana", name: "Ana Rao", usesCard: false, kind: "student" as const, rollNo: null, doors: ["password"] as ("password" | "card")[] };
  const mine = { method: "password" as const, username: "ana" };
  const stranger = { method: "password" as const, username: "zed" };
  const SORRY = "Couldn't sign in just now. Try again in a moment.";
  const cases: Array<[string, Parameters<typeof nextSignInStep>[0], Parameters<typeof nextSignInStep>[1], Parameters<typeof nextSignInStep>[2], unknown]> = [
    ["signed in", { ok: true }, owner, mine, { step: "done" }],
    ["new phone asks the date", { ok: false, birth: { challenge: "c", name: "N" } }, null, mine, { step: "birth", birth: { challenge: "c", name: "N" } }],
    ["wrong password is shown as is", { ok: false, error: "Invalid username or password" }, owner, mine, { step: "error", message: "Invalid username or password" }],
    ["owner cannot reach: unlock", { ok: false, unreachable: true, error: "x" }, owner, mine, { step: "unlock" }],
    ["stranger cannot reach: plain sorry", { ok: false, unreachable: true, error: "x" }, owner, stranger, { step: "error", message: SORRY }],
    ["no vault cannot reach: plain sorry", { ok: false, unreachable: true, error: "x" }, null, mine, { step: "error", message: SORRY }],
    ["own card cannot reach: unlock", { ok: false, unreachable: true }, { ...owner, usesCard: true, rollNo: "26BCA001", doors: ["card"] as ("password" | "card")[] }, { method: "card", code: CODE_A }, { step: "unlock" }],
    ["other card cannot reach: sorry", { ok: false, unreachable: true }, { ...owner, usesCard: true, rollNo: "26BCA001", doors: ["card"] as ("password" | "card")[] }, { method: "card", code: CODE_B }, { step: "error", message: SORRY }],
    ["card not recognised", { ok: false }, null, { method: "card", code: "x" }, { step: "error", message: "That code was not recognised" }],
  ];
  it.each(cases)("%s", (_n, res, o, a, want) => {
    expect(nextSignInStep(res, o, a)).toEqual(want);
  });
  it("the owner's name never shows to a stranger", () => {
    const step = nextSignInStep({ ok: false, unreachable: true }, owner, stranger);
    expect(JSON.stringify(step)).not.toContain("Ana");
  });
});

describe("a password typed while the college can't be reached", () => {
  it("opens a teacher's saved sign-in at once; a student still gives the date", () => {
    expect(unlockAtOnce({ kind: "teacher" }, "password")).toBe(true);
    expect(unlockAtOnce({ kind: "student" }, "password")).toBe(false);
    expect(unlockAtOnce({ kind: "teacher" }, "card")).toBe(false);
    expect(unlockAtOnce(null, "password")).toBe(false);
  });
});

describe("the other ways to sign in (P3)", () => {
  it("are hidden while the date of birth or the saved sign-in is asked", () => {
    expect(switchLinksShown({ birth: false, unlock: false })).toBe(true);
    expect(switchLinksShown({ birth: true, unlock: false })).toBe(false);
    expect(switchLinksShown({ birth: false, unlock: true })).toBe(false);
  });
});
