import { describe, expect, it } from "vitest";
import request from "supertest";
import type { AuthEnvironment } from "../../config/env.js";
import { createApp } from "../../app.js";
import { AuthService } from "./auth.service.js";
import type { AuthRepository, UserRecord } from "./auth.types.js";

const config: AuthEnvironment = {
  jwtAccessSecret: "r4nd0m-secret-value-that-is-at-least-32-chars",
  jwtIssuer: "campus-crown-api",
  jwtAudience: "campus-crown-client",
  accessTokenTtl: "15m",
  refreshTokenTtl: "30d",
  cookieName: "voting_refresh_token",
  cookieSameSite: "lax",
  cookieSecure: true,
};

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  const now = new Date();
  return {
    id: "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3",
    name: "Test Student",
    majorId: "0dcf6b04-f963-4f52-91b1-85c4653b472d",
    rollNumber: "CS-1001",
    passwordHash: "argon2id$mocked",
    role: "STUDENT",
    status: "ACTIVE",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeRepository(
  overrides: Partial<AuthRepository> = {},
): AuthRepository {
  return {
    findActiveMajor: async (id) => ({ id, name: "Computer Science" }),
    listActiveMajors: async () => [
      { id: makeUser().majorId, name: "Computer Science", code: "CS" },
    ],
    findUserByRollNumber: async () => makeUser(),
    findUserById: async () => makeUser(),
    createStudent: async (input) =>
      makeUser({ ...input, role: "STUDENT", status: "ACTIVE" }),
    createSession: async () => undefined,
    rotateSession: async () => ({ kind: "rotated", user: makeUser() }),
    revokeSession: async () => undefined,
    ...overrides,
  };
}

function service(repository: AuthRepository): AuthService {
  return new AuthService({
    repository,
    getConfig: () => config,
    hashPassword: async () => "argon2id$stored-hash",
    verifyPassword: async () => true,
    createRefreshToken: () => "refresh-token-for-tests",
  });
}

function appWithAuth(repository: AuthRepository, authService = service(repository)) {
  return createApp({
    auth: {
      repository,
      service: authService,
      getConfig: () => config,
    },
  });
}

describe("authentication routes", () => {
  it("registers students without exposing password hashes", async () => {
    const app = appWithAuth(makeRepository());
    const response = await request(app).post("/api/v1/auth/register").send({
      name: "Test Student",
      major_id: makeUser().majorId,
      roll_number: "cs-1001",
      password: "a-strong-test-passphrase",
    });

    expect(response.status).toBe(201);
    expect(response.body.user).toMatchObject({ role: "STUDENT", status: "ACTIVE" });
    expect(response.body.user).not.toHaveProperty("passwordHash");
  });

  it("rejects role and status supplied to public registration", async () => {
    const app = appWithAuth(makeRepository());
    const response = await request(app).post("/api/v1/auth/register").send({
      name: "Test Student",
      major_id: makeUser().majorId,
      roll_number: "cs-1001",
      password: "a-strong-test-passphrase",
      role: "ADMIN",
      status: "ACTIVE",
    });

    expect(response.status).toBe(400);
  });

  it("sets a Secure HttpOnly refresh cookie and keeps its value out of JSON", async () => {
    const app = appWithAuth(makeRepository());
    const response = await request(app)
      .post("/api/v1/auth/login")
      .send({ roll_number: "cs-1001", password: "passphrase" });
    const cookies = response.headers["set-cookie"];
    const cookie = Array.isArray(cookies) ? cookies[0] : cookies;

    expect(response.status).toBe(200);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/api/v1/auth");
    expect(response.body).not.toHaveProperty("refreshToken");
    expect(JSON.stringify(response.body)).not.toContain("refresh-token-for-tests");
  });

  it("rejects cookie-authenticated requests from unapproved origins", async () => {
    const app = appWithAuth(makeRepository());
    const response = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", "https://unapproved.example")
      .set("Cookie", `${config.cookieName}=refresh-token`);

    expect(response.status).toBe(403);
  });

  it("rejects login requests from unapproved origins", async () => {
    const app = appWithAuth(makeRepository());
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", "https://unapproved.example")
      .send({ roll_number: "cs-1001", password: "passphrase" });

    expect(response.status).toBe(403);
  });

  it("makes logout safe when the refresh cookie is absent", async () => {
    const app = appWithAuth(makeRepository());
    const response = await request(app).post("/api/v1/auth/logout");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, message: "Logged out" });
    const cookies = response.headers["set-cookie"];
    expect(
      Array.isArray(cookies) &&
        cookies.some(
          (cookie) =>
            cookie.startsWith(`${config.cookieName}=;`) &&
            cookie.includes("Path=/api/v1/auth;"),
        ),
    ).toBe(true);
  });

  it("lists active majors through the public endpoint", async () => {
    const app = appWithAuth(makeRepository());
    const response = await request(app).get("/api/v1/majors");

    expect(response.status).toBe(200);
    expect(response.body.majors).toEqual([
      { id: makeUser().majorId, name: "Computer Science", code: "CS" },
    ]);
  });
});
