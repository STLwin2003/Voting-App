import type { MajorBadgeStyle } from "../lib/major-badge";
import type { SessionStatus, SessionType } from "./sessions";

export type DashboardType = SessionType;
export type DashboardCategory = "KING" | "QUEEN";
export interface DashboardSession {
  id: string; eventId: string; eventName: string; name: string; type: DashboardType;
  electionMode?: "BY_MAJOR" | "WHOLE";
  kingTitle?: string | null;
  queenTitle?: string | null;
  status: SessionStatus; deadlineAt: string | null; remainingMs: number | null;
  durationSeconds: number; createdAt: string; startedAt: string | null; completedAt: string | null;
}
export interface DashboardData {
  serverTime?: string;
  summary: {
    registeredStudents: number;
    ballotsCast: number;
    participants: number;
    turnoutPercent?: number | null;
    eligibleVoters: null;
    turnoutPercentage: null;
  };
  events: Array<{ id: string; name: string }>;
  sessions: DashboardSession[];
  selectedSession: DashboardSession | null;
  activeSession: DashboardSession | null;
  votesByMajor: Array<{ majorId: string; majorName: string; badgeStyle?: MajorBadgeStyle; votes: number }>;
  leaderboard: Array<{ id: string; name: string; bibNumber: string; majorId: string; majorName: string;
    majorBadgeStyle?: MajorBadgeStyle;
    category: DashboardCategory; votes: number; rank: number | null; resultState: string; confirmedWinner: boolean }>;
  recentActivity: Array<{ kind: "CREATED" | "STARTED" | "COMPLETED"; at: string; sessionName: string }>;
}
export interface DashboardFilters { eventId?: string; sessionId?: string; type?: DashboardType; category?: DashboardCategory }
