import { config } from "../lib/config";
import { getAccessToken } from "./auth";

export interface RunoffRound { sessionId: string; sequence: number; previousSessionId: string | null; name: string; lifecycle: string; status: string | null; winnerContestantId: string | null; candidates: Array<{ contestantId: string; name: string; bibNumber: string; majorName: string; voteCount: number | null }> }
export interface RunoffChain { sourceSessionId: string; category: "KING" | "QUEEN"; resultStatus: string; sourceName: string; eventName: string; chainId: string | null; confirmedContestantId: string | null; confirmedByName?: string | null; confirmedAt: string | null; rounds: RunoffRound[] }

async function request(path: string, init: RequestInit = {}) {
  const token = getAccessToken(); if (!token) throw new Error("Sign in to continue");
  const response = await fetch(`${config.apiBaseUrl}/voting/round-2-runoff${path}`, { ...init, credentials: "include", headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers } });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(body && typeof body === "object" && "message" in body && typeof body.message === "string" ? body.message : "The request could not be completed");
  if (!body || typeof body !== "object" || (body as { success?: unknown }).success !== true) throw new Error("The server returned an invalid runoff response");
  return body as Record<string, unknown>;
}

export const roundTwoRunoffApi = {
  async studentSessions() { return (await request("/sessions")).sessions as Array<{ id: string; name: string; eventName: string; category: "KING" | "QUEEN"; sequence: number; deadlineAt: string }>; },
  async session(id: string) { const body = await request(`/sessions/${encodeURIComponent(id)}`); return { session: body.session as { category: "KING" | "QUEEN"; sequence: number }, finalists: body.finalists as Array<{ contestantId: string; name: string; bibNumber: string; majorName: string }> }; },
  async participation(id: string) { return (await request(`/sessions/${encodeURIComponent(id)}/participation`)).submitted as boolean; },
  async submit(id: string, contestantId: string) { return request(`/sessions/${encodeURIComponent(id)}/ballots`, { method: "POST", body: JSON.stringify({ contestantId }) }); },
  async chains() { return (await request("/admin/chains")).chains as RunoffChain[]; },
  async chain(id: string) { return (await request(`/admin/chains/${encodeURIComponent(id)}`)).chain as RunoffChain; },
  async createInitial(input: { sourceSessionId: string; category: "KING" | "QUEEN"; name: string; durationSeconds: number }) { return request("/admin/chains", { method: "POST", body: JSON.stringify(input) }); },
  async createNext(chainId: string, input: { name: string; durationSeconds: number }) { return request(`/admin/chains/${encodeURIComponent(chainId)}/sessions`, { method: "POST", body: JSON.stringify(input) }); },
  async refresh(sessionId: string) { return request(`/admin/sessions/${encodeURIComponent(sessionId)}/results/refresh`, { method: "POST" }); },
  async confirm(chainId: string) { return request(`/admin/chains/${encodeURIComponent(chainId)}/confirm`, { method: "POST" }); },
};
