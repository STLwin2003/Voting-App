import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import type { AuthControllerOptions } from "./controllers/auth.controller.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found.js";
import { registerRoutes } from "./routes/index.js";

export function createApp(options: { auth?: AuthControllerOptions } = {}): Express {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins, credentials: true }));
  if (env.nodeEnv !== "test") app.use(morgan("dev"));
  app.use(cookieParser());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  registerRoutes(app, options);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
