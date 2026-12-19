import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(resolve(process.cwd(), "drizzle/0006_smiling_supreme_intelligence.sql"), "utf8");
const snapshot = JSON.parse(readFileSync(resolve(process.cwd(), "drizzle/meta/0006_snapshot.json"), "utf8")) as {
  tables: Record<string, { columns: Record<string, unknown>; foreignKeys: Record<string, { tableTo?: string; columnsFrom?: string[]; columnsTo?: string[] }>; uniqueConstraints?: Record<string, { columns?: string[] }>; compositePrimaryKeys?: Record<string, { columns?: string[] }> }>;
};

describe("Phase 9 tie-break schema", () => {
  it("records the relational tie chain and anonymous ballot shape", () => {
    for (const table of ["tie_break_sessions", "tie_break_finalists", "tie_break_participation", "tie_break_ballots", "tie_break_results", "tie_break_result_candidates"]) {
      expect(snapshot.tables).toHaveProperty(`public.${table}`);
      expect(migration).toContain(`CREATE TABLE "${table}"`);
    }
    expect(snapshot.tables["public.tie_break_sessions"]?.columns).toHaveProperty("previous_session_id");
    expect(snapshot.tables["public.tie_break_finalists"]?.columns).toHaveProperty("bib_number_snapshot");
    expect(snapshot.tables["public.tie_break_participation"]?.columns).toHaveProperty("accepted_at");
    expect(snapshot.tables["public.tie_break_ballots"]?.columns).not.toHaveProperty("voter_id");
    expect(snapshot.tables["public.tie_break_ballots"]?.columns).not.toHaveProperty("accepted_at");
    expect(snapshot.tables["public.tie_break_ballots"]?.foreignKeys && Object.values(snapshot.tables["public.tie_break_ballots"]!.foreignKeys)
      .some((foreignKey) => foreignKey.tableTo === "tie_break_finalists" && foreignKey.columnsTo?.includes("contestant_id"))).toBe(true);
  });

  it("has a matching unique target for the finalist session identity foreign key", () => {
    const finalists = snapshot.tables["public.tie_break_finalists"];
    const sessions = snapshot.tables["public.tie_break_sessions"];
    const foreignKey = Object.values(finalists?.foreignKeys ?? {}).find((candidate) => candidate.tableTo === "tie_break_sessions" && candidate.columnsFrom?.includes("source_result_scope_id"));
    expect(foreignKey).toBeDefined();
    expect(foreignKey?.columnsTo).toEqual(["session_id", "source_result_scope_id", "source_round_one_session_id", "major_id", "category"]);
    const target = foreignKey?.columnsTo ?? [];
    const uniqueTargets = Object.values(sessions?.uniqueConstraints ?? {}).map((constraint) => constraint.columns ?? []);
    const primaryTargets = Object.values(sessions?.compositePrimaryKeys ?? {}).map((key) => key.columns ?? []);
    if (sessions?.columns.session_id && (sessions.columns.session_id as { primaryKey?: boolean }).primaryKey) primaryTargets.push(["session_id"]);
    expect([...uniqueTargets, ...primaryTargets].some((columns) => JSON.stringify(columns) === JSON.stringify(target))).toBe(true);
    expect(migration).toMatch(/CONSTRAINT\s+"tie_break_sessions_session_identity_unique"\s+UNIQUE\s*\("session_id",\s*"source_result_scope_id",\s*"source_round_one_session_id",\s*"major_id",\s*"category"\)/);
  });

  it("preflights legacy sessions before DDL and protects snapshots, accepted ballots, and winner provenance", () => {
    const firstDdl = migration.search(/CREATE TYPE|CREATE TABLE/);
    expect(migration.indexOf("LOCK TABLE public.voting_sessions")).toBeGreaterThan(-1);
    expect(migration.indexOf("LOCK TABLE public.voting_sessions")).toBeLessThan(firstDdl);
    expect(migration.indexOf("Resolve legacy RUNNING or PAUSED TIE_BREAK sessions")).toBeLessThan(firstDdl);
    expect(migration).toContain("tie_break_start_snapshot_guard");
    expect(migration).toContain("tie_break_ballots_immutable");
    expect(migration).toContain("tie_break_participation_immutable");
    expect(migration).toContain("unpaired accepted participation");
    expect(migration).toContain("resolution_method = 'TIE_BREAK'");
    expect(migration).toContain("Only the final tie-break round can resolve the source tie");
    expect(migration).toContain("check_tie_break_result_candidate_completeness");
  });

  it("locks the preceding session before metadata and result, then revalidates its identity", () => {
    const start = migration.indexOf('CREATE FUNCTION "validate_tie_break_session"');
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    const identityRead = body.indexOf("SELECT * INTO previous_identity");
    const sessionLock = body.indexOf("FROM voting_sessions WHERE id = NEW.previous_session_id FOR SHARE");
    const metadataLock = body.indexOf("WHERE session_id = NEW.previous_session_id FOR UPDATE");
    const resultLock = body.indexOf("WHERE session_id = NEW.previous_session_id FOR UPDATE", metadataLock + 1);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(identityRead).toBeGreaterThan(-1);
    expect(sessionLock).toBeGreaterThan(identityRead);
    expect(metadataLock).toBeGreaterThan(sessionLock);
    expect(resultLock).toBeGreaterThan(metadataLock);
    const revalidation = body.slice(metadataLock, resultLock);
    for (const column of ["session_id", "source_result_scope_id", "source_round_one_session_id", "major_id", "category", "round_number", "previous_session_id"]) {
      expect(revalidation).toContain(`previous_metadata.${column} IS DISTINCT FROM previous_identity.${column}`);
    }
    expect(revalidation).toContain("previous_session_type IS DISTINCT FROM 'TIE_BREAK'");
    expect(revalidation).toContain("previous_session_status IS DISTINCT FROM 'COMPLETED'");
    expect(revalidation).toContain("previous_event_id IS DISTINCT FROM source_event_id");
    expect(body.slice(resultLock)).toContain("IF NOT FOUND OR previous_result_status NOT IN ('TIED', 'NO_VOTES')");
  });
});
