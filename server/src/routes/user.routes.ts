import { Router } from "express";
import {
  createUser,
  deleteUser,
  getUser,
  listUsers,
  resetUserPassword,
  updateUser,
} from "../controllers/user.controller.js";
import { requireAdmin, requireAdminWrite } from "../middleware/auth.middleware.js";

export function createUserRouter() {
  const router = Router();

  router.get("/", ...requireAdmin, listUsers);
  router.get("/:id", ...requireAdmin, getUser);
  router.post("/", ...requireAdminWrite, createUser);
  router.patch("/:id", ...requireAdminWrite, updateUser);
  router.post("/:id/reset-password", ...requireAdminWrite, resetUserPassword);
  router.delete("/:id", ...requireAdminWrite, deleteUser);

  return router;
}
