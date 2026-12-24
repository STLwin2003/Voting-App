import { config } from "../lib/config";
import { getAccessToken } from "./auth";

export interface RoundOneSessionOption { id: string; name: string; eventId: string; eventName: string }
export interface RoundOneMajorProgress {
  id: string; name: string; code: string; completed: boolean; completedAt: string | null; available: boolean;
}
export interface RoundOneProgress {
  session: { id: string; name: string; deadlineAt: string };
  totalMajors: number; completedMajors: number; pendingMajors: number; majors: RoundOneMajorProgress[];
}
export interface RoundOneContestant { id: string; bibNumber: string; name: string; category: "KING" | "QUEEN" }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const token = getAccessToken();
  if (!token) throw new Error("Sign in as a student to continue");
  const response = await fetch(`${config.apiBaseUrl}/voting/round-1${path}`, {
    ...init,
    credentials: "include",
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(isRecord(body) && typeof body.message === "string" ? body.message : "The request could not be completed");
  return body;
}

export async function listRoundOneSessions(): Promise<RoundOneSessionOption[]> {
  const body = await request("/sessions");
  if (!isRecord(body) || !Array.isArray(body.sessions) || !body.sessions.every((item) => isRecord(item) && typeof item.id === "string" && typeof item.name === "string" && typeof item.eventName === "string")) throw new Error("The server returned invalid voting sessions");
  return body.sessions as RoundOneSessionOption[];
}
export async function getRoundOneProgress(sessionId: string): Promise<RoundOneProgress> {
  const body = await request(`/sessions/${encodeURIComponent(sessionId)}/progress`);
  if (!isRecord(body) || !isRecord(body.progress) || !Array.isArray(body.progress.majors)) throw new Error("The server returned invalid voting progress");
  return body.progress as unknown as RoundOneProgress;
}
export async function listRoundOneContestants(sessionId: string, majorId: string): Promise<RoundOneContestant[]> {
  const body = await request(`/sessions/${encodeURIComponent(sessionId)}/majors/${encodeURIComponent(majorId)}/contestants`);
  if (!isRecord(body) || !Array.isArray(body.contestants)) throw new Error("The server returned invalid contestants");
  return body.contestants as RoundOneContestant[];
}
export async function submitRoundOneBallot(input: { sessionId: string; majorId: string; kingBibNumber: string; queenBibNumber: string }): Promise<void> {
  await request(`/sessions/${encodeURIComponent(input.sessionId)}/majors/${encodeURIComponent(input.majorId)}/ballots`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kingBibNumber: input.kingBibNumber, queenBibNumber: input.queenBibNumber }),
  });
}
