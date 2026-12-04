import express from "express";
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
import { historyRouter } from "./routes/history.js";
import { createTimetablesRouter } from "./routes/timetables.js";
import { prisma } from "../db/client.js";
import { authenticate, requireAnyPermission, requirePermission, gate, readOpenGate, studentFence } from "./middleware/auth.js";
import { errorHandler } from "./util.js";
import { madeAt } from "./middleware/madeAt.js";
import { idempotent } from "./middleware/idempotent.js";
import { requestLog } from "../log/http.js";
import { currentScope } from "../log/logger.js";
import { settleRequest } from "../cache/index.js";
import { logsRouter } from "./routes/logs.js";
import { attendanceRouter } from "./routes/attendance.js";
import { coverRouter } from "./routes/cover.js";
import { leaveRouter, notificationsRouter } from "./routes/leave.js";
import { messagesRouter } from "./routes/messages.js";
import { materialsRouter } from "./routes/materials.js";
import { uploadsRouter } from "./routes/uploads.js";
import { classAttendanceRouter } from "./routes/classAttendance.js";
import { attendanceRecordsRouter } from "./routes/attendanceRecords.js";
import { faceDeviceRouter, faceRouter } from "./routes/face.js";
import { queueRouter } from "./routes/queue.js";
import { materialOverviewRouter } from "./routes/materialOverview.js";
import { studentsRouter } from "./routes/students.js";
import { studentCodesRouter } from "./routes/studentCodes.js";
import { studentAccountsRouter } from "./routes/studentAccounts.js";
import { studentFieldsRouter } from "./routes/studentFields.js";
import { membershipsRouter } from "./routes/memberships.js";
import { classBoardRouter } from "./routes/classBoard.js";
import { noticeBoardRouter, noticesForMeRouter } from "./routes/noticeBoard.js";
import { uiTextReadRouter, uiTextWriteRouter } from "./routes/uiText.js";
import { doubtsRouter } from "./routes/doubts.js";
import { studentPortalRouter } from "./routes/studentPortal.js";
import { packRouter } from "./routes/pack.js";
import { byCodeRouter, libraryRouter } from "./routes/library.js";
import { announce, idsFor, topicsFor } from "../services/live.js";
import { appDir, securityHeaders, serveApp } from "./web.js";
import { driveRouter } from "./routes/drive.js";
import fs from "node:fs";
import path from "node:path";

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
  // Behind a reverse proxy, the per-address limits (card, face) must see the visitor, not the proxy.
  // Set TRUST_PROXY to the number of proxies in front (e.g. 1), never to "true" on an open port.
  const hops = Number(process.env.TRUST_PROXY);
  if (Number.isInteger(hops) && hops > 0) app.set("trust proxy", hops);
  // First, so every request — even one refused by a later layer — is logged with an id.
  app.use(requestLog);
  // The built app, when APP_DIR is set: served from this same address (see http/web.ts).
  const dir = appDir();
  const indexHtml = dir ? fs.readFileSync(path.join(dir, "index.html"), "utf8") : null;
  const drivePath = dir ? path.join(dir, "drive.html") : null;
  const driveHtml = drivePath && fs.existsSync(drivePath) ? fs.readFileSync(drivePath, "utf8") : null;
  // Framework-provided safety: secure HTTP headers (a strict CSP among them) +
  // controlled cross-origin access. CORS_ORIGIN is a comma-separated allowlist;
  // unset means same-origin only, which is what the live server wants.
  // The Google Drive page alone gets its own headers (http/web.ts).
  app.use(securityHeaders(indexHtml, driveHtml));
  const origins = process.env.CORS_ORIGIN?.split(",").map((o) => o.trim()).filter(Boolean);
  app.use(cors({ origin: origins && origins.length ? origins : false, credentials: true, exposedHeaders: ["X-Request-Id"] }));
  app.use(express.json());

  // The read cache clears what a request wrote once more when it ends, after its transactions
  // have committed (cache/index.ts, point 3).
  app.use((_req, res, next) => {
    const scope = currentScope().request;
    if (scope) {
      const settle = () => settleRequest(scope);
      res.once("finish", settle);
      res.once("close", settle);
    }
    next();
  });

  // Every write that went through tells open pages to look again (see http/live.ts).
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      // Note what the write answered with, so a new record's id goes out too.
      let body: unknown;
      const json = res.json.bind(res);
      res.json = (b: unknown) => { body = b; return json(b); };
      res.on("finish", () => {
        if (res.statusCode < 400) announce(topicsFor(req.originalUrl), undefined, idsFor(req.originalUrl, body));
      });
    }
    next();
  });

  app.get("/health", (_req, res) => res.json({ ok: true, service: "college-timetable-backend" }));

  // The page and its files need no sign-in; everything under /api still does.
  if (dir && indexHtml) serveApp(app, dir, indexHtml);

  // Auth router owns its own gate: login is public, the rest authenticate.
  app.use("/api/auth", authRouter);

  // Face attendance computers sign in with their own token, not a session:
  // only sync and sightings live here; other /api/face paths fall through.
  app.use("/api/face", faceDeviceRouter);

  // A phone's waiting marks: no session, each item proves itself by its signature (limited per address and phone).
  app.use("/api/queue", queueRouter);

  // The wording studio's changes: every screen reads them, the sign-in page before anyone signs in.
  app.use("/api/ui-text", uiTextReadRouter);

  // The Drive page's public Google values (client id, API key, app id); never a secret or a token.
  app.use("/api/drive", driveRouter);

  // From here down, a valid session is required.
  app.use(authenticate);
  // The phone's data pack: a student's or a teacher's own, checked in the router (before the fence, which would shut students out).
  app.use("/api/pack", packRouter);
  // Changing the words: checked in the router, before the fence, so the developer can change them while viewing as a student.
  app.use("/api/ui-text", uiTextWriteRouter);
  // A student's sign-in reaches the student area only (deny by default).
  app.use(studentFence);
  // Writes a phone kept while it could not reach the server and sends later: done once, judged on the time they were made.
  app.use(["/api/class-attendance", "/api/doubts", "/api/messages", "/api/class-board", "/api/student/doubts"], madeAt, idempotent);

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
  // Students ask their teachers doubts; the teacher answers here (a teacher account is checked in the service).
  app.use("/api/doubts", requirePermission("doubts.answer"), doubtsRouter);
  // An upload the phone app kept while the college was away comes again with its Idempotency-Key: stored once.
  app.use("/api/materials", requirePermission("material.manage"), idempotent, materialsRouter);
  // A file for a post (homework or material), checked and kept for its sender until the post takes it.
  app.use("/api/uploads", requireAnyPermission("homework.post", "material.manage"), idempotent, uploadsRouter);
  // Students in each class: the service lets a teacher reach only the classes they took.
  app.use("/api/class-attendance", classAttendanceRouter);
  // Every teacher's arrivals and every class register, read only, for the office.
  app.use("/api/attendance-records", requirePermission("attendance.records"), attendanceRecordsRouter);
  app.use("/api/face", faceRouter);
  app.use("/api/material-overview", requirePermission("material.view"), materialOverviewRouter);
  // Homework and class notices: a teacher posts for the classes they teach (checked in the service).
  app.use("/api/class-board", requirePermission("homework.post"), classBoardRouter);
  // The office's notices to the whole college, a stream or a class.
  app.use("/api/notice-board", requirePermission("notices.manage"), noticeBoardRouter);
  // A notice the office sent to one teacher by name, opened from their notification.
  app.use("/api/notices", noticesForMeRouter);
  // A student's own area (the only place a student's sign-in reaches, see studentFence).
  app.use("/api/student", studentPortalRouter);
  // A scanned card opens that student's page: a read, so before the students router's write gate.
  app.use("/api/students/by-code", requirePermission("students.read"), byCodeRouter);
  app.use("/api/students", gate(["students.read", "students.manage"], "students.manage"), studentsRouter);
  // The library desk and library hours (each route checks library.desk or library.hours).
  app.use("/api/library", requireAnyPermission("library.desk", "library.hours"), libraryRouter);
  // The fields kept on every student (settings) and club memberships.
  app.use("/api/student-fields", gate(["students.read", "students.manage", "students.settings"], "students.settings"), studentFieldsRouter);
  // Reads need students.read; asking needs students.manage, deciding students.memberships (checked per route).
  app.use("/api/memberships", membershipsRouter);
  // A student's own card, password and view-as: one student's account at a time.
  app.use("/api/student-accounts", requirePermission("students.accounts"), studentAccountsRouter);
  // Students' signed attendance codes: print, renew a lost card, read one.
  app.use("/api/student-codes", requirePermission("students.accounts"), studentCodesRouter);

  // Administration.
  app.use("/api/users", requirePermission("users.manage"), usersRouter);
  // Account managers read the list to pick someone's role; only roles.manage changes a role.
  app.use("/api/roles", gate(["roles.manage", "users.manage"], "roles.manage"), rolesRouter);
  app.use("/api/permissions", requirePermission("roles.manage"), permissionsRouter);
  app.use("/api/audit", requirePermission("audit.read"), auditRouter);
  // The change history and its 30-day undo; each undo also needs the area's own permissions.
  app.use("/api/history", requirePermission("audit.read"), historyRouter);
  // The live system log. Developer only: `logs.read` can never be given to another role.
  app.use("/api/logs", requirePermission("logs.read"), logsRouter);

  app.use((_req, res) => res.status(404).json({ error: { code: "not_found", message: "No such route" } }));
  app.use(errorHandler);
  return app;
}
