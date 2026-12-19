import { getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  roundOneResultScopes, tieBreakFinalists, tieBreakResultCandidates, tieBreakResults, tieBreakSessions, votingSessions,
} from "../../../db/schema/index.js";

const databaseContext = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("../../../db/index.js", () => ({ getDatabase: () => databaseContext.database }));

import { prepareTieBreakFinalists, TieBreakError, tieBreakRepository } from "./tie-break.repository.js";

const ids = {
  scope: "48a4f38a-7645-40ab-805f-35526cfbb9ae",
  source: "927c6834-f103-40be-ad46-688deabc8f77",
  major: "2f99577c-d5e3-4e5f-91bb-94e5aa3a79fc",
  session: "b25eb11f-1a20-41bf-8ff6-9738ddfddfb2",
  previous: "a260f945-b320-4361-a1e3-ac980a2700fd",
  voter: "4aa95396-9103-4bc5-a04f-144c19d4e4e9",
  candidateA: "dc6d3a16-8ccd-42d2-a66b-57402e548b7f",
  candidateB: "d524a8d2-b5bd-4fa6-a7a8-ad22725e0d5a",
  candidateC: "05f55d16-5d8c-4eaf-b84f-6f801425808d",
};

type SelectLog = { table: string; where?: unknown; lock?: string };
type InsertLog = { table: string; values?: unknown };

function mockDatabase(options: {
  rows?: unknown[][];
  insertError?: { table: string; error: unknown };
  returnRows?: Record<string, unknown[]>;
  executeRows?: unknown[];
} = {}) {
  const rows = options.rows ?? [];
  let selectIndex = 0;
  const selectLogs: SelectLog[] = [];
  const insertLogs: InsertLog[] = [];
  const executed: unknown[] = [];
  let completed = false;
  let rolledBack = false;
  const makeSelect = () => {
    const log: SelectLog = { table: "" };
    selectLogs.push(log);
    const builder = {
      from(table: never) { log.table = getTableName(table); return builder; },
      innerJoin() { return builder; }, leftJoin() { return builder; },
      where(value: unknown) { log.where = value; return builder; },
      orderBy() { return builder; }, groupBy() { return builder; }, limit() { return builder; },
      for(mode: string) { log.lock = mode; return builder; },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve(rows[selectIndex++] ?? []).then(resolve, reject);
      },
    };
    return builder;
  };
  const transaction = {
    select: () => makeSelect(),
    insert(table: never) {
      const name = getTableName(table);
      const log: InsertLog = { table: name };
      insertLogs.push(log);
      const builder = {
        values(value: unknown) { log.values = value; return builder; },
        returning: async () => {
          if (options.insertError?.table === name) throw options.insertError.error;
          return options.returnRows?.[name] ?? [];
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          if (options.insertError?.table === name) return Promise.reject(options.insertError.error).then(resolve, reject);
          return Promise.resolve(undefined).then(resolve, reject);
        },
      };
      return builder;
    },
    update() { throw new Error("Unexpected update in repository test"); },
    delete() { throw new Error("Unexpected delete in repository test"); },
    execute: async (statement: unknown) => { executed.push(statement); return options.executeRows ?? []; },
  };
  const database = {
    transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
      try {
        const result = await callback(transaction);
        completed = true;
        return result;
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    },
  };
  databaseContext.database = database;
  return {
    tx: transaction,
    selectLogs,
    insertLogs,
    executed,
    completed: () => completed,
    rolledBack: () => rolledBack,
  };
}

function sqlFor(value: unknown) {
  return value ? new PgDialect().sqlToQuery(value as never) : { sql: "", params: [] as unknown[] };
}

function metadata(roundNumber: number, previousSessionId: string | null = null) {
  return {
    sessionId: ids.session, sourceResultScopeId: ids.scope, sourceRoundOneSessionId: ids.source,
    majorId: ids.major, category: "KING", roundNumber, previousSessionId,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("tie-break repository", () => {
  it("locks the source session FOR SHARE before its result scope FOR UPDATE when creating a chain", async () => {
    const fixture = mockDatabase({ rows: [
      [{ id: ids.scope, sourceSessionId: ids.source }],
      [{ id: ids.source, type: "ROUND_1", status: "COMPLETED", eventId: "f0f8f590-0478-47c3-8d53-25a2c1041584" }],
      [{ id: ids.scope, sourceSessionId: ids.source, majorId: ids.major, category: "KING", status: "TIED" }],
      [], [],
    ], returnRows: { voting_sessions: [{ id: ids.session }] } });
    await tieBreakRepository.create({ scopeId: ids.scope, durationSeconds: 300, name: "Tie-break" });
    expect(fixture.selectLogs.filter((query) => query.lock).map(({ table, lock }) => ({ table, lock }))).toEqual([
      { table: getTableName(votingSessions), lock: "share" },
      { table: getTableName(roundOneResultScopes), lock: "update" },
    ]);
    expect(fixture.insertLogs.map((entry) => entry.table)).toEqual(["voting_sessions", "tie_break_sessions"]);
  });

  it("refreshes results only after locking the session and its metadata in the same order as continuation creation", async () => {
    const fixture = mockDatabase({ rows: [
      [{ status: "COMPLETED" }],
      [{ sessionId: ids.session }],
      [],
      [],
      [{ contestantId: ids.candidateA, voteCount: 3 }, { contestantId: ids.candidateB, voteCount: 1 }],
      [],
    ] });
    const result = await tieBreakRepository.refresh(ids.session);
    expect(fixture.selectLogs.filter((query) => query.lock).map(({ table, lock }) => ({ table, lock }))).toEqual([
      { table: getTableName(votingSessions), lock: "update" },
      { table: getTableName(tieBreakSessions), lock: "update" },
    ]);
    expect(result).toMatchObject({ status: "RESOLVED", winnerContestantId: ids.candidateA });
    expect(fixture.insertLogs).toEqual([
      { table: getTableName(tieBreakResults), values: { sessionId: ids.session, status: "RESOLVED", winnerContestantId: ids.candidateA, refreshedAt: expect.anything() } },
      { table: getTableName(tieBreakResultCandidates), values: [
        { sessionId: ids.session, contestantId: ids.candidateA, voteCount: 3 },
        { sessionId: ids.session, contestantId: ids.candidateB, voteCount: 1 },
      ] },
    ]);
    expect(fixture.completed()).toBe(true);
  });

  it("prepares initial finalists from exactly the positive top tie in Round 1", async () => {
    const fixture = mockDatabase({ rows: [
      [metadata(1)],
      [{ contestantId: ids.candidateA }, { contestantId: ids.candidateB }],
      [
        { id: ids.candidateA, bib: "001", name: "A" },
        { id: ids.candidateB, bib: "002", name: "B" },
      ],
    ] });
    await prepareTieBreakFinalists(fixture.tx as never, ids.session);
    const candidateQuery = fixture.selectLogs[1]!;
    const candidateSql = sqlFor(candidateQuery.where);
    expect(candidateSql.sql).toContain("max(vote_count)");
    expect(candidateSql.sql).toContain("count(*)");
    expect(candidateSql.params).toContain(ids.scope);
    expect(fixture.insertLogs).toEqual([{
      table: getTableName(tieBreakFinalists),
      values: [
        { sessionId: ids.session, sourceResultScopeId: ids.scope, sourceRoundOneSessionId: ids.source, majorId: ids.major,
          category: "KING", contestantId: ids.candidateA, bibNumberSnapshot: "001", displayNameSnapshot: "A" },
        { sessionId: ids.session, sourceResultScopeId: ids.scope, sourceRoundOneSessionId: ids.source, majorId: ids.major,
          category: "KING", contestantId: ids.candidateB, bibNumberSnapshot: "002", displayNameSnapshot: "B" },
      ],
    }]);
  });

  it("selects only immediately preceding tied leaders and excludes an eliminated contestant", async () => {
    const fixture = mockDatabase({ rows: [
      [metadata(3, ids.previous)],
      [
        { contestantId: ids.candidateA, bibNumberSnapshot: "001", displayNameSnapshot: "A" },
        { contestantId: ids.candidateB, bibNumberSnapshot: "002", displayNameSnapshot: "B" },
      ],
    ] });
    await prepareTieBreakFinalists(fixture.tx as never, ids.session);
    const priorQuery = fixture.selectLogs[1]!;
    const query = sqlFor(priorQuery.where);
    expect(priorQuery.table).toBe(getTableName(tieBreakFinalists));
    expect(query.params).toContain(ids.previous);
    expect(query.sql).toContain("tie_break_result_candidates");
    expect(query.sql).toContain("max(vote_count)");
    const inserted = fixture.insertLogs[0]?.values as Array<Record<string, unknown>>;
    expect(inserted.map((row) => row.contestantId)).toEqual([ids.candidateA, ids.candidateB]);
    expect(inserted.every((row) => row.sourceResultScopeId === ids.scope && row.sourceRoundOneSessionId === ids.source && row.majorId === ids.major)).toBe(true);
    expect(inserted.some((row) => row.contestantId === ids.candidateC)).toBe(false);
  });

  it("keeps the previous finalist set and chain provenance for a NO_VOTES replacement", async () => {
    const fixture = mockDatabase({ rows: [
      [metadata(2, ids.previous)],
      [
        { contestantId: ids.candidateA, bibNumberSnapshot: "001", displayNameSnapshot: "A" },
        { contestantId: ids.candidateB, bibNumberSnapshot: "002", displayNameSnapshot: "B" },
        { contestantId: ids.candidateC, bibNumberSnapshot: "003", displayNameSnapshot: "C" },
      ],
    ] });
    await prepareTieBreakFinalists(fixture.tx as never, ids.session);
    const query = sqlFor(fixture.selectLogs[1]?.where);
    expect(query.params).toContain(ids.previous);
    expect(query.sql).toContain("NO_VOTES");
    const inserted = fixture.insertLogs[0]?.values as Array<Record<string, unknown>>;
    expect(inserted.map((row) => row.contestantId)).toEqual([ids.candidateA, ids.candidateB, ids.candidateC]);
    expect(inserted.every((row) => row.sessionId === ids.session && row.sourceResultScopeId === ids.scope && row.sourceRoundOneSessionId === ids.source)).toBe(true);
  });

  it("confirms a completed unique positive leader with TIE_BREAK provenance", async () => {
    const winner = { id: "winner-row", contestantId: ids.candidateA, confirmedAt: new Date("2030-01-01T00:00:00Z") };
    const fixture = mockDatabase({ rows: [
      [{ role: "ADMIN", status: "ACTIVE" }],
      [{ sourceSessionId: ids.source, majorId: ids.major, category: "KING", status: "TIED" }],
      [],
      [{ sessionId: ids.session, status: "RESOLVED", winnerContestantId: ids.candidateA, lifecycle: "COMPLETED" }],
    ], returnRows: { round_one_confirmed_winners: [winner] } });
    await expect(tieBreakRepository.confirm({ scopeId: ids.scope, contestantId: ids.candidateA, actorId: ids.voter })).resolves.toEqual(winner);
    expect(fixture.insertLogs[0]).toMatchObject({ table: "round_one_confirmed_winners", values: {
      sourceSessionId: ids.source, majorId: ids.major, category: "KING", contestantId: ids.candidateA,
      resolutionMethod: "TIE_BREAK", resolutionSessionId: ids.session,
    } });
    expect(fixture.completed()).toBe(true);
  });

  it.each([
    ["stale/non-final result", "TIED", ids.candidateA],
    ["different winner", "RESOLVED", ids.candidateB],
  ] as const)("rejects %s confirmation without inserting a winner", async (_case, resultStatus, resultWinner) => {
    const fixture = mockDatabase({ rows: [
      [{ role: "SUPER_ADMIN", status: "ACTIVE" }],
      [{ sourceSessionId: ids.source, majorId: ids.major, category: "KING", status: "TIED" }],
      [],
      [{ sessionId: ids.session, status: resultStatus, winnerContestantId: resultWinner, lifecycle: "COMPLETED" }],
    ] });
    await expect(tieBreakRepository.confirm({ scopeId: ids.scope, contestantId: ids.candidateA, actorId: ids.voter }))
      .rejects.toMatchObject<Partial<TieBreakError>>({ status: 409 });
    expect(fixture.insertLogs).toHaveLength(0);
    expect(fixture.rolledBack()).toBe(true);
  });

  it("rejects a conflicting already-confirmed winner", async () => {
    const fixture = mockDatabase({ rows: [
      [{ role: "ADMIN", status: "ACTIVE" }],
      [{ sourceSessionId: ids.source, majorId: ids.major, category: "KING", status: "CONFIRMED" }],
      [{ id: "existing", contestantId: ids.candidateB, resolutionMethod: "DIRECT" }],
    ] });
    await expect(tieBreakRepository.confirm({ scopeId: ids.scope, contestantId: ids.candidateA, actorId: ids.voter }))
      .rejects.toMatchObject<Partial<TieBreakError>>({ status: 409 });
    expect(fixture.insertLogs).toHaveLength(0);
  });

  it("maps only the exact duplicate-participation constraint and rolls back the mocked transaction", async () => {
    const duplicate = Object.assign(new Error("duplicate key"), {
      code: "23505", constraint_name: "tie_break_participation_session_voter_unique",
    });
    const fixture = mockDatabase({ rows: [
      [{ role: "STUDENT", status: "ACTIVE" }],
      [{ id: ids.session, type: "TIE_BREAK", status: "RUNNING", eventId: "f0f8f590-0478-47c3-8d53-25a2c1041584", eventStatus: "ACTIVE" }],
      [{ status: "ACTIVE" }],
      [{ contestantId: ids.candidateA }],
    ], executeRows: [{ accepted_at: "2030-01-01T00:00:00.000001Z" }],
    insertError: { table: "tie_break_participation", error: duplicate } });
    await expect(tieBreakRepository.submit({ sessionId: ids.session, contestantId: ids.candidateA, voterId: ids.voter }))
      .rejects.toMatchObject<Partial<TieBreakError>>({ status: 409 });
    expect(fixture.insertLogs.map((entry) => entry.table)).toEqual(["tie_break_participation"]);
    expect(fixture.rolledBack()).toBe(true);
    expect(fixture.completed()).toBe(false);
  });

  it("propagates ballot-write failures and rolls back the mocked participation transaction", async () => {
    const failure = new Error("ballot insert failed");
    const fixture = mockDatabase({ rows: [
      [{ role: "STUDENT", status: "ACTIVE" }],
      [{ id: ids.session, type: "TIE_BREAK", status: "RUNNING", eventId: "f0f8f590-0478-47c3-8d53-25a2c1041584", eventStatus: "ACTIVE" }],
      [{ status: "ACTIVE" }],
      [{ contestantId: ids.candidateA }],
    ], executeRows: [{ accepted_at: "2030-01-01T00:00:00.000001Z" }],
    returnRows: { tie_break_participation: [{ acceptedAt: "2030-01-01T00:00:00.000001Z" }] },
    insertError: { table: "tie_break_ballots", error: failure } });
    await expect(tieBreakRepository.submit({ sessionId: ids.session, contestantId: ids.candidateA, voterId: ids.voter }))
      .rejects.toThrow("ballot insert failed");
    expect(fixture.insertLogs.map((entry) => entry.table)).toEqual(["tie_break_participation", "tie_break_ballots"]);
    expect(fixture.rolledBack()).toBe(true);
    expect(fixture.completed()).toBe(false);
  });
});
