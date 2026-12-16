import cors from "cors";
import express from "express";
import type { Express } from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found.js";
import { createApiRouter } from "./routes/api.routes.js";
import type { DatabaseHealthCheck } from "./modules/health/health.routes.js";

export function createApp(
  options: { databaseHealthCheck?: DatabaseHealthCheck } = {},
): Express {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins }));
  if (env.nodeEnv !== "test") app.use(morgan("dev"));
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use("/api/v1", createApiRouter(options.databaseHealthCheck));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
