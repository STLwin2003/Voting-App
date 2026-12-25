import mongoose from "mongoose";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ActivityLogModel,
  AuthSessionModel,
  MajorModel,
  ParticipationModel,
  StudentRecordModel,
  UserModel,
  VotingCodeModel,
  VotingCodeUsageModel,
  VotingSessionModel,
} from "../models/index.js";
import {
  createUser,
  deleteUser,
  getUser,
  listUsers,
  resetUserPassword,
  updateUser,
} from "./user.controller.js";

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

function mockReq(
  role: "SUPER_ADMIN" | "ADMIN" = "SUPER_ADMIN",
  overrides: Partial<Request> = {},
): Request {
  return {
    params: {},
    query: {},
    body: {},
    mongoUser: {
      id: new mongoose.Types.ObjectId().toString(),
      name: role === "SUPER_ADMIN" ? "Chief Admin" : "Observer Admin",
      email: null,
      emailVerified: false,
      rollNumber: null,
      majorId: null,
      departmentName: null,
      position: null,
      role,
      adminPermission: role === "ADMIN" ? "READ" : null,
      displayRole: role,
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

function sortLeanResult<T>(value: T) {
  const sort = vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(value) });
  return {
    select: vi.fn().mockReturnValue({ sort }),
    sort,
  };
}

describe("admin account CRUD endpoints", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("filters comma-separated admin roles and adminPermission in listUsers, and blocks non-SUPER_ADMIN", async () => {
    const now = new Date();
    const saId = new mongoose.Types.ObjectId();
    const roId = new mongoose.Types.ObjectId();
    const rwId = new mongoose.Types.ObjectId();
    const stId = new mongoose.Types.ObjectId();

    const users = [
      { _id: saId, name: "Super", email: null, emailVerified: false, rollNumber: null, majorId: null, departmentName: null, position: null, role: "SUPER_ADMIN", adminPermission: null, status: "ACTIVE", createdAt: now, updatedAt: now },
      { _id: roId, name: "Observer", email: "obs@uni.edu", emailVerified: false, rollNumber: null, majorId: null, departmentName: null, position: null, role: "ADMIN", adminPermission: "READ", status: "ACTIVE", createdAt: now, updatedAt: now },
      { _id: rwId, name: "Committee", email: "com@uni.edu", emailVerified: false, rollNumber: null, majorId: null, departmentName: null, position: null, role: "ADMIN", adminPermission: "READ_WRITE", status: "SUSPENDED", createdAt: now, updatedAt: now },
      { _id: stId, name: "Student", email: "st@uni.edu", emailVerified: true, rollNumber: "V.IT-1", majorId: null, departmentName: null, position: null, role: "STUDENT", adminPermission: null, status: "ACTIVE", createdAt: now, updatedAt: now },
    ];

    vi.spyOn(UserModel, "find").mockImplementation((filter?: Record<string, unknown>) => {
      const filtered = users.filter((u) => {
        if (filter?.role && typeof filter.role === "string" && u.role !== filter.role) return false;
        if (
          filter?.role &&
          typeof filter.role === "object" &&
          "$in" in filter.role &&
          Array.isArray(filter.role.$in) &&
          !filter.role.$in.includes(u.role)
        ) {
          return false;
        }
        if (filter?.adminPermission && u.adminPermission !== filter.adminPermission) return false;
        if (filter?.status && u.status !== filter.status) return false;
        return true;
      });
      return sortLeanResult(filtered) as never;
    });
    vi.spyOn(MajorModel, "find").mockReturnValue(leanResult([]) as never);
    vi.spyOn(VotingSessionModel, "findOne").mockReturnValue(sortLeanResult(null) as never);
    vi.spyOn(VotingCodeModel, "find").mockReturnValue(leanResult([]) as never);

    const allAdminsRes = mockRes();
    await listUsers(
      mockReq("SUPER_ADMIN", { query: { role: "ADMIN,SUPER_ADMIN" } }),
      allAdminsRes,
      noopNext,
    );
    expect((allAdminsRes.payload.users as Array<{ name: string }>).map((u) => u.name)).toEqual([
      "Super",
      "Observer",
      "Committee",
    ]);

    const rwRes = mockRes();
    await listUsers(
      mockReq("SUPER_ADMIN", { query: { role: "ADMIN,SUPER_ADMIN", adminPermission: "READ_WRITE" } }),
      rwRes,
      noopNext,
    );
    expect((rwRes.payload.users as Array<{ name: string }>).map((u) => u.name)).toEqual([
      "Committee",
    ]);

    await expect(
      listUsers(mockReq("ADMIN", { query: { role: "ADMIN,SUPER_ADMIN" } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      listUsers(mockReq("SUPER_ADMIN", { query: { role: "UNKNOWN" } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      listUsers(mockReq("SUPER_ADMIN", { query: { adminPermission: "INVALID" } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("supports getUser for SUPER_ADMIN and guards non-voter reads for regular ADMIN", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const now = new Date();
    const adminUser = {
      _id: adminId,
      name: "Committee Admin",
      email: "admin@uni.edu",
      emailVerified: false,
      rollNumber: null,
      majorId: null,
      departmentName: null,
      position: null,
      role: "ADMIN",
      adminPermission: "READ_WRITE",
      status: "ACTIVE",
      createdAt: now,
      updatedAt: now,
    };

    await expect(
      getUser(mockReq("SUPER_ADMIN", { params: { id: "bad-id" } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 400 });

    vi.spyOn(UserModel, "findById").mockReturnValue(leanResult(null) as never);
    await expect(
      getUser(mockReq("SUPER_ADMIN", { params: { id: adminId.toString() } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 404 });

    vi.spyOn(UserModel, "findById").mockReturnValue(leanResult(adminUser) as never);
    await expect(
      getUser(mockReq("ADMIN", { params: { id: adminId.toString() } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 403 });

    const res = mockRes();
    await getUser(mockReq("SUPER_ADMIN", { params: { id: adminId.toString() } }), res, noopNext);
    expect(res.statusCode).toBe(200);
    expect(res.payload.user).toMatchObject({
      id: adminId.toString(),
      name: "Committee Admin",
      role: "ADMIN",
      adminPermission: "READ_WRITE",
    });
  });

  it("normalizes whitespace on createUser and rejects duplicate admin names", async () => {
    const createdId = new mongoose.Types.ObjectId();
    const now = new Date();

    vi.spyOn(UserModel, "exists").mockResolvedValueOnce({ _id: new mongoose.Types.ObjectId() } as never);
    await expect(
      createUser(
        mockReq("SUPER_ADMIN", {
          body: {
            role: "ADMIN",
            name: "U   Thura Aung",
            password: "strong-password-123",
            adminPermission: "READ",
          },
        }),
        mockRes(),
        noopNext,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    vi.spyOn(UserModel, "exists").mockResolvedValueOnce(null);
    const createSpy = vi.spyOn(UserModel, "create").mockResolvedValue({
      toObject: () => ({
        _id: createdId,
        name: "U Thura Aung",
        normalizedAdminName: "u thura aung",
        email: "thura@uni.edu",
        emailVerified: false,
        rollNumber: null,
        majorId: null,
        departmentName: null,
        position: null,
        role: "ADMIN",
        adminPermission: "READ_WRITE",
        status: "ACTIVE",
        createdAt: now,
        updatedAt: now,
      }),
    } as never);
    const logSpy = vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const res = mockRes();
    await createUser(
      mockReq("SUPER_ADMIN", {
        body: {
          role: "ADMIN",
          name: "  U   Thura   Aung ",
          email: "Thura@Uni.edu",
          password: "strong-password-123",
          adminPermission: "READ_WRITE",
        },
      }),
      res,
      noopNext,
    );
    expect(res.statusCode).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "U Thura Aung",
        normalizedAdminName: "u thura aung",
        email: "thura@uni.edu",
        adminPermission: "READ_WRITE",
      }),
    );
    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ kind: "USER_CREATED" }));
  });

  it("updates admin account, revokes sessions on suspend, and rejects SUPER_ADMIN status/role/permission mutations", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const superId = new mongoose.Types.ObjectId();
    const now = new Date();

    const adminDoc = {
      _id: adminId,
      name: "Observer One",
      normalizedAdminName: "observer one",
      email: null as string | null,
      emailVerified: false,
      rollNumber: null,
      majorId: null,
      departmentName: null,
      position: null,
      role: "ADMIN" as const,
      adminPermission: "READ" as "READ" | "READ_WRITE" | null,
      status: "ACTIVE" as "ACTIVE" | "PENDING" | "SUSPENDED",
      createdAt: now,
      updatedAt: now,
      save: vi.fn().mockResolvedValue(undefined),
      toObject() {
        return { ...this };
      },
    };

    vi.spyOn(UserModel, "findById").mockResolvedValue(adminDoc as never);
    vi.spyOn(UserModel, "exists").mockResolvedValue(null);
    const revokeSpy = vi.spyOn(AuthSessionModel, "updateMany").mockResolvedValue({} as never);
    const logSpy = vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const res = mockRes();
    await updateUser(
      mockReq("SUPER_ADMIN", {
        params: { id: adminId.toString() },
        body: {
          name: "Committee   One",
          email: "committee@uni.edu",
          adminPermission: "READ_WRITE",
          status: "SUSPENDED",
        },
      }),
      res,
      noopNext,
    );

    expect(res.statusCode).toBe(200);
    expect(adminDoc.name).toBe("Committee One");
    expect(adminDoc.email).toBe("committee@uni.edu");
    expect(adminDoc.adminPermission).toBe("READ_WRITE");
    expect(adminDoc.status).toBe("SUSPENDED");
    expect(revokeSpy).toHaveBeenCalledWith(
      { userId: adminId, revokedAt: null },
      { $set: { revokedAt: expect.any(Date) } },
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "USER_UPDATED",
        subtitle: "Committee One (Super Admin · Suspended)",
      }),
    );

    const superDoc = {
      ...adminDoc,
      _id: superId,
      name: "Chief Admin",
      role: "SUPER_ADMIN" as const,
      adminPermission: null,
      status: "ACTIVE" as const,
    };
    const superReqBase = mockReq("SUPER_ADMIN", { params: { id: superId.toString() } });
    superReqBase.mongoUser!.id = superId.toString();
    vi.spyOn(UserModel, "findById").mockResolvedValue(superDoc as never);

    await expect(
      updateUser({ ...superReqBase, body: { status: "SUSPENDED" } } as Request, mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      updateUser({ ...superReqBase, body: { role: "ADMIN" } } as Request, mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      updateUser({ ...superReqBase, body: { adminPermission: "READ" } } as Request, mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("resets admin password, deletes admin account with session cleanup, and logs activity", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const now = new Date();
    const adminDoc = {
      _id: adminId,
      name: "Temp Admin",
      email: null,
      role: "ADMIN" as const,
      passwordHash: "old-hash",
      status: "ACTIVE" as const,
      createdAt: now,
      updatedAt: now,
      save: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(UserModel, "findById").mockResolvedValue(adminDoc as never);
    const revokeSpy = vi.spyOn(AuthSessionModel, "updateMany").mockResolvedValue({} as never);
    const logSpy = vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const resetRes = mockRes();
    await resetUserPassword(
      mockReq("SUPER_ADMIN", {
        params: { id: adminId.toString() },
        body: { password: "new-strong-password-123" },
      }),
      resetRes,
      noopNext,
    );
    expect(resetRes.statusCode).toBe(200);
    expect(adminDoc.passwordHash).not.toBe("old-hash");
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ kind: "USER_PASSWORD_RESET" }));

    vi.spyOn(UserModel, "findById").mockReturnValue(leanResult(adminDoc) as never);
    vi.spyOn(ParticipationModel, "exists").mockResolvedValue(null);
    vi.spyOn(VotingCodeUsageModel, "exists").mockResolvedValue(null);
    const delSessionsSpy = vi.spyOn(AuthSessionModel, "deleteMany").mockResolvedValue({} as never);
    vi.spyOn(VotingCodeModel, "deleteMany").mockResolvedValue({} as never);
    vi.spyOn(StudentRecordModel, "updateMany").mockResolvedValue({} as never);
    const delUserSpy = vi.spyOn(UserModel, "findByIdAndDelete").mockResolvedValue(adminDoc as never);

    const delRes = mockRes();
    await deleteUser(
      mockReq("SUPER_ADMIN", { params: { id: adminId.toString() } }),
      delRes,
      noopNext,
    );
    expect(delRes.statusCode).toBe(200);
    expect(delSessionsSpy).toHaveBeenCalledWith({ userId: adminId });
    expect(delUserSpy).toHaveBeenCalledWith(adminId);
    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ kind: "USER_DELETED" }));

    vi.spyOn(UserModel, "findById").mockReturnValue(
      leanResult({ ...adminDoc, role: "SUPER_ADMIN" }) as never,
    );
    await expect(
      deleteUser(mockReq("SUPER_ADMIN", { params: { id: adminId.toString() } }), mockRes(), noopNext),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("filters students by year prefix extracted from rollNumber in listUsers", async () => {
    const now = new Date();
    const users = [
      { _id: new mongoose.Types.ObjectId(), name: "Year 4 CEIT", email: "y4@uni.edu", emailVerified: true, rollNumber: "IV.CEIT-1", majorId: null, departmentName: null, position: null, role: "STUDENT", adminPermission: null, status: "ACTIVE", createdAt: now, updatedAt: now },
      { _id: new mongoose.Types.ObjectId(), name: "Year 5 IT", email: "y5@uni.edu", emailVerified: true, rollNumber: "V.IT-3", majorId: null, departmentName: null, position: null, role: "STUDENT", adminPermission: null, status: "ACTIVE", createdAt: now, updatedAt: now },
      { _id: new mongoose.Types.ObjectId(), name: "No Year", email: "ny@uni.edu", emailVerified: true, rollNumber: "2026-001", majorId: null, departmentName: null, position: null, role: "STUDENT", adminPermission: null, status: "ACTIVE", createdAt: now, updatedAt: now },
    ];

    vi.spyOn(UserModel, "find").mockReturnValue(sortLeanResult(users) as never);
    vi.spyOn(MajorModel, "find").mockReturnValue(leanResult([]) as never);
    vi.spyOn(VotingSessionModel, "findOne").mockReturnValue(sortLeanResult(null) as never);
    vi.spyOn(VotingCodeModel, "find").mockReturnValue(leanResult([]) as never);

    const ivRes = mockRes();
    await listUsers(
      mockReq("SUPER_ADMIN", { query: { role: "STUDENT", year: "iv" } }),
      ivRes,
      noopNext,
    );
    expect((ivRes.payload.users as Array<{ name: string }>).map((u) => u.name)).toEqual([
      "Year 4 CEIT",
    ]);

    const unknownRes = mockRes();
    await listUsers(
      mockReq("SUPER_ADMIN", { query: { role: "STUDENT", year: "UNKNOWN" } }),
      unknownRes,
      noopNext,
    );
    expect((unknownRes.payload.users as Array<{ name: string }>).map((u) => u.name)).toEqual([
      "No Year",
    ]);
  });

  it("promotes an ADMIN account to role SUPER_ADMIN with adminPermission cleared", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const now = new Date();
    const adminDoc = {
      _id: adminId,
      name: "Promoted Admin",
      normalizedAdminName: "promoted admin",
      email: null as string | null,
      emailVerified: false,
      rollNumber: null,
      majorId: null,
      departmentName: null,
      position: null,
      role: "ADMIN" as "ADMIN" | "SUPER_ADMIN",
      adminPermission: "READ" as "READ" | "READ_WRITE" | null,
      status: "ACTIVE" as const,
      createdAt: now,
      updatedAt: now,
      save: vi.fn().mockResolvedValue(undefined),
      toObject() {
        return { ...this };
      },
    };
    vi.spyOn(UserModel, "findById").mockResolvedValue(adminDoc as never);
    vi.spyOn(UserModel, "exists").mockResolvedValue(null);
    vi.spyOn(ActivityLogModel, "create").mockResolvedValue({} as never);

    const res = mockRes();
    await updateUser(
      mockReq("SUPER_ADMIN", {
        params: { id: adminId.toString() },
        body: { role: "SUPER_ADMIN", adminPermission: null, status: "ACTIVE" },
      }),
      res,
      noopNext,
    );

    expect(res.statusCode).toBe(200);
    expect(adminDoc.role).toBe("SUPER_ADMIN");
    expect(adminDoc.adminPermission).toBeNull();
  });
});
