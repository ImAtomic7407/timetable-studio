import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/http/server.js";

const KEYS = ["GOOGLE_DRIVE_CLIENT_ID", "GOOGLE_DRIVE_API_KEY", "GOOGLE_DRIVE_APP_ID", "GOOGLE_DRIVE_CLIENT_SECRET"] as const;
const GOOD = {
  GOOGLE_DRIVE_CLIENT_ID: "1033183334391-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
  GOOGLE_DRIVE_API_KEY: "AIzaSyA-test_key_0123456789abcdefghijk",
  GOOGLE_DRIVE_APP_ID: "1033183334391",
};
const set = (env: Partial<Record<(typeof KEYS)[number], string>>) => {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, env);
};
afterEach(() => set({}));

const app = createApp();
const config = () => request(app).get("/api/drive/config");

describe("Google Drive settings for the Drive page", () => {
  it("are off until all three public values are set", async () => {
    set({});
    expect((await config()).body).toEqual({ enabled: false });
    set({ GOOGLE_DRIVE_CLIENT_ID: GOOD.GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_API_KEY: GOOD.GOOGLE_DRIVE_API_KEY });
    expect((await config()).body).toEqual({ enabled: false });
  });

  it("are given without a sign-in (the Drive tab holds no session) and never kept by a browser", async () => {
    set(GOOD);
    const res = await config();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: true, clientId: GOOD.GOOGLE_DRIVE_CLIENT_ID, apiKey: GOOD.GOOGLE_DRIVE_API_KEY, appId: GOOD.GOOGLE_DRIVE_APP_ID });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("never hand out a client secret, even one left in the settings", async () => {
    set({ ...GOOD, GOOGLE_DRIVE_CLIENT_SECRET: "GOCSPX-do-not-send-this" });
    const res = await config();
    expect(res.text).not.toContain("GOCSPX");
    expect(res.text.toLowerCase()).not.toContain("secret");
  });

  it("stay off when a value is not shaped like Google's (a pasted secret or file path is not sent out)", async () => {
    for (const bad of [
      { GOOGLE_DRIVE_CLIENT_ID: "GOCSPX-abc" },
      { GOOGLE_DRIVE_CLIENT_ID: "/Users/x/Downloads/client_secret.json" },
      { GOOGLE_DRIVE_APP_ID: "abc" },
      { GOOGLE_DRIVE_API_KEY: "GOCSPX-abcdefghijklmnopqrstuvwxyz" },
      { GOOGLE_DRIVE_API_KEY: "short" },
    ]) {
      set({ ...GOOD, ...bad });
      const res = await config();
      expect(res.body, JSON.stringify(bad)).toEqual({ enabled: false });
      expect(res.text).not.toContain("GOCSPX");
    }
  });

  it("only answer a read", async () => {
    set(GOOD);
    const res = await request(app).post("/api/drive/config").send({ clientId: "x" });
    expect(res.status).toBe(401);
  });
});

describe("Drive settings read from backend/.env by the launcher", () => {
  it("takes the three Drive values and nothing else", async () => {
    const { driveSettingsFrom } = await import("../src/http/routes/drive.js");
    const text = [
      "DATABASE_URL=postgresql://x",
      "PORT=9999",
      `GOOGLE_DRIVE_CLIENT_ID=${GOOD.GOOGLE_DRIVE_CLIENT_ID}`,
      `GOOGLE_DRIVE_API_KEY="${GOOD.GOOGLE_DRIVE_API_KEY}"`,
      `GOOGLE_DRIVE_APP_ID=${GOOD.GOOGLE_DRIVE_APP_ID}`,
      "GOOGLE_DRIVE_CLIENT_SECRET=GOCSPX-never",
    ].join("\n");
    expect(driveSettingsFrom(text)).toEqual(GOOD);
  });

  it("gives nothing for an empty file", async () => {
    const { driveSettingsFrom } = await import("../src/http/routes/drive.js");
    expect(driveSettingsFrom("")).toEqual({});
  });
});
