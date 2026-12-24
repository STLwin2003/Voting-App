export type EventStatus = "DRAFT" | "ACTIVE" | "COMPLETED" | "ARCHIVED";
export interface ManagedEvent { id: string; name: string; description: string | null; status: EventStatus; createdAt: string; updatedAt: string; sessionCount: number; runningSessionCount: number }
export interface EventPage { events: ManagedEvent[]; pagination: { page: number; pageSize: number; total: number; totalPages: number } }
export interface EventSessionSummary { id: string; name: string; type: string; status: string; createdAt: string }
export type EventRecord = Omit<ManagedEvent, "sessionCount" | "runningSessionCount">;
export interface EventDetail extends EventRecord {
  sessions: EventSessionSummary[];
}
