import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const databaseContext = vi.hoisted(() => ({ database: undefined as unknown }));

vi.mock("../../db/index.js", () => ({
  getDatabase: () => databaseContext.database,
}));

import { majors } from "../../db/schema/majors.js";
import type { NewContestant } from "./contestants.csv.js";
import { contestantRepository } from "./contestants.repository.js";

const majorId = "0dcf6b04-f963-4f52-91b1-85c4653b472d";
const secondMajorId = "f1b1c2ac-2345-4ec8-a588-cf1a09ac1234";

describe("contestant repository batch transactions", () => {
  let persisted: NewContestant[];
  let staged: NewContestant[];
  let activeMajorRows: Array<{ id: string }>;
  let majorLockEvents: string[];
  let majorLockOrderSql: string | undefined;

  beforeEach(() => {
    persisted = [];
    staged = [];
    activeMajorRows = [{ id: majorId }];
    majorLockEvents = [];
    majorLockOrderSql = undefined;
    const database = {
      transaction: async (callback: (transaction: unknown) => Promise<unknown>) => {
        const transaction = {
          select: () => {
            let selectedTable: unknown;
            const builder: Record<string, unknown> = {};
            builder.from = (table: unknown) => { selectedTable = table; return builder; };
            builder.where = () => builder;
            builder.orderBy = (...ordering: unknown[]) => {
              if (selectedTable === majors) {
                majorLockEvents.push("orderBy");
                majorLockOrderSql = new PgDialect().sqlToQuery(ordering[0] as never).sql;
              }
              return builder;
            };
            builder.for = async (mode: string) => {
              if (selectedTable === majors) {
                majorLockEvents.push(`for:${mode}`);
                return activeMajorRows;
              }
              return [];
            };
            return builder;
          },
          insert: () => ({
            values: (records: NewContestant[]) => {
              staged.push(...records);
              return {
                returning: async () => {
                  throw Object.assign(new Error("unique conflict"), { code: "23505" });
                },
              };
            },
          }),
        };
        try {
          const result = await callback(transaction);
          persisted.push(...staged);
          return result;
        } catch (error: unknown) {
          staged = [];
          throw error;
        }
      },
    };
    databaseContext.database = database;
  });

  it("rolls back the whole staged batch when the insert conflicts", async () => {
    const batch: NewContestant[] = [
      { bibNumber: "001", name: "Ada", majorId, category: "KING" },
      { bibNumber: "002", name: "Grace", majorId, category: "QUEEN" },
    ];

    await expect(contestantRepository.insertBatch(batch)).rejects.toMatchObject({
      code: "23505",
    });
    expect(staged).toHaveLength(0);
    expect(persisted).toHaveLength(0);
  });

  it("orders all major row locks by ascending major ID before acquiring FOR SHARE locks", async () => {
    activeMajorRows = [{ id: majorId }, { id: secondMajorId }];
    const batch: NewContestant[] = [
      { bibNumber: "003", name: "Later major", majorId: secondMajorId, category: "KING" },
      { bibNumber: "004", name: "Earlier major", majorId, category: "QUEEN" },
    ];

    await expect(contestantRepository.insertBatch(batch)).rejects.toMatchObject({ code: "23505" });

    expect(majorLockEvents).toEqual(["orderBy", "for:share"]);
    expect(majorLockOrderSql).toMatch(/"majors"\."id" asc/i);
  });
});
