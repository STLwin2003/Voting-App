import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, describe, expect, it, vi } from "vitest";

const databaseContext = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("../../../db/index.js", () => ({ getDatabase: () => databaseContext.database }));

import { roundTwoVotingRepository } from "./round-two.repository.js";

const ids = {
  voter: "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3",
  session: "04cf41cb-eef5-4260-8f36-df4c44772c59",
  event: "12b29a67-6b86-4e6c-b344-37c540ac2182",
  source: "c8c929b0-3ee9-4b5a-9988-0247ae0f7ff8",
  major: "bc9a37d9-70cd-414c-8ab3-520805cc15b4",
  king: "ecbe0fab-c784-4c08-b474-a27ff6e260f4",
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
