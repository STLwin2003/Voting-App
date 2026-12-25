import { Router } from "express";
import {
  confirmTeacherImport,
  createUser,
  deleteUser,
  getUser,
  listUsers,
  previewTeacherImport,
  resetUserPassword,
  updateUser,
  uploadTeacherCsv,
} from "../controllers/user.controller.js";
import { requireAdmin, requireAdminWrite } from "../middleware/auth.middleware.js";

export function createUserRouter() {
  const router = Router();

  router.get("/", ...requireAdmin, listUsers);
  router.post("/teachers/import/preview", ...requireAdminWrite, uploadTeacherCsv, previewTeacherImport);
  router.post("/teachers/import/confirm", ...requireAdminWrite, confirmTeacherImport);
  router.get("/:id", ...requireAdmin, getUser);
  router.post("/", ...requireAdminWrite, createUser);
  router.patch("/:id", ...requireAdminWrite, updateUser);
  router.post("/:id/reset-password", ...requireAdminWrite, resetUserPassword);
  router.delete("/:id", ...requireAdminWrite, deleteUser);

  return router;
}
