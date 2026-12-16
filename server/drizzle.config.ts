import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { defineConfig } from "drizzle-kit";
import { withSafeDatabaseSsl } from "./src/config/database.js";
import { parseDatabaseEnvironment } from "./src/config/env.js";

const envPath = resolve(process.cwd(), ".env");
if (existsSync(envPath)) loadEnvFile(envPath);

const databaseUrl = process.env.DATABASE_URL?.trim();
const shouldRequireDatabaseUrl = process.argv.includes("migrate");
const connectionUrl = databaseUrl || shouldRequireDatabaseUrl
  ? withSafeDatabaseSsl(
      parseDatabaseEnvironment({
        ...process.env,
        DATABASE_URL: databaseUrl,
      }).DATABASE_URL,
      process.env.NODE_ENV ?? "development",
    )
  : "";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dbCredentials: { url: connectionUrl },
  strict: true,
  verbose: true,
});
