import type { RequestHandler } from "express";
import { checkMongoHealth } from "../config/mongo.js";

export const getHealth: RequestHandler = async (_req, res) => {
  const db = await checkMongoHealth();
  res.status(db.connected ? 200 : 503).json({
    success: db.connected,
    status: db.connected ? "ok" : "degraded",
    database: "mongodb",
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    ...db,
  });
};
