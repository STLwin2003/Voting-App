import { Router } from "express";
import { listVotingHistory } from "../controllers/voting-history.controller.js";
import { requireAdmin } from "../middleware/auth.middleware.js";

export function createVotingHistoryRouter() {
  const router = Router();
  router.get("/", ...requireAdmin, listVotingHistory);
  return router;
}
