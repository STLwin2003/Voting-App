import { Router } from "express";
import {
  exportResultsCsv,
  exportResultsPdf,
  getAnalyticsOverview,
} from "../controllers/analytics.controller.js";
import { requireAdmin } from "../middleware/auth.middleware.js";

export function createAnalyticsRouter() {
  const router = Router();
  router.get("/overview", ...requireAdmin, getAnalyticsOverview);
  return router;
}

export function createExportRouter() {
  const router = Router();
  router.get("/results.csv", ...requireAdmin, exportResultsCsv);
  router.get("/results.pdf", ...requireAdmin, exportResultsPdf);
  return router;
}
