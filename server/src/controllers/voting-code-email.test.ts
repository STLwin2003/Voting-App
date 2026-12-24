import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ActivityLogModel,
  MajorModel,
  UserModel,
  VotingCodeModel,
  VotingEventModel,
} from "../models/index.js";
import type { OtpMailer } from "../services/mailer.service.js";
import {
  generatePlainVotingCode,
  hashVotingCode,
} from "../services/voting-code.service.js";
import {
  createResendVotingCodesHandler,
  createSendVotingCodeEmailsHandler,
  generateVotingCodes,
  VOTING_CODE_EMAIL_BATCH_SIZE,
} from "./voting-code.controller.js";

const TEST_SECRET = "test-secret-key-for-voting-code-email-tests-123456";

function makeQuery<T>(result: T) {
  return {
    select: () => makeQuery(result),
    sort: () => makeQuery(result),
    lean: async () => result,
  };
}

function mockRes() {
  const headers = new Map<string, string>();
  const res = {
    statusCode: 200,
    payload: {} as Record<string, unknown>,
    headers,
    setHeader(key: string, val: string) {
      headers.set(key.toLowerCase(), val);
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

function mockSuperAdminReq(body: Record<string, unknown>) {
  return {
    body,
    mongoUser: {
      id: new mongoose.Types.ObjectId().toString(),
      name: "Super Admin",
      role: "SUPER_ADMIN",
      status: "ACTIVE",
    },
  } as unknown as Request;
}

function mockActiveEvent(eventId = new mongoose.Types.ObjectId()) {
  const now = Date.now();
  const doc = {
    _id: eventId,
    name: "2026 King & Queen Election",
    status: "ACTIVE",
    startDate: new Date(now - 60_000),
    endDate: new Date(now + 3600_000),
  };
  vi.spyOn(VotingEventModel, "findById").mockReturnValue(makeQuery(doc) as never);
  return doc;
}

describe("voting code batched email delivery", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    process.env.JWT_ISSUER = "campus-crown-test";
    process.env.JWT_AUDIENCE = "campus-crown-client";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects batches larger than 10 users and duplicate user IDs", async () => {
    const ev = mockActiveEvent();
    const sendVotingCode = vi.fn();
    const handler = createSendVotingCodeEmailsHandler({
      mailer: { isConfigured: () => true, sendOtp: vi.fn(), sendVotingCode },
    });

    const tooMany = Array.from({ length: VOTING_CODE_EMAIL_BATCH_SIZE + 1 }, (_, i) => ({
      userId: new mongoose.Types.ObjectId().toString(),
      email: `s${i}@uni.edu`,
      name: `Student ${i}`,
      rollNumber: `IV.CEIT-${i + 1}`,
      majorCode: "CEIT",
      code: "ABCD-EFGH-JKLM",
    }));

    await expect(
      handler(mockSuperAdminReq({ eventId: ev._id.toString(), recipients: tooMany }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });

    const dupId = new mongoose.Types.ObjectId().toString();
    await expect(
      handler(
        mockSuperAdminReq({
          eventId: ev._id.toString(),
          recipients: [
            { userId: dupId, email: "a@uni.edu", name: "A", code: "ABCD-EFGH-JKLM" },
            { userId: dupId, email: "a@uni.edu", name: "A", code: "ABCD-EFGH-JKLM" },
          ],
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(sendVotingCode).not.toHaveBeenCalled();
  });

  it("returns 503 when SMTP is not configured", async () => {
    const ev = mockActiveEvent();
    const handler = createSendVotingCodeEmailsHandler({
      mailer: { isConfigured: () => false, sendOtp: vi.fn(), sendVotingCode: vi.fn() },
    });
    await expect(
      handler(
        mockSuperAdminReq({
          eventId: ev._id.toString(),
          recipients: [
            {
              userId: new mongoose.Types.ObjectId().toString(),
              email: "a@uni.edu",
              name: "Student A",
              code: "ABCD-EFGH-JKLM",
            },
          ],
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it("verifies active code hashes and emails valid recipients while reporting partial failures", async () => {
    const ev = mockActiveEvent();
    const majorId = new mongoose.Types.ObjectId();
    const s1 = new mongoose.Types.ObjectId();
    const s2 = new mongoose.Types.ObjectId();
    const s3 = new mongoose.Types.ObjectId();
    const code1 = generatePlainVotingCode();
    const code2 = generatePlainVotingCode();
    const code3 = generatePlainVotingCode();

    vi.spyOn(UserModel, "find").mockReturnValue(
      makeQuery([
        { _id: s1, name: "Student One", email: "s1@uni.edu", rollNumber: "IV.CEIT-1", majorId, role: "STUDENT", status: "ACTIVE" },
        { _id: s2, name: "Student Two", email: "s2@uni.edu", rollNumber: "IV.CEIT-2", majorId, role: "STUDENT", status: "ACTIVE" },
        { _id: s3, name: "Student Three", email: "s3@uni.edu", rollNumber: "IV.CEIT-3", majorId, role: "STUDENT", status: "ACTIVE" },
      ]) as never,
    );
    vi.spyOn(VotingCodeModel, "find").mockReturnValue(
      makeQuery([
        { eventId: ev._id, userId: s1, codeHash: hashVotingCode(code1.raw), status: "ACTIVE" },
        { eventId: ev._id, userId: s2, codeHash: hashVotingCode(code2.raw), status: "ACTIVE" },
        { eventId: ev._id, userId: s3, codeHash: hashVotingCode(code3.raw), status: "ACTIVE" },
      ]) as never,
    );
    vi.spyOn(MajorModel, "find").mockReturnValue(
      makeQuery([{ _id: majorId, code: "CEIT", name: "CEIT" }]) as never,
    );
    const updateOneSpy = vi.spyOn(VotingCodeModel, "updateOne").mockResolvedValue({} as never);
    const activitySpy = vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const sendVotingCode = vi
      .fn<NonNullable<OtpMailer["sendVotingCode"]>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("SMTP temp failure"));

    const handler = createSendVotingCodeEmailsHandler({
      mailer: { isConfigured: () => true, sendOtp: vi.fn(), sendVotingCode },
    });

    const res = mockRes();
    await handler(
      mockSuperAdminReq({
        eventId: ev._id.toString(),
        batchNumber: 1,
        totalBatches: 2,
        recipients: [
          { userId: s1.toString(), email: "s1@uni.edu", name: "Student One", rollNumber: "IV.CEIT-1", majorCode: "CEIT", code: code1.formatted },
          { userId: s2.toString(), email: "wrong@uni.edu", name: "Student Two", code: code2.formatted },
          { userId: s3.toString(), email: "s3@uni.edu", name: "Student Three", code: code3.formatted },
        ],
      }),
      res,
      noopNext,
    );

    expect(res.statusCode).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.payload).toMatchObject({
      success: true,
      total: 3,
      sentCount: 1,
      failedCount: 2,
    });
    expect(sendVotingCode).toHaveBeenCalledTimes(2);
    expect(sendVotingCode).toHaveBeenNthCalledWith(1, {
      to: "s1@uni.edu",
      name: "Student One",
      rollNumber: "IV.CEIT-1",
      majorCode: "CEIT",
      code: code1.formatted,
    });
    expect(updateOneSpy).toHaveBeenCalledTimes(2);
    expect(updateOneSpy).toHaveBeenNthCalledWith(
      1,
      { eventId: ev._id, userId: s1, codeHash: hashVotingCode(code1.raw) },
      { $set: expect.objectContaining({ emailStatus: "SENT", emailLastError: null }) },
    );
    expect(updateOneSpy).toHaveBeenNthCalledWith(
      2,
      { eventId: ev._id, userId: s3, codeHash: hashVotingCode(code3.raw) },
      { $set: expect.objectContaining({ emailStatus: "FAILED", emailLastError: "Failed to deliver email" }) },
    );
    const results = res.payload.results as Array<{ userId: string; status: string; error?: string }>;
    expect(results[0]?.status).toBe("sent");
    expect(results[1]?.status).toBe("failed");
    expect(results[1]?.error).toMatch(/email/i);
    expect(results[2]?.status).toBe("failed");
    expect(activitySpy).toHaveBeenCalledTimes(1);
    expect(activitySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "VOTING_CODES_EMAILED",
        title: "Emailed 1 voting code (batch 1/2)",
      }),
    );
  });
});

describe("voting code resend with regeneration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    process.env.JWT_ISSUER = "campus-crown-test";
    process.env.JWT_AUDIENCE = "campus-crown-client";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects invalid batches, duplicates, and unconfigured SMTP without modifying codes", async () => {
    const ev = mockActiveEvent();
    const findOneAndUpdateSpy = vi.spyOn(VotingCodeModel, "findOneAndUpdate");
    const unconfiguredHandler = createResendVotingCodesHandler({
      mailer: { isConfigured: () => false, sendOtp: vi.fn(), sendVotingCode: vi.fn() },
    });

    await expect(
      unconfiguredHandler(
        mockSuperAdminReq({ eventId: ev._id.toString(), userIds: [new mongoose.Types.ObjectId().toString()] }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 503 });

    const handler = createResendVotingCodesHandler({
      mailer: { isConfigured: () => true, sendOtp: vi.fn(), sendVotingCode: vi.fn() },
    });
    const dupId = new mongoose.Types.ObjectId().toString();
    await expect(
      handler(mockSuperAdminReq({ eventId: ev._id.toString(), userIds: [dupId, dupId] }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });

    const tooMany = Array.from({ length: VOTING_CODE_EMAIL_BATCH_SIZE + 1 }, () =>
      new mongoose.Types.ObjectId().toString(),
    );
    await expect(
      handler(mockSuperAdminReq({ eventId: ev._id.toString(), userIds: tooMany }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(findOneAndUpdateSpy).not.toHaveBeenCalled();
  });

  it("regenerates unique hashes, invalidates old codes immediately, keeps new hash on failure, and supports retrying current code", async () => {
    const ev = mockActiveEvent();
    const majorId = new mongoose.Types.ObjectId();
    const s1 = new mongoose.Types.ObjectId();
    const s2 = new mongoose.Types.ObjectId();
    const s3 = new mongoose.Types.ObjectId();
    const s4 = new mongoose.Types.ObjectId();

    const oldCode1 = generatePlainVotingCode();
    const oldCode2 = generatePlainVotingCode();
    const oldHash1 = hashVotingCode(oldCode1.raw);
    const oldHash2 = hashVotingCode(oldCode2.raw);

    const store = new Map<string, Record<string, unknown>>([
      [s1.toString(), { userId: s1, codeHash: oldHash1, codeHint: oldCode1.hint, generationVersion: 1, status: "ACTIVE", emailStatus: "SENT" }],
      [s2.toString(), { userId: s2, codeHash: oldHash2, codeHint: oldCode2.hint, generationVersion: 1, status: "ACTIVE", emailStatus: "FAILED" }],
    ]);

    vi.spyOn(UserModel, "find").mockImplementation((filter: Record<string, unknown>) => {
      const ids = ((filter._id as { $in?: mongoose.Types.ObjectId[] })?.$in ?? []).map(String);
      const all = [
        { _id: s1, name: "Student One", email: "s1@uni.edu", rollNumber: "IV.CEIT-1", majorId, role: "STUDENT", status: "ACTIVE" },
        { _id: s2, name: "Student Two", email: "s2@uni.edu", rollNumber: "IV.CEIT-2", majorId, role: "STUDENT", status: "ACTIVE" },
        { _id: s3, name: "Inactive Student", email: "s3@uni.edu", rollNumber: "IV.CEIT-3", majorId, role: "STUDENT", status: "SUSPENDED" },
        { _id: s4, name: "No Email Student", email: null, rollNumber: "IV.CEIT-4", majorId, role: "STUDENT", status: "ACTIVE" },
      ];
      return makeQuery(all.filter((u) => ids.includes(u._id.toString()))) as never;
    });
    vi.spyOn(MajorModel, "find").mockReturnValue(
      makeQuery([{ _id: majorId, code: "CEIT", name: "CEIT" }]) as never,
    );
    vi.spyOn(VotingCodeModel, "find").mockImplementation((filter: Record<string, unknown>) => {
      const userIds = ((filter.userId as { $in?: mongoose.Types.ObjectId[] })?.$in ?? []).map(String);
      return makeQuery(
        userIds.map((id) => store.get(id)).filter((d): d is Record<string, unknown> => Boolean(d)),
      ) as never;
    });
    vi.spyOn(VotingCodeModel, "findOneAndUpdate").mockImplementation(
      ((filter: { userId: mongoose.Types.ObjectId }, update: { $set: Record<string, unknown>; $inc: { generationVersion: number } }) => {
        const key = filter.userId.toString();
        const prev = store.get(key) ?? { userId: filter.userId, generationVersion: 0 };
        // Ensure plaintext code is NEVER written to MongoDB
        expect(update.$set).not.toHaveProperty("code");
        const next = {
          ...prev,
          ...update.$set,
          generationVersion: Number(prev.generationVersion ?? 0) + Number(update.$inc.generationVersion),
        };
        store.set(key, next);
        return makeQuery(next);
      }) as never,
    );
    vi.spyOn(VotingCodeModel, "updateOne").mockImplementation(
      async (filter: { userId: mongoose.Types.ObjectId; codeHash: string }, update: { $set: Record<string, unknown> }) => {
        const key = filter.userId.toString();
        const current = store.get(key);
        if (current && current.codeHash === filter.codeHash) {
          store.set(key, { ...current, ...update.$set });
        }
        return {} as never;
      },
    );
    const activitySpy = vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const sendVotingCode = vi
      .fn<NonNullable<OtpMailer["sendVotingCode"]>>()
      .mockResolvedValueOnce(undefined) // s1 succeeds
      .mockRejectedValueOnce(new Error("SMTP connection dropped")) // s2 fails after regeneration
      .mockResolvedValueOnce(undefined); // s2 retry-current succeeds

    const sharedLocks = new Set<string>();
    const mailer: OtpMailer = { isConfigured: () => true, sendOtp: vi.fn(), sendVotingCode };
    const resendHandler = createResendVotingCodesHandler({ mailer, inFlightUserIds: sharedLocks });
    const sendCurrentHandler = createSendVotingCodeEmailsHandler({ mailer, inFlightUserIds: sharedLocks });

    const resendRes = mockRes();
    await resendHandler(
      mockSuperAdminReq({
        eventId: ev._id.toString(),
        userIds: [s1.toString(), s2.toString(), s3.toString(), s4.toString()],
        reason: "resend_sent",
        batchNumber: 1,
        totalBatches: 1,
      }),
      resendRes,
      noopNext,
    );

    expect(resendRes.statusCode).toBe(200);
    expect(resendRes.headers.get("cache-control")).toBe("no-store");
    expect(resendRes.payload).toMatchObject({
      success: true,
      total: 4,
      regeneratedCount: 2,
      sentCount: 1,
      failedCount: 3,
    });

    const generatedCodes = resendRes.payload.generatedCodes as Array<{
      userId: string;
      code: string;
      generationVersion: number;
      emailStatus: string;
    }>;
    expect(generatedCodes).toHaveLength(2);
    expect(generatedCodes[0]).not.toHaveProperty("codeHash");

    const gen1 = generatedCodes.find((c) => c.userId === s1.toString())!;
    const gen2 = generatedCodes.find((c) => c.userId === s2.toString())!;
    expect(gen1.code).not.toBe(oldCode1.formatted);
    expect(gen2.code).not.toBe(oldCode2.formatted);
    expect(gen1.generationVersion).toBe(2);
    expect(gen2.generationVersion).toBe(2);
    expect(gen1.emailStatus).toBe("SENT");
    expect(gen2.emailStatus).toBe("FAILED");

    // DB keeps ONLY new hashes; old codes are invalidated immediately
    const stored1 = store.get(s1.toString())!;
    const stored2 = store.get(s2.toString())!;
    expect(stored1.codeHash).not.toBe(oldHash1);
    expect(stored1.codeHash).toBe(hashVotingCode(gen1.code));
    expect(stored1.emailStatus).toBe("SENT");
    expect(stored2.codeHash).not.toBe(oldHash2);
    expect(stored2.codeHash).toBe(hashVotingCode(gen2.code));
    expect(stored2.emailStatus).toBe("FAILED");
    expect(stored2.emailLastError).toBe("Failed to deliver email");
    expect(store.has(s3.toString())).toBe(false);
    expect(store.has(s4.toString())).toBe(false);

    // Old invalidated code cannot be sent via retry-current; new code CAN be retried securely
    const retryRes = mockRes();
    await sendCurrentHandler(
      mockSuperAdminReq({
        eventId: ev._id.toString(),
        recipients: [
          { userId: s1.toString(), email: "s1@uni.edu", name: "Student One", code: oldCode1.formatted },
          { userId: s2.toString(), email: "s2@uni.edu", name: "Student Two", code: gen2.code },
        ],
      }),
      retryRes,
      noopNext,
    );
    expect(retryRes.payload).toMatchObject({ sentCount: 1, failedCount: 1 });
    const retryResults = retryRes.payload.results as Array<{ userId: string; status: string; error?: string }>;
    expect(retryResults.find((r) => r.userId === s1.toString())?.error).toMatch(/does not match/i);
    expect(retryResults.find((r) => r.userId === s2.toString())?.status).toBe("sent");
    expect(store.get(s2.toString())?.emailStatus).toBe("SENT");
    expect(store.get(s2.toString())?.emailLastError).toBeNull();

    expect(activitySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "VOTING_CODES_RESENT",
        title: "Resent sent 2 regenerated voting codes (batch 1/1)",
      }),
    );
  });

  it("blocks duplicate concurrent resend requests for the same student with 409", async () => {
    const ev = mockActiveEvent();
    const majorId = new mongoose.Types.ObjectId();
    const s1 = new mongoose.Types.ObjectId();
    let releaseSend!: () => void;
    const sendPromise = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });

    vi.spyOn(UserModel, "find").mockReturnValue(
      makeQuery([
        { _id: s1, name: "Student One", email: "s1@uni.edu", rollNumber: "IV.CEIT-1", majorId, role: "STUDENT", status: "ACTIVE" },
      ]) as never,
    );
    vi.spyOn(MajorModel, "find").mockReturnValue(
      makeQuery([{ _id: majorId, code: "CEIT", name: "CEIT" }]) as never,
    );
    vi.spyOn(VotingCodeModel, "find").mockReturnValue(makeQuery([]) as never);
    vi.spyOn(VotingCodeModel, "findOneAndUpdate").mockReturnValue(
      makeQuery({ generationVersion: 2 }) as never,
    );
    vi.spyOn(VotingCodeModel, "updateOne").mockResolvedValue({} as never);
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const sharedLocks = new Set<string>();
    const sendVotingCode = vi.fn().mockImplementation(async () => sendPromise);
    const handler = createResendVotingCodesHandler({
      mailer: { isConfigured: () => true, sendOtp: vi.fn(), sendVotingCode },
      inFlightUserIds: sharedLocks,
    });

    const firstCall = handler(
      mockSuperAdminReq({ eventId: ev._id.toString(), userIds: [s1.toString()], reason: "individual" }),
      mockRes(),
      noopNext,
    );
    // Yield so firstCall passes validation and acquires lock before secondCall starts
    await Promise.resolve();
    await Promise.resolve();

    await expect(
      handler(
        mockSuperAdminReq({ eventId: ev._id.toString(), userIds: [s1.toString()], reason: "individual" }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    releaseSend();
    await firstCall;
    expect(sharedLocks.size).toBe(0);
    expect(sendVotingCode).toHaveBeenCalledTimes(1);
  });

  it("supports regenerate_failed, regenerate_pending, and regenerate_all modes", async () => {
    const ev = mockActiveEvent();
    const majorId = new mongoose.Types.ObjectId();
    const sSent = new mongoose.Types.ObjectId();
    const sFailed = new mongoose.Types.ObjectId();
    const sPending = new mongoose.Types.ObjectId();
    const sMissing = new mongoose.Types.ObjectId();
    const oldSent = generatePlainVotingCode();
    const oldFailed = generatePlainVotingCode();
    const oldPending = generatePlainVotingCode();

    const students = [
      { _id: sSent, name: "Sent Student", email: "sent@uni.edu", rollNumber: "I.CEIT-1", majorId, role: "STUDENT", status: "ACTIVE" },
      { _id: sFailed, name: "Failed Student", email: "failed@uni.edu", rollNumber: "I.CEIT-2", majorId, role: "STUDENT", status: "ACTIVE" },
      { _id: sPending, name: "Pending Student", email: "pending@uni.edu", rollNumber: "I.CEIT-3", majorId, role: "STUDENT", status: "ACTIVE" },
      { _id: sMissing, name: "Missing Student", email: "missing@uni.edu", rollNumber: "I.CEIT-4", majorId, role: "STUDENT", status: "ACTIVE" },
    ];
    const codes = [
      { userId: sSent, codeHash: hashVotingCode(oldSent.raw), emailStatus: "SENT" },
      { userId: sFailed, codeHash: hashVotingCode(oldFailed.raw), emailStatus: "FAILED" },
      { userId: sPending, codeHash: hashVotingCode(oldPending.raw), emailStatus: "PENDING" },
    ];

    vi.spyOn(UserModel, "find").mockReturnValue(makeQuery(students) as never);
    vi.spyOn(MajorModel, "find").mockReturnValue(
      makeQuery([{ _id: majorId, code: "CEIT", name: "CEIT" }]) as never,
    );
    vi.spyOn(VotingCodeModel, "find").mockImplementation(() => makeQuery(codes) as never);
    const updatedUserIds: string[] = [];
    vi.spyOn(VotingCodeModel, "findOneAndUpdate").mockImplementation(
      ((filter: { userId: mongoose.Types.ObjectId }) => {
        updatedUserIds.push(filter.userId.toString());
        return makeQuery({ generationVersion: 2 });
      }) as never,
    );
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    // 1. regenerate_failed only regenerates sFailed
    const failedRes = mockRes();
    await generateVotingCodes(mockSuperAdminReq({ eventId: ev._id.toString(), mode: "regenerate_failed" }), failedRes, noopNext);
    expect(failedRes.payload).toMatchObject({ mode: "regenerate_failed", generatedCount: 1, skippedAlreadyAssigned: 3 });
    expect(updatedUserIds).toEqual([sFailed.toString()]);

    // 2. regenerate_pending only regenerates sPending
    updatedUserIds.length = 0;
    const pendingRes = mockRes();
    await generateVotingCodes(mockSuperAdminReq({ eventId: ev._id.toString(), mode: "regenerate_pending" }), pendingRes, noopNext);
    expect(pendingRes.payload).toMatchObject({ mode: "regenerate_pending", generatedCount: 1, skippedAlreadyAssigned: 3 });
    expect(updatedUserIds).toEqual([sPending.toString()]);

    // 3. regenerate_all regenerates all 4 active students
    updatedUserIds.length = 0;
    const allRes = mockRes();
    await generateVotingCodes(mockSuperAdminReq({ eventId: ev._id.toString(), mode: "regenerate_all" }), allRes, noopNext);
    expect(allRes.payload).toMatchObject({ mode: "regenerate_all", generatedCount: 4, skippedAlreadyAssigned: 0 });
    expect(updatedUserIds).toEqual([sSent.toString(), sFailed.toString(), sPending.toString(), sMissing.toString()]);
  });
});
