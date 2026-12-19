import { config } from "../lib/config";
import { getAccessToken } from "./auth";

export interface TieBreakStudentSession { id: string; name: string; eventName: string; deadlineAt: string; majorName: string; category: "KING" | "QUEEN"; roundNumber: number; }
export interface TieBreakCandidate { contestantId: string; bibNumber: string; name: string; voteCount?: number; }
export interface TieBreakScope { id: string; sourceSessionId: string; sessionName: string; eventName: string; majorId: string; majorName: string; category: "KING" | "QUEEN"; candidates: TieBreakCandidate[]; confirmedContestantId: string | null; confirmedBy: string | null; confirmedAt: string | null; resolutionMethod: "DIRECT" | "TIE_BREAK" | null; chain: Array<{ sessionId: string; name: string; status: string; roundNumber: number; previousSessionId: string | null; resultStatus: string | null; winnerContestantId: string | null }>; }
export interface TieBreakChain { scope: TieBreakScope; rounds: Array<{ sessionId: string; roundNumber: number; previousSessionId: string | null; name: string; lifecycle: string; resultStatus: string | null; winnerContestantId: string | null; candidates: TieBreakCandidate[] | null }>; }

async function request(path: string, init: RequestInit = {}) {
  const token = getAccessToken();
  if (!token) throw new Error("Sign in to continue");
  const response = await fetch(`${config.apiBaseUrl}/voting/tie-break${path}`, { ...init, credentials: "include",
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers } });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) { const error = new Error(response.status === 409 ? "The voting state changed. Reload and try again." : "The request could not be completed.") as Error & { status: number }; error.status = response.status; throw error; }
  if (!body || typeof body !== "object" || (body as { success?: unknown }).success !== true) throw new Error("The server returned an invalid tie-break response");
  return body as Record<string, unknown>;
}

export const tieBreakApi = {
  async studentSessions() { return (await request("/sessions")).sessions as TieBreakStudentSession[]; },
  async finalists(id: string) { return (await request(`/sessions/${encodeURIComponent(id)}/finalists`)).finalists as Array<{ contestantId: string; bibNumber: string; name: string }>; },
  async participation(id: string) { return (await request(`/sessions/${encodeURIComponent(id)}/participation`)).submitted as boolean; },
  async submit(id: string, contestantId: string) { return request(`/sessions/${encodeURIComponent(id)}/ballots`, { method: "POST", body: JSON.stringify({ contestantId }) }); },
  async scopes() { return (await request("/admin/scopes")).scopes as TieBreakScope[]; },
  async chain(id: string) { return (await request(`/admin/scopes/${encodeURIComponent(id)}`)).chain as TieBreakChain; },
  async create(input: { scopeId: string; name: string; durationSeconds: number }) { return (await request("/admin/sessions", { method: "POST", body: JSON.stringify(input) })).session as { sessionId: string }; },
  async refresh(id: string) { return request(`/admin/sessions/${encodeURIComponent(id)}/results/refresh`, { method: "POST" }); },
  async confirm(scopeId: string, contestantId: string) { return request(`/admin/scopes/${encodeURIComponent(scopeId)}/confirm`, { method: "POST", body: JSON.stringify({ contestantId }) }); },
};
