import { Router } from "express";
import { getDashboard } from "../controllers/dashboard.controller.js";
import { requireAdmin } from "../middleware/auth.middleware.js";

export function createDashboardRouter() {
  const router = Router();
  router.get("/", ...requireAdmin, getDashboard);
  return router;
}
