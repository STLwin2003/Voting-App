import { Router } from "express";
import { checkDatabaseConnection } from "../modules/health/database-health.js";
import {
  createHealthRouter,
  type DatabaseHealthCheck,
} from "../modules/health/health.routes.js";
import { createAuthRouter, type AuthRouterOptions } from "../modules/auth/auth.router.js";
import { createMajorsRouter } from "../modules/majors/majors.router.js";

export function createApiRouter(
  databaseHealthCheck: DatabaseHealthCheck = checkDatabaseConnection,
  authOptions: AuthRouterOptions = {},
): ReturnType<typeof Router> {
  const apiRouter = Router();
  apiRouter.use("/health", createHealthRouter(databaseHealthCheck));
  apiRouter.use("/auth", createAuthRouter(authOptions));
  apiRouter.use("/majors", createMajorsRouter(authOptions.repository));
  return apiRouter;
}
