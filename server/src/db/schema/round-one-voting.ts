import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { contestants, contestantCategory } from "./contestants.js";
import { majors } from "./majors.js";
import { users } from "./users.js";
import { votingSessions } from "./voting-sessions.js";

export const roundOneSessionMajors = pgTable("round_one_session_majors", {
  sessionId: uuid("session_id").notNull().references(() => votingSessions.id, { onDelete: "restrict" }),
  majorId: uuid("major_id").notNull().references(() => majors.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("round_one_session_majors_session_major_key").on(table.sessionId, table.majorId),
  index("round_one_session_majors_major_idx").on(table.majorId),
]);

export const roundOneParticipation = pgTable("round_one_participation", {
  id: uuid("id").defaultRandom().primaryKey(),
  sessionId: uuid("session_id").notNull(),
  voterId: uuid("voter_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  majorId: uuid("major_id").notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("round_one_participation_session_voter_major_unique").on(table.sessionId, table.voterId, table.majorId),
  foreignKey({ columns: [table.sessionId, table.majorId], foreignColumns: [roundOneSessionMajors.sessionId, roundOneSessionMajors.majorId], name: "round_one_participation_scope_fk" }).onDelete("restrict"),
  index("round_one_participation_voter_session_idx").on(table.voterId, table.sessionId),
]);

export const roundOneBallots = pgTable("round_one_ballots", {
  id: uuid("id").defaultRandom().primaryKey(),
  sessionId: uuid("session_id").notNull(),
  majorId: uuid("major_id").notNull(),
  kingContestantId: uuid("king_contestant_id").notNull(),
  kingCategory: contestantCategory("king_category").notNull().default("KING"),
  queenContestantId: uuid("queen_contestant_id").notNull(),
  queenCategory: contestantCategory("queen_category").notNull().default("QUEEN"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  foreignKey({ columns: [table.sessionId, table.majorId], foreignColumns: [roundOneSessionMajors.sessionId, roundOneSessionMajors.majorId], name: "round_one_ballots_scope_fk" }).onDelete("restrict"),
  foreignKey({ columns: [table.kingContestantId, table.majorId, table.kingCategory], foreignColumns: [contestants.id, contestants.majorId, contestants.category], name: "round_one_ballots_king_contestant_fk" }).onDelete("restrict"),
  foreignKey({ columns: [table.queenContestantId, table.majorId, table.queenCategory], foreignColumns: [contestants.id, contestants.majorId, contestants.category], name: "round_one_ballots_queen_contestant_fk" }).onDelete("restrict"),
  check("round_one_ballots_king_category_check", sql`${table.kingCategory} = 'KING'`),
  check("round_one_ballots_queen_category_check", sql`${table.queenCategory} = 'QUEEN'`),
  check("round_one_ballots_distinct_contestants_check", sql`${table.kingContestantId} <> ${table.queenContestantId}`),
  index("round_one_ballots_scope_idx").on(table.sessionId, table.majorId),
]);
