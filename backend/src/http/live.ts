import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { resolveSession } from "../services/auth.js";
import { onChange, topicsHeard } from "../services/live.js";

/**
 * The WebSocket every signed-in page keeps open at /api/live. The page's first
 * message is `{ "token": "…" }` (a browser can't put a header on a WebSocket,
 * and a token in the URL would land in logs); until that checks out nothing is
 * sent. After that the server pushes `{ "topics": [...], "ids"?: [...] }` whenever
 * something the person may see has changed — see services/live.ts. Each socket
 * keeps its person's permissions; a change to roles or accounts ("users") reads
 * them again, and a session that has ended is closed.
 *
 * A ping every 25 s keeps phones and proxies from dropping a quiet line, and
 * clears out sockets whose other end went away without saying so.
 */
export function attachLive(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  type Person = { userId: string; token: string; permissions: ReadonlySet<string> };
  const people = new Map<WebSocket, Person>(); // once signed in
  const alive = new WeakSet<WebSocket>();

  server.on("upgrade", (req, socket, head) => {
    if (!req.url?.startsWith("/api/live")) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws));
  });

  wss.on("connection", (ws: WebSocket) => {
    alive.add(ws);
    ws.on("pong", () => alive.add(ws));
    const unsigned = setTimeout(() => ws.close(4001, "sign in first"), 10_000);
    ws.once("message", (raw) => {
      let token = "";
      try {
        token = String((JSON.parse(String(raw)) as { token?: unknown }).token ?? "");
      } catch { /* not JSON: refused below */ }
      resolveSession(token)
        .then((ctx) => {
          clearTimeout(unsigned);
          if (ws.readyState !== ws.OPEN) return;
          people.set(ws, { userId: ctx.user.id, token, permissions: ctx.permissions });
          ws.send(JSON.stringify({ hello: true }));
        })
        .catch(() => ws.close(4001, "session is invalid or has expired"));
    });
    ws.on("close", () => {
      clearTimeout(unsigned);
      people.delete(ws);
    });
    ws.on("error", () => ws.terminate());
  });

  /** A role or an account changed: read everyone's permissions again before they hear anything else. */
  let rereading: Promise<void> = Promise.resolve();
  const reread = () => {
    rereading = Promise.all([...people].map(async ([ws, p]) => {
      try {
        p.permissions = (await resolveSession(p.token)).permissions;
      } catch {
        people.delete(ws);
        ws.close(4001, "session is invalid or has expired");
      }
    })).then(() => undefined);
  };

  const send = (c: { topics: string[]; users?: string[]; ids?: string[] }) => {
    for (const [ws, p] of people) {
      if (c.users && !c.users.includes(p.userId)) continue;
      const topics = c.users ? c.topics : topicsHeard(c.topics, p.permissions);
      if (!topics.length || ws.readyState !== ws.OPEN) continue;
      ws.send(JSON.stringify(c.ids ? { topics, ids: c.ids } : { topics }));
    }
  };

  const stop = onChange((c) => {
    if (c.topics.includes("users")) reread();
    void rereading.then(() => send(c));
  });

  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) { ws.terminate(); continue; }
      alive.delete(ws);
      ws.ping();
    }
  }, 25_000);
  beat.unref();

  server.on("close", () => {
    stop();
    clearInterval(beat);
    wss.close();
  });
  return wss;
}
