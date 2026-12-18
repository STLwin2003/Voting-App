import { SignJWT } from "jose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { AuthEnvironment } from "../../config/env.js";
import { createApp } from "../../app.js";
import type { AuthRepository, UserRecord } from "../auth/auth.types.js";
import type { SessionRepository } from "./sessions.repository.js";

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
const userId = "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3";
const eventId = "04cf41cb-eef5-4260-8f36-df4c44772c59";

function user(role: UserRecord["role"]): UserRecord {
  const now = new Date();
  return {
    id: userId,
    name: "Test User",
    majorId: eventId,
    rollNumber: "CS-1001",
    passwordHash: "argon2id$test-only",
    role,
    status: "ACTIVE",
    createdAt: now,
    updatedAt: now,
  };
}

function authRepository(role: UserRecord["role"]): AuthRepository {
  const authUser = user(role);
  return {
    findActiveMajor: async () => ({ id: eventId, name: "Computer Science", code: "CS" }),
    listActiveMajors: async () => [],
    findUserByRollNumber: async () => authUser,
    findUserById: async () => authUser,
    createStudent: async () => authUser,
    createSession: async () => undefined,
    rotateSession: async () => ({ kind: "missing" }),
    revokeSession: async () => undefined,
  };
}

function fixture(role: UserRecord["role"]) {
  const repository: SessionRepository = {
    listEvents: async () => [{ id: eventId, name: "Election", status: "DRAFT" }],
    list: async () => ({ sessions: [], total: 0 }),
    get: async () => undefined,
    create: async () => { throw new Error("not expected"); },
    update: async () => { throw new Error("not expected"); },
    transition: async () => { throw new Error("not expected"); },
  };
  return createApp({
    auth: { repository: authRepository(role), getConfig: () => config },
    sessions: { repository },
  });
}

async function token(): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(config.jwtIssuer)
    .setAudience(config.jwtAudience)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(new TextEncoder().encode(config.jwtAccessSecret));
}

describe("voting session API authorization and validation", () => {
  it("rejects unauthenticated and STUDENT session access", async () => {
    const unauthenticated = await request(fixture("ADMIN")).get("/api/v1/sessions");
    const student = await request(fixture("STUDENT"))
      .get("/api/v1/sessions")
      .set("Authorization", `Bearer ${await token()}`);

    expect(unauthenticated.status).toBe(401);
    expect(student.status).toBe(403);
  });

  it("allows ADMIN and SUPER_ADMIN to reach session routes and validates duration", async () => {
    const authorization = `Bearer ${await token()}`;
    const adminEvents = await request(fixture("ADMIN"))
      .get("/api/v1/sessions/events")
      .set("Authorization", authorization);
    const superAdminList = await request(fixture("SUPER_ADMIN"))
      .get("/api/v1/sessions")
      .set("Authorization", authorization);
    const invalidCreate = await request(fixture("ADMIN"))
      .post("/api/v1/sessions")
      .set("Authorization", authorization)
      .send({ eventId, name: "Round One", type: "ROUND_1", durationSeconds: 0 });

    expect(adminEvents.status).toBe(200);
    expect(superAdminList.status).toBe(200);
    expect(invalidCreate.status).toBe(400);
  });
});
