import type { Express } from "express";
import type { AuthControllerOptions } from "../controllers/auth.controller.js";
import { createAnalyticsRouter, createExportRouter } from "./analytics.routes.js";
import { createAuthRouter } from "./auth.routes.js";
import { createContestantRouter } from "./contestant.routes.js";
import { createDashboardRouter } from "./dashboard.routes.js";
import { createElectionRouter } from "./election.routes.js";
import { createHealthRouter } from "./health.routes.js";
import { createMajorRouter } from "./major.routes.js";
import { createSettingsRouter } from "./settings.routes.js";
import { createStudentRosterRouter } from "./student-roster.routes.js";
import { createUserRouter } from "./user.routes.js";
import { createVotingCodeRouter } from "./voting-code.routes.js";
import { createVotingHistoryRouter } from "./voting-history.routes.js";

export function registerRoutes(app: Express, options: { auth?: AuthControllerOptions } = {}): void {
  app.use("/api/v1/health", createHealthRouter());
  app.use("/api/v1/auth", createAuthRouter(options.auth));
  app.use("/api/v1/majors", createMajorRouter());
  app.use("/api/v1/contestants", createContestantRouter());
  app.use("/api/v1/admin/users", createUserRouter());
  app.use("/api/v1/admin/student-roster", createStudentRosterRouter());
  app.use("/api/v1/admin/voting-codes", createVotingCodeRouter());
  app.use("/api/v1/admin/voting-history", createVotingHistoryRouter());
  app.use("/api/v1/admin/settings", createSettingsRouter());
  app.use("/api/v1/admin/dashboard", createDashboardRouter());
  app.use("/api/v1/admin/analytics", createAnalyticsRouter());
  app.use("/api/v1/admin/exports", createExportRouter());
  app.use("/api/v1/unified", createElectionRouter());
}
