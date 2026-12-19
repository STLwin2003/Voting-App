import { SignJWT } from "jose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { AuthEnvironment } from "../../../config/env.js";
import { createApp } from "../../../app.js";
import type { AuthRepository, UserRecord } from "../../auth/auth.types.js";
import type { RoundOneVotingRepository } from "./round-one.service.js";
import type { RoundOneResultsRepository } from "./round-one-results.service.js";

const config: AuthEnvironment = {
  jwtAccessSecret: "r4nd0m-secret-value-that-is-at-least-32-chars",
  jwtIssuer: "campus-crown-api", jwtAudience: "campus-crown-client",
  accessTokenTtl: "15m", refreshTokenTtl: "30d", cookieName: "voting_refresh_token",
  cookieSameSite: "lax", cookieSecure: false,
};
const studentId = "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3";
const majorId = "bc9a37d9-70cd-414c-8ab3-520805cc15b4";
const sessionId = "04cf41cb-eef5-4260-8f36-df4c44772c59";

function auth(role: UserRecord["role"], status: UserRecord["status"] = "ACTIVE"): AuthRepository {
  const now = new Date();
  const user: UserRecord = {
    id: studentId, name: "Test", majorId, rollNumber: "R-1", passwordHash: "test", role, status,
    createdAt: now, updatedAt: now,
  };
  return {
    findActiveMajor: async () => ({ id: majorId, name: "Engineering" }), listActiveMajors: async () => [],
    findUserByRollNumber: async () => user, findUserById: async () => user,
    createStudent: async () => user, createSession: async () => undefined,
    rotateSession: async () => ({ kind: "missing" }), revokeSession: async () => undefined,
  };
}
async function token() {
  return new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(studentId)
    .setIssuer(config.jwtIssuer).setAudience(config.jwtAudience).setIssuedAt().setExpirationTime("15m")
    .sign(new TextEncoder().encode(config.jwtAccessSecret));
}

describe("Round 1 voting authorization", () => {
  it("restricts aggregate result APIs to active admins and derives the confirmation actor from authentication", async () => {
    const get = vi.fn(async () => [{ major: { id: majorId, name: "Engineering" }, categories: [] }]);
    const refresh = vi.fn(async () => [{ major: { id: majorId, name: "Engineering" }, categories: [] }]);
    const confirm = vi.fn(async (input: { actorId: string; contestantId: string }) => input);
    const resultsRepository: RoundOneResultsRepository = { get, refresh, confirm } as unknown as RoundOneResultsRepository;
    const studentApp = createApp({
      auth: { repository: auth("STUDENT"), getConfig: () => config },
      roundOneVoting: { resultsRepository },
    });
    const adminApp = createApp({
      auth: { repository: auth("ADMIN"), getConfig: () => config },
      roundOneVoting: { resultsRepository },
    });
    const authorization = `Bearer ${await token()}`;
    const denied = await request(studentApp).get(`/api/v1/voting/round-1/sessions/${sessionId}/results`).set("Authorization", authorization);
    const listed = await request(adminApp).get(`/api/v1/voting/round-1/sessions/${sessionId}/results`).set("Authorization", authorization);
    const refreshed = await request(adminApp).post(`/api/v1/voting/round-1/sessions/${sessionId}/results/refresh`).set("Authorization", authorization);
    const forgedConfirmation = await request(adminApp)
      .post(`/api/v1/voting/round-1/sessions/${sessionId}/majors/${majorId}/results/KING/confirm`)
      .set("Authorization", authorization)
      .send({ contestantId: majorId, confirmedBy: "forged" });
    const confirmed = await request(adminApp)
      .post(`/api/v1/voting/round-1/sessions/${sessionId}/majors/${majorId}/results/KING/confirm`)
      .set("Authorization", authorization)
      .send({ contestantId: majorId });

    expect(denied.status).toBe(403);
    expect(listed.status).toBe(200);
    expect(refreshed.status).toBe(200);
    expect(forgedConfirmation.status).toBe(400);
    expect(confirmed.status).toBe(200);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ actorId: studentId, contestantId: majorId }));
    expect(confirmed.body.winner).not.toHaveProperty("voterId");
  });

  it("requires an active STUDENT and takes voter identity from the verified token", async () => {
    const submitBallot = vi.fn(async (input: { voterId: string }) => ({ sessionId, majorId, submittedAt: new Date(), voterId: input.voterId }));
    const repository: RoundOneVotingRepository = {
      listSessions: async () => [], getProgress: async () => ({} as never), listContestants: async () => [],
      submitBallot: submitBallot as RoundOneVotingRepository["submitBallot"],
    };
    const app = createApp({
      auth: { repository: auth("STUDENT"), getConfig: () => config },
      roundOneVoting: { repository },
    });
    const authorization = `Bearer ${await token()}`;
    const missing = await request(app).get("/api/v1/voting/round-1/sessions");
    const accepted = await request(app).post(`/api/v1/voting/round-1/sessions/${sessionId}/majors/${majorId}/ballots`)
      .set("Authorization", authorization).send({ kingBibNumber: "001", queenBibNumber: "002" });
    const forgedIdentity = await request(app).post(`/api/v1/voting/round-1/sessions/${sessionId}/majors/${majorId}/ballots`)
      .set("Authorization", authorization).send({ kingBibNumber: "001", queenBibNumber: "002", voterId: "attacker" });

    expect(missing.status).toBe(401);
    expect(accepted.status).toBe(201);
    expect(submitBallot).toHaveBeenCalledWith(expect.objectContaining({ voterId: studentId }));
    expect(forgedIdentity.status).toBe(400);
  });

  it("rejects administrators and suspended students", async () => {
    const repository: RoundOneVotingRepository = {
      listSessions: async () => [], getProgress: async () => ({} as never), listContestants: async () => [],
      submitBallot: async () => ({} as never),
    };
    const admin = createApp({ auth: { repository: auth("ADMIN"), getConfig: () => config }, roundOneVoting: { repository } });
    const suspended = createApp({ auth: { repository: auth("STUDENT", "SUSPENDED"), getConfig: () => config }, roundOneVoting: { repository } });
    const authorization = `Bearer ${await token()}`;
    const adminResponse = await request(admin).get("/api/v1/voting/round-1/sessions").set("Authorization", authorization);
    const suspendedResponse = await request(suspended).get("/api/v1/voting/round-1/sessions").set("Authorization", authorization);
    expect(adminResponse.status).toBe(403);
    expect(suspendedResponse.status).toBe(401);
  });
});
