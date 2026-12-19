import { and, asc, desc, eq, gt, ilike, or, sql } from "drizzle-orm";
import { getDatabase, type Database } from "../../db/index.js";
import { events, majors, roundOneSessionMajors, votingSessions } from "../../db/schema/index.js";
import type {
  CreateSessionInput,
  SessionAction,
  SessionListQuery,
  UpdateSessionInput,
} from "./sessions.schemas.js";

export type SessionType = "ROUND_1" | "ROUND_2" | "TIE_BREAK";
export type SessionStatus = "DRAFT" | "READY" | "RUNNING" | "PAUSED" | "COMPLETED" | "CANCELLED";

export interface SessionRecord {
  id: string;
  eventId: string;
  eventName: string;
  name: string;
  type: SessionType;
  durationSeconds: number;
  status: SessionStatus;
  remainingMs: number;
  deadlineAt: Date | null;
  startedAt: Date | null;
  pausedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionRepository {
  listEvents(): Promise<Array<{ id: string; name: string; status: string }>>;
  list(query: SessionListQuery): Promise<{ sessions: SessionRecord[]; total: number }>;
  get(id: string): Promise<SessionRecord | undefined>;
  create(input: CreateSessionInput): Promise<SessionRecord>;
  update(id: string, input: UpdateSessionInput): Promise<SessionRecord>;
  transition(id: string, action: SessionAction): Promise<SessionRecord>;
}

export class SessionNotFoundError extends Error {
  constructor() {
    super("Voting session was not found");
    this.name = "SessionNotFoundError";
  }
}

export class SessionEventNotFoundError extends Error {
  constructor() {
    super("Event was not found");
    this.name = "SessionEventNotFoundError";
  }
}

export class InvalidSessionTransitionError extends Error {
  constructor(action: SessionAction | "edit") {
    super(`Voting session cannot be ${action} from its current status`);
    this.name = "InvalidSessionTransitionError";
  }
}

export class SessionAlreadyRunningError extends Error {
  constructor() {
    super("Another session for this event is already running");
    this.name = "SessionAlreadyRunningError";
  }
}

export class SessionNoActiveMajorsError extends Error {
  constructor() {
    super("At least one active major is required to start a Round 1 session");
    this.name = "SessionNoActiveMajorsError";
  }
}

export class SessionExpiredError extends Error {
  constructor() {
    super("Voting session has already completed");
    this.name = "SessionExpiredError";
  }
}

type SessionTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

function isPostgresError(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

const sessionColumns = {
  id: votingSessions.id,
  eventId: votingSessions.eventId,
  eventName: events.name,
  name: votingSessions.name,
  type: votingSessions.type,
  durationSeconds: votingSessions.durationSeconds,
  status: votingSessions.status,
  remainingMs: sql<number>`CASE
    WHEN ${votingSessions.status} = 'RUNNING'
      THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (${votingSessions.deadlineAt} - clock_timestamp())) * 1000)::integer)
    WHEN ${votingSessions.status} = 'PAUSED' THEN ${votingSessions.remainingMs}
    WHEN ${votingSessions.status} IN ('DRAFT', 'READY') THEN ${votingSessions.durationSeconds} * 1000
    ELSE 0
  END`,
  deadlineAt: votingSessions.deadlineAt,
  startedAt: votingSessions.startedAt,
  pausedAt: votingSessions.pausedAt,
  completedAt: votingSessions.completedAt,
  cancelledAt: votingSessions.cancelledAt,
  createdAt: votingSessions.createdAt,
  updatedAt: votingSessions.updatedAt,
};

export async function expireDueSessions(): Promise<void> {
  const database = getDatabase();
  await database
    .update(votingSessions)
    .set({
      status: "COMPLETED",
      deadlineAt: null,
      remainingMs: null,
      completedAt: sql`clock_timestamp()`,
      updatedAt: sql`clock_timestamp()`,
    })
    .where(and(
      eq(votingSessions.status, "RUNNING"),
      sql`${votingSessions.deadlineAt} <= clock_timestamp()`,
    ));
}

function expireLockedSession(transaction: SessionTransaction, id: string) {
  return transaction
    .update(votingSessions)
    .set({
      status: "COMPLETED",
      deadlineAt: null,
      remainingMs: null,
      completedAt: sql`clock_timestamp()`,
      updatedAt: sql`clock_timestamp()`,
    })
    .where(and(
      eq(votingSessions.id, id),
      eq(votingSessions.status, "RUNNING"),
      sql`${votingSessions.deadlineAt} <= clock_timestamp()`,
    ))
    .returning({ id: votingSessions.id });
}

function listFilters(query: SessionListQuery) {
  const filters = [];
  if (query.type !== "all") filters.push(eq(votingSessions.type, query.type));
  if (query.status !== "all") filters.push(eq(votingSessions.status, query.status));
  if (query.event_id) filters.push(eq(votingSessions.eventId, query.event_id));
  if (query.search) {
    const escaped = query.search.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escaped}%`;
    const searchFilter = or(ilike(votingSessions.name, pattern), ilike(events.name, pattern));
    if (searchFilter) filters.push(searchFilter);
  }
  return filters.length ? and(...filters) : undefined;
}

const SESSION_LIST_BATCH_SIZE = 100;

function afterSessionCursor(cursor: { createdAt: string; name: string; id: string }) {
  return or(
    sql`${votingSessions.createdAt} < ${cursor.createdAt}::timestamptz`,
    and(sql`${votingSessions.createdAt} = ${cursor.createdAt}::timestamptz`, gt(votingSessions.name, cursor.name)),
    and(
      sql`${votingSessions.createdAt} = ${cursor.createdAt}::timestamptz`,
      eq(votingSessions.name, cursor.name),
      gt(votingSessions.id, cursor.id),
    ),
  );
}

export const sessionRepository: SessionRepository = {
  async listEvents() {
    return getDatabase()
      .select({ id: events.id, name: events.name, status: events.status })
      .from(events)
      .orderBy(asc(events.name));
  },

  async list(query) {
    const database = getDatabase();
    const where = listFilters(query);
    const pageWhere = query.status === "COMPLETED"
        ? and(
          listFilters({ ...query, status: "all" }),
          or(
            eq(votingSessions.status, "COMPLETED"),
            and(eq(votingSessions.status, "RUNNING"), sql`${votingSessions.deadlineAt} <= clock_timestamp()`),
          ),
        )
        : where;
    return database.transaction(async (transaction) => {
      let sessions: SessionRecord[] = [];
      if (query.status === "RUNNING") {
        const offset = (query.page - 1) * query.page_size;
        let eligibleSeen = 0;
        let cursor: { createdAt: string; name: string; id: string } | undefined;

        // Traverse the transaction snapshot in key order. Expired rows do not
        // consume offset/page positions; each batch advances the cursor strictly.
        while (sessions.length < query.page_size) {
          const needed = offset + query.page_size - eligibleSeen;
          const batchSize = Math.min(SESSION_LIST_BATCH_SIZE, needed);
          const candidateWhere = and(where, cursor ? afterSessionCursor(cursor) : undefined);
          const builder = transaction.select({
            ...sessionColumns,
            createdAtCursor: sql<string>`to_char(${votingSessions.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
          }).from(votingSessions)
            .innerJoin(events, eq(votingSessions.eventId, events.id));
          const candidates = await (candidateWhere ? builder.where(candidateWhere) : builder)
            .orderBy(desc(votingSessions.createdAt), asc(votingSessions.name), asc(votingSessions.id))
            .limit(batchSize)
            .for("update", { of: votingSessions });
          if (candidates.length === 0) break;

          for (const candidate of candidates) {
            const { createdAtCursor, ...session } = candidate;
            cursor = { createdAt: createdAtCursor, name: candidate.name, id: candidate.id };
            const expired = await expireLockedSession(transaction, candidate.id);
            if (expired.length) continue;
            if (eligibleSeen >= offset) sessions.push(session);
            eligibleSeen += 1;
          }

          // A short batch means the snapshot has no later candidates.
          if (candidates.length < batchSize) break;
        }
      } else {
        const builder = transaction.select(sessionColumns).from(votingSessions)
          .innerJoin(events, eq(votingSessions.eventId, events.id));
        const selected = await (pageWhere ? builder.where(pageWhere) : builder)
          .orderBy(desc(votingSessions.createdAt), asc(votingSessions.name), asc(votingSessions.id))
          .limit(query.page_size)
          .offset((query.page - 1) * query.page_size)
          .for("update", { of: votingSessions });
        for (const row of selected) await expireLockedSession(transaction, row.id);
        const refreshedBuilder = transaction.select(sessionColumns).from(votingSessions)
          .innerJoin(events, eq(votingSessions.eventId, events.id));
        sessions = await (pageWhere ? refreshedBuilder.where(pageWhere) : refreshedBuilder)
          .orderBy(desc(votingSessions.createdAt), asc(votingSessions.name), asc(votingSessions.id))
          .limit(query.page_size)
          .offset((query.page - 1) * query.page_size);
      }

      const countBuilder = transaction.select({ total: sql<number>`count(*)::integer` })
        .from(votingSessions).innerJoin(events, eq(votingSessions.eventId, events.id));
      const countWhere = query.status === "RUNNING"
        ? and(where, sql`${votingSessions.deadlineAt} > clock_timestamp()`)
        : pageWhere;
      const countRows = await (countWhere ? countBuilder.where(countWhere) : countBuilder);
      return { sessions, total: countRows[0]?.total ?? 0 };
    // The RUNNING candidate scan and count share a stable snapshot. If a concurrent
    // update wins a row before its lock is acquired, PostgreSQL can abort this
    // repeatable-read transaction instead of allowing a stale candidate through.
    }, query.status === "RUNNING" ? { isolationLevel: "repeatable read" } : undefined);
  },

  async get(id) {
    return getDatabase().transaction(async (transaction) => {
      const [current] = await transaction.select({ id: votingSessions.id })
        .from(votingSessions).where(eq(votingSessions.id, id)).for("update");
      if (!current) return undefined;
      await expireLockedSession(transaction, id);
      const [session] = await transaction.select(sessionColumns).from(votingSessions)
        .innerJoin(events, eq(votingSessions.eventId, events.id))
        .where(eq(votingSessions.id, id)).limit(1);
      return session;
    });
  },

  async create(input) {
    try {
      const [created] = await getDatabase()
        .insert(votingSessions)
        .values(input)
        .returning({ id: votingSessions.id });
      if (!created) throw new Error("Session insert returned no row");
      const session = await this.get(created.id);
      if (!session) throw new SessionNotFoundError();
      return session;
    } catch (error: unknown) {
      if (isPostgresError(error, "23503")) throw new SessionEventNotFoundError();
      throw error;
    }
  },

  async update(id, input) {
    let expired = false;
    try {
      await getDatabase().transaction(async (transaction) => {
        const [current] = await transaction
          .select({ id: votingSessions.id })
          .from(votingSessions)
          .where(eq(votingSessions.id, id))
          .for("update");
        if (!current) throw new SessionNotFoundError();
        expired = (await expireLockedSession(transaction, id)).length > 0;
        if (expired) return;
        const [state] = await transaction
          .select({ status: votingSessions.status })
          .from(votingSessions)
          .where(eq(votingSessions.id, id));
        if (!state) throw new SessionNotFoundError();
        if (state.status !== "DRAFT" && state.status !== "READY") {
          throw new InvalidSessionTransitionError("edit");
        }
        await transaction
          .update(votingSessions)
          .set({ ...input, updatedAt: sql`clock_timestamp()` })
          .where(eq(votingSessions.id, id));
      });
    } catch (error: unknown) {
      if (isPostgresError(error, "23503")) throw new SessionEventNotFoundError();
      throw error;
    }
    if (expired) throw new SessionExpiredError();
    const session = await this.get(id);
    if (!session) throw new SessionNotFoundError();
    return session;
  },

  async transition(id, action) {
    let expired = false;
    try {
      await getDatabase().transaction(async (transaction) => {
        const [current] = await transaction
          .select({
            status: votingSessions.status,
            type: votingSessions.type,
            remainingMs: votingSessions.remainingMs,
          })
          .from(votingSessions)
          .where(eq(votingSessions.id, id))
          .for("update");
        if (!current) throw new SessionNotFoundError();
        expired = (await expireLockedSession(transaction, id)).length > 0;
        if (expired) return;
        const canTransition: Record<SessionAction, boolean> = {
          ready: current.status === "DRAFT",
          start: current.status === "READY",
          pause: current.status === "RUNNING",
          resume: current.status === "PAUSED" && (current.remainingMs ?? 0) > 0,
          complete: current.status === "RUNNING",
          cancel: current.status === "DRAFT" || current.status === "READY" || current.status === "PAUSED",
        };
        if (!canTransition[action]) throw new InvalidSessionTransitionError(action);

        const updatedAt = sql`clock_timestamp()`;
        switch (action) {
          case "ready":
            await transaction.update(votingSessions)
              .set({ status: "READY", updatedAt })
              .where(eq(votingSessions.id, id));
            break;
          case "start":
            if (current.type === "ROUND_1") {
              const activeMajors = await transaction.select({ id: majors.id })
                .from(majors).where(eq(majors.isActive, true)).orderBy(asc(majors.id))
                .for("share");
              if (activeMajors.length === 0) throw new SessionNoActiveMajorsError();
              await transaction.insert(roundOneSessionMajors).values(
                activeMajors.map((major) => ({ sessionId: id, majorId: major.id })),
              );
            }
            await transaction.update(votingSessions)
              .set({
                status: "RUNNING",
                startedAt: sql`statement_timestamp()`,
                deadlineAt: sql`statement_timestamp() + ${votingSessions.durationSeconds} * interval '1 second'`,
                remainingMs: null,
                pausedAt: null,
                updatedAt,
              })
              .where(eq(votingSessions.id, id));
            break;
          case "pause": {
            const [paused] = await transaction.update(votingSessions)
              .set({
                status: "PAUSED",
                remainingMs: sql`GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (${votingSessions.deadlineAt} - clock_timestamp())) * 1000)::integer)`,
                deadlineAt: null,
                pausedAt: sql`clock_timestamp()`,
                updatedAt,
              })
              .where(eq(votingSessions.id, id))
              .returning({ remainingMs: votingSessions.remainingMs });
            if ((paused?.remainingMs ?? 0) <= 0) {
              await transaction.update(votingSessions)
                .set({
                  status: "COMPLETED",
                  remainingMs: null,
                  pausedAt: null,
                  completedAt: sql`clock_timestamp()`,
                  updatedAt: sql`clock_timestamp()`,
                })
                .where(eq(votingSessions.id, id));
            }
            break;
          }
          case "resume":
            await transaction.update(votingSessions)
              .set({
                status: "RUNNING",
                deadlineAt: sql`clock_timestamp() + ${votingSessions.remainingMs} * interval '1 millisecond'`,
                remainingMs: null,
                pausedAt: null,
                updatedAt,
              })
              .where(eq(votingSessions.id, id));
            break;
          case "complete":
            await transaction.update(votingSessions)
              .set({
                status: "COMPLETED",
                deadlineAt: null,
                remainingMs: null,
                completedAt: sql`clock_timestamp()`,
                updatedAt,
              })
              .where(eq(votingSessions.id, id));
            break;
          case "cancel":
            await transaction.update(votingSessions)
              .set({
                status: "CANCELLED",
                deadlineAt: null,
                remainingMs: null,
                cancelledAt: sql`clock_timestamp()`,
                updatedAt,
              })
              .where(eq(votingSessions.id, id));
            break;
        }
      });
    } catch (error: unknown) {
      if (isPostgresError(error, "23505")) throw new SessionAlreadyRunningError();
      throw error;
    }
    if (expired) throw new SessionExpiredError();
    const session = await this.get(id);
    if (!session) throw new SessionNotFoundError();
    return session;
  },
};
