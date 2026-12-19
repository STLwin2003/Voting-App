import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(process.cwd(), "drizzle/0004_salty_green_goblin.sql");
const migration = readFileSync(migrationPath, "utf8");

describe("Round 1 migration backfill safeguards", () => {
  it("takes session and major write-blocking locks before checking or backfilling", () => {
    const sessionLock = migration.indexOf("LOCK TABLE public.voting_sessions IN SHARE MODE;");
    const majorLock = migration.indexOf("LOCK TABLE public.majors IN SHARE MODE;");
    const availabilityCheck = migration.indexOf("Cannot backfill Round 1 session scopes");
    const backfill = migration.indexOf('INSERT INTO "round_one_session_majors"');
    const invariant = migration.indexOf("Round 1 scope backfill left a RUNNING session");

    expect(sessionLock).toBeGreaterThan(-1);
    expect(majorLock).toBeGreaterThan(sessionLock);
    expect(availabilityCheck).toBeGreaterThan(majorLock);
    expect(backfill).toBeGreaterThan(availabilityCheck);
    expect(invariant).toBeGreaterThan(backfill);
  });

  it("backfills only RUNNING ROUND_1 sessions with active majors and checks every such session", () => {
    const backfill = migration.slice(
      migration.indexOf('INSERT INTO "round_one_session_majors"'),
      migration.indexOf("Round 1 scope backfill left a RUNNING session"),
    );
    expect(backfill).toContain('s."type" = \'ROUND_1\'');
    expect(backfill).toContain('s."status" = \'RUNNING\'');
    expect(backfill).toContain('m."is_active" = true');
    expect(backfill).toContain("ON CONFLICT");
    expect(migration).toContain("NOT EXISTS (");
    expect(migration).toContain('scope."session_id" = s."id"');
  });

  it("aborts when running Round 1 sessions have no active majors to snapshot", () => {
    expect(migration).toMatch(/s\."type" = 'ROUND_1'[\s\S]*?s\."status" = 'RUNNING'[\s\S]*?NOT EXISTS \(SELECT 1 FROM "majors" WHERE "is_active" = true\)[\s\S]*?RAISE EXCEPTION/);
  });
});
