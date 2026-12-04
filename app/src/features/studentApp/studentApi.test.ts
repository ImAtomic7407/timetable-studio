import { afterEach, describe, expect, it, vi } from "vitest";
import { viewApi } from "./studentApi";

afterEach(() => vi.unstubAllGlobals());

describe("View as a student: the bell and the switches", () => {
  it("reads the student's bell and switches with the short sign-in", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ unread: 0, items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const api = viewApi("tok");
    await api.bell();
    await api.notifyKinds();
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([url]) => url)).toEqual([
      expect.stringMatching(/\/api\/student\/notifications$/),
      expect.stringMatching(/\/api\/student\/notifications\/kinds$/),
    ]);
    expect(calls[0][1].headers).toEqual({ Authorization: "Bearer tok" });
  });

  it("never marks read or changes a switch for the student", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const api = viewApi("tok");
    await expect(api.readBell("n1")).rejects.toMatchObject({ status: 403 });
    await expect(api.readAllBell()).rejects.toMatchObject({ status: 403 });
    await expect(api.mute("homework", true)).rejects.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
  });
});
