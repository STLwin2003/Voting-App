import { Router } from "express";
import {
  confirmContestantImport,
  createContestant,
  deleteContestant,
  listContestants,
  previewContestantImport,
  updateContestant,
  uploadContestantCsv,
} from "../controllers/contestant.controller.js";
import { requireAdmin, requireAdminWrite } from "../middleware/auth.middleware.js";

export function createContestantRouter() {
  const router = Router();

  router.get("/", ...requireAdmin, listContestants);
  router.post("/", ...requireAdminWrite, createContestant);
  router.patch("/:id", ...requireAdminWrite, updateContestant);
  router.delete("/:id", ...requireAdminWrite, deleteContestant);
  router.post("/import/preview", ...requireAdminWrite, uploadContestantCsv, previewContestantImport);
  router.post("/import/confirm", ...requireAdminWrite, confirmContestantImport);

  return router;
}
