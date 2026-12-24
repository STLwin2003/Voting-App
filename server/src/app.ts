import { randomUUID } from "node:crypto";
import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import type { AuthControllerOptions } from "./controllers/auth.controller.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found.js";
import { apiLimiter } from "./middleware/rate-limit.js";
import { registerRoutes } from "./routes/index.js";

export function createApp(options: { auth?: AuthControllerOptions } = {}): Express {
  const app = express();

  app.set("trust proxy", env.trustProxy);
  app.use((req, res, next) => {
    const incoming = req.headers["x-request-id"];
    const requestId =
      typeof incoming === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(incoming)
        ? incoming
        : randomUUID();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  });
  app.use(helmet());
  app.use(compression());
  app.use(cors({ origin: env.corsOrigins, credentials: true }));
  if (env.nodeEnv !== "test") app.use(morgan("dev"));
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));
  app.use("/api/v1", apiLimiter);

  registerRoutes(app, options);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
