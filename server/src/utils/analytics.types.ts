export type SessionStatus =
  | "DRAFT"
  | "READY"
  | "RUNNING"
  | "PAUSED"
  | "COMPLETED"
  | "CANCELLED";

export type SessionType =
  | "ROUND_1"
  | "ROUND_2"
  | "TIE_BREAK"
  | "ROUND_2_RUNOFF";

export type AnalyticsCategory = "KING" | "QUEEN";
export type AnalyticsExportFormat = "results" | "sessions" | "majors" | "events";

export interface AnalyticsFilters {
  eventId?: string;
  sessionId?: string;
  type?: SessionType;
  majorId?: string;
  category?: AnalyticsCategory;
  resultState?: string;
}

export interface AnalyticsOverview {
  totalEvents: number;
  activeEvents: number;
  completedEvents: number;
  draftEvents: number;
  registeredStudents: number;
  totalSessions: number;
  ballotsCast: number;
  distinctParticipants: number;
  eligibleVoters: null;
  turnoutPercentage: null;
  confirmedWinners: number;
  unresolvedTies: number;
}

export interface AnalyticsEventSummary {
  id: string;
  name: string;
  status: "DRAFT" | "ACTIVE" | "COMPLETED" | "ARCHIVED";
  sessionCount: number;
  completedSessionCount: number;
  runningSessionCount: number;
  createdAt: Date;
}

export interface AnalyticsSessionSummary {
  id: string;
  eventId: string;
  eventName: string;
  name: string;
  type: SessionType;
  status: SessionStatus;
  durationSeconds: number;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  ballotsCast: number;
  distinctParticipants: number;
  confirmedWinners: number;
  unresolvedTies: number;
}

export interface AnalyticsMajorRow {
  majorId: string;
  majorName: string;
  votes: number;
  candidateCount: number;
  confirmedWinners: number;
  participants: number | null;
}

export interface AnalyticsCandidateRow {
  id: string;
  bibNumber: string;
  name: string;
  majorId: string;
  majorName: string;
  category: AnalyticsCategory;
  votes: number;
  voteShare: number | null;
  rank: number | null;
  resultState: string;
  confirmedWinner: boolean;
  isTied: boolean;
  sessionId: string;
  sessionName: string;
  sessionType: SessionType;
  sessionStatus: SessionStatus;
  eventId: string;
  eventName: string;
}

export interface AnalyticsActivityBucket {
  bucketStart: string;
  count: number;
}

export interface AnalyticsVotingActivity {
  available: boolean;
  source: "PARTICIPATION_TIMESTAMPS" | "UNAVAILABLE";
  note: string;
  buckets: AnalyticsActivityBucket[];
}

export interface AnalyticsReport {
  generatedAt: string;
  filters: AnalyticsFilters;
  isFinalized: boolean;
  resultSummaryLabel: "FINALIZED" | "PROVISIONAL" | "PARTIAL" | "EMPTY";
  overview: AnalyticsOverview;
  events: AnalyticsEventSummary[];
  sessions: AnalyticsSessionSummary[];
  selectedSession: AnalyticsSessionSummary | null;
  availableMajors: Array<{ majorId: string; majorName: string }>;
  majorBreakdown: AnalyticsMajorRow[];
  candidates: AnalyticsCandidateRow[];
  votingActivity: AnalyticsVotingActivity;
  limitations: string[];
}

export interface AnalyticsRepository {
  getReport(filters: AnalyticsFilters): Promise<AnalyticsReport>;
}
