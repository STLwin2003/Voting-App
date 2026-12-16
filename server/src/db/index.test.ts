import { describe, expect, it } from "vitest";
import { withSafeDatabaseSsl } from "../config/database.js";
import { parseDatabaseEnvironment } from "../config/env.js";
import { createDatabaseConnection } from "./index.js";

describe("database configuration", () => {
  it("requires TLS for remote hosts and leaves local development flexible", () => {
    expect(
      new URL(
        withSafeDatabaseSsl(
          "postgresql://user:password@db.example:5432/voting",
          "development",
        ),
      ).searchParams.get("sslmode"),
    ).toBe("require");
    expect(
      new URL(
        withSafeDatabaseSsl(
          "postgresql://user:password@localhost:5432/voting",
          "development",
        ),
      ).searchParams.get("sslmode"),
    ).toBe("disable");
  });

  it("initializes a reusable Drizzle connection without connecting eagerly", async () => {
    const config = parseDatabaseEnvironment({
      DATABASE_URL: "postgresql://user:password@localhost:5432/voting",
      DATABASE_POOL_MAX: "3",
    });
    const connection = createDatabaseConnection(config, "test");

    expect(connection.db).toBeDefined();
    await connection.close();
  });

  it("rejects disabled SSL for remote database connections", () => {
    const config = parseDatabaseEnvironment({
      DATABASE_URL:
        "postgresql://user:password@db.example:5432/voting?sslmode=disable",
    });

    expect(() => createDatabaseConnection(config, "development")).toThrow(
      "Database connections must use a secure SSL mode",
    );
  });

  it("rejects downgrade-capable SSL modes in production", () => {
    const config = parseDatabaseEnvironment({
      DATABASE_URL:
        "postgresql://user:password@db.example:5432/voting?sslmode=prefer",
    });

    expect(() => createDatabaseConnection(config, "production")).toThrow(
      "Database connections must use a secure SSL mode",
    );
  });
});
