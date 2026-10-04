import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import WebSocket from "ws";
import { resetDomain, loginToken } from "./helpers.js";
import { createApp } from "../src/http/server.js";
import { attachLive } from "../src/http/live.js";
import { announce, topicsFor } from "../src/services/live.js";

let server: Server;
let url = "";

beforeEach(async () => {
  await resetDomain();
  server = createApp().listen(0);
  attachLive(server);
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/live`;
});
afterEach(() => new Promise<void>((done) => server.close(() => done())));

/** Opens the socket, signs in, and collects every frame after the hello. */
async function open(token: string) {
  const ws = new WebSocket(url);
  const frames: { topics: string[] }[] = [];
  const hello = new Promise<void>((resolve, reject) => {
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.hello) resolve();
      else frames.push(m);
    });
    ws.on("close", (code) => reject(new Error(`closed ${code}`)));
  });
  await new Promise((r) => ws.once("open", r));
  ws.send(JSON.stringify({ token }));
  await hello;
  return { ws, frames };
}

const tick = () => new Promise((r) => setTimeout(r, 50));

describe("live updates", () => {
  it("maps writes to what they changed", () => {
    expect(topicsFor("/api/leave/abc/cancel")).toEqual(["leave"]);
    expect(topicsFor("/api/messages/mine")).toEqual(["messages", "cover"]);
    expect(topicsFor("/api/rooms/1")).toEqual(["setup"]);
    expect(topicsFor("/api/auth/login")).toEqual([]);
  });

  it("refuses a socket without a valid session", async () => {
    const ws = new WebSocket(url);
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ token: "nope" }));
    const code = await new Promise((r) => ws.once("close", r));
    expect(code).toBe(4001);
  });

  it("pushes a change to everyone, and a notice only to whom it is for", async () => {
    const token = await loginToken(createApp());
    const { ws, frames } = await open(token);
    announce(["leave"]);
    announce(["notifications"], ["someone-else"]);
    await tick();
    expect(frames).toEqual([{ topics: ["leave"] }]);
    ws.close();
  });

  it("announces a successful write over HTTP", async () => {
    const token = await loginToken(createApp());
    const { ws, frames } = await open(token);
    const base = url.replace("ws://", "http://").replace("/api/live", "");
    const res = await fetch(`${base}/api/rooms`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Live room", type: "CLASSROOM", capacity: 30 }),
    });
    expect(res.status).toBe(201);
    await tick();
    expect(frames).toContainEqual({ topics: ["setup"] });
    ws.close();
  });
});
