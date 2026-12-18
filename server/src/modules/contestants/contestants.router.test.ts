import { SignJWT } from "jose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { AuthEnvironment } from "../../config/env.js";
import { createApp } from "../../app.js";
import type { AuthRepository, UserRecord } from "../auth/auth.types.js";
import type { ContestantRepository } from "./contestants.repository.js";
import { ContestantImportService } from "./contestants.service.js";
import { PreviewBatchStore } from "./preview-batch.store.js";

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
const major = {
  id: "0dcf6b04-f963-4f52-91b1-85c4653b472d",
  name: "Computer Science",
  code: "CS",
};
const validCsv = Buffer.from(
  "bib_number,name,major,category\n0003,Ada Lovelace,CS,KING",
  "utf8",
);

function user(role: UserRecord["role"]): UserRecord {
  const now = new Date();
  return {
    id: userId,
    name: "Test User",
    majorId: major.id,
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
    findActiveMajor: async () => major,
    listActiveMajors: async () => [major],
    findUserByRollNumber: async () => authUser,
    findUserById: async () => authUser,
    createStudent: async () => authUser,
    createSession: async () => undefined,
    rotateSession: async () => ({ kind: "missing" }),
    revokeSession: async () => undefined,
  };
}

function fixture(role: UserRecord["role"]) {
  const inserted: Array<{
    bibNumber: string;
    name: string;
    majorId: string;
    category: "KING" | "QUEEN";
  }> = [];
  const repository: ContestantRepository = {
    listActiveMajors: async () => [major],
    findExistingBibNumbers: async (numbers) =>
      numbers.filter((number) => inserted.some((contestant) => contestant.bibNumber === number)),
    insertBatch: async (records) => {
      if (records.some((record) => inserted.some((existing) => existing.bibNumber === record.bibNumber))) {
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      }
      inserted.push(...records);
      return records.length;
    },
    list: async () => ({
      contestants: inserted.map((record, index) => ({
        id: `e00fda31-7101-4c31-a371-c12a91b8b4${index.toString().padStart(2, "0")}`,
        ...record,
        majorName: major.name,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      total: inserted.length,
    }),
  };
  const service = new ContestantImportService(repository, new PreviewBatchStore());
  return {
    app: createApp({
      auth: { repository: authRepository(role), getConfig: () => config },
      contestants: { repository, service },
    }),
    inserted,
  };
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

describe("contestant import API", () => {
  it("rejects unauthenticated and STUDENT access to preview, confirm, and list", async () => {
    const unauthenticated = fixture("ADMIN");
    const noAuthList = await request(unauthenticated.app).get("/api/v1/contestants");
    const noAuthPreview = await request(unauthenticated.app)
      .post("/api/v1/contestants/import/preview")
      .attach("file", validCsv, { filename: "contestants.csv", contentType: "text/csv" });
    const noAuthConfirm = await request(unauthenticated.app)
      .post("/api/v1/contestants/import/confirm")
      .send({ batchId: "A".repeat(43) });
    const student = fixture("STUDENT");
    const authorization = `Bearer ${await token()}`;
    const preview = await request(student.app)
      .post("/api/v1/contestants/import/preview")
      .set("Authorization", authorization)
      .attach("file", validCsv, { filename: "contestants.csv", contentType: "text/csv" });
    const confirm = await request(student.app)
      .post("/api/v1/contestants/import/confirm")
      .set("Authorization", authorization)
      .send({ batchId: "A".repeat(43) });
    const list = await request(student.app)
      .get("/api/v1/contestants")
      .set("Authorization", authorization);

    expect(noAuthList.status).toBe(401);
    expect(noAuthPreview.status).toBe(401);
    expect(noAuthConfirm.status).toBe(401);
    expect(preview.status).toBe(403);
    expect(confirm.status).toBe(403);
    expect(list.status).toBe(403);
    expect(student.inserted).toHaveLength(0);
  });

  it("lets ADMIN preview and confirm without accepting client-submitted rows", async () => {
    const { app, inserted } = fixture("ADMIN");
    const authorization = `Bearer ${await token()}`;
    const previewResponse = await request(app)
      .post("/api/v1/contestants/import/preview")
      .set("Authorization", authorization)
      .attach("file", validCsv, { filename: "contestants.csv", contentType: "text/csv" });
    const preview = previewResponse.body.preview as { batchId: string; validRows: number };

    expect(previewResponse.status).toBe(200);
    expect(preview.validRows).toBe(1);
    expect(inserted).toHaveLength(0);

    const tampered = await request(app)
      .post("/api/v1/contestants/import/confirm")
      .set("Authorization", authorization)
      .send({ batchId: preview.batchId, rows: [{ bibNumber: "999" }] });
    expect(tampered.status).toBe(400);
    expect(inserted).toHaveLength(0);

    const confirmed = await request(app)
      .post("/api/v1/contestants/import/confirm")
      .set("Authorization", authorization)
      .send({ batchId: preview.batchId });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ success: true, importedCount: 1 });
    expect(inserted[0]?.bibNumber).toBe("0003");
  });

  it("allows SUPER_ADMIN to access the contestant list", async () => {
    const { app } = fixture("SUPER_ADMIN");
    const authorization = `Bearer ${await token()}`;
    const preview = await request(app)
      .post("/api/v1/contestants/import/preview")
      .set("Authorization", authorization)
      .attach("file", validCsv, { filename: "contestants.csv", contentType: "text/csv" });
    const response = await request(app)
      .get("/api/v1/contestants?page=1&page_size=10")
      .set("Authorization", authorization);

    expect(preview.status).toBe(200);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      contestants: [],
      pagination: { page: 1, pageSize: 10, total: 0 },
    });
  });

  it("validates extension, MIME type, and malformed CSV", async () => {
    const { app } = fixture("ADMIN");
    const authorization = `Bearer ${await token()}`;
    const wrongExtension = await request(app)
      .post("/api/v1/contestants/import/preview")
      .set("Authorization", authorization)
      .attach("file", validCsv, { filename: "contestants.txt", contentType: "text/csv" });
    const wrongMime = await request(app)
      .post("/api/v1/contestants/import/preview")
      .set("Authorization", authorization)
      .attach("file", validCsv, { filename: "contestants.csv", contentType: "application/pdf" });
    const malformed = await request(app)
      .post("/api/v1/contestants/import/preview")
      .set("Authorization", authorization)
      .attach("file", Buffer.from("bad,csv\n\"broken"), {
        filename: "contestants.csv",
        contentType: "text/csv",
      });

    expect(wrongExtension.status).toBe(415);
    expect(wrongMime.status).toBe(415);
    expect(malformed.status).toBe(400);
  });

  it("enforces the multipart file-size limit", async () => {
    const { app } = fixture("ADMIN");
    const oversizedCsv = Buffer.alloc(2 * 1024 * 1024 + 1, 0x61);
    const response = await request(app)
      .post("/api/v1/contestants/import/preview")
      .set("Authorization", `Bearer ${await token()}`)
      .attach("file", oversizedCsv, { filename: "large.csv", contentType: "text/csv" });

    expect(response.status).toBe(413);
    expect(response.body.message).toBe("CSV file must be 2 MB or smaller");
  });
});
