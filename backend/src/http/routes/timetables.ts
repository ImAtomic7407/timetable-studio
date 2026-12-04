import { Router, type Request, type Response, type NextFunction } from "express";
import { type PrismaClient } from "@prisma/client";
import { requirePermission, requireAuth } from "../middleware/auth";
import * as timetablesService from "../../services/timetables/service";
import * as generateService from "../../services/timetables/generate";
import * as variationsService from "../../services/timetables/variations";
import { ForbiddenError } from "../../services/errors.js";
import { traced } from "../../log/trace.js";
import { accessFor, assertCanEdit, setEditAccess } from "../../services/timetables/editRights.js";
import {
  editAccessSchema,
  createTimetableSchema,
  updateTimetableMetaSchema,
  patchCellsSchema,
  patchConfigSchema,
  duplicateTimetableSchema,
  importConfigSchema,
  generateTimetableSchema,
  variationsSchema,
} from "../../validation/timetables";

const {
  listTimetables,
  getPublishedTimetable,
  getTimetableById,
  createTimetable,
  updateTimetableMeta,
  patchCells,
  patchConfig,
  duplicateTimetable,
  importConfig,
  finalizeTimetable,
  reopenTimetable,
  publishTimetable,
  deleteTimetable,
  checkTimetable,
} = traced("timetables", timetablesService);
const { generateTimetable } = traced("generate", generateService);
const { proposeVariations } = traced("variations", variationsService);

/** A whole timetable in a reply, with who may change it as seen by the person asking. */
async function withAccess<T extends { id: string }>(prisma: PrismaClient, t: T, userId: string) {
  const row = await prisma.timetable.findUnique({ where: { id: t.id }, select: { id: true, editAccess: true } });
  return { ...t, access: row ? (await accessFor(prisma, [row], userId)).get(row.id) : undefined };
}

export function createTimetablesRouter(prisma: PrismaClient): Router {
  const router = Router();

  // GET /api/timetables
  router.get("/", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = requireAuth(req);
      const canReadDrafts = auth.permissions.has("timetable.read");
      const result = await listTimetables(prisma, canReadDrafts);
      const access = await accessFor(prisma, result, auth.user.id);
      res.json(result.map(({ editAccess: _e, ...t }) => ({ ...t, access: access.get(t.id) })));
    } catch (err) {
      next(err);
    }
  });

  // GET /api/timetables/published
  router.get("/published", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const timetable = await getPublishedTimetable(prisma);
      res.json(timetable);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/timetables/:id
  router.get("/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = requireAuth(req);
      const canReadDrafts = auth.permissions.has("timetable.read");
      const timetable = await getTimetableById(prisma, req.params.id as string, canReadDrafts);
      res.json(await withAccess(prisma, timetable, auth.user.id));
    } catch (err) {
      next(err);
    }
  });

  // PUT /api/timetables/:id/access — developer only: who may change this draft.
  router.put("/:id/access", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = editAccessSchema.parse(req.body);
      res.json(await setEditAccess(req.params.id as string, body, requireAuth(req).user.id, prisma));
    } catch (err) {
      next(err);
    }
  });

  // GET /api/timetables/:id/check
  router.get("/:id/check", requirePermission("timetable.read"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await checkTimetable(prisma, req.params.id as string);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/timetables/:id/generations
  router.get("/:id/generations", requirePermission("timetable.read"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const runs = await prisma.generationRun.findMany({
        where: { timetableId: req.params.id as string },
        orderBy: { startedAt: "desc" },
        take: 20,
        select: {
          id: true,
          timetableId: true,
          status: true,
          error: true,
          startedById: true,
          startedAt: true,
          finishedAt: true,
        },
      });
      res.json(runs);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/timetables
  router.post("/", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createTimetableSchema.parse(req.body);
      const user = requireAuth(req).user;
      const created = await createTimetable(prisma, user, body);
      res.status(201).json(await withAccess(prisma, created, user.id));
    } catch (err) {
      next(err);
    }
  });

  // PATCH /api/timetables/:id
  router.patch("/:id", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = updateTimetableMetaSchema.parse(req.body);
      const user = requireAuth(req).user;
      const updated = await updateTimetableMeta(prisma, req.params.id as string, user, body);
      res.json(await withAccess(prisma, updated, requireAuth(req).user.id));
    } catch (err) {
      next(err);
    }
  });

  // PATCH /api/timetables/:id/cells
  router.patch("/:id/cells", requirePermission("grid.edit"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = patchCellsSchema.parse(req.body);
      const user = requireAuth(req).user;
      const result = await patchCells(prisma, req.params.id as string, user, body.version, body.changes);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // PATCH /api/timetables/:id/config
  router.patch("/:id/config", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = patchConfigSchema.parse(req.body);
      const auth = requireAuth(req);

      if (body.config.rules && !auth.permissions.has("rules.manage")) {
        throw new ForbiddenError("Changing rule weights needs the rules permission");
      }

      const result = await patchConfig(prisma, req.params.id as string, auth.user, body.version, body.config);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/timetables/:id/duplicate
  router.post("/:id/duplicate", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = duplicateTimetableSchema.parse(req.body);
      const user = requireAuth(req).user;
      const duplicated = await duplicateTimetable(prisma, req.params.id as string, user, body.name);
      res.status(201).json(await withAccess(prisma, duplicated, user.id));
    } catch (err) {
      next(err);
    }
  });

  // POST /api/timetables/:id/import-config
  router.post("/:id/import-config", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = importConfigSchema.parse(req.body);
      const auth = requireAuth(req);
      const updated = await importConfig(prisma, req.params.id as string, body.sourceId, auth.user, { mayChangeRules: auth.permissions.has("rules.manage") });
      res.json(await withAccess(prisma, updated, requireAuth(req).user.id));
    } catch (err) {
      next(err);
    }
  });

  // POST /api/timetables/:id/finalize
  router.post("/:id/finalize", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = requireAuth(req).user;
      const finalized = await finalizeTimetable(prisma, req.params.id as string, user);
      res.json(await withAccess(prisma, finalized, user.id));
    } catch (err) {
      next(err);
    }
  });

  // POST /api/timetables/:id/reopen
  router.post("/:id/reopen", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = requireAuth(req).user;
      const reopened = await reopenTimetable(prisma, req.params.id as string, user);
      res.json(await withAccess(prisma, reopened, user.id));
    } catch (err) {
      next(err);
    }
  });

  // POST /api/timetables/:id/publish
  router.post("/:id/publish", requirePermission("timetable.publish"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = requireAuth(req).user;
      const published = await publishTimetable(prisma, req.params.id as string, user);
      res.json(await withAccess(prisma, published, user.id));
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/timetables/:id
  router.delete("/:id", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = requireAuth(req).user;
      await deleteTimetable(prisma, req.params.id as string, user);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  // POST /api/timetables/:id/generate
  router.post("/:id/generate", requirePermission("timetable.manage"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = generateTimetableSchema.parse(req.body);
      const user = requireAuth(req).user;
      const result = await generateTimetable(prisma, req.params.id as string, user, body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/timetables/:id/variations — proposals only; nothing is saved here.
  router.post("/:id/variations", requirePermission("grid.edit"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = variationsSchema.parse(req.body);
      await assertCanEdit(prisma, req.params.id as string, requireAuth(req).user.id);
      const result = await proposeVariations(prisma, req.params.id as string, body as any);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
