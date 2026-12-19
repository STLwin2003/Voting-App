import { SignJWT } from "jose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { AuthEnvironment } from "../../../config/env.js";
import { createApp } from "../../../app.js";
import type { AuthRepository, UserRecord } from "../../auth/auth.types.js";
import { RoundTwoVotingError } from "./round-two.repository.js";
import type { RoundTwoVotingRepository } from "./round-two.service.js";

const config: AuthEnvironment = {
  jwtAccessSecret: "r4nd0m-secret-value-that-is-at-least-32-chars",
  jwtIssuer: "campus-crown-api", jwtAudience: "campus-crown-client",
  accessTokenTtl: "15m", refreshTokenTtl: "30d", cookieName: "voting_refresh_token",
  cookieSameSite: "lax", cookieSecure: false,
};
const studentId = "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3";
const sessionId = "04cf41cb-eef5-4260-8f36-df4c44772c59";
const majorId = "bc9a37d9-70cd-414c-8ab3-520805cc15b4";
const contestantId = "ecbe0fab-c784-4c08-b474-a27ff6e260f4";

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

async function token(): Promise<string> {
  return new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(studentId)
    .setIssuer(config.jwtIssuer).setAudience(config.jwtAudience).setIssuedAt().setExpirationTime("15m")
    .sign(new TextEncoder().encode(config.jwtAccessSecret));
}

function appFor(role: UserRecord["role"], status: UserRecord["status"] = "ACTIVE") {
  const repository: RoundTwoVotingRepository = {
    listSessions: async () => [{ id: sessionId, name: "Round Two", eventId: majorId, eventName: "Election", deadlineAt: new Date("2030-01-01T00:00:00Z") }],
    listFinalists: async () => [{
      major: { id: majorId, name: "Engineering" },
      candidates: [{ finalistId: contestantId, contestantId, bibNumber: "001", name: "Candidate", category: "KING" as const }],
    }],
    getParticipation: vi.fn(async (_id: string, voterId: string) => ({ submitted: voterId === studentId })),
    submitBallot: vi.fn(async (input) => ({ sessionId: input.sessionId, acceptedAt: "2029-12-31T23:59:59.123456Z" })),
  };
  return { app: createApp({ auth: { repository: auth(role, status), getConfig: () => config }, roundTwoVoting: { repository } }), repository };
}

describe("Round 2 student read API", () => {
  it("requires an authenticated active STUDENT on every endpoint", async () => {
    const authorization = `Bearer ${await token()}`;
    const student = appFor("STUDENT");
    const admin = appFor("ADMIN");
    const superAdmin = appFor("SUPER_ADMIN");
    const suspended = appFor("STUDENT", "SUSPENDED");
    const urls = [
      "/api/v1/voting/round-2/sessions",
      `/api/v1/voting/round-2/sessions/${sessionId}/finalists`,
      `/api/v1/voting/round-2/sessions/${sessionId}/participation`,
    ];
    for (const url of urls) {
      expect((await request(student.app).get(url).set("Authorization", authorization)).status).toBe(200);
      expect((await request(admin.app).get(url).set("Authorization", authorization)).status).toBe(403);
      expect((await request(superAdmin.app).get(url).set("Authorization", authorization)).status).toBe(403);
      expect((await request(suspended.app).get(url).set("Authorization", authorization)).status).toBe(401);
      expect((await request(student.app).get(url)).status).toBe(401);
    }
    for (const instance of [student, admin, superAdmin, suspended]) {
      const response = await request(instance.app).post(`/api/v1/voting/round-2/sessions/${sessionId}/ballots`)
        .set("Authorization", authorization)
        .send({ kingContestantId: contestantId, queenContestantId: "a19cd177-2e4c-46f1-91e2-972e9c347f85" });
      expect(response.status).toBe(instance === student ? 201 : instance === suspended ? 401 : 403);
    }
    expect((await request(student.app).post(`/api/v1/voting/round-2/sessions/${sessionId}/ballots`)
      .send({ kingContestantId: contestantId, queenContestantId: "a19cd177-2e4c-46f1-91e2-972e9c347f85" })).status).toBe(401);
  });

  it("returns only the narrow eligible-session response shape", async () => {
    const { app } = appFor("STUDENT");
    const response = await request(app).get("/api/v1/voting/round-2/sessions").set("Authorization", `Bearer ${await token()}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, sessions: [{
      id: sessionId, name: "Round Two", eventId: majorId, eventName: "Election", deadlineAt: "2030-01-01T00:00:00.000Z",
    }] });
    expect(response.body.sessions[0]).not.toHaveProperty("sourceRoundOneSessionId");
  });

  it("returns persisted finalist selection fields without tally or winner metadata", async () => {
    const { app } = appFor("STUDENT");
    const response = await request(app).get(`/api/v1/voting/round-2/sessions/${sessionId}/finalists`).set("Authorization", `Bearer ${await token()}`);
    expect(response.status).toBe(200);
    expect(response.body.finalists).toEqual([{
      major: { id: majorId, name: "Engineering" },
      candidates: [{ finalistId: contestantId, contestantId, bibNumber: "001", name: "Candidate", category: "KING" }],
    }]);
    expect(JSON.stringify(response.body)).not.toMatch(/voteCount|confirmedBy|confirmedWinnerId|voterId|ballot/i);
  });

  it("uses the authenticated identity for participation and ignores client-supplied voter IDs", async () => {
    const { app, repository } = appFor("STUDENT");
    const response = await request(app).get(`/api/v1/voting/round-2/sessions/${sessionId}/participation?voterId=attacker`)
      .set("Authorization", `Bearer ${await token()}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, submitted: true });
    expect(repository.getParticipation).toHaveBeenCalledWith(sessionId, studentId);
    expect(JSON.stringify(response.body)).not.toMatch(/voterId|participationId|acceptedAt|ballot/i);
  });

  it("submits only strict contestant selections using the authenticated student identity", async () => {
    const { app, repository } = appFor("STUDENT");
    const authorization = `Bearer ${await token()}`;
    const body = {
      kingContestantId: contestantId,
      queenContestantId: "a19cd177-2e4c-46f1-91e2-972e9c347f85",
    };
    const response = await request(app).post(`/api/v1/voting/round-2/sessions/${sessionId}/ballots`)
      .set("Authorization", authorization).send(body);
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ success: true, ballot: {
      sessionId, acceptedAt: "2029-12-31T23:59:59.123456Z",
    } });
    expect(repository.submitBallot).toHaveBeenCalledWith({ ...body, sessionId, voterId: studentId });

    const forgedIdentity = await request(app).post(`/api/v1/voting/round-2/sessions/${sessionId}/ballots`)
      .set("Authorization", authorization).send({ ...body, voterId: "attacker" });
    expect(forgedIdentity.status).toBe(400);
    expect(repository.submitBallot).toHaveBeenCalledTimes(1);

    const malformed = await request(app).post(`/api/v1/voting/round-2/sessions/${sessionId}/ballots`)
      .set("Authorization", authorization).send({ kingContestantId: "not-a-uuid", queenContestantId: body.queenContestantId });
    expect(malformed.status).toBe(400);
  });

  it("validates session IDs and returns generic errors for unknown and ineligible sessions", async () => {
    const invalid = appFor("STUDENT");
    const repository = invalid.repository;
    repository.listFinalists = async () => { throw new RoundTwoVotingError(404, "Voting session was not found"); };
    const authorization = `Bearer ${await token()}`;
    const badId = await request(invalid.app).get("/api/v1/voting/round-2/sessions/nope/finalists").set("Authorization", authorization);
    const missing = await request(invalid.app).get(`/api/v1/voting/round-2/sessions/${sessionId}/finalists`).set("Authorization", authorization);
    expect(badId.status).toBe(400);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ success: false, message: "Voting session was not found" });
  });

  it("returns 409 for an ineligible session and hides unexpected database details", async () => {
    const ineligible = appFor("STUDENT");
    ineligible.repository.listFinalists = async () => { throw new RoundTwoVotingError(409, "Round 2 session is not accepting student requests"); };
    const broken = appFor("STUDENT");
    broken.repository.listFinalists = async () => { throw new Error("private SQL and connection detail"); };
    const authorization = `Bearer ${await token()}`;
    const url = `/api/v1/voting/round-2/sessions/${sessionId}/finalists`;
    const conflict = await request(ineligible.app).get(url).set("Authorization", authorization);
    const failure = await request(broken.app).get(url).set("Authorization", authorization);
    expect(conflict.status).toBe(409);
    expect(failure.status).toBe(500);
    expect(failure.body).toEqual({ success: false, message: "Internal server error" });
  });
});
