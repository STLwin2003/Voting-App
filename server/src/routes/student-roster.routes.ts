import { Router } from "express";
import {
  confirmStudentRosterImport,
  deleteStudentRosterRecord,
  listStudentRoster,
  previewStudentRosterImport,
  updateStudentRosterStatus,
  uploadStudentRosterCsv,
} from "../controllers/student-roster.controller.js";
import { requireAdmin, requireSuperAdmin } from "../middleware/auth.middleware.js";

export function createStudentRosterRouter() {
  const router = Router();

  router.get("/", ...requireAdmin, listStudentRoster);
  router.post(
    "/import/preview",
    ...requireSuperAdmin,
    uploadStudentRosterCsv,
    previewStudentRosterImport,
  );
  router.post("/import/confirm", ...requireSuperAdmin, confirmStudentRosterImport);
  router.patch("/:id/status", ...requireSuperAdmin, updateStudentRosterStatus);
  router.delete("/:id", ...requireSuperAdmin, deleteStudentRosterRecord);

  return router;
}
