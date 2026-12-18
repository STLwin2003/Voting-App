import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { events } from "./events.js";

export const votingSessionType = pgEnum("voting_session_type", [
  "ROUND_1",
  "ROUND_2",
  "TIE_BREAK",
]);

export const votingSessionStatus = pgEnum("voting_session_status", [
  "DRAFT",
  "READY",
  "RUNNING",
  "PAUSED",
  "COMPLETED",
  "CANCELLED",
]);

export const MAX_SESSION_DURATION_SECONDS = 43_200;

export const votingSessions = pgTable(
  "voting_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 255 }).notNull(),
    type: votingSessionType("type").notNull(),
    durationSeconds: integer("duration_seconds").notNull(),
    status: votingSessionStatus("status").notNull().default("DRAFT"),
    remainingMs: integer("remaining_ms"),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "voting_sessions_duration_seconds_check",
      sql`${table.durationSeconds} BETWEEN 1 AND ${sql.raw(String(MAX_SESSION_DURATION_SECONDS))}`,
    ),
    check(
      "voting_sessions_remaining_ms_check",
      sql`${table.remainingMs} IS NULL OR ${table.remainingMs} BETWEEN 0 AND ${sql.raw(String(MAX_SESSION_DURATION_SECONDS * 1000))}`,
    ),
    check(
      "voting_sessions_timer_state_check",
      sql`(${table.status} = 'RUNNING' AND ${table.deadlineAt} IS NOT NULL AND ${table.remainingMs} IS NULL)
        OR (${table.status} = 'PAUSED' AND ${table.deadlineAt} IS NULL AND ${table.remainingMs} IS NOT NULL AND ${table.pausedAt} IS NOT NULL)
        OR (${table.status} NOT IN ('RUNNING', 'PAUSED') AND ${table.deadlineAt} IS NULL AND ${table.remainingMs} IS NULL)`,
    ),
    index("voting_sessions_event_id_idx").on(table.eventId),
    index("voting_sessions_status_idx").on(table.status),
    uniqueIndex("voting_sessions_one_running_per_event_unique")
      .on(table.eventId)
      .where(sql`${table.status} = 'RUNNING'`),
  ],
);
