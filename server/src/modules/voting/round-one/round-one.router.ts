import { Router } from "express";
import type { AuthEnvironment } from "../../../config/env.js";
import { parseAuthEnvironment } from "../../../config/env.js";
import { createAuthenticate } from "../../../middleware/authenticate.js";
import { authorize } from "../../../middleware/authorize.js";
import type { AuthRepository } from "../../auth/auth.types.js";
import { authRepository } from "../../auth/auth.repository.js";
import { HttpError } from "../../../utils/http-error.js";
import { roundOneVotingRepository } from "./round-one.repository.js";
import type { RoundOneVotingRepository } from "./round-one.service.js";
import { RoundOneVotingService } from "./round-one.service.js";
import { roundOneBallotSchema, roundOneSessionIdSchema } from "./round-one.schemas.js";

export interface RoundOneVotingRouterOptions {
  repository?: RoundOneVotingRepository;
  authRepository?: AuthRepository;
  getConfig?: () => AuthEnvironment;
}

export function createRoundOneVotingRouter(options: RoundOneVotingRouterOptions = {}) {
  const router = Router();
  const authRepo = options.authRepository ?? authRepository;
  const getConfig = options.getConfig ?? parseAuthEnvironment;
  const service = new RoundOneVotingService(options.repository ?? roundOneVotingRepository);
  const student = [createAuthenticate(authRepo, getConfig), authorize("STUDENT")];

  router.get("/sessions", ...student, async (request, response) => {
    const sessions = await service.listSessions(request.authUser!.id);
    response.status(200).json({ success: true, sessions });
  });

  router.get("/sessions/:sessionId/progress", ...student, async (request, response) => {
    const parsed = roundOneSessionIdSchema.safeParse({ sessionId: request.params.sessionId });
    if (!parsed.success) throw new HttpError(400, "Session ID must be a UUID");
    const progress = await service.getProgress(request.authUser!.id, parsed.data.sessionId);
    response.status(200).json({ success: true, progress });
  });

  router.get("/sessions/:sessionId/majors/:majorId/contestants", ...student, async (request, response) => {
    const parsed = roundOneSessionIdSchema.extend({ majorId: roundOneSessionIdSchema.shape.sessionId }).safeParse({
      sessionId: request.params.sessionId,
      majorId: request.params.majorId,
    });
    if (!parsed.success) throw new HttpError(400, "Session and major IDs must be UUIDs");
    const contestants = await service.listContestants(request.authUser!.id, parsed.data.sessionId, parsed.data.majorId);
    response.status(200).json({ success: true, contestants });
  });

  router.post("/sessions/:sessionId/majors/:majorId/ballots", ...student, async (request, response) => {
    const parsedIds = roundOneSessionIdSchema.extend({ majorId: roundOneSessionIdSchema.shape.sessionId }).safeParse({
      sessionId: request.params.sessionId,
      majorId: request.params.majorId,
    });
    if (!parsedIds.success) throw new HttpError(400, "Session and major IDs must be UUIDs");
    const parsed = roundOneBallotSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "KING and QUEEN Bib Numbers are required");
    const ballot = await service.submitBallot({ voterId: request.authUser!.id, ...parsedIds.data, ...parsed.data });
    response.status(201).json({ success: true, ballot });
  });
  return router;
}
