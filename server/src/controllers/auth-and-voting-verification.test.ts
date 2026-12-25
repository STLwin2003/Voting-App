import mongoose from "mongoose";
import type { Request, Response } from "express";
import request from "supertest";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import {
  ActivityLogModel,
  AuthSessionModel,
  BallotModel,
  MajorModel,
  ParticipationModel,
  StudentRecordModel,
  SystemSettingsModel,
  UserModel,
  VotingCodeModel,
  VotingCodeUsageModel,
  VotingEventModel,
  VotingHistoryModel,
  VotingSessionModel,
} from "../models/index.js";
import {
  formatVotingCode,
  generatePlainVotingCode,
  hashVotingCode,
  isValidVotingCodeFormat,
  maskVotingCode,
  normalizeVotingCode,
  verifyVotingCodeHash,
} from "../services/voting-code.service.js";
import {
  escapeCsvCell,
  parseStudentRosterCsv,
  StudentRosterCsvValidationError,
} from "../utils/student-roster.csv.js";
import { createAuthController } from "./auth.controller.js";
import {
  confirmStudentRosterImport,
  deleteStudentRosterRecord,
  previewStudentRosterImport,
} from "./student-roster.controller.js";
import {
  generateVotingCodes,
  listVotingCodes,
  regenerateSingleVotingCode,
} from "./voting-code.controller.js";
import {
  listVoterCandidates,
  listVoterSessions,
  submitBallot,
} from "./voter.controller.js";

const TEST_SECRET = "test-jwt-secret-value-at-least-32-characters-long";
const TEST_ENV = {
  jwtAccessSecret: TEST_SECRET,
  jwtIssuer: "campus-crown-test-api",
  jwtAudience: "campus-crown-test-client",
  accessTokenTtl: "15m",
  refreshTokenTtl: "1d",
  cookieName: "voting_refresh_token",
  cookieSameSite: "lax" as const,
  cookieSecure: false,
};

const noopNext = () => undefined;

function mockRes() {
  const headers = new Map<string, string>();
  const cookies = new Map<string, unknown>();
  const res = {
    statusCode: 200,
    payload: undefined as unknown,
    headers,
    cookies,
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
      return res;
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    cookie(name: string, value: unknown) {
      cookies.set(name, value);
      return res;
    },
    clearCookie(name: string) {
      cookies.delete(name);
      return res;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(data: unknown) {
      res.payload = data;
      return res;
    },
  };
  return res as unknown as Response & {
    statusCode: number;
    payload: Record<string, unknown>;
    headers: Map<string, string>;
    cookies: Map<string, unknown>;
  };
}

function makeQuery<T>(result: T) {
  const q = {
    session: vi.fn(() => q),
    select: vi.fn(() => q),
    sort: vi.fn(() => q),
    lean: vi.fn(async () => result),
    then: (resolve: (v: T) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return q;
}

function dupError(indexName: string) {
  return Object.assign(new Error(`E11000 duplicate key error index: ${indexName} dup key`), {
    code: 11000,
    keyPattern: { [indexName]: 1 },
  });
}

async function signTestToken(userId: string) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(userId)
    .setIssuer(TEST_ENV.jwtIssuer)
    .setAudience(TEST_ENV.jwtAudience)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(new TextEncoder().encode(TEST_SECRET));
}

function mockUserReq(
  role: "STUDENT" | "STAFF" | "ADMIN" | "SUPER_ADMIN",
  overrides: Partial<Request> & {
    userId?: string;
    majorId?: string | null;
    email?: string | null;
    departmentName?: string | null;
    adminPermission?: "READ" | "READ_WRITE" | null;
  } = {},
): Request {
  const { userId, majorId, email, departmentName, adminPermission, ...rest } = overrides;
  return {
    params: {},
    query: {},
    body: {},
    headers: {},
    cookies: {},
    mongoUser: {
      id: userId ?? new mongoose.Types.ObjectId().toString(),
      name: `${role} User`,
      email: email === undefined ? `${role.toLowerCase()}@university.edu` : email,
      emailVerified: true,
      rollNumber: role === "STUDENT" ? "IV.CEIT-1" : null,
      majorId: majorId === undefined ? new mongoose.Types.ObjectId().toString() : majorId,
      departmentName:
        departmentName === undefined ? (role === "STAFF" ? "CEIT" : null) : departmentName,
      position: role === "STAFF" ? "Lecturer" : null,
      role,
      adminPermission: role === "ADMIN" ? (adminPermission ?? "READ") : null,
      displayRole: role,
      status: "ACTIVE",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    ...rest,
  } as Request;
}

describe("voting code crypto and student roster CSV parser", () => {
  it("generates CSPRNG codes, normalizes formatting, hashes with keyed HMAC-SHA256, and verifies safely", () => {
    const first = generatePlainVotingCode();
    const second = generatePlainVotingCode();
    expect(first.raw).toHaveLength(12);
    expect(first.formatted).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(first.formatted).not.toBe(second.formatted);
    expect(first.hint).toBe(maskVotingCode(first.raw));
    expect(first.hint.startsWith("••••-••••-")).toBe(true);
    expect(isValidVotingCodeFormat(first.formatted)).toBe(true);
    expect(isValidVotingCodeFormat(`  ${first.formatted.toLowerCase()}  `)).toBe(true);
    expect(isValidVotingCodeFormat(first.raw.replace(/(.{4})/g, "$1 "))).toBe(true);
    expect(isValidVotingCodeFormat("TOO-SHORT")).toBe(false);
    expect(isValidVotingCodeFormat("0000-1111-OOOO")).toBe(false);
    expect(normalizeVotingCode(`  ${first.formatted.toLowerCase()} `)).toBe(first.raw);
    expect(formatVotingCode(first.raw)).toBe(first.formatted);

    const hashA = hashVotingCode(first.formatted, "secret-key-a-that-is-32-chars-long!!");
    const hashB = hashVotingCode(first.raw.toLowerCase(), "secret-key-a-that-is-32-chars-long!!");
    const hashOtherKey = hashVotingCode(first.raw, "secret-key-b-that-is-32-chars-long!!");
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(first.raw);
    expect(hashA).not.toBe(hashOtherKey);
    expect(verifyVotingCodeHash(hashA, hashB)).toBe(true);
    expect(verifyVotingCodeHash(hashA, hashOtherKey)).toBe(false);
    expect(verifyVotingCodeHash("abcd", hashA)).toBe(false);
  });

  it("parses valid student roster CSV, detects duplicates, invalid emails, and inactive majors", () => {
    const ceit = { id: new mongoose.Types.ObjectId().toString(), code: "CEIT", name: "Computer Engineering & IT" };
    const ec = { id: new mongoose.Types.ObjectId().toString(), code: "EC", name: "Electronic Engineering" };
    const csv = Buffer.from(
      [
        "\uFEFFRoll No.,Name,Major,Email,Year",
        "IV.CEIT-1,Aung Kyaw Min,CEIT,Aung@University.Edu,IV",
        "V.CEIT-2,Su Myat Noe,,,",
        "IV.CEIT-1,Dup Roll,CEIT,dup@university.edu,IV",
        "IV.CEIT-3,Dup Email,CEIT,aung@university.edu,IV",
        "IV.CEIT-4,Bad Email,CEIT,not-an-email,IV",
        "IV.EC-1,Inactive Major,EC,ec@university.edu,IV",
        "IV.CEIT-5,Existing Roll,CEIT,existing@university.edu,IV",
      ].join("\r\n"),
      "utf-8",
    );

    const preview = parseStudentRosterCsv(
      csv,
      [ceit],
      [ec],
      new Set(["IV.CEIT-5"]),
      new Set(["taken@university.edu"]),
      "roster.csv",
    );

    expect(preview.totalRows).toBe(7);
    expect(preview.validRows).toBe(1);
    expect(preview.normalizedRecords[0]).toMatchObject({
      rollNumber: "V.CEIT-2",
      name: "Su Myat Noe",
      majorCode: "CEIT",
      yearLabel: "V",
      email: null,
    });
    expect(preview.rows[0]?.duplicate).toBe(true);
    expect(preview.rows[2]?.duplicate).toBe(true);
    expect(preview.rows[3]?.duplicate).toBe(true);
    expect(preview.rows[4]?.errors.join(" ")).toMatch(/invalid/i);
    expect(preview.rows[5]?.errors.join(" ")).toMatch(/inactive/i);
    expect(preview.rows[6]?.duplicate).toBe(true);

    // Reject missing required columns
    expect(() =>
      parseStudentRosterCsv(Buffer.from("Email,Major\na@b.com,CEIT", "utf-8"), [ceit]),
    ).toThrow(StudentRosterCsvValidationError);

    // Neutralizes CSV formula injection
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe(`"'=CMD|' /C calc'!A0"`);
    expect(escapeCsvCell("Normal Name")).toBe(`"Normal Name"`);
  });
});

describe("student roster CSV import and self-registration validation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    process.env.JWT_ISSUER = TEST_ENV.jwtIssuer;
    process.env.JWT_AUDIENCE = TEST_ENV.jwtAudience;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("previews and confirms student roster CSV import, skipping race duplicates", async () => {
    const majorId = new mongoose.Types.ObjectId();
    const adminId = new mongoose.Types.ObjectId().toString();
    vi.spyOn(MajorModel, "find").mockReturnValue(
      makeQuery([{ _id: majorId, code: "CEIT", name: "Computer Engineering & IT", isActive: true }]) as never,
    );
    vi.spyOn(StudentRecordModel, "find").mockReturnValue(makeQuery([]) as never);

    const previewRes = mockRes();
    const previewReq = mockUserReq("SUPER_ADMIN", {
      userId: adminId,
      file: {
        originalname: "students.csv",
        buffer: Buffer.from("Roll No.,Name,Major,Email\nIV.CEIT-1,Aung Min,CEIT,aung@uni.edu\nIV.CEIT-2,Hsu Myat,CEIT,hsu@uni.edu", "utf-8"),
      } as Express.Multer.File,
    });

    await previewStudentRosterImport(previewReq, previewRes, noopNext);
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.headers.get("cache-control")).toBe("no-store");
    const batchId = (previewRes.payload.preview as { batchId: string }).batchId;
    expect(batchId).toBeTruthy();

    vi.spyOn(StudentRecordModel, "create")
      .mockResolvedValueOnce({ _id: new mongoose.Types.ObjectId() } as never)
      .mockRejectedValueOnce(dupError("rollNumber_1"));
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const confirmRes = mockRes();
    await confirmStudentRosterImport(
      mockUserReq("SUPER_ADMIN", { userId: adminId, body: { batchId } }),
      confirmRes,
      noopNext,
    );
    expect(confirmRes.statusCode).toBe(201);
    expect(confirmRes.payload).toMatchObject({ importedCount: 1, skippedDuplicates: 1 });

    // Refuses deleting already-registered roster record
    vi.spyOn(StudentRecordModel, "findById").mockReturnValue(
      makeQuery({ _id: new mongoose.Types.ObjectId(), registeredUserId: new mongoose.Types.ObjectId() }) as never,
    );
    await expect(
      deleteStudentRosterRecord(
        mockUserReq("SUPER_ADMIN", { params: { id: new mongoose.Types.ObjectId().toString() } }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("validates self-registration against roster, blocks mismatches, handles concurrent duplicates, and rolls back on duplicate email", async () => {
    const majorId = new mongoose.Types.ObjectId();
    const recordId = new mongoose.Types.ObjectId();
    const authCtrl = createAuthController({
      mailer: { isConfigured: () => false, sendOtp: vi.fn() },
      getConfig: () => TEST_ENV,
    });

    vi.spyOn(MajorModel, "findOne").mockReturnValue(
      makeQuery({ _id: majorId, code: "CEIT", name: "CEIT", isActive: true }) as never,
    );

    // 1. Not in imported roster -> 403
    vi.spyOn(StudentRecordModel, "findOne").mockReturnValue(makeQuery(null) as never);
    await expect(
      authCtrl.register(
        {
          body: {
            email: "ghost@uni.edu",
            name: "Ghost Student",
            roll_number: "IV.CEIT-99",
            major_id: majorId.toString(),
            password: "password123",
          },
        } as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const rosterRecord = {
      _id: recordId,
      rollNumber: "IV.CEIT-1",
      name: "Aung Kyaw Min",
      normalizedName: "aung kyaw min",
      email: "aung@uni.edu",
      majorId,
      majorCode: "CEIT",
      majorName: "CEIT",
      status: "ACTIVE",
      registeredUserId: null as mongoose.Types.ObjectId | null,
    };

    // 2. Disabled roster record -> 403
    vi.spyOn(StudentRecordModel, "findOne").mockReturnValue(
      makeQuery({ ...rosterRecord, status: "DISABLED" }) as never,
    );
    await expect(
      authCtrl.register(
        {
          body: {
            email: "aung@uni.edu",
            name: "Aung Kyaw Min",
            roll_number: "IV.CEIT-1",
            major_id: majorId.toString(),
            password: "password123",
          },
        } as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 3. Name mismatch -> 403
    vi.spyOn(StudentRecordModel, "findOne").mockReturnValue(makeQuery(rosterRecord) as never);
    await expect(
      authCtrl.register(
        {
          body: {
            email: "aung@uni.edu",
            name: "Wrong Name",
            roll_number: "IV.CEIT-1",
            major_id: majorId.toString(),
            password: "password123",
          },
        } as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 4. Email mismatch -> 403
    await expect(
      authCtrl.register(
        {
          body: {
            email: "other@uni.edu",
            name: "Aung Kyaw Min",
            roll_number: "IV.CEIT-1",
            major_id: majorId.toString(),
            password: "password123",
          },
        } as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 5. Major mismatch -> 403
    const otherMajorId = new mongoose.Types.ObjectId();
    vi.spyOn(MajorModel, "findOne").mockReturnValueOnce(
      makeQuery({ _id: otherMajorId, code: "EC", name: "EC", isActive: true }) as never,
    );
    await expect(
      authCtrl.register(
        {
          body: {
            email: "aung@uni.edu",
            name: "Aung Kyaw Min",
            roll_number: "IV.CEIT-1",
            major_id: otherMajorId.toString(),
            password: "password123",
          },
        } as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 6. Concurrent registration race: only one succeeds, second gets 409
    let claimedBy: mongoose.Types.ObjectId | null = null;
    vi.spyOn(StudentRecordModel, "findOne").mockImplementation(() => makeQuery({ ...rosterRecord, registeredUserId: claimedBy }) as never);
    vi.spyOn(StudentRecordModel, "findOneAndUpdate").mockImplementation(
      async (_filter: Record<string, unknown>, update: { $set: { registeredUserId: mongoose.Types.ObjectId } }) => {
        if (claimedBy !== null) return null;
        claimedBy = update.$set.registeredUserId;
        return { ...rosterRecord, registeredUserId: claimedBy } as never;
      },
    );
    vi.spyOn(UserModel, "create").mockImplementation(async (doc: Record<string, unknown>) => ({
      toObject: () => ({
        ...doc,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    }) as never);
    const createSessionSpy = vi.spyOn(AuthSessionModel, "create").mockResolvedValue({} as never);
    const res1 = mockRes();
    const res2 = mockRes();

    const [r1, r2] = await Promise.allSettled([
      authCtrl.register(
        {
          body: {
            email: "aung@uni.edu",
            name: "  Aung   Kyaw Min ",
            roll_number: " iv.ceit-1 ",
            major_id: majorId.toString(),
            password: "password123",
          },
        } as Request,
        res1,
        noopNext,
      ),
      authCtrl.register(
        {
          body: {
            email: "aung@uni.edu",
            name: "Aung Kyaw Min",
            roll_number: "IV.CEIT-1",
            major_id: majorId.toString(),
            password: "password123",
          },
        } as Request,
        res2,
        noopNext,
      ),
    ]);
    const fulfilledCount = [r1, r2].filter((r) => r.status === "fulfilled").length;
    const rejectedCount = [r1, r2].filter((r) => r.status === "rejected").length;
    expect(fulfilledCount).toBe(1);
    expect(rejectedCount).toBe(1);
    const rejected = [r1, r2].find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected?.reason).toMatchObject({ statusCode: 409 });
    const winnerRes = r1.status === "fulfilled" ? res1 : res2;
    const loserRes = r1.status === "fulfilled" ? res2 : res1;
    expect(winnerRes.statusCode).toBe(201);
    expect(typeof winnerRes.payload.accessToken).toBe("string");
    expect(String(winnerRes.payload.accessToken).length).toBeGreaterThan(20);
    expect(winnerRes.cookies.has(TEST_ENV.cookieName)).toBe(true);
    expect(loserRes.cookies.has(TEST_ENV.cookieName)).toBe(false);
    expect(createSessionSpy).toHaveBeenCalledTimes(1);

    // 7. Rollback claim when UserModel.create fails with duplicate email
    claimedBy = null;
    vi.spyOn(UserModel, "create").mockRejectedValueOnce(dupError("email_1"));
    const rollbackSpy = vi.spyOn(StudentRecordModel, "updateOne").mockResolvedValue({} as never);
    await expect(
      authCtrl.register(
        {
          body: {
            email: "aung@uni.edu",
            name: "Aung Kyaw Min",
            roll_number: "IV.CEIT-1",
            major_id: majorId.toString(),
            password: "password123",
          },
        } as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(rollbackSpy).toHaveBeenCalledTimes(1);
    expect(createSessionSpy).toHaveBeenCalledTimes(1);
  });

  it("enforces atomic refresh token rotation and family revocation on token reuse", async () => {
    const userId = new mongoose.Types.ObjectId();
    const authCtrl = createAuthController({
      mailer: { isConfigured: () => false, sendOtp: vi.fn() },
      getConfig: () => TEST_ENV,
    });

    vi.spyOn(AuthSessionModel, "findOneAndUpdate").mockResolvedValueOnce(null as never);
    vi.spyOn(AuthSessionModel, "findOne").mockReturnValueOnce(
      makeQuery({
        _id: new mongoose.Types.ObjectId(),
        userId,
        familyId: "fam-123",
        revokedAt: new Date(),
      }) as never,
    );
    const revokeFamilySpy = vi.spyOn(AuthSessionModel, "updateMany").mockResolvedValue({} as never);

    await expect(
      authCtrl.refresh(
        {
          headers: {},
          cookies: { voting_refresh_token: "already-used-token" },
        } as unknown as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });

    expect(revokeFamilySpy).toHaveBeenCalledWith(
      { familyId: "fam-123", revokedAt: null },
      { $set: { revokedAt: expect.any(Date) } },
    );

    // Cross-origin refresh rejected
    await expect(
      authCtrl.refresh(
        {
          headers: { origin: "https://evil.example" },
          cookies: { voting_refresh_token: "token" },
        } as unknown as Request,
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("voting code generation and secure non-plaintext storage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    process.env.JWT_ISSUER = TEST_ENV.jwtIssuer;
    process.env.JWT_AUDIENCE = TEST_ENV.jwtAudience;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("generates unique hashed codes per student, never stores plaintext, and never exposes plaintext on GET", async () => {
    const majorId = new mongoose.Types.ObjectId();
    const s1 = new mongoose.Types.ObjectId();
    const s2 = new mongoose.Types.ObjectId();
    const s3 = new mongoose.Types.ObjectId();
    const students = [
      { _id: s1, name: "Student One", email: "s1@uni.edu", rollNumber: "IV.CEIT-1", majorId, role: "STUDENT", status: "ACTIVE" },
      { _id: s2, name: "Student Two", email: "s2@uni.edu", rollNumber: "IV.CEIT-2", majorId, role: "STUDENT", status: "ACTIVE" },
      { _id: s3, name: "Suspended Student", email: "s3@uni.edu", rollNumber: "IV.CEIT-3", majorId, role: "STUDENT", status: "SUSPENDED" },
    ];
    const storedDocs: Array<Record<string, unknown>> = [];

    vi.spyOn(UserModel, "find").mockReturnValue(makeQuery(students) as never);
    vi.spyOn(MajorModel, "find").mockReturnValue(
      makeQuery([{ _id: majorId, code: "CEIT", name: "CEIT" }]) as never,
    );
    vi.spyOn(VotingCodeModel, "find").mockReturnValue(makeQuery([]) as never);
    vi.spyOn(VotingCodeModel, "create").mockImplementation(async (doc: Record<string, unknown>) => {
      storedDocs.push(doc);
      return { _id: new mongoose.Types.ObjectId(), ...doc } as never;
    });
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const eventId = new mongoose.Types.ObjectId();
    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      makeQuery({
        _id: eventId,
        name: "2026 King & Queen",
        status: "ACTIVE",
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 3600_000),
      }) as never,
    );
    const genRes = mockRes();
    await generateVotingCodes(
      mockUserReq("SUPER_ADMIN", { body: { eventId: eventId.toString(), mode: "missing" } }),
      genRes,
      noopNext,
    );

    expect(genRes.statusCode).toBe(201);
    expect(genRes.headers.get("cache-control")).toBe("no-store");
    expect(genRes.payload.generatedCount).toBe(2);
    expect(genRes.payload.suspendedSkipped).toBe(1);

    const returned = genRes.payload.generatedCodes as Array<{ userId: string; code: string }>;
    expect(returned).toHaveLength(2);
    expect(returned[0]?.code).not.toBe(returned[1]?.code);

    // Ensure DB docs store only HMAC hash, NEVER plaintext code
    expect(storedDocs).toHaveLength(2);
    for (let i = 0; i < storedDocs.length; i += 1) {
      const plain = returned[i]!.code;
      expect(storedDocs[i]?.codeHash).not.toContain(plain);
      expect(storedDocs[i]?.codeHash).not.toContain(normalizeVotingCode(plain));
      expect(storedDocs[i]?.codeHash).toBe(hashVotingCode(plain));
      expect(storedDocs[i]).not.toHaveProperty("code");
    }

    // GET listVotingCodes never leaks plaintext code or codeHash
    vi.spyOn(VotingCodeModel, "find").mockReturnValue(
      makeQuery(
        storedDocs.map((d) => ({
          _id: new mongoose.Types.ObjectId(),
          userId: d.userId,
          codeHint: d.codeHint,
          status: "ACTIVE",
          generationVersion: 1,
          generatedAt: new Date(),
        })),
      ) as never,
    );
    vi.spyOn(VotingCodeUsageModel, "aggregate").mockResolvedValue([] as never);

    const listRes = mockRes();
    await listVotingCodes(
      mockUserReq("ADMIN", { adminPermission: "READ", query: { eventId: eventId.toString() } }),
      listRes,
      noopNext,
    );
    expect(listRes.statusCode).toBe(200);
    expect(listRes.headers.get("cache-control")).toBe("no-store");
    const serialized = JSON.stringify(listRes.payload);
    expect(serialized).not.toContain(returned[0]!.code);
    expect(serialized).not.toContain(String(storedDocs[0]!.codeHash));
    expect(listRes.payload.stats).toMatchObject({
      totalStudents: 3,
      activeStudents: 2,
      withCodes: 2,
      withoutCodes: 0,
    });

    // Single student regenerate increments version and invalidates old code hash
    vi.spyOn(UserModel, "findById").mockReturnValue(makeQuery(students[0]) as never);
    vi.spyOn(MajorModel, "findById").mockReturnValue(makeQuery({ _id: majorId, code: "CEIT", name: "CEIT" }) as never);
    vi.spyOn(VotingCodeModel, "findOne").mockReturnValue(
      makeQuery({ codeHash: storedDocs[0]!.codeHash }) as never,
    );
    vi.spyOn(VotingCodeModel, "findOneAndUpdate").mockReturnValue(
      makeQuery({ generationVersion: 2 }) as never,
    );
    const regenRes = mockRes();
    await regenerateSingleVotingCode(
      mockUserReq("SUPER_ADMIN", {
        params: { userId: s1.toString() },
        body: { eventId: eventId.toString() },
      }),
      regenRes,
      noopNext,
    );
    expect(regenRes.statusCode).toBe(200);
    const newCode = (regenRes.payload.generatedCode as {
      code: string;
      generationVersion: number;
      emailStatus: string;
    });
    expect(newCode.generationVersion).toBe(2);
    expect(newCode.emailStatus).toBe("PENDING");
    expect(newCode.code).not.toBe(returned[0]!.code);
  });
});

describe("ballot verification, concurrency, ownership, reuse, and multi-event independence", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    process.env.JWT_ISSUER = TEST_ENV.jwtIssuer;
    process.env.JWT_AUDIENCE = TEST_ENV.jwtAudience;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setupBallotStore() {
    const majorId = new mongoose.Types.ObjectId();
    const kingId = new mongoose.Types.ObjectId();
    const queenId = new mongoose.Types.ObjectId();
    const studentA = new mongoose.Types.ObjectId();
    const studentB = new mongoose.Types.ObjectId();
    const eventA = new mongoose.Types.ObjectId();
    const eventB = new mongoose.Types.ObjectId();
    const sessionA1 = new mongoose.Types.ObjectId();
    const sessionA2 = new mongoose.Types.ObjectId(); // another session in same eventA round 1
    const sessionA_round2 = new mongoose.Types.ObjectId(); // archive-reset round 2
    const sessionB1 = new mongoose.Types.ObjectId();

    const codeAPlain = generatePlainVotingCode().formatted;
    const codeBPlain = generatePlainVotingCode().formatted;
    const codeAEventBPlain = generatePlainVotingCode().formatted;
    const codeAId = new mongoose.Types.ObjectId();
    const codeBId = new mongoose.Types.ObjectId();
    const codeAEventBId = new mongoose.Types.ObjectId();

    const codes = [
      { _id: codeAId, eventId: eventA, userId: studentA, codeHash: hashVotingCode(codeAPlain), status: "ACTIVE" },
      { _id: codeBId, eventId: eventA, userId: studentB, codeHash: hashVotingCode(codeBPlain), status: "ACTIVE" },
      { _id: codeAEventBId, eventId: eventB, userId: studentA, codeHash: hashVotingCode(codeAEventBPlain), status: "ACTIVE" },
    ];

    const eventsMap = new Map([
      [
        eventA.toString(),
        {
          _id: eventA,
          name: "Event A",
          status: "ACTIVE",
          startDate: new Date(Date.now() - 60_000),
          endDate: new Date(Date.now() + 3600_000),
        },
      ],
      [
        eventB.toString(),
        {
          _id: eventB,
          name: "Event B",
          status: "ACTIVE",
          startDate: new Date(Date.now() - 60_000),
          endDate: new Date(Date.now() + 3600_000),
        },
      ],
    ]);

    const futureDeadline = new Date(Date.now() + 3600_000);
    const makeSession = (_id: mongoose.Types.ObjectId, eventId: mongoose.Types.ObjectId, roundNumber: number) => ({
      _id,
      eventId,
      roundNumber,
      electionMode: "BY_MAJOR" as const,
      status: "RUNNING" as const,
      deadlineAt: futureDeadline,
      candidateSnapshots: [
        { contestantId: kingId, majorId, majorName: "CEIT", majorCode: "CEIT", category: "KING" as const, bibNumber: "1", name: "King 1" },
        { contestantId: queenId, majorId, majorName: "CEIT", majorCode: "CEIT", category: "QUEEN" as const, bibNumber: "1", name: "Queen 1" },
      ],
    });
    const sessions = new Map([
      [sessionA1.toString(), makeSession(sessionA1, eventA, 1)],
      [sessionA2.toString(), makeSession(sessionA2, eventA, 1)],
      [sessionA_round2.toString(), makeSession(sessionA_round2, eventA, 2)],
      [sessionB1.toString(), makeSession(sessionB1, eventB, 1)],
    ]);

    const usages: Array<{
      _id: mongoose.Types.ObjectId;
      votingCodeId: mongoose.Types.ObjectId;
      userId: mongoose.Types.ObjectId;
      eventId: mongoose.Types.ObjectId;
      roundNumber: number;
      sessionId: mongoose.Types.ObjectId;
    }> = [];
    const participations: Array<{
      _id: mongoose.Types.ObjectId;
      sessionId: mongoose.Types.ObjectId;
      eventId: mongoose.Types.ObjectId;
      roundNumber: number;
      voterId: mongoose.Types.ObjectId;
      voterEmailNormalized: string;
    }> = [];
    const ballots: Array<Record<string, unknown> & { _id?: mongoose.Types.ObjectId }> = [];
    const histories: Array<Record<string, unknown>> = [];

    vi.spyOn(MajorModel, "findById").mockReturnValue(
      makeQuery({ _id: majorId, code: "CEIT", name: "Computer Engineering & IT" }) as never,
    );
    vi.spyOn(VotingEventModel, "findById").mockImplementation(
      (id: unknown) => makeQuery(eventsMap.get(String(id)) ?? null) as never,
    );
    vi.spyOn(SystemSettingsModel, "findById").mockReturnValue(
      makeQuery({ _id: "singleton", votingSystemLocked: false, enforceOneVotePerEmail: true }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockImplementation(
      (id: unknown) => makeQuery(sessions.get(String(id)) ?? null) as never,
    );
    vi.spyOn(VotingCodeModel, "findOne").mockImplementation((filter: Record<string, unknown>) => {
      const found = codes.find((c) => {
        if (filter.status && c.status !== filter.status) return false;
        if (filter.eventId && c.eventId.toString() !== String(filter.eventId)) return false;
        if (filter.userId && c.userId.toString() !== String(filter.userId)) return false;
        if (filter.codeHash && c.codeHash !== filter.codeHash) return false;
        return true;
      });
      return makeQuery(found ?? null) as never;
    });
    vi.spyOn(VotingCodeUsageModel, "findOne").mockImplementation((filter: Record<string, unknown>) => {
      const found = usages.find((u) => {
        if (filter.votingCodeId && u.votingCodeId.toString() !== String(filter.votingCodeId)) return false;
        if (filter.userId && u.userId.toString() !== String(filter.userId)) return false;
        if (filter.eventId && u.eventId.toString() !== String(filter.eventId)) return false;
        if (filter.roundNumber !== undefined && u.roundNumber !== filter.roundNumber) return false;
        return true;
      });
      return makeQuery(found ?? null) as never;
    });
    vi.spyOn(VotingCodeUsageModel, "create").mockImplementation(async (doc: typeof usages[number]) => {
      const codeDup = usages.some(
        (u) =>
          u.votingCodeId.toString() === doc.votingCodeId.toString() &&
          u.eventId.toString() === doc.eventId.toString() &&
          u.roundNumber === doc.roundNumber,
      );
      if (codeDup) throw dupError("votingCodeId_1_eventId_1_roundNumber_1");
      const userDup = usages.some(
        (u) =>
          u.userId.toString() === doc.userId.toString() &&
          u.eventId.toString() === doc.eventId.toString() &&
          u.roundNumber === doc.roundNumber,
      );
      if (userDup) throw dupError("userId_1_eventId_1_roundNumber_1");
      const saved = { ...doc, _id: new mongoose.Types.ObjectId() };
      usages.push(saved);
      return saved as never;
    });
    vi.spyOn(VotingCodeUsageModel, "findByIdAndDelete").mockImplementation(async (id: unknown) => {
      const idx = usages.findIndex((u) => u._id.toString() === String(id));
      if (idx >= 0) usages.splice(idx, 1);
      return null as never;
    });
    vi.spyOn(ParticipationModel, "findOne").mockImplementation((filter: Record<string, unknown>) => {
      const or = Array.isArray(filter.$or) ? (filter.$or as Array<Record<string, unknown>>) : [filter];
      const found = participations.find((p) =>
        or.some((cond) =>
          Object.entries(cond).every(([k, v]) => String((p as Record<string, unknown>)[k]) === String(v)),
        ),
      );
      return makeQuery(found ?? null) as never;
    });
    vi.spyOn(ParticipationModel, "create").mockImplementation(async (doc: typeof participations[number]) => {
      const dup = participations.some(
        (p) =>
          p.eventId.toString() === doc.eventId.toString() &&
          p.roundNumber === doc.roundNumber &&
          (p.voterId.toString() === doc.voterId.toString() ||
            p.voterEmailNormalized === doc.voterEmailNormalized),
      );
      if (dup) throw dupError("eventId_1_roundNumber_1_voterId_1");
      const saved = { ...doc, _id: new mongoose.Types.ObjectId() };
      participations.push(saved);
      return saved as never;
    });
    vi.spyOn(ParticipationModel, "findByIdAndDelete").mockImplementation(async (id: unknown) => {
      const idx = participations.findIndex((p) => p._id.toString() === String(id));
      if (idx >= 0) participations.splice(idx, 1);
      return null as never;
    });
    vi.spyOn(BallotModel, "create").mockImplementation(async (doc: Record<string, unknown>) => {
      const saved = { _id: new mongoose.Types.ObjectId(), ...doc };
      ballots.push(saved);
      return saved as never;
    });
    vi.spyOn(BallotModel, "findByIdAndDelete").mockImplementation(async (id: unknown) => {
      const idx = ballots.findIndex((b) => String(b._id) === String(id));
      if (idx >= 0) ballots.splice(idx, 1);
      return null as never;
    });
    vi.spyOn(VotingHistoryModel, "create").mockImplementation(async (doc: Record<string, unknown>) => {
      const saved = { _id: new mongoose.Types.ObjectId(), ...doc };
      histories.push(saved);
      return saved as never;
    });

    return {
      majorId,
      kingId,
      queenId,
      studentA,
      studentB,
      codeAPlain,
      codeBPlain,
      codeAEventBPlain,
      codes,
      sessionA1,
      sessionA2,
      sessionA_round2,
      sessionB1,
      usages,
      participations,
      ballots,
      histories,
    };
  }

  it("rejects missing, invalid, wrong-owner, reused, and spoofed ballot submissions", async () => {
    const store = setupBallotStore();
    const baseBody = {
      kingContestantId: store.kingId.toString(),
      queenContestantId: store.queenId.toString(),
    };

    // Missing voting code -> 400
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          params: { sessionId: store.sessionA1.toString() },
          body: baseBody,
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Spoofed identity field in payload -> 400 (Zod strict)
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          params: { sessionId: store.sessionA1.toString() },
          body: { ...baseBody, voterId: store.studentB.toString(), votingCode: store.codeAPlain },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Student with no assigned code -> 403
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: new mongoose.Types.ObjectId().toString(),
          majorId: store.majorId.toString(),
          params: { sessionId: store.sessionA1.toString() },
          body: { ...baseBody, votingCode: store.codeAPlain },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/No voting code/i) });

    // Invalid code -> 403
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          params: { sessionId: store.sessionA1.toString() },
          body: { ...baseBody, votingCode: "ZZZZ-ZZZZ-ZZZZ" },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/Invalid voting code/i) });

    // Ownership mismatch (Student B tries Student A's code) -> 403
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentB.toString(),
          majorId: store.majorId.toString(),
          email: "studentb@uni.edu",
          params: { sessionId: store.sessionA1.toString() },
          body: { ...baseBody, votingCode: store.codeAPlain },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringMatching(/does not belong to your account/i),
    });

    // Valid submission succeeds (case-insensitive, spaces allowed)
    const okRes = mockRes();
    await submitBallot(
      mockUserReq("STUDENT", {
        userId: store.studentA.toString(),
        majorId: store.majorId.toString(),
        email: "studenta@uni.edu",
        params: { sessionId: store.sessionA1.toString() },
        body: { ...baseBody, votingCode: `  ${store.codeAPlain.toLowerCase()}  ` },
      }),
      okRes,
      noopNext,
    );
    expect(okRes.statusCode).toBe(201);
    expect(store.ballots).toHaveLength(1);
    expect(store.ballots[0]).not.toHaveProperty("voterId");
    expect(store.ballots[0]).not.toHaveProperty("email");
    expect(store.ballots[0]).not.toHaveProperty("votingCodeId");
    expect(store.ballots[0]).not.toHaveProperty("acceptedAt");

    // Reuse same code in same session -> 409
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          email: "studenta@uni.edu",
          params: { sessionId: store.sessionA1.toString() },
          body: { ...baseBody, votingCode: store.codeAPlain },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already been used/i) });

    // Reuse same code in another session of the SAME event round -> 409
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          email: "studenta@uni.edu",
          params: { sessionId: store.sessionA2.toString() },
          body: { ...baseBody, votingCode: store.codeAPlain },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Regenerated code hash on same VotingCode record mid-event STILL blocked -> 409
    const regenCode = generatePlainVotingCode().formatted;
    store.codes[0]!.codeHash = hashVotingCode(regenCode);
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          email: "studenta@uni.edu",
          params: { sessionId: store.sessionA1.toString() },
          body: { ...baseBody, votingCode: regenCode },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already been used/i) });

    // Even with a brand-new VotingCode document ID mid-event, same student STILL blocked -> 409
    store.codes[0]!._id = new mongoose.Types.ObjectId();
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          email: "studenta@uni.edu",
          params: { sessionId: store.sessionA1.toString() },
          body: { ...baseBody, votingCode: regenCode },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already voted/i) });

    // Different event (Event B) rejects Event A's OTP code -> 403
    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          email: "studenta@uni.edu",
          params: { sessionId: store.sessionB1.toString() },
          body: { ...baseBody, votingCode: regenCode },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/different voting event/i) });

    // Different event (Event B) -> ALLOWED independently with Student A's Event B code
    const eventBRes = mockRes();
    await submitBallot(
      mockUserReq("STUDENT", {
        userId: store.studentA.toString(),
        majorId: store.majorId.toString(),
        email: "studenta@uni.edu",
        params: { sessionId: store.sessionB1.toString() },
        body: { ...baseBody, votingCode: store.codeAEventBPlain },
      }),
      eventBRes,
      noopNext,
    );
    expect(eventBRes.statusCode).toBe(201);

    // Archive-reset new round (Event A round 2) -> ALLOWED independently
    const round2Res = mockRes();
    await submitBallot(
      mockUserReq("STUDENT", {
        userId: store.studentA.toString(),
        majorId: store.majorId.toString(),
        email: "studenta@uni.edu",
        params: { sessionId: store.sessionA_round2.toString() },
        body: { ...baseBody, votingCode: regenCode },
      }),
      round2Res,
      noopNext,
    );
    expect(round2Res.statusCode).toBe(201);
    expect(store.ballots).toHaveLength(3);
  });

  it("prevents concurrent double-voting via unique DB constraint semantics", async () => {
    const store = setupBallotStore();
    const baseBody = {
      kingContestantId: store.kingId.toString(),
      queenContestantId: store.queenId.toString(),
      votingCode: store.codeAPlain,
    };

    const attempts = Array.from({ length: 6 }, () =>
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          email: "studenta@uni.edu",
          params: { sessionId: store.sessionA1.toString() },
          body: baseBody,
        }),
        mockRes(),
        noopNext,
      ),
    );
    const results = await Promise.allSettled(attempts);
    const successes = results.filter((r) => r.status === "fulfilled");
    const failures = results.filter((r) => r.status === "rejected");
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(5);
    expect(store.usages).toHaveLength(1);
    expect(store.participations).toHaveLength(1);
    expect(store.ballots).toHaveLength(1);
  });

  it("rolls back code usage and participation when ballot insertion fails", async () => {
    const store = setupBallotStore();
    vi.spyOn(BallotModel, "create").mockRejectedValueOnce(new Error("Simulated ballot write error"));

    await expect(
      submitBallot(
        mockUserReq("STUDENT", {
          userId: store.studentA.toString(),
          majorId: store.majorId.toString(),
          email: "studenta@uni.edu",
          params: { sessionId: store.sessionA1.toString() },
          body: {
            kingContestantId: store.kingId.toString(),
            queenContestantId: store.queenId.toString(),
            votingCode: store.codeAPlain,
          },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toThrow("Simulated ballot write error");

    expect(store.usages).toHaveLength(0);
    expect(store.participations).toHaveLength(0);
    expect(store.ballots).toHaveLength(0);
  });

  it("blocks listVoterCandidates when student has no major in BY_MAJOR mode or session is not RUNNING", async () => {
    const sessId = new mongoose.Types.ObjectId();
    vi.spyOn(VotingSessionModel, "findById").mockReturnValueOnce(
      makeQuery({
        _id: sessId,
        electionMode: "BY_MAJOR",
        status: "RUNNING",
        deadlineAt: new Date(Date.now() + 60_000),
        candidateSnapshots: [],
      }) as never,
    );
    await expect(
      listVoterCandidates(
        mockUserReq("STUDENT", { majorId: null, params: { sessionId: sessId.toString() } }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    vi.spyOn(VotingSessionModel, "findById").mockReturnValueOnce(
      makeQuery({
        _id: sessId,
        electionMode: "BY_MAJOR",
        status: "PAUSED",
        deadlineAt: null,
        candidateSnapshots: [],
      }) as never,
    );
    await expect(
      listVoterCandidates(
        mockUserReq("STUDENT", { params: { sessionId: sessId.toString() } }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("allows STAFF voting in WHOLE mode without a student voting code", async () => {
    const store = setupBallotStore();
    const wholeSessionId = new mongoose.Types.ObjectId();
    const wholeEventId = new mongoose.Types.ObjectId();
    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      makeQuery({
        _id: wholeEventId,
        name: "Whole Event",
        status: "ACTIVE",
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 3600_000),
      }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      makeQuery({
        _id: wholeSessionId,
        eventId: wholeEventId,
        roundNumber: 1,
        electionMode: "WHOLE",
        status: "RUNNING",
        deadlineAt: new Date(Date.now() + 60_000),
        candidateSnapshots: [
          { contestantId: store.kingId, majorId: store.majorId, majorName: "CEIT", majorCode: "CEIT", category: "KING", bibNumber: "1", name: "King 1" },
          { contestantId: store.queenId, majorId: store.majorId, majorName: "CEIT", majorCode: "CEIT", category: "QUEEN", bibNumber: "1", name: "Queen 1" },
        ],
      }) as never,
    );
    const res = mockRes();
    await submitBallot(
      mockUserReq("STAFF", {
        majorId: null,
        email: "teacher@uni.edu",
        params: { sessionId: wholeSessionId.toString() },
        body: {
          kingContestantId: store.kingId.toString(),
          queenContestantId: store.queenId.toString(),
        },
      }),
      res,
      noopNext,
    );
    expect(res.statusCode).toBe(201);
    expect(store.usages).toHaveLength(0);
    expect(store.ballots).toHaveLength(1);
  });

  it("allows CSV-imported STAFF without email to vote in WHOLE mode", async () => {
    const store = setupBallotStore();
    const wholeSessionId = new mongoose.Types.ObjectId();
    const wholeEventId = new mongoose.Types.ObjectId();
    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      makeQuery({
        _id: wholeEventId,
        name: "Whole Event",
        status: "ACTIVE",
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 3600_000),
      }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      makeQuery({
        _id: wholeSessionId,
        eventId: wholeEventId,
        roundNumber: 1,
        electionMode: "WHOLE",
        status: "RUNNING",
        deadlineAt: new Date(Date.now() + 60_000),
        candidateSnapshots: [
          { contestantId: store.kingId, majorId: store.majorId, majorName: "CEIT", majorCode: "CEIT", category: "KING", bibNumber: "1", name: "King 1" },
          { contestantId: store.queenId, majorId: store.majorId, majorName: "CEIT", majorCode: "CEIT", category: "QUEEN", bibNumber: "1", name: "Queen 1" },
        ],
      }) as never,
    );
    const res = mockRes();
    await submitBallot(
      mockUserReq("STAFF", {
        majorId: null,
        email: null,
        params: { sessionId: wholeSessionId.toString() },
        body: {
          kingContestantId: store.kingId.toString(),
          queenContestantId: store.queenId.toString(),
        },
      }),
      res,
      noopNext,
    );
    expect(res.statusCode).toBe(201);
    expect(store.usages).toHaveLength(0);
    expect(store.ballots).toHaveLength(1);
  });

  it("allows STAFF from the selected event department to vote in BY_MAJOR mode and blocks other departments", async () => {
    const store = setupBallotStore();
    const majorSessionId = new mongoose.Types.ObjectId();
    const majorEventId = new mongoose.Types.ObjectId();
    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      makeQuery({
        _id: majorEventId,
        name: "CEIT Major Event",
        status: "ACTIVE",
        staffDepartment: "Computer Engineering and Information Technology",
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 3600_000),
      }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      makeQuery({
        _id: majorSessionId,
        eventId: majorEventId,
        roundNumber: 1,
        electionMode: "BY_MAJOR",
        status: "RUNNING",
        deadlineAt: new Date(Date.now() + 60_000),
        candidateSnapshots: [
          { contestantId: store.kingId, majorId: store.majorId, majorName: "CEIT", majorCode: "CEIT", category: "KING", bibNumber: "1", name: "King 1" },
          { contestantId: store.queenId, majorId: store.majorId, majorName: "CEIT", majorCode: "CEIT", category: "QUEEN", bibNumber: "1", name: "Queen 1" },
        ],
      }) as never,
    );

    await expect(
      submitBallot(
        mockUserReq("STAFF", {
          majorId: null,
          email: null,
          departmentName: "Civil Engineering",
          params: { sessionId: majorSessionId.toString() },
          body: {
            kingContestantId: store.kingId.toString(),
            queenContestantId: store.queenId.toString(),
          },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const res = mockRes();
    await submitBallot(
      mockUserReq("STAFF", {
        majorId: null,
        email: null,
        departmentName: "Computer Engineering and Information Technology",
        params: { sessionId: majorSessionId.toString() },
        body: {
          kingContestantId: store.kingId.toString(),
          queenContestantId: store.queenId.toString(),
        },
      }),
      res,
      noopNext,
    );
    expect(res.statusCode).toBe(201);
    expect(store.usages).toHaveLength(0);
    expect(store.ballots).toHaveLength(1);
  });

  it("returns dynamic event titles in listVoterSessions before and after start and respects staff eligibility", async () => {
    const majorEventUpcoming = new mongoose.Types.ObjectId();
    const majorEventRunning = new mongoose.Types.ObjectId();
    const wholeEventDraft = new mongoose.Types.ObjectId();
    const runningSessionId = new mongoose.Types.ObjectId();
    const draftSessionId = new mongoose.Types.ObjectId();

    const now = new Date();
    const eventsData = [
      {
        _id: majorEventUpcoming,
        name: "New Major Draft",
        description: null,
        electionMode: "BY_MAJOR",
        kingTitle: "Prince",
        queenTitle: null,
        staffDepartment: null,
        status: "DRAFT",
        currentRound: 1,
        startDate: null,
        endDate: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: majorEventRunning,
        name: "Major Prince Live",
        description: "Vote for your favorite Prince.",
        electionMode: "BY_MAJOR",
        kingTitle: "Prince",
        queenTitle: null,
        staffDepartment: "Civil Engineering",
        status: "ACTIVE",
        currentRound: 1,
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 3600_000),
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: wholeEventDraft,
        name: "University Gala 2026",
        description: "Overall university gala.",
        electionMode: "WHOLE",
        kingTitle: null,
        queenTitle: null,
        staffDepartment: null,
        status: "DRAFT",
        currentRound: 1,
        startDate: null,
        endDate: null,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const sessionsData = [
      {
        _id: runningSessionId,
        eventId: majorEventRunning,
        roundNumber: 1,
        name: "Major Prince Live",
        electionMode: "BY_MAJOR",
        status: "RUNNING",
        deadlineAt: new Date(Date.now() + 3600_000),
      },
      {
        _id: draftSessionId,
        eventId: wholeEventDraft,
        roundNumber: 1,
        name: "University Gala 2026",
        electionMode: "WHOLE",
        status: "READY",
        deadlineAt: null,
      },
    ];

    vi.spyOn(VotingEventModel, "find").mockReturnValue(makeQuery(eventsData) as never);
    vi.spyOn(VotingSessionModel, "find").mockReturnValue(makeQuery(sessionsData) as never);
    vi.spyOn(ParticipationModel, "find").mockReturnValue(makeQuery([]) as never);
    vi.spyOn(SystemSettingsModel, "findById").mockReturnValue(
      makeQuery({
        _id: "singleton",
        redAlertSoundEnabled: true,
        redAlertVolume: 70,
        redAlertFinalTenOnly: true,
      }) as never,
    );

    const staffRes = mockRes();
    await listVoterSessions(
      mockUserReq("STAFF", {
        majorId: null,
        departmentName: "CEIT",
      }),
      staffRes,
      noopNext,
    );
    expect(staffRes.statusCode).toBe(200);
    expect(staffRes.payload.sessions).toHaveLength(0);
    const staffEvents = staffRes.payload.events as Array<Record<string, unknown>>;
    expect(staffEvents).toHaveLength(2);
    expect(staffEvents[0]).toMatchObject({
      eventId: majorEventRunning.toString(),
      eventName: "Major Prince Live",
      sessionStatus: "RUNNING",
      eligible: false,
    });
    expect(staffEvents[1]).toMatchObject({
      eventId: wholeEventDraft.toString(),
      eventName: "University Gala 2026",
      sessionStatus: "READY",
      eligible: true,
    });

    const studentRes = mockRes();
    await listVoterSessions(mockUserReq("STUDENT"), studentRes, noopNext);
    expect(studentRes.statusCode).toBe(200);
    expect(studentRes.payload.sessions).toHaveLength(1);
    const studentEvents = studentRes.payload.events as Array<Record<string, unknown>>;
    expect(studentEvents[0]).toMatchObject({
      eventId: majorEventRunning.toString(),
      eventName: "Major Prince Live",
      eligible: true,
    });
  });

  it("allows voting for either a Boy or a Girl on a single-title BY_MAJOR event", async () => {
    const store = setupBallotStore();
    const singleSessionId = new mongoose.Types.ObjectId();
    const singleEventId = new mongoose.Types.ObjectId();
    const codeSingleA = generatePlainVotingCode().formatted;
    const codeSingleB = generatePlainVotingCode().formatted;
    store.codes.push(
      { _id: new mongoose.Types.ObjectId(), eventId: singleEventId, userId: store.studentA, codeHash: hashVotingCode(codeSingleA), status: "ACTIVE" },
      { _id: new mongoose.Types.ObjectId(), eventId: singleEventId, userId: store.studentB, codeHash: hashVotingCode(codeSingleB), status: "ACTIVE" },
    );

    vi.spyOn(VotingEventModel, "findById").mockReturnValue(
      makeQuery({
        _id: singleEventId,
        name: "Single Title Event",
        status: "ACTIVE",
        kingTitle: "Popular",
        queenTitle: null,
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 3600_000),
      }) as never,
    );
    vi.spyOn(VotingSessionModel, "findById").mockReturnValue(
      makeQuery({
        _id: singleSessionId,
        eventId: singleEventId,
        roundNumber: 1,
        electionMode: "BY_MAJOR",
        status: "RUNNING",
        deadlineAt: new Date(Date.now() + 60_000),
        candidateSnapshots: [
          { contestantId: store.kingId, majorId: store.majorId, majorName: "CEIT", majorCode: "CEIT", category: "KING", bibNumber: "1", name: "Boy 1" },
          { contestantId: store.queenId, majorId: store.majorId, majorName: "CEIT", majorCode: "CEIT", category: "QUEEN", bibNumber: "1", name: "Girl 1" },
        ],
      }) as never,
    );

    const girlRes = mockRes();
    await submitBallot(
      mockUserReq("STUDENT", {
        userId: store.studentA.toString(),
        majorId: store.majorId.toString(),
        email: "studenta@uni.edu",
        params: { sessionId: singleSessionId.toString() },
        body: {
          queenContestantId: store.queenId.toString(),
          votingCode: codeSingleA,
        },
      }),
      girlRes,
      noopNext,
    );
    expect(girlRes.statusCode).toBe(201);
    expect(store.ballots[0]).toMatchObject({
      kingContestantId: null,
      queenContestantId: store.queenId,
    });

    const boyRes = mockRes();
    await submitBallot(
      mockUserReq("STUDENT", {
        userId: store.studentB.toString(),
        majorId: store.majorId.toString(),
        email: "studentb@uni.edu",
        params: { sessionId: singleSessionId.toString() },
        body: {
          kingContestantId: store.kingId.toString(),
          votingCode: codeSingleB,
        },
      }),
      boyRes,
      noopNext,
    );
    expect(boyRes.statusCode).toBe(201);
    expect(store.ballots[1]).toMatchObject({
      kingContestantId: store.kingId,
      queenContestantId: null,
    });
  });
});

describe("HTTP route RBAC protection via Express app", () => {
  const app = createApp();

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    process.env.JWT_ISSUER = TEST_ENV.jwtIssuer;
    process.env.JWT_AUDIENCE = TEST_ENV.jwtAudience;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks unauthenticated and unauthorized users from code generation, roster import, and voting", async () => {
    const studentId = new mongoose.Types.ObjectId();
    const adminRwId = new mongoose.Types.ObjectId();
    const studentToken = await signTestToken(studentId.toString());
    const adminRwToken = await signTestToken(adminRwId.toString());
    const now = new Date();

    vi.spyOn(UserModel, "findById").mockImplementation((id: unknown) => {
      if (String(id) === studentId.toString()) {
        return makeQuery({
          _id: studentId,
          name: "Student",
          email: "student@uni.edu",
          emailVerified: true,
          rollNumber: "IV.CEIT-1",
          majorId: null,
          departmentName: null,
          position: null,
          role: "STUDENT",
          adminPermission: null,
          status: "ACTIVE",
          createdAt: now,
          updatedAt: now,
        }) as never;
      }
      if (String(id) === adminRwId.toString()) {
        return makeQuery({
          _id: adminRwId,
          name: "Committee Admin",
          email: "admin@uni.edu",
          emailVerified: true,
          rollNumber: null,
          majorId: null,
          departmentName: null,
          position: null,
          role: "ADMIN",
          adminPermission: "READ_WRITE",
          status: "ACTIVE",
          createdAt: now,
          updatedAt: now,
        }) as never;
      }
      return makeQuery(null) as never;
    });

    // Unauthenticated -> 401
    await request(app).post("/api/v1/admin/voting-codes/generate").expect(401);
    await request(app).post("/api/v1/admin/voting-codes/resend-emails").expect(401);
    await request(app).get("/api/v1/admin/voting-codes").expect(401);
    await request(app).get("/api/v1/admin/student-roster").expect(401);
    await request(app).get("/api/v1/admin/voting-history").expect(401);
    await request(app)
      .post(`/api/v1/unified/voter/sessions/${new mongoose.Types.ObjectId().toString()}/ballots`)
      .expect(401);

    // Student cannot generate, resend, or read voting codes, voting history, or roster -> 403
    await request(app)
      .post("/api/v1/admin/voting-codes/generate")
      .set("Authorization", `Bearer ${studentToken}`)
      .expect(403);
    await request(app)
      .post("/api/v1/admin/voting-codes/resend-emails")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({ userIds: [studentId.toString()] })
      .expect(403);
    await request(app)
      .get("/api/v1/admin/voting-codes")
      .set("Authorization", `Bearer ${studentToken}`)
      .expect(403);
    await request(app)
      .get("/api/v1/admin/voting-history")
      .set("Authorization", `Bearer ${studentToken}`)
      .expect(403);
    await request(app)
      .get("/api/v1/admin/student-roster")
      .set("Authorization", `Bearer ${studentToken}`)
      .expect(403);

    // Regular ADMIN (even READ_WRITE) cannot generate/resend voting codes or import student roster -> 403
    await request(app)
      .post("/api/v1/admin/voting-codes/generate")
      .set("Authorization", `Bearer ${adminRwToken}`)
      .expect(403);
    await request(app)
      .post("/api/v1/admin/voting-codes/resend-emails")
      .set("Authorization", `Bearer ${adminRwToken}`)
      .send({ userIds: [studentId.toString()] })
      .expect(403);
    await request(app)
      .post("/api/v1/admin/student-roster/import/confirm")
      .set("Authorization", `Bearer ${adminRwToken}`)
      .send({ batchId: "abc" })
      .expect(403);
    // Regular ADMIN cannot cast ballots -> 403
    await request(app)
      .post(`/api/v1/unified/voter/sessions/${new mongoose.Types.ObjectId().toString()}/ballots`)
      .set("Authorization", `Bearer ${adminRwToken}`)
      .send({ kingContestantId: "k", queenContestantId: "q" })
      .expect(403);

    // Registration rejects extra fields like role/status/studentRecordId -> 400
    await request(app)
      .post("/api/v1/auth/register")
      .send({
        email: "x@uni.edu",
        name: "Test User",
        roll_number: "IV.CEIT-1",
        major_id: new mongoose.Types.ObjectId().toString(),
        password: "password123",
        role: "SUPER_ADMIN",
      })
      .expect(400);

    void VotingEventModel;
  });
});
