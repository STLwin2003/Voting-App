-- Deployment: quiesce older application instances that can start voting sessions before applying this migration.
-- Keep them stopped until updated code is deployed; legacy code cannot create the required Round 2 finalist snapshot.
-- Resolve existing RUNNING ROUND_2 sessions administratively, then retry; this migration never changes them.
-- Existing DRAFT/READY ROUND_2 sessions remain untouched and must receive a valid source before they can start.
-- Drizzle runs this migration in one transaction; SHARE blocks legacy session writes until trigger installation commits.
LOCK TABLE public.voting_sessions IN SHARE MODE;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.voting_sessions AS existing_session
		WHERE existing_session."type" = 'ROUND_2' AND existing_session."status" = 'RUNNING'
	) THEN
		RAISE EXCEPTION 'Resolve legacy RUNNING ROUND_2 sessions before applying the Round 2 schema migration';
	END IF;
END $$;
--> statement-breakpoint
CREATE TYPE "public"."round_one_resolution_method" AS ENUM('DIRECT', 'TIE_BREAK');--> statement-breakpoint
CREATE TYPE "public"."round_one_result_status" AS ENUM('READY', 'TIED', 'NO_VOTES', 'CONFIRMED');--> statement-breakpoint
CREATE TABLE "round_one_confirmed_winners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_session_id" uuid NOT NULL,
	"major_id" uuid NOT NULL,
	"category" "contestant_category" NOT NULL,
	"contestant_id" uuid NOT NULL,
	"resolution_method" "round_one_resolution_method" NOT NULL,
	"resolution_session_id" uuid,
	"confirmed_by" uuid NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "round_one_confirmed_winners_scope_unique" UNIQUE("source_session_id","major_id","category"),
	CONSTRAINT "round_one_confirmed_winners_provenance_unique" UNIQUE("id","source_session_id","major_id","category","contestant_id"),
	CONSTRAINT "round_one_confirmed_winners_resolution_session_check" CHECK (("round_one_confirmed_winners"."resolution_method" = 'DIRECT' AND "round_one_confirmed_winners"."resolution_session_id" IS NULL)
      OR ("round_one_confirmed_winners"."resolution_method" = 'TIE_BREAK' AND "round_one_confirmed_winners"."resolution_session_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "round_one_result_candidates" (
	"scope_id" uuid NOT NULL,
	"source_session_id" uuid NOT NULL,
	"major_id" uuid NOT NULL,
	"category" "contestant_category" NOT NULL,
	"contestant_id" uuid NOT NULL,
	"vote_count" integer NOT NULL,
	CONSTRAINT "round_one_result_candidates_scope_contestant_unique" UNIQUE("scope_id","contestant_id"),
	CONSTRAINT "round_one_result_candidates_provenance_unique" UNIQUE("source_session_id","major_id","category","contestant_id"),
	CONSTRAINT "round_one_result_candidates_vote_count_check" CHECK ("round_one_result_candidates"."vote_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "round_one_result_scopes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_session_id" uuid NOT NULL,
	"major_id" uuid NOT NULL,
	"category" "contestant_category" NOT NULL,
	"status" "round_one_result_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "round_one_result_scopes_source_major_category_unique" UNIQUE("source_session_id","major_id","category"),
	CONSTRAINT "round_one_result_scopes_identity_unique" UNIQUE("id","source_session_id","major_id","category")
);
--> statement-breakpoint
-- Ballots contain selections only; no voter ID or precise timestamp join key.
CREATE TABLE "round_two_ballots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"king_contestant_id" uuid NOT NULL,
	"king_category" "contestant_category" DEFAULT 'KING' NOT NULL,
	"queen_contestant_id" uuid NOT NULL,
	"queen_category" "contestant_category" DEFAULT 'QUEEN' NOT NULL,
	CONSTRAINT "round_two_ballots_king_category_check" CHECK ("round_two_ballots"."king_category" = 'KING'),
	CONSTRAINT "round_two_ballots_queen_category_check" CHECK ("round_two_ballots"."queen_category" = 'QUEEN'),
	CONSTRAINT "round_two_ballots_distinct_contestants_check" CHECK ("round_two_ballots"."king_contestant_id" <> "round_two_ballots"."queen_contestant_id")
);
--> statement-breakpoint
CREATE TABLE "round_two_finalists" (
	"session_id" uuid NOT NULL,
	"source_round_one_session_id" uuid NOT NULL,
	"contestant_id" uuid NOT NULL,
	"category" "contestant_category" NOT NULL,
	"source_major_id" uuid NOT NULL,
	"confirmed_winner_id" uuid NOT NULL,
	"bib_number_snapshot" varchar(100) NOT NULL,
	"display_name_snapshot" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "round_two_finalists_session_contestant_unique" UNIQUE("session_id","contestant_id"),
	CONSTRAINT "round_two_finalists_session_major_category_unique" UNIQUE("session_id","source_major_id","category"),
	CONSTRAINT "round_two_finalists_session_contestant_category_unique" UNIQUE("session_id","contestant_id","category")
);
--> statement-breakpoint
-- The application must insert participation and ballot in one transaction; this separation is not cryptographic anonymity.
CREATE TABLE "round_two_participation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"voter_id" uuid NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "round_two_participation_session_voter_unique" UNIQUE("session_id","voter_id")
);
--> statement-breakpoint
CREATE TABLE "round_two_session_sources" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"source_round_one_session_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "round_one_confirmed_winners" ADD CONSTRAINT "round_one_confirmed_winners_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_confirmed_winners" ADD CONSTRAINT "round_one_confirmed_winners_candidate_fk" FOREIGN KEY ("source_session_id","major_id","category","contestant_id") REFERENCES "public"."round_one_result_candidates"("source_session_id","major_id","category","contestant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_confirmed_winners" ADD CONSTRAINT "round_one_confirmed_winners_scope_fk" FOREIGN KEY ("source_session_id","major_id") REFERENCES "public"."round_one_session_majors"("session_id","major_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_confirmed_winners" ADD CONSTRAINT "round_one_confirmed_winners_resolution_session_fk" FOREIGN KEY ("resolution_session_id") REFERENCES "public"."voting_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_result_candidates" ADD CONSTRAINT "round_one_result_candidates_scope_fk" FOREIGN KEY ("scope_id","source_session_id","major_id","category") REFERENCES "public"."round_one_result_scopes"("id","source_session_id","major_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_result_candidates" ADD CONSTRAINT "round_one_result_candidates_contestant_fk" FOREIGN KEY ("contestant_id","major_id","category") REFERENCES "public"."contestants"("id","major_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_one_result_scopes" ADD CONSTRAINT "round_one_result_scopes_required_major_fk" FOREIGN KEY ("source_session_id","major_id") REFERENCES "public"."round_one_session_majors"("session_id","major_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_ballots" ADD CONSTRAINT "round_two_ballots_king_finalist_fk" FOREIGN KEY ("session_id","king_contestant_id","king_category") REFERENCES "public"."round_two_finalists"("session_id","contestant_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_ballots" ADD CONSTRAINT "round_two_ballots_queen_finalist_fk" FOREIGN KEY ("session_id","queen_contestant_id","queen_category") REFERENCES "public"."round_two_finalists"("session_id","contestant_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_finalists" ADD CONSTRAINT "round_two_finalists_session_id_voting_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."voting_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_finalists" ADD CONSTRAINT "round_two_finalists_source_major_id_majors_id_fk" FOREIGN KEY ("source_major_id") REFERENCES "public"."majors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_finalists" ADD CONSTRAINT "round_two_finalists_source_session_fk" FOREIGN KEY ("session_id") REFERENCES "public"."round_two_session_sources"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_finalists" ADD CONSTRAINT "round_two_finalists_confirmed_winner_fk" FOREIGN KEY ("confirmed_winner_id","source_round_one_session_id","source_major_id","category","contestant_id") REFERENCES "public"."round_one_confirmed_winners"("id","source_session_id","major_id","category","contestant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_finalists" ADD CONSTRAINT "round_two_finalists_contestant_fk" FOREIGN KEY ("contestant_id","source_major_id","category") REFERENCES "public"."contestants"("id","major_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_participation" ADD CONSTRAINT "round_two_participation_session_source_fk" FOREIGN KEY ("session_id") REFERENCES "public"."round_two_session_sources"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_participation" ADD CONSTRAINT "round_two_participation_voter_id_users_id_fk" FOREIGN KEY ("voter_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_session_sources" ADD CONSTRAINT "round_two_session_sources_session_id_voting_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."voting_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_two_session_sources" ADD CONSTRAINT "round_two_session_sources_source_round_one_session_id_voting_sessions_id_fk" FOREIGN KEY ("source_round_one_session_id") REFERENCES "public"."voting_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "round_one_confirmed_winners_source_idx" ON "round_one_confirmed_winners" USING btree ("source_session_id","major_id");--> statement-breakpoint
CREATE INDEX "round_one_result_candidates_scope_idx" ON "round_one_result_candidates" USING btree ("scope_id","vote_count");--> statement-breakpoint
CREATE INDEX "round_one_result_scopes_source_idx" ON "round_one_result_scopes" USING btree ("source_session_id","major_id","category");--> statement-breakpoint
CREATE INDEX "round_two_ballots_session_idx" ON "round_two_ballots" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "round_two_finalists_session_category_idx" ON "round_two_finalists" USING btree ("session_id","category");--> statement-breakpoint
CREATE INDEX "round_two_participation_voter_session_idx" ON "round_two_participation" USING btree ("voter_id","session_id");--> statement-breakpoint
CREATE INDEX "round_two_session_sources_source_idx" ON "round_two_session_sources" USING btree ("source_round_one_session_id");
--> statement-breakpoint
CREATE FUNCTION "validate_round_one_result_scope"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	source_type "voting_session_type";
	source_status "voting_session_status";
BEGIN
	SELECT type, status INTO source_type, source_status
	FROM voting_sessions WHERE id = NEW.source_session_id FOR SHARE;
	IF source_type IS DISTINCT FROM 'ROUND_1' OR source_status IS DISTINCT FROM 'COMPLETED' THEN
		RAISE EXCEPTION 'Round 1 results require a completed ROUND_1 source session';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_result_scopes_source_guard"
BEFORE INSERT ON "round_one_result_scopes"
FOR EACH ROW EXECUTE FUNCTION "validate_round_one_result_scope"();
--> statement-breakpoint
CREATE FUNCTION "protect_round_one_result_mutation"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	scope_id_value uuid;
	new_scope_id_value uuid;
BEGIN
	IF TG_TABLE_NAME = 'round_one_result_scopes' THEN
		scope_id_value := COALESCE(OLD.id, NEW.id);
		IF TG_OP = 'UPDATE' THEN new_scope_id_value := NEW.id; END IF;
	ELSE
		scope_id_value := COALESCE(OLD.scope_id, NEW.scope_id);
		IF TG_OP = 'UPDATE' THEN new_scope_id_value := NEW.scope_id; END IF;
		IF TG_OP = 'UPDATE' AND NEW.scope_id IS DISTINCT FROM OLD.scope_id THEN
			RAISE EXCEPTION 'Result candidate scope cannot be changed';
		END IF;
		PERFORM scope.id FROM round_one_result_scopes AS scope
		WHERE scope.id = scope_id_value OR scope.id = new_scope_id_value
		ORDER BY scope.id FOR UPDATE;
	END IF;
	IF EXISTS (
		SELECT 1 FROM round_one_confirmed_winners AS winner
		JOIN round_one_result_candidates AS candidate
			ON candidate.source_session_id = winner.source_session_id
			AND candidate.major_id = winner.major_id
			AND candidate.category = winner.category
			AND candidate.contestant_id = winner.contestant_id
		WHERE (winner.source_session_id, winner.major_id, winner.category) IN (
			SELECT scope.source_session_id, scope.major_id, scope.category
			FROM round_one_result_scopes AS scope
			WHERE scope.id = scope_id_value OR scope.id = new_scope_id_value
		)
	) THEN
		IF TG_TABLE_NAME = 'round_one_result_scopes' AND TG_OP = 'UPDATE'
			AND OLD.status IS DISTINCT FROM 'CONFIRMED' AND NEW.status = 'CONFIRMED'
			AND NEW.id = OLD.id AND NEW.source_session_id = OLD.source_session_id
			AND NEW.major_id = OLD.major_id AND NEW.category = OLD.category THEN
			RETURN NEW;
		END IF;
		RAISE EXCEPTION 'Confirmed Round 1 result records are immutable';
	END IF;
	IF TG_TABLE_NAME = 'round_one_result_scopes' THEN
		IF TG_OP = 'UPDATE' AND NEW.status = 'CONFIRMED' AND NOT EXISTS (
			SELECT 1 FROM round_one_confirmed_winners AS winner
			WHERE winner.source_session_id = NEW.source_session_id
				AND winner.major_id = NEW.major_id AND winner.category = NEW.category
		) THEN
			RAISE EXCEPTION 'A result scope cannot be confirmed without a confirmed winner';
		END IF;
		IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
	ELSE
		IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_result_scopes_immutable_after_confirmation"
BEFORE UPDATE OR DELETE ON "round_one_result_scopes"
FOR EACH ROW EXECUTE FUNCTION "protect_round_one_result_mutation"();
--> statement-breakpoint
CREATE TRIGGER "round_one_result_candidates_immutable_after_confirmation"
BEFORE INSERT OR UPDATE OR DELETE ON "round_one_result_candidates"
FOR EACH ROW EXECUTE FUNCTION "protect_round_one_result_mutation"();
--> statement-breakpoint
CREATE FUNCTION "validate_round_one_confirmed_winner"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	scope_row round_one_result_scopes%ROWTYPE;
	source_event_id uuid;
	actor_role "user_role";
	actor_status "user_status";
	winner_votes integer;
	maximum_votes integer;
	top_candidate_count integer;
	resolution_type "voting_session_type";
	resolution_status "voting_session_status";
	resolution_event_id uuid;
BEGIN
	SELECT * INTO scope_row FROM round_one_result_scopes
	WHERE source_session_id = NEW.source_session_id
		AND major_id = NEW.major_id AND category = NEW.category FOR UPDATE;
	IF NOT FOUND THEN RAISE EXCEPTION 'Round 1 result scope does not exist'; END IF;
	SELECT role, status INTO actor_role, actor_status FROM users WHERE id = NEW.confirmed_by FOR SHARE;
	IF actor_status IS DISTINCT FROM 'ACTIVE'
		OR (actor_role IS DISTINCT FROM 'ADMIN' AND actor_role IS DISTINCT FROM 'SUPER_ADMIN') THEN
		RAISE EXCEPTION 'Only an active Admin or Super Admin can confirm Round 1 winners';
	END IF;
	SELECT event_id INTO source_event_id FROM voting_sessions
	WHERE id = NEW.source_session_id AND type = 'ROUND_1' AND status = 'COMPLETED' FOR SHARE;
	IF NOT FOUND THEN RAISE EXCEPTION 'Winner source must be a completed ROUND_1 session'; END IF;
	IF NEW.category = 'KING' THEN
		IF EXISTS (
			SELECT 1 FROM contestants AS contestant
			LEFT JOIN (
				SELECT king_contestant_id AS contestant_id, count(*)::integer AS votes
				FROM round_one_ballots
				WHERE session_id = NEW.source_session_id AND major_id = NEW.major_id
				GROUP BY king_contestant_id
			) AS tally ON tally.contestant_id = contestant.id
			LEFT JOIN round_one_result_candidates AS recorded
				ON recorded.scope_id = scope_row.id AND recorded.contestant_id = contestant.id
			WHERE contestant.major_id = NEW.major_id AND contestant.category = 'KING'
				AND (recorded.contestant_id IS NULL OR recorded.vote_count <> COALESCE(tally.votes, 0))
		) OR EXISTS (
			SELECT 1 FROM round_one_result_candidates AS recorded
			LEFT JOIN contestants AS contestant ON contestant.id = recorded.contestant_id
			WHERE recorded.scope_id = scope_row.id
				AND (contestant.id IS NULL OR contestant.major_id <> NEW.major_id OR contestant.category <> 'KING')
		) THEN
			RAISE EXCEPTION 'KING result candidate snapshot must include every contestant with the exact Round 1 tally';
		END IF;
	ELSE
		IF EXISTS (
			SELECT 1 FROM contestants AS contestant
			LEFT JOIN (
				SELECT queen_contestant_id AS contestant_id, count(*)::integer AS votes
				FROM round_one_ballots
				WHERE session_id = NEW.source_session_id AND major_id = NEW.major_id
				GROUP BY queen_contestant_id
			) AS tally ON tally.contestant_id = contestant.id
			LEFT JOIN round_one_result_candidates AS recorded
				ON recorded.scope_id = scope_row.id AND recorded.contestant_id = contestant.id
			WHERE contestant.major_id = NEW.major_id AND contestant.category = 'QUEEN'
				AND (recorded.contestant_id IS NULL OR recorded.vote_count <> COALESCE(tally.votes, 0))
		) OR EXISTS (
			SELECT 1 FROM round_one_result_candidates AS recorded
			LEFT JOIN contestants AS contestant ON contestant.id = recorded.contestant_id
			WHERE recorded.scope_id = scope_row.id
				AND (contestant.id IS NULL OR contestant.major_id <> NEW.major_id OR contestant.category <> 'QUEEN')
		) THEN
			RAISE EXCEPTION 'QUEEN result candidate snapshot must include every contestant with the exact Round 1 tally';
		END IF;
	END IF;
	SELECT vote_count INTO winner_votes FROM round_one_result_candidates
	WHERE source_session_id = NEW.source_session_id AND major_id = NEW.major_id
		AND category = NEW.category AND contestant_id = NEW.contestant_id;
	IF winner_votes IS NULL THEN RAISE EXCEPTION 'Winner must be present in the result candidate snapshot'; END IF;
	SELECT max(vote_count) INTO maximum_votes
	FROM round_one_result_candidates
	WHERE source_session_id = NEW.source_session_id AND major_id = NEW.major_id AND category = NEW.category;
	SELECT count(*)::integer INTO top_candidate_count
	FROM round_one_result_candidates
	WHERE source_session_id = NEW.source_session_id AND major_id = NEW.major_id
		AND category = NEW.category AND vote_count = maximum_votes;
	IF NEW.resolution_method = 'DIRECT' THEN
		IF scope_row.status IS DISTINCT FROM 'READY' OR winner_votes <= 0
			OR winner_votes <> maximum_votes OR top_candidate_count <> 1 THEN
			RAISE EXCEPTION 'DIRECT confirmation requires the unique positive Round 1 vote leader';
		END IF;
	ELSE
		IF scope_row.status IS DISTINCT FROM 'TIED' OR winner_votes <= 0
			OR winner_votes <> maximum_votes OR top_candidate_count < 2 THEN
			RAISE EXCEPTION 'TIE_BREAK confirmation requires a contestant from the unresolved top tie';
		END IF;
		SELECT type, status, event_id INTO resolution_type, resolution_status, resolution_event_id
		FROM voting_sessions WHERE id = NEW.resolution_session_id FOR SHARE;
		IF resolution_type IS DISTINCT FROM 'TIE_BREAK' OR resolution_status IS DISTINCT FROM 'COMPLETED'
			OR resolution_event_id IS DISTINCT FROM source_event_id THEN
			RAISE EXCEPTION 'Tie-break resolution must reference a completed TIE_BREAK session for the same event';
		END IF;
		RAISE EXCEPTION 'TIE_BREAK winner confirmation is unavailable until Phase 9 validates tie-break outcomes';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_confirmed_winners_validation"
BEFORE INSERT ON "round_one_confirmed_winners"
FOR EACH ROW EXECUTE FUNCTION "validate_round_one_confirmed_winner"();
--> statement-breakpoint
CREATE FUNCTION "reject_immutable_record_mutation"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	RAISE EXCEPTION '% records are immutable', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_confirmed_winners_immutable"
BEFORE UPDATE OR DELETE ON "round_one_confirmed_winners"
FOR EACH ROW EXECUTE FUNCTION "reject_immutable_record_mutation"();
--> statement-breakpoint
CREATE FUNCTION "mark_round_one_result_scope_confirmed"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	UPDATE round_one_result_scopes
	SET status = 'CONFIRMED', updated_at = clock_timestamp()
	WHERE source_session_id = NEW.source_session_id
		AND major_id = NEW.major_id AND category = NEW.category;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_confirmed_winners_mark_scope"
AFTER INSERT ON "round_one_confirmed_winners"
FOR EACH ROW EXECUTE FUNCTION "mark_round_one_result_scope_confirmed"();
--> statement-breakpoint
CREATE FUNCTION "validate_round_two_session_source"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	target_type "voting_session_type";
	target_event_id uuid;
	target_status "voting_session_status";
	source_type "voting_session_type";
	source_event_id uuid;
	source_status "voting_session_status";
BEGIN
	SELECT type, event_id, status INTO target_type, target_event_id, target_status
	FROM voting_sessions WHERE id = NEW.session_id FOR SHARE;
	SELECT type, event_id, status INTO source_type, source_event_id, source_status
	FROM voting_sessions WHERE id = NEW.source_round_one_session_id FOR SHARE;
	IF target_type IS DISTINCT FROM 'ROUND_2' OR source_type IS DISTINCT FROM 'ROUND_1'
		OR target_event_id IS DISTINCT FROM source_event_id OR source_status IS DISTINCT FROM 'COMPLETED'
		OR target_status NOT IN ('DRAFT', 'READY') THEN
		RAISE EXCEPTION 'Round 2 source must be a completed ROUND_1 session for the same event';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_two_session_sources_validation"
BEFORE INSERT OR UPDATE ON "round_two_session_sources"
FOR EACH ROW EXECUTE FUNCTION "validate_round_two_session_source"();
--> statement-breakpoint
CREATE FUNCTION "validate_round_two_session_identity"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	source_session_id uuid;
	source_type "voting_session_type";
	source_event_id uuid;
	source_status "voting_session_status";
BEGIN
	SELECT source_round_one_session_id INTO source_session_id
	FROM round_two_session_sources WHERE session_id = NEW.id;
	IF source_session_id IS NOT NULL THEN
		SELECT type, event_id, status INTO source_type, source_event_id, source_status
		FROM voting_sessions WHERE id = source_session_id FOR SHARE;
		IF NEW.type IS DISTINCT FROM 'ROUND_2' OR source_type IS DISTINCT FROM 'ROUND_1'
			OR NEW.event_id IS DISTINCT FROM source_event_id OR source_status IS DISTINCT FROM 'COMPLETED' THEN
			RAISE EXCEPTION 'A Round 2 session must retain its completed same-event ROUND_1 source';
		END IF;
	END IF;
	IF NEW.type IS DISTINCT FROM 'ROUND_2'
		AND EXISTS (SELECT 1 FROM round_two_participation WHERE session_id = NEW.id) THEN
		RAISE EXCEPTION 'A session with Round 2 participation must remain ROUND_2';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "voting_sessions_round_two_identity_guard"
BEFORE UPDATE OF event_id, type ON "voting_sessions"
FOR EACH ROW EXECUTE FUNCTION "validate_round_two_session_identity"();
--> statement-breakpoint
CREATE FUNCTION "protect_round_two_session_source"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	target_id uuid;
	target_started_at timestamp with time zone;
BEGIN
	target_id := COALESCE(OLD.session_id, NEW.session_id);
	SELECT started_at INTO target_started_at FROM voting_sessions WHERE id = target_id FOR SHARE;
	IF target_started_at IS NOT NULL THEN
		RAISE EXCEPTION 'Round 2 source session cannot change after the session starts';
	END IF;
	IF TG_OP = 'UPDATE'
		AND NEW.source_round_one_session_id IS DISTINCT FROM OLD.source_round_one_session_id
		AND EXISTS (SELECT 1 FROM round_two_finalists WHERE session_id = OLD.session_id) THEN
		RAISE EXCEPTION 'Round 2 source cannot change after finalist rows exist';
	END IF;
	IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_two_session_sources_immutable_after_start"
BEFORE UPDATE OR DELETE ON "round_two_session_sources"
FOR EACH ROW EXECUTE FUNCTION "protect_round_two_session_source"();
--> statement-breakpoint
CREATE FUNCTION "validate_round_two_finalist"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	session_type "voting_session_type";
	session_status "voting_session_status";
	started_at_value timestamp with time zone;
	source_session_id uuid;
	contestant_bib_number varchar(100);
	contestant_name varchar(255);
BEGIN
	SELECT type, status, started_at INTO session_type, session_status, started_at_value
	FROM voting_sessions WHERE id = NEW.session_id FOR SHARE;
	SELECT source_round_one_session_id INTO source_session_id
	FROM round_two_session_sources WHERE session_id = NEW.session_id FOR SHARE;
	SELECT bib_number, name INTO contestant_bib_number, contestant_name
	FROM contestants WHERE id = NEW.contestant_id
		AND major_id = NEW.source_major_id AND category = NEW.category FOR SHARE;
	IF session_type IS DISTINCT FROM 'ROUND_2' OR session_status IS DISTINCT FROM 'READY'
		OR started_at_value IS NOT NULL OR source_session_id IS DISTINCT FROM NEW.source_round_one_session_id
		OR contestant_bib_number IS DISTINCT FROM NEW.bib_number_snapshot
		OR contestant_name IS DISTINCT FROM NEW.display_name_snapshot THEN
		RAISE EXCEPTION 'Finalists may only be created for a READY Round 2 session and its selected source';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_two_finalists_insert_guard"
BEFORE INSERT ON "round_two_finalists"
FOR EACH ROW EXECUTE FUNCTION "validate_round_two_finalist"();
--> statement-breakpoint
CREATE FUNCTION "protect_round_two_finalist_snapshot"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	session_id_value uuid;
	started_at_value timestamp with time zone;
BEGIN
	IF TG_OP = 'UPDATE' THEN
		RAISE EXCEPTION 'Round 2 finalist snapshot rows cannot be updated';
	END IF;
	session_id_value := COALESCE(OLD.session_id, NEW.session_id);
	SELECT started_at INTO started_at_value FROM voting_sessions WHERE id = session_id_value FOR SHARE;
	IF started_at_value IS NOT NULL THEN
		RAISE EXCEPTION 'Round 2 finalist snapshots are immutable after the session starts';
	END IF;
	IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_two_finalists_immutable_after_start"
BEFORE UPDATE OR DELETE ON "round_two_finalists"
FOR EACH ROW EXECUTE FUNCTION "protect_round_two_finalist_snapshot"();
--> statement-breakpoint
CREATE FUNCTION "require_round_two_finalists_before_start"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	source_session_id uuid;
	source_type "voting_session_type";
	source_status "voting_session_status";
	source_event_id uuid;
	expected_finalist_count integer;
	actual_finalist_count integer;
BEGIN
	IF NEW.type = 'ROUND_2' AND NEW.status = 'RUNNING' AND OLD.status IS DISTINCT FROM 'RUNNING' THEN
		SELECT source_round_one_session_id INTO source_session_id
		FROM round_two_session_sources WHERE session_id = NEW.id;
		IF source_session_id IS NULL THEN
			RAISE EXCEPTION 'ROUND_2 cannot start without a selected source ROUND_1 session';
		END IF;
		SELECT type, status, event_id INTO source_type, source_status, source_event_id
		FROM voting_sessions WHERE id = source_session_id FOR SHARE;
		IF source_type IS DISTINCT FROM 'ROUND_1' OR source_status IS DISTINCT FROM 'COMPLETED'
			OR source_event_id IS DISTINCT FROM NEW.event_id THEN
			RAISE EXCEPTION 'ROUND_2 source must be a completed ROUND_1 session for the same event';
		END IF;
		SELECT count(*)::integer * 2 INTO expected_finalist_count
		FROM round_one_session_majors WHERE session_id = source_session_id;
		IF expected_finalist_count = 0 THEN
			RAISE EXCEPTION 'ROUND_2 source has no required major scopes';
		END IF;
		SELECT count(*)::integer INTO actual_finalist_count
		FROM round_two_finalists WHERE session_id = NEW.id;
		IF actual_finalist_count <> expected_finalist_count OR EXISTS (
			SELECT 1 FROM round_two_finalists AS finalist
			LEFT JOIN round_one_confirmed_winners AS winner ON winner.id = finalist.confirmed_winner_id
			LEFT JOIN contestants AS contestant ON contestant.id = finalist.contestant_id
			WHERE finalist.session_id = NEW.id AND (
				finalist.source_round_one_session_id IS DISTINCT FROM source_session_id
				OR winner.source_session_id IS DISTINCT FROM source_session_id
				OR winner.major_id IS DISTINCT FROM finalist.source_major_id
				OR winner.category IS DISTINCT FROM finalist.category
				OR winner.contestant_id IS DISTINCT FROM finalist.contestant_id
				OR contestant.major_id IS DISTINCT FROM finalist.source_major_id
				OR contestant.category IS DISTINCT FROM finalist.category
				OR contestant.bib_number IS DISTINCT FROM finalist.bib_number_snapshot
				OR contestant.name IS DISTINCT FROM finalist.display_name_snapshot
			)
		) OR EXISTS (
			SELECT 1
			FROM round_one_session_majors AS required
			CROSS JOIN (VALUES ('KING'::contestant_category), ('QUEEN'::contestant_category)) AS category(value)
			WHERE required.session_id = source_session_id
				AND NOT EXISTS (
					SELECT 1 FROM round_two_finalists AS finalist
					JOIN round_one_confirmed_winners AS winner
						ON winner.id = finalist.confirmed_winner_id
						AND winner.source_session_id = finalist.source_round_one_session_id
						AND winner.major_id = finalist.source_major_id
						AND winner.category = finalist.category
						AND winner.contestant_id = finalist.contestant_id
					WHERE finalist.session_id = NEW.id
						AND finalist.source_round_one_session_id = source_session_id
						AND finalist.source_major_id = required.major_id
						AND finalist.category = category.value
				)
		) THEN
			RAISE EXCEPTION 'ROUND_2 cannot start without exactly one confirmed KING and QUEEN finalist for every required major';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "voting_sessions_round_two_start_guard"
BEFORE UPDATE OF status ON "voting_sessions"
FOR EACH ROW EXECUTE FUNCTION "require_round_two_finalists_before_start"();
--> statement-breakpoint
CREATE FUNCTION "validate_round_two_participation_session"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	session_type "voting_session_type";
BEGIN
	SELECT type INTO session_type FROM voting_sessions WHERE id = NEW.session_id FOR SHARE;
	IF session_type IS DISTINCT FROM 'ROUND_2' THEN
		RAISE EXCEPTION 'Round 2 participation must reference a ROUND_2 session';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_two_participation_session_type_guard"
BEFORE INSERT OR UPDATE ON "round_two_participation"
FOR EACH ROW EXECUTE FUNCTION "validate_round_two_participation_session"();
--> statement-breakpoint
CREATE TRIGGER "round_two_ballots_immutable"
BEFORE UPDATE OR DELETE ON "round_two_ballots"
FOR EACH ROW EXECUTE FUNCTION "reject_immutable_record_mutation"();
