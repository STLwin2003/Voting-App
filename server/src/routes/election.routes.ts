import { Router } from "express";
import {
  archiveResetSession,
  assignEventCandidates,
  confirmMajorEventImport,
  confirmWinner,
  createEvent,
  createSession,
  createSessionTransitionHandler,
  deleteEvent,
  deleteSession,
  endEvent,
  getControl,
  getSessionResults,
  listEventCandidates,
  listEvents,
  listSessions,
  overrideTieWinner,
  previewMajorEventImport,
  refreshResults,
  startEvent,
  updateEvent,
  uploadMajorEventCsv,
} from "../controllers/election.controller.js";
import {
  getVoterParticipation,
  listVoterCandidates,
  listVoterSessions,
  submitBallot,
} from "../controllers/voter.controller.js";
import {
  requireAdmin,
  requireAdminWrite,
  requireSuperAdmin,
  requireVoter,
} from "../middleware/auth.middleware.js";
import { ballotLimiter } from "../middleware/rate-limit.js";

export function createElectionRouter() {
  const router = Router();

  // Control & events
  router.get("/control", ...requireAdmin, getControl);
  router.get("/events", ...requireAdmin, listEvents);
  router.post("/events/candidates/import/preview", ...requireAdminWrite, uploadMajorEventCsv, previewMajorEventImport);
  router.post("/events", ...requireAdminWrite, createEvent);
  router.patch("/events/:eventId", ...requireAdminWrite, updateEvent);
  router.post("/events/:eventId/start", ...requireAdminWrite, startEvent);
  router.post("/events/:eventId/end", ...requireAdminWrite, endEvent);
  router.delete("/events/:eventId", ...requireAdminWrite, deleteEvent);
  router.get("/events/:eventId/candidates", ...requireAdmin, listEventCandidates);
  router.post("/events/:eventId/candidates/import/confirm", ...requireAdminWrite, confirmMajorEventImport);
  router.put("/events/:eventId/candidates", ...requireAdminWrite, assignEventCandidates);

  // Sessions & lifecycle
  router.get("/sessions", ...requireAdmin, listSessions);
  router.post("/sessions", ...requireAdminWrite, createSession);
  for (const action of ["ready", "start", "pause", "resume", "complete", "cancel"] as const) {
    router.post(
      `/sessions/:sessionId/${action}`,
      ...requireAdminWrite,
      createSessionTransitionHandler(action),
    );
  }
  router.post("/sessions/:sessionId/archive-reset", ...requireSuperAdmin, archiveResetSession);
  router.delete("/sessions/:sessionId", ...requireAdminWrite, deleteSession);

  // Results & tie resolution
  router.post("/sessions/:sessionId/results/refresh", ...requireAdminWrite, refreshResults);
  router.get("/sessions/:sessionId/results", ...requireAdmin, getSessionResults);
  router.post("/sessions/:sessionId/results/:scopeId/confirm", ...requireAdminWrite, confirmWinner);
  router.post("/sessions/:sessionId/results/:scopeId/override-tie", ...requireSuperAdmin, overrideTieWinner);

  // Voter endpoints
  router.get("/voter/sessions", ...requireVoter, listVoterSessions);
  router.get("/voter/sessions/:sessionId/candidates", ...requireVoter, listVoterCandidates);
  router.get("/voter/sessions/:sessionId/participation", ...requireVoter, getVoterParticipation);
  router.post("/voter/sessions/:sessionId/ballots", ...requireVoter, ballotLimiter, submitBallot);

  return router;
}
