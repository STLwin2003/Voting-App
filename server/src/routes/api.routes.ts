import { Router } from "express";
import { checkDatabaseConnection } from "../modules/health/database-health.js";
import {
  createHealthRouter,
  type DatabaseHealthCheck,
} from "../modules/health/health.routes.js";

export function createApiRouter(
  databaseHealthCheck: DatabaseHealthCheck = checkDatabaseConnection,
): ReturnType<typeof Router> {
  const apiRouter = Router();
  apiRouter.use("/health", createHealthRouter(databaseHealthCheck));
  return apiRouter;
}
