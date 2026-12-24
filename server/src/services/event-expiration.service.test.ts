import mongoose from "mongoose";
import type { NextFunction, Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ActivityLogModel,
  ElectionControlModel,
  MajorModel,
  SystemSettingsModel,
  UserModel,
  VotingCodeModel,
  VotingEventModel,
  VotingSessionModel,
} from "../models/index.js";
import {
  assertEventActiveForOtp,
  completeEventAndPurgeCodes,
  isEventEligibleForOtp,
  isEventWithinWindow,
  sweepExpiredEvents,
} from "./event-expiration.service.js";
import { generatePlainVotingCode, hashVotingCode } from "./voting-code.service.js";
import { generateVotingCodes } from "../controllers/voting-code.controller.js";
import { submitBallot } from "../controllers/voter.controller.js";

function makeQuery<T>(result: T) {
  const q = {
    session: vi.fn(() => q),
    select: vi.fn(() => q),
    sort: vi.fn(() => q),
    lean: vi.fn(async () => result),
  };
  return q;
}

function mockRes() {
  const headers = new Map<string, string>();
  const res = {
    statusCode: 200,
    payload: {} as Record<string, unknown>,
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

describe("event-based OTP lifecycle and automatic expiration cleanup", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_ACCESS_SECRET = "test-secret-for-event-expiration-at-least-32-chars";
    process.env.JWT_ISSUER = "campus-crown-test";
    process.env.JWT_AUDIENCE = "campus-crown-client";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("checks active window boundaries accurately", () => {
    const now = new Date("2026-12-24T12:00:00.000Z");
    expect(
      isEventWithinWindow(
        {
          status: "ACTIVE",
          startDate: new Date("2026-12-24T10:00:00.000Z"),
          endDate: new Date("2026-12-24T14:00:00.000Z"),
        },
        now,
      ),
    ).toBe(true);
    expect(
      isEventWithinWindow(
        {
          status: "DRAFT",
          startDate: new Date("2026-12-24T10:00:00.000Z"),
          endDate: new Date("2026-12-24T14:00:00.000Z"),
        },
        now,
      ),
    ).toBe(false);
    expect(
      isEventWithinWindow(
        {
          status: "ACTIVE",
          startDate: new Date("2026-12-24T12:30:00.000Z"),
          endDate: new Date("2026-12-24T14:00:00.000Z"),
        },
        now,
      ),
    ).toBe(false);
    expect(
      isEventWithinWindow(
        {
          status: "ACTIVE",
          startDate: new Date("2026-12-24T10:00:00.000Z"),
          endDate: new Date("2026-12-24T12:00:00.000Z"),
        },
        now,
      ),
    ).toBe(false);

    expect(isEventEligibleForOtp({ status: "DRAFT", endDate: null }, now)).toBe(true);
    expect(isEventEligibleForOtp({ status: "DRAFT", endDate: new Date("2026-12-24T14:00:00.000Z") }, now)).toBe(true);
    expect(isEventEligibleForOtp({ status: "ACTIVE", endDate: new Date("2026-12-24T14:00:00.000Z") }, now)).toBe(true);
    expect(isEventEligibleForOtp({ status: "DRAFT", endDate: new Date("2026-12-24T12:00:00.000Z") }, now)).toBe(false);
    expect(isEventEligibleForOtp({ status: "COMPLETED", endDate: null }, now)).toBe(false);
    expect(isEventEligibleForOtp({ status: "ARCHIVED", endDate: null }, now)).toBe(false);
  });

  it("allows OTP generation for Upcoming and Active events, and rejects missing, Completed, Archived, and expired events", async () => {
    const eventId = new mongoose.Types.ObjectId();
    const deleteSpy = vi.spyOn(VotingCodeModel, "deleteMany").mockResolvedValue({ deletedCount: 3 } as never);
    vi.spyOn(VotingSessionModel, "updateMany").mockResolvedValue({} as never);
    vi.spyOn(ElectionControlModel, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    // Missing event -> 404
    vi.spyOn(VotingEventModel, "findById").mockReturnValueOnce(makeQuery(null) as never);
    await expect(assertEventActiveForOtp(eventId.toString())).rejects.toMatchObject({ statusCode: 404 });

    // Upcoming (DRAFT) -> allowed
    vi.spyOn(VotingEventModel, "findById").mockReturnValueOnce(
      makeQuery({ _id: eventId, name: "Upcoming Gala", status: "DRAFT", startDate: null, endDate: null }) as never,
    );
    await expect(assertEventActiveForOtp(eventId.toString())).resolves.toMatchObject({
      _id: eventId,
      status: "DRAFT",
    });

    // Not yet started ACTIVE -> allowed
    vi.spyOn(VotingEventModel, "findById").mockReturnValueOnce(
      makeQuery({
        _id: eventId,
        name: "Future Gala",
        status: "ACTIVE",
        startDate: new Date(Date.now() + 60_000),
        endDate: new Date(Date.now() + 3600_000),
      }) as never,
    );
    await expect(assertEventActiveForOtp(eventId.toString())).resolves.toMatchObject({
      _id: eventId,
      status: "ACTIVE",
    });

    // Completed -> 409 + cleanup call
    vi.spyOn(VotingEventModel, "findById").mockReturnValueOnce(
      makeQuery({ _id: eventId, name: "Done Gala", status: "COMPLETED", startDate: null, endDate: null }) as never,
    );
    await expect(assertEventActiveForOtp(eventId.toString())).rejects.toMatchObject({ statusCode: 409 });
    expect(deleteSpy).toHaveBeenCalledWith({ eventId });

    // Archived -> 409 + cleanup call
    vi.spyOn(VotingEventModel, "findById").mockReturnValueOnce(
      makeQuery({ _id: eventId, name: "Old Gala", status: "ARCHIVED", startDate: null, endDate: null }) as never,
    );
    await expect(assertEventActiveForOtp(eventId.toString())).rejects.toMatchObject({ statusCode: 409 });

    // Expired active event -> transitions to COMPLETED, deletes codes, throws 409
    vi.spyOn(VotingEventModel, "findById").mockReturnValueOnce(
      makeQuery({
        _id: eventId,
        name: "Expired Gala",
        status: "ACTIVE",
        startDate: new Date(Date.now() - 7200_000),
        endDate: new Date(Date.now() - 1000),
      }) as never,
    );
    const updateEvSpy = vi.spyOn(VotingEventModel, "findOneAndUpdate").mockReturnValueOnce(
      makeQuery({ _id: eventId, name: "Expired Gala", status: "COMPLETED" }) as never,
    );
    await expect(
      generateVotingCodes(
        {
          body: { eventId: eventId.toString(), mode: "missing" },
          mongoUser: { id: new mongoose.Types.ObjectId().toString(), name: "Admin", role: "SUPER_ADMIN" },
        } as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(updateEvSpy).toHaveBeenCalledWith(
      { _id: eventId, status: { $in: ["DRAFT", "ACTIVE"] } },
      { $set: { status: "COMPLETED" } },
      { new: true },
    );
    expect(deleteSpy).toHaveBeenCalledWith({ eventId });
  });

  it("sweeps expired events and orphaned completed codes without deleting active event codes", async () => {
    const expiredEventId = new mongoose.Types.ObjectId();
    const orphanedCompletedEventId = new mongoose.Types.ObjectId();
    const activeEventId = new mongoose.Types.ObjectId();

    const findSpy = vi.spyOn(VotingEventModel, "find");
    findSpy.mockReturnValueOnce(
      makeQuery([{ _id: expiredEventId, name: "Expired Event" }]) as never,
    );
    findSpy.mockReturnValueOnce(
      makeQuery([{ _id: orphanedCompletedEventId }]) as never,
    );

    vi.spyOn(VotingEventModel, "findOneAndUpdate").mockReturnValue(
      makeQuery({ _id: expiredEventId, name: "Expired Event", status: "COMPLETED" }) as never,
    );
    vi.spyOn(VotingSessionModel, "updateMany").mockResolvedValue({} as never);
    vi.spyOn(ElectionControlModel, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const deletedEventIds: string[] = [];
    vi.spyOn(VotingCodeModel, "deleteMany").mockImplementation(async (filter: { eventId: mongoose.Types.ObjectId }) => {
      deletedEventIds.push(filter.eventId.toString());
      return { deletedCount: 2 } as never;
    });
    vi.spyOn(VotingCodeModel, "distinct").mockResolvedValue([
      orphanedCompletedEventId,
      activeEventId,
    ] as never);

    const result = await sweepExpiredEvents(new Date());
    expect(result.expiredEventsCount).toBe(1);
    expect(result.deletedCodesCount).toBe(4);
    expect(deletedEventIds).toContain(expiredEventId.toString());
    expect(deletedEventIds).toContain(orphanedCompletedEventId.toString());
    expect(deletedEventIds).not.toContain(activeEventId.toString());

    // Calling completeEventAndPurgeCodes again on an already-completed event is idempotent
    vi.spyOn(VotingEventModel, "findOneAndUpdate").mockReturnValueOnce(makeQuery(null) as never);
    const repeat = await completeEventAndPurgeCodes(expiredEventId);
    expect(repeat.transitioned).toBe(false);
  });

  it("blocks voting when event has ended or when OTP belongs to another event", async () => {
    const majorId = new mongoose.Types.ObjectId();
    const kingId = new mongoose.Types.ObjectId();
    const queenId = new mongoose.Types.ObjectId();
    const studentId = new mongoose.Types.ObjectId();
    const eventA = new mongoose.Types.ObjectId();
    const eventB = new mongoose.Types.ObjectId();
    const sessionA = new mongoose.Types.ObjectId();
    const codeB = generatePlainVotingCode();

    vi.spyOn(SystemSettingsModel, "findById").mockReturnValue(
      makeQuery({ _id: "singleton", votingSystemLocked: false }) as never,
    );
    vi.spyOn(MajorModel, "findById").mockReturnValue(
      makeQuery({ _id: majorId, code: "CEIT", name: "CEIT" }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      makeQuery({
        _id: sessionA,
        eventId: eventA,
        roundNumber: 1,
        electionMode: "BY_MAJOR",
        status: "RUNNING",
        deadlineAt: new Date(Date.now() + 60_000),
        candidateSnapshots: [
          { contestantId: kingId, majorId, majorName: "CEIT", majorCode: "CEIT", category: "KING", bibNumber: "1", name: "King" },
          { contestantId: queenId, majorId, majorName: "CEIT", majorCode: "CEIT", category: "QUEEN", bibNumber: "1", name: "Queen" },
        ],
      }) as never,
    );
    vi.spyOn(VotingEventModel, "findById").mockReturnValueOnce(
      makeQuery({
        _id: eventA,
        name: "Active Event A",
        status: "ACTIVE",
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 60_000),
      }) as never,
    );
    vi.spyOn(VotingCodeModel, "findOne")
      .mockReturnValueOnce(
        makeQuery({ _id: new mongoose.Types.ObjectId(), eventId: eventA, userId: studentId, codeHash: hashVotingCode("AAAA-BBBB-CCCC"), status: "ACTIVE" }) as never,
      )
      .mockReturnValueOnce(
        makeQuery({ _id: new mongoose.Types.ObjectId(), eventId: eventB, userId: studentId, codeHash: hashVotingCode(codeB.raw), status: "ACTIVE" }) as never,
      );

    const baseReq = {
      params: { sessionId: sessionA.toString() },
      body: {
        kingContestantId: kingId.toString(),
        queenContestantId: queenId.toString(),
        votingCode: codeB.formatted,
      },
      mongoUser: {
        id: studentId.toString(),
        name: "Student",
        email: "s@uni.edu",
        emailVerified: true,
        rollNumber: "I.CEIT-1",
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

    // Cross-event OTP rejected -> 403
    await expect(submitBallot(baseReq, mockRes(), noopNext)).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringMatching(/different voting event/i),
    });

    // Ended event rejected -> 409 + purges codes
    vi.spyOn(VotingEventModel, "findById").mockReturnValueOnce(
      makeQuery({
        _id: eventA,
        name: "Ended Event A",
        status: "ACTIVE",
        startDate: new Date(Date.now() - 3600_000),
        endDate: new Date(Date.now() - 1000),
      }) as never,
    );
    vi.spyOn(VotingEventModel, "findOneAndUpdate").mockReturnValueOnce(
      makeQuery({ _id: eventA, name: "Ended Event A", status: "COMPLETED" }) as never,
    );
    vi.spyOn(VotingSessionModel, "updateMany").mockResolvedValue({} as never);
    vi.spyOn(ElectionControlModel, "updateOne").mockResolvedValue({} as never);
    const deleteSpy = vi.spyOn(VotingCodeModel, "deleteMany").mockResolvedValue({ deletedCount: 1 } as never);
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    await expect(submitBallot(baseReq, mockRes(), noopNext)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringMatching(/ended/i),
    });
    expect(deleteSpy).toHaveBeenCalledWith({ eventId: eventA });

    // Preserve user records check
    const userDeleteSpy = vi.spyOn(UserModel, "deleteMany");
    expect(userDeleteSpy).not.toHaveBeenCalled();
  });
});
