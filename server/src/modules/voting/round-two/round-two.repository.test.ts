import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, describe, expect, it, vi } from "vitest";

const databaseContext = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("../../../db/index.js", () => ({ getDatabase: () => databaseContext.database }));

import { RoundTwoVotingError, roundTwoVotingRepository } from "./round-two.repository.js";

const ids = {
  voter: "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3",
  session: "04cf41cb-eef5-4260-8f36-df4c44772c59",
  event: "12b29a67-6b86-4e6c-b344-37c540ac2182",
  source: "c8c929b0-3ee9-4b5a-9988-0247ae0f7ff8",
  major: "bc9a37d9-70cd-414c-8ab3-520805cc15b4",
  king: "ecbe0fab-c784-4c08-b474-a27ff6e260f4",
  queen: "a19cd177-2e4c-46f1-91e2-972e9c347f85",
};

function selectFixture(rows: unknown[][]) {
  const calls: Array<{ method: string; value?: unknown }> = [];
  let index = 0;
  const makeBuilder = () => {
    const builder = {
      from() { calls.push({ method: "from" }); return builder; },
      innerJoin() { calls.push({ method: "innerJoin" }); return builder; },
      leftJoin() { calls.push({ method: "leftJoin" }); return builder; },
      where(value: unknown) { calls.push({ method: "where", value }); return builder; },
      orderBy() { calls.push({ method: "orderBy" }); return builder; },
      limit() { calls.push({ method: "limit" }); return builder; },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve(rows[index++]).then(resolve, reject);
      },
    };
    return builder;
  };
  const database = {
    select: () => makeBuilder(),
    transaction: async (callback: (transaction: unknown) => Promise<unknown>) => callback({ select: () => makeBuilder() }),
  };
  databaseContext.database = database;
  return { calls };
}

function whereQuery(calls: Array<{ method: string; value?: unknown }>) {
  const where = calls.find((call) => call.method === "where")?.value;
  if (!where) return { sql: "", params: [] as unknown[] };
  return new PgDialect().sqlToQuery(where as never);
}

afterEach(() => vi.restoreAllMocks());

describe("Round 2 student read repository", () => {
  it("filters listed sessions by type, status, active event, source, and database deadline", async () => {
    const fixture = selectFixture([[
      { id: ids.session, name: "Round Two", eventId: ids.event, eventName: "Election", deadlineAt: new Date("2030-01-01T00:00:00Z") },
    ]]);
    const sessions = await roundTwoVotingRepository.listSessions();
    const query = whereQuery(fixture.calls);
    const sql = query.sql;
    expect(sessions).toHaveLength(1);
    expect(fixture.calls.filter((call) => call.method === "innerJoin")).toHaveLength(2);
    expect(query.params).toEqual(["ROUND_2", "RUNNING", "ACTIVE"]);
    expect(sql).toContain("clock_timestamp()");
    expect(sql).toContain("deadline_at");
    expect(JSON.stringify(sessions)).not.toContain(ids.source);
  });

  it("returns only the persisted finalist snapshot fields grouped by major", async () => {
    selectFixture([
      [{ id: ids.session, type: "ROUND_2", status: "RUNNING", eventStatus: "ACTIVE", deadlineAt: new Date(), sourceSessionId: ids.source, eligible: true }],
      [{ finalistId: ids.king, contestantId: ids.king, bibNumber: "001", name: "King", category: "KING", majorId: ids.major, majorName: "Engineering" }],
    ]);
    const result = await roundTwoVotingRepository.listFinalists(ids.session);
    expect(result).toEqual([{
      major: { id: ids.major, name: "Engineering" },
      candidates: [{ finalistId: ids.king, contestantId: ids.king, bibNumber: "001", name: "King", category: "KING" }],
    }]);
    expect(JSON.stringify(result)).not.toMatch(/voteCount|confirmedWinner|confirmedBy|ballot|voter/i);
  });

  it("queries only the authenticated student's participation and returns a boolean", async () => {
    const fixture = selectFixture([
      [{ id: ids.session, type: "ROUND_2", status: "RUNNING", eventStatus: "ACTIVE", deadlineAt: new Date(), sourceSessionId: ids.source, eligible: true }],
      [{ id: "private-participation-row" }],
    ]);
    await expect(roundTwoVotingRepository.getParticipation(ids.session, ids.voter)).resolves.toEqual({ submitted: true });
    const participationWhere = fixture.calls.filter((call) => call.method === "where")[1]?.value;
    const query = participationWhere ? new PgDialect().sqlToQuery(participationWhere as never) : { sql: "", params: [] as unknown[] };
    expect(query.params).toEqual([ids.session, ids.voter]);
  });
});

function submissionFixture(options: { duplicateError?: { code?: unknown; constraint_name?: unknown; constraint?: unknown }; participationFailure?: boolean; ballotFailure?: boolean; expired?: boolean; student?: { role: string; status: string }; session?: Record<string, unknown>; eventStatus?: string; source?: Record<string, unknown> | null; sourceSession?: Record<string, unknown>; finalists?: Array<{ contestantId: string; category: string }> } = {}) {
  const rows: unknown[][] = [
    [options.student ?? { role: "STUDENT", status: "ACTIVE" }],
    [{ id: ids.session, type: "ROUND_2", status: "RUNNING", eventId: ids.event, deadlineAt: new Date("2030-01-01T00:00:00Z"), ...options.session }],
    options.source === null ? [] : [options.source ?? { sourceSessionId: ids.source }],
    [options.sourceSession ?? { type: "ROUND_1", status: "COMPLETED", eventId: ids.event }],
    [{ status: options.eventStatus ?? "ACTIVE" }],
    options.finalists ?? [
      { contestantId: ids.king, category: "KING" },
      { contestantId: ids.queen, category: "QUEEN" },
    ],
  ];
  const operations: string[] = [];
  const selectedLocks: Array<{ query: number; mode: unknown }> = [];
  const inserts: Array<{ table: unknown; values?: Record<string, unknown> }> = [];
  const statements: unknown[] = [];
  let selectIndex = 0;
  let transactionCompleted = false;
  let rolledBack = false;
  const transaction = {
    select: () => {
      const query = selectIndex++;
      operations.push(`select:${query}`);
      const builder = {
        from() { return builder; }, innerJoin() { return builder; }, leftJoin() { return builder; },
        where() { return builder; }, orderBy() { return builder; }, limit() { return builder; },
        for(mode: unknown) { selectedLocks.push({ query, mode }); return builder; },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve(rows[query]).then(resolve, reject);
        },
      };
      return builder;
    },
    execute: async (statement: unknown) => { statements.push(statement); return options.expired ? [] : [{ accepted_at: "2029-12-31T23:59:59.123456Z" }]; },
    insert: (table: unknown) => {
      const entry: { table: unknown; values?: Record<string, unknown> } = { table };
      inserts.push(entry);
      const builder = {
        values(value: Record<string, unknown>) {
          entry.values = value;
          return builder;
        },
        returning: async () => {
          if (options.participationFailure && inserts.length === 1) throw new Error("participation insert failed");
          if (options.duplicateError && inserts.length === 1) throw Object.assign(
            new Error("duplicate"),
            options.duplicateError,
          );
          return [{ acceptedAt: "2029-12-31T23:59:59.123456Z" }];
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          if (options.ballotFailure && inserts.length === 2) return Promise.reject(new Error("ballot insert failed")).then(resolve, reject);
          return Promise.resolve(undefined).then(resolve, reject);
        },
      };
      return builder;
    },
  };
  databaseContext.database = {
    transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
      try {
        const result = await callback(transaction);
        transactionCompleted = true;
        return result;
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    },
  };
  return {
    operations, selectedLocks, inserts, statements,
    transactionCompleted: () => transactionCompleted,
    rolledBack: () => rolledBack,
    run: (input = { sessionId: ids.session, voterId: ids.voter, kingContestantId: ids.king, queenContestantId: ids.queen }) => roundTwoVotingRepository.submitBallot(input),
  };
}

describe("Round 2 ballot submission repository", () => {
  it("commits one private ballot and participation using the same database acceptance time", async () => {
    const fixture = submissionFixture();
    const result = await fixture.run();
    expect(result).toEqual({ sessionId: ids.session, acceptedAt: "2029-12-31T23:59:59.123456Z" });
    expect(fixture.transactionCompleted()).toBe(true);
    expect(fixture.rolledBack()).toBe(false);
    expect(fixture.inserts).toHaveLength(2);
    expect(fixture.inserts[0]?.values).toEqual({
      sessionId: ids.session,
      voterId: ids.voter,
      acceptedAt: expect.anything(),
    });
    expect(fixture.inserts[1]?.values).toEqual({
      sessionId: ids.session,
      kingContestantId: ids.king,
      kingCategory: "KING",
      queenContestantId: ids.queen,
      queenCategory: "QUEEN",
    });
    expect(JSON.stringify(fixture.inserts[1]?.values)).not.toMatch(/voter|acceptedAt|timestamp/i);
    expect(fixture.operations).toEqual(["select:0", "select:1", "select:2", "select:3", "select:4", "select:5"]);
    expect(fixture.selectedLocks.map((lock) => lock.query)).toEqual([0, 1, 3, 4, 5]);
    expect(fixture.statements).toHaveLength(1);
  });

  it.each([
    ["inactive student", { student: { role: "STUDENT", status: "SUSPENDED" } }],
    ["administrator", { student: { role: "ADMIN", status: "ACTIVE" } }],
    ["wrong session type", { session: { type: "ROUND_1" } }],
    ["non-running session", { session: { status: "PAUSED" } }],
    ["inactive event", { eventStatus: "COMPLETED" }],
    ["missing source", { source: null }],
    ["invalid source", { sourceSession: { type: "ROUND_2", status: "RUNNING", eventId: ids.event } }],
    ["missing KING finalist", { finalists: [{ contestantId: ids.queen, category: "QUEEN" }] }],
    ["wrong KING category", { finalists: [{ contestantId: ids.king, category: "QUEEN" }, { contestantId: ids.queen, category: "QUEEN" }] }],
  ] as const)("rejects %s before inserting", async (_name, options) => {
    const fixture = submissionFixture(options);
    await expect(fixture.run()).rejects.toBeInstanceOf(RoundTwoVotingError);
    expect(fixture.inserts).toHaveLength(0);
  });

  it("rejects selecting the same contestant twice", async () => {
    const fixture = submissionFixture();
    await expect(fixture.run({ sessionId: ids.session, voterId: ids.voter, kingContestantId: ids.king, queenContestantId: ids.king }))
      .rejects.toMatchObject<Partial<RoundTwoVotingError>>({ status: 400 });
    expect(fixture.operations).toHaveLength(0);
  });

  it("maps the postgres.js participation unique constraint to 409", async () => {
    const fixture = submissionFixture({ duplicateError: {
      code: "23505",
      constraint_name: "round_two_participation_session_voter_unique",
    } });
    await expect(fixture.run()).rejects.toMatchObject<Partial<RoundTwoVotingError>>({ status: 409 });
    expect(fixture.inserts).toHaveLength(1);
    expect(fixture.rolledBack()).toBe(true);
  });

  it.each([
    ["a different constraint", { code: "23505", constraint_name: "another_unique_constraint" }],
    ["a missing constraint name", { code: "23505" }],
    ["unexpected constraint metadata", { code: "23505", constraint_name: 42 }],
    ["the legacy constraint property only", { code: "23505", constraint: "round_two_participation_session_voter_unique" }],
    ["a different SQLSTATE", { code: "23503", constraint_name: "round_two_participation_session_voter_unique" }],
  ] as const)("does not classify %s as duplicate participation", async (_name, duplicateError) => {
    const fixture = submissionFixture({ duplicateError });
    const submission = fixture.run();
    await expect(submission).rejects.toMatchObject(duplicateError);
    await expect(submission).rejects.not.toMatchObject<Partial<RoundTwoVotingError>>({ status: 409 });
  });

  it("rejects a deadline that expires before the acceptance decision", async () => {
    const fixture = submissionFixture({ expired: true });
    await expect(fixture.run()).rejects.toMatchObject<Partial<RoundTwoVotingError>>({ status: 409 });
    expect(fixture.inserts).toHaveLength(0);
  });

  it("does not report success if participation insertion fails", async () => {
    const fixture = submissionFixture({ participationFailure: true });
    await expect(fixture.run()).rejects.toThrow("participation insert failed");
    expect(fixture.inserts).toHaveLength(1);
    expect(fixture.transactionCompleted()).toBe(false);
    expect(fixture.rolledBack()).toBe(true);
  });

  it("rolls back participation if ballot insertion fails", async () => {
    const fixture = submissionFixture({ ballotFailure: true });
    await expect(fixture.run()).rejects.toThrow("ballot insert failed");
    expect(fixture.inserts).toHaveLength(2);
    expect(fixture.transactionCompleted()).toBe(false);
    expect(fixture.rolledBack()).toBe(true);
  });
});
