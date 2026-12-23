import { describe, expect, it } from "vitest";
import { parseMongoEnvironment } from "./mongo.js";

describe("MongoDB environment validation", () => {
  it("requires MONGODB_URI", () => {
    expect(() => parseMongoEnvironment({})).toThrow();
  });

  it("rejects non-MongoDB connection URLs", () => {
    expect(() => parseMongoEnvironment({ MONGODB_URI: "not a url" })).toThrow();
    expect(() =>
      parseMongoEnvironment({ MONGODB_URI: "postgresql://user:pass@localhost:5432/voting" }),
    ).toThrow();
  });

  it("does not leak credentials in validation errors", () => {
    let errorMessage: string | undefined;
    try {
      parseMongoEnvironment({
        MONGODB_URI: "https://user:sensitive-password@example.com/database",
      });
    } catch (error: unknown) {
      if (error instanceof Error) errorMessage = error.message;
    }
    expect(errorMessage).toBeDefined();
    expect(errorMessage).not.toContain("sensitive-password");
  });

  it("parses valid mongodb:// and mongodb+srv:// URIs with default db name", () => {
    expect(
      parseMongoEnvironment({
        MONGODB_URI: "mongodb://localhost:27017/voting",
      }),
    ).toEqual({
      MONGODB_URI: "mongodb://localhost:27017/voting",
      MONGODB_DB_NAME: "university_voting",
    });

    expect(
      parseMongoEnvironment({
        MONGODB_URI: "mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority",
        MONGODB_DB_NAME: "gala_2026",
      }),
    ).toEqual({
      MONGODB_URI: "mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority",
      MONGODB_DB_NAME: "gala_2026",
    });
  });
});
