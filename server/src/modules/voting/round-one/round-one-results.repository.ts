import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDatabase, type Database } from "../../../db/index.js";
import {
  contestants,
  majors,
  roundOneBallots,
  roundOneConfirmedWinners,
  roundOneResultCandidates,
  roundOneResultScopes,
  roundOneSessionMajors,
  users,
  votingSessions,
} from "../../../db/schema/index.js";

export type RoundOneResultCategory = "KING" | "QUEEN";
export type RoundOneResultStatus = "READY" | "TIED" | "NO_VOTES" | "CONFIRMED";

type ResultsTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type RequiredMajor = { id: string; name: string };
type ContestantRecord = {
  id: string;
  majorId: string;
  category: RoundOneResultCategory;
  bibNumber: string;
  name: string;
};
type CandidateResult = ContestantRecord & { voteCount: number };

export class RoundOneResultsError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "RoundOneResultsError";
  }
}

function mapExpectedDatabaseConflict(error: unknown): never | undefined {
  if (isPostgresError(error, "23505", "round_one_confirmed_winners_scope_unique")) {
    throw new RoundOneResultsError(409, "A winner is already confirmed for this result scope");
  }
  if (isPostgresError(error, "40001") || isPostgresError(error, "40P01") || isPostgresError(error, "P0001")) {
    throw new RoundOneResultsError(409, "Round 1 results changed during this operation; refresh and retry");
  }
}

function isPostgresError(error: unknown, code: string, constraint?: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code &&
    (constraint === undefined || ("constraint" in error && error.constraint === constraint));
}

async function lockAndReadSource(transaction: ResultsTransaction, sessionId: string) {
  const [session] = await transaction.select({
    id: votingSessions.id,
    name: votingSessions.name,
    type: votingSessions.type,
    status: votingSessions.status,
  }).from(votingSessions).where(eq(votingSessions.id, sessionId)).for("share");
  if (!session) throw new RoundOneResultsError(404, "Round 1 session was not found");
  if (session.type !== "ROUND_1" || session.status !== "COMPLETED") {
    throw new RoundOneResultsError(409, "Results require a completed Round 1 session");
  }
  return session;
}

async function readRequiredMajors(transaction: ResultsTransaction, sessionId: string): Promise<RequiredMajor[]> {
  const requiredMajors = await transaction.select({
    id: roundOneSessionMajors.majorId,
    name: majors.name,
  }).from(roundOneSessionMajors)
    .innerJoin(majors, eq(roundOneSessionMajors.majorId, majors.id))
    .where(eq(roundOneSessionMajors.sessionId, sessionId))
    .orderBy(asc(roundOneSessionMajors.majorId));
  if (requiredMajors.length === 0) {
    throw new RoundOneResultsError(409, "The completed session has no required-major snapshot");
  }
  return requiredMajors;
}

async function lockMajors(transaction: ResultsTransaction, majorIds: string[], mode: "share" | "update") {
  const locked = await transaction.select({ id: majors.id }).from(majors)
    .where(inArray(majors.id, majorIds)).orderBy(asc(majors.id)).for(mode);
  if (locked.length !== majorIds.length) {
    throw new RoundOneResultsError(409, "A required major is no longer available");
  }
}

async function lockContestants(transaction: ResultsTransaction, majorIds: string[]): Promise<ContestantRecord[]> {
  return transaction.select({
    id: contestants.id,
    majorId: contestants.majorId,
    category: contestants.category,
    bibNumber: contestants.bibNumber,
    name: contestants.name,
  }).from(contestants).where(inArray(contestants.majorId, majorIds))
    .orderBy(asc(contestants.majorId), asc(contestants.category), asc(contestants.id))
    .for("share");
}

async function tallyCandidates(
  transaction: ResultsTransaction,
  sessionId: string,
  majorIds: string[],
  category: RoundOneResultCategory,
  lockedContestants: ContestantRecord[],
): Promise<CandidateResult[]> {
  const tallyColumn = category === "KING" ? roundOneBallots.kingContestantId : roundOneBallots.queenContestantId;
  const totals = await transaction.select({
    majorId: roundOneBallots.majorId,
    contestantId: tallyColumn,
    voteCount: sql<number>`count(*)::int`,
  }).from(roundOneBallots).where(and(
    eq(roundOneBallots.sessionId, sessionId),
    inArray(roundOneBallots.majorId, majorIds),
  )).groupBy(roundOneBallots.majorId, tallyColumn);
  const countByCandidate = new Map(totals.map((row) => [`${row.majorId}:${row.contestantId}`, row.voteCount]));
  return lockedContestants
    .filter((candidate) => candidate.category === category)
    .map((candidate) => ({
      ...candidate,
      voteCount: countByCandidate.get(`${candidate.majorId}:${candidate.id}`) ?? 0,
    }));
}

function classify(candidates: CandidateResult[]): RoundOneResultStatus {
  const maximum = candidates.reduce((max, candidate) => Math.max(max, candidate.voteCount), 0);
  if (maximum === 0) return "NO_VOTES";
  return candidates.filter((candidate) => candidate.voteCount === maximum).length === 1 ? "READY" : "TIED";
}

function scopeKey(majorId: string, category: RoundOneResultCategory): string {
  return `${majorId}:${category}`;
}

async function lockScopes(
  transaction: ResultsTransaction,
  sessionId: string,
  requiredMajors: RequiredMajor[],
  createMissing: boolean,
) {
  const values = requiredMajors.flatMap((major) => (["KING", "QUEEN"] as const).map((category) => ({
    sourceSessionId: sessionId,
    majorId: major.id,
    category,
    status: "NO_VOTES" as const,
  })));
  if (createMissing) {
    await transaction.insert(roundOneResultScopes).values(values)
      .onConflictDoNothing({ target: [roundOneResultScopes.sourceSessionId, roundOneResultScopes.majorId, roundOneResultScopes.category] });
  }
  const rows = await transaction.select({
    id: roundOneResultScopes.id,
    majorId: roundOneResultScopes.majorId,
    category: roundOneResultScopes.category,
    status: roundOneResultScopes.status,
  }).from(roundOneResultScopes)
    .where(and(
      eq(roundOneResultScopes.sourceSessionId, sessionId),
      inArray(roundOneResultScopes.majorId, requiredMajors.map((major) => major.id)),
    ))
    .orderBy(asc(roundOneResultScopes.majorId), asc(roundOneResultScopes.category))
    .for("update");
  if (rows.length !== values.length) {
    throw new RoundOneResultsError(409, "The result scopes are incomplete; refresh the session results");
  }
  return new Map(rows.map((row) => [scopeKey(row.majorId, row.category), row]));
}

async function isScopeConfirmed(
  transaction: ResultsTransaction,
  sessionId: string,
  majorId: string,
  category: RoundOneResultCategory,
): Promise<boolean> {
  const [winner] = await transaction.select({ id: roundOneConfirmedWinners.id })
    .from(roundOneConfirmedWinners).where(and(
      eq(roundOneConfirmedWinners.sourceSessionId, sessionId),
      eq(roundOneConfirmedWinners.majorId, majorId),
      eq(roundOneConfirmedWinners.category, category),
    )).limit(1);
  return Boolean(winner);
}

async function rebuildUnconfirmedScopes(
  transaction: ResultsTransaction,
  sessionId: string,
  requiredMajors: RequiredMajor[],
  scopes: Map<string, { id: string; majorId: string; category: RoundOneResultCategory; status: RoundOneResultStatus }>,
  lockedContestants: ContestantRecord[],
) {
  const majorIds = requiredMajors.map((major) => major.id);
  for (const category of ["KING", "QUEEN"] as const) {
    const tally = await tallyCandidates(transaction, sessionId, majorIds, category, lockedContestants);
    const byMajor = new Map<string, CandidateResult[]>();
    for (const candidate of tally) {
      const list = byMajor.get(candidate.majorId) ?? [];
      list.push(candidate);
      byMajor.set(candidate.majorId, list);
    }
    for (const major of requiredMajors) {
      const scope = scopes.get(scopeKey(major.id, category));
      if (!scope) throw new RoundOneResultsError(409, "A required result scope is missing");
      const confirmed = scope.status === "CONFIRMED" || await isScopeConfirmed(transaction, sessionId, major.id, category);
      if (confirmed) continue;
      const candidates = byMajor.get(major.id) ?? [];
      await transaction.delete(roundOneResultCandidates).where(eq(roundOneResultCandidates.scopeId, scope.id));
      if (candidates.length > 0) {
        await transaction.insert(roundOneResultCandidates).values(candidates.map((candidate) => ({
          scopeId: scope.id,
          sourceSessionId: sessionId,
          majorId: major.id,
          category,
          contestantId: candidate.id,
          voteCount: candidate.voteCount,
        })));
      }
      await transaction.update(roundOneResultScopes).set({
        status: classify(candidates),
        updatedAt: sql`clock_timestamp()`,
      }).where(eq(roundOneResultScopes.id, scope.id));
      scope.status = classify(candidates);
    }
  }
}

async function readAggregateResults(transaction: ResultsTransaction, sessionId: string, requiredMajors: RequiredMajor[]) {
  const scopes = await transaction.select({
    id: roundOneResultScopes.id,
    majorId: roundOneResultScopes.majorId,
    category: roundOneResultScopes.category,
    status: roundOneResultScopes.status,
    updatedAt: roundOneResultScopes.updatedAt,
  }).from(roundOneResultScopes)
    .where(and(
      eq(roundOneResultScopes.sourceSessionId, sessionId),
      inArray(roundOneResultScopes.majorId, requiredMajors.map((major) => major.id)),
    ));
  if (scopes.length !== requiredMajors.length * 2) {
    throw new RoundOneResultsError(409, "Results are incomplete; refresh the session results first");
  }
  const candidates = await transaction.select({
    scopeId: roundOneResultCandidates.scopeId,
    contestantId: contestants.id,
    majorId: roundOneResultCandidates.majorId,
    category: roundOneResultCandidates.category,
    bibNumber: contestants.bibNumber,
    name: contestants.name,
    voteCount: roundOneResultCandidates.voteCount,
  }).from(roundOneResultCandidates)
    .innerJoin(contestants, eq(roundOneResultCandidates.contestantId, contestants.id))
    .where(inArray(roundOneResultCandidates.scopeId, scopes.map((scope) => scope.id)))
    .orderBy(asc(roundOneResultCandidates.majorId), asc(roundOneResultCandidates.category), asc(contestants.bibNumber), asc(contestants.id));
  const winners = await transaction.select({
    id: roundOneConfirmedWinners.id,
    majorId: roundOneConfirmedWinners.majorId,
    category: roundOneConfirmedWinners.category,
    contestantId: roundOneConfirmedWinners.contestantId,
    resolutionMethod: roundOneConfirmedWinners.resolutionMethod,
    confirmedBy: roundOneConfirmedWinners.confirmedBy,
    confirmedAt: roundOneConfirmedWinners.confirmedAt,
  }).from(roundOneConfirmedWinners).where(eq(roundOneConfirmedWinners.sourceSessionId, sessionId));

  return requiredMajors.map((major) => ({
    major: { id: major.id, name: major.name },
    categories: (["KING", "QUEEN"] as const).map((category) => {
      const scope = scopes.find((row) => row.majorId === major.id && row.category === category);
      if (!scope) throw new RoundOneResultsError(409, "A required result scope is missing");
      const scopeCandidates = candidates.filter((candidate) => candidate.scopeId === scope.id);
      const winner = winners.find((row) => row.majorId === major.id && row.category === category);
      return {
        category,
        status: scope.status,
        updatedAt: scope.updatedAt,
        candidates: scopeCandidates.map((candidate) => ({
          contestantId: candidate.contestantId,
          bibNumber: candidate.bibNumber,
          name: candidate.name,
          voteCount: candidate.voteCount,
        })),
        winner: winner ? {
          id: winner.id,
          contestantId: winner.contestantId,
          resolutionMethod: winner.resolutionMethod,
          confirmedBy: winner.confirmedBy,
          confirmedAt: winner.confirmedAt,
        } : null,
      };
    }),
  }));
}

async function prepareAndLockCatalog(transaction: ResultsTransaction, sessionId: string, createMissingScopes: boolean) {
  const session = await lockAndReadSource(transaction, sessionId);
  const requiredMajors = await readRequiredMajors(transaction, sessionId);
  const majorIds = requiredMajors.map((major) => major.id);
  await lockMajors(transaction, majorIds, "update");
  const catalog = await lockContestants(transaction, majorIds);
  const scopes = await lockScopes(transaction, sessionId, requiredMajors, createMissingScopes);
  return { session, requiredMajors, catalog, scopes };
}

export const roundOneResultsRepository = {
  async get(sessionId: string) {
    return getDatabase().transaction(async (transaction) => {
      await lockAndReadSource(transaction, sessionId);
      const requiredMajors = await readRequiredMajors(transaction, sessionId);
      const majorIds = requiredMajors.map((major) => major.id);
      await lockMajors(transaction, majorIds, "share");
      await lockContestants(transaction, majorIds);
      return readAggregateResults(transaction, sessionId, requiredMajors);
    });
  },

  async refresh(sessionId: string) {
    try {
      return await getDatabase().transaction(async (transaction) => {
        const { requiredMajors, catalog, scopes } = await prepareAndLockCatalog(transaction, sessionId, true);
        await rebuildUnconfirmedScopes(transaction, sessionId, requiredMajors, scopes, catalog);
        return readAggregateResults(transaction, sessionId, requiredMajors);
      });
    } catch (error: unknown) {
      if (error instanceof RoundOneResultsError) throw error;
      mapExpectedDatabaseConflict(error);
      throw error;
    }
  },

  async confirm(input: {
    sessionId: string;
    majorId: string;
    category: RoundOneResultCategory;
    contestantId: string;
    actorId: string;
  }) {
    try {
      return await getDatabase().transaction(async (transaction) => {
        const { requiredMajors, catalog, scopes } = await prepareAndLockCatalog(transaction, input.sessionId, false);
        if (!requiredMajors.some((major) => major.id === input.majorId)) {
          throw new RoundOneResultsError(404, "Major is not required for this session");
        }
        const targetScope = scopes.get(scopeKey(input.majorId, input.category));
        if (!targetScope) throw new RoundOneResultsError(409, "The result scope is incomplete");

        const [actor] = await transaction.select({ role: users.role, status: users.status })
          .from(users).where(eq(users.id, input.actorId)).for("share");
        if (!actor || actor.status !== "ACTIVE" || (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN")) {
          throw new RoundOneResultsError(403, "Only active Admin or Super Admin accounts can confirm results");
        }

        const [existing] = await transaction.select({
          id: roundOneConfirmedWinners.id,
          contestantId: roundOneConfirmedWinners.contestantId,
          resolutionMethod: roundOneConfirmedWinners.resolutionMethod,
          confirmedBy: roundOneConfirmedWinners.confirmedBy,
          confirmedAt: roundOneConfirmedWinners.confirmedAt,
        }).from(roundOneConfirmedWinners).where(and(
          eq(roundOneConfirmedWinners.sourceSessionId, input.sessionId),
          eq(roundOneConfirmedWinners.majorId, input.majorId),
          eq(roundOneConfirmedWinners.category, input.category),
        )).limit(1);
        if (existing) {
          if (existing.contestantId !== input.contestantId) {
            throw new RoundOneResultsError(409, "A different winner is already confirmed for this result scope");
          }
          return existing;
        }

        const freshCandidates = (await tallyCandidates(
          transaction,
          input.sessionId,
          requiredMajors.map((major) => major.id),
          input.category,
          catalog,
        )).filter((candidate) => candidate.majorId === input.majorId);
        const storedCandidates = await transaction.select({
          contestantId: roundOneResultCandidates.contestantId,
          voteCount: roundOneResultCandidates.voteCount,
        }).from(roundOneResultCandidates).where(eq(roundOneResultCandidates.scopeId, targetScope.id));
        const sameCandidateSet = freshCandidates.length === storedCandidates.length && freshCandidates.every((candidate) =>
          storedCandidates.some((stored) => stored.contestantId === candidate.id && stored.voteCount === candidate.voteCount),
        );
        if (!sameCandidateSet || targetScope.status !== classify(freshCandidates)) {
          throw new RoundOneResultsError(409, "The result snapshot is stale; refresh the session results before confirming");
        }
        const maximum = freshCandidates.reduce((max, candidate) => Math.max(max, candidate.voteCount), 0);
        const leaders = freshCandidates.filter((candidate) => candidate.voteCount === maximum && maximum > 0);
        if (leaders.length !== 1) {
          throw new RoundOneResultsError(409, "Only a unique positive leader can be confirmed directly");
        }
        if (leaders[0]?.id !== input.contestantId) {
          throw new RoundOneResultsError(409, "Only the unique positive leader can be confirmed");
        }

        const [winner] = await transaction.insert(roundOneConfirmedWinners).values({
          sourceSessionId: input.sessionId,
          majorId: input.majorId,
          category: input.category,
          contestantId: input.contestantId,
          resolutionMethod: "DIRECT",
          resolutionSessionId: null,
          confirmedBy: input.actorId,
        }).returning({
          id: roundOneConfirmedWinners.id,
          contestantId: roundOneConfirmedWinners.contestantId,
          resolutionMethod: roundOneConfirmedWinners.resolutionMethod,
          confirmedBy: roundOneConfirmedWinners.confirmedBy,
          confirmedAt: roundOneConfirmedWinners.confirmedAt,
        });
        if (!winner) throw new Error("Winner confirmation returned no row");
        return winner;
      });
    } catch (error: unknown) {
      if (error instanceof RoundOneResultsError) throw error;
      mapExpectedDatabaseConflict(error);
      throw error;
    }
  },
};
