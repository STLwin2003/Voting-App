import { Router } from "express";
import { getSettings, updateSettings } from "../controllers/settings.controller.js";
import { requireAdmin, requireSuperAdmin } from "../middleware/auth.middleware.js";

export function createSettingsRouter() {
  const router = Router();

  router.get("/", ...requireAdmin, getSettings);
  router.patch("/", ...requireSuperAdmin, updateSettings);

  return router;
}
