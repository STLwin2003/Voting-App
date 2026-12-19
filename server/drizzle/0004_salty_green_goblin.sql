CREATE TABLE "round_one_ballots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"major_id" uuid NOT NULL,
	"king_contestant_id" uuid NOT NULL,
	"king_category" "contestant_category" DEFAULT 'KING' NOT NULL,
	"queen_contestant_id" uuid NOT NULL,
	"queen_category" "contestant_category" DEFAULT 'QUEEN' NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "round_one_ballots_king_category_check" CHECK ("round_one_ballots"."king_category" = 'KING'),
	CONSTRAINT "round_one_ballots_queen_category_check" CHECK ("round_one_ballots"."queen_category" = 'QUEEN'),
	CONSTRAINT "round_one_ballots_distinct_contestants_check" CHECK ("round_one_ballots"."king_contestant_id" <> "round_one_ballots"."queen_contestant_id")
);
--> statement-breakpoint
CREATE TABLE "round_one_participation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"voter_id" uuid NOT NULL,
	"major_id" uuid NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "round_one_participation_session_voter_major_unique" UNIQUE("session_id","voter_id","major_id")
);
--> statement-breakpoint
CREATE TABLE "round_one_session_majors" (
	"session_id" uuid NOT NULL,
	"major_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "round_one_session_majors_session_major_key" UNIQUE("session_id","major_id")
);
--> statement-breakpoint
ALTER TABLE "contestants" ADD CONSTRAINT "contestants_id_major_category_unique" UNIQUE("id","major_id","category");
--> statement-breakpoint
ALTER TABLE "round_one_ballots" ADD CONSTRAINT "round_one_ballots_scope_fk" FOREIGN KEY ("session_id","major_id") REFERENCES "public"."round_one_session_majors"("session_id","major_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_ballots" ADD CONSTRAINT "round_one_ballots_king_contestant_fk" FOREIGN KEY ("king_contestant_id","major_id","king_category") REFERENCES "public"."contestants"("id","major_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_ballots" ADD CONSTRAINT "round_one_ballots_queen_contestant_fk" FOREIGN KEY ("queen_contestant_id","major_id","queen_category") REFERENCES "public"."contestants"("id","major_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_participation" ADD CONSTRAINT "round_one_participation_voter_id_users_id_fk" FOREIGN KEY ("voter_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_participation" ADD CONSTRAINT "round_one_participation_scope_fk" FOREIGN KEY ("session_id","major_id") REFERENCES "public"."round_one_session_majors"("session_id","major_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_session_majors" ADD CONSTRAINT "round_one_session_majors_session_id_voting_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."voting_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_session_majors" ADD CONSTRAINT "round_one_session_majors_major_id_majors_id_fk" FOREIGN KEY ("major_id") REFERENCES "public"."majors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "round_one_ballots_scope_idx" ON "round_one_ballots" USING btree ("session_id","major_id");--> statement-breakpoint
CREATE INDEX "round_one_participation_voter_session_idx" ON "round_one_participation" USING btree ("voter_id","session_id");--> statement-breakpoint
CREATE INDEX "round_one_session_majors_major_idx" ON "round_one_session_majors" USING btree ("major_id");--> statement-breakpoint
LOCK TABLE public.voting_sessions IN SHARE MODE;
--> statement-breakpoint
LOCK TABLE public.majors IN SHARE MODE;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM "voting_sessions" AS s
		WHERE s."type" = 'ROUND_1' AND s."status" = 'RUNNING'
	) AND NOT EXISTS (SELECT 1 FROM "majors" WHERE "is_active" = true) THEN
		RAISE EXCEPTION 'Cannot backfill Round 1 session scopes because there are no active majors';
	END IF;
END $$;
--> statement-breakpoint
INSERT INTO "round_one_session_majors" ("session_id", "major_id")
SELECT s."id", m."id"
FROM "voting_sessions" AS s
CROSS JOIN "majors" AS m
WHERE s."type" = 'ROUND_1'
	AND s."status" = 'RUNNING'
	AND m."is_active" = true
ON CONFLICT ("session_id", "major_id") DO NOTHING;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM "voting_sessions" AS s
		WHERE s."type" = 'ROUND_1'
			AND s."status" = 'RUNNING'
			AND NOT EXISTS (
				SELECT 1 FROM "round_one_session_majors" AS scope
				WHERE scope."session_id" = s."id"
			)
	) THEN
		RAISE EXCEPTION 'Round 1 scope backfill left a RUNNING session without required majors';
	END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION "reject_round_one_scope_mutation"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	RAISE EXCEPTION 'Round 1 required-major snapshots are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_session_majors_immutable"
BEFORE UPDATE OR DELETE ON "round_one_session_majors"
FOR EACH ROW EXECUTE FUNCTION "reject_round_one_scope_mutation"();
--> statement-breakpoint
CREATE FUNCTION "validate_round_one_scope_insert"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	session_status "voting_session_status";
	session_type "voting_session_type";
	session_started_at timestamp with time zone;
BEGIN
	SELECT "status", "type", "started_at" INTO session_status, session_type, session_started_at
	FROM "voting_sessions" WHERE "id" = NEW."session_id" FOR UPDATE;
	IF session_status IS DISTINCT FROM 'READY' OR session_type IS DISTINCT FROM 'ROUND_1' OR session_started_at IS NOT NULL THEN
		RAISE EXCEPTION 'Round 1 required-major scopes can only be created before session start';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_session_majors_insert_guard"
BEFORE INSERT ON "round_one_session_majors"
FOR EACH ROW EXECUTE FUNCTION "validate_round_one_scope_insert"();
--> statement-breakpoint
CREATE FUNCTION "reject_round_one_ballot_mutation"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	RAISE EXCEPTION 'Submitted Round 1 ballots are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_ballots_immutable"
BEFORE UPDATE OR DELETE ON "round_one_ballots"
FOR EACH ROW EXECUTE FUNCTION "reject_round_one_ballot_mutation"();
