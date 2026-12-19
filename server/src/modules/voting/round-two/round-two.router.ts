import { Router } from "express";
import type { AuthEnvironment } from "../../../config/env.js";
import { parseAuthEnvironment } from "../../../config/env.js";
import { createAuthenticate } from "../../../middleware/authenticate.js";
import { authorize } from "../../../middleware/authorize.js";
import type { AuthRepository } from "../../auth/auth.types.js";
import { authRepository } from "../../auth/auth.repository.js";
import { HttpError } from "../../../utils/http-error.js";
import { roundTwoSessionIdSchema } from "./round-two.schemas.js";
import { roundTwoVotingRepository } from "./round-two.repository.js";
import type { RoundTwoVotingRepository } from "./round-two.service.js";
import { RoundTwoVotingService } from "./round-two.service.js";

export interface RoundTwoVotingRouterOptions {
  repository?: RoundTwoVotingRepository;
  authRepository?: AuthRepository;
  getConfig?: () => AuthEnvironment;
}

export function createRoundTwoVotingRouter(options: RoundTwoVotingRouterOptions = {}) {
  const router = Router();
  const authRepo = options.authRepository ?? authRepository;
  const getConfig = options.getConfig ?? parseAuthEnvironment;
  const service = new RoundTwoVotingService(options.repository ?? roundTwoVotingRepository);
  const student = [createAuthenticate(authRepo, getConfig), authorize("STUDENT")];

  router.get("/sessions", ...student, async (_request, response) => {
    const sessions = await service.listSessions();
    response.status(200).json({ success: true, sessions });
  });

  router.get("/sessions/:sessionId/finalists", ...student, async (request, response) => {
    const parsed = roundTwoSessionIdSchema.safeParse({ sessionId: request.params.sessionId });
    if (!parsed.success) throw new HttpError(400, "Session ID must be a UUID");
    const finalists = await service.listFinalists(parsed.data.sessionId);
    response.status(200).json({ success: true, finalists });
  });

  router.get("/sessions/:sessionId/participation", ...student, async (request, response) => {
    const parsed = roundTwoSessionIdSchema.safeParse({ sessionId: request.params.sessionId });
    if (!parsed.success) throw new HttpError(400, "Session ID must be a UUID");
    const participation = await service.getParticipation(parsed.data.sessionId, request.authUser!.id);
    response.status(200).json({ success: true, ...participation });
  });

  return router;
}
