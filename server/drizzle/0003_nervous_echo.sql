CREATE TYPE "public"."voting_session_status" AS ENUM('DRAFT', 'READY', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."voting_session_type" AS ENUM('ROUND_1', 'ROUND_2', 'TIE_BREAK');--> statement-breakpoint
CREATE TABLE "voting_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"type" "voting_session_type" NOT NULL,
	"duration_seconds" integer NOT NULL,
	"status" "voting_session_status" DEFAULT 'DRAFT' NOT NULL,
	"remaining_ms" integer,
	"deadline_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voting_sessions_duration_seconds_check" CHECK ("voting_sessions"."duration_seconds" BETWEEN 1 AND 43200),
	CONSTRAINT "voting_sessions_remaining_ms_check" CHECK ("voting_sessions"."remaining_ms" IS NULL OR "voting_sessions"."remaining_ms" BETWEEN 0 AND 43200000),
	CONSTRAINT "voting_sessions_timer_state_check" CHECK (("voting_sessions"."status" = 'RUNNING' AND "voting_sessions"."deadline_at" IS NOT NULL AND "voting_sessions"."remaining_ms" IS NULL)
        OR ("voting_sessions"."status" = 'PAUSED' AND "voting_sessions"."deadline_at" IS NULL AND "voting_sessions"."remaining_ms" IS NOT NULL AND "voting_sessions"."paused_at" IS NOT NULL)
        OR ("voting_sessions"."status" NOT IN ('RUNNING', 'PAUSED') AND "voting_sessions"."deadline_at" IS NULL AND "voting_sessions"."remaining_ms" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "voting_sessions" ADD CONSTRAINT "voting_sessions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voting_sessions_event_id_idx" ON "voting_sessions" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "voting_sessions_status_idx" ON "voting_sessions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "voting_sessions_one_running_per_event_unique" ON "voting_sessions" USING btree ("event_id") WHERE "voting_sessions"."status" = 'RUNNING';
