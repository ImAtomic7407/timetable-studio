import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { resolveSession } from "../services/auth.js";
import { onChange } from "../services/live.js";

/**
 * The WebSocket every signed-in page keeps open at /api/live. The page's first
 * message is `{ "token": "…" }` (a browser can't put a header on a WebSocket,
 * and a token in the URL would land in logs); until that checks out nothing is
 * sent. After that the server pushes `{ "topics": [...] }` whenever something
 * the page might show has changed — see services/live.ts.
 *
 * A ping every 25 s keeps phones and proxies from dropping a quiet line, and
 * clears out sockets whose other end went away without saying so.
 */
export function attachLive(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const people = new Map<WebSocket, string>(); // socket → user id, once signed in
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
          people.set(ws, ctx.user.id);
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

  const stop = onChange((c) => {
    const frame = JSON.stringify({ topics: c.topics });
    for (const [ws, userId] of people) {
      if (c.users && !c.users.includes(userId)) continue;
      if (ws.readyState === ws.OPEN) ws.send(frame);
    }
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
