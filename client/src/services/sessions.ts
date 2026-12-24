import { config } from "../lib/config";
import { getAccessToken } from "./auth";
import type { SessionEvent, SessionInput, SessionPage, VotingSession } from "../types/sessions";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSession(value: unknown): value is VotingSession {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.eventId === "string" &&
    typeof value.eventName === "string" &&
    typeof value.name === "string" &&
    (value.type === "ROUND_1" || value.type === "ROUND_2" || value.type === "TIE_BREAK" || value.type === "ROUND_2_RUNOFF") &&
    typeof value.durationSeconds === "number" &&
    ["DRAFT", "READY", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED"].includes(String(value.status)) &&
    typeof value.remainingMs === "number" &&
    (value.deadlineAt === null || typeof value.deadlineAt === "string") &&
    (value.startedAt === null || typeof value.startedAt === "string") &&
    (value.pausedAt === null || typeof value.pausedAt === "string") &&
    (value.completedAt === null || typeof value.completedAt === "string") &&
    (value.cancelledAt === null || typeof value.cancelledAt === "string") &&
    typeof value.createdAt === "string" && typeof value.updatedAt === "string" &&
    (value.sourceRoundOneSessionId === null || typeof value.sourceRoundOneSessionId === "string") &&
    (value.sourceRoundOneSessionName === null || typeof value.sourceRoundOneSessionName === "string") &&
    (value.roundTwoStartIssue === null || typeof value.roundTwoStartIssue === "string");
}

async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const token = getAccessToken();
  if (!token) throw new Error("Sign in with an administrator account to continue");
  const response = await fetch(`${config.apiBaseUrl}${path}`, {
    ...init,
    credentials: "include",
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new Error(isRecord(body) && typeof body.message === "string"
      ? body.message
      : "The request could not be completed");
  }
  return body;
}

function sessionFromBody(body: unknown): VotingSession {
  if (!isRecord(body) || !isSession(body.session)) {
    throw new Error("The server returned an invalid session");
  }
  return body.session;
}

export async function listSessionEvents(): Promise<SessionEvent[]> {
  const body = await request("/sessions/events");
  if (!isRecord(body) || !Array.isArray(body.events) || !body.events.every((event) =>
    isRecord(event) && typeof event.id === "string" && typeof event.name === "string" && typeof event.status === "string")) {
    throw new Error("The server returned invalid event options");
  }
  return body.events as SessionEvent[];
}

export async function listSessions(input: {
  page: number;
  pageSize: number;
  search: string;
  type: SessionTypeFilter;
  status: SessionStatusFilter;
  eventId?: string;
}): Promise<SessionPage> {
  const query = new URLSearchParams({
    page: String(input.page),
    page_size: String(input.pageSize),
    search: input.search,
    type: input.type,
    status: input.status,
  });
  if (input.eventId) query.set("event_id", input.eventId);
  const body = await request(`/sessions?${query.toString()}`);
  if (!isRecord(body) || !Array.isArray(body.sessions) || !body.sessions.every(isSession) ||
      !isRecord(body.pagination) || typeof body.pagination.page !== "number" ||
      typeof body.pagination.pageSize !== "number" || typeof body.pagination.total !== "number" ||
      typeof body.pagination.totalPages !== "number") {
    throw new Error("The server returned an invalid session list");
  }
  return { sessions: body.sessions, pagination: body.pagination as SessionPage["pagination"] };
}

export type SessionTypeFilter = "all" | "ROUND_1" | "ROUND_2" | "TIE_BREAK" | "ROUND_2_RUNOFF";
export type SessionStatusFilter = "all" | "DRAFT" | "READY" | "RUNNING" | "PAUSED" | "COMPLETED" | "CANCELLED";

export async function getSession(id: string): Promise<VotingSession> {
  return sessionFromBody(await request(`/sessions/${encodeURIComponent(id)}`));
}

export async function createSession(input: SessionInput): Promise<VotingSession> {
  return sessionFromBody(await request("/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }));
}

export async function updateSession(id: string, input: SessionInput): Promise<VotingSession> {
  return sessionFromBody(await request(`/sessions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }));
}

export async function runSessionAction(id: string, action: "ready" | "start" | "pause" | "resume" | "complete" | "cancel") {
  return sessionFromBody(await request(`/sessions/${encodeURIComponent(id)}/${action}`, { method: "POST" }));
}
