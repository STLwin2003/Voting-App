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
import { roundOneResultsRepository } from "./round-one-results.repository.js";
import type { RoundOneResultsRepository } from "./round-one-results.service.js";
import { RoundOneResultsService } from "./round-one-results.service.js";
import { roundOneResultScopeParamsSchema, roundOneResultSessionParamsSchema, roundOneWinnerConfirmSchema } from "./round-one-results.schemas.js";

export interface RoundOneVotingRouterOptions {
  repository?: RoundOneVotingRepository;
  resultsRepository?: RoundOneResultsRepository;
  authRepository?: AuthRepository;
  getConfig?: () => AuthEnvironment;
}

export function createRoundOneVotingRouter(options: RoundOneVotingRouterOptions = {}) {
  const router = Router();
  const authRepo = options.authRepository ?? authRepository;
  const getConfig = options.getConfig ?? parseAuthEnvironment;
  const service = new RoundOneVotingService(options.repository ?? roundOneVotingRepository);
  const resultsService = new RoundOneResultsService(options.resultsRepository ?? roundOneResultsRepository);
  const student = [createAuthenticate(authRepo, getConfig), authorize("STUDENT")];
  const admin = [createAuthenticate(authRepo, getConfig), authorize("ADMIN", "SUPER_ADMIN")];

  router.get("/sessions/:sessionId/results", ...admin, async (request, response) => {
    const parsed = roundOneResultSessionParamsSchema.safeParse({ sessionId: request.params.sessionId });
    if (!parsed.success) throw new HttpError(400, "Session ID must be a UUID");
    const results = await resultsService.get(parsed.data.sessionId);
    response.status(200).json({ success: true, results });
  });

  router.post("/sessions/:sessionId/results/refresh", ...admin, async (request, response) => {
    const parsed = roundOneResultSessionParamsSchema.safeParse({ sessionId: request.params.sessionId });
    if (!parsed.success) throw new HttpError(400, "Session ID must be a UUID");
    const results = await resultsService.refresh(parsed.data.sessionId);
    response.status(200).json({ success: true, results });
  });

  router.post("/sessions/:sessionId/majors/:majorId/results/:category/confirm", ...admin, async (request, response) => {
    const parsedParams = roundOneResultScopeParamsSchema.safeParse(request.params);
    if (!parsedParams.success) throw new HttpError(400, "Session, major, or category is invalid");
    const parsedBody = roundOneWinnerConfirmSchema.safeParse(request.body);
    if (!parsedBody.success) throw new HttpError(400, "Contestant ID must be a UUID");
    const winner = await resultsService.confirm({
      ...parsedParams.data,
      ...parsedBody.data,
      actorId: request.authUser!.id,
    });
    response.status(200).json({ success: true, winner });
  });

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
