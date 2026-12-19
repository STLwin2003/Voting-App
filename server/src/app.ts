import cors from "cors";
import cookieParser from "cookie-parser";
import express from "express";
import type { Express } from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found.js";
import { createApiRouter } from "./routes/api.routes.js";
import type { DatabaseHealthCheck } from "./modules/health/health.routes.js";
import type { AuthRouterOptions } from "./modules/auth/auth.router.js";
import type { MajorsRouterOptions } from "./modules/majors/majors.router.js";
import type { ContestantsRouterOptions } from "./modules/contestants/contestants.router.js";
import type { SessionsRouterOptions } from "./modules/sessions/sessions.router.js";
import type { RoundOneVotingRouterOptions } from "./modules/voting/round-one/round-one.router.js";
import type { RoundTwoVotingRouterOptions } from "./modules/voting/round-two/round-two.router.js";
import type { TieBreakRouterOptions } from "./modules/voting/tie-break/tie-break.router.js";

export function createApp(
  options: {
    databaseHealthCheck?: DatabaseHealthCheck;
    auth?: AuthRouterOptions;
    majors?: MajorsRouterOptions;
    contestants?: ContestantsRouterOptions;
    sessions?: SessionsRouterOptions;
    roundOneVoting?: RoundOneVotingRouterOptions;
    roundTwoVoting?: RoundTwoVotingRouterOptions;
    tieBreak?: TieBreakRouterOptions;
  } = {},
): Express {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins, credentials: true }));
  if (env.nodeEnv !== "test") app.use(morgan("dev"));
  app.use(cookieParser());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(
    "/api/v1",
    createApiRouter(
      options.databaseHealthCheck,
      options.auth,
      options.majors,
      options.contestants,
      options.sessions,
      options.roundOneVoting,
      options.roundTwoVoting,
      options.tieBreak,
    ),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
