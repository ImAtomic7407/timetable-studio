import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import WebSocket from "ws";
import { resetDomain, loginToken, prisma, teacherFields } from "./helpers.js";
import request from "supertest";
import { createApp } from "../src/http/server.js";
import { attachLive } from "../src/http/live.js";
import { announce, idsFor, topicsFor } from "../src/services/live.js";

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
  const frames: { topics: string[]; ids?: string[] }[] = [];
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
    // A file sent but not yet on a post is the sender's alone: nothing to tell anyone.
    expect(topicsFor("/api/uploads")).toEqual([]);
    expect(topicsFor("/api/uploads/abc/preview")).toEqual([]);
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
    const room = (await res.json()) as { id: string };
    await tick();
    expect(frames).toContainEqual({ topics: ["setup"], ids: [room.id] });
    ws.close();
  });

  it("names the records a write touched, from its path and its answer", () => {
    const a = "cmg1abcdefghijklmnopqrstu", b = "123e4567-e89b-12d3-a456-426614174000";
    expect(idsFor(`/api/students/${a}/status?x=1`, { id: b })).toEqual([a, b]);
    expect(idsFor("/api/attendance/day", { ok: true })).toEqual([]);
    expect(idsFor(`/api/teachers/${a}`, [{ id: b }])).toEqual([a]);
  });

  it("sends an office-only topic only to those allowed to see it, and hears a role change at once", async () => {
    const app = createApp();
    const dev = await loginToken(app);
    const teacherRole = await prisma.role.findUniqueOrThrow({ where: { key: "teacher" } });
    await request(app).post("/api/users").set("Authorization", `Bearer ${dev}`)
      .send({ username: "tea", name: "Tea", roleId: teacherRole.id, password: "tea12345", ...(await teacherFields("teacher", "tea")) }).expect(201);
    const office = await open(dev);
    const teacher = await open(await loginToken(app, "tea", "tea12345"));
    await tick();
    office.frames.length = 0;
    teacher.frames.length = 0;

    announce(["students", "leave"], undefined, ["x"]);
    await tick();
    expect(office.frames).toEqual([{ topics: ["students", "leave"], ids: ["x"] }]);
    expect(teacher.frames).toEqual([{ topics: ["leave"], ids: ["x"] }]);

    // The teacher role is given the right to see students: the open socket hears students from then on.
    await prisma.rolePermission.create({ data: { roleId: teacherRole.id, permissionKey: "students.read" } });
    announce(["users"]);
    announce(["students"]);
    await tick();
    expect(teacher.frames.at(-1)).toEqual({ topics: ["students"] });

    // A deactivated account's socket is closed.
    const closed = new Promise((r) => teacher.ws.once("close", r));
    await prisma.user.update({ where: { username: "tea" }, data: { isActive: false } });
    announce(["users"]);
    expect(await closed).toBe(4001);
    office.ws.close();
  });
});
