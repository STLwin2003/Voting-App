import { Router } from "express";
import { checkDatabaseConnection } from "../modules/health/database-health.js";
import {
  createHealthRouter,
  type DatabaseHealthCheck,
} from "../modules/health/health.routes.js";
import { createAuthRouter, type AuthRouterOptions } from "../modules/auth/auth.router.js";
import {
  createMajorsRouter,
  type MajorsRouterOptions,
} from "../modules/majors/majors.router.js";
import {
  createContestantsRouter,
  type ContestantsRouterOptions,
} from "../modules/contestants/contestants.router.js";
import {
  createSessionsRouter,
  type SessionsRouterOptions,
} from "../modules/sessions/sessions.router.js";

export function createApiRouter(
  databaseHealthCheck: DatabaseHealthCheck = checkDatabaseConnection,
  authOptions: AuthRouterOptions = {},
  majorsOptions: MajorsRouterOptions = {},
  contestantsOptions: ContestantsRouterOptions = {},
  sessionsOptions: SessionsRouterOptions = {},
): ReturnType<typeof Router> {
  const apiRouter = Router();
  apiRouter.use("/health", createHealthRouter(databaseHealthCheck));
  apiRouter.use("/auth", createAuthRouter(authOptions));
  apiRouter.use(
    "/majors",
    createMajorsRouter({
      ...(authOptions.repository ? { authRepository: authOptions.repository } : {}),
      ...(authOptions.getConfig ? { getConfig: authOptions.getConfig } : {}),
      ...majorsOptions,
    }),
  );
  apiRouter.use(
    "/contestants",
    createContestantsRouter({
      ...(authOptions.repository ? { authRepository: authOptions.repository } : {}),
      ...(authOptions.getConfig ? { getConfig: authOptions.getConfig } : {}),
      ...contestantsOptions,
    }),
  );
  apiRouter.use(
    "/sessions",
    createSessionsRouter({
      ...(authOptions.repository ? { authRepository: authOptions.repository } : {}),
      ...(authOptions.getConfig ? { getConfig: authOptions.getConfig } : {}),
      ...sessionsOptions,
    }),
  );
  return apiRouter;
}
