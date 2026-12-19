import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDatabase, type Database } from "../../../db/index.js";
import {
  events, majors, contestants, users, votingSessions, roundOneResultScopes,
  roundOneResultCandidates, roundOneConfirmedWinners, tieBreakSessions,
  tieBreakFinalists, tieBreakResults, tieBreakResultCandidates,
  tieBreakParticipation, tieBreakBallots,
} from "../../../db/schema/index.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Category = "KING" | "QUEEN";
export class TieBreakError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = "TieBreakError"; }
}

function pg(error: unknown, code: string, constraint?: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code &&
    (constraint === undefined || ("constraint_name" in error && error.constraint_name === constraint));
}
function mapConflict(error: unknown): never | undefined {
  if (pg(error, "P0001") || pg(error, "40001") || pg(error, "40P01")) {
    throw new TieBreakError(409, "Tie-break state changed during this operation; refresh and retry");
  }
}

/** Called inside the existing session transition transaction before RUNNING is persisted. */
export async function prepareTieBreakFinalists(tx: Tx, sessionId: string): Promise<void> {
  const [metadata] = await tx.select().from(tieBreakSessions)
    .where(eq(tieBreakSessions.sessionId, sessionId)).for("update");
  if (!metadata) throw new TieBreakError(409, "Tie-break session provenance is missing");
  let values: Array<typeof tieBreakFinalists.$inferInsert>;
  if (metadata.roundNumber === 1) {
    const rows = await tx.select({ contestantId: roundOneResultCandidates.contestantId })
      .from(roundOneResultCandidates).where(and(
        eq(roundOneResultCandidates.scopeId, metadata.sourceResultScopeId),
        eq(roundOneResultCandidates.voteCount, sql`(SELECT max(vote_count) FROM round_one_result_candidates WHERE scope_id = ${metadata.sourceResultScopeId})`),
        sql`(SELECT count(*) FROM round_one_result_candidates WHERE scope_id = ${metadata.sourceResultScopeId} AND vote_count = (SELECT max(vote_count) FROM round_one_result_candidates WHERE scope_id = ${metadata.sourceResultScopeId})) >= 2`,
      )).orderBy(asc(roundOneResultCandidates.contestantId));
    if (!rows.length) throw new TieBreakError(409, "No valid tied contestants are available for this tie-break session");
    const candidates = await tx.select({ id: contestants.id, bib: contestants.bibNumber, name: contestants.name })
      .from(contestants).where(inArray(contestants.id, rows.map((row) => row.contestantId))).orderBy(asc(contestants.id)).for("share");
    if (candidates.length !== rows.length) throw new TieBreakError(409, "A tied contestant is no longer available");
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    values = rows.map((row) => {
      const candidate = byId.get(row.contestantId);
      if (!candidate) throw new TieBreakError(409, "A tied contestant is no longer available");
      return { sessionId, sourceResultScopeId: metadata.sourceResultScopeId, sourceRoundOneSessionId: metadata.sourceRoundOneSessionId,
        majorId: metadata.majorId, category: metadata.category, contestantId: candidate.id,
        bibNumberSnapshot: candidate.bib, displayNameSnapshot: candidate.name };
    });
  } else {
    const rows = await tx.select({
      contestantId: tieBreakFinalists.contestantId,
      bibNumberSnapshot: tieBreakFinalists.bibNumberSnapshot,
      displayNameSnapshot: tieBreakFinalists.displayNameSnapshot,
    }).from(tieBreakFinalists).where(and(
      eq(tieBreakFinalists.sessionId, metadata.previousSessionId!),
      sql`(SELECT status FROM tie_break_results WHERE session_id = ${metadata.previousSessionId}) = 'NO_VOTES' OR EXISTS (SELECT 1 FROM tie_break_result_candidates c WHERE c.session_id = ${metadata.previousSessionId} AND c.contestant_id = ${tieBreakFinalists.contestantId} AND c.vote_count = (SELECT max(vote_count) FROM tie_break_result_candidates WHERE session_id = ${metadata.previousSessionId}))`,
    )).orderBy(asc(tieBreakFinalists.contestantId));
    if (!rows.length) throw new TieBreakError(409, "No valid tied contestants are available for this tie-break session");
    values = rows.map((row) => ({ sessionId, sourceResultScopeId: metadata.sourceResultScopeId,
      sourceRoundOneSessionId: metadata.sourceRoundOneSessionId, majorId: metadata.majorId, category: metadata.category,
      contestantId: row.contestantId, bibNumberSnapshot: row.bibNumberSnapshot,
      displayNameSnapshot: row.displayNameSnapshot }));
  }
  await tx.insert(tieBreakFinalists).values(values);
}

export const tieBreakRepository = {
  async listUnresolved() {
    const scopes = await getDatabase().select({ id: roundOneResultScopes.id, sourceSessionId: roundOneResultScopes.sourceSessionId,
      sessionName: votingSessions.name, eventName: events.name, majorId: majors.id, majorName: majors.name,
      category: roundOneResultScopes.category, confirmedContestantId: roundOneConfirmedWinners.contestantId,
      confirmedBy: roundOneConfirmedWinners.confirmedBy, confirmedAt: roundOneConfirmedWinners.confirmedAt,
      resolutionMethod: roundOneConfirmedWinners.resolutionMethod,
      candidates: sql<Array<{ contestantId: string; bibNumber: string; name: string; voteCount: number }>>`json_agg(json_build_object('contestantId', ${roundOneResultCandidates.contestantId}, 'bibNumber', ${contestants.bibNumber}, 'name', ${contestants.name}, 'voteCount', ${roundOneResultCandidates.voteCount}) ORDER BY ${contestants.bibNumber}, ${contestants.id})` })
      .from(roundOneResultScopes).innerJoin(votingSessions, eq(roundOneResultScopes.sourceSessionId, votingSessions.id))
      .innerJoin(events, eq(votingSessions.eventId, events.id)).innerJoin(majors, eq(roundOneResultScopes.majorId, majors.id))
      .innerJoin(roundOneResultCandidates, eq(roundOneResultCandidates.scopeId, roundOneResultScopes.id))
      .innerJoin(contestants, eq(roundOneResultCandidates.contestantId, contestants.id))
      .leftJoin(roundOneConfirmedWinners, and(eq(roundOneConfirmedWinners.sourceSessionId, roundOneResultScopes.sourceSessionId),
        eq(roundOneConfirmedWinners.majorId, roundOneResultScopes.majorId), eq(roundOneConfirmedWinners.category, roundOneResultScopes.category)))
      .where(or(eq(roundOneResultScopes.status, "TIED"), and(eq(roundOneResultScopes.status, "CONFIRMED"),
        eq(roundOneConfirmedWinners.resolutionMethod, "TIE_BREAK"))))
      .groupBy(roundOneResultScopes.id, votingSessions.name, events.name, majors.id, roundOneConfirmedWinners.contestantId,
        roundOneConfirmedWinners.confirmedBy, roundOneConfirmedWinners.confirmedAt, roundOneConfirmedWinners.resolutionMethod)
      .orderBy(asc(events.name), asc(majors.name), asc(roundOneResultScopes.category));
    return Promise.all(scopes.map(async (scope) => ({ ...scope,
      chain: await getDatabase().select({ sessionId: tieBreakSessions.sessionId, name: votingSessions.name,
        status: votingSessions.status, roundNumber: tieBreakSessions.roundNumber, previousSessionId: tieBreakSessions.previousSessionId,
        resultStatus: tieBreakResults.status, winnerContestantId: tieBreakResults.winnerContestantId })
        .from(tieBreakSessions).innerJoin(votingSessions, eq(tieBreakSessions.sessionId, votingSessions.id))
        .leftJoin(tieBreakResults, eq(tieBreakSessions.sessionId, tieBreakResults.sessionId))
        .where(eq(tieBreakSessions.sourceResultScopeId, scope.id)).orderBy(asc(tieBreakSessions.roundNumber))
    })));
  },

  async create(input: { scopeId: string; durationSeconds: number; name: string }) {
    try {
      return await getDatabase().transaction(async (tx) => {
        const [scopeIdentity] = await tx.select({ id: roundOneResultScopes.id,
          sourceSessionId: roundOneResultScopes.sourceSessionId }).from(roundOneResultScopes)
          .where(eq(roundOneResultScopes.id, input.scopeId));
        if (!scopeIdentity) throw new TieBreakError(404, "Round 1 result scope was not found");
        const [source] = await tx.select({ id: votingSessions.id, type: votingSessions.type,
          status: votingSessions.status, eventId: votingSessions.eventId }).from(votingSessions)
          .where(eq(votingSessions.id, scopeIdentity.sourceSessionId)).for("share");
        if (!source || source.type !== "ROUND_1" || source.status !== "COMPLETED") {
          throw new TieBreakError(409, "Tie-break source must be a completed Round 1 session");
        }
        const [scope] = await tx.select({ id: roundOneResultScopes.id, sourceSessionId: roundOneResultScopes.sourceSessionId,
          majorId: roundOneResultScopes.majorId, category: roundOneResultScopes.category, status: roundOneResultScopes.status })
          .from(roundOneResultScopes).where(eq(roundOneResultScopes.id, input.scopeId)).for("update");
        if (!scope || scope.sourceSessionId !== source.id) throw new TieBreakError(409, "Round 1 result scope changed during this operation");
        if (scope.status !== "TIED" || await tx.select({ id: roundOneConfirmedWinners.id }).from(roundOneConfirmedWinners)
          .where(and(eq(roundOneConfirmedWinners.sourceSessionId, scope.sourceSessionId), eq(roundOneConfirmedWinners.majorId, scope.majorId), eq(roundOneConfirmedWinners.category, scope.category))).then((rows) => rows.length)) {
          throw new TieBreakError(409, "This result scope is not an unresolved tie");
        }
        const prior = await tx.select({ sessionId: tieBreakSessions.sessionId, roundNumber: tieBreakSessions.roundNumber,
          status: tieBreakResults.status, lifecycle: votingSessions.status })
          .from(tieBreakSessions).innerJoin(votingSessions, eq(tieBreakSessions.sessionId, votingSessions.id))
          .leftJoin(tieBreakResults, eq(tieBreakSessions.sessionId, tieBreakResults.sessionId))
          .where(eq(tieBreakSessions.sourceResultScopeId, input.scopeId)).orderBy(desc(tieBreakSessions.roundNumber)).limit(1);
        let previousSessionId: string | null = null;
        let roundNumber = 1;
        if (prior.length) {
          const last = prior[0]!;
          if (last.lifecycle !== "COMPLETED" || (last.status !== "TIED" && last.status !== "NO_VOTES")) {
            throw new TieBreakError(409, "The preceding tie-break round must be completed and resolved before continuing");
          }
          previousSessionId = last.sessionId;
          roundNumber = last.roundNumber + 1;
        }
        const [session] = await tx.insert(votingSessions).values({ eventId: source.eventId, name: input.name,
          type: "TIE_BREAK", durationSeconds: input.durationSeconds }).returning({ id: votingSessions.id });
        if (!session) throw new Error("Tie-break session insert returned no row");
        await tx.insert(tieBreakSessions).values({ sessionId: session.id, sourceResultScopeId: scope.id,
          sourceRoundOneSessionId: scope.sourceSessionId, majorId: scope.majorId, category: scope.category as Category,
          roundNumber, previousSessionId });
        return { sessionId: session.id, roundNumber };
      });
    } catch (error) {
      if (pg(error, "23505", "tie_break_sessions_scope_round_unique")) throw new TieBreakError(409, "A tie-break round already exists for this source");
      mapConflict(error);
      throw error;
    }
  },

  async getAdminChain(scopeId: string) {
    const [scope] = await getDatabase().select({ id: roundOneResultScopes.id, sourceSessionId: roundOneResultScopes.sourceSessionId,
      eventName: events.name, majorName: majors.name, category: roundOneResultScopes.category, status: roundOneResultScopes.status,
      candidates: sql<Array<{ contestantId: string; bibNumber: string; name: string; voteCount: number }>>`json_agg(json_build_object('contestantId', ${roundOneResultCandidates.contestantId}, 'bibNumber', ${contestants.bibNumber}, 'name', ${contestants.name}, 'voteCount', ${roundOneResultCandidates.voteCount}) ORDER BY ${contestants.bibNumber}, ${contestants.id})` })
      .from(roundOneResultScopes).innerJoin(votingSessions, eq(roundOneResultScopes.sourceSessionId, votingSessions.id))
      .innerJoin(events, eq(votingSessions.eventId, events.id)).innerJoin(majors, eq(roundOneResultScopes.majorId, majors.id))
      .innerJoin(roundOneResultCandidates, eq(roundOneResultCandidates.scopeId, roundOneResultScopes.id))
      .innerJoin(contestants, eq(roundOneResultCandidates.contestantId, contestants.id))
      .leftJoin(roundOneConfirmedWinners, and(eq(roundOneConfirmedWinners.sourceSessionId, roundOneResultScopes.sourceSessionId),
        eq(roundOneConfirmedWinners.majorId, roundOneResultScopes.majorId), eq(roundOneConfirmedWinners.category, roundOneResultScopes.category)))
      .where(eq(roundOneResultScopes.id, scopeId)).groupBy(roundOneResultScopes.id, votingSessions.name, events.name, majors.id);
    if (!scope) throw new TieBreakError(404, "Tie-break source was not found");
    const rounds = await getDatabase().select({ sessionId: tieBreakSessions.sessionId, roundNumber: tieBreakSessions.roundNumber,
      previousSessionId: tieBreakSessions.previousSessionId, name: votingSessions.name, lifecycle: votingSessions.status,
      resultStatus: tieBreakResults.status, winnerContestantId: tieBreakResults.winnerContestantId,
      candidates: sql<Array<{ contestantId: string; bibNumber: string; name: string; voteCount: number | null }>>`json_agg(json_build_object('contestantId', ${tieBreakFinalists.contestantId}, 'bibNumber', ${tieBreakFinalists.bibNumberSnapshot}, 'name', ${tieBreakFinalists.displayNameSnapshot}, 'voteCount', ${tieBreakResultCandidates.voteCount}) ORDER BY ${tieBreakFinalists.bibNumberSnapshot}, ${tieBreakFinalists.contestantId})` })
      .from(tieBreakSessions).innerJoin(votingSessions, eq(tieBreakSessions.sessionId, votingSessions.id))
      .leftJoin(tieBreakResults, eq(tieBreakSessions.sessionId, tieBreakResults.sessionId))
      .leftJoin(tieBreakFinalists, eq(tieBreakSessions.sessionId, tieBreakFinalists.sessionId))
      .leftJoin(tieBreakResultCandidates, and(eq(tieBreakSessions.sessionId, tieBreakResultCandidates.sessionId), eq(tieBreakFinalists.contestantId, tieBreakResultCandidates.contestantId)))
      .where(eq(tieBreakSessions.sourceResultScopeId, scopeId)).groupBy(tieBreakSessions.sessionId, votingSessions.name, tieBreakResults.status, tieBreakResults.winnerContestantId)
      .orderBy(asc(tieBreakSessions.roundNumber));
    return { scope, rounds };
  },

  async refresh(sessionId: string) {
    return getDatabase().transaction(async (tx) => {
      const [session] = await tx.select({ status: votingSessions.status }).from(votingSessions)
        .where(eq(votingSessions.id, sessionId)).for("update");
      if (!session) throw new TieBreakError(404, "Tie-break session was not found");
      if (session.status !== "COMPLETED") throw new TieBreakError(409, "Only completed tie-break sessions can be refreshed");
      const [metadata] = await tx.select({ sessionId: tieBreakSessions.sessionId }).from(tieBreakSessions)
        .where(eq(tieBreakSessions.sessionId, sessionId)).for("update");
      if (!metadata) throw new TieBreakError(409, "Tie-break session provenance is missing");
      const [continuation] = await tx.select({ sessionId: tieBreakSessions.sessionId }).from(tieBreakSessions)
        .where(eq(tieBreakSessions.previousSessionId, sessionId)).limit(1);
      const [confirmed] = await tx.select({ id: roundOneConfirmedWinners.id }).from(roundOneConfirmedWinners)
        .where(eq(roundOneConfirmedWinners.resolutionSessionId, sessionId)).limit(1);
      if (continuation || confirmed) throw new TieBreakError(409, "This tie-break result is immutable after continuation or confirmation");
      const totals = await tx.select({ contestantId: tieBreakFinalists.contestantId,
        voteCount: sql<number>`count(${tieBreakBallots.id})::integer` }).from(tieBreakFinalists)
        .leftJoin(tieBreakBallots, and(eq(tieBreakBallots.sessionId, tieBreakFinalists.sessionId), eq(tieBreakBallots.contestantId, tieBreakFinalists.contestantId)))
        .where(eq(tieBreakFinalists.sessionId, sessionId)).groupBy(tieBreakFinalists.contestantId)
        .orderBy(asc(tieBreakFinalists.contestantId));
      if (!totals.length) throw new TieBreakError(409, "Tie-break finalist snapshot is missing");
      const max = Math.max(...totals.map((row) => row.voteCount));
      const leaders = totals.filter((row) => row.voteCount === max);
      const ballotTotal = totals.reduce((sum, row) => sum + row.voteCount, 0);
      const status = ballotTotal === 0 ? "NO_VOTES" : leaders.length === 1 ? "RESOLVED" : "TIED";
      const winnerContestantId = status === "RESOLVED" ? leaders[0]!.contestantId : null;
      const [existing] = await tx.select({ id: tieBreakResults.id }).from(tieBreakResults).where(eq(tieBreakResults.sessionId, sessionId));
      if (existing) {
        await tx.delete(tieBreakResultCandidates).where(eq(tieBreakResultCandidates.sessionId, sessionId));
        await tx.update(tieBreakResults).set({ status, winnerContestantId, refreshedAt: sql`clock_timestamp()` }).where(eq(tieBreakResults.sessionId, sessionId));
      } else {
        await tx.insert(tieBreakResults).values({ sessionId, status, winnerContestantId, refreshedAt: sql`clock_timestamp()` });
      }
      await tx.insert(tieBreakResultCandidates).values(totals.map((row) => ({ sessionId, ...row })));
      return { sessionId, status, winnerContestantId, candidates: totals };
    }).catch((error: unknown) => { mapConflict(error); throw error; });
  },

  async confirm(input: { scopeId: string; contestantId: string; actorId: string }) {
    try {
      return await getDatabase().transaction(async (tx) => {
        const [actor] = await tx.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, input.actorId)).for("share");
        if (actor?.status !== "ACTIVE" || (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN")) throw new TieBreakError(403, "An active Admin account is required");
        const [scope] = await tx.select({ sourceSessionId: roundOneResultScopes.sourceSessionId, majorId: roundOneResultScopes.majorId,
          category: roundOneResultScopes.category, status: roundOneResultScopes.status }).from(roundOneResultScopes)
          .where(eq(roundOneResultScopes.id, input.scopeId)).for("update");
        if (!scope) throw new TieBreakError(404, "Tie-break source was not found");
        const [existingWinner] = await tx.select({ id: roundOneConfirmedWinners.id, contestantId: roundOneConfirmedWinners.contestantId,
          resolutionMethod: roundOneConfirmedWinners.resolutionMethod, resolutionSessionId: roundOneConfirmedWinners.resolutionSessionId,
          confirmedAt: roundOneConfirmedWinners.confirmedAt }).from(roundOneConfirmedWinners)
          .where(and(eq(roundOneConfirmedWinners.sourceSessionId, scope.sourceSessionId),
            eq(roundOneConfirmedWinners.majorId, scope.majorId), eq(roundOneConfirmedWinners.category, scope.category)));
        if (scope.status === "CONFIRMED") {
          if (existingWinner?.resolutionMethod === "TIE_BREAK" && existingWinner.contestantId === input.contestantId) return existingWinner;
          throw new TieBreakError(409, "A different winner is already confirmed for this scope");
        }
        const [last] = await tx.select({ sessionId: tieBreakSessions.sessionId, status: tieBreakResults.status,
          winnerContestantId: tieBreakResults.winnerContestantId, lifecycle: votingSessions.status })
          .from(tieBreakSessions).innerJoin(votingSessions, eq(tieBreakSessions.sessionId, votingSessions.id))
          .innerJoin(tieBreakResults, eq(tieBreakSessions.sessionId, tieBreakResults.sessionId))
          .where(eq(tieBreakSessions.sourceResultScopeId, input.scopeId)).orderBy(desc(tieBreakSessions.roundNumber)).limit(1);
        if (scope.status !== "TIED" || !last || last.lifecycle !== "COMPLETED" || last.status !== "RESOLVED" || last.winnerContestantId !== input.contestantId) {
          throw new TieBreakError(409, "The final tie-break result is not ready to confirm");
        }
        const [winner] = await tx.insert(roundOneConfirmedWinners).values({ sourceSessionId: scope.sourceSessionId,
          majorId: scope.majorId, category: scope.category, contestantId: input.contestantId,
          resolutionMethod: "TIE_BREAK", resolutionSessionId: last.sessionId, confirmedBy: input.actorId })
          .returning({ id: roundOneConfirmedWinners.id, contestantId: roundOneConfirmedWinners.contestantId,
            confirmedAt: roundOneConfirmedWinners.confirmedAt });
        return winner;
      });
    } catch (error) {
      if (pg(error, "23505", "round_one_confirmed_winners_scope_unique")) throw new TieBreakError(409, "A winner was already confirmed for this scope");
      mapConflict(error);
      throw error;
    }
  },

  async listStudentSessions() {
    return getDatabase().select({ id: votingSessions.id, name: votingSessions.name, eventName: events.name,
      deadlineAt: votingSessions.deadlineAt, majorName: majors.name, category: tieBreakSessions.category, roundNumber: tieBreakSessions.roundNumber })
      .from(tieBreakSessions).innerJoin(votingSessions, eq(tieBreakSessions.sessionId, votingSessions.id))
      .innerJoin(events, eq(votingSessions.eventId, events.id)).innerJoin(majors, eq(tieBreakSessions.majorId, majors.id))
      .where(and(eq(votingSessions.type, "TIE_BREAK"), eq(votingSessions.status, "RUNNING"), eq(events.status, "ACTIVE"),
        sql`${votingSessions.deadlineAt} > clock_timestamp()`)).orderBy(asc(votingSessions.createdAt), asc(votingSessions.id));
  },

  async finalists(sessionId: string) {
    return getDatabase().transaction(async (tx) => {
      const [session] = await tx.select({ id: votingSessions.id, status: votingSessions.status, type: votingSessions.type,
        eventStatus: events.status, eligible: sql<boolean>`${votingSessions.deadlineAt} > clock_timestamp()` }).from(votingSessions)
        .innerJoin(events, eq(votingSessions.eventId, events.id)).where(eq(votingSessions.id, sessionId));
      if (!session) throw new TieBreakError(404, "Tie-break session was not found");
      if (session.type !== "TIE_BREAK" || session.status !== "RUNNING" || session.eventStatus !== "ACTIVE" || !session.eligible) {
        throw new TieBreakError(409, "Tie-break session is not accepting votes");
      }
      return tx.select({ contestantId: tieBreakFinalists.contestantId, bibNumber: tieBreakFinalists.bibNumberSnapshot,
        name: tieBreakFinalists.displayNameSnapshot }).from(tieBreakFinalists).where(eq(tieBreakFinalists.sessionId, sessionId))
        .orderBy(asc(tieBreakFinalists.bibNumberSnapshot), asc(tieBreakFinalists.contestantId));
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  },

  async participation(sessionId: string, voterId: string) {
    return getDatabase().transaction(async (tx) => {
      const [session] = await tx.select({ type: votingSessions.type, status: votingSessions.status,
        eventStatus: events.status, eligible: sql<boolean>`${votingSessions.deadlineAt} > clock_timestamp()` })
        .from(votingSessions).innerJoin(events, eq(votingSessions.eventId, events.id)).where(eq(votingSessions.id, sessionId));
      if (!session) throw new TieBreakError(404, "Tie-break session was not found");
      if (session.type !== "TIE_BREAK" || session.status !== "RUNNING" || session.eventStatus !== "ACTIVE" || !session.eligible) {
        throw new TieBreakError(409, "Tie-break session is not accepting votes");
      }
      const [row] = await tx.select({ id: tieBreakParticipation.id }).from(tieBreakParticipation)
        .where(and(eq(tieBreakParticipation.sessionId, sessionId), eq(tieBreakParticipation.voterId, voterId))).limit(1);
      return { submitted: Boolean(row) };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  },

  async submit(input: { sessionId: string; contestantId: string; voterId: string }) {
    try {
      return await getDatabase().transaction(async (tx) => {
        const [student] = await tx.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, input.voterId)).for("update");
        if (student?.status !== "ACTIVE") throw new TieBreakError(401, "An active student account is required");
        if (student.role !== "STUDENT") throw new TieBreakError(403, "Only students can vote");
        const [session] = await tx.select({ id: votingSessions.id, type: votingSessions.type, status: votingSessions.status,
          eventId: votingSessions.eventId, deadline: votingSessions.deadlineAt, eventStatus: events.status })
          .from(votingSessions).innerJoin(events, eq(votingSessions.eventId, events.id)).where(eq(votingSessions.id, input.sessionId)).for("update", { of: votingSessions });
        if (!session) throw new TieBreakError(404, "Tie-break session was not found");
        if (session.type !== "TIE_BREAK" || session.status !== "RUNNING" || session.eventStatus !== "ACTIVE") throw new TieBreakError(409, "Tie-break session is not accepting ballots");
        const [event] = await tx.select({ status: events.status }).from(events).where(eq(events.id, session.eventId)).for("share");
        if (event?.status !== "ACTIVE") throw new TieBreakError(409, "The voting event is not active");
        const [candidate] = await tx.select({ contestantId: tieBreakFinalists.contestantId }).from(tieBreakFinalists)
          .where(and(eq(tieBreakFinalists.sessionId, input.sessionId), eq(tieBreakFinalists.contestantId, input.contestantId))).for("share");
        if (!candidate) throw new TieBreakError(400, "Selected contestant is not eligible for this tie-break session");
        const [acceptance] = await tx.execute<{ accepted_at: string }>(sql`WITH accepted AS MATERIALIZED (SELECT clock_timestamp() AS at)
          SELECT to_char(accepted.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') accepted_at FROM accepted
          INNER JOIN voting_sessions s ON s.id = ${input.sessionId}::uuid WHERE accepted.at <= s.deadline_at`);
        if (!acceptance) throw new TieBreakError(409, "Tie-break session deadline has passed");
        const [participation] = await tx.insert(tieBreakParticipation).values({ sessionId: input.sessionId, voterId: input.voterId,
          acceptedAt: sql`${acceptance.accepted_at}::timestamptz` }).returning({ acceptedAt: tieBreakParticipation.acceptedAt });
        if (!participation) throw new Error("Tie-break participation insert returned no row");
        await tx.insert(tieBreakBallots).values({ sessionId: input.sessionId, contestantId: candidate.contestantId });
        return { acceptedAt: participation.acceptedAt };
      });
    } catch (error) {
      if (pg(error, "23505", "tie_break_participation_session_voter_unique")) throw new TieBreakError(409, "A ballot was already submitted for this session");
      mapConflict(error);
      throw error;
    }
  },
};
