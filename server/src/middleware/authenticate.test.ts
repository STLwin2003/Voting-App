import express from "express";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import request from "supertest";
import type { AuthEnvironment } from "../config/env.js";
import { createAuthenticate } from "./authenticate.js";
import { authorize } from "./authorize.js";
import type { AuthRepository, UserRecord } from "../modules/auth/auth.types.js";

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

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  const now = new Date();
  return {
    id: "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3",
    name: "Test User",
    majorId: "0dcf6b04-f963-4f52-91b1-85c4653b472d",
    rollNumber: "CS-1001",
    passwordHash: "not-returned",
    role: "STUDENT",
    status: "ACTIVE",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function repository(user: UserRecord | null): AuthRepository {
  return {
    findActiveMajor: async () => null,
    listActiveMajors: async () => [],
    findUserByRollNumber: async () => user,
    findUserById: async () => user,
    createStudent: async () => makeUser(),
    createSession: async () => undefined,
    rotateSession: async () => ({ kind: "missing" }),
    revokeSession: async () => undefined,
  };
}

async function token(
  secret = config.jwtAccessSecret,
  expiration: Date | string = "15m",
): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(makeUser().id)
    .setIssuer(config.jwtIssuer)
    .setAudience(config.jwtAudience)
    .setIssuedAt()
    .setExpirationTime(expiration)
    .sign(new TextEncoder().encode(secret));
}

function protectedApp(user: UserRecord | null) {
  const app = express();
  app.get(
    "/me",
    createAuthenticate(repository(user), () => config),
    (_request, response) => response.json({ success: true }),
  );
  app.get(
    "/admin",
    createAuthenticate(repository(user), () => config),
    authorize("ADMIN", "SUPER_ADMIN"),
    (_request, response) => response.json({ success: true }),
  );
  return app;
}

describe("access-token authentication", () => {
  it("rejects invalid and expired JWTs", async () => {
    const app = protectedApp(makeUser());
    const invalid = await request(app)
      .get("/me")
      .set("Authorization", "Bearer not-a-jwt");
    const expired = await request(app)
      .get("/me")
      .set(
        "Authorization",
        `Bearer ${await token(config.jwtAccessSecret, new Date(Date.now() - 1_000))}`,
      );

    expect(invalid.status).toBe(401);
    expect(expired.status).toBe(401);
  });

  it("rejects suspended users and authorizes roles from the database record", async () => {
    const suspended = await request(protectedApp(makeUser({ status: "SUSPENDED" })))
      .get("/me")
      .set("Authorization", `Bearer ${await token()}`);
    const studentOnAdminRoute = await request(protectedApp(makeUser()))
      .get("/admin")
      .set("Authorization", `Bearer ${await token()}`);
    const admin = await request(
      protectedApp(makeUser({ role: "ADMIN" })),
    )
      .get("/admin")
      .set("Authorization", `Bearer ${await token()}`);

    expect(suspended.status).toBe(401);
    expect(studentOnAdminRoute.status).toBe(403);
    expect(admin.status).toBe(200);
  });
});
