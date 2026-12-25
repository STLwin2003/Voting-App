import { config } from "../lib/config";
import type { MajorBadgeStyle } from "../lib/major-badge";
import { authorizedFetch, getAccessToken } from "./auth";

export type ElectionMode = "WHOLE" | "BY_MAJOR";
export type ContestantCategory = "KING" | "QUEEN";
export type ElectionResultStatus = "PENDING" | "READY" | "TIED" | "NO_VOTES" | "CONFIRMED";

export interface ElectionControlStatus {
  activeMode: ElectionMode | null;
  activeEventId: string | null;
  activeEventName: string | null;
  activeSessionId: string | null;
  activeSessionName: string | null;
  activeSessionStatus: string | null;
  lockedAt: string | null;
  blockedMode: ElectionMode | null;
  reason: string | null;
  releaseRequirement: string | null;
  votingSystemLocked: boolean;
}

export interface WholeMajorEntry {
  majorId: string;
  king: { name: string; bibNumber: string };
  queen: { name: string; bibNumber: string };
}

export interface MajorCsvStat {
  majorId: string;
  majorCode: string;
  majorName: string;
  boyCount: number;
  girlCount: number;
  filename: string | null;
  uploadedAt: string | null;
  meetsMinimum: boolean;
}

export interface EventPrimarySession {
  id: string;
  name: string;
  status: string;
  durationSeconds: number;
  deadlineAt: string | null;
  remainingMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
  votesCast: number;
}

export interface EventOtpStats {
  totalGenerated: number;
  totalUsed: number;
  totalRemaining: number;
}

export interface UnifiedEvent {
  id: string;
  name: string;
  description: string | null;
  status: string;
  electionMode: ElectionMode;
  sessionInputType?: "MAJOR_SELECTION" | "CANDIDATE_LIST";
  kingTitle?: string | null;
  queenTitle?: string | null;
  staffDepartment?: string | null;
  kingMinBib: number | null;
  kingMaxBib: number | null;
  queenMinBib: number | null;
  queenMaxBib: number | null;
  defaultDurationSeconds: number;
  startDate?: string | null;
  endDate?: string | null;
  otpStats?: EventOtpStats;
  candidateCount: number;
  kingCandidateCount?: number;
  queenCandidateCount?: number;
  majorCount?: number;
  majorCsvStats?: MajorCsvStat[];
  sessionCount?: number;
  primarySession?: EventPrimarySession | null;
  hasCsvImport?: boolean;
  hasWholeMajors?: boolean;
  votesCast?: number;
  createdAt: string;
}

export interface UnifiedSession {
  id: string;
  eventId: string;
  eventName: string;
  name: string;
  electionMode: ElectionMode;
  status: string;
  durationSeconds: number;
  deadlineAt: string | null;
  remainingMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
  archivedFromSessionId: string | null;
  votesCast?: number;
}

export interface UnifiedCandidate {
  contestantId: string;
  bibNumber: string;
  rollNumber?: string | null;
  name: string;
  majorId: string;
  majorName: string;
  majorBadgeStyle?: MajorBadgeStyle;
  category: ContestantCategory;
}

export interface MajorEventPreviewRow {
  rowNumber: number;
  serialNo: string;
  rollNumber: string;
  name: string;
  major: string;
  majorSource: "ROLL_NUMBER" | "FALLBACK" | "MISSING";
  category: ContestantCategory;
  valid: boolean;
  duplicate: boolean;
  errors: string[];
}

export interface MajorCategoryStatSummary {
  majorId: string;
  majorCode: string;
  majorName: string;
  boyCount: number;
  girlCount: number;
}

export interface MajorEventCsvPreview {
  batchId: string;
  filename: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  boyCount: number;
  girlCount: number;
  majorStats: MajorCategoryStatSummary[];
  rows: MajorEventPreviewRow[];
}

export interface VoterAlertConfig {
  enabled: boolean;
  volume: number;
  finalTenOnly: boolean;
}

export interface VoterEventSummary {
  eventId: string;
  eventName: string;
  description: string | null;
  electionMode: ElectionMode;
  kingTitle: string | null;
  queenTitle: string | null;
  eventStatus: string;
  sessionId: string | null;
  sessionName: string | null;
  sessionStatus: string | null;
  staffDepartment: string | null;
  deadlineAt: string | null;
  eligible: boolean;
  submitted: boolean;
}

export interface VoterSessionsPayload {
  sessions: VoterUnifiedSession[];
  events?: VoterEventSummary[];
  serverTime?: string;
  alertConfig?: VoterAlertConfig;
}

export interface VoterUnifiedSession {
  id: string;
  eventId: string;
  eventName: string;
  name: string;
  electionMode: ElectionMode;
  kingTitle?: string | null;
  queenTitle?: string | null;
  sessionInputType?: "MAJOR_SELECTION" | "CANDIDATE_LIST";
  staffDepartment?: string | null;
  deadlineAt: string | null;
  submitted?: boolean;
}

export interface UnifiedResultScope {
  id: string;
  majorId: string | null;
  majorName: string | null;
  category: ContestantCategory;
  status: ElectionResultStatus;
  candidates: Array<{
    contestantId: string;
    bibNumber: string;
    name: string;
    majorId: string;
    majorName: string;
    voteCount: number | null;
    rank: number | null;
    isTopTied: boolean;
  }>;
  winner: {
    id: string;
    contestantId: string;
    resolutionMethod: "DIRECT" | "ADMIN_TIE_OVERRIDE";
    overrideReason: string | null;
    confirmedBy: string;
    confirmedAt: string;
  } | null;
}

export interface UnifiedResultsResponse {
  session: {
    id: string;
    eventId: string;
    eventName: string;
    name: string;
    electionMode: ElectionMode;
    kingTitle?: string | null;
    queenTitle?: string | null;
    status: string;
    deadlineAt: string | null;
    remainingMs: number | null;
    ballotsCast: number;
    distinctParticipants: number;
  };
  votesHidden: boolean;
  scopes: UnifiedResultScope[];
}

async function request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const response = await authorizedFetch(`${config.apiBaseUrl}/unified${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "Unified election request failed";
    throw new Error(message);
  }
  return body as Record<string, unknown>;
}

export const unifiedElectionApi = {
  async control(): Promise<ElectionControlStatus> {
    return (await request("/control")).control as ElectionControlStatus;
  },
  async events(): Promise<UnifiedEvent[]> {
    return (await request("/events")).events as UnifiedEvent[];
  },
  async createEvent(input: {
    name: string;
    description: string | null;
    electionMode: ElectionMode;
    sessionInputType?: "MAJOR_SELECTION" | "CANDIDATE_LIST";
    kingTitle?: string | null;
    queenTitle?: string | null;
    staffDepartment?: string | null;
    kingMinBib?: number | null;
    kingMaxBib?: number | null;
    queenMinBib?: number | null;
    queenMaxBib?: number | null;
    defaultDurationSeconds: number;
    startDate?: string | null;
    endDate?: string | null;
    majorImportBatchIds?: string[];
    wholeMajorEntries?: WholeMajorEntry[];
  }) {
    return (await request("/events", { method: "POST", body: JSON.stringify(input) })).event;
  },
  async updateEvent(
    eventId: string,
    input: {
      name?: string;
      description?: string | null;
      electionMode?: ElectionMode;
      kingTitle?: string | null;
      queenTitle?: string | null;
      staffDepartment?: string | null;
      kingMinBib?: number | null;
      kingMaxBib?: number | null;
      queenMinBib?: number | null;
      queenMaxBib?: number | null;
      defaultDurationSeconds?: number;
      startDate?: string | null;
      endDate?: string | null;
      status?: string;
      majorImportBatchIds?: string[];
      wholeMajorEntries?: WholeMajorEntry[];
    },
  ) {
    return (await request(`/events/${encodeURIComponent(eventId)}`, { method: "PATCH", body: JSON.stringify(input) })).event;
  },
  async startEvent(eventId: string) {
    return (await request(`/events/${encodeURIComponent(eventId)}/start`, { method: "POST" })).event;
  },
  async endEvent(eventId: string): Promise<{ event: { id: string; name: string; status: string }; deletedCodes: number }> {
    const body = await request(`/events/${encodeURIComponent(eventId)}/end`, { method: "POST" });
    return {
      event: body.event as { id: string; name: string; status: string },
      deletedCodes: Number(body.deletedCodes ?? 0),
    };
  },
  async previewMajorEventCsv(file: File): Promise<MajorEventCsvPreview> {
    if (!getAccessToken()) throw new Error("Sign in to continue");
    const form = new FormData();
    form.append("file", file);
    const response = await authorizedFetch(`${config.apiBaseUrl}/unified/events/candidates/import/preview`, {
      method: "POST",
      body: form,
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const message =
        body && typeof body === "object" && "message" in body && typeof body.message === "string"
          ? body.message
          : "CSV preview failed";
      throw new Error(message);
    }
    return (body as { preview: MajorEventCsvPreview }).preview;
  },
  async confirmMajorEventCsv(eventId: string, batchId: string) {
    return request(`/events/${encodeURIComponent(eventId)}/candidates/import/confirm`, {
      method: "POST",
      body: JSON.stringify({ batchId }),
    });
  },
  async deleteEvent(eventId: string) {
    return request(`/events/${encodeURIComponent(eventId)}`, { method: "DELETE" });
  },
  async eventCandidates(eventId: string): Promise<UnifiedCandidate[]> {
    return (await request(`/events/${encodeURIComponent(eventId)}/candidates`))
      .candidates as UnifiedCandidate[];
  },
  async assignEventCandidates(eventId: string, contestantIds: string[]): Promise<number> {
    return (
      await request(`/events/${encodeURIComponent(eventId)}/candidates`, {
        method: "PUT",
        body: JSON.stringify({ contestantIds }),
      })
    ).assignedCount as number;
  },
  async sessions(eventId?: string): Promise<UnifiedSession[]> {
    const q = eventId ? `?event_id=${encodeURIComponent(eventId)}` : "";
    return (await request(`/sessions${q}`)).sessions as UnifiedSession[];
  },
  async createSession(input: { eventId: string; name: string; durationSeconds?: number }) {
    return request("/sessions", { method: "POST", body: JSON.stringify(input) });
  },
  async transition(
    sessionId: string,
    action: "ready" | "start" | "pause" | "resume" | "complete" | "cancel",
  ) {
    return request(`/sessions/${encodeURIComponent(sessionId)}/${action}`, { method: "POST" });
  },
  async deleteSession(sessionId: string) {
    return request(`/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
  },
  async archiveReset(sessionId: string, newSessionName?: string) {
    return request(`/sessions/${encodeURIComponent(sessionId)}/archive-reset`, {
      method: "POST",
      body: JSON.stringify(newSessionName ? { newSessionName } : {}),
    });
  },
  async getResults(sessionId: string): Promise<UnifiedResultsResponse> {
    const body = await request(`/sessions/${encodeURIComponent(sessionId)}/results`);
    return {
      session: body.session as UnifiedResultsResponse["session"],
      votesHidden: Boolean(body.votesHidden),
      scopes: (body.scopes ?? []) as UnifiedResultScope[],
    };
  },
  async refreshResults(sessionId: string) {
    return request(`/sessions/${encodeURIComponent(sessionId)}/results/refresh`, { method: "POST" });
  },
  async confirmDirectWinner(sessionId: string, scopeId: string, contestantId: string) {
    return request(
      `/sessions/${encodeURIComponent(sessionId)}/results/${encodeURIComponent(scopeId)}/confirm`,
      { method: "POST", body: JSON.stringify({ contestantId }) },
    );
  },
  async overrideTiedWinner(sessionId: string, scopeId: string, contestantId: string, reason: string) {
    return request(
      `/sessions/${encodeURIComponent(sessionId)}/results/${encodeURIComponent(scopeId)}/override-tie`,
      { method: "POST", body: JSON.stringify({ contestantId, reason }) },
    );
  },
  // Voter endpoints (Decisions 1 & 2)
  async voterSessions(): Promise<VoterUnifiedSession[]> {
    return (await request("/voter/sessions")).sessions as VoterUnifiedSession[];
  },
  async voterSessionsWithMeta(): Promise<VoterSessionsPayload> {
    const res = await request("/voter/sessions");
    return {
      sessions: (res.sessions ?? []) as VoterUnifiedSession[],
      serverTime: typeof res.serverTime === "string" ? res.serverTime : undefined,
      alertConfig:
        res.alertConfig && typeof res.alertConfig === "object"
          ? (res.alertConfig as VoterAlertConfig)
          : undefined,
    };
  },
  async voterCandidates(sessionId: string): Promise<UnifiedCandidate[]> {
    return (await request(`/voter/sessions/${encodeURIComponent(sessionId)}/candidates`))
      .candidates as UnifiedCandidate[];
  },
  async voterParticipation(sessionId: string): Promise<{ submitted: boolean }> {
    const res = await request(`/voter/sessions/${encodeURIComponent(sessionId)}/participation`);
    return { submitted: Boolean(res.submitted) };
  },
  async submitBallot(
    sessionId: string,
    kingContestantId?: string,
    queenContestantId?: string,
    votingCode?: string,
  ): Promise<{ acceptedAt: string }> {
    const payload: {
      kingContestantId?: string;
      queenContestantId?: string;
      votingCode?: string;
    } = {};
    if (kingContestantId) payload.kingContestantId = kingContestantId;
    if (queenContestantId) payload.queenContestantId = queenContestantId;
    if (votingCode !== undefined) {
      payload.votingCode = votingCode;
    }
    const res = await request(`/voter/sessions/${encodeURIComponent(sessionId)}/ballots`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return res.ballot as { acceptedAt: string };
  },
};
