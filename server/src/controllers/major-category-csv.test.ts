import mongoose from "mongoose";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityLogModel, VotingEventModel, VotingSessionModel } from "../models/index.js";
import {
  assertMajorMinimumCandidates,
  buildMajorCsvStats,
  deleteMajorCategoryImportBatch,
  getMajorCategoryImportBatchById,
  mergeMajorCsvCandidates,
  storeMajorCategoryImportBatch,
} from "../services/election.service.js";
import { parseMajorCategoryCsv } from "../utils/contestants.csv.js";
import { createEvent } from "./election.controller.js";

const noopNext = () => undefined;

function mockRes() {
  const res = {
    statusCode: 200,
    payload: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(data: unknown) {
      res.payload = data;
      return res;
    },
  };
  return res as unknown as Response & { statusCode: number; payload: Record<string, unknown> };
}

function makeCsv(boyCount: number, girlCount: number, prefix = "CEIT"): Buffer {
  const lines = ["Serial No.,Roll No.,Name,Gender"];
  for (let i = 1; i <= boyCount; i += 1) {
    lines.push(`${i},IV.${prefix}-${i},Boy ${i},Boy`);
  }
  for (let i = 1; i <= girlCount; i += 1) {
    lines.push(`${i},IV.${prefix}-${100 + i},Girl ${i},Girl`);
  }
  return Buffer.from(lines.join("\n"), "utf-8");
}

describe("major category CSV import without target major selection or row limits", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const ceit = { id: new mongoose.Types.ObjectId().toString(), code: "CEIT", name: "Computer Engineering & IT" };
  const ec = { id: new mongoose.Types.ObjectId().toString(), code: "EC", name: "Electronic Engineering" };

  it("derives majors from Roll No. or Major column with no minimum row count", () => {
    const smallPreview = parseMajorCategoryCsv(makeCsv(2, 1, "CEIT"), [ceit, ec], [], "ceit_small.csv");
    expect(smallPreview.boyCount).toBe(2);
    expect(smallPreview.girlCount).toBe(1);
    expect(smallPreview.invalidRows).toBe(0);
    expect(smallPreview.filename).toBe("ceit_small.csv");
    expect(smallPreview.majorStats).toEqual([
      {
        majorId: ceit.id,
        majorCode: "CEIT",
        majorName: ceit.name,
        boyCount: 2,
        girlCount: 1,
      },
    ]);

    const mixedCsv = Buffer.from(
      [
        "Serial No.,Roll No.,Name,Gender,Major",
        "1,IV.CEIT-1,Boy One,Boy,",
        "1,IV.EC-1,Girl One,Girl,",
        "2,2026-009,Boy Two,Boy,EC",
      ].join("\n"),
      "utf-8",
    );
    const mixedPreview = parseMajorCategoryCsv(mixedCsv, [ceit, ec], [], "mixed.csv");
    expect(mixedPreview.validRows).toBe(3);
    expect(mixedPreview.invalidRows).toBe(0);
    expect(mixedPreview.majorStats).toEqual([
      { majorId: ceit.id, majorCode: "CEIT", majorName: ceit.name, boyCount: 1, girlCount: 0 },
      { majorId: ec.id, majorCode: "EC", majorName: ec.name, boyCount: 1, girlCount: 1 },
    ]);
  });

  it("accepts more than 5000 rows without a maximum row restriction", () => {
    const lines = ["Serial No.,Roll No.,Name,Gender"];
    for (let i = 1; i <= 5_001; i += 1) {
      lines.push(`${i},IV.CEIT-${i},Candidate ${i},${i % 2 === 0 ? "Girl" : "Boy"}`);
    }
    const preview = parseMajorCategoryCsv(
      Buffer.from(lines.join("\n"), "utf-8"),
      [ceit, ec],
      [],
      "large.csv",
    );
    expect(preview.totalRows).toBe(5_001);
    expect(preview.validRows).toBe(5_001);
    expect(preview.invalidRows).toBe(0);
  });

  it("flags unresolved majors, invalid genders, and duplicates", () => {
    const csv = Buffer.from(
      [
        "Serial No.,Roll No.,Name,Gender",
        "1,IV.CEIT-1,Aung,Boy",
        "1,2026-999,No Major,Boy",
        "2,IV.CEIT-3,Bad Gender,Other",
        "1,IV.CEIT-1,Dup Roll,Girl",
        "2,IV.CEIT-4,Ok Girl,Queen",
      ].join("\n"),
      "utf-8",
    );
    const preview = parseMajorCategoryCsv(csv, [ceit], [ec], "bad.csv");
    expect(preview.validRows).toBe(1);
    expect(preview.rows[1]?.errors[0]).toMatch(/Could not derive an active major/i);
    expect(preview.rows[2]?.errors[0]).toMatch(/Boy\/King or Girl\/Queen/i);
    expect(preview.rows[0]?.duplicate).toBe(true);
    expect(preview.rows[3]?.duplicate).toBe(true);
  });

  it("replaces only majors present in the uploaded batch and blocks cross-major duplicate rolls", () => {
    const ceitRows = parseMajorCategoryCsv(makeCsv(2, 2, "CEIT"), [ceit, ec]).normalizedRecords;
    const ecRows = parseMajorCategoryCsv(makeCsv(2, 2, "EC"), [ceit, ec]).normalizedRecords;

    const initial = mergeMajorCsvCandidates([], [{ rows: ceitRows }, { rows: ecRows }]);
    expect(initial).toHaveLength(8);

    const updatedCeitRows = parseMajorCategoryCsv(makeCsv(3, 3, "CEIT"), [ceit, ec]).normalizedRecords;
    const merged = mergeMajorCsvCandidates(initial, [{ rows: updatedCeitRows }]);
    expect(merged).toHaveLength(10);
    expect(() => assertMajorMinimumCandidates(merged)).not.toThrow();

    const stats = buildMajorCsvStats(merged, [
      {
        majorId: new mongoose.Types.ObjectId(ceit.id),
        majorCode: "CEIT",
        filename: "ceit_v2.csv",
        boyCount: 3,
        girlCount: 3,
        uploadedAt: new Date(),
      },
    ]);
    expect(stats.find((s) => s.majorCode === "CEIT")).toMatchObject({
      boyCount: 3,
      girlCount: 3,
      filename: "ceit_v2.csv",
      meetsMinimum: true,
    });

    // Cross-major roll collision rejected
    const collisionRows = [{ ...ecRows[0]!, rollNumber: "IV.CEIT-1" }];
    expect(() => mergeMajorCsvCandidates(merged, [{ rows: collisionRows }])).toThrow(
      /duplicated across/i,
    );
  });

  it("allows creating BY_MAJOR events with fewer than 15 Boys & 15 Girls", async () => {
    const actorId = new mongoose.Types.ObjectId().toString();
    const smallPreview = parseMajorCategoryCsv(makeCsv(2, 3, "CEIT"), [ceit, ec], [], "small.csv");
    const smallBatch = storeMajorCategoryImportBatch({
      actorId,
      filename: smallPreview.filename,
      boyCount: smallPreview.boyCount,
      girlCount: smallPreview.girlCount,
      majorStats: smallPreview.majorStats,
      rows: smallPreview.normalizedRecords,
    });

    const reqBase = {
      params: {},
      query: {},
      mongoUser: {
        id: actorId,
        name: "Super Admin",
        email: null,
        emailVerified: false,
        rollNumber: null,
        majorId: null,
        departmentName: null,
        position: null,
        role: "SUPER_ADMIN" as const,
        adminPermission: null,
        displayRole: "SUPER_ADMIN" as const,
        status: "ACTIVE" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    };

    try {
      expect(getMajorCategoryImportBatchById(smallBatch, actorId).boyCount).toBe(2);

      const createdId = new mongoose.Types.ObjectId();
      const createdSessionId = new mongoose.Types.ObjectId();
      const createSpy = vi.spyOn(VotingEventModel, "create").mockResolvedValue({
        _id: createdId,
        name: "Major Gala",
        electionMode: "BY_MAJOR",
        defaultDurationSeconds: 7200,
        status: "DRAFT",
      } as never);
      const sessionCreateSpy = vi.spyOn(VotingSessionModel, "create").mockResolvedValue({
        _id: createdSessionId,
      } as never);
      vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

      const res = mockRes();
      await createEvent(
        {
          ...reqBase,
          body: {
            name: "Major Gala",
            electionMode: "BY_MAJOR",
            defaultDurationSeconds: 7200,
            majorImportBatchIds: [smallBatch],
          },
        } as Request,
        res,
        noopNext,
      );
      expect(res.statusCode).toBe(201);
      expect(res.payload.event).toMatchObject({
        id: createdId.toString(),
        sessionId: createdSessionId.toString(),
      });
      expect(sessionCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: createdId,
          status: "READY",
          durationSeconds: 7200,
        }),
      );
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          csvFilesByMajor: [
            expect.objectContaining({
              majorCode: "CEIT",
              filename: "small.csv",
              boyCount: 2,
              girlCount: 3,
            }),
          ],
        }),
      );
    } finally {
      deleteMajorCategoryImportBatch(smallBatch);
    }
  });

  it("saves trimmed kingTitle and optional queenTitle as null when blank for BY_MAJOR events", async () => {
    const actorId = new mongoose.Types.ObjectId().toString();
    const preview = parseMajorCategoryCsv(makeCsv(1, 1, "CEIT"), [ceit, ec], [], "titles.csv");
    const batchId = storeMajorCategoryImportBatch({
      actorId,
      filename: preview.filename,
      boyCount: preview.boyCount,
      girlCount: preview.girlCount,
      majorStats: preview.majorStats,
      rows: preview.normalizedRecords,
    });

    const reqBase = {
      params: {},
      query: {},
      mongoUser: {
        id: actorId,
        name: "Super Admin",
        email: null,
        emailVerified: false,
        rollNumber: null,
        majorId: null,
        departmentName: null,
        position: null,
        role: "SUPER_ADMIN" as const,
        adminPermission: null,
        displayRole: "SUPER_ADMIN" as const,
        status: "ACTIVE" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    };

    try {
      const createdId = new mongoose.Types.ObjectId();
      const createSpy = vi.spyOn(VotingEventModel, "create").mockResolvedValue({
        _id: createdId,
        name: "Major Titles Gala",
        electionMode: "BY_MAJOR",
        defaultDurationSeconds: 7200,
        status: "DRAFT",
      } as never);
      vi.spyOn(VotingSessionModel, "create").mockResolvedValue({
        _id: new mongoose.Types.ObjectId(),
      } as never);
      vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

      const res = mockRes();
      await createEvent(
        {
          ...reqBase,
          body: {
            name: "Major Titles Gala",
            electionMode: "BY_MAJOR",
            kingTitle: "  Prince  ",
            queenTitle: "   ",
            defaultDurationSeconds: 7200,
            majorImportBatchIds: [batchId],
          },
        } as Request,
        res,
        noopNext,
      );
      expect(res.statusCode).toBe(201);
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          kingTitle: "Prince",
          queenTitle: null,
        }),
      );
    } finally {
      deleteMajorCategoryImportBatch(batchId);
    }
  });
});
