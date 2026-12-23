import mongoose from "mongoose";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityLogModel, VotingEventModel } from "../models/index.js";
import {
  assertMajorMinimumCandidates,
  buildMajorCsvStats,
  deleteMajorCategoryImportBatch,
  getMajorCategoryImportBatchById,
  mergeMajorCsvCandidates,
  storeMajorCategoryImportBatch,
} from "../services/election.service.js";
import {
  MIN_CANDIDATES_PER_GENDER_MAJOR,
  parseMajorCategoryCsv,
} from "../utils/contestants.csv.js";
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

describe("per-major category CSV import and 15+ per-gender enforcement", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const ceit = { id: new mongoose.Types.ObjectId().toString(), code: "CEIT", name: "Computer Engineering & IT" };
  const ec = { id: new mongoose.Types.ObjectId().toString(), code: "EC", name: "Electronic Engineering" };

  it("parses a single CSV per major and validates minimum 15 Boys & 15 Girls", () => {
    const shortPreview = parseMajorCategoryCsv(makeCsv(14, 15, "CEIT"), ceit, [ec], "ceit_short.csv");
    expect(shortPreview.boyCount).toBe(14);
    expect(shortPreview.girlCount).toBe(15);
    expect(shortPreview.minimumPerGender).toBe(MIN_CANDIDATES_PER_GENDER_MAJOR);
    expect(shortPreview.meetsMinimum).toBe(false);
    expect(shortPreview.invalidRows).toBe(0);

    const validPreview = parseMajorCategoryCsv(makeCsv(18, 16, "CEIT"), ceit, [ec], "ceit_full.csv");
    expect(validPreview.boyCount).toBe(18);
    expect(validPreview.girlCount).toBe(16);
    expect(validPreview.meetsMinimum).toBe(true);
    expect(validPreview.filename).toBe("ceit_full.csv");
  });

  it("flags wrong-major roll numbers, invalid genders, and duplicates", () => {
    const csv = Buffer.from(
      [
        "Serial No.,Roll No.,Name,Gender",
        "1,IV.CEIT-1,Aung,Boy",
        "1,IV.EC-2,Wrong Major,Boy",
        "2,IV.CEIT-3,Bad Gender,Other",
        "1,IV.CEIT-1,Dup Roll,Girl",
        "2,IV.CEIT-4,Ok Girl,Queen",
      ].join("\n"),
      "utf-8",
    );
    const preview = parseMajorCategoryCsv(csv, ceit, [ec], "bad.csv");
    expect(preview.validRows).toBe(1);
    expect(preview.rows[1]?.errors[0]).toMatch(/does not match target major CEIT/i);
    expect(preview.rows[2]?.errors[0]).toMatch(/Boy\/King or Girl\/Queen/i);
    expect(preview.rows[0]?.duplicate).toBe(true);
    expect(preview.rows[3]?.duplicate).toBe(true);
  });

  it("replaces only the target major when merging and blocks cross-major duplicate rolls", () => {
    const ceitRows = parseMajorCategoryCsv(makeCsv(15, 15, "CEIT"), ceit, [ec]).normalizedRecords;
    const ecRows = parseMajorCategoryCsv(makeCsv(15, 15, "EC"), ec, [ceit]).normalizedRecords;

    const initial = mergeMajorCsvCandidates([], [
      { majorId: ceit.id, rows: ceitRows },
      { majorId: ec.id, rows: ecRows },
    ]);
    expect(initial).toHaveLength(60);

    const updatedCeitRows = parseMajorCategoryCsv(makeCsv(16, 16, "CEIT"), ceit, [ec]).normalizedRecords;
    const merged = mergeMajorCsvCandidates(initial, [{ majorId: ceit.id, rows: updatedCeitRows }]);
    expect(merged).toHaveLength(62);
    expect(() => assertMajorMinimumCandidates(merged)).not.toThrow();

    const stats = buildMajorCsvStats(merged, [
      {
        majorId: new mongoose.Types.ObjectId(ceit.id),
        majorCode: "CEIT",
        filename: "ceit_v2.csv",
        boyCount: 16,
        girlCount: 16,
        uploadedAt: new Date(),
      },
    ]);
    expect(stats.find((s) => s.majorCode === "CEIT")).toMatchObject({
      boyCount: 16,
      girlCount: 16,
      filename: "ceit_v2.csv",
      meetsMinimum: true,
    });

    // Cross-major roll collision rejected
    const collisionRows = [
      { ...ecRows[0]!, rollNumber: "IV.CEIT-1" },
    ];
    expect(() =>
      mergeMajorCsvCandidates(merged, [{ majorId: ec.id, rows: collisionRows }]),
    ).toThrow(/duplicated across/i);
  });

  it("strictly enforces 15 Boys & 15 Girls per major in createEvent", async () => {
    const actorId = new mongoose.Types.ObjectId().toString();
    const shortPreview = parseMajorCategoryCsv(makeCsv(10, 12, "CEIT"), ceit, [ec], "short.csv");
    const shortBatch = storeMajorCategoryImportBatch({
      actorId,
      majorId: ceit.id,
      majorCode: ceit.code,
      majorName: ceit.name,
      filename: shortPreview.filename,
      boyCount: shortPreview.boyCount,
      girlCount: shortPreview.girlCount,
      rows: shortPreview.normalizedRecords,
    });

    const fullPreview = parseMajorCategoryCsv(makeCsv(15, 16, "CEIT"), ceit, [ec], "full.csv");
    const fullBatch = storeMajorCategoryImportBatch({
      actorId,
      majorId: ceit.id,
      majorCode: ceit.code,
      majorName: ceit.name,
      filename: fullPreview.filename,
      boyCount: fullPreview.boyCount,
      girlCount: fullPreview.girlCount,
      rows: fullPreview.normalizedRecords,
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
      await expect(
        createEvent(
          {
            ...reqBase,
            body: {
              name: "Major Gala",
              electionMode: "BY_MAJOR",
              defaultDurationSeconds: 7200,
              majorImportBatchIds: [shortBatch],
            },
          } as Request,
          mockRes(),
          noopNext,
        ),
      ).rejects.toMatchObject({ statusCode: 400 });

      // Short batch remains intact after rejection
      expect(getMajorCategoryImportBatchById(shortBatch, actorId).boyCount).toBe(10);

      const createdId = new mongoose.Types.ObjectId();
      const createSpy = vi.spyOn(VotingEventModel, "create").mockResolvedValue({
        _id: createdId,
        name: "Major Gala",
        electionMode: "BY_MAJOR",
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
            majorImportBatchIds: [fullBatch],
          },
        } as Request,
        res,
        noopNext,
      );
      expect(res.statusCode).toBe(201);
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          csvFilesByMajor: [
            expect.objectContaining({
              majorCode: "CEIT",
              filename: "full.csv",
              boyCount: 15,
              girlCount: 16,
            }),
          ],
        }),
      );
    } finally {
      deleteMajorCategoryImportBatch(shortBatch);
      deleteMajorCategoryImportBatch(fullBatch);
    }
  });
});
