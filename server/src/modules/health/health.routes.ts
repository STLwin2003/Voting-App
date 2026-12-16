import { Router } from "express";

export type DatabaseHealthCheck = () => Promise<void>;

export function createHealthRouter(
  databaseHealthCheck: DatabaseHealthCheck,
): ReturnType<typeof Router> {
  const healthRouter = Router();

  healthRouter.get("/", (_request, response) => {
    response.status(200).json({
      success: true,
      message: "Voting system API is running",
      timestamp: new Date().toISOString(),
    });
  });

  healthRouter.get("/db", async (_request, response) => {
    try {
      await databaseHealthCheck();
      response.status(200).json({ success: true, database: "connected" });
    } catch {
      response.status(503).json({
        success: false,
        database: "unavailable",
        message: "Database connection unavailable",
      });
    }
  });

  return healthRouter;
}
