import type { RequestHandler } from "express";
import { buildDashboardSnapshot } from "../services/analytics.service.js";

export const getDashboard: RequestHandler = async (req, res) => {
  const eventId = typeof req.query.event_id === "string" && req.query.event_id ? req.query.event_id : undefined;
  const sessionId = typeof req.query.session_id === "string" && req.query.session_id ? req.query.session_id : undefined;
  const category =
    req.query.category === "KING" || req.query.category === "QUEEN"
      ? req.query.category
      : undefined;
  const snap = await buildDashboardSnapshot({
    ...(eventId ? { eventId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(category ? { category } : {}),
  });
  res.json({
    serverTime: new Date().toISOString(),
    events: snap.events.map(({ id, name }) => ({ id, name })),
    sessions: snap.sessions,
    selectedSession: snap.selectedSession,
    activeSession: snap.activeSession,
    summary: snap.summary,
    votesByMajor: snap.votesByMajor,
    leaderboard: snap.leaderboard,
    recentActivity: snap.recentActivity,
  });
};
