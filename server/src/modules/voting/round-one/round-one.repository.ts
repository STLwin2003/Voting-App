import { and, eq, inArray, sql } from "drizzle-orm";
import { getDatabase, type Database } from "../../../db/index.js";
import {
  contestants,
  events,
  majors,
  roundOneBallots,
  roundOneParticipation,
  roundOneSessionMajors,
  users,
  votingSessions,
} from "../../../db/schema/index.js";

type VotingTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export class RoundOneVotingError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = "RoundOneVotingError"; }
}

function isPostgresError(error: unknown, code: string, constraint?: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code &&
    (constraint === undefined || ("constraint" in error && error.constraint === constraint));
}

async function getEligibleSession(transaction: VotingTransaction, sessionId: string, lock = false) {
  const query = transaction.select({
    id: votingSessions.id,
    name: votingSessions.name,
    eventId: votingSessions.eventId,
    type: votingSessions.type,
    status: votingSessions.status,
    deadlineAt: votingSessions.deadlineAt,
  }).from(votingSessions).where(eq(votingSessions.id, sessionId));
  const [session] = lock ? await query.for("share") : await query;
  if (!session) throw new RoundOneVotingError(404, "Round 1 session was not found");
  if (session.type !== "ROUND_1" || session.status !== "RUNNING" || !session.deadlineAt) {
    throw new RoundOneVotingError(409, "Round 1 session is not accepting votes");
  }
  return session;
}

async function assertDatabaseDeadline(transaction: VotingTransaction, sessionId: string) {
  const [deadline] = await transaction.select({ valid: sql<boolean>`${votingSessions.deadlineAt} > clock_timestamp()` })
    .from(votingSessions).where(eq(votingSessions.id, sessionId)).limit(1);
  if (!deadline?.valid) {
    throw new RoundOneVotingError(409, "Round 1 session has expired");
  }
}

async function captureAcceptedAt(transaction: VotingTransaction, sessionId: string): Promise<string> {
  const [acceptance] = await transaction.execute<{ accepted_at: string }>(sql`
    WITH acceptance AS MATERIALIZED (
      SELECT clock_timestamp() AS accepted_at
    )
    SELECT to_char(acceptance.accepted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS accepted_at
    FROM acceptance
    INNER JOIN voting_sessions AS session ON session.id = ${sessionId}::uuid
    WHERE acceptance.accepted_at <= session.deadline_at
  `);
  if (!acceptance) throw new RoundOneVotingError(409, "Round 1 session has expired");
  return acceptance.accepted_at;
}

async function assertActiveEvent(transaction: VotingTransaction, eventId: string) {
  const [event] = await transaction.select({ status: events.status }).from(events)
    .where(eq(events.id, eventId)).for("share");
  if (event?.status !== "ACTIVE") throw new RoundOneVotingError(409, "The voting event is not active");
}

async function assertStudent(transaction: VotingTransaction, voterId: string) {
  const [user] = await transaction.select({ role: users.role, status: users.status }).from(users)
    .where(eq(users.id, voterId)).for("update");
  if (!user || user.role !== "STUDENT" || user.status !== "ACTIVE") {
    throw new RoundOneVotingError(403, "Only active students can vote");
  }
}

async function requiredScope(transaction: VotingTransaction, sessionId: string, majorId: string) {
  const [scope] = await transaction.select({ majorId: roundOneSessionMajors.majorId, isActive: majors.isActive })
    .from(roundOneSessionMajors)
    .innerJoin(majors, eq(roundOneSessionMajors.majorId, majors.id))
    .where(and(eq(roundOneSessionMajors.sessionId, sessionId), eq(roundOneSessionMajors.majorId, majorId)))
    .for("share", { of: majors });
  if (!scope) throw new RoundOneVotingError(404, "Major is not required for this session");
  if (!scope.isActive) throw new RoundOneVotingError(409, "This major is currently unavailable for voting");
  return scope;
}

export const roundOneVotingRepository = {
  async listSessions(voterId: string) {
    const database = getDatabase();
    await database.transaction((transaction) => assertStudent(transaction, voterId));
    return database.select({
      id: votingSessions.id,
      name: votingSessions.name,
      eventId: events.id,
      eventName: events.name,
    }).from(votingSessions)
      .innerJoin(events, eq(votingSessions.eventId, events.id))
      .where(and(
        eq(votingSessions.type, "ROUND_1"),
        eq(votingSessions.status, "RUNNING"),
        eq(events.status, "ACTIVE"),
        sql`${votingSessions.deadlineAt} > clock_timestamp()`,
      ))
      .orderBy(votingSessions.createdAt, votingSessions.id);
  },

  async getProgress(voterId: string, sessionId: string) {
    return getDatabase().transaction(async (transaction) => {
      await assertStudent(transaction, voterId);
      const session = await getEligibleSession(transaction, sessionId, true);
      await assertActiveEvent(transaction, session.eventId);
      await assertDatabaseDeadline(transaction, session.id);
      const scopes = await transaction.select({
        majorId: majors.id,
        majorName: majors.name,
        majorCode: majors.code,
        isActive: majors.isActive,
        completedAt: roundOneParticipation.completedAt,
      }).from(roundOneSessionMajors)
        .innerJoin(majors, eq(roundOneSessionMajors.majorId, majors.id))
        .leftJoin(roundOneParticipation, and(
          eq(roundOneParticipation.sessionId, roundOneSessionMajors.sessionId),
          eq(roundOneParticipation.majorId, roundOneSessionMajors.majorId),
          eq(roundOneParticipation.voterId, voterId),
        ))
        .where(eq(roundOneSessionMajors.sessionId, sessionId))
        .orderBy(majors.name, majors.id);
      const completed = scopes.filter((scope) => scope.completedAt !== null).length;
      return {
        session: { id: session.id, name: session.name, deadlineAt: session.deadlineAt },
        totalMajors: scopes.length,
        completedMajors: completed,
        pendingMajors: scopes.length - completed,
        majors: scopes.map((scope) => ({
          id: scope.majorId,
          name: scope.majorName,
          code: scope.majorCode,
          completed: scope.completedAt !== null,
          completedAt: scope.completedAt,
          available: scope.isActive && scope.completedAt === null,
        })),
      };
    });
  },

  async listContestants(voterId: string, sessionId: string, majorId: string) {
    return getDatabase().transaction(async (transaction) => {
      await assertStudent(transaction, voterId);
      const session = await getEligibleSession(transaction, sessionId, true);
      await assertActiveEvent(transaction, session.eventId);
      await assertDatabaseDeadline(transaction, session.id);
      await requiredScope(transaction, sessionId, majorId);
      const existing = await transaction.select({ id: roundOneParticipation.id })
        .from(roundOneParticipation)
        .where(and(eq(roundOneParticipation.sessionId, sessionId), eq(roundOneParticipation.voterId, voterId), eq(roundOneParticipation.majorId, majorId)))
        .limit(1);
      if (existing.length) throw new RoundOneVotingError(409, "You have already voted for this major");
      return transaction.select({ id: contestants.id, bibNumber: contestants.bibNumber, name: contestants.name, category: contestants.category })
        .from(contestants).where(eq(contestants.majorId, majorId)).orderBy(contestants.category, contestants.bibNumber);
    });
  },

  async submitBallot(input: { voterId: string; sessionId: string; majorId: string; kingBibNumber: string; queenBibNumber: string }) {
    try {
      return await getDatabase().transaction(async (transaction) => {
        await assertStudent(transaction, input.voterId);
        const session = await getEligibleSession(transaction, input.sessionId, true);
        await assertActiveEvent(transaction, session.eventId);
        await requiredScope(transaction, input.sessionId, input.majorId);

        const existingParticipation = await transaction.select({ id: roundOneParticipation.id })
          .from(roundOneParticipation)
          .where(and(
            eq(roundOneParticipation.sessionId, input.sessionId),
            eq(roundOneParticipation.voterId, input.voterId),
            eq(roundOneParticipation.majorId, input.majorId),
          ))
          .limit(1);
        if (existingParticipation.length) throw new RoundOneVotingError(409, "You have already voted for this major");

        const selected = await transaction.select({
          id: contestants.id,
          bibNumber: contestants.bibNumber,
          category: contestants.category,
          majorId: contestants.majorId,
        }).from(contestants)
          .where(and(eq(contestants.majorId, input.majorId), inArray(contestants.bibNumber, [input.kingBibNumber, input.queenBibNumber])))
          .orderBy(contestants.id)
          .for("share");
        const king = selected.find((candidate) => candidate.bibNumber === input.kingBibNumber);
        const queen = selected.find((candidate) => candidate.bibNumber === input.queenBibNumber);
        if (!king || king.category !== "KING" || king.majorId !== input.majorId) {
          throw new RoundOneVotingError(400, "KING Bib Number is invalid for this major");
        }
        if (!queen || queen.category !== "QUEEN" || queen.majorId !== input.majorId) {
          throw new RoundOneVotingError(400, "QUEEN Bib Number is invalid for this major");
        }
        if (king.id === queen.id) throw new RoundOneVotingError(400, "KING and QUEEN must be different contestants");

        // Acceptance is the database decision point after every required lock
        // and validation. The stored timestamp preserves PostgreSQL microseconds.
        const acceptedAt = await captureAcceptedAt(transaction, input.sessionId);
        const acceptedAtValue = sql`${acceptedAt}::timestamptz`;
        await transaction.insert(roundOneParticipation).values({
          sessionId: input.sessionId,
          voterId: input.voterId,
          majorId: input.majorId,
          completedAt: acceptedAtValue,
        });
        const [ballot] = await transaction.insert(roundOneBallots).values({
          sessionId: input.sessionId,
          majorId: input.majorId,
          kingContestantId: king.id,
          kingCategory: "KING",
          queenContestantId: queen.id,
          queenCategory: "QUEEN",
          submittedAt: acceptedAtValue,
        }).returning({ acceptedAt: sql<string>`${roundOneBallots.submittedAt}::text` });
        if (!ballot?.acceptedAt) throw new Error("Ballot insert returned no accepted timestamp");
        return { sessionId: input.sessionId, majorId: input.majorId, acceptedAt: ballot.acceptedAt };
      });
    } catch (error: unknown) {
      if (isPostgresError(error, "23505", "round_one_participation_session_voter_major_unique")) {
        throw new RoundOneVotingError(409, "You have already voted for this major");
      }
      if (isPostgresError(error, "23505")) throw new RoundOneVotingError(409, "This ballot could not be submitted twice");
      throw error;
    }
  },
};
