import { describe, expect, it, vi } from "vitest";
import { jwtVerify } from "jose";
import type { AuthEnvironment } from "../../config/env.js";
import type {
  AuthRepository,
  AuthServiceDependencies,
  UserRecord,
} from "./auth.types.js";
import { AuthService, hashRefreshToken } from "./auth.service.js";
import type { LoginInput, RegisterInput } from "./auth.schemas.js";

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

const currentTime = new Date("2026-01-01T00:00:00.000Z");

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: "6f13f5e9-8f06-4f6f-bd4f-fb2c0418eef3",
    name: "Test Student",
    majorId: "0dcf6b04-f963-4f52-91b1-85c4653b472d",
    rollNumber: "CS-1001",
    passwordHash: "argon2id$fake-test-hash",
    role: "STUDENT",
    status: "ACTIVE",
    createdAt: currentTime,
    updatedAt: currentTime,
    ...overrides,
  };
}

function makeRepository(
  overrides: Partial<AuthRepository> = {},
): AuthRepository {
  return {
    findActiveMajor: async (id) => ({ id, name: "Computer Science" }),
    listActiveMajors: async () => [],
    findUserByRollNumber: async () => null,
    findUserById: async () => null,
    createStudent: async (input) =>
      makeUser({
        ...input,
        role: "STUDENT",
        status: "ACTIVE",
      }),
    createSession: async () => undefined,
    rotateSession: async () => ({ kind: "rotated", user: makeUser() }),
    revokeSession: async () => undefined,
    ...overrides,
  };
}

function makeService(
  repository: AuthRepository = makeRepository(),
  overrides: Partial<AuthServiceDependencies> = {},
): AuthService {
  return new AuthService({
    repository,
    getConfig: () => config,
    hashPassword: async () => "argon2id$hashed",
    verifyPassword: async () => true,
    now: () => currentTime,
    createRefreshToken: () => "secure-random-refresh-token",
    ...overrides,
  });
}

const registration: RegisterInput = {
  name: "Test Student",
  major_id: "0dcf6b04-f963-4f52-91b1-85c4653b472d",
  roll_number: " cs-1001 ",
  password: "long-and-unique-passphrase",
};

const login: LoginInput = {
  roll_number: " cs-1001 ",
  password: "long-and-unique-passphrase",
};

describe("AuthService.register", () => {
  it("creates an active student with normalized roll number and safe output", async () => {
    const createStudent = vi.fn(async (input) =>
      makeUser({ ...input, role: "STUDENT", status: "ACTIVE" }),
    );
    const hashPassword = vi.fn(async () => "argon2id$stored-hash");
    const service = makeService(
      makeRepository({ createStudent }),
      { hashPassword },
    );

    const user = await service.register(registration);

    expect(createStudent).toHaveBeenCalledWith({
      name: "Test Student",
      majorId: registration.major_id,
      rollNumber: "CS-1001",
      passwordHash: "argon2id$stored-hash",
    });
    expect(hashPassword).toHaveBeenCalledWith(registration.password);
    expect(user).toMatchObject({ role: "STUDENT", status: "ACTIVE" });
    expect(user).not.toHaveProperty("passwordHash");
  });

  it("rejects a duplicate roll number with HTTP 409", async () => {
    const createStudent = async (): Promise<UserRecord> => {
      throw Object.assign(new Error("duplicate"), { code: "23505" });
    };
    const service = makeService(makeRepository({ createStudent }));

    await expect(service.register(registration)).rejects.toMatchObject({
      statusCode: 409,
      message: "An account with this roll number already exists",
    });
  });

  it("rejects missing or inactive majors before hashing the password", async () => {
    const hashPassword = vi.fn(async () => "unused");
    const service = makeService(
      makeRepository({ findActiveMajor: async () => null }),
      { hashPassword },
    );

    await expect(service.register(registration)).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(hashPassword).not.toHaveBeenCalled();
  });
});

describe("AuthService.login", () => {
  it("issues a JWT and stores only the refresh-token hash", async () => {
    let storedHash = "";
    const service = makeService(
      makeRepository({
        findUserByRollNumber: async () => makeUser(),
        createSession: async (session) => {
          storedHash = session.refreshTokenHash;
        },
      }),
    );

    const result = await service.login(login);
    const verified = await jwtVerify(
      result.accessToken,
      new TextEncoder().encode(config.jwtAccessSecret),
      { issuer: config.jwtIssuer, audience: config.jwtAudience },
    );

    expect(storedHash).toBe(hashRefreshToken(result.refreshToken));
    expect(storedHash).not.toBe(result.refreshToken);
    expect(verified.payload).toMatchObject({ sub: makeUser().id });
    expect(verified.payload).not.toHaveProperty("passwordHash");
    expect(result.user).not.toHaveProperty("passwordHash");
  });

  it("rejects incorrect passwords and suspended users generically", async () => {
    const incorrectPassword = makeService(
      makeRepository({ findUserByRollNumber: async () => makeUser() }),
      { verifyPassword: async () => false },
    );
    const suspendedUser = makeService(
      makeRepository({
        findUserByRollNumber: async () => makeUser({ status: "SUSPENDED" }),
      }),
    );

    await expect(incorrectPassword.login(login)).rejects.toMatchObject({
      statusCode: 401,
      message: "Invalid roll number or password",
    });
    await expect(suspendedUser.login(login)).rejects.toMatchObject({
      statusCode: 401,
      message: "Invalid roll number or password",
    });
  });

  it("uses the same generic response for an unknown roll number", async () => {
    const hashPassword = vi.fn(async () => "discarded-argon2id-hash");
    const service = makeService(
      makeRepository({ findUserByRollNumber: async () => null }),
      { hashPassword },
    );

    await expect(service.login(login)).rejects.toMatchObject({
      statusCode: 401,
      message: "Invalid roll number or password",
    });
    expect(hashPassword).toHaveBeenCalledWith(login.password);
  });
});

describe("refresh, logout, and current user", () => {
  it("rotates refresh tokens and submits only hashes to the repository", async () => {
    let previousHash = "";
    let nextHash = "";
    const service = makeService(
      makeRepository({
        rotateSession: async (input) => {
          previousHash = input.refreshTokenHash;
          nextHash = input.newRefreshTokenHash;
          return { kind: "rotated", user: makeUser() };
        },
      }),
      { createRefreshToken: () => "rotated-refresh-token" },
    );

    const result = await service.refresh("old-refresh-token");

    expect(previousHash).toBe(hashRefreshToken("old-refresh-token"));
    expect(nextHash).toBe(hashRefreshToken("rotated-refresh-token"));
    expect(result.refreshToken).toBe("rotated-refresh-token");
  });

  it.each(["reused", "missing", "expired", "inactive"] as const)(
    "rejects a %s refresh session",
    async (kind) => {
      const service = makeService(
        makeRepository({ rotateSession: async () => ({ kind }) }),
      );
      await expect(service.refresh("old-refresh-token")).rejects.toMatchObject({
        statusCode: 401,
      });
    },
  );

  it("makes logout idempotent and revokes a known session by hash", async () => {
    let revokedHash = "";
    const service = makeService(
      makeRepository({
        revokeSession: async (hash) => {
          revokedHash = hash;
        },
      }),
    );

    await service.logout(undefined);
    expect(revokedHash).toBe("");
    await service.logout("refresh-token-to-revoke");
    expect(revokedHash).toBe(hashRefreshToken("refresh-token-to-revoke"));
  });

  it("returns safe current users and rejects suspended accounts", async () => {
    const active = makeService(
      makeRepository({ findUserById: async () => makeUser() }),
    );
    const suspended = makeService(
      makeRepository({
        findUserById: async () => makeUser({ status: "SUSPENDED" }),
      }),
    );

    const user = await active.getCurrentUser(makeUser().id);
    expect(user).not.toHaveProperty("passwordHash");
    await expect(suspended.getCurrentUser(makeUser().id)).rejects.toMatchObject({
      statusCode: 401,
    });
  });
});
