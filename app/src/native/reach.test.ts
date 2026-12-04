import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_MS, isAway, markAway, onBack, resetReach } from "./reach";

let up = false;
const fetchMock = vi.fn(async (_url: string) => (up ? new Response("ok", { status: 200 }) : Promise.reject(new TypeError("Failed to fetch"))));

beforeEach(() => {
  vi.useFakeTimers();
  up = false;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  resetReach();
});
afterEach(() => {
  resetReach();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("reach: whether the server answers", () => {
  it("starts reachable, and markAway flips it", () => {
    expect(isAway()).toBe(false);
    markAway();
    expect(isAway()).toBe(true);
  });

  it("checks /health every 15 s, doubling to 60 s", async () => {
    markAway();
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/health$/);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000); // 30 s later was due at 60 s after: next gap is 60 s
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("fires onBack once when a check succeeds, and stops checking", async () => {
    const back = vi.fn();
    onBack(back);
    markAway();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(back).not.toHaveBeenCalled();
    up = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(back).toHaveBeenCalledTimes(1);
    expect(isAway()).toBe(false);
    const calls = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock.mock.calls.length).toBe(calls);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("counts a 503 from /health as still away", async () => {
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 503 }));
    markAway();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(isAway()).toBe(true);
  });

  it("gives up on a check that gets no answer in 6 s", async () => {
    fetchMock.mockImplementationOnce((_u: string, init?: unknown) => new Promise<Response>((_res, rej) => {
      (init as RequestInit).signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
    }) as never);
    markAway();
    await vi.advanceTimersByTimeAsync(15_000 + ANSWER_MS + 10);
    expect(isAway()).toBe(true);
  });

  it("an unsubscribed listener is not called", async () => {
    const back = vi.fn();
    const off = onBack(back);
    off();
    markAway();
    up = true;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(back).not.toHaveBeenCalled();
  });
});
