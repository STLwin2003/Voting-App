import { Router } from "express";
import type { AuthEnvironment } from "../../../config/env.js";
import { parseAuthEnvironment } from "../../../config/env.js";
import { createAuthenticate } from "../../../middleware/authenticate.js";
import { authorize } from "../../../middleware/authorize.js";
import type { AuthRepository } from "../../auth/auth.types.js";
import { authRepository } from "../../auth/auth.repository.js";
import { HttpError } from "../../../utils/http-error.js";
import { tieBreakRepository, TieBreakError } from "./tie-break.repository.js";
import { z } from "zod";

export interface TieBreakRouterOptions {
  repository?: typeof tieBreakRepository;
  authRepository?: AuthRepository;
  getConfig?: () => AuthEnvironment;
}

const sessionId = z.string().uuid();
const scopeId = z.string().uuid();
const createSchema = z.object({ scopeId, name: z.string().trim().min(1).max(255), durationSeconds: z.number().int().min(1).max(43200) }).strict();
const confirmSchema = z.object({ contestantId: z.string().uuid() }).strict();
const ballotSchema = z.object({ contestantId: z.string().uuid() }).strict();

export function createTieBreakRouter(options: TieBreakRouterOptions = {}) {
  const router = Router();
  const repo = options.repository ?? tieBreakRepository;
  const auth = options.authRepository ?? authRepository;
  const config = options.getConfig ?? parseAuthEnvironment;
  const student = [createAuthenticate(auth, config), authorize("STUDENT")];
  const admin = [createAuthenticate(auth, config), authorize("ADMIN", "SUPER_ADMIN")];
  const invoke = async <T>(operation: () => Promise<T>): Promise<T> => {
    try { return await operation(); } catch (error) {
      if (error instanceof TieBreakError) throw new HttpError(error.status, error.message);
      throw error;
    }
  };

  router.get("/sessions", ...student, async (_req, res) => res.json({ success: true, sessions: await invoke(() => repo.listStudentSessions()) }));
  router.get("/sessions/:sessionId/finalists", ...student, async (req, res) => {
    const parsed = sessionId.safeParse(req.params.sessionId);
    if (!parsed.success) throw new HttpError(400, "Session ID must be a UUID");
    res.json({ success: true, finalists: await invoke(() => repo.finalists(parsed.data)) });
  });
  router.get("/sessions/:sessionId/participation", ...student, async (req, res) => {
    const parsed = sessionId.safeParse(req.params.sessionId);
    if (!parsed.success) throw new HttpError(400, "Session ID must be a UUID");
    res.json({ success: true, ...await invoke(() => repo.participation(parsed.data, req.authUser!.id)) });
  });
  router.post("/sessions/:sessionId/ballots", ...student, async (req, res) => {
    const id = sessionId.safeParse(req.params.sessionId); const body = ballotSchema.safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, "A session ID and contestant ID must be valid UUIDs");
    res.status(201).json({ success: true, ballot: await invoke(() => repo.submit({ sessionId: id.data, contestantId: body.data.contestantId, voterId: req.authUser!.id })) });
  });

  router.get("/admin/scopes", ...admin, async (_req, res) => res.json({ success: true, scopes: await invoke(() => repo.listUnresolved()) }));
  router.get("/admin/scopes/:scopeId", ...admin, async (req, res) => {
    const id = scopeId.safeParse(req.params.scopeId); if (!id.success) throw new HttpError(400, "Scope ID must be a UUID");
    res.json({ success: true, chain: await invoke(() => repo.getAdminChain(id.data)) });
  });
  router.post("/admin/sessions", ...admin, async (req, res) => {
    const body = createSchema.safeParse(req.body); if (!body.success) throw new HttpError(400, "Tie-break session details are invalid");
    res.status(201).json({ success: true, session: await invoke(() => repo.create(body.data)) });
  });
  router.post("/admin/sessions/:sessionId/results/refresh", ...admin, async (req, res) => {
    const id = sessionId.safeParse(req.params.sessionId); if (!id.success) throw new HttpError(400, "Session ID must be a UUID");
    res.json({ success: true, result: await invoke(() => repo.refresh(id.data)) });
  });
  router.post("/admin/scopes/:scopeId/confirm", ...admin, async (req, res) => {
    const id = scopeId.safeParse(req.params.scopeId); const body = confirmSchema.safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, "Scope and contestant IDs must be valid UUIDs");
    res.json({ success: true, winner: await invoke(() => repo.confirm({ scopeId: id.data, contestantId: body.data.contestantId, actorId: req.authUser!.id })) });
  });
  return router;
}
