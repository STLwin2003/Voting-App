import { config } from "../lib/config";
import { getAccessToken } from "./auth";
import type {
  RoundOneConfirmedWinnerResponse,
  RoundOneMajorResults,
} from "../types/round-one-results";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !Number.isNaN(Date.parse(value));
}

function isCategory(value: unknown): value is "KING" | "QUEEN" {
  return value === "KING" || value === "QUEEN";
}

function isResolutionMethod(value: unknown): value is "DIRECT" | "TIE_BREAK" {
  return value === "DIRECT" || value === "TIE_BREAK";
}

function isWinner(value: unknown): value is RoundOneConfirmedWinnerResponse["winner"] {
  return isRecord(value) &&
    isUuid(value.id) &&
    isUuid(value.contestantId) &&
    isResolutionMethod(value.resolutionMethod) &&
    isUuid(value.confirmedBy) &&
    isTimestamp(value.confirmedAt);
}

function isCandidate(value: unknown): value is RoundOneMajorResults["categories"][number]["candidates"][number] {
  return isRecord(value) &&
    isUuid(value.contestantId) &&
    typeof value.bibNumber === "string" &&
    value.bibNumber.length > 0 &&
    typeof value.name === "string" &&
    value.name.length > 0 &&
    typeof value.voteCount === "number" &&
    Number.isInteger(value.voteCount) &&
    value.voteCount >= 0;
}

function isResultScope(value: unknown): value is RoundOneMajorResults["categories"][number] {
  if (!isRecord(value) || !isCategory(value.category) ||
      !["READY", "TIED", "NO_VOTES", "CONFIRMED"].includes(String(value.status)) ||
      !isTimestamp(value.updatedAt) || !Array.isArray(value.candidates) ||
      !value.candidates.every(isCandidate)) {
    return false;
  }
  if (value.winner !== null && !isWinner(value.winner)) return false;
  return value.status === "CONFIRMED" ? isWinner(value.winner) : value.winner === null;
}

function isMajorResults(value: unknown): value is RoundOneMajorResults {
  if (!isRecord(value) || !isRecord(value.major) || !isUuid(value.major.id) ||
      typeof value.major.name !== "string" || value.major.name.length === 0 ||
      !Array.isArray(value.categories) || value.categories.length !== 2 ||
      !value.categories.every(isResultScope)) {
    return false;
  }
  return value.categories.some((scope) => scope.category === "KING") &&
    value.categories.some((scope) => scope.category === "QUEEN");
}

async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const token = getAccessToken();
  if (!token) throw new Error("Sign in with an administrator account to continue");
  const response = await fetch(`${config.apiBaseUrl}/voting/round-1${path}`, {
    ...init,
    credentials: "include",
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = new Error(isRecord(body) && typeof body.message === "string"
      ? body.message
      : "The request could not be completed");
    Object.assign(error, { status: response.status });
    throw error;
  }
  return body;
}

function parseResults(body: unknown): RoundOneMajorResults[] {
  if (!isRecord(body) || body.success !== true || !Array.isArray(body.results) ||
      !body.results.every(isMajorResults)) {
    throw new Error("The server returned invalid Round 1 results");
  }
  return body.results;
}

export async function getRoundOneResults(sessionId: string): Promise<RoundOneMajorResults[]> {
  return parseResults(await request(`/sessions/${encodeURIComponent(sessionId)}/results`));
}

export async function refreshRoundOneResults(sessionId: string): Promise<RoundOneMajorResults[]> {
  return parseResults(await request(`/sessions/${encodeURIComponent(sessionId)}/results/refresh`, { method: "POST" }));
}

export async function confirmRoundOneWinner(input: {
  sessionId: string;
  majorId: string;
  category: "KING" | "QUEEN";
  contestantId: string;
}): Promise<RoundOneConfirmedWinnerResponse["winner"]> {
  const body = await request(
    `/sessions/${encodeURIComponent(input.sessionId)}/majors/${encodeURIComponent(input.majorId)}/results/${input.category}/confirm`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contestantId: input.contestantId }),
    },
  );
  if (!isRecord(body) || body.success !== true || !isWinner(body.winner)) {
    throw new Error("The server returned invalid winner confirmation data");
  }
  return body.winner;
}

export function isHttpConflict(error: unknown): boolean {
  return error instanceof Error && "status" in error && error.status === 409;
}
