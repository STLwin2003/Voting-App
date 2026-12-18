import { beforeEach, describe, expect, it, vi } from "vitest";

const databaseContext = vi.hoisted(() => ({ database: undefined as unknown }));

vi.mock("../../db/index.js", () => ({
  getDatabase: () => databaseContext.database,
}));

import { majors } from "../../db/schema/majors.js";
import type { NewContestant } from "./contestants.csv.js";
import { contestantRepository } from "./contestants.repository.js";

const majorId = "0dcf6b04-f963-4f52-91b1-85c4653b472d";

describe("contestant repository batch transactions", () => {
  let persisted: NewContestant[];
  let staged: NewContestant[];

  beforeEach(() => {
    persisted = [];
    staged = [];
    const database = {
      transaction: async (callback: (transaction: unknown) => Promise<unknown>) => {
        const transaction = {
          select: () => ({
            from: (table: unknown) => ({
              where: () =>
                table === majors
                  ? { for: async () => [{ id: majorId }] }
                  : Promise.resolve([]),
            }),
          }),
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
});
