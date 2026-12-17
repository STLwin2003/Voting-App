import { SignJWT } from "jose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { AuthEnvironment } from "../../config/env.js";
import { createApp } from "../../app.js";
import type { AuthRepository, UserRecord } from "../auth/auth.types.js";
import type {
  MajorInput,
  MajorListQuery,
} from "./majors.schemas.js";
import type {
  MajorManagementRepository,
  MajorRecord,
} from "./majors.repository.js";

const config: AuthEnvironment = {
  jwtAccessSecret: "r4nd0m-secret-value-that-is-at-least-32-chars",
  jwtIssuer: "campus-crown-api",
  jwtAudience: "campus-crown-client",
  accessTokenTtl: "15m",
  refreshTokenTtl: "30d",
  cookieName: "voting_refresh_token",
  cookieSameSite: "lax",
  cookieSecure: false,
};

const now = new Date("2026-04-01T12:00:00.000Z");
const activeId = "0dcf6b04-f963-4f52-91b1-85c4653b472d";

function seedRecords(): MajorRecord[] {
  return [
    {
      id: activeId,
      name: "Computer Science",
      code: "CS",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "4cb3957a-f8ee-4dd9-ae82-9f982cf6cd8d",
      name: "Biology",
      code: "BIO",
      isActive: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function user(role: UserRecord["role"]): UserRecord {
  return {
    id: "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3",
    name: "Test User",
    majorId: activeId,
    rollNumber: "CS-1001",
    passwordHash: "argon2id$test-only",
    role,
    status: "ACTIVE",
    createdAt: now,
    updatedAt: now,
  };
}

function makeAuthRepository(role: UserRecord["role"], records: MajorRecord[]): AuthRepository {
  const authUser = user(role);
  return {
    findActiveMajor: async () => ({ id: authUser.majorId, name: "Computer Science" }),
    listActiveMajors: async () => records
      .filter((major) => major.isActive)
      .map(({ id, name, code }) => ({ id, name, code })),
    findUserByRollNumber: async () => authUser,
    findUserById: async () => authUser,
    createStudent: async () => authUser,
    createSession: async () => undefined,
    rotateSession: async () => ({ kind: "missing" }),
    revokeSession: async () => undefined,
  };
}

function makeMajorRepository(records: MajorRecord[]): MajorManagementRepository {
  return {
    async list(query: MajorListQuery) {
      const search = query.search.toLowerCase();
      const matching = records.filter((major) => {
        const matchesStatus =
          query.status === "all" ||
          (query.status === "active" && major.isActive) ||
          (query.status === "inactive" && !major.isActive);
        const matchesSearch =
          !search ||
          major.name.toLowerCase().includes(search) ||
          major.code.toLowerCase().includes(search);
        return matchesStatus && matchesSearch;
      });
      const offset = (query.page - 1) * query.page_size;
      return {
        majors: matching.slice(offset, offset + query.page_size),
        total: matching.length,
      };
    },
    async create(input: MajorInput) {
      if (records.some((major) => major.name === input.name || major.code === input.code)) {
        throw Object.assign(new Error("unique violation"), { code: "23505" });
      }
      const major = {
        id: "ba94bd72-9b96-44cb-8a8a-5e55f3880346",
        ...input,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      records.push(major);
      return major;
    },
    async update(id, input) {
      const major = records.find((entry) => entry.id === id);
      if (!major) return null;
      if (
        records.some(
          (entry) => entry.id !== id && (entry.name === input.name || entry.code === input.code),
        )
      ) {
        throw Object.assign(new Error("unique violation"), { code: "23505" });
      }
      Object.assign(major, input, { updatedAt: new Date() });
      return major;
    },
    async setActive(id, isActive) {
      const major = records.find((entry) => entry.id === id);
      if (!major) return null;
      Object.assign(major, { isActive, updatedAt: new Date() });
      return major;
    },
  };
}

async function token(role: UserRecord["role"]): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user(role).id)
    .setIssuer(config.jwtIssuer)
    .setAudience(config.jwtAudience)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(new TextEncoder().encode(config.jwtAccessSecret));
}

function appFor(role: UserRecord["role"]) {
  const records = seedRecords();
  return createApp({
    auth: { repository: makeAuthRepository(role, records), getConfig: () => config },
    majors: { repository: makeMajorRepository(records) },
  });
}

describe("major management API", () => {
  it("keeps the existing public majors endpoint active-only", async () => {
    const response = await request(appFor("STUDENT")).get("/api/v1/majors");
    expect(response.status).toBe(200);
    expect(response.body.majors).toEqual([
      { id: activeId, name: "Computer Science", code: "CS" },
    ]);
  });

  it("requires an authenticated administrator for management endpoints", async () => {
    const noToken = await request(appFor("ADMIN")).get("/api/v1/majors/manage");
    const student = await request(appFor("STUDENT"))
      .post("/api/v1/majors")
      .set("Authorization", `Bearer ${await token("STUDENT")}`)
      .send({ name: "Mathematics", code: "MATH" });
    const studentAuthorization = `Bearer ${await token("STUDENT")}`;
    const studentUpdate = await request(appFor("STUDENT"))
      .patch(`/api/v1/majors/${activeId}`)
      .set("Authorization", studentAuthorization)
      .send({ name: "Updated name", code: "UPDATED" });
    const studentStatus = await request(appFor("STUDENT"))
      .patch(`/api/v1/majors/${activeId}/status`)
      .set("Authorization", studentAuthorization)
      .send({ is_active: false });
    const admin = await request(appFor("ADMIN"))
      .get("/api/v1/majors/manage")
      .set("Authorization", `Bearer ${await token("ADMIN")}`);

    expect(noToken.status).toBe(401);
    expect(student.status).toBe(403);
    expect(studentUpdate.status).toBe(403);
    expect(studentStatus.status).toBe(403);
    expect(admin.status).toBe(200);
  });

  it("lists active and inactive majors with search, status filters, and pagination", async () => {
    const app = appFor("SUPER_ADMIN");
    const authorization = `Bearer ${await token("SUPER_ADMIN")}`;
    const page = await request(app)
      .get("/api/v1/majors/manage?page=1&page_size=1")
      .set("Authorization", authorization);
    const inactive = await request(app)
      .get("/api/v1/majors/manage?status=inactive&search=bio")
      .set("Authorization", authorization);

    expect(page.body.majors).toHaveLength(1);
    expect(page.body.pagination).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
    expect(inactive.body.majors).toMatchObject([{ name: "Biology", isActive: false }]);
    expect(inactive.body.pagination.total).toBe(1);
  });

  it("validates inputs, normalizes values, and maps duplicate constraints to conflict", async () => {
    const app = appFor("ADMIN");
    const authorization = `Bearer ${await token("ADMIN")}`;
    const invalid = await request(app)
      .post("/api/v1/majors")
      .set("Authorization", authorization)
      .send({ name: "  ", code: "bad code" });
    const created = await request(app)
      .post("/api/v1/majors")
      .set("Authorization", authorization)
      .send({ name: "  Applied   Mathematics ", code: " app-math " });
    const duplicate = await request(app)
      .post("/api/v1/majors")
      .set("Authorization", authorization)
      .send({ name: "Biology", code: "NEW" });

    expect(invalid.status).toBe(400);
    expect(created.status).toBe(201);
    expect(created.body.major).toMatchObject({ name: "Applied Mathematics", code: "APP-MATH", isActive: true });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe("A major with this name or code already exists");
  });

  it("updates majors and changes status without removing historical records", async () => {
    const app = appFor("ADMIN");
    const authorization = `Bearer ${await token("ADMIN")}`;
    const id = activeId;
    const updated = await request(app)
      .patch(`/api/v1/majors/${id}`)
      .set("Authorization", authorization)
      .send({ name: "Computing", code: "COMP" });
    const deactivated = await request(app)
      .patch(`/api/v1/majors/${id}/status`)
      .set("Authorization", authorization)
      .send({ is_active: false });
    const publicList = await request(app).get("/api/v1/majors");
    const activated = await request(app)
      .patch(`/api/v1/majors/${id}/status`)
      .set("Authorization", authorization)
      .send({ is_active: true });
    const activePublicList = await request(app).get("/api/v1/majors");
    const adminList = await request(app)
      .get("/api/v1/majors/manage")
      .set("Authorization", authorization);

    expect(updated.status).toBe(200);
    expect(updated.body.major).toMatchObject({ name: "Computing", code: "COMP" });
    expect(deactivated.status).toBe(200);
    expect(activated.status).toBe(200);
    expect(publicList.body.majors).toEqual([]);
    expect(activePublicList.body.majors).toContainEqual(
      expect.objectContaining({ id, name: "Computing", code: "COMP" }),
    );
    expect(adminList.body.majors).toHaveLength(2);
  });

  it("rejects invalid IDs and reports missing majors safely", async () => {
    const app = appFor("ADMIN");
    const authorization = `Bearer ${await token("ADMIN")}`;
    const invalid = await request(app)
      .patch("/api/v1/majors/not-a-uuid")
      .set("Authorization", authorization)
      .send({ name: "New name", code: "NEW" });
    const missing = await request(app)
      .patch("/api/v1/majors/00000000-0000-4000-8000-000000000000")
      .set("Authorization", authorization)
      .send({ name: "New name", code: "NEW" });

    expect(invalid.status).toBe(400);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ success: false, message: "Major not found" });
  });
});
