import { config } from "../lib/config";
import { authorizedFetch, getAccessToken } from "./auth";

export interface VotingHistoryRow {
  id: string;
  voterId: string;
  voterRole: "STUDENT" | "STAFF";
  studentName: string;
  rollNumber: string | null;
  majorId: string | null;
  majorCode: string | null;
  majorName: string | null;
  kingContestantId: string | null;
  kingCandidateName: string | null;
  kingBibNumber: string | null;
  queenContestantId: string | null;
  queenCandidateName: string | null;
  queenBibNumber: string | null;
  sessionId: string;
  eventId: string;
  roundNumber: number;
  electionMode: "BY_MAJOR" | "WHOLE";
  votedAt: string;
}

export interface VotingHistoryPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface VotingHistoryFilterOptions {
  years: string[];
  hasUnknownYear: boolean;
  majors: string[];
}

export const VOTING_HISTORY_PAGE_SIZE = 20;

export async function listVotingHistory(params: {
  search?: string;
  voterRole?: "ALL" | "STUDENT" | "STAFF";
  year?: string;
  major?: string;
  electionMode?: "ALL" | "BY_MAJOR" | "WHOLE";
  page?: number;
  limit?: number;
} = {}): Promise<{
  history: VotingHistoryRow[];
  filters: VotingHistoryFilterOptions;
  pagination: VotingHistoryPagination;
}> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const query = new URLSearchParams();
  if (params.search?.trim()) query.set("search", params.search.trim());
  if (params.voterRole && params.voterRole !== "ALL") query.set("voterRole", params.voterRole);
  if (params.year && params.year !== "ALL") query.set("year", params.year);
  if (params.major && params.major !== "ALL") query.set("major", params.major);
  if (params.electionMode && params.electionMode !== "ALL") {
    query.set("electionMode", params.electionMode);
  }
  query.set("page", String(params.page ?? 1));
  query.set("limit", String(params.limit ?? VOTING_HISTORY_PAGE_SIZE));

  const res = await authorizedFetch(`${config.apiBaseUrl}/admin/voting-history?${query.toString()}`);
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "Could not load voting history";
    throw new Error(message);
  }
  const data = (body ?? {}) as Record<string, unknown>;
  const rawFilters = (data.filters ?? {}) as Partial<VotingHistoryFilterOptions>;
  return {
    history: Array.isArray(data.history) ? (data.history as VotingHistoryRow[]) : [],
    filters: {
      years: Array.isArray(rawFilters.years) ? rawFilters.years : [],
      hasUnknownYear: Boolean(rawFilters.hasUnknownYear),
      majors: Array.isArray(rawFilters.majors) ? rawFilters.majors : [],
    },
    pagination: (data.pagination as VotingHistoryPagination | undefined) ?? {
      page: params.page ?? 1,
      limit: params.limit ?? VOTING_HISTORY_PAGE_SIZE,
      total: 0,
      totalPages: 1,
    },
  };
}
