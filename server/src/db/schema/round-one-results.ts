import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { contestantCategory, contestants } from "./contestants.js";
import { roundOneSessionMajors } from "./round-one-voting.js";
import { users } from "./users.js";
import { votingSessions } from "./voting-sessions.js";

export const roundOneResultStatus = pgEnum("round_one_result_status", [
  "READY",
  "TIED",
  "NO_VOTES",
  "CONFIRMED",
]);

export const roundOneResolutionMethod = pgEnum("round_one_resolution_method", [
  "DIRECT",
  "TIE_BREAK",
]);

export const roundOneResultScopes = pgTable("round_one_result_scopes", {
  id: uuid("id").defaultRandom().primaryKey(),
  sourceSessionId: uuid("source_session_id").notNull(),
  majorId: uuid("major_id").notNull(),
  category: contestantCategory("category").notNull(),
  status: roundOneResultStatus("status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("round_one_result_scopes_source_major_category_unique").on(table.sourceSessionId, table.majorId, table.category),
  unique("round_one_result_scopes_identity_unique").on(table.id, table.sourceSessionId, table.majorId, table.category),
  foreignKey({
    columns: [table.sourceSessionId, table.majorId],
    foreignColumns: [roundOneSessionMajors.sessionId, roundOneSessionMajors.majorId],
    name: "round_one_result_scopes_required_major_fk",
  }).onDelete("restrict"),
  index("round_one_result_scopes_source_idx").on(table.sourceSessionId, table.majorId, table.category),
]);

export const roundOneResultCandidates = pgTable("round_one_result_candidates", {
  scopeId: uuid("scope_id").notNull(),
  sourceSessionId: uuid("source_session_id").notNull(),
  majorId: uuid("major_id").notNull(),
  category: contestantCategory("category").notNull(),
  contestantId: uuid("contestant_id").notNull(),
  voteCount: integer("vote_count").notNull(),
}, (table) => [
  unique("round_one_result_candidates_scope_contestant_unique").on(table.scopeId, table.contestantId),
  unique("round_one_result_candidates_provenance_unique").on(table.sourceSessionId, table.majorId, table.category, table.contestantId),
  foreignKey({
    columns: [table.scopeId, table.sourceSessionId, table.majorId, table.category],
    foreignColumns: [roundOneResultScopes.id, roundOneResultScopes.sourceSessionId, roundOneResultScopes.majorId, roundOneResultScopes.category],
    name: "round_one_result_candidates_scope_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.contestantId, table.majorId, table.category],
    foreignColumns: [contestants.id, contestants.majorId, contestants.category],
    name: "round_one_result_candidates_contestant_fk",
  }).onDelete("restrict"),
  check("round_one_result_candidates_vote_count_check", sql`${table.voteCount} >= 0`),
  index("round_one_result_candidates_scope_idx").on(table.scopeId, table.voteCount),
]);

export const roundOneConfirmedWinners = pgTable("round_one_confirmed_winners", {
  id: uuid("id").defaultRandom().primaryKey(),
  sourceSessionId: uuid("source_session_id").notNull(),
  majorId: uuid("major_id").notNull(),
  category: contestantCategory("category").notNull(),
  contestantId: uuid("contestant_id").notNull(),
  resolutionMethod: roundOneResolutionMethod("resolution_method").notNull(),
  resolutionSessionId: uuid("resolution_session_id"),
  confirmedBy: uuid("confirmed_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("round_one_confirmed_winners_scope_unique").on(table.sourceSessionId, table.majorId, table.category),
  unique("round_one_confirmed_winners_provenance_unique").on(table.id, table.sourceSessionId, table.majorId, table.category, table.contestantId),
  foreignKey({
    columns: [table.sourceSessionId, table.majorId, table.category, table.contestantId],
    foreignColumns: [roundOneResultCandidates.sourceSessionId, roundOneResultCandidates.majorId, roundOneResultCandidates.category, roundOneResultCandidates.contestantId],
    name: "round_one_confirmed_winners_candidate_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.sourceSessionId, table.majorId],
    foreignColumns: [roundOneSessionMajors.sessionId, roundOneSessionMajors.majorId],
    name: "round_one_confirmed_winners_scope_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.resolutionSessionId],
    foreignColumns: [votingSessions.id],
    name: "round_one_confirmed_winners_resolution_session_fk",
  }).onDelete("restrict"),
  check(
    "round_one_confirmed_winners_resolution_session_check",
    sql`(${table.resolutionMethod} = 'DIRECT' AND ${table.resolutionSessionId} IS NULL)
      OR (${table.resolutionMethod} = 'TIE_BREAK' AND ${table.resolutionSessionId} IS NOT NULL)`,
  ),
  index("round_one_confirmed_winners_source_idx").on(table.sourceSessionId, table.majorId),
]);
