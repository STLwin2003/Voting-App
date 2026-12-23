export type SessionType = "ROUND_1" | "ROUND_2" | "TIE_BREAK" | "ROUND_2_RUNOFF";
export type SessionStatus = "DRAFT" | "READY" | "RUNNING" | "PAUSED" | "COMPLETED" | "CANCELLED";

export interface VotingSession {
  id: string;
  eventId: string;
  eventName: string;
  name: string;
  type: SessionType;
  durationSeconds: number;
  status: SessionStatus;
  remainingMs: number;
  deadlineAt: string | null;
  startedAt: string | null;
  pausedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  sourceRoundOneSessionId: string | null;
  sourceRoundOneSessionName: string | null;
  roundTwoStartIssue: string | null;
}

export interface SessionEvent {
  id: string;
  name: string;
  status: string;
}

export interface SessionPage {
  sessions: VotingSession[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface SessionInput {
  eventId: string;
  name: string;
  type: SessionType;
  durationSeconds: number;
  sourceRoundOneSessionId?: string;
}
