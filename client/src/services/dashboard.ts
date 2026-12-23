import { config } from "../lib/config";
import { getAccessToken } from "./auth";
import type { DashboardData, DashboardFilters } from "../types/dashboard";

export async function getDashboard(filters: DashboardFilters): Promise<DashboardData> {
  const token = getAccessToken();
  if (!token) throw new Error("Sign in as an administrator to continue");
  const query = new URLSearchParams();
  if (filters.eventId) query.set("event_id", filters.eventId);
  if (filters.sessionId) query.set("session_id", filters.sessionId);
  if (filters.type) query.set("type", filters.type);
  if (filters.category) query.set("category", filters.category);
  const response = await fetch(`${config.apiBaseUrl}/admin/dashboard?${query}`, {
    credentials: "include", headers: { Authorization: `Bearer ${token}` },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new Error(typeof body === "object" && body !== null && "message" in body && typeof body.message === "string"
      ? body.message : "Could not load the dashboard");
  }
  if (!body || typeof body !== "object" || !("summary" in body) || !("sessions" in body) ||
      !("events" in body) || !("leaderboard" in body) || !("votesByMajor" in body) || !("recentActivity" in body)) {
    throw new Error("The server returned an invalid dashboard");
  }
  return body as DashboardData;
}
