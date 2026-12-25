import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BallotModel,
  MajorModel,
  ParticipationModel,
  SystemSettingsModel,
  VotingCodeModel,
  VotingCodeUsageModel,
  VotingEventModel,
  VotingHistoryModel,
  VotingSessionModel,
} from "../models/index.js";
import { generatePlainVotingCode, hashVotingCode } from "../services/voting-code.service.js";
import { submitBallot } from "./voter.controller.js";
import { listVotingHistory } from "./voting-history.controller.js";

function makeQuery<T>(result: T) {
  const q = {
    session: vi.fn(() => q),
    sort: vi.fn(() => q),
    skip: vi.fn(() => q),
    limit: vi.fn(() => q),
    lean: vi.fn(async () => result),
  };
  return q;
}

function mockRes() {
  const headers = new Map<string, string>();
  const res = {
    statusCode: 200,
    payload: {} as Record<string, unknown>,
    headers,
    setHeader(key: string, value: string) {
      headers.set(key.toLowerCase(), value);
      return res;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(data: Record<string, unknown>) {
      res.payload = data;
      return res;
    },
  };
  return res as unknown as Response & typeof res;
}

const noopNext: NextFunction = () => undefined;

describe("voting history recording and admin search", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_ACCESS_SECRET = "test-secret-for-voting-history-at-least-32-chars";
    process.env.JWT_ISSUER = "campus-crown-test";
    process.env.JWT_AUDIENCE = "campus-crown-client";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("records student and candidate details on ballot submission and rolls back on history error", async () => {
    const majorId = new mongoose.Types.ObjectId();
    const kingId = new mongoose.Types.ObjectId();
    const queenId = new mongoose.Types.ObjectId();
    const studentId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const sessionId = new mongoose.Types.ObjectId();
    const code = generatePlainVotingCode();
    const codeId = new mongoose.Types.ObjectId();

    vi.spyOn(SystemSettingsModel, "findById").mockReturnValue(
      makeQuery({ _id: "singleton", votingSystemLocked: false }) as never,
    );
    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      makeQuery({
        _id: eventId,
        name: "2026 King & Queen",
        status: "ACTIVE",
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 60_000),
      }) as never,
    );
    vi.spyOn(MajorModel, "findById").mockReturnValue(
      makeQuery({ _id: majorId, code: "CEIT", name: "Computer Engineering & IT" }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      makeQuery({
        _id: sessionId,
        eventId,
        roundNumber: 1,
        electionMode: "BY_MAJOR",
        status: "RUNNING",
        deadlineAt: new Date(Date.now() + 60_000),
        candidateSnapshots: [
          { contestantId: kingId, majorId, majorName: "CEIT", majorCode: "CEIT", category: "KING", bibNumber: "6", name: "Mg July Maung" },
          { contestantId: queenId, majorId, majorName: "CEIT", majorCode: "CEIT", category: "QUEEN", bibNumber: "3", name: "Ma Su" },
        ],
      }) as never,
    );
    vi.spyOn(VotingCodeModel, "findOne").mockReturnValue(
      makeQuery({ _id: codeId, eventId, userId: studentId, codeHash: hashVotingCode(code.raw), status: "ACTIVE" }) as never,
    );
    vi.spyOn(VotingCodeUsageModel, "findOne").mockReturnValue(makeQuery(null) as never);
    vi.spyOn(ParticipationModel, "findOne").mockReturnValue(makeQuery(null) as never);
    const usageId = new mongoose.Types.ObjectId();
    const partId = new mongoose.Types.ObjectId();
    const ballotId = new mongoose.Types.ObjectId();
    vi.spyOn(VotingCodeUsageModel, "create").mockResolvedValue({ _id: usageId } as never);
    vi.spyOn(ParticipationModel, "create").mockResolvedValue({ _id: partId } as never);
    vi.spyOn(BallotModel, "create").mockResolvedValue({ _id: ballotId } as never);
    const delUsageSpy = vi.spyOn(VotingCodeUsageModel, "findByIdAndDelete").mockResolvedValue(null as never);
    const delPartSpy = vi.spyOn(ParticipationModel, "findByIdAndDelete").mockResolvedValue(null as never);
    const delBallotSpy = vi.spyOn(BallotModel, "findByIdAndDelete").mockResolvedValue(null as never);

    const req = {
      params: { sessionId: sessionId.toString() },
      body: {
        kingContestantId: kingId.toString(),
        queenContestantId: queenId.toString(),
        votingCode: code.formatted,
      },
      mongoUser: {
        id: studentId.toString(),
        name: "Mg Aung",
        email: "mgaung@uni.edu",
        emailVerified: true,
        rollNumber: "V(SEM-I).CEIT-3",
        majorId: majorId.toString(),
        departmentName: null,
        position: null,
        role: "STUDENT",
        adminPermission: null,
        displayRole: "STUDENT",
        status: "ACTIVE",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    } as unknown as Request;

    const historySpy = vi
      .spyOn(VotingHistoryModel, "create")
      .mockResolvedValueOnce({ _id: new mongoose.Types.ObjectId() } as never);

    const okRes = mockRes();
    await submitBallot(req, okRes, noopNext);
    expect(okRes.statusCode).toBe(201);
    expect(historySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId,
        eventId,
        roundNumber: 1,
        voterId: studentId,
        voterRole: "STUDENT",
        studentName: "Mg Aung",
        rollNumber: "V(SEM-I).CEIT-3",
        majorCode: "CEIT",
        majorName: "Computer Engineering & IT",
        kingContestantId: kingId,
        kingCandidateName: "Mg July Maung",
        kingBibNumber: "6",
        queenContestantId: queenId,
        queenCandidateName: "Ma Su",
        queenBibNumber: "3",
        votedAt: expect.any(Date),
      }),
    );

    // If VotingHistoryModel.create fails, ballot/participation/usage roll back cleanly
    historySpy.mockRejectedValueOnce(new Error("Simulated history write failure"));
    await expect(submitBallot(req, mockRes(), noopNext)).rejects.toThrow(
      "Simulated history write failure",
    );
    expect(delBallotSpy).toHaveBeenCalledWith(ballotId);
    expect(delPartSpy).toHaveBeenCalledWith(partId);
    expect(delUsageSpy).toHaveBeenCalledWith(usageId);
  });

  it("supports case-insensitive partial student name search, regex escaping, and pagination", async () => {
    const now = new Date("2026-12-24T04:05:00.000Z");
    const docs = [
      {
        _id: new mongoose.Types.ObjectId(),
        sessionId: new mongoose.Types.ObjectId(),
        eventId: new mongoose.Types.ObjectId(),
        roundNumber: 1,
        electionMode: "BY_MAJOR",
        voterId: new mongoose.Types.ObjectId(),
        voterRole: "STUDENT",
        studentName: "Mg Aung",
        rollNumber: "V(SEM-I).CEIT-3",
        majorId: new mongoose.Types.ObjectId(),
        majorCode: "CEIT",
        majorName: "Computer Engineering & IT",
        kingContestantId: new mongoose.Types.ObjectId(),
        kingCandidateName: "Mg July Maung",
        kingBibNumber: "6",
        queenContestantId: new mongoose.Types.ObjectId(),
        queenCandidateName: "Ma Su",
        queenBibNumber: "3",
        votedAt: now,
      },
    ];

    const findSpy = vi.spyOn(VotingHistoryModel, "find").mockImplementation((filter?: Record<string, unknown>) => {
      if (filter && Object.keys(filter).length === 0 && findSpy.mock.calls.length === 2) {
        return makeQuery(docs) as never;
      }
      return makeQuery(docs) as never;
    });
    const countSpy = vi.spyOn(VotingHistoryModel, "countDocuments").mockResolvedValue(1 as never);

    const res = mockRes();
    await listVotingHistory(
      { query: { search: "aung (test)", page: "1", limit: "20" } } as unknown as Request,
      res,
      noopNext,
    );

    expect(res.statusCode).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const filter = findSpy.mock.calls[0]?.[0] as { studentName: RegExp };
    expect(filter.studentName).toBeInstanceOf(RegExp);
    expect(filter.studentName.flags).toContain("i");
    expect(filter.studentName.test("Mg Aung (Test)")).toBe(true);
    expect(countSpy).toHaveBeenCalledWith(filter);

    expect(res.payload.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
    });
    expect(res.payload.filters).toEqual({
      years: ["V(SEM-I)"],
      hasUnknownYear: false,
      majors: ["CEIT"],
    });
    const serialized = JSON.stringify(res.payload);
    expect(serialized).toContain("Mg Aung");
    expect(serialized).toContain("Mg July Maung");
    expect(serialized).not.toContain("passwordHash");
    expect(serialized).not.toContain("codeHash");

    // Empty search returns unfiltered query
    findSpy.mockClear();
    await listVotingHistory({ query: {} } as unknown as Request, mockRes(), noopNext);
    expect(findSpy.mock.calls[0]?.[0]).toEqual({});

    // Combined voterRole, year, major, and event type filters
    findSpy.mockClear();
    await listVotingHistory(
      { query: { voterRole: "STUDENT", year: "II", major: "CEIT", electionMode: "BY_MAJOR" } } as unknown as Request,
      mockRes(),
      noopNext,
    );
    const combinedFilter = findSpy.mock.calls[0]?.[0] as { $and: Array<Record<string, unknown>> };
    expect(combinedFilter.$and).toHaveLength(4);
    expect(combinedFilter.$and[0]).toEqual({ voterRole: "STUDENT" });
    expect(combinedFilter.$and[1]).toEqual({ electionMode: "BY_MAJOR" });
  });
});
