import { getTableName } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as schema from "../../../db/schema/index.js";

const databaseContext = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("../../../db/index.js", () => ({ getDatabase: () => databaseContext.database }));

import { roundOneResultsRepository, RoundOneResultsError } from "./round-one-results.repository.js";

const ids = {
  session: "04cf41cb-eef5-4260-8f36-df4c44772c59",
  major: "bc9a37d9-70cd-414c-8ab3-520805cc15b4",
  king: "ecbe0fab-c784-4c08-b474-a27ff6e260f4",
  kingTwo: "efbe0fab-c784-4c08-b474-a27ff6e260f4",
  queen: "a19cd177-2e4c-46f1-91e2-972e9c347f85",
  admin: "90b149aa-82cd-46e7-bb62-c91920506bf4",
};

type FakeCandidate = {
  scopeId: string;
  sourceSessionId: string;
  majorId: string;
  category: "KING" | "QUEEN";
  contestantId: string;
  voteCount: number;
};
type FakeScope = { id: string; sourceSessionId: string; majorId: string; category: "KING" | "QUEEN"; status: string; updatedAt: Date };
type FakeWinner = { id: string; sourceSessionId: string; majorId: string; category: "KING" | "QUEEN"; contestantId: string; resolutionMethod: string; confirmedBy: string; confirmedAt: Date };

function fixture(options: {
  status?: string;
  type?: string;
  catalog?: Array<{ id: string; majorId: string; category: "KING" | "QUEEN"; bibNumber: string; name: string }>;
  kingVotes?: Array<{ majorId: string; contestantId: string; voteCount: number }>;
  queenVotes?: Array<{ majorId: string; contestantId: string; voteCount: number }>;
  actor?: { role: string; status: string };
} = {}) {
  let catalog = options.catalog ?? [
    { id: ids.king, majorId: ids.major, category: "KING", bibNumber: "001", name: "King One" },
    { id: ids.kingTwo, majorId: ids.major, category: "KING", bibNumber: "002", name: "King Two" },
    { id: ids.queen, majorId: ids.major, category: "QUEEN", bibNumber: "003", name: "Queen One" },
  ];
  let kingVotes = options.kingVotes ?? [{ majorId: ids.major, contestantId: ids.king, voteCount: 4 }];
  let queenVotes = options.queenVotes ?? [{ majorId: ids.major, contestantId: ids.queen, voteCount: 2 }];
  const scopes: FakeScope[] = [];
  const candidates: FakeCandidate[] = [];
  const winners: FakeWinner[] = [];
  const lockTrace: string[] = [];
  const tableReads: string[] = [];
  let generatedId = 0;
  let currentCategory: "KING" | "QUEEN" = "KING";
  let deletionIndex = 0;
  let updateIndex = 0;

  function selectedRows(selection: Record<string, unknown>, tableName: string): unknown[] {
    const selectionKeys = Object.keys(selection);
    if (tableName === "voting_sessions") {
      return [{ id: ids.session, name: "Completed Round One", type: options.type ?? "ROUND_1", status: options.status ?? "COMPLETED" }];
    }
    if (tableName === "round_one_session_majors") return [{ id: ids.major, name: "Engineering" }];
    if (tableName === "majors") return [{ id: ids.major }];
    if (tableName === "contestants") return catalog;
    if (tableName === "round_one_ballots") {
      return selection.contestantId === schema.roundOneBallots.kingContestantId ? kingVotes : queenVotes;
    }
    if (tableName === "round_one_result_scopes") return scopes;
    if (tableName === "round_one_confirmed_winners") {
      if (selectionKeys.length === 1 && selectionKeys[0] === "id") return winners.map((winner) => ({ id: winner.id }));
      return winners;
    }
    if (tableName === "round_one_result_candidates") {
      if (selectionKeys.includes("scopeId")) {
        return candidates.map((candidate) => {
          const contestant = catalog.find((row) => row.id === candidate.contestantId);
          return {
            scopeId: candidate.scopeId,
            contestantId: candidate.contestantId,
            majorId: candidate.majorId,
            category: candidate.category,
            bibNumber: contestant?.bibNumber,
            name: contestant?.name,
            voteCount: candidate.voteCount,
          };
        });
      }
      return candidates.filter((candidate) => candidate.category === currentCategory);
    }
    if (tableName === "users") return [options.actor ?? { role: "ADMIN", status: "ACTIVE" }];
    return [];
  }

  const transaction = {
    select: (selection: Record<string, unknown>) => {
      let tableName = "";
      const builder: Record<string, unknown> = {};
      for (const method of ["from", "where", "innerJoin", "orderBy", "groupBy", "limit"] as const) {
        builder[method] = (...args: unknown[]) => {
          if (method === "from") {
            tableName = getTableName(args[0] as never);
            tableReads.push(tableName);
          }
          return builder;
        };
      }
      builder.for = (mode: string) => {
        lockTrace.push(`${tableName}:${mode}`);
        return builder;
      };
      builder.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) => {
        try { return Promise.resolve(selectedRows(selection, tableName)).then(resolve, reject); }
        catch (error) { return Promise.reject(error).then(resolve, reject); }
      };
      return builder;
    },
    insert: (table: unknown) => {
      const tableName = getTableName(table as never);
      let inserted: unknown;
      const builder: Record<string, unknown> = {};
      builder.values = (input: unknown) => {
        inserted = input;
        if (tableName === "round_one_result_scopes") {
          for (const row of input as Array<{ sourceSessionId: string; majorId: string; category: "KING" | "QUEEN"; status: string }>) {
            if (!scopes.some((scope) => scope.majorId === row.majorId && scope.category === row.category)) {
              scopes.push({ ...row, id: `scope-${row.majorId}-${row.category}`, updatedAt: new Date() });
            }
          }
        } else if (tableName === "round_one_result_candidates") {
          candidates.push(...(input as FakeCandidate[]));
        }
        return builder;
      };
      builder.onConflictDoNothing = () => builder;
      builder.returning = async () => {
        const input = inserted as Omit<FakeWinner, "id" | "confirmedAt">;
        const winner = { ...input, id: `winner-${++generatedId}`, confirmedAt: new Date() };
        winners.push(winner);
        const scope = scopes.find((row) => row.majorId === input.majorId && row.category === input.category);
        if (scope) scope.status = "CONFIRMED";
        return [winner];
      };
      builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(undefined).then(resolve, reject);
      return builder;
    },
    delete: (table: unknown) => {
      const tableName = getTableName(table as never);
      const builder: Record<string, unknown> = {};
      builder.where = () => {
        if (tableName === "round_one_result_candidates") {
          const category = (["KING", "QUEEN"] as const)[deletionIndex % 2];
          deletionIndex += 1;
          for (let index = candidates.length - 1; index >= 0; index -= 1) {
            if (candidates[index]?.category === category) candidates.splice(index, 1);
          }
        }
        return builder;
      };
      builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(undefined).then(resolve, reject);
      return builder;
    },
    update: (table: unknown) => {
      const tableName = getTableName(table as never);
      const builder: Record<string, unknown> = {};
      builder.set = (values: { status: string; updatedAt: Date }) => {
        (builder as Record<string, unknown>).__values = values;
        return builder;
      };
      builder.where = () => {
        if (tableName === "round_one_result_scopes") {
          const values = (builder as Record<string, unknown>).__values as { status: string; updatedAt: Date };
          const category = (["KING", "QUEEN"] as const)[updateIndex % 2];
          updateIndex += 1;
          const next = scopes.find((row) => row.category === category && row.status !== "CONFIRMED");
          if (next && values) { next.status = values.status; next.updatedAt = values.updatedAt; }
        }
        return builder;
      };
      builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(undefined).then(resolve, reject);
      return builder;
    },
  };

  databaseContext.database = { transaction: (callback: (tx: unknown) => Promise<unknown>) => {
    deletionIndex = 0;
    updateIndex = 0;
    return callback(transaction);
  } };
  return {
    scopes,
    candidates,
    winners,
    lockTrace,
    tableReads,
    setCatalog(value: typeof catalog) { catalog = value; },
    setVotes(king: typeof kingVotes, queen: typeof queenVotes) { kingVotes = king; queenVotes = queen; },
    refresh: () => roundOneResultsRepository.refresh(ids.session),
    confirm(input: Partial<Parameters<typeof roundOneResultsRepository.confirm>[0]> = {}) {
      currentCategory = input.category ?? "KING";
      return roundOneResultsRepository.confirm({
        sessionId: ids.session, majorId: ids.major, category: "KING", contestantId: ids.king, actorId: ids.admin, ...input,
      });
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("Round 1 results repository", () => {
  it.each([
    [{ status: "RUNNING" }, "RUNNING source"],
    [{ type: "ROUND_2" }, "non-Round-1 source"],
  ] as const)("rejects a %s", async (source) => {
    const test = fixture(source);
    await expect(test.refresh()).rejects.toMatchObject<Partial<RoundOneResultsError>>({ status: 409 });
    expect(test.scopes).toHaveLength(0);
  });

  it("uses the required-major snapshot and independently tallies both categories without participation joins", async () => {
    const test = fixture();
    const results = await test.refresh();
    expect(results).toHaveLength(1);
    expect(results[0]?.major).toEqual({ id: ids.major, name: "Engineering" });
    expect(results[0]?.categories[0]).toMatchObject({ status: "READY" });
    expect(results[0]?.categories[0]?.candidates).toEqual(expect.arrayContaining([
      { contestantId: ids.king, bibNumber: "001", name: "King One", voteCount: 4 },
      { contestantId: ids.kingTwo, bibNumber: "002", name: "King Two", voteCount: 0 },
    ]));
    expect(results[0]?.categories[1]?.candidates).toEqual([
      expect.objectContaining({ contestantId: ids.queen, voteCount: 2 }),
    ]);
    expect(test.tableReads).not.toContain("round_one_participation");
    expect(JSON.stringify(results)).not.toMatch(/voterId|acceptedAt|submittedAt|ballot/i);
  });

  it("classifies positive ties, zero-vote candidates, and empty categories", async () => {
    const test = fixture({
      catalog: [
        { id: ids.king, majorId: ids.major, category: "KING", bibNumber: "001", name: "King One" },
        { id: ids.kingTwo, majorId: ids.major, category: "KING", bibNumber: "002", name: "King Two" },
      ],
      kingVotes: [
        { majorId: ids.major, contestantId: ids.king, voteCount: 3 },
        { majorId: ids.major, contestantId: ids.kingTwo, voteCount: 3 },
      ],
      queenVotes: [],
    });
    const results = await test.refresh();
    expect(results[0]?.categories[0]?.status).toBe("TIED");
    expect(results[0]?.categories[1]).toMatchObject({ status: "NO_VOTES", candidates: [] });
  });

  it("refreshes idempotently and includes contestants added after completion as zero-vote candidates", async () => {
    const test = fixture();
    await test.refresh();
    test.setCatalog([
      { id: ids.king, majorId: ids.major, category: "KING", bibNumber: "001", name: "King One" },
      { id: ids.kingTwo, majorId: ids.major, category: "KING", bibNumber: "002", name: "King Two" },
      { id: ids.queen, majorId: ids.major, category: "QUEEN", bibNumber: "003", name: "Queen One" },
      { id: "b4b149aa-82cd-46e7-bb62-c91920506bf4", majorId: ids.major, category: "KING", bibNumber: "004", name: "Late King" },
    ]);
    await expect(test.confirm()).rejects.toMatchObject<Partial<RoundOneResultsError>>({ status: 409 });
    const results = await test.refresh();
    const kings = results[0]?.categories[0]?.candidates ?? [];
    expect(kings).toHaveLength(3);
    expect(kings.find((candidate) => candidate.bibNumber === "004")).toMatchObject({ voteCount: 0 });
    expect(test.candidates.filter((candidate) => candidate.category === "KING")).toHaveLength(3);
  });

  it("does not mutate confirmed scopes during refresh", async () => {
    const test = fixture();
    await test.refresh();
    for (const scope of test.scopes) scope.status = "CONFIRMED";
    const before = structuredClone(test.candidates);
    await test.refresh();
    expect(test.candidates).toEqual(before);
  });

  it("rejects confirmation when the persisted result scopes are incomplete", async () => {
    const test = fixture();
    await expect(test.confirm()).rejects.toMatchObject<Partial<RoundOneResultsError>>({ status: 409 });
    expect(test.scopes).toHaveLength(0);
    expect(test.winners).toHaveLength(0);
  });

  it("detects stale candidate counts, requires refresh, then confirms the current unique positive leader", async () => {
    const test = fixture();
    await test.refresh();
    test.setVotes([
      { majorId: ids.major, contestantId: ids.king, voteCount: 2 },
      { majorId: ids.major, contestantId: ids.kingTwo, voteCount: 7 },
    ], [{ majorId: ids.major, contestantId: ids.queen, voteCount: 2 }]);
    await expect(test.confirm({ contestantId: ids.kingTwo })).rejects.toMatchObject<Partial<RoundOneResultsError>>({ status: 409 });
    expect(test.winners).toHaveLength(0);
    await test.refresh();
    const winner = await test.confirm({ contestantId: ids.kingTwo });
    expect(winner).toMatchObject({ contestantId: ids.kingTwo, resolutionMethod: "DIRECT", confirmedBy: ids.admin });
    expect(test.candidates.find((candidate) => candidate.contestantId === ids.kingTwo)?.voteCount).toBe(7);
  });

  it.each([
    ["tied", [{ majorId: ids.major, contestantId: ids.king, voteCount: 3 }, { majorId: ids.major, contestantId: ids.kingTwo, voteCount: 3 }], 409],
    ["no votes", [], 409],
    ["non-leader", [{ majorId: ids.major, contestantId: ids.king, voteCount: 4 }], 409],
  ] as const)("rejects %s direct winner confirmation", async (caseName, votes, status) => {
    const test = fixture({ kingVotes: [...votes] });
    await test.refresh();
    const requested = caseName === "non-leader" ? ids.kingTwo : ids.king;
    await expect(test.confirm({ contestantId: requested })).rejects.toMatchObject<Partial<RoundOneResultsError>>({ status });
    expect(test.winners).toHaveLength(0);
  });

  it("rejects confirmation for an empty category", async () => {
    const test = fixture({ catalog: [], kingVotes: [], queenVotes: [] });
    await test.refresh();
    await expect(test.confirm({ category: "QUEEN" })).rejects.toMatchObject<Partial<RoundOneResultsError>>({ status: 409 });
    expect(test.winners).toHaveLength(0);
  });

  it("makes same-winner retries idempotent and rejects a conflicting winner", async () => {
    const test = fixture();
    await test.refresh();
    const first = await test.confirm();
    const retry = await test.confirm();
    expect(retry).toEqual(first);
    await expect(test.confirm({ contestantId: ids.kingTwo })).rejects.toMatchObject<Partial<RoundOneResultsError>>({ status: 409 });
    expect(test.winners).toHaveLength(1);
  });

  it.each([
    [{ role: "STUDENT", status: "ACTIVE" }],
    [{ role: "ADMIN", status: "SUSPENDED" }],
  ])("rechecks actor authorization in the confirmation transaction", async (actor) => {
    const test = fixture({ actor });
    await test.refresh();
    await expect(test.confirm()).rejects.toMatchObject<Partial<RoundOneResultsError>>({ status: 403 });
    expect(test.winners).toHaveLength(0);
  });

  it("acquires source, major, contestant, and scope locks in the same order for refresh and confirmation", async () => {
    const test = fixture();
    await test.refresh();
    const refreshOrder = test.lockTrace.filter((entry) => /^(voting_sessions|majors|contestants|round_one_result_scopes):/.test(entry));
    expect(refreshOrder.slice(0, 4)).toEqual([
      "voting_sessions:share", "majors:update", "contestants:share", "round_one_result_scopes:update",
    ]);
    test.lockTrace.splice(0);
    await test.confirm();
    const confirmOrder = test.lockTrace.filter((entry) => /^(voting_sessions|majors|contestants|round_one_result_scopes|users):/.test(entry));
    expect(confirmOrder.slice(0, 5)).toEqual([
      "voting_sessions:share", "majors:update", "contestants:share", "round_one_result_scopes:update", "users:share",
    ]);
  });
});
