import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(process.cwd(), "drizzle/0005_small_leader.sql");
const snapshotPath = resolve(process.cwd(), "drizzle/meta/0005_snapshot.json");
const migration = readFileSync(migrationPath, "utf8");
const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as {
  tables: Record<string, {
    columns: Record<string, unknown>;
    foreignKeys: Record<string, { tableTo?: string; columnsTo?: string[] }>;
  }>;
};

describe("Round 2 schema migration foundation", () => {
  it("matches the generated snapshot for the new tables and their key columns", () => {
    const expectedTables = [
      "public.round_one_result_scopes",
      "public.round_one_result_candidates",
      "public.round_one_confirmed_winners",
      "public.round_two_session_sources",
      "public.round_two_finalists",
      "public.round_two_participation",
      "public.round_two_ballots",
    ];
    for (const tableName of expectedTables) {
      expect(snapshot.tables).toHaveProperty(tableName);
      expect(migration).toContain(`CREATE TABLE "${tableName.slice("public.".length)}"`);
    }

    expect(snapshot.tables["public.round_one_result_scopes"]?.columns).toHaveProperty("status");
    expect(snapshot.tables["public.round_one_result_candidates"]?.columns).toHaveProperty("vote_count");
    expect(snapshot.tables["public.round_one_confirmed_winners"]?.columns).toHaveProperty("resolution_method");
    expect(snapshot.tables["public.round_two_finalists"]?.columns).toHaveProperty("bib_number_snapshot");
    expect(snapshot.tables["public.round_two_ballots"]?.columns).not.toHaveProperty("voter_id");
    expect(Object.keys(snapshot.tables["public.round_two_ballots"]?.foreignKeys ?? {})).toHaveLength(2);
  });

  it("points Round 2 participation at the source session primary key column", () => {
    const foreignKeys = Object.values(
      snapshot.tables["public.round_two_participation"]?.foreignKeys ?? {},
    );
    const sourceForeignKey = foreignKeys.find(
      (foreignKey) => foreignKey.tableTo === "round_two_session_sources",
    );
    const sourceColumns = snapshot.tables["public.round_two_session_sources"]?.columns;

    expect(sourceForeignKey).toBeDefined();
    expect(sourceForeignKey?.columnsTo).toEqual(["session_id"]);
    expect(sourceColumns).toHaveProperty("session_id");
    expect(sourceColumns).not.toHaveProperty("id");
  });

  it("aborts before schema changes if a legacy RUNNING ROUND_2 session exists", () => {
    const tableLock = migration.indexOf("LOCK TABLE public.voting_sessions IN SHARE MODE;");
    const preflight = migration.indexOf("Resolve legacy RUNNING ROUND_2 sessions");
    const firstDdl = migration.indexOf("CREATE TYPE");
    expect(tableLock).toBeGreaterThan(-1);
    expect(tableLock).toBeLessThan(preflight);
    expect(preflight).toBeGreaterThan(-1);
    expect(preflight).toBeLessThan(firstDdl);
    expect(migration.slice(0, firstDdl)).toMatch(/existing_session\."type" = 'ROUND_2'[\s\S]*existing_session\."status" = 'RUNNING'/);
  });

  it("keeps the authoritative timestamp only in participation, with no ballot join key", () => {
    const ballotStart = migration.indexOf('CREATE TABLE "round_two_ballots"');
    const ballotEnd = migration.indexOf("\n);", ballotStart) + 3;
    const participationStart = migration.indexOf('CREATE TABLE "round_two_participation"');
    const participationEnd = migration.indexOf("\n);", participationStart) + 3;
    const ballotSql = migration.slice(ballotStart, ballotEnd);
    const participationSql = migration.slice(participationStart, participationEnd);

    expect(snapshot.tables["public.round_two_participation"]?.columns).toHaveProperty("accepted_at");
    expect(snapshot.tables["public.round_two_ballots"]?.columns).not.toHaveProperty("accepted_at");
    expect(snapshot.tables["public.round_two_ballots"]?.columns).not.toHaveProperty("voter_id");
    expect(Object.keys(snapshot.tables["public.round_two_ballots"]?.columns ?? {})).toEqual([
      "id",
      "session_id",
      "king_contestant_id",
      "king_category",
      "queen_contestant_id",
      "queen_category",
    ]);
    expect(ballotSql).not.toContain("accepted_at");
    expect(ballotSql).not.toContain("voter_id");
    expect(participationSql).toContain('"accepted_at" timestamp with time zone');
    expect(migration).toContain("application must insert participation and ballot in one transaction");
    expect(migration).toContain("not cryptographic anonymity");
  });

  it("blocks stale-source finalist rows and checks every snapshot row at start", () => {
    expect(migration).toContain("NEW.source_round_one_session_id IS DISTINCT FROM OLD.source_round_one_session_id");
    expect(migration).toContain("Round 2 source cannot change after finalist rows exist");
    expect(migration).toContain("Round 2 finalist snapshot rows cannot be updated");
    expect(migration).toContain("FROM round_two_session_sources WHERE session_id = NEW.session_id FOR SHARE;");
    expect(migration).toContain("FROM round_two_finalists WHERE session_id = NEW.id;");
    expect(migration).toContain("finalist.source_round_one_session_id IS DISTINCT FROM source_session_id");
    expect(migration).toContain("contestant.bib_number IS DISTINCT FROM finalist.bib_number_snapshot");
    expect(migration).toContain("contestant.name IS DISTINCT FROM finalist.display_name_snapshot");
  });

  it("requires an active Admin or Super Admin for winner confirmation", () => {
    expect(migration).toContain('SELECT role, status INTO actor_role, actor_status FROM users WHERE id = NEW.confirmed_by FOR SHARE;');
    expect(migration).toContain("actor_status IS DISTINCT FROM 'ACTIVE'");
    expect(migration).toContain("actor_role IS DISTINCT FROM 'ADMIN'");
    expect(migration).toContain("actor_role IS DISTINCT FROM 'SUPER_ADMIN'");
  });

  it("accepts an ACTIVE confirmation actor", () => {
    const guardStart = migration.indexOf("SELECT role, status INTO actor_role, actor_status");
    const guardEnd = migration.indexOf("END IF;", guardStart);
    const guard = migration.slice(guardStart, guardEnd);
    expect(guard).toContain("actor_status IS DISTINCT FROM 'ACTIVE'");
    expect(guard).toContain("actor_role IS DISTINCT FROM 'ADMIN'");
    expect(guard).toContain("actor_role IS DISTINCT FROM 'SUPER_ADMIN'");
  });

  it("rejects a SUSPENDED confirmation actor", () => {
    expect(migration).toMatch(/actor_status IS DISTINCT FROM 'ACTIVE'[\s\S]*RAISE EXCEPTION 'Only an active Admin or Super Admin/);
  });

  it("restricts Round 2 participation to ROUND_2 sessions", () => {
    expect(migration).toContain('"round_two_participation_session_type_guard"');
    expect(migration).toContain("session_type IS DISTINCT FROM 'ROUND_2'");
    expect(migration).toContain("Round 2 participation must reference a ROUND_2 session");
    expect(migration).toContain('FOREIGN KEY ("session_id") REFERENCES "public"."round_two_session_sources"("session_id")');
  });

  it("enforces direct winner tallies, immutable confirmations, and complete Round 2 starts", () => {
    expect(migration).toContain("SELECT king_contestant_id AS contestant_id, count(*)::integer AS votes");
    expect(migration).toContain("SELECT queen_contestant_id AS contestant_id, count(*)::integer AS votes");
    expect(migration).toContain("FROM round_one_ballots");
    expect(migration).toContain("COALESCE(tally.votes, 0)");
    expect(migration).toContain("DIRECT confirmation requires the unique positive Round 1 vote leader");
    expect(migration).toContain("TIE_BREAK confirmation requires a contestant from the unresolved top tie");
    expect(migration).toContain("TIE_BREAK winner confirmation is unavailable until Phase 9 validates tie-break outcomes");
    expect(migration).toContain("ROUND_2 cannot start without exactly one confirmed KING and QUEEN finalist for every required major");
    expect(migration).toContain('"round_one_confirmed_winners_immutable"');
    expect(migration).toContain('"round_one_confirmed_winners_mark_scope"');
    expect(migration).toContain('"round_two_finalists_immutable_after_start"');
    expect(migration).toContain('"round_two_ballots_immutable"');
    expect(migration).toContain('"round_two_session_sources_validation"');
  });
});
