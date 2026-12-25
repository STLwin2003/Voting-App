import mongoose from "mongoose";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ActivityLogModel,
  BallotModel,
  ContestantModel,
  ElectionControlModel,
  MajorModel,
  ParticipationModel,
  ResultScopeModel,
  SystemSettingsModel,
  TieOverrideAuditModel,
  UserModel,
  VotingCodeModel,
  VotingCodeUsageModel,
  VotingEventModel,
  VotingSessionModel,
} from "../models/index.js";
import {
  assignEventCandidates,
  archiveResetSession,
  confirmMajorEventImport,
  confirmWinner,
  createEvent,
  createSession,
  createSessionTransitionHandler,
  deleteEvent,
  deleteSession,
  getSessionResults,
  overrideTieWinner,
  updateEvent,
} from "./election.controller.js";
import {
  createMajor,
  deleteMajor,
  updateMajor,
  updateMajorStatus,
} from "./major.controller.js";
import { updateUser } from "./user.controller.js";
import {
  deleteMajorImportBatch,
  getMajorImportBatchById,
  storeMajorImportBatch,
} from "../services/election.service.js";
import { HttpError } from "../utils/http-error.js";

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

function mockReq(overrides: Partial<Request> = {}): Request {
  return {
    params: {},
    query: {},
    body: {},
    mongoUser: {
      id: new mongoose.Types.ObjectId().toString(),
      name: "Super Admin",
      email: "super@university.edu",
      emailVerified: true,
      rollNumber: null,
      majorId: null,
      departmentName: null,
      position: null,
      role: "SUPER_ADMIN",
      adminPermission: null,
      displayRole: "SUPER_ADMIN",
      status: "ACTIVE",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    ...overrides,
  } as Request;
}

function leanResult<T>(value: T) {
  return { lean: vi.fn().mockResolvedValue(value) };
}

function selectLeanResult<T>(value: T) {
  return { select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(value) }) };
}

function duplicateError() {
  return Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
}

describe("major, election, and user controller audit fixes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates boolean is_active and guards deactivation in updateMajorStatus", async () => {
    const majorId = new mongoose.Types.ObjectId().toString();
    const res = mockRes();

    await expect(
      updateMajorStatus(mockReq({ params: { id: majorId }, body: { is_active: "false" } }), res, noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      updateMajorStatus(mockReq({ params: { id: majorId }, body: {} }), res, noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });

    vi.spyOn(VotingSessionModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never);
    vi.spyOn(VotingEventModel, "find").mockReturnValue(leanResult([]) as never);
    await expect(
      updateMajorStatus(mockReq({ params: { id: majorId }, body: { is_active: false } }), res, noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    vi.spyOn(VotingSessionModel, "exists").mockResolvedValue(null);
    vi.spyOn(VotingEventModel, "find").mockReturnValue(
      leanResult([{ _id: new mongoose.Types.ObjectId(), status: "DRAFT" }]) as never,
    );
    await expect(
      updateMajorStatus(mockReq({ params: { id: majorId }, body: { is_active: false } }), res, noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("rolls back major and maps duplicate bibNumber E11000 to 409 in createMajor", async () => {
    const majorOid = new mongoose.Types.ObjectId();
    const kingOid = new mongoose.Types.ObjectId();
    const now = new Date();

    vi.spyOn(MajorModel, "exists").mockResolvedValue(null);
    vi.spyOn(ContestantModel, "findOne").mockReturnValue(selectLeanResult(null) as never);
    vi.spyOn(MajorModel, "create").mockResolvedValue({
      toObject: () => ({
        _id: majorOid,
        name: "Information Technology",
        code: "IT",
        badgeStyle: "gold",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
    } as never);
    const contestantCreate = vi
      .spyOn(ContestantModel, "create")
      .mockResolvedValueOnce({
        toObject: () => ({
          _id: kingOid,
          majorId: majorOid,
          category: "KING",
          name: "King One",
          bibNumber: "1",
        }),
        _id: kingOid,
      } as never)
      .mockRejectedValueOnce(duplicateError());
    const deleteManySpy = vi.spyOn(ContestantModel, "deleteMany").mockResolvedValue({} as never);
    const deleteMajorSpy = vi.spyOn(MajorModel, "findByIdAndDelete").mockResolvedValue({} as never);

    await expect(
      createMajor(
        mockReq({
          body: {
            name: "Information Technology",
            code: "IT",
            kingCandidate: { name: "King One", bibNumber: "#1" },
            queenCandidate: { name: "Queen One", bibNumber: "#2" },
          },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(contestantCreate).toHaveBeenCalledTimes(2);
    expect(deleteManySpy).toHaveBeenCalledWith({ _id: { $in: [kingOid] } });
    expect(deleteMajorSpy).toHaveBeenCalledWith(majorOid);
  });

  it("blocks clearing referenced King candidate and guards/syncs rename in updateMajor", async () => {
    const majorOid = new mongoose.Types.ObjectId();
    const kingOid = new mongoose.Types.ObjectId();
    const now = new Date();
    const majorDoc = {
      _id: majorOid,
      name: "IT",
      code: "IT",
      badgeStyle: "gold",
      isActive: true,
      createdAt: now,
      updatedAt: now,
      save: vi.fn().mockResolvedValue(undefined),
      toObject() {
        return { ...this };
      },
    };
    const kingDoc = {
      _id: kingOid,
      majorId: majorOid,
      category: "KING",
      name: "King IT",
      bibNumber: "1",
      save: vi.fn().mockResolvedValue(undefined),
      toObject() {
        return { ...this };
      },
    };

    vi.spyOn(MajorModel, "findById").mockResolvedValue(majorDoc as never);
    vi.spyOn(MajorModel, "exists").mockResolvedValue(null);
    vi.spyOn(VotingSessionModel, "exists").mockResolvedValue(null);
    vi.spyOn(ContestantModel, "findOne")
      .mockResolvedValueOnce(kingDoc as never)
      .mockResolvedValueOnce(null);
    vi.spyOn(VotingEventModel, "exists").mockResolvedValue(null);
    vi.spyOn(BallotModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never);
    vi.spyOn(ResultScopeModel, "exists").mockResolvedValue(null);
    vi.spyOn(TieOverrideAuditModel, "exists").mockResolvedValue(null);

    await expect(
      updateMajor(mockReq({ params: { id: majorOid.toString() }, body: { kingCandidate: null } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Guard rename when active session references major
    vi.spyOn(VotingSessionModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never);
    await expect(
      updateMajor(mockReq({ params: { id: majorOid.toString() }, body: { name: "New IT" } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Sync DRAFT events when no active session references major
    vi.spyOn(VotingSessionModel, "exists").mockResolvedValue(null);
    vi.spyOn(ContestantModel, "findOne")
      .mockResolvedValueOnce(kingDoc as never)
      .mockResolvedValueOnce(null);
    vi.spyOn(UserModel, "countDocuments").mockResolvedValue(5 as never);
    const updateManySpy = vi.spyOn(VotingEventModel, "updateMany").mockResolvedValue({} as never);
    const res = mockRes();
    await updateMajor(
      mockReq({ params: { id: majorOid.toString() }, body: { name: "Computing", code: "CSE" } }),
      res,
      noopNext,
    );
    expect(updateManySpy).toHaveBeenCalledWith(
      { status: "DRAFT", "importedCandidates.majorId": majorOid },
      { $set: { "importedCandidates.$[elem].majorCode": "CSE", "importedCandidates.$[elem].majorName": "Computing" } },
      { arrayFilters: [{ "elem.majorId": majorOid }] },
    );
    expect(res.statusCode).toBe(200);
  });

  it("checks all 7 reference collections in deleteMajor", async () => {
    const majorId = new mongoose.Types.ObjectId().toString();
    const cases: Array<() => void> = [
      () => vi.spyOn(VotingEventModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never),
      () => vi.spyOn(VotingSessionModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never),
      () => vi.spyOn(BallotModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never),
      () => vi.spyOn(ParticipationModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never),
      () => vi.spyOn(ResultScopeModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never),
    ];

    for (const setupRef of cases) {
      vi.restoreAllMocks();
      vi.spyOn(UserModel, "exists").mockResolvedValue(null);
      vi.spyOn(ContestantModel, "exists").mockResolvedValue(null);
      vi.spyOn(VotingEventModel, "exists").mockResolvedValue(null);
      vi.spyOn(VotingSessionModel, "exists").mockResolvedValue(null);
      vi.spyOn(BallotModel, "exists").mockResolvedValue(null);
      vi.spyOn(ParticipationModel, "exists").mockResolvedValue(null);
      vi.spyOn(ResultScopeModel, "exists").mockResolvedValue(null);
      setupRef();
      await expect(
        deleteMajor(mockReq({ params: { id: majorId } }), mockRes(), noopNext),
      ).rejects.toMatchObject({ statusCode: 409 });
    }
  });

  it("validates bib ranges, mode-mismatched fields, batch preservation, and WHOLE log wording in createEvent", async () => {
    const actorId = new mongoose.Types.ObjectId().toString();
    const majorOid = new mongoose.Types.ObjectId();

    // min > max rejected
    await expect(
      createEvent(
        mockReq({
          body: {
            name: "Bad Range",
            electionMode: "BY_MAJOR",
            kingMinBib: 10,
            kingMaxBib: 5,
            defaultDurationSeconds: 3600,
          },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Mode mismatch rejected
    await expect(
      createEvent(
        mockReq({
          body: {
            name: "Mismatch",
            electionMode: "BY_MAJOR",
            defaultDurationSeconds: 3600,
            wholeMajorEntries: [
              {
                majorId: majorOid.toString(),
                king: { name: "K", bibNumber: "1" },
                queen: { name: "Q", bibNumber: "1" },
              },
            ],
          },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Removed MANUAL_NUMBER input type rejected
    await expect(
      createEvent(
        mockReq({
          body: {
            name: "Manual Removed",
            electionMode: "BY_MAJOR",
            sessionInputType: "MANUAL_NUMBER",
            defaultDurationSeconds: 3600,
          },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // CSV batch preserved when DB create fails
    const kingBatch = storeMajorImportBatch({
      actorId,
      category: "KING",
      rows: Array.from({ length: 15 }, (_, idx) => ({
        bibNumber: String(idx + 1),
        rollNumber: `V.IT-${idx + 1}`,
        name: `K${idx + 1}`,
        majorId: majorOid.toString(),
        majorCode: "IT",
        majorName: "IT",
        category: "KING" as const,
      })),
    });
    const queenBatch = storeMajorImportBatch({
      actorId,
      category: "QUEEN",
      rows: Array.from({ length: 15 }, (_, idx) => ({
        bibNumber: String(idx + 1),
        rollNumber: `V.IT-${101 + idx}`,
        name: `Q${idx + 1}`,
        majorId: majorOid.toString(),
        majorCode: "IT",
        majorName: "IT",
        category: "QUEEN" as const,
      })),
    });
    vi.spyOn(VotingEventModel, "create").mockRejectedValueOnce(new Error("DB write failed"));
    const reqBase = mockReq();
    try {
      await expect(
        createEvent(
          {
            ...reqBase,
            mongoUser: { ...reqBase.mongoUser!, id: actorId },
            body: {
              name: "Major Event",
              electionMode: "BY_MAJOR",
              defaultDurationSeconds: 3600,
              kingImportBatchId: kingBatch,
              queenImportBatchId: queenBatch,
            },
          } as Request,
          mockRes(),
          noopNext,
        ),
      ).rejects.toThrow("DB write failed");
      // Still intact for retry!
      expect(getMajorImportBatchById(kingBatch, actorId).rows).toHaveLength(15);
      expect(getMajorImportBatchById(queenBatch, actorId).rows).toHaveLength(15);
    } finally {
      deleteMajorImportBatch(kingBatch);
      deleteMajorImportBatch(queenBatch);
    }

    // WHOLE omits bib ranges and logs major count wording (not CSV candidates)
    vi.spyOn(MajorModel, "find").mockReturnValue(
      leanResult([{ _id: majorOid, code: "IT", name: "Information Technology", isActive: true }]) as never,
    );
    const createdId = new mongoose.Types.ObjectId();
    const createdSessionId = new mongoose.Types.ObjectId();
    const createSpy = vi.spyOn(VotingEventModel, "create").mockResolvedValue({
      _id: createdId,
      name: "Whole Gala",
      electionMode: "WHOLE",
      defaultDurationSeconds: 3600,
      status: "DRAFT",
    } as never);
    vi.spyOn(VotingSessionModel, "create").mockResolvedValue({
      _id: createdSessionId,
    } as never);
    const logSpy = vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    await createEvent(
      mockReq({
        body: {
          name: "Whole Gala",
          electionMode: "WHOLE",
          defaultDurationSeconds: 3600,
          wholeMajorEntries: [
            {
              majorId: majorOid.toString(),
              king: { name: "K", bibNumber: "1" },
              queen: { name: "Q", bibNumber: "1" },
            },
          ],
        },
      }),
      mockRes(),
      noopNext,
    );
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ kingMinBib: null, kingMaxBib: null, queenMinBib: null, queenMaxBib: null }),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({ subtitle: "Whole mode · 1 major · 2 candidates" }),
    );
  });

  it("blocks confirmMajorEventImport for empty batchId, 0-row batch, and non-DRAFT events", async () => {
    const eventId = new mongoose.Types.ObjectId().toString();
    const actorId = new mongoose.Types.ObjectId().toString();

    await expect(
      confirmMajorEventImport(mockReq({ params: { eventId }, body: { batchId: "   " } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });

    vi.spyOn(VotingEventModel, "findById").mockResolvedValue({
      _id: new mongoose.Types.ObjectId(eventId),
      status: "ACTIVE",
      electionMode: "BY_MAJOR",
    } as never);
    await expect(
      confirmMajorEventImport(mockReq({ params: { eventId }, body: { batchId: "abc" } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    const emptyBatch = storeMajorImportBatch({ actorId, category: "KING", rows: [] });
    vi.spyOn(VotingEventModel, "findById").mockResolvedValue({
      _id: new mongoose.Types.ObjectId(eventId),
      status: "DRAFT",
      electionMode: "BY_MAJOR",
      importedCandidates: [],
    } as never);
    try {
      const reqBase = mockReq();
      await expect(
        confirmMajorEventImport(
          {
            ...reqBase,
            params: { eventId },
            mongoUser: { ...reqBase.mongoUser!, id: actorId },
            body: { batchId: emptyBatch },
          } as Request,
          mockRes(),
          noopNext,
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    } finally {
      deleteMajorImportBatch(emptyBatch);
    }
  });

  it("guards updateEvent mode/roster changes and rejects WHOLE in assignEventCandidates", async () => {
    const eventOid = new mongoose.Types.ObjectId();
    vi.spyOn(VotingEventModel, "findById").mockResolvedValue({
      _id: eventOid,
      status: "DRAFT",
      electionMode: "BY_MAJOR",
      importedCandidates: [],
    } as never);
    vi.spyOn(VotingSessionModel, "find").mockReturnValue(
      leanResult([{ _id: new mongoose.Types.ObjectId(), status: "DRAFT" }]) as never,
    );
    await expect(
      updateEvent(mockReq({ params: { eventId: eventOid.toString() }, body: { electionMode: "WHOLE" } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      leanResult({ _id: eventOid, electionMode: "WHOLE" }) as never,
    );
    await expect(
      assignEventCandidates(
        mockReq({ params: { eventId: eventOid.toString() }, body: { contestantIds: [] } }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("guards deleteEvent against active sessions and ElectionControl locks and cleans child records", async () => {
    const eventOid = new mongoose.Types.ObjectId();
    const sessOid = new mongoose.Types.ObjectId();
    vi.spyOn(VotingEventModel, "exists").mockResolvedValue({ _id: eventOid } as never);
    vi.spyOn(VotingSessionModel, "find").mockReturnValue(
      leanResult([{ _id: sessOid, status: "RUNNING" }]) as never,
    );
    await expect(
      deleteEvent(mockReq({ params: { eventId: eventOid.toString() } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    vi.spyOn(VotingSessionModel, "find").mockReturnValue(
      leanResult([{ _id: sessOid, status: "DRAFT" }]) as never,
    );
    vi.spyOn(ElectionControlModel, "exists").mockResolvedValue({ _id: "singleton" } as never);
    await expect(
      deleteEvent(mockReq({ params: { eventId: eventOid.toString() } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    vi.spyOn(ElectionControlModel, "exists").mockResolvedValue(null);
    vi.spyOn(BallotModel, "exists").mockResolvedValue(null);
    vi.spyOn(ParticipationModel, "exists").mockResolvedValue(null);
    vi.spyOn(VotingCodeUsageModel, "exists").mockResolvedValue(null);
    const scopeDel = vi.spyOn(ResultScopeModel, "deleteMany").mockResolvedValue({} as never);
    const auditDel = vi.spyOn(TieOverrideAuditModel, "deleteMany").mockResolvedValue({} as never);
    const logDel = vi.spyOn(ActivityLogModel, "deleteMany").mockResolvedValue({} as never);
    const codeDel = vi.spyOn(VotingCodeModel, "deleteMany").mockResolvedValue({ deletedCount: 2 } as never);
    const sessDel = vi.spyOn(VotingSessionModel, "deleteMany").mockResolvedValue({} as never);
    const evDel = vi.spyOn(VotingEventModel, "findByIdAndDelete").mockResolvedValue({ _id: eventOid } as never);

    const res = mockRes();
    await deleteEvent(mockReq({ params: { eventId: eventOid.toString() } }), res, noopNext);
    expect(res.statusCode).toBe(200);
    expect(scopeDel).toHaveBeenCalledWith({ sessionId: { $in: [sessOid] } });
    expect(auditDel).toHaveBeenCalledWith({ sessionId: { $in: [sessOid] } });
    expect(logDel).toHaveBeenCalledWith({ sessionId: { $in: [sessOid] } });
    expect(codeDel).toHaveBeenCalledWith({ eventId: eventOid });
    expect(sessDel).toHaveBeenCalledWith({ eventId: eventOid });
    expect(evDel).toHaveBeenCalledWith(eventOid);
  });

  it("blocks createSession for COMPLETED/ARCHIVED events and rolls back lock on start failure", async () => {
    const eventOid = new mongoose.Types.ObjectId();
    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      leanResult({ _id: eventOid, status: "COMPLETED" }) as never,
    );
    await expect(
      createSession(mockReq({ body: { eventId: eventOid.toString(), name: "Late" } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    const sessOid = new mongoose.Types.ObjectId();
    vi.spyOn(SystemSettingsModel, "findById").mockReturnValue(
      leanResult({ _id: "singleton", votingSystemLocked: false, hideLiveVoteCounts: false }) as never,
    );
    vi.spyOn(ElectionControlModel, "findById").mockReturnValue(
      leanResult({ _id: "singleton", activeMode: null, activeSessionId: null }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockResolvedValue({
      _id: sessOid,
      eventId: eventOid,
      name: "Whole Session",
      electionMode: "WHOLE",
      status: "READY",
      durationSeconds: 3600,
      candidateSnapshots: [],
      save: vi.fn(),
    } as never);
    vi.spyOn(ElectionControlModel, "findOneAndUpdate").mockResolvedValue({ _id: "singleton" } as never);
    const unlockSpy = vi.spyOn(ElectionControlModel, "updateOne").mockResolvedValue({} as never);
    // WHOLE event with neither importedCandidates nor candidateIds must NOT query ContestantModel.find({})
    const globalFindSpy = vi.spyOn(ContestantModel, "find");
    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      leanResult({ _id: eventOid, status: "DRAFT", importedCandidates: [], candidateIds: [] }) as never,
    );

    const startHandler = createSessionTransitionHandler("start");
    await expect(
      startHandler(mockReq({ params: { sessionId: sessOid.toString() } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(globalFindSpy).not.toHaveBeenCalled();
    expect(unlockSpy).toHaveBeenCalledWith(
      { _id: "singleton", activeSessionId: sessOid },
      { $set: { activeMode: null, activeEventId: null, activeSessionId: null, lockedAt: null } },
    );
  });

  it("validates archiveResetSession length, masks live results, and guards confirmWinner/overrideTieWinner", async () => {
    const sessOid = new mongoose.Types.ObjectId();
    const scopeOid = new mongoose.Types.ObjectId();
    const c1 = new mongoose.Types.ObjectId();
    const c2 = new mongoose.Types.ObjectId();
    const m1 = new mongoose.Types.ObjectId();

    await expect(
      archiveResetSession(
        mockReq({ params: { sessionId: sessOid.toString() }, body: { newSessionName: "x".repeat(256) } }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // hideLiveVoteCounts masks status, voteCount, rank, and sorts by bibNumber for non-SUPER_ADMIN
    vi.spyOn(SystemSettingsModel, "findById").mockReturnValue(
      leanResult({ _id: "singleton", hideLiveVoteCounts: true, votingSystemLocked: false }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      leanResult({
        _id: sessOid,
        eventId: new mongoose.Types.ObjectId(),
        name: "Live",
        electionMode: "WHOLE",
        status: "RUNNING",
        deadlineAt: null,
        remainingMs: null,
      }) as never,
    );
    vi.spyOn(VotingEventModel, "findById").mockReturnValue(leanResult({ name: "Event" }) as never);
    vi.spyOn(BallotModel, "countDocuments").mockResolvedValue(10 as never);
    vi.spyOn(ParticipationModel, "countDocuments").mockResolvedValue(10 as never);
    vi.spyOn(ResultScopeModel, "find").mockReturnValue({
      sort: vi.fn().mockReturnValue(
        leanResult([
          {
            _id: scopeOid,
            sessionId: sessOid,
            majorId: null,
            majorName: null,
            category: "KING",
            status: "READY",
            winner: null,
            candidates: [
              { contestantId: c2, bibNumber: "10", name: "Leader", majorId: m1, majorName: "IT", voteCount: 8, rank: 1, isTopTied: false },
              { contestantId: c1, bibNumber: "2", name: "Second", majorId: m1, majorName: "IT", voteCount: 2, rank: 2, isTopTied: false },
            ],
          },
        ]),
      ),
    } as never);

    const adminReq = mockReq();
    const res = mockRes();
    await getSessionResults(
      { ...adminReq, params: { sessionId: sessOid.toString() }, mongoUser: { ...adminReq.mongoUser!, role: "ADMIN", adminPermission: "READ" } } as Request,
      res,
      noopNext,
    );
    const scopes = res.payload.scopes as Array<{
      status: string;
      candidates: Array<{ bibNumber: string; voteCount: number | null; rank: number | null }>;
    }>;
    expect(res.payload.votesHidden).toBe(true);
    expect(scopes[0]?.status).toBe("PENDING");
    expect(scopes[0]?.candidates.map((c) => c.bibNumber)).toEqual(["2", "10"]);
    expect(scopes[0]?.candidates.every((c) => c.voteCount === null && c.rank === null)).toBe(true);

    // confirmWinner / overrideTieWinner require COMPLETED session
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      leanResult({ _id: sessOid, status: "RUNNING" }) as never,
    );
    await expect(
      confirmWinner(
        mockReq({ params: { sessionId: sessOid.toString(), scopeId: scopeOid.toString() }, body: { contestantId: c1.toString() } }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      overrideTieWinner(
        mockReq({
          params: { sessionId: sessOid.toString(), scopeId: scopeOid.toString() },
          body: { contestantId: c1.toString(), reason: "Approved committee decision" },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("rolls back overrideTieWinner scope confirmation when audit write fails", async () => {
    const sessOid = new mongoose.Types.ObjectId();
    const scopeOid = new mongoose.Types.ObjectId();
    const c1 = new mongoose.Types.ObjectId();
    const c2 = new mongoose.Types.ObjectId();
    const m1 = new mongoose.Types.ObjectId();

    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      leanResult({ _id: sessOid, status: "COMPLETED" }) as never,
    );
    vi.spyOn(ResultScopeModel, "findOne").mockReturnValue(
      leanResult({
        _id: scopeOid,
        sessionId: sessOid,
        status: "TIED",
        winner: null,
        candidates: [
          { contestantId: c1, bibNumber: "1", name: "A", majorId: m1, majorName: "IT", voteCount: 5, rank: 1, isTopTied: true },
          { contestantId: c2, bibNumber: "2", name: "B", majorId: m1, majorName: "IT", voteCount: 5, rank: 1, isTopTied: true },
        ],
      }) as never,
    );
    vi.spyOn(ResultScopeModel, "findOneAndUpdate").mockResolvedValue({ _id: scopeOid } as never);
    vi.spyOn(TieOverrideAuditModel, "create").mockRejectedValue(new Error("Audit write failed"));
    const rollbackSpy = vi.spyOn(ResultScopeModel, "updateOne").mockResolvedValue({} as never);

    await expect(
      overrideTieWinner(
        mockReq({
          params: { sessionId: sessOid.toString(), scopeId: scopeOid.toString() },
          body: { contestantId: c1.toString(), reason: "Committee tie-break decision #7" },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toThrow("Audit write failed");
    expect(rollbackSpy).toHaveBeenCalledTimes(1);
  });

  it("does not silently escalate adminPermission to READ_WRITE in updateUser", async () => {
    const targetOid = new mongoose.Types.ObjectId();
    const userDoc = {
      _id: targetOid,
      name: "Staff Member",
      email: "staff@university.edu",
      role: "STAFF",
      adminPermission: null,
      departmentName: "IT",
      position: "Lecturer",
      rollNumber: null,
      majorId: null,
      status: "ACTIVE",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      save: vi.fn().mockResolvedValue(undefined),
      toObject() {
        return { ...this };
      },
    };
    vi.spyOn(UserModel, "findById").mockResolvedValue(userDoc as never);
    vi.spyOn(UserModel, "exists").mockResolvedValue(null);
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    await expect(
      updateUser(
        mockReq({ params: { id: targetOid.toString() }, body: { role: "ADMIN" } }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toBeInstanceOf(HttpError);

    userDoc.role = "ADMIN";
    userDoc.adminPermission = null;
    await updateUser(
      mockReq({ params: { id: targetOid.toString() }, body: { name: "Renamed Admin" } }),
      mockRes(),
      noopNext,
    );
    expect(userDoc.adminPermission).toBe("READ");
  });

  it("supports clean next-round naming in archiveResetSession and deletes unused sessions", async () => {
    const eventOid = new mongoose.Types.ObjectId();
    const oldSessOid = new mongoose.Types.ObjectId();
    const newSessOid = new mongoose.Types.ObjectId();

    vi.spyOn(VotingSessionModel, "findById").mockResolvedValue({
      _id: oldSessOid,
      eventId: eventOid,
      name: "test Session (Reset) (Reset)",
      electionMode: "WHOLE",
      durationSeconds: 3600,
      status: "COMPLETED",
      save: vi.fn(),
    } as never);
    vi.spyOn(VotingSessionModel, "countDocuments").mockResolvedValue(2 as never);
    const sessCreateSpy = vi.spyOn(VotingSessionModel, "create").mockResolvedValue({
      _id: newSessOid,
    } as never);
    vi.spyOn(VotingEventModel, "findByIdAndUpdate").mockReturnValue(
      leanResult({ _id: eventOid, currentRound: 2, defaultDurationSeconds: 600 }) as never,
    );
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const resetRes = mockRes();
    await archiveResetSession(
      mockReq({ params: { sessionId: oldSessOid.toString() }, body: {} }),
      resetRes,
      noopNext,
    );
    expect(resetRes.statusCode).toBe(201);
    expect(resetRes.payload.newSessionName).toBe("test Session (Round 3)");
    expect(sessCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "test Session (Round 3)",
        durationSeconds: 600,
        status: "READY",
      }),
    );

    // deleteSession refuses sessions with recorded ballots
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      leanResult({ _id: oldSessOid, eventId: eventOid, status: "COMPLETED" }) as never,
    );
    vi.spyOn(ElectionControlModel, "exists").mockResolvedValue(null);
    vi.spyOn(BallotModel, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() } as never);
    vi.spyOn(ParticipationModel, "exists").mockResolvedValue(null);
    vi.spyOn(VotingCodeUsageModel, "exists").mockResolvedValue(null);
    await expect(
      deleteSession(mockReq({ params: { sessionId: oldSessOid.toString() } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 409 });

    // deleteSession deletes unused draft/cancelled sessions cleanly
    vi.spyOn(BallotModel, "exists").mockResolvedValue(null);
    vi.spyOn(ResultScopeModel, "deleteMany").mockResolvedValue({} as never);
    vi.spyOn(TieOverrideAuditModel, "deleteMany").mockResolvedValue({} as never);
    vi.spyOn(ActivityLogModel, "deleteMany").mockResolvedValue({} as never);
    const delSpy = vi.spyOn(VotingSessionModel, "findByIdAndDelete").mockResolvedValue({ _id: oldSessOid } as never);
    const delRes = mockRes();
    await deleteSession(mockReq({ params: { sessionId: oldSessOid.toString() } }), delRes, noopNext);
    expect(delRes.statusCode).toBe(200);
    expect(delSpy).toHaveBeenCalledWith(oldSessOid);
  });
});
