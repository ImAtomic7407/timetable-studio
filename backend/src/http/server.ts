import express from "express";
import helmet from "helmet";
import cors from "cors";
import { streamsRouter } from "./routes/streams.js";
import { roomsRouter } from "./routes/rooms.js";
import { subjectsRouter } from "./routes/subjects.js";
import { sectionsRouter } from "./routes/sections.js";
import { teachersRouter } from "./routes/teachers.js";
import { catalogRouter } from "./routes/catalog.js";
import { rulesRouter } from "./routes/rules.js";
import { authRouter } from "./routes/auth.js";
import { usersRouter } from "./routes/users.js";
import { rolesRouter, permissionsRouter } from "./routes/roles.js";
import { auditRouter } from "./routes/audit.js";
import { createTimetablesRouter } from "./routes/timetables.js";
import { prisma } from "../db/client.js";
import { authenticate, requirePermission, gate, readOpenGate } from "./middleware/auth.js";
import { errorHandler } from "./util.js";
import { requestLog } from "../log/http.js";
import { logsRouter } from "./routes/logs.js";
import { attendanceRouter } from "./routes/attendance.js";
import { coverRouter } from "./routes/cover.js";
import { leaveRouter, notificationsRouter } from "./routes/leave.js";
import { messagesRouter } from "./routes/messages.js";
import { announce, topicsFor } from "../services/live.js";

/**
 * Builds the Express app. Deliberately a *factory* (not a started server) so the
 * test suite can mount it with supertest without binding a port, and index.ts
 * can start it for real. This API stands alone — it is NOT the shape the React
 * app's mock adapter speaks; wiring the two together is a later, separate job.
 *
 * Access control is layered here, in one place:
 *   /health and POST /api/auth/login  — public (login internally).
 *   everything else                    — `authenticate` (a valid session) first,
 *   then a per-router permission gate. Reads of setup data need `setup.read`;
 *   writes need the area's own permission; the catalog needs only a session,
 *   and so does reading the rule book (writing it needs `rules.manage`).
 * Services stay permission-agnostic — enforcement is exclusively this file plus
 * the middleware it calls.
 */
export function createApp() {
  const app = express();
  // First, so every request — even one refused by a later layer — is logged with an id.
  app.use(requestLog);
  // Framework-provided safety: secure HTTP headers + controlled cross-origin
  // access. CORS_ORIGIN is a comma-separated allowlist; unset means same-origin
  // only, which is right until a browser client is actually pointed here.
  app.use(helmet());
  const origins = process.env.CORS_ORIGIN?.split(",").map((o) => o.trim()).filter(Boolean);
  app.use(cors({ origin: origins && origins.length ? origins : false, credentials: true, exposedHeaders: ["X-Request-Id"] }));
  app.use(express.json());

  // Every write that went through tells open pages to look again (see http/live.ts).
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      res.on("finish", () => {
        if (res.statusCode < 400) announce(topicsFor(req.originalUrl));
      });
    }
    next();
  });

  app.get("/health", (_req, res) => res.json({ ok: true, service: "college-timetable-backend" }));

  // Auth router owns its own gate: login is public, the rest authenticate.
  app.use("/api/auth", authRouter);

  // From here down, a valid session is required.
  app.use(authenticate);

  // Reference data any signed-in user may read.
  app.use("/api/catalog", catalogRouter);

  // Timetables domain (Brief 05)
  app.use("/api/timetables", createTimetablesRouter(prisma));

  // Setup domain: GET needs setup.read, writes need the area permission.
  app.use("/api/streams", gate("setup.read", "streams.write"), streamsRouter);
  app.use("/api/sections", gate("setup.read", "sections.write"), sectionsRouter);
  app.use("/api/rooms", gate("setup.read", "rooms.write"), roomsRouter);
  app.use("/api/subjects", gate("setup.read", "subjects.write"), subjectsRouter);
  app.use("/api/teachers", gate("setup.read", "teachers.write"), teachersRouter);

  // The GLOBAL rule book: anyone signed in may read what the timetable is
  // checked against; only `rules.manage` may change it.
  app.use("/api/rules", readOpenGate("rules.manage"), rulesRouter);

  // Daily running.
  app.use("/api/attendance", requirePermission("attendance.mark"), attendanceRouter);
  app.use("/api/cover", requirePermission("attendance.mark"), coverRouter);
  app.use("/api/leave", leaveRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/messages", messagesRouter);

  // Administration.
  app.use("/api/users", requirePermission("users.manage"), usersRouter);
  app.use("/api/roles", requirePermission("roles.manage"), rolesRouter);
  app.use("/api/permissions", requirePermission("roles.manage"), permissionsRouter);
  app.use("/api/audit", requirePermission("audit.read"), auditRouter);
  // The live system log. Developer only: `logs.read` can never be given to another role.
  app.use("/api/logs", requirePermission("logs.read"), logsRouter);

  app.use((_req, res) => res.status(404).json({ error: { code: "not_found", message: "No such route" } }));
  app.use(errorHandler);
  return app;
}
