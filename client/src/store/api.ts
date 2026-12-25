import { createApi, type BaseQueryFn } from "@reduxjs/toolkit/query/react";
import { config } from "../lib/config";
import { authorizedFetch } from "../services/auth";
import type { SystemSettings } from "../services/system-settings";
import type {
  ElectionControlStatus,
  UnifiedEvent,
  UnifiedSession,
  VoterEventSummary,
  VoterUnifiedSession,
} from "../services/unified-election";
import type { MajorOption } from "../types/auth";
import type { DashboardCategory, DashboardData } from "../types/dashboard";

interface ApiRequestArg {
  url: string;
  method?: string;
  body?: unknown;
  auth?: boolean;
}

interface ApiQueryError {
  status: number;
  message: string;
}

const authorizedBaseQuery: BaseQueryFn<ApiRequestArg, unknown, ApiQueryError> = async ({
  url,
  method = "GET",
  body,
  auth = true,
}) => {
  try {
    const fullUrl = `${config.apiBaseUrl}${url}`;
    const init: RequestInit = {
      method,
      credentials: "include",
      ...(body !== undefined
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    };
    const response = auth ? await authorizedFetch(fullUrl, init) : await fetch(fullUrl, init);
    const data: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const message =
        data && typeof data === "object" && "message" in data && typeof data.message === "string"
          ? data.message
          : "Request failed";
      return { error: { status: response.status, message } };
    }
    return { data };
  } catch (error) {
    return {
      error: {
        status: 0,
        message: error instanceof Error ? error.message : "Network error",
      },
    };
  }
};

export type ApiTag =
  | "Control"
  | "Events"
  | "Sessions"
  | "Dashboard"
  | "Settings"
  | "VoterSessions"
  | "Majors";

export const baseApi = createApi({
  reducerPath: "votingApi",
  baseQuery: authorizedBaseQuery,
  tagTypes: ["Control", "Events", "Sessions", "Dashboard", "Settings", "VoterSessions", "Majors"],
  keepUnusedDataFor: 60,
  refetchOnFocus: false,
  refetchOnReconnect: true,
  endpoints: (builder) => ({
    getControl: builder.query<ElectionControlStatus, void>({
      query: () => ({ url: "/unified/control" }),
      transformResponse: (res: { control: ElectionControlStatus }) => res.control,
      providesTags: ["Control"],
    }),
    getEvents: builder.query<UnifiedEvent[], void>({
      query: () => ({ url: "/unified/events" }),
      transformResponse: (res: { events: UnifiedEvent[] }) => res.events,
      providesTags: ["Events"],
    }),
    getSessions: builder.query<UnifiedSession[], string | void>({
      query: (eventId) => ({
        url: eventId ? `/unified/sessions?event_id=${encodeURIComponent(eventId)}` : "/unified/sessions",
      }),
      transformResponse: (res: { sessions: UnifiedSession[] }) => res.sessions,
      providesTags: ["Sessions"],
    }),
    getDashboard: builder.query<
      DashboardData,
      { eventId?: string; sessionId?: string; category?: DashboardCategory } | void
    >({
      query: (filters) => {
        const params = new URLSearchParams();
        if (filters?.eventId) params.set("event_id", filters.eventId);
        if (filters?.sessionId) params.set("session_id", filters.sessionId);
        if (filters?.category) params.set("category", filters.category);
        const query = params.toString();
        return { url: `/admin/dashboard${query ? `?${query}` : ""}` };
      },
      providesTags: ["Dashboard"],
    }),
    getSystemSettings: builder.query<SystemSettings, void>({
      query: () => ({ url: "/admin/settings" }),
      transformResponse: (res: { settings: SystemSettings }) => res.settings,
      providesTags: ["Settings"],
    }),
    getActiveMajors: builder.query<MajorOption[], void>({
      query: () => ({ url: "/majors", auth: false }),
      transformResponse: (res: { majors: MajorOption[] }) => res.majors,
      providesTags: ["Majors"],
    }),
    getVoterSessions: builder.query<VoterUnifiedSession[], void>({
      query: () => ({ url: "/unified/voter/sessions" }),
      transformResponse: (res: { sessions: VoterUnifiedSession[] }) => res.sessions,
      providesTags: ["VoterSessions"],
    }),
    getVoterHub: builder.query<
      { sessions: VoterUnifiedSession[]; events: VoterEventSummary[]; serverTime?: string },
      void
    >({
      query: () => ({ url: "/unified/voter/sessions" }),
      transformResponse: (res: {
        sessions?: VoterUnifiedSession[];
        events?: VoterEventSummary[];
        serverTime?: string;
      }) => ({
        sessions: res.sessions ?? [],
        events: res.events ?? [],
        serverTime: res.serverTime,
      }),
      providesTags: ["VoterSessions"],
    }),
    transitionSession: builder.mutation<
      unknown,
      { sessionId: string; action: "ready" | "start" | "pause" | "resume" | "complete" | "cancel" }
    >({
      query: ({ sessionId, action }) => ({
        url: `/unified/sessions/${encodeURIComponent(sessionId)}/${action}`,
        method: "POST",
      }),
      invalidatesTags: ["Control", "Events", "Sessions", "Dashboard", "VoterSessions"],
    }),
  }),
});

export const {
  useGetControlQuery,
  useGetEventsQuery,
  useGetSessionsQuery,
  useGetDashboardQuery,
  useGetSystemSettingsQuery,
  useGetActiveMajorsQuery,
  useGetVoterSessionsQuery,
  useGetVoterHubQuery,
  useTransitionSessionMutation,
} = baseApi;
