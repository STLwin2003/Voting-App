import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { getDatabase, type Database } from "../../../db/index.js";
import {
  events,
  majors,
  roundTwoFinalists,
  roundTwoParticipation,
  roundTwoSessionSources,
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
};
