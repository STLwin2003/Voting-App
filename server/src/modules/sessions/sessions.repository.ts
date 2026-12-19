import { and, asc, desc, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";
import { getDatabase, type Database } from "../../db/index.js";
import {
  contestants,
  events,
  majors,
  roundOneConfirmedWinners,
  roundOneResultScopes,
  roundOneSessionMajors,
  roundTwoFinalists,
  roundTwoSessionSources,
  votingSessions,
} from "../../db/schema/index.js";
import type {
  CreateSessionInput,
  SessionAction,
  SessionListQuery,
  UpdateSessionInput,
} from "./sessions.schemas.js";
import { prepareTieBreakFinalists } from "../voting/tie-break/tie-break.repository.js";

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
  sourceRoundOneSessionId: string | null;
  sourceRoundOneSessionName: string | null;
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

export class SessionRoundTwoSourceError extends Error {
  constructor(message: string, readonly statusCode: 400 | 409 = 409) {
    super(message);
    this.name = "SessionRoundTwoSourceError";
  }
}

export class SessionRoundTwoResultsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionRoundTwoResultsError";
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

function isPostgresConstraint(error: unknown, code: string, constraintName: string): boolean {
  return isPostgresError(error, code) && typeof error === "object" && error !== null &&
    "constraint_name" in error && error.constraint_name === constraintName;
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
  sourceRoundOneSessionId: sql<string | null>`(
    SELECT source_round_one_session_id FROM round_two_session_sources
    WHERE session_id = ${votingSessions.id}
  )`,
  sourceRoundOneSessionName: sql<string | null>`(
    SELECT source.name FROM round_two_session_sources AS source_link
    INNER JOIN voting_sessions AS source ON source.id = source_link.source_round_one_session_id
    WHERE source_link.session_id = ${votingSessions.id}
  )`,
  roundTwoStartIssue: sql<string | null>`CASE
    WHEN ${votingSessions.type} <> 'ROUND_2' THEN NULL
    WHEN NOT EXISTS (SELECT 1 FROM round_two_session_sources link WHERE link.session_id = ${votingSessions.id})
      THEN 'Assign a completed Round 1 source session before starting.'
    WHEN NOT EXISTS (
      SELECT 1 FROM round_two_session_sources link
      INNER JOIN voting_sessions source ON source.id = link.source_round_one_session_id
      WHERE link.session_id = ${votingSessions.id} AND source.type = 'ROUND_1'
        AND source.status = 'COMPLETED' AND source.event_id = ${votingSessions.eventId}
    ) THEN 'The selected source must be a completed Round 1 session for this event.'
    WHEN NOT EXISTS (
      SELECT 1 FROM round_two_session_sources link
      INNER JOIN round_one_session_majors required ON required.session_id = link.source_round_one_session_id
      WHERE link.session_id = ${votingSessions.id}
    ) THEN 'The source Round 1 session has no required-major snapshot.'
    WHEN EXISTS (
      SELECT 1 FROM round_two_session_sources link
      INNER JOIN round_one_result_scopes scope ON scope.source_session_id = link.source_round_one_session_id
      WHERE link.session_id = ${votingSessions.id} AND scope.status = 'TIED'
    ) THEN 'Resolve tied Round 1 results before starting Round 2.'
    WHEN EXISTS (
      SELECT 1 FROM round_two_session_sources link
      INNER JOIN round_one_result_scopes scope ON scope.source_session_id = link.source_round_one_session_id
      WHERE link.session_id = ${votingSessions.id} AND scope.status = 'NO_VOTES'
    ) THEN 'A required Round 1 category has no votes; review the source session.'
    WHEN EXISTS (
      SELECT 1 FROM round_two_session_sources link
      INNER JOIN round_one_session_majors required ON required.session_id = link.source_round_one_session_id
      CROSS JOIN (VALUES ('KING'::contestant_category), ('QUEEN'::contestant_category)) AS category(value)
      LEFT JOIN round_one_result_scopes scope ON scope.source_session_id = link.source_round_one_session_id
        AND scope.major_id = required.major_id AND scope.category = category.value
      WHERE link.session_id = ${votingSessions.id} AND (scope.id IS NULL OR scope.status <> 'CONFIRMED')
    ) THEN 'Confirm every required King and Queen Round 1 result before starting Round 2.'
    WHEN EXISTS (
      SELECT 1 FROM round_two_session_sources link
      INNER JOIN round_one_session_majors required ON required.session_id = link.source_round_one_session_id
      WHERE link.session_id = ${votingSessions.id}
        AND (SELECT count(*) FROM round_one_confirmed_winners winner
          WHERE winner.source_session_id = link.source_round_one_session_id) <
          (SELECT count(*) * 2 FROM round_one_session_majors required_count
          WHERE required_count.session_id = link.source_round_one_session_id)
    ) THEN 'A confirmed King or Queen winner is missing from the source results.'
    ELSE NULL
  END`,
};

async function validateRoundTwoSource(
  transaction: SessionTransaction,
  sourceSessionId: string,
  eventId: string,
) {
  const [source] = await transaction.select({
    id: votingSessions.id,
    eventId: votingSessions.eventId,
    type: votingSessions.type,
    status: votingSessions.status,
  }).from(votingSessions).where(eq(votingSessions.id, sourceSessionId)).for("share");
  if (!source) throw new SessionRoundTwoSourceError("Select an existing completed Round 1 source session", 400);
  if (source.type !== "ROUND_1") {
    throw new SessionRoundTwoSourceError("The Round 2 source must be a Round 1 session", 400);
  }
  if (source.eventId !== eventId) {
    throw new SessionRoundTwoSourceError("The source session must belong to the same event", 400);
  }
  if (source.status !== "COMPLETED") {
    throw new SessionRoundTwoSourceError("The source Round 1 session must be completed", 409);
  }
}

async function prepareRoundTwoFinalists(
  transaction: SessionTransaction,
  sessionId: string,
  eventId: string,
) {
  const [link] = await transaction.select({ sourceSessionId: roundTwoSessionSources.sourceRoundOneSessionId })
    .from(roundTwoSessionSources).where(eq(roundTwoSessionSources.sessionId, sessionId)).for("share");
  if (!link) throw new SessionRoundTwoSourceError("Assign a completed Round 1 source before starting this session", 409);

  await validateRoundTwoSource(transaction, link.sourceSessionId, eventId);
  const requiredMajors = await transaction.select({ majorId: roundOneSessionMajors.majorId })
    .from(roundOneSessionMajors)
    .where(eq(roundOneSessionMajors.sessionId, link.sourceSessionId))
    .orderBy(asc(roundOneSessionMajors.majorId))
    .for("share");
  if (requiredMajors.length === 0) {
    throw new SessionRoundTwoResultsError("The source Round 1 session has no required-major snapshot");
  }
  const majorIds = requiredMajors.map((row) => row.majorId);

  // Match Round 1 result confirmation/import lock order: majors, contestants, then result scopes.
  const lockedMajors = await transaction.select({ id: majors.id }).from(majors)
    .where(inArray(majors.id, majorIds)).orderBy(asc(majors.id)).for("share");
  if (lockedMajors.length !== majorIds.length) {
    throw new SessionRoundTwoResultsError("The source Round 1 major snapshot is incomplete");
  }
  const lockedContestants = await transaction.select({
    id: contestants.id,
    majorId: contestants.majorId,
    category: contestants.category,
    bibNumber: contestants.bibNumber,
    name: contestants.name,
  }).from(contestants).where(inArray(contestants.majorId, majorIds))
    .orderBy(asc(contestants.majorId), asc(contestants.category), asc(contestants.id)).for("share");

  const scopes = await transaction.select({
    majorId: roundOneResultScopes.majorId,
    category: roundOneResultScopes.category,
    status: roundOneResultScopes.status,
  }).from(roundOneResultScopes)
    .where(and(
      eq(roundOneResultScopes.sourceSessionId, link.sourceSessionId),
      inArray(roundOneResultScopes.majorId, majorIds),
    ))
    .orderBy(asc(roundOneResultScopes.majorId), asc(roundOneResultScopes.category))
    .for("share");
  const expectedCount = majorIds.length * 2;
  if (scopes.length !== expectedCount) {
    throw new SessionRoundTwoResultsError("Round 1 results are incomplete. Refresh the source results before starting Round 2.");
  }
  const unresolved = scopes.find((scope) => scope.status !== "CONFIRMED");
  if (unresolved) {
    const reason = unresolved.status === "TIED" ? "contains a tied result"
      : unresolved.status === "NO_VOTES" ? "contains a category with no votes"
      : "has an unconfirmed result";
    throw new SessionRoundTwoResultsError(`Round 1 results are incomplete: a required category ${reason}.`);
  }

  const winners = await transaction.select({
    id: roundOneConfirmedWinners.id,
    majorId: roundOneConfirmedWinners.majorId,
    category: roundOneConfirmedWinners.category,
    contestantId: roundOneConfirmedWinners.contestantId,
  }).from(roundOneConfirmedWinners)
    .where(eq(roundOneConfirmedWinners.sourceSessionId, link.sourceSessionId))
    .orderBy(asc(roundOneConfirmedWinners.majorId), asc(roundOneConfirmedWinners.category));
  if (winners.length !== expectedCount) {
    throw new SessionRoundTwoResultsError("Every required major must have one confirmed King and Queen winner.");
  }
  const contestantById = new Map(lockedContestants.map((contestant) => [contestant.id, contestant]));
  const winnerKeys = new Set<string>();
  const finalists = winners.map((winner) => {
    const key = `${winner.majorId}:${winner.category}`;
    const contestant = contestantById.get(winner.contestantId);
    if (!majorIds.includes(winner.majorId) || winnerKeys.has(key) || !contestant ||
        contestant.majorId !== winner.majorId || contestant.category !== winner.category) {
      throw new SessionRoundTwoResultsError("A confirmed winner no longer matches the source session results.");
    }
    winnerKeys.add(key);
    return {
      sessionId,
      sourceRoundOneSessionId: link.sourceSessionId,
      contestantId: winner.contestantId,
      category: winner.category,
      sourceMajorId: winner.majorId,
      confirmedWinnerId: winner.id,
      bibNumberSnapshot: contestant.bibNumber,
      displayNameSnapshot: contestant.name,
    };
  });
  if (winnerKeys.size !== expectedCount || finalists.some((finalist) => !scopes.some((scope) =>
    scope.majorId === finalist.sourceMajorId && scope.category === finalist.category && scope.status === "CONFIRMED"))) {
    throw new SessionRoundTwoResultsError("Confirmed Round 1 results do not cover every required category.");
  }
  await transaction.insert(roundTwoFinalists).values(finalists);
}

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
      const { sourceRoundOneSessionId, ...sessionInput } = input;
      const created = await getDatabase().transaction(async (transaction) => {
        if (sessionInput.type === "ROUND_2") {
          if (!sourceRoundOneSessionId) {
            throw new SessionRoundTwoSourceError("A completed Round 1 source session is required for Round 2", 400);
          }
          await validateRoundTwoSource(transaction, sourceRoundOneSessionId, sessionInput.eventId);
        } else if (sessionInput.type === "TIE_BREAK") {
          throw new SessionRoundTwoSourceError("Tie-break sessions must be created from an unresolved Round 1 tie");
        } else if (sourceRoundOneSessionId) {
          throw new SessionRoundTwoSourceError("A source session can only be assigned to Round 2", 400);
        }
        const [row] = await transaction.insert(votingSessions).values(sessionInput).returning({ id: votingSessions.id });
        if (row && sourceRoundOneSessionId) {
          await transaction.insert(roundTwoSessionSources).values({
            sessionId: row.id,
            sourceRoundOneSessionId,
          });
        }
        return row;
      });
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
          .select({
            id: votingSessions.id,
            eventId: votingSessions.eventId,
            type: votingSessions.type,
            status: votingSessions.status,
            startedAt: votingSessions.startedAt,
          })
          .from(votingSessions)
          .where(eq(votingSessions.id, id))
          .for("update");
        if (!current) throw new SessionNotFoundError();
        expired = (await expireLockedSession(transaction, id)).length > 0;
        if (expired) return;
        if (current.status !== "DRAFT" && current.status !== "READY") {
          throw new InvalidSessionTransitionError("edit");
        }
        const { sourceRoundOneSessionId, ...sessionInput } = input;
        const targetType = input.type ?? current.type;
        if (current.type === "ROUND_2" && input.eventId && input.eventId !== current.eventId) {
          throw new SessionRoundTwoSourceError("The event cannot be changed after a Round 1 source has been assigned");
        }
        if (targetType === "ROUND_2" && current.type !== "ROUND_2" && sourceRoundOneSessionId === undefined) {
          throw new SessionRoundTwoSourceError("Select a completed Round 1 source when changing a session to Round 2", 400);
        }
        if (targetType !== "ROUND_2" && sourceRoundOneSessionId !== undefined) {
          throw new SessionRoundTwoSourceError("A source session can only be assigned to Round 2", 400);
        }
        if (sourceRoundOneSessionId !== undefined) {
          if (targetType !== "ROUND_2" || current.startedAt) {
            throw new SessionRoundTwoSourceError("The source can only be assigned to an unstarted Round 2 session");
          }
          const [finalistCountRow] = await transaction.select({
            count: sql<number>`count(*)::integer`,
          }).from(roundTwoFinalists).where(eq(roundTwoFinalists.sessionId, id));
          if ((finalistCountRow?.count ?? 0) > 0) {
            throw new SessionRoundTwoSourceError("The source cannot be changed after finalist preparation");
          }
          const targetEventId = input.eventId ?? current.eventId;
          await validateRoundTwoSource(transaction, sourceRoundOneSessionId, targetEventId);
          await transaction.update(votingSessions)
            .set({ ...sessionInput, updatedAt: sql`clock_timestamp()` })
            .where(eq(votingSessions.id, id));
          await transaction.insert(roundTwoSessionSources).values({
            sessionId: id,
            sourceRoundOneSessionId,
          }).onConflictDoUpdate({
            target: roundTwoSessionSources.sessionId,
            set: { sourceRoundOneSessionId },
          });
          return;
        }
        if (targetType !== "ROUND_2" && current.type === "ROUND_2") {
          throw new SessionRoundTwoSourceError("A session with a Round 2 source cannot be changed to another type");
        }
        if (input.eventId && current.type === "ROUND_2") {
          const [source] = await transaction.select({
            sourceSessionId: roundTwoSessionSources.sourceRoundOneSessionId,
          }).from(roundTwoSessionSources).where(eq(roundTwoSessionSources.sessionId, id));
          if (source) await validateRoundTwoSource(transaction, source.sourceSessionId, input.eventId);
        }
        await transaction
          .update(votingSessions)
          .set({ ...sessionInput, updatedAt: sql`clock_timestamp()` })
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
            eventId: votingSessions.eventId,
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
            } else if (current.type === "ROUND_2") {
              await prepareRoundTwoFinalists(transaction, id, current.eventId);
            } else if (current.type === "TIE_BREAK") {
              await prepareTieBreakFinalists(transaction, id);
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
      if (isPostgresConstraint(error, "23505", "voting_sessions_one_running_per_event_unique")) {
        throw new SessionAlreadyRunningError();
      }
      throw error;
    }
    if (expired) throw new SessionExpiredError();
    const session = await this.get(id);
    if (!session) throw new SessionNotFoundError();
    return session;
  },
};
