import { Router } from "express";
import {
  createMajor,
  deleteMajor,
  listActiveMajors,
  listManagedMajors,
  updateMajor,
  updateMajorStatus,
} from "../controllers/major.controller.js";
import { requireAdmin, requireAdminWrite } from "../middleware/auth.middleware.js";

export function createMajorRouter() {
  const router = Router();

  router.get("/", listActiveMajors);
  router.get("/manage", ...requireAdmin, listManagedMajors);
  router.post("/", ...requireAdminWrite, createMajor);
  router.patch("/:id", ...requireAdminWrite, updateMajor);
  router.patch("/:id/status", ...requireAdminWrite, updateMajorStatus);
  router.delete("/:id", ...requireAdminWrite, deleteMajor);

  return router;
}
