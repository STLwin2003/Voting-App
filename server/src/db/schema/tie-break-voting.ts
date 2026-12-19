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
  varchar,
} from "drizzle-orm/pg-core";
import { contestantCategory, contestants } from "./contestants.js";
import { roundOneResultScopes } from "./round-one-results.js";
import { users } from "./users.js";
import { votingSessions } from "./voting-sessions.js";

export const tieBreakResultStatus = pgEnum("tie_break_result_status", ["RESOLVED", "TIED", "NO_VOTES"]);

/** A chain is identified by its original Round 1 result scope; each later round links its predecessor. */
export const tieBreakSessions = pgTable("tie_break_sessions", {
  sessionId: uuid("session_id").primaryKey().references(() => votingSessions.id, { onDelete: "restrict" }),
  sourceResultScopeId: uuid("source_result_scope_id").notNull(),
  sourceRoundOneSessionId: uuid("source_round_one_session_id").notNull(),
  majorId: uuid("major_id").notNull(),
  category: contestantCategory("category").notNull(),
  roundNumber: integer("round_number").notNull(),
  previousSessionId: uuid("previous_session_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("tie_break_sessions_scope_round_unique").on(table.sourceResultScopeId, table.roundNumber),
  unique("tie_break_sessions_session_identity_unique").on(
    table.sessionId,
    table.sourceResultScopeId,
    table.sourceRoundOneSessionId,
    table.majorId,
    table.category,
  ),
  foreignKey({
    columns: [table.sourceResultScopeId, table.sourceRoundOneSessionId, table.majorId, table.category],
    foreignColumns: [roundOneResultScopes.id, roundOneResultScopes.sourceSessionId, roundOneResultScopes.majorId, roundOneResultScopes.category],
    name: "tie_break_sessions_source_scope_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.previousSessionId],
    foreignColumns: [table.sessionId],
    name: "tie_break_sessions_previous_session_fk",
  }).onDelete("restrict"),
  check("tie_break_sessions_round_number_check", sql`${table.roundNumber} > 0`),
  check("tie_break_sessions_predecessor_check", sql`(${table.roundNumber} = 1 AND ${table.previousSessionId} IS NULL) OR (${table.roundNumber} > 1 AND ${table.previousSessionId} IS NOT NULL)`),
  index("tie_break_sessions_source_idx").on(table.sourceResultScopeId, table.roundNumber),
]);

export const tieBreakFinalists = pgTable("tie_break_finalists", {
  sessionId: uuid("session_id").notNull(),
  sourceResultScopeId: uuid("source_result_scope_id").notNull(),
  sourceRoundOneSessionId: uuid("source_round_one_session_id").notNull(),
  majorId: uuid("major_id").notNull(),
  category: contestantCategory("category").notNull(),
  contestantId: uuid("contestant_id").notNull(),
  bibNumberSnapshot: varchar("bib_number_snapshot", { length: 100 }).notNull(),
  displayNameSnapshot: varchar("display_name_snapshot", { length: 255 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("tie_break_finalists_session_contestant_unique").on(table.sessionId, table.contestantId),
  unique("tie_break_finalists_session_contestant_identity_unique").on(table.sessionId, table.contestantId, table.majorId, table.category),
  foreignKey({
    columns: [table.sessionId, table.sourceResultScopeId, table.sourceRoundOneSessionId, table.majorId, table.category],
    foreignColumns: [tieBreakSessions.sessionId, tieBreakSessions.sourceResultScopeId, tieBreakSessions.sourceRoundOneSessionId, tieBreakSessions.majorId, tieBreakSessions.category],
    name: "tie_break_finalists_session_identity_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.contestantId, table.majorId, table.category],
    foreignColumns: [contestants.id, contestants.majorId, contestants.category],
    name: "tie_break_finalists_contestant_fk",
  }).onDelete("restrict"),
  index("tie_break_finalists_session_category_idx").on(table.sessionId, table.category),
]);

export const tieBreakResults = pgTable("tie_break_results", {
  id: uuid("id").defaultRandom().primaryKey(),
  sessionId: uuid("session_id").notNull().unique(),
  status: tieBreakResultStatus("status").notNull(),
  winnerContestantId: uuid("winner_contestant_id"),
  refreshedAt: timestamp("refreshed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  foreignKey({ columns: [table.sessionId], foreignColumns: [tieBreakSessions.sessionId], name: "tie_break_results_session_fk" }).onDelete("restrict"),
  foreignKey({
    columns: [table.sessionId, table.winnerContestantId],
    foreignColumns: [tieBreakFinalists.sessionId, tieBreakFinalists.contestantId],
    name: "tie_break_results_winner_finalist_fk",
  }).onDelete("restrict"),
  check("tie_break_results_winner_status_check", sql`(${table.status} = 'RESOLVED' AND ${table.winnerContestantId} IS NOT NULL) OR (${table.status} IN ('TIED', 'NO_VOTES') AND ${table.winnerContestantId} IS NULL)`),
]);

export const tieBreakResultCandidates = pgTable("tie_break_result_candidates", {
  sessionId: uuid("session_id").notNull(),
  contestantId: uuid("contestant_id").notNull(),
  voteCount: integer("vote_count").notNull(),
}, (table) => [
  unique("tie_break_result_candidates_session_contestant_unique").on(table.sessionId, table.contestantId),
  foreignKey({ columns: [table.sessionId], foreignColumns: [tieBreakResults.sessionId], name: "tie_break_result_candidates_result_fk" }).onDelete("restrict"),
  foreignKey({
    columns: [table.sessionId, table.contestantId],
    foreignColumns: [tieBreakFinalists.sessionId, tieBreakFinalists.contestantId],
    name: "tie_break_result_candidates_finalist_fk",
  }).onDelete("restrict"),
  check("tie_break_result_candidates_vote_count_check", sql`${table.voteCount} >= 0`),
  index("tie_break_result_candidates_session_votes_idx").on(table.sessionId, table.voteCount),
]);

/** Voter identity and official acceptance time are kept outside anonymous selections. */
export const tieBreakParticipation = pgTable("tie_break_participation", {
  id: uuid("id").defaultRandom().primaryKey(),
  sessionId: uuid("session_id").notNull().references(() => tieBreakSessions.sessionId, { onDelete: "restrict" }),
  voterId: uuid("voter_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("tie_break_participation_session_voter_unique").on(table.sessionId, table.voterId),
  index("tie_break_participation_voter_session_idx").on(table.voterId, table.sessionId),
]);

/** Contains only the selection; it has no voter identity or precise acceptance timestamp. */
export const tieBreakBallots = pgTable("tie_break_ballots", {
  id: uuid("id").defaultRandom().primaryKey(),
  sessionId: uuid("session_id").notNull(),
  contestantId: uuid("contestant_id").notNull(),
}, (table) => [
  foreignKey({
    columns: [table.sessionId, table.contestantId],
    foreignColumns: [tieBreakFinalists.sessionId, tieBreakFinalists.contestantId],
    name: "tie_break_ballots_finalist_fk",
  }).onDelete("restrict"),
  index("tie_break_ballots_session_idx").on(table.sessionId),
]);
