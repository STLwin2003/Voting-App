import { SignJWT } from "jose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { AuthEnvironment } from "../../../config/env.js";
import { createApp } from "../../../app.js";
import type { AuthRepository, UserRecord } from "../../auth/auth.types.js";
import { tieBreakRepository } from "./tie-break.repository.js";

const config: AuthEnvironment = { jwtAccessSecret: "r4nd0m-secret-value-that-is-at-least-32-chars", jwtIssuer: "campus-crown-api",
  jwtAudience: "campus-crown-client", accessTokenTtl: "15m", refreshTokenTtl: "30d", cookieName: "voting_refresh_token", cookieSameSite: "lax", cookieSecure: false };
const userId = "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3";
const majorId = "bc9a37d9-70cd-414c-8ab3-520805cc15b4";
const sessionId = "04cf41cb-eef5-4260-8f36-df4c44772c59";
const contestantId = "ecbe0fab-c784-4c08-b474-a27ff6e260f4";

function auth(role: UserRecord["role"], status: UserRecord["status"] = "ACTIVE"): AuthRepository {
  const now = new Date(); const user: UserRecord = { id: userId, name: "Tester", majorId, rollNumber: "R1", passwordHash: "x", role, status, createdAt: now, updatedAt: now };
  return { findActiveMajor: async () => ({ id: majorId, name: "Major" }), listActiveMajors: async () => [], findUserByRollNumber: async () => user,
    findUserById: async () => user, createStudent: async () => user, createSession: async () => undefined,
    rotateSession: async () => ({ kind: "missing" }), revokeSession: async () => undefined };
}
async function bearer() { return `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(userId)
  .setIssuer(config.jwtIssuer).setAudience(config.jwtAudience).setIssuedAt().setExpirationTime("15m").sign(new TextEncoder().encode(config.jwtAccessSecret))}`; }
function appFor(role: UserRecord["role"], status: UserRecord["status"] = "ACTIVE") {
  const repository: typeof tieBreakRepository = {
    ...tieBreakRepository,
    listStudentSessions: vi.fn(async () => [{ id: sessionId, name: "Tie 1", eventName: "Election", deadlineAt: new Date(), majorName: "Major", category: "KING" as const, roundNumber: 1 }]),
    finalists: vi.fn(async () => [{ contestantId, bibNumber: "001", name: "Candidate" }]),
    participation: vi.fn(async () => ({ submitted: false })),
    submit: vi.fn(async () => ({ acceptedAt: new Date() })),
    listUnresolved: vi.fn(async () => []),
    getAdminChain: vi.fn(async () => ({ scope: {}, rounds: [] })),
    create: vi.fn(async () => ({ sessionId, roundNumber: 1 })),
    refresh: vi.fn(async () => ({ sessionId, status: "TIED", winnerContestantId: null, candidates: [] })),
    confirm: vi.fn(async () => ({ id: "id", contestantId, confirmedAt: new Date() })),
  };
  return { app: createApp({ auth: { repository: auth(role, status), getConfig: () => config }, tieBreak: { repository } }), repository };
}

describe("tie-break route authorization and request validation", () => {
  it("keeps student and admin routes role-separated and rejects inactive accounts", async () => {
    const authorization = await bearer(); const student = appFor("STUDENT"); const admin = appFor("ADMIN");
    const suspended = appFor("STUDENT", "SUSPENDED");
    expect((await request(student.app).get("/api/v1/voting/tie-break/sessions").set("Authorization", authorization)).status).toBe(200);
    expect((await request(admin.app).get("/api/v1/voting/tie-break/sessions").set("Authorization", authorization)).status).toBe(403);
    expect((await request(student.app).get("/api/v1/voting/tie-break/admin/scopes").set("Authorization", authorization)).status).toBe(403);
    expect((await request(admin.app).get("/api/v1/voting/tie-break/admin/scopes").set("Authorization", authorization)).status).toBe(200);
    expect((await request(suspended.app).get("/api/v1/voting/tie-break/sessions").set("Authorization", authorization)).status).toBe(401);
  });

  it("accepts only a contestant ID in the ballot and derives voter identity from auth", async () => {
    const { app, repository } = appFor("STUDENT"); const authorization = await bearer();
    expect((await request(app).post(`/api/v1/voting/tie-break/sessions/${sessionId}/ballots`).set("Authorization", authorization)
      .send({ contestantId, voterId: "spoof" })).status).toBe(400);
    expect((await request(app).post(`/api/v1/voting/tie-break/sessions/${sessionId}/ballots`).set("Authorization", authorization)
      .send({ contestantId })).status).toBe(201);
    expect(repository.submit).toHaveBeenCalledWith({ sessionId, contestantId, voterId: userId });
  });
});
