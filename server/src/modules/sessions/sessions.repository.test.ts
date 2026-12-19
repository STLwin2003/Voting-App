import { afterEach, describe, expect, it, vi } from "vitest";

const databaseContext = vi.hoisted(() => ({ database: undefined as unknown }));

vi.mock("../../db/index.js", () => ({ getDatabase: () => databaseContext.database }));

import { InvalidSessionTransitionError, SessionExpiredError, sessionRepository } from "./sessions.repository.js";
import type { SessionRecord } from "./sessions.repository.js";

function sessionView(status: "RUNNING" | "PAUSED") {
  return {
    id: "9cf0f952-8975-4c6f-99d7-45a831ce5d8a",
    eventId: "04cf41cb-eef5-4260-8f36-df4c44772c59",
    eventName: "Election",
    name: "Round One",
    type: "ROUND_1" as const,
    durationSeconds: 300,
    status,
    remainingMs: status === "PAUSED" ? 120_000 : 0,
    deadlineAt: status === "RUNNING" ? new Date("2026-01-01T00:05:00Z") : null,
    startedAt: new Date("2026-01-01T00:00:00Z"),
    pausedAt: status === "PAUSED" ? new Date("2026-01-01T00:03:00Z") : null,
    completedAt: null,
    cancelledAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function databaseFor(status: "READY" | "RUNNING" | "PAUSED", remainingMs = 120_000) {
  const transitionSets: Array<Record<string, unknown>> = [];
  const globalSets: Array<Record<string, unknown>> = [];
  const expirySets: Array<Record<string, unknown>> = [];
  let lockCalls = 0;
  let transactionalUpdates = 0;
  let returningCalls = 0;
  const database = {
    update: () => {
      let values: Record<string, unknown> = {};
      const builder = {
        set(input: Record<string, unknown>) { values = input; return builder; },
        where() { globalSets.push(values); return Promise.resolve([]); },
      };
      return builder;
    },
    transaction: async (callback: (transaction: unknown) => Promise<unknown>) => callback({
      select: () => ({
        from: () => ({
          where: () => ({
            for: async () => {
              lockCalls += 1;
              return [{ status, remainingMs: status === "PAUSED" ? remainingMs : null }];
            },
          }),
        }),
      }),
      update: () => {
        let values: Record<string, unknown> = {};
        const updateIndex = transactionalUpdates++;
        const builder = {
          set(input: Record<string, unknown>) { values = input; return builder; },
          where() {
            if (updateIndex === 0) expirySets.push(values);
            else transitionSets.push(values);
            return builder;
          },
          returning: async () => {
            returningCalls += 1;
            return returningCalls === 1 ? [] : [{ remainingMs }];
          },
          then(resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) {
            return Promise.resolve([]).then(resolve, reject);
          },
        };
        return builder;
      },
    }),
  };
  databaseContext.database = database;
  return { transitionSets, globalSets, expirySets, lockCalls: () => lockCalls };
}

function expiryDatabase(status: "RUNNING" | "COMPLETED", expired = true) {
  let committed = false;
  let rolledBack = false;
  let expiryUpdates = 0;
  const transaction = {
    select: () => {
      const builder = {
        from() { return builder; },
        where() { return builder; },
        for: async () => [{ id: sessionView("RUNNING").id, status, remainingMs: null }],
        then(resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve([{ status }]).then(resolve, reject);
        },
      };
      return builder;
    },
    update: () => {
      const builder = {
        set() { return builder; },
        where() { return builder; },
        returning: async () => {
          expiryUpdates += 1;
          return expired && expiryUpdates === 1 ? [{ id: sessionView("RUNNING").id }] : [];
        },
        then(resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve([]).then(resolve, reject);
        },
      };
      return builder;
    },
  };
  databaseContext.database = {
    transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
      try {
        const result = await callback(transaction);
        committed = true;
        return result;
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    },
  };
  return { committed: () => committed, rolledBack: () => rolledBack };
}

type ListCandidate = SessionRecord & { createdAtCursor: string };

function listCandidate(id: string, ordinal: number): ListCandidate {
  const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ordinal));
  const base = sessionView("RUNNING");
  return {
    ...base,
    id,
    name: `Candidate ${String(ordinal).padStart(4, "0")}`,
    createdAt,
    createdAtCursor: `2026-01-01T00:00:${String(Math.floor(ordinal / 1000)).padStart(2, "0")}.${String((ordinal % 1000) * 1000).padStart(6, "0")}Z`,
  };
}

function listDatabase(batches: ListCandidate[][], expiredIds: Set<string>, total: number) {
  const locks: string[][] = [];
  const events: string[] = [];
  const expirySets: Array<Record<string, unknown>> = [];
  const trace = {
    where: 0,
    whereConditions: [] as unknown[],
    orderBy: 0,
    limits: [] as number[],
    offsets: [] as number[],
  };
  let candidateSelects = 0;
  let pendingIds: string[] = [];
  let transactionConfig: unknown;
  const transaction = {
    select: (selection: Record<string, unknown>) => {
      const isCount = "total" in selection;
      const resultIndex = candidateSelects;
      if (!isCount) candidateSelects += 1;
      const builder = {
        from() { return builder; },
        innerJoin() { return builder; },
        where(condition: unknown) {
          trace.where += 1;
          trace.whereConditions.push(condition);
          return builder;
        },
        orderBy() { trace.orderBy += 1; return builder; },
        limit(value: number) { trace.limits.push(value); return builder; },
        offset(value: number) { trace.offsets.push(value); return builder; },
        for() {
          const rows = batches[resultIndex] ?? [];
          pendingIds = rows.map((row) => row.id);
          locks.push([...pendingIds]);
          events.push(`lock:${pendingIds.join(",")}`);
          return builder;
        },
        then(resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) {
          const rows = isCount ? [{ total }] : batches[resultIndex] ?? [];
          return Promise.resolve(rows).then(resolve, reject);
        },
      };
      return builder;
    },
    update: () => {
      let values: Record<string, unknown> = {};
      const builder = {
        set(input: Record<string, unknown>) { values = input; return builder; },
        where() { return builder; },
        returning: async () => {
          const id = pendingIds.shift();
          expirySets.push(values);
          events.push(`expiry-check:${id}`);
          return id && expiredIds.has(id) ? [{ id }] : [];
        },
      };
      return builder;
    },
  };
  databaseContext.database = {
    transaction: async (callback: (tx: unknown) => Promise<unknown>, config?: unknown) => {
      transactionConfig = config;
      return callback(transaction);
    },
  };
  return { locks, trace, events, expirySets, transactionConfig: () => transactionConfig };
}

afterEach(() => vi.restoreAllMocks());

describe("session repository database transitions", () => {
  it("snapshots active majors in the same transaction before starting a Round 1 session", async () => {
    const sequence: string[] = [];
    let selectIndex = 0;
    let updateIndex = 0;
    const transaction = {
      select: () => {
        const current = selectIndex++;
        const builder = {
          from() { return builder; }, where() { return builder; }, orderBy() { return builder; },
          for() { sequence.push(current === 0 ? "session-lock" : "major-lock"); return builder; },
          then(resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) {
            const rows = current === 0
              ? [{ status: "READY", type: "ROUND_1", remainingMs: null }]
              : [{ id: "major-a" }, { id: "major-b" }];
            return Promise.resolve(rows).then(resolve, reject);
          },
        };
        return builder;
      },
      insert: () => ({
        values(rows: Array<{ sessionId: string; majorId: string }>) {
          sequence.push(`snapshot:${rows.map((row) => row.majorId).join(",")}`);
          return Promise.resolve();
        },
      }),
      update: () => {
        const current = updateIndex++;
        const builder = {
          set() { return builder; },
          where() { return builder; },
          returning: async () => [],
          then(resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) {
            if (current === 1) sequence.push("session-running-update");
            return Promise.resolve([]).then(resolve, reject);
          },
        };
        return builder;
      },
    };
    databaseContext.database = { transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(transaction) };
    vi.spyOn(sessionRepository, "get").mockResolvedValue(sessionView("RUNNING"));

    await sessionRepository.transition(sessionView("PAUSED").id, "start");

    expect(sequence).toEqual(["session-lock", "major-lock", "snapshot:major-a,major-b", "session-running-update"]);
  });

  it("locks the session row and uses database expressions to start its timer", async () => {
    const fixture = databaseFor("READY");
    vi.spyOn(sessionRepository, "get").mockResolvedValue(sessionView("RUNNING"));

    await sessionRepository.transition(sessionView("PAUSED").id, "start");

    expect(fixture.lockCalls()).toBe(1);
    expect(fixture.transitionSets[0]).toMatchObject({ status: "RUNNING", remainingMs: null, pausedAt: null });
    expect(fixture.transitionSets[0]?.startedAt).toBeDefined();
    expect(fixture.transitionSets[0]?.deadlineAt).toBeDefined();
    expect(fixture.expirySets[0]).toMatchObject({ status: "COMPLETED", deadlineAt: null });
  });

  it("persists paused milliseconds and resumes by adding that value to database time", async () => {
    const pauseFixture = databaseFor("RUNNING", 287_655);
    vi.spyOn(sessionRepository, "get").mockResolvedValue(sessionView("PAUSED"));
    await sessionRepository.transition(sessionView("RUNNING").id, "pause");
    expect(pauseFixture.lockCalls()).toBe(1);
    expect(pauseFixture.transitionSets[0]).toMatchObject({ status: "PAUSED", deadlineAt: null });
    expect(pauseFixture.transitionSets[0]?.remainingMs).toBeDefined();

    vi.restoreAllMocks();
    const resumeFixture = databaseFor("PAUSED", 287_655);
    vi.spyOn(sessionRepository, "get").mockResolvedValue(sessionView("RUNNING"));
    await sessionRepository.transition(sessionView("PAUSED").id, "resume");
    expect(resumeFixture.lockCalls()).toBe(1);
    expect(resumeFixture.transitionSets[0]).toMatchObject({ status: "RUNNING", remainingMs: null, pausedAt: null });
    expect(resumeFixture.transitionSets[0]?.deadlineAt).toBeDefined();
  });

  it("locks detail reads, expires a row after the lock, and returns its persisted state", async () => {
    const persisted = { ...sessionView("RUNNING"), status: "COMPLETED" as const, deadlineAt: null, completedAt: new Date() };
    const updateSets: Array<Record<string, unknown>> = [];
    let lockCalls = 0;
    databaseContext.database = {
      transaction: async (callback: (transaction: unknown) => Promise<unknown>) => callback({
        select: () => {
          const builder = {
            from() { return builder; },
            innerJoin() { return builder; },
            where() { return builder; },
            for: async () => {
              lockCalls += 1;
              return [{ id: persisted.id }];
            },
            limit: async () => [persisted],
          };
          return builder;
        },
        update: () => {
          let values: Record<string, unknown> = {};
          const builder = {
            set(input: Record<string, unknown>) { values = input; return builder; },
            where() { updateSets.push(values); return builder; },
            returning: async () => [{ id: persisted.id }],
          };
          return builder;
        },
      }),
    };

    await expect(sessionRepository.get(persisted.id)).resolves.toMatchObject({ status: "COMPLETED", deadlineAt: null });
    expect(lockCalls).toBe(1);
    expect(updateSets[0]).toMatchObject({ status: "COMPLETED", deadlineAt: null, remainingMs: null });
    expect(updateSets[0]?.completedAt).toBeDefined();
  });

  it.each(["pause", "resume", "complete", "cancel"] as const)(
    "commits expiry before rejecting a newly expired %s request",
    async (action) => {
      const fixture = expiryDatabase("RUNNING");
      await expect(sessionRepository.transition(sessionView("RUNNING").id, action))
        .rejects.toBeInstanceOf(SessionExpiredError);
      expect(fixture.committed()).toBe(true);
      expect(fixture.rolledBack()).toBe(false);
    },
  );

  it("commits edit expiry before rejecting", async () => {
    const fixture = expiryDatabase("RUNNING");
    await expect(sessionRepository.update(sessionView("RUNNING").id, { durationSeconds: 600 }))
      .rejects.toBeInstanceOf(SessionExpiredError);
    expect(fixture.committed()).toBe(true);
    expect(fixture.rolledBack()).toBe(false);
  });

  it("keeps already-completed transitions on the invalid-transition path", async () => {
    const fixture = expiryDatabase("COMPLETED", false);
    await expect(sessionRepository.transition(sessionView("RUNNING").id, "pause"))
      .rejects.toBeInstanceOf(InvalidSessionTransitionError);
    expect(fixture.rolledBack()).toBe(true);
    expect(fixture.committed()).toBe(false);
  });

  it("keeps editing an already-completed session on the invalid-transition path", async () => {
    const fixture = expiryDatabase("COMPLETED", false);
    await expect(sessionRepository.update(sessionView("RUNNING").id, { durationSeconds: 600 }))
      .rejects.toBeInstanceOf(InvalidSessionTransitionError);
    expect(fixture.rolledBack()).toBe(true);
    expect(fixture.committed()).toBe(false);
  });

  it("scans more than 1,000 expired candidates and returns a full eligible page", async () => {
    const expired = Array.from({ length: 1_005 }, (_, i) => listCandidate(`expired-${i}`, 2_000 - i));
    const valid = Array.from({ length: 3 }, (_, i) => listCandidate(`valid-${i}`, 900 - i));
    const candidates = [...expired, ...valid];
    const batches = Array.from({ length: Math.ceil(candidates.length / 3) }, (_, i) => candidates.slice(i * 3, i * 3 + 3));
    const expiredIds = new Set(expired.map((row) => row.id));
    const fixture = listDatabase(batches, expiredIds, valid.length);
    const result = await sessionRepository.list({
      page: 1, page_size: 3, search: "", type: "all", status: "RUNNING",
    });

    expect(result.sessions.map((row) => row.id)).toEqual(valid.map((row) => row.id));
    expect(result.sessions).toHaveLength(3);
    expect(result.total).toBe(3);
    expect(new Set(result.sessions.map((row) => row.id)).size).toBe(3);
    expect(fixture.locks.flat()).toEqual(candidates.map((row) => row.id));
    expect(fixture.events.filter((event) => event.startsWith("expiry-check:")).map((event) => event.slice("expiry-check:".length)))
      .toEqual(candidates.map((row) => row.id));
    expect(fixture.transactionConfig()).toMatchObject({ isolationLevel: "repeatable read" });
    const candidateWhere = fixture.trace.whereConditions.slice(0, batches.length);
    expect(new Set(candidateWhere).size).toBe(batches.length);
    expect(fixture.trace.limits.every((limit) => limit <= 100)).toBe(true);
  });

  it("returns a full page after expired candidates are removed", async () => {
    const candidates = [
      listCandidate("expired-a", 10), listCandidate("expired-b", 9),
      listCandidate("valid-a", 8), listCandidate("valid-b", 7),
    ];
    const fixture = listDatabase([candidates.slice(0, 2), candidates.slice(2)], new Set(["expired-a", "expired-b"]), 2);
    const result = await sessionRepository.list({
      page: 1, page_size: 2, search: "", type: "all", status: "RUNNING",
    });
    expect(result.sessions.map((row) => row.id)).toEqual(["valid-a", "valid-b"]);
    expect(fixture.locks.flat()).toEqual(candidates.map((row) => row.id));
  });

  it("returns a short page only after exhausting the snapshot candidates", async () => {
    const candidates = [listCandidate("valid-a", 10), listCandidate("valid-b", 9)];
    const fixture = listDatabase([candidates], new Set(), 2);
    const result = await sessionRepository.list({
      page: 1, page_size: 3, search: "", type: "all", status: "RUNNING",
    });
    expect(result.sessions.map((row) => row.id)).toEqual(["valid-a", "valid-b"]);
    expect(result.sessions).toHaveLength(2);
    expect(fixture.locks).toEqual([["valid-a", "valid-b"]]);
  });

  it("terminates safely when the initial candidate batch is empty", async () => {
    const fixture = listDatabase([], new Set(), 0);
    const result = await sessionRepository.list({
      page: 1, page_size: 2, search: "", type: "all", status: "RUNNING",
    });
    expect(result.sessions).toEqual([]);
    expect(result.total).toBe(0);
    expect(fixture.locks).toEqual([[]]);
    expect(fixture.events).toEqual(["lock:"]);
  });

  it("applies offset to eligible rows after expired rows are removed", async () => {
    const candidates = [
      listCandidate("expired-a", 20), listCandidate("valid-a", 19),
      listCandidate("expired-b", 18), listCandidate("valid-b", 17),
      listCandidate("valid-c", 16), listCandidate("valid-d", 15),
    ];
    const fixture = listDatabase(
      [candidates.slice(0, 4), candidates.slice(4)],
      new Set(["expired-a", "expired-b"]),
      4,
    );
    const result = await sessionRepository.list({
      page: 2, page_size: 2, search: "", type: "all", status: "RUNNING",
    });
    expect(result.sessions.map((row) => row.id)).toEqual(["valid-c", "valid-d"]);
    expect(fixture.locks.flat()).toEqual(candidates.map((row) => row.id));
  });

  it("preserves filters, stable ordering, page size, total, and snapshot isolation", async () => {
    const candidates = Array.from({ length: 6 }, (_, i) => listCandidate(`valid-${i}`, 30 - i));
    const fixture = listDatabase([candidates], new Set(), 6);
    const result = await sessionRepository.list({
      page: 3,
      page_size: 2,
      search: "Candidate",
      type: "ROUND_1",
      status: "RUNNING",
      event_id: "04cf41cb-eef5-4260-8f36-df4c44772c59",
    });
    expect(result.sessions.map((row) => row.id)).toEqual(["valid-4", "valid-5"]);
    expect(result.total).toBe(6);
    expect(fixture.trace.where).toBe(2);
    expect(fixture.trace.whereConditions[0]).not.toBe(fixture.trace.whereConditions[1]);
    expect(fixture.trace.orderBy).toBe(1);
    expect(fixture.trace.limits).toEqual([6]);
    expect(fixture.trace.offsets).toEqual([]);
    expect(fixture.transactionConfig()).toMatchObject({ isolationLevel: "repeatable read" });
  });
});
