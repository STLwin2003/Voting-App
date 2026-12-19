import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDatabase, type Database } from "../../../db/index.js";
import {
  events,
  majors,
  roundTwoBallots,
  roundTwoFinalists,
  roundTwoParticipation,
  roundTwoSessionSources,
  users,
  votingSessions,
} from "../../../db/schema/index.js";

type RoundTwoReadTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

function eligibleSessionConditions() {
  return and(
    eq(votingSessions.type, "ROUND_2"),
    eq(votingSessions.status, "RUNNING"),
    eq(events.status, "ACTIVE"),
    sql`${votingSessions.deadlineAt} > clock_timestamp()`,
    isNotNull(roundTwoSessionSources.sourceRoundOneSessionId),
  );
}

export class RoundTwoVotingError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "RoundTwoVotingError";
  }
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505" &&
    "constraint_name" in error && error.constraint_name === constraint;
}

async function captureAcceptedAt(transaction: RoundTwoReadTransaction, sessionId: string): Promise<string> {
  const [acceptance] = await transaction.execute<{ accepted_at: string }>(sql`
    WITH acceptance AS MATERIALIZED (
      SELECT clock_timestamp() AS accepted_at
    )
    SELECT to_char(acceptance.accepted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS accepted_at
    FROM acceptance
    INNER JOIN voting_sessions AS session ON session.id = ${sessionId}::uuid
    WHERE acceptance.accepted_at <= session.deadline_at
  `);
  if (!acceptance) throw new RoundTwoVotingError(409, "Round 2 session deadline has passed");
  return acceptance.accepted_at;
}

async function assertEligibleSession(transaction: RoundTwoReadTransaction, sessionId: string) {
  const [session] = await transaction.select({
    id: votingSessions.id,
    type: votingSessions.type,
    status: votingSessions.status,
    eventStatus: events.status,
    deadlineAt: votingSessions.deadlineAt,
    sourceSessionId: roundTwoSessionSources.sourceRoundOneSessionId,
    eligible: sql<boolean>`(${eligibleSessionConditions()})`,
  }).from(votingSessions)
    .innerJoin(events, eq(votingSessions.eventId, events.id))
    .leftJoin(roundTwoSessionSources, eq(roundTwoSessionSources.sessionId, votingSessions.id))
    .where(eq(votingSessions.id, sessionId));

  if (!session) throw new RoundTwoVotingError(404, "Voting session was not found");
  if (!session.eligible) {
    throw new RoundTwoVotingError(409, "Round 2 session is not accepting student requests");
  }
  return session;
}

export const roundTwoVotingRepository = {
  async listSessions() {
    return getDatabase().select({
      id: votingSessions.id,
      name: votingSessions.name,
      eventId: events.id,
      eventName: events.name,
      deadlineAt: votingSessions.deadlineAt,
    }).from(votingSessions)
      .innerJoin(events, eq(votingSessions.eventId, events.id))
      .innerJoin(roundTwoSessionSources, eq(roundTwoSessionSources.sessionId, votingSessions.id))
      .where(eligibleSessionConditions())
      .orderBy(asc(votingSessions.createdAt), asc(votingSessions.id));
  },

  async listFinalists(sessionId: string) {
    return getDatabase().transaction(async (transaction) => {
      await assertEligibleSession(transaction, sessionId);
      const rows = await transaction.select({
        finalistId: roundTwoFinalists.contestantId,
        contestantId: roundTwoFinalists.contestantId,
        bibNumber: roundTwoFinalists.bibNumberSnapshot,
        name: roundTwoFinalists.displayNameSnapshot,
        category: roundTwoFinalists.category,
        majorId: roundTwoFinalists.sourceMajorId,
        majorName: majors.name,
      }).from(roundTwoFinalists)
        .innerJoin(majors, eq(roundTwoFinalists.sourceMajorId, majors.id))
        .where(eq(roundTwoFinalists.sessionId, sessionId))
        .orderBy(asc(majors.name), asc(majors.id), asc(roundTwoFinalists.category), asc(roundTwoFinalists.bibNumberSnapshot), asc(roundTwoFinalists.contestantId));

      const groups = new Map<string, { major: { id: string; name: string }; candidates: Array<{
        finalistId: string; contestantId: string; bibNumber: string; name: string; category: "KING" | "QUEEN";
      }> }>();
      for (const row of rows) {
        let group = groups.get(row.majorId);
        if (!group) {
          group = { major: { id: row.majorId, name: row.majorName }, candidates: [] };
          groups.set(row.majorId, group);
        }
        group.candidates.push({
          finalistId: row.finalistId,
          contestantId: row.contestantId,
          bibNumber: row.bibNumber,
          name: row.name,
          category: row.category,
        });
      }
      return [...groups.values()];
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  },

  async getParticipation(sessionId: string, voterId: string) {
    return getDatabase().transaction(async (transaction) => {
      await assertEligibleSession(transaction, sessionId);
      const [participation] = await transaction.select({ id: roundTwoParticipation.id })
        .from(roundTwoParticipation)
        .where(and(
          eq(roundTwoParticipation.sessionId, sessionId),
          eq(roundTwoParticipation.voterId, voterId),
        ))
        .limit(1);
      return { submitted: Boolean(participation) };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  },

  async submitBallot(input: {
    sessionId: string;
    voterId: string;
    kingContestantId: string;
    queenContestantId: string;
  }) {
    if (input.kingContestantId === input.queenContestantId) {
      throw new RoundTwoVotingError(400, "KING and QUEEN must be different contestants");
    }
    try {
      return await getDatabase().transaction(async (transaction) => {
        const [student] = await transaction.select({ role: users.role, status: users.status })
          .from(users).where(eq(users.id, input.voterId)).for("update");
        if (!student || student.status !== "ACTIVE") {
          throw new RoundTwoVotingError(401, "Authentication required");
        }
        if (student.role !== "STUDENT") {
          throw new RoundTwoVotingError(403, "Only students can submit Round 2 ballots");
        }

        // Lock order: student, target session, source session, event, finalists in ID order.
        // The target session lock conflicts with Phase 6 lifecycle updates until this
        // transaction commits, preventing a transition from overtaking acceptance.
        const [session] = await transaction.select({
          id: votingSessions.id,
          type: votingSessions.type,
          status: votingSessions.status,
          eventId: votingSessions.eventId,
          deadlineAt: votingSessions.deadlineAt,
        }).from(votingSessions).where(eq(votingSessions.id, input.sessionId)).for("update");
        if (!session) throw new RoundTwoVotingError(404, "Voting session was not found");
        if (session.type !== "ROUND_2" || session.status !== "RUNNING" || !session.deadlineAt) {
          throw new RoundTwoVotingError(409, "Round 2 session is not accepting ballots");
        }

        const [source] = await transaction.select({
          sourceSessionId: roundTwoSessionSources.sourceRoundOneSessionId,
        }).from(roundTwoSessionSources)
          .where(eq(roundTwoSessionSources.sessionId, input.sessionId))
          .limit(1);
        if (!source) throw new RoundTwoVotingError(409, "Round 2 session source is invalid");
        const [sourceSession] = await transaction.select({
          type: votingSessions.type,
          status: votingSessions.status,
          eventId: votingSessions.eventId,
        }).from(votingSessions)
          .where(eq(votingSessions.id, source.sourceSessionId))
          .for("share");
        if (!sourceSession || sourceSession.type !== "ROUND_1" || sourceSession.status !== "COMPLETED" || sourceSession.eventId !== session.eventId) {
          throw new RoundTwoVotingError(409, "Round 2 session source is invalid");
        }

        const [event] = await transaction.select({ status: events.status }).from(events)
          .where(eq(events.id, session.eventId)).for("share");
        if (event?.status !== "ACTIVE") throw new RoundTwoVotingError(409, "The voting event is not active");

        const selected = await transaction.select({
          contestantId: roundTwoFinalists.contestantId,
          category: roundTwoFinalists.category,
        }).from(roundTwoFinalists)
          .where(and(
            eq(roundTwoFinalists.sessionId, input.sessionId),
            inArray(roundTwoFinalists.contestantId, [input.kingContestantId, input.queenContestantId]),
          ))
          .orderBy(asc(roundTwoFinalists.contestantId))
          .for("share");

        const king = selected.find((finalist) => finalist.contestantId === input.kingContestantId);
        const queen = selected.find((finalist) => finalist.contestantId === input.queenContestantId);
        if (!king) throw new RoundTwoVotingError(404, "KING finalist was not found for this session");
        if (!queen) throw new RoundTwoVotingError(404, "QUEEN finalist was not found for this session");
        if (king.category !== "KING") throw new RoundTwoVotingError(400, "Selected KING contestant is not a KING finalist");
        if (queen.category !== "QUEEN") throw new RoundTwoVotingError(400, "Selected QUEEN contestant is not a QUEEN finalist");

        // Capture one PostgreSQL timestamp after all locks and validations, then
        // reuse it for participation only. The ballot deliberately has no timestamp.
        const acceptedAt = await captureAcceptedAt(transaction, input.sessionId);
        const acceptedAtValue = sql`${acceptedAt}::timestamptz`;
        const [participation] = await transaction.insert(roundTwoParticipation).values({
          sessionId: input.sessionId,
          voterId: input.voterId,
          acceptedAt: acceptedAtValue,
        }).returning({
          acceptedAt: sql<string>`to_char(${roundTwoParticipation.acceptedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        });
        if (!participation) throw new Error("Round 2 participation insert returned no row");

        await transaction.insert(roundTwoBallots).values({
          sessionId: input.sessionId,
          kingContestantId: king.contestantId,
          kingCategory: "KING",
          queenContestantId: queen.contestantId,
          queenCategory: "QUEEN",
        });

        return { sessionId: input.sessionId, acceptedAt: participation.acceptedAt };
      });
    } catch (error: unknown) {
      if (isUniqueViolation(error, "round_two_participation_session_voter_unique")) {
        throw new RoundTwoVotingError(409, "A Round 2 ballot has already been submitted");
      }
      throw error;
    }
  },
};
