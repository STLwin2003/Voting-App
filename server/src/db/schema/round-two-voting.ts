import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { contestantCategory, contestants } from "./contestants.js";
import { majors } from "./majors.js";
import { roundOneConfirmedWinners } from "./round-one-results.js";
import { users } from "./users.js";
import { votingSessions } from "./voting-sessions.js";

export const roundTwoSessionSources = pgTable("round_two_session_sources", {
  sessionId: uuid("session_id").primaryKey().references(() => votingSessions.id, { onDelete: "restrict" }),
  sourceRoundOneSessionId: uuid("source_round_one_session_id").notNull().references(() => votingSessions.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("round_two_session_sources_source_idx").on(table.sourceRoundOneSessionId),
]);

export const roundTwoFinalists = pgTable("round_two_finalists", {
  sessionId: uuid("session_id").notNull().references(() => votingSessions.id, { onDelete: "restrict" }),
  sourceRoundOneSessionId: uuid("source_round_one_session_id").notNull(),
  contestantId: uuid("contestant_id").notNull(),
  category: contestantCategory("category").notNull(),
  sourceMajorId: uuid("source_major_id").notNull().references(() => majors.id, { onDelete: "restrict" }),
  confirmedWinnerId: uuid("confirmed_winner_id").notNull(),
  bibNumberSnapshot: varchar("bib_number_snapshot", { length: 100 }).notNull(),
  displayNameSnapshot: varchar("display_name_snapshot", { length: 255 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("round_two_finalists_session_contestant_unique").on(table.sessionId, table.contestantId),
  unique("round_two_finalists_session_major_category_unique").on(table.sessionId, table.sourceMajorId, table.category),
  unique("round_two_finalists_session_contestant_category_unique").on(table.sessionId, table.contestantId, table.category),
  foreignKey({
    columns: [table.sessionId],
    foreignColumns: [roundTwoSessionSources.sessionId],
    name: "round_two_finalists_source_session_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.confirmedWinnerId, table.sourceRoundOneSessionId, table.sourceMajorId, table.category, table.contestantId],
    foreignColumns: [roundOneConfirmedWinners.id, roundOneConfirmedWinners.sourceSessionId, roundOneConfirmedWinners.majorId, roundOneConfirmedWinners.category, roundOneConfirmedWinners.contestantId],
    name: "round_two_finalists_confirmed_winner_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.contestantId, table.sourceMajorId, table.category],
    foreignColumns: [contestants.id, contestants.majorId, contestants.category],
    name: "round_two_finalists_contestant_fk",
  }).onDelete("restrict"),
  index("round_two_finalists_session_category_idx").on(table.sessionId, table.category),
]);

/**
 * Voter identity and the authoritative acceptance time live here. The application
 * must insert this row and its ballot in one transaction. Separation is not
 * cryptographic anonymity.
 */
export const roundTwoParticipation = pgTable("round_two_participation", {
  id: uuid("id").defaultRandom().primaryKey(),
  sessionId: uuid("session_id").notNull(),
  voterId: uuid("voter_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("round_two_participation_session_voter_unique").on(table.sessionId, table.voterId),
  foreignKey({
    columns: [table.sessionId],
    foreignColumns: [roundTwoSessionSources.sessionId],
    name: "round_two_participation_session_source_fk",
  }).onDelete("restrict"),
  index("round_two_participation_voter_session_idx").on(table.voterId, table.sessionId),
]);

/** Ballot selections intentionally contain neither voter identity nor a precise timestamp join key. */
export const roundTwoBallots = pgTable("round_two_ballots", {
  id: uuid("id").defaultRandom().primaryKey(),
  sessionId: uuid("session_id").notNull(),
  kingContestantId: uuid("king_contestant_id").notNull(),
  kingCategory: contestantCategory("king_category").notNull().default("KING"),
  queenContestantId: uuid("queen_contestant_id").notNull(),
  queenCategory: contestantCategory("queen_category").notNull().default("QUEEN"),
}, (table) => [
  foreignKey({
    columns: [table.sessionId, table.kingContestantId, table.kingCategory],
    foreignColumns: [roundTwoFinalists.sessionId, roundTwoFinalists.contestantId, roundTwoFinalists.category],
    name: "round_two_ballots_king_finalist_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.sessionId, table.queenContestantId, table.queenCategory],
    foreignColumns: [roundTwoFinalists.sessionId, roundTwoFinalists.contestantId, roundTwoFinalists.category],
    name: "round_two_ballots_queen_finalist_fk",
  }).onDelete("restrict"),
  check("round_two_ballots_king_category_check", sql`${table.kingCategory} = 'KING'`),
  check("round_two_ballots_queen_category_check", sql`${table.queenCategory} = 'QUEEN'`),
  check("round_two_ballots_distinct_contestants_check", sql`${table.kingContestantId} <> ${table.queenContestantId}`),
  index("round_two_ballots_session_idx").on(table.sessionId),
]);
