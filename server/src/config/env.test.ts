import { describe, expect, it } from "vitest";
import { parseDatabaseEnvironment } from "./env.js";

describe("database environment validation", () => {
  it("requires DATABASE_URL", () => {
    expect(() => parseDatabaseEnvironment({})).toThrow();
  });

  it("rejects malformed and non-PostgreSQL URLs", () => {
    expect(() => parseDatabaseEnvironment({ DATABASE_URL: "not a url" })).toThrow();
    expect(() =>
      parseDatabaseEnvironment({ DATABASE_URL: "https://example.com/database" }),
    ).toThrow();
  });

  it("does not include a supplied connection URL in validation errors", () => {
    let errorMessage: string | undefined;
    try {
      parseDatabaseEnvironment({
        DATABASE_URL: "https://user:sensitive-password@example.com/database",
      });
    } catch (error: unknown) {
      if (error instanceof Error) errorMessage = error.message;
    }
    expect(errorMessage).toBeDefined();
    expect(errorMessage).not.toContain("sensitive-password");
  });

  it("parses a valid PostgreSQL URL and applies the pool default", () => {
    expect(
      parseDatabaseEnvironment({
        DATABASE_URL: "postgresql://user:password@localhost:5432/voting",
      }),
    ).toEqual({
      DATABASE_URL: "postgresql://user:password@localhost:5432/voting",
      DATABASE_POOL_MAX: 10,
    });
  });
});
