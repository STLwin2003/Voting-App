import { config } from "../lib/config";
import { getAccessToken } from "./auth";
import type {
  RoundTwoBallotReceipt,
  RoundTwoFinalistGroup,
  RoundTwoSession,
} from "../types/round-two-voting";

export class RoundTwoApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "RoundTwoApiError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isValidDate(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function safeMessageForStatus(status: number): string {
  switch (status) {
    case 400: return "The ballot request was invalid. Review your selections and try again.";
    case 401: return "Your sign-in has expired or your account is inactive. Sign in again to continue.";
    case 403: return "This voting page is available to active students only.";
    case 404: return "The selected session or finalist is no longer available.";
    case 409: return "The session or ballot status changed. Refreshing the latest status.";
    default: return "The request could not be completed. Please try again.";
  }
}

async function request(path: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  const token = getAccessToken();
  if (!token) throw new RoundTwoApiError(401, safeMessageForStatus(401));

  let response: Response;
  try {
    response = await fetch(`${config.apiBaseUrl}/voting/round-2${path}`, {
      ...init,
      credentials: "include",
      headers: { Authorization: `Bearer ${token}`, ...init.headers },
    });
  } catch {
    throw new RoundTwoApiError(0, "A network error prevented the request. Check your connection and retry.");
  }

  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new RoundTwoApiError(response.status, safeMessageForStatus(response.status));
  return { status: response.status, body };
}

export async function listRoundTwoSessions(): Promise<RoundTwoSession[]> {
  const { body } = await request("/sessions");
  if (!isRecord(body) || body.success !== true || !Array.isArray(body.sessions) || !body.sessions.every((item) =>
    isRecord(item) && isUuid(item.id) && typeof item.name === "string" &&
    isUuid(item.eventId) && typeof item.eventName === "string" && isValidDate(item.deadlineAt),
  )) {
    throw new Error("The server returned invalid Round 2 sessions.");
  }
  return body.sessions as RoundTwoSession[];
}

export async function getRoundTwoFinalists(sessionId: string): Promise<RoundTwoFinalistGroup[]> {
  const { body } = await request(`/sessions/${encodeURIComponent(sessionId)}/finalists`);
  if (!isRecord(body) || body.success !== true || !Array.isArray(body.finalists) || !body.finalists.every((group) =>
    isRecord(group) && isRecord(group.major) && isUuid(group.major.id) &&
    typeof group.major.name === "string" && Array.isArray(group.candidates) &&
    group.candidates.every((candidate) =>
      isRecord(candidate) && isUuid(candidate.contestantId) &&
      typeof candidate.bibNumber === "string" && typeof candidate.name === "string" &&
      (candidate.category === "KING" || candidate.category === "QUEEN"),
    ),
  )) {
    throw new Error("The server returned invalid Round 2 finalists.");
  }
  return body.finalists as RoundTwoFinalistGroup[];
}

export async function getRoundTwoParticipation(sessionId: string): Promise<{ submitted: boolean }> {
  const { body } = await request(`/sessions/${encodeURIComponent(sessionId)}/participation`);
  if (!isRecord(body) || body.success !== true || typeof body.submitted !== "boolean") {
    throw new Error("The server returned invalid Round 2 participation status.");
  }
  return { submitted: body.submitted };
}

export async function submitRoundTwoBallot(input: {
  sessionId: string;
  kingContestantId: string;
  queenContestantId: string;
}): Promise<RoundTwoBallotReceipt> {
  const { status, body } = await request(`/sessions/${encodeURIComponent(input.sessionId)}/ballots`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kingContestantId: input.kingContestantId,
      queenContestantId: input.queenContestantId,
    }),
  });
  if (status !== 201 || !isRecord(body) || body.success !== true || !isRecord(body.ballot) ||
      body.ballot.sessionId !== input.sessionId || !isValidDate(body.ballot.acceptedAt)) {
    throw new Error("The server returned an invalid ballot confirmation.");
  }
  return { sessionId: body.ballot.sessionId, acceptedAt: body.ballot.acceptedAt };
}
