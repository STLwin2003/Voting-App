import { describe, expect, it } from "vitest";
import { parseAuthEnvironment } from "./env.js";

const validEnv = {
  JWT_ACCESS_SECRET: "r4nd0m-secret-value-that-is-at-least-32-chars",
  NODE_ENV: "test",
};

describe("authentication environment validation", () => {
  it("requires a sufficiently long access-token secret", () => {
    expect(() => parseAuthEnvironment({ NODE_ENV: "test" })).toThrow();
    let errorMessage: string | undefined;
    try {
      parseAuthEnvironment({ ...validEnv, JWT_ACCESS_SECRET: "sensitive-short-value" });
    } catch (error: unknown) {
      if (error instanceof Error) errorMessage = error.message;
    }
    expect(errorMessage).toBeDefined();
    expect(errorMessage).not.toContain("sensitive-short-value");
  });

  it("provides safe token and cookie defaults", () => {
    expect(parseAuthEnvironment(validEnv)).toMatchObject({
      accessTokenTtl: "2d",
      refreshTokenTtl: "1d",
      cookieName: "voting_refresh_token",
      cookieSameSite: "lax",
      cookieSecure: false,
    });
  });

  it("requires secure cookies when SameSite=None is selected", () => {
    expect(() =>
      parseAuthEnvironment({
        ...validEnv,
        AUTH_COOKIE_SAME_SITE: "none",
        AUTH_COOKIE_SECURE: "false",
      }),
    ).toThrow("AUTH_COOKIE_SAME_SITE=none requires secure cookies");
  });

  it("defaults production cookies to Secure", () => {
    expect(
      parseAuthEnvironment({
        ...validEnv,
        NODE_ENV: "production",
      }).cookieSecure,
    ).toBe(true);
  });

  it("requires Secure cookies in production even if explicitly disabled", () => {
    expect(() =>
      parseAuthEnvironment({
        ...validEnv,
        NODE_ENV: "production",
        AUTH_COOKIE_SECURE: "false",
      }),
    ).toThrow("AUTH_COOKIE_SECURE must be true in production");
  });

  it("allows up to 2d access-token lifetime and rejects longer values", () => {
    expect(
      parseAuthEnvironment({
        ...validEnv,
        ACCESS_TOKEN_TTL: "2d",
      }).accessTokenTtl,
    ).toBe("2d");
    expect(() =>
      parseAuthEnvironment({
        ...validEnv,
        ACCESS_TOKEN_TTL: "3d",
      }),
    ).toThrow();
  });
});
