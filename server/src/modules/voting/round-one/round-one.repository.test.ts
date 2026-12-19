import { afterEach, describe, expect, it, vi } from "vitest";

const databaseContext = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("../../../db/index.js", () => ({ getDatabase: () => databaseContext.database }));

import { roundOneVotingRepository, RoundOneVotingError } from "./round-one.repository.js";

const ids = {
  voter: "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3",
  session: "04cf41cb-eef5-4260-8f36-df4c44772c59",
  event: "12b29a67-6b86-4e6c-b344-37c540ac2182",
  major: "bc9a37d9-70cd-414c-8ab3-520805cc15b4",
  king: "ecbe0fab-c784-4c08-b474-a27ff6e260f4",
  queen: "a19cd177-2e4c-46f1-91e2-972e9c347f85",
};
function databaseFixture(options: {
  duplicate?: boolean; ballotFailure?: boolean; userStatus?: string; eventStatus?: string;
  session?: Record<string, unknown>; scope?: { majorId: string; isActive: boolean } | null;
  contestants?: Array<{ id: string; bibNumber: string; category: string; majorId: string }>;
  deadlineAt?: string; acceptedAt?: string; commitAfterDeadline?: boolean;
} = {}) {
  const rows: unknown[][] = [
    [{ role: "STUDENT", status: options.userStatus ?? "ACTIVE" }],
    [{ id: ids.session, name: "Round One", eventId: ids.event, type: "ROUND_1", status: "RUNNING", deadlineAt: new Date(options.deadlineAt ?? "2030-01-01T00:00:00Z"), ...options.session }],
    [{ status: options.eventStatus ?? "ACTIVE" }],
    options.scope === null ? [] : [options.scope ?? { majorId: ids.major, isActive: true }],
    [],
    options.contestants ?? [
      { id: ids.king, bibNumber: "001", category: "KING", majorId: ids.major },
      { id: ids.queen, bibNumber: "002", category: "QUEEN", majorId: ids.major },
    ],
  ];
  let selects = 0;
  const locked: number[] = [];
  const inserted: string[] = [];
  const insertedValues: Record<string, Record<string, unknown>> = {};
  const executed: unknown[] = [];
  let callbackCompleted = false;
  let rolledBack = false;
  let simulatedCommitAt: string | undefined;
  const transaction = {
    select: () => {
      const index = selects++;
      const builder = {
        from() { return builder; },
        innerJoin() { return builder; },
        where() { return builder; },
        orderBy() { return builder; },
        limit() { return builder; },
        for() { locked.push(index); return builder; },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve(rows[index]).then(resolve, reject);
        },
      };
      return builder;
    },
    execute: async (query: unknown) => {
      executed.push(query);
      const deadline = options.deadlineAt ?? "2030-01-01T00:00:00.123456Z";
      const acceptedAt = options.acceptedAt ?? "2029-01-01T00:00:00.123456Z";
      return acceptedAt <= deadline ? [{ accepted_at: acceptedAt }] : [];
    },
    insert: (table: unknown) => {
      const isBallot = inserted.includes("participation");
      const kind = isBallot ? "ballot" : "participation";
      const builder = {
        values(input: Record<string, unknown>) {
          if (kind === "participation" && options.duplicate) {
            return Promise.reject(Object.assign(new Error("duplicate"), {
              code: "23505", constraint: "round_one_participation_session_voter_major_unique",
            }));
          }
          inserted.push(kind);
          insertedValues[kind] = input;
          return builder;
        },
        returning: async () => {
          if (kind === "ballot" && options.ballotFailure) throw new Error("ballot insert failed");
          return [{ acceptedAt: options.acceptedAt ?? "2029-01-01T00:00:00.123456Z" }];
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve(undefined).then(resolve, reject);
        },
      };
      void table;
      return builder;
    },
  };
  databaseContext.database = {
    transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
      try {
        const result = await callback(transaction);
        if (options.commitAfterDeadline) {
          simulatedCommitAt = "2030-01-01T00:00:00.123457Z";
          await Promise.resolve();
        }
        callbackCompleted = true;
        return result;
      } catch (error) { rolledBack = true; throw error; }
    },
  };
  return {
    locked, inserted, insertedValues, executed,
    async run(input: Parameters<typeof roundOneVotingRepository.submitBallot>[0]) {
      return roundOneVotingRepository.submitBallot(input);
    },
    callbackCompleted: () => callbackCompleted,
    rolledBack: () => rolledBack,
    simulatedCommitAt: () => simulatedCommitAt,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("Round 1 voting repository", () => {
  it("locks and revalidates records before atomically storing a ballot, preserving Bib strings", async () => {
    const fixture = databaseFixture();
    const result = await fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber: "001", queenBibNumber: "002" });
    expect(result).toEqual({ sessionId: ids.session, majorId: ids.major, acceptedAt: "2029-01-01T00:00:00.123456Z" });
    expect(fixture.locked).toEqual([0, 1, 2, 3, 5]);
    expect(fixture.inserted).toEqual(["participation", "ballot"]);
    expect(fixture.insertedValues.participation?.completedAt).toBe(fixture.insertedValues.ballot?.submittedAt);
    expect(fixture.callbackCompleted()).toBe(true);
    expect(fixture.rolledBack()).toBe(false);
    expect(fixture.executed).toHaveLength(1);
  });

  it.each([
    ["immediately before", "2030-01-01T00:00:00.123455Z", true],
    ["exactly at", "2030-01-01T00:00:00.123456Z", true],
    ["immediately after", "2030-01-01T00:00:00.123457Z", false],
  ] as const)("uses the PostgreSQL acceptance boundary %s the deadline", async (_label, acceptedAt, shouldAccept) => {
    const fixture = databaseFixture({ deadlineAt: "2030-01-01T00:00:00.123456Z", acceptedAt });
    const operation = fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber: "001", queenBibNumber: "002" });
    if (shouldAccept) {
      await expect(operation).resolves.toMatchObject({ acceptedAt });
      expect(fixture.inserted).toEqual(["participation", "ballot"]);
    } else {
      await expect(operation).rejects.toMatchObject<Partial<RoundOneVotingError>>({ status: 409 });
      expect(fixture.inserted).toEqual([]);
      expect(fixture.rolledBack()).toBe(true);
    }
  });

  it("uses only the database acceptance result and does not call the application clock", async () => {
    const fixture = databaseFixture();
    const applicationClock = vi.spyOn(Date, "now");
    await fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber: "001", queenBibNumber: "002" });
    const applicationClockCalls = applicationClock.mock.calls.length;
    applicationClock.mockRestore();
    expect(fixture.executed).toHaveLength(1);
    expect(applicationClockCalls).toBe(0);
  });

  it("keeps a pre-deadline acceptance timestamp when commit is delayed past the deadline", async () => {
    const acceptedAt = "2030-01-01T00:00:00.123455Z";
    const fixture = databaseFixture({ deadlineAt: "2030-01-01T00:00:00.123456Z", acceptedAt, commitAfterDeadline: true });
    const result = await fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber: "001", queenBibNumber: "002" });
    expect(fixture.callbackCompleted()).toBe(true);
    expect(result.acceptedAt).toBe(acceptedAt);
    expect(fixture.simulatedCommitAt()! > "2030-01-01T00:00:00.123456Z").toBe(true);
  });

  it("maps the database participation uniqueness race to a duplicate ballot conflict", async () => {
    const fixture = databaseFixture({ duplicate: true });
    await expect(fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber: "001", queenBibNumber: "002" }))
      .rejects.toMatchObject<Partial<RoundOneVotingError>>({ status: 409 });
    expect(fixture.inserted).toEqual([]);
    expect(fixture.rolledBack()).toBe(true);
  });

  it("rolls back participation if ballot insertion fails", async () => {
    const fixture = databaseFixture({ ballotFailure: true });
    await expect(fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber: "001", queenBibNumber: "002" }))
      .rejects.toThrow("ballot insert failed");
    expect(fixture.inserted).toEqual(["participation", "ballot"]);
    expect(fixture.rolledBack()).toBe(true);
  });

  it("rejects a non-active authenticated user using the locked server-side identity", async () => {
    const fixture = databaseFixture({ userStatus: "SUSPENDED" });
    await expect(fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber: "001", queenBibNumber: "002" }))
      .rejects.toMatchObject<Partial<RoundOneVotingError>>({ status: 403 });
    expect(fixture.inserted).toEqual([]);
  });

  it.each([
    ["inactive event", { eventStatus: "COMPLETED" }],
    ["wrong session type", { session: { type: "ROUND_2" } }],
    ["non-running session", { session: { status: "PAUSED" } }],
    ["expired deadline", { acceptedAt: "2031-01-01T00:00:00.000000Z" }],
    ["missing snapshot scope", { scope: null }],
    ["inactive required major", { scope: { majorId: ids.major, isActive: false } }],
  ] as const)("rejects a ballot for %s", async (_name, options) => {
    const fixture = databaseFixture(options);
    await expect(fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber: "001", queenBibNumber: "002" }))
      .rejects.toBeInstanceOf(RoundOneVotingError);
    expect(fixture.inserted).toEqual([]);
  });

  it.each([
    ["unknown Bib Number", "009", "002", undefined],
    ["KING from the wrong category", "002", "001", undefined],
    ["same contestant for both positions", "001", "001", undefined],
    ["contestants from another major", "001", "002", ids.event],
  ] as const)("rejects %s", async (_name, kingBibNumber, queenBibNumber, otherMajor) => {
    const fixture = databaseFixture({
      contestants: otherMajor
        ? [
            { id: ids.king, bibNumber: "001", category: "KING", majorId: otherMajor },
            { id: ids.queen, bibNumber: "002", category: "QUEEN", majorId: otherMajor },
          ]
        : undefined,
    });
    await expect(fixture.run({ voterId: ids.voter, sessionId: ids.session, majorId: ids.major, kingBibNumber, queenBibNumber }))
      .rejects.toBeInstanceOf(RoundOneVotingError);
    expect(fixture.inserted).toEqual([]);
  });

  it("calculates only the student's completed and pending snapshot majors", async () => {
    const rows: unknown[][] = [
      [{ role: "STUDENT", status: "ACTIVE" }],
      [{ id: ids.session, name: "Round One", eventId: ids.event, type: "ROUND_1", status: "RUNNING", deadlineAt: new Date("2030-01-01T00:00:00Z") }],
      [{ status: "ACTIVE" }],
      [{ valid: true }],
      [
        { majorId: ids.major, majorName: "Engineering", majorCode: "ENG", isActive: true, completedAt: new Date("2029-01-01T00:00:00Z") },
        { majorId: ids.event, majorName: "Arts", majorCode: "ART", isActive: false, completedAt: null },
      ],
    ];
    let index = 0;
    databaseContext.database = {
      transaction: (callback: (transaction: unknown) => Promise<unknown>) => callback({
        select: () => {
          const current = index++;
          const builder = {
            from() { return builder; }, innerJoin() { return builder; }, leftJoin() { return builder; },
            where() { return builder; }, orderBy() { return builder; }, limit() { return builder; },
            for() { return builder; },
            then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
              return Promise.resolve(rows[current]).then(resolve, reject);
            },
          };
          return builder;
        },
      }),
    };
    const result = await roundOneVotingRepository.getProgress(ids.voter, ids.session);
    expect(result).toMatchObject({ totalMajors: 2, completedMajors: 1, pendingMajors: 1 });
    expect(result.majors).toMatchObject([
      { id: ids.major, completed: true, available: false },
      { id: ids.event, completed: false, available: false },
    ]);
    expect(result).not.toHaveProperty("ballots");
  });
});
