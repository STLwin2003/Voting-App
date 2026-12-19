-- Deploy while application instances that can create/start legacy TIE_BREAK sessions are quiesced.
-- SHARE locks block writes to the protected source tables through migration commit.
LOCK TABLE public.voting_sessions, public.round_one_result_scopes, public.round_one_result_candidates,
  public.round_one_confirmed_winners IN SHARE MODE;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.voting_sessions WHERE type = 'TIE_BREAK' AND status IN ('RUNNING', 'PAUSED')) THEN
    RAISE EXCEPTION 'Resolve legacy RUNNING or PAUSED TIE_BREAK sessions before applying Phase 9';
  END IF;
END $$;
--> statement-breakpoint
CREATE TYPE "public"."tie_break_result_status" AS ENUM('RESOLVED', 'TIED', 'NO_VOTES');--> statement-breakpoint
CREATE TABLE "tie_break_ballots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"contestant_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tie_break_finalists" (
	"session_id" uuid NOT NULL,
	"source_result_scope_id" uuid NOT NULL,
	"source_round_one_session_id" uuid NOT NULL,
	"major_id" uuid NOT NULL,
	"category" "contestant_category" NOT NULL,
	"contestant_id" uuid NOT NULL,
	"bib_number_snapshot" varchar(100) NOT NULL,
	"display_name_snapshot" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tie_break_finalists_session_contestant_unique" UNIQUE("session_id","contestant_id"),
	CONSTRAINT "tie_break_finalists_session_contestant_identity_unique" UNIQUE("session_id","contestant_id","major_id","category")
);
--> statement-breakpoint
CREATE TABLE "tie_break_participation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"voter_id" uuid NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tie_break_participation_session_voter_unique" UNIQUE("session_id","voter_id")
);
--> statement-breakpoint
CREATE TABLE "tie_break_result_candidates" (
	"session_id" uuid NOT NULL,
	"contestant_id" uuid NOT NULL,
	"vote_count" integer NOT NULL,
	CONSTRAINT "tie_break_result_candidates_session_contestant_unique" UNIQUE("session_id","contestant_id"),
	CONSTRAINT "tie_break_result_candidates_vote_count_check" CHECK ("tie_break_result_candidates"."vote_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tie_break_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"status" "tie_break_result_status" NOT NULL,
	"winner_contestant_id" uuid,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tie_break_results_session_id_unique" UNIQUE("session_id"),
	CONSTRAINT "tie_break_results_winner_status_check" CHECK (("tie_break_results"."status" = 'RESOLVED' AND "tie_break_results"."winner_contestant_id" IS NOT NULL) OR ("tie_break_results"."status" IN ('TIED', 'NO_VOTES') AND "tie_break_results"."winner_contestant_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "tie_break_sessions" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"source_result_scope_id" uuid NOT NULL,
	"source_round_one_session_id" uuid NOT NULL,
	"major_id" uuid NOT NULL,
	"category" "contestant_category" NOT NULL,
	"round_number" integer NOT NULL,
	"previous_session_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tie_break_sessions_scope_round_unique" UNIQUE("source_result_scope_id","round_number"),
	CONSTRAINT "tie_break_sessions_session_identity_unique" UNIQUE("session_id","source_result_scope_id","source_round_one_session_id","major_id","category"),
	CONSTRAINT "tie_break_sessions_round_number_check" CHECK ("tie_break_sessions"."round_number" > 0),
	CONSTRAINT "tie_break_sessions_predecessor_check" CHECK (("tie_break_sessions"."round_number" = 1 AND "tie_break_sessions"."previous_session_id" IS NULL) OR ("tie_break_sessions"."round_number" > 1 AND "tie_break_sessions"."previous_session_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "tie_break_ballots" ADD CONSTRAINT "tie_break_ballots_finalist_fk" FOREIGN KEY ("session_id","contestant_id") REFERENCES "public"."tie_break_finalists"("session_id","contestant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_finalists" ADD CONSTRAINT "tie_break_finalists_session_identity_fk" FOREIGN KEY ("session_id","source_result_scope_id","source_round_one_session_id","major_id","category") REFERENCES "public"."tie_break_sessions"("session_id","source_result_scope_id","source_round_one_session_id","major_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_finalists" ADD CONSTRAINT "tie_break_finalists_contestant_fk" FOREIGN KEY ("contestant_id","major_id","category") REFERENCES "public"."contestants"("id","major_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_participation" ADD CONSTRAINT "tie_break_participation_session_id_tie_break_sessions_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."tie_break_sessions"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_participation" ADD CONSTRAINT "tie_break_participation_voter_id_users_id_fk" FOREIGN KEY ("voter_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_result_candidates" ADD CONSTRAINT "tie_break_result_candidates_result_fk" FOREIGN KEY ("session_id") REFERENCES "public"."tie_break_results"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_result_candidates" ADD CONSTRAINT "tie_break_result_candidates_finalist_fk" FOREIGN KEY ("session_id","contestant_id") REFERENCES "public"."tie_break_finalists"("session_id","contestant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_results" ADD CONSTRAINT "tie_break_results_session_fk" FOREIGN KEY ("session_id") REFERENCES "public"."tie_break_sessions"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_results" ADD CONSTRAINT "tie_break_results_winner_finalist_fk" FOREIGN KEY ("session_id","winner_contestant_id") REFERENCES "public"."tie_break_finalists"("session_id","contestant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_sessions" ADD CONSTRAINT "tie_break_sessions_session_id_voting_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."voting_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_sessions" ADD CONSTRAINT "tie_break_sessions_source_scope_fk" FOREIGN KEY ("source_result_scope_id","source_round_one_session_id","major_id","category") REFERENCES "public"."round_one_result_scopes"("id","source_session_id","major_id","category") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tie_break_sessions" ADD CONSTRAINT "tie_break_sessions_previous_session_fk" FOREIGN KEY ("previous_session_id") REFERENCES "public"."tie_break_sessions"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tie_break_ballots_session_idx" ON "tie_break_ballots" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "tie_break_finalists_session_category_idx" ON "tie_break_finalists" USING btree ("session_id","category");--> statement-breakpoint
CREATE INDEX "tie_break_participation_voter_session_idx" ON "tie_break_participation" USING btree ("voter_id","session_id");--> statement-breakpoint
CREATE INDEX "tie_break_result_candidates_session_votes_idx" ON "tie_break_result_candidates" USING btree ("session_id","vote_count");--> statement-breakpoint
CREATE INDEX "tie_break_sessions_source_idx" ON "tie_break_sessions" USING btree ("source_result_scope_id","round_number");
--> statement-breakpoint
CREATE FUNCTION "tie_break_candidate_is_eligible"(target_session_id uuid, target_contestant_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE
AS $$
DECLARE
  metadata tie_break_sessions%ROWTYPE;
  previous_status tie_break_result_status;
  maximum_votes integer;
  leader_count integer;
BEGIN
  SELECT * INTO metadata FROM tie_break_sessions WHERE session_id = target_session_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF metadata.round_number = 1 THEN
    SELECT max(vote_count), count(*) FILTER (WHERE vote_count = (SELECT max(vote_count)
      FROM round_one_result_candidates WHERE scope_id = metadata.source_result_scope_id))::integer
      INTO maximum_votes, leader_count
      FROM round_one_result_candidates WHERE scope_id = metadata.source_result_scope_id;
    RETURN maximum_votes > 0 AND leader_count >= 2 AND EXISTS (
      SELECT 1 FROM round_one_result_candidates WHERE scope_id = metadata.source_result_scope_id
        AND contestant_id = target_contestant_id AND vote_count = maximum_votes
    );
  END IF;
  SELECT result.status INTO previous_status FROM tie_break_results AS result
    WHERE result.session_id = metadata.previous_session_id;
  IF previous_status = 'NO_VOTES' THEN
    RETURN EXISTS (SELECT 1 FROM tie_break_finalists
      WHERE session_id = metadata.previous_session_id AND contestant_id = target_contestant_id);
  END IF;
  IF previous_status <> 'TIED' THEN RETURN false; END IF;
  SELECT max(vote_count), count(*) FILTER (WHERE vote_count = (SELECT max(vote_count)
    FROM tie_break_result_candidates WHERE session_id = metadata.previous_session_id))::integer
    INTO maximum_votes, leader_count
    FROM tie_break_result_candidates WHERE session_id = metadata.previous_session_id;
  RETURN maximum_votes > 0 AND leader_count >= 2 AND EXISTS (
    SELECT 1 FROM tie_break_result_candidates WHERE session_id = metadata.previous_session_id
      AND contestant_id = target_contestant_id AND vote_count = maximum_votes
  );
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "validate_tie_break_session"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  source_status round_one_result_status;
  source_type voting_session_type;
  source_session_status voting_session_status;
  source_event_id uuid;
  target_type voting_session_type;
  target_status voting_session_status;
  target_event_id uuid;
  target_started_at timestamp with time zone;
  previous_identity tie_break_sessions%ROWTYPE;
  previous_metadata tie_break_sessions%ROWTYPE;
  previous_session_type voting_session_type;
  previous_session_status voting_session_status;
  previous_event_id uuid;
  previous_result_status tie_break_result_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Tie-break chain provenance is immutable';
  END IF;
  SELECT status INTO source_status FROM round_one_result_scopes
    WHERE id = NEW.source_result_scope_id FOR UPDATE;
  IF source_status IS DISTINCT FROM 'TIED' THEN
    RAISE EXCEPTION 'Tie-break sessions require an unresolved tied Round 1 scope';
  END IF;
  SELECT type, status, event_id INTO source_type, source_session_status, source_event_id
    FROM voting_sessions WHERE id = NEW.source_round_one_session_id FOR SHARE;
  IF source_type IS DISTINCT FROM 'ROUND_1' OR source_session_status IS DISTINCT FROM 'COMPLETED'
    OR EXISTS (SELECT 1 FROM round_one_confirmed_winners WHERE source_session_id = NEW.source_round_one_session_id
      AND major_id = NEW.major_id AND category = NEW.category) THEN
    RAISE EXCEPTION 'Tie-break source must be an unresolved completed Round 1 result';
  END IF;
  SELECT type, status, event_id, started_at INTO target_type, target_status, target_event_id, target_started_at
    FROM voting_sessions WHERE id = NEW.session_id FOR SHARE;
  IF target_type IS DISTINCT FROM 'TIE_BREAK' OR target_status NOT IN ('DRAFT', 'READY')
    OR target_started_at IS NOT NULL OR target_event_id IS DISTINCT FROM source_event_id THEN
    RAISE EXCEPTION 'Tie-break session must be an unstarted TIE_BREAK session for the source event';
  END IF;
  IF NEW.round_number = 1 THEN
    IF NEW.previous_session_id IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM round_one_result_candidates candidate
      WHERE candidate.scope_id = NEW.source_result_scope_id
        AND candidate.vote_count = (SELECT max(vote_count) FROM round_one_result_candidates WHERE scope_id = NEW.source_result_scope_id)
      GROUP BY candidate.scope_id HAVING max(candidate.vote_count) > 0 AND count(*) >= 2
    ) THEN
      RAISE EXCEPTION 'First tie-break round requires a positive Round 1 top tie';
    END IF;
  ELSE
    -- Match result refresh ordering: lock the previous voting session before its metadata and result.
    SELECT * INTO previous_identity FROM tie_break_sessions WHERE session_id = NEW.previous_session_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Previous tie-break session is missing'; END IF;
    SELECT type, status, event_id INTO previous_session_type, previous_session_status, previous_event_id
      FROM voting_sessions WHERE id = NEW.previous_session_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Previous tie-break voting session is missing'; END IF;
    SELECT * INTO previous_metadata FROM tie_break_sessions
      WHERE session_id = NEW.previous_session_id FOR UPDATE;
    IF NOT FOUND
      OR previous_metadata.session_id IS DISTINCT FROM previous_identity.session_id
      OR previous_metadata.source_result_scope_id IS DISTINCT FROM previous_identity.source_result_scope_id
      OR previous_metadata.source_round_one_session_id IS DISTINCT FROM previous_identity.source_round_one_session_id
      OR previous_metadata.major_id IS DISTINCT FROM previous_identity.major_id
      OR previous_metadata.category IS DISTINCT FROM previous_identity.category
      OR previous_metadata.round_number IS DISTINCT FROM previous_identity.round_number
      OR previous_metadata.previous_session_id IS DISTINCT FROM previous_identity.previous_session_id
      OR previous_metadata.source_result_scope_id IS DISTINCT FROM NEW.source_result_scope_id
      OR previous_metadata.source_round_one_session_id IS DISTINCT FROM NEW.source_round_one_session_id
      OR previous_metadata.major_id IS DISTINCT FROM NEW.major_id OR previous_metadata.category IS DISTINCT FROM NEW.category
      OR previous_metadata.round_number <> NEW.round_number - 1 THEN
      RAISE EXCEPTION 'Tie-break round must continue the immediately preceding round in the same chain';
    END IF;
    IF previous_session_type IS DISTINCT FROM 'TIE_BREAK' OR previous_session_status IS DISTINCT FROM 'COMPLETED'
      OR previous_event_id IS DISTINCT FROM source_event_id THEN
      RAISE EXCEPTION 'Only a completed same-event tie-break round can be continued';
    END IF;
    SELECT status INTO previous_result_status FROM tie_break_results
      WHERE session_id = NEW.previous_session_id FOR UPDATE;
    IF NOT FOUND OR previous_result_status NOT IN ('TIED', 'NO_VOTES') THEN
      RAISE EXCEPTION 'Only a completed tied or zero-vote round can be continued';
    END IF;
    IF previous_result_status = 'TIED' AND NOT EXISTS (
      SELECT 1 FROM tie_break_result_candidates candidate
      WHERE candidate.session_id = NEW.previous_session_id
        AND candidate.vote_count = (SELECT max(vote_count) FROM tie_break_result_candidates WHERE session_id = NEW.previous_session_id)
      GROUP BY candidate.session_id HAVING max(candidate.vote_count) > 0 AND count(*) >= 2
    ) THEN
      RAISE EXCEPTION 'Previous tie-break result is incomplete';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_sessions_validation"
BEFORE INSERT OR UPDATE OR DELETE ON "tie_break_sessions"
FOR EACH ROW EXECUTE FUNCTION "validate_tie_break_session"();
--> statement-breakpoint
CREATE FUNCTION "validate_tie_break_finalist"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_status voting_session_status;
  target_started_at timestamp with time zone;
  contestant_bib varchar(100);
  contestant_name varchar(255);
  expected boolean;
  metadata tie_break_sessions%ROWTYPE;
BEGIN
  SELECT * INTO metadata FROM tie_break_sessions WHERE session_id = NEW.session_id FOR SHARE;
  SELECT status, started_at INTO target_status, target_started_at FROM voting_sessions
    WHERE id = NEW.session_id FOR SHARE;
  IF target_status IS DISTINCT FROM 'READY' OR target_started_at IS NOT NULL
    OR NEW.source_result_scope_id IS DISTINCT FROM metadata.source_result_scope_id
    OR NEW.source_round_one_session_id IS DISTINCT FROM metadata.source_round_one_session_id
    OR NEW.major_id IS DISTINCT FROM metadata.major_id OR NEW.category IS DISTINCT FROM metadata.category THEN
    RAISE EXCEPTION 'Tie-break finalists must match an unstarted READY session source';
  END IF;
  expected := tie_break_candidate_is_eligible(NEW.session_id, NEW.contestant_id);
  IF NOT expected THEN RAISE EXCEPTION 'Contestant is not eligible from the immediately preceding tie-break result'; END IF;
  IF metadata.round_number = 1 THEN
    SELECT bib_number, name INTO contestant_bib, contestant_name FROM contestants
      WHERE id = NEW.contestant_id AND major_id = NEW.major_id AND category = NEW.category FOR SHARE;
    IF contestant_bib IS DISTINCT FROM NEW.bib_number_snapshot OR contestant_name IS DISTINCT FROM NEW.display_name_snapshot THEN
      RAISE EXCEPTION 'Tie-break finalist snapshot does not match the contestant registry';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM tie_break_finalists WHERE session_id = metadata.previous_session_id
      AND contestant_id = NEW.contestant_id AND bib_number_snapshot = NEW.bib_number_snapshot
      AND display_name_snapshot = NEW.display_name_snapshot) THEN
      RAISE EXCEPTION 'Later tie-break rounds must preserve the preceding finalist snapshot';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_finalists_insert_guard"
BEFORE INSERT ON "tie_break_finalists"
FOR EACH ROW EXECUTE FUNCTION "validate_tie_break_finalist"();
--> statement-breakpoint
CREATE FUNCTION "protect_tie_break_finalists"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE started_at_value timestamp with time zone;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Tie-break finalist snapshots cannot be updated'; END IF;
  SELECT started_at INTO started_at_value FROM voting_sessions WHERE id = OLD.session_id FOR SHARE;
  IF started_at_value IS NOT NULL THEN RAISE EXCEPTION 'Started tie-break finalist snapshots are immutable'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_finalists_immutable_after_start"
BEFORE UPDATE OR DELETE ON "tie_break_finalists"
FOR EACH ROW EXECUTE FUNCTION "protect_tie_break_finalists"();
--> statement-breakpoint
CREATE FUNCTION "require_tie_break_finalists_before_start"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  metadata tie_break_sessions%ROWTYPE;
  expected_count integer;
  actual_count integer;
  previous_status tie_break_result_status;
BEGIN
  IF NEW.type = 'TIE_BREAK' AND NEW.status = 'RUNNING' AND OLD.status IS DISTINCT FROM 'RUNNING' THEN
    SELECT * INTO metadata FROM tie_break_sessions WHERE session_id = NEW.id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TIE_BREAK cannot start without an authoritative source'; END IF;
    IF metadata.round_number = 1 THEN
      SELECT count(*)::integer INTO expected_count FROM round_one_result_candidates AS candidate
        WHERE candidate.scope_id = metadata.source_result_scope_id AND candidate.vote_count = (
          SELECT max(vote_count) FROM round_one_result_candidates WHERE scope_id = metadata.source_result_scope_id);
      IF expected_count < 2 OR NOT EXISTS (SELECT 1 FROM round_one_result_candidates
        WHERE scope_id = metadata.source_result_scope_id AND vote_count > 0) THEN
        RAISE EXCEPTION 'Round 1 source no longer contains a positive tie';
      END IF;
    ELSE
      SELECT status INTO previous_status FROM tie_break_results WHERE session_id = metadata.previous_session_id FOR SHARE;
      IF previous_status = 'TIED' THEN
        SELECT count(*)::integer INTO expected_count FROM tie_break_result_candidates AS candidate
          WHERE candidate.session_id = metadata.previous_session_id AND candidate.vote_count = (
            SELECT max(vote_count) FROM tie_break_result_candidates WHERE session_id = metadata.previous_session_id);
        IF expected_count < 2 THEN RAISE EXCEPTION 'Previous tie-break result is incomplete'; END IF;
      ELSIF previous_status = 'NO_VOTES' THEN
        SELECT count(*)::integer INTO expected_count FROM tie_break_finalists WHERE session_id = metadata.previous_session_id;
      ELSE
        RAISE EXCEPTION 'Previous tie-break round is unresolved or invalid';
      END IF;
    END IF;
    SELECT count(*)::integer INTO actual_count FROM tie_break_finalists WHERE session_id = NEW.id;
    IF expected_count = 0 OR actual_count <> expected_count OR EXISTS (
      SELECT 1 FROM tie_break_finalists finalist WHERE finalist.session_id = NEW.id
        AND NOT tie_break_candidate_is_eligible(NEW.id, finalist.contestant_id)
    ) OR EXISTS (
      SELECT 1 FROM (
        SELECT contestant_id FROM round_one_result_candidates AS candidate
        WHERE metadata.round_number = 1 AND candidate.scope_id = metadata.source_result_scope_id
          AND candidate.vote_count = (SELECT max(vote_count) FROM round_one_result_candidates WHERE scope_id = metadata.source_result_scope_id)
        UNION ALL
        SELECT contestant_id FROM tie_break_result_candidates AS candidate
        WHERE metadata.round_number > 1 AND previous_status = 'TIED'
          AND candidate.session_id = metadata.previous_session_id
          AND candidate.vote_count = (SELECT max(vote_count) FROM tie_break_result_candidates WHERE session_id = metadata.previous_session_id)
        UNION ALL
        SELECT contestant_id FROM tie_break_finalists AS previous
        WHERE metadata.round_number > 1 AND previous_status = 'NO_VOTES'
          AND previous.session_id = metadata.previous_session_id
      ) expected
      WHERE NOT EXISTS (SELECT 1 FROM tie_break_finalists actual
        WHERE actual.session_id = NEW.id AND actual.contestant_id = expected.contestant_id)
    ) THEN
      RAISE EXCEPTION 'TIE_BREAK cannot start without the complete current eligible contestant snapshot';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_start_snapshot_guard"
BEFORE UPDATE OF status ON "voting_sessions"
FOR EACH ROW EXECUTE FUNCTION "require_tie_break_finalists_before_start"();
--> statement-breakpoint
CREATE FUNCTION "protect_tie_break_result_source"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE scope_id_value uuid;
BEGIN
  IF TG_TABLE_NAME = 'round_one_result_scopes' THEN scope_id_value := COALESCE(OLD.id, NEW.id);
  ELSE scope_id_value := COALESCE(OLD.scope_id, NEW.scope_id); END IF;
  IF EXISTS (SELECT 1 FROM tie_break_sessions WHERE source_result_scope_id = scope_id_value) THEN
    IF TG_TABLE_NAME = 'round_one_result_scopes' AND TG_OP = 'UPDATE'
      AND OLD.status = 'TIED' AND NEW.status = 'CONFIRMED'
      AND EXISTS (SELECT 1 FROM round_one_confirmed_winners WHERE source_session_id = OLD.source_session_id
        AND major_id = OLD.major_id AND category = OLD.category AND resolution_method = 'TIE_BREAK') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Round 1 tie source is immutable after tie-break chain creation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "round_one_result_scopes_tie_break_source_guard"
BEFORE UPDATE OR DELETE ON "round_one_result_scopes"
FOR EACH ROW EXECUTE FUNCTION "protect_tie_break_result_source"();
--> statement-breakpoint
CREATE TRIGGER "round_one_result_candidates_tie_break_source_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "round_one_result_candidates"
FOR EACH ROW EXECUTE FUNCTION "protect_tie_break_result_source"();
--> statement-breakpoint
CREATE FUNCTION "validate_tie_break_participation"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE session_type voting_session_type; session_status voting_session_status; session_deadline timestamp with time zone;
  voter_role user_role; voter_status user_status;
BEGIN
  SELECT type, status, deadline_at INTO session_type, session_status, session_deadline
    FROM voting_sessions WHERE id = NEW.session_id FOR SHARE;
  SELECT role, status INTO voter_role, voter_status FROM users WHERE id = NEW.voter_id FOR SHARE;
  IF voter_role IS DISTINCT FROM 'STUDENT' OR voter_status IS DISTINCT FROM 'ACTIVE'
    OR session_type IS DISTINCT FROM 'TIE_BREAK' OR session_status IS DISTINCT FROM 'RUNNING'
    OR NEW.accepted_at > session_deadline OR NEW.accepted_at > clock_timestamp() THEN
    RAISE EXCEPTION 'Participation requires an active student and an accepting TIE_BREAK session';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_participation_session_guard"
BEFORE INSERT OR UPDATE ON "tie_break_participation"
FOR EACH ROW EXECUTE FUNCTION "validate_tie_break_participation"();
--> statement-breakpoint
CREATE TRIGGER "tie_break_participation_immutable"
BEFORE UPDATE OR DELETE ON "tie_break_participation"
FOR EACH ROW EXECUTE FUNCTION "reject_immutable_record_mutation"();
--> statement-breakpoint
CREATE FUNCTION "validate_tie_break_ballot"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE session_type voting_session_type; session_status voting_session_status; session_deadline timestamp with time zone;
  event_status_value event_status;
BEGIN
  SELECT session.type, session.status, session.deadline_at, event.status
    INTO session_type, session_status, session_deadline, event_status_value
    FROM voting_sessions AS session INNER JOIN events AS event ON event.id = session.event_id
    WHERE session.id = NEW.session_id FOR SHARE OF session;
  IF session_type IS DISTINCT FROM 'TIE_BREAK' OR session_status IS DISTINCT FROM 'RUNNING'
    OR event_status_value IS DISTINCT FROM 'ACTIVE'
    OR (SELECT count(*) FROM tie_break_ballots WHERE session_id = NEW.session_id) >=
      (SELECT count(*) FROM tie_break_participation WHERE session_id = NEW.session_id AND accepted_at <= session_deadline) THEN
    RAISE EXCEPTION 'Ballot requires an active event, running session, and unpaired accepted participation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_ballots_session_guard"
BEFORE INSERT ON "tie_break_ballots"
FOR EACH ROW EXECUTE FUNCTION "validate_tie_break_ballot"();
--> statement-breakpoint
CREATE TRIGGER "tie_break_ballots_immutable"
BEFORE UPDATE OR DELETE ON "tie_break_ballots"
FOR EACH ROW EXECUTE FUNCTION "reject_immutable_record_mutation"();
--> statement-breakpoint
CREATE FUNCTION "validate_tie_break_result"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE session_type voting_session_type; session_status voting_session_status; session_deadline timestamp with time zone;
  max_votes integer; leader_count integer; winner_id uuid; ballot_count integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.session_id IS DISTINCT FROM OLD.session_id THEN RAISE EXCEPTION 'Tie-break result identity is immutable'; END IF;
  SELECT type, status, deadline_at INTO session_type, session_status, session_deadline
    FROM voting_sessions WHERE id = NEW.session_id FOR UPDATE;
  IF session_type IS DISTINCT FROM 'TIE_BREAK' OR session_status IS DISTINCT FROM 'COMPLETED' THEN
    RAISE EXCEPTION 'Tie-break results require a completed TIE_BREAK session';
  END IF;
  IF EXISTS (SELECT 1 FROM tie_break_sessions later WHERE later.previous_session_id = NEW.session_id)
    OR EXISTS (SELECT 1 FROM round_one_confirmed_winners WHERE resolution_session_id = NEW.session_id) THEN
    RAISE EXCEPTION 'A tie-break result is immutable after continuation or confirmation';
  END IF;
  SELECT count(*)::integer INTO ballot_count FROM tie_break_ballots WHERE session_id = NEW.session_id;
  SELECT max(votes), count(*) FILTER (WHERE votes = (SELECT max(vote_count) FROM (
      SELECT finalist.contestant_id, count(ballot.id)::integer AS vote_count
      FROM tie_break_finalists finalist LEFT JOIN tie_break_ballots ballot
        ON ballot.session_id = finalist.session_id AND ballot.contestant_id = finalist.contestant_id
      WHERE finalist.session_id = NEW.session_id GROUP BY finalist.contestant_id
    ) totals))::integer
    INTO max_votes, leader_count
    FROM (SELECT finalist.contestant_id, count(ballot.id)::integer AS votes
      FROM tie_break_finalists finalist LEFT JOIN tie_break_ballots ballot
        ON ballot.session_id = finalist.session_id AND ballot.contestant_id = finalist.contestant_id
      WHERE finalist.session_id = NEW.session_id GROUP BY finalist.contestant_id) totals;
  SELECT contestant_id INTO winner_id FROM (
    SELECT finalist.contestant_id, count(ballot.id)::integer AS votes
    FROM tie_break_finalists finalist LEFT JOIN tie_break_ballots ballot
      ON ballot.session_id = finalist.session_id AND ballot.contestant_id = finalist.contestant_id
    WHERE finalist.session_id = NEW.session_id GROUP BY finalist.contestant_id
  ) totals WHERE votes = max_votes LIMIT 1;
  IF ballot_count = 0 THEN
    IF NEW.status IS DISTINCT FROM 'NO_VOTES' OR NEW.winner_contestant_id IS NOT NULL THEN RAISE EXCEPTION 'Zero-vote tie-break result cannot have a winner'; END IF;
  ELSIF leader_count = 1 AND max_votes > 0 THEN
    IF NEW.status IS DISTINCT FROM 'RESOLVED' OR NEW.winner_contestant_id IS DISTINCT FROM winner_id THEN RAISE EXCEPTION 'Resolved tie-break result must record the unique positive leader'; END IF;
  ELSE
    IF NEW.status IS DISTINCT FROM 'TIED' OR NEW.winner_contestant_id IS NOT NULL THEN RAISE EXCEPTION 'Tied tie-break result cannot have a winner'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_results_validation"
BEFORE INSERT OR UPDATE ON "tie_break_results"
FOR EACH ROW EXECUTE FUNCTION "validate_tie_break_result"();
--> statement-breakpoint
CREATE FUNCTION "validate_tie_break_result_candidate"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE actual_votes integer;
BEGIN
  SELECT count(*)::integer INTO actual_votes FROM tie_break_ballots
    WHERE session_id = NEW.session_id AND contestant_id = NEW.contestant_id;
  IF actual_votes IS DISTINCT FROM NEW.vote_count THEN RAISE EXCEPTION 'Tie-break result candidate count does not match accepted ballots'; END IF;
  IF EXISTS (SELECT 1 FROM tie_break_sessions later WHERE later.previous_session_id = NEW.session_id)
    OR EXISTS (SELECT 1 FROM round_one_confirmed_winners WHERE resolution_session_id = NEW.session_id) THEN
    RAISE EXCEPTION 'Tie-break result candidates are immutable after continuation or confirmation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_result_candidates_validation"
BEFORE INSERT OR UPDATE ON "tie_break_result_candidates"
FOR EACH ROW EXECUTE FUNCTION "validate_tie_break_result_candidate"();
--> statement-breakpoint
CREATE FUNCTION "protect_tie_break_result_candidate_delete"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM tie_break_sessions later WHERE later.previous_session_id = OLD.session_id)
    OR EXISTS (SELECT 1 FROM round_one_confirmed_winners WHERE resolution_session_id = OLD.session_id) THEN
    RAISE EXCEPTION 'Tie-break result candidates are immutable after continuation or confirmation';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_result_candidates_delete_guard"
BEFORE DELETE ON "tie_break_result_candidates"
FOR EACH ROW EXECUTE FUNCTION "protect_tie_break_result_candidate_delete"();
--> statement-breakpoint
CREATE FUNCTION "check_tie_break_result_candidate_completeness"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE result_session_id uuid; expected_count integer; actual_count integer;
BEGIN
  result_session_id := NEW.session_id;
  SELECT count(*)::integer INTO expected_count FROM tie_break_finalists WHERE session_id = result_session_id;
  SELECT count(*)::integer INTO actual_count FROM tie_break_result_candidates WHERE session_id = result_session_id;
  IF expected_count = 0 OR actual_count <> expected_count OR EXISTS (
    SELECT 1 FROM tie_break_finalists finalist WHERE finalist.session_id = result_session_id
      AND NOT EXISTS (SELECT 1 FROM tie_break_result_candidates candidate
        WHERE candidate.session_id = result_session_id AND candidate.contestant_id = finalist.contestant_id)
  ) THEN RAISE EXCEPTION 'Tie-break result snapshot must include every eligible contestant'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "tie_break_results_candidate_completeness"
AFTER INSERT OR UPDATE ON "tie_break_results"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "check_tie_break_result_candidate_completeness"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "validate_round_one_confirmed_winner"() RETURNS trigger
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
  tie_meta tie_break_sessions%ROWTYPE;
  tie_result tie_break_results%ROWTYPE;
  chain_count integer;
  lowest_round integer;
BEGIN
  SELECT * INTO scope_row FROM round_one_result_scopes
    WHERE source_session_id = NEW.source_session_id AND major_id = NEW.major_id AND category = NEW.category FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Round 1 result scope does not exist'; END IF;
  SELECT role, status INTO actor_role, actor_status FROM users WHERE id = NEW.confirmed_by FOR SHARE;
  IF actor_status IS DISTINCT FROM 'ACTIVE' OR (actor_role IS DISTINCT FROM 'ADMIN' AND actor_role IS DISTINCT FROM 'SUPER_ADMIN') THEN
    RAISE EXCEPTION 'Only an active Admin or Super Admin can confirm Round 1 winners';
  END IF;
  SELECT event_id INTO source_event_id FROM voting_sessions WHERE id = NEW.source_session_id
    AND type = 'ROUND_1' AND status = 'COMPLETED' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Winner source must be a completed ROUND_1 session'; END IF;
  IF NEW.category = 'KING' THEN
    IF EXISTS (
      SELECT 1 FROM contestants contestant
      LEFT JOIN (SELECT king_contestant_id contestant_id, count(*)::integer votes FROM round_one_ballots
        WHERE session_id = NEW.source_session_id AND major_id = NEW.major_id GROUP BY king_contestant_id) tally ON tally.contestant_id = contestant.id
      LEFT JOIN round_one_result_candidates recorded ON recorded.scope_id = scope_row.id AND recorded.contestant_id = contestant.id
      WHERE contestant.major_id = NEW.major_id AND contestant.category = 'KING'
        AND (recorded.contestant_id IS NULL OR recorded.vote_count <> COALESCE(tally.votes, 0))
    ) OR EXISTS (
      SELECT 1 FROM round_one_result_candidates recorded LEFT JOIN contestants contestant ON contestant.id = recorded.contestant_id
      WHERE recorded.scope_id = scope_row.id AND (contestant.id IS NULL OR contestant.major_id <> NEW.major_id OR contestant.category <> 'KING')
    ) THEN RAISE EXCEPTION 'KING result candidate snapshot must include every contestant with the exact Round 1 tally'; END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM contestants contestant
      LEFT JOIN (SELECT queen_contestant_id contestant_id, count(*)::integer votes FROM round_one_ballots
        WHERE session_id = NEW.source_session_id AND major_id = NEW.major_id GROUP BY queen_contestant_id) tally ON tally.contestant_id = contestant.id
      LEFT JOIN round_one_result_candidates recorded ON recorded.scope_id = scope_row.id AND recorded.contestant_id = contestant.id
      WHERE contestant.major_id = NEW.major_id AND contestant.category = 'QUEEN'
        AND (recorded.contestant_id IS NULL OR recorded.vote_count <> COALESCE(tally.votes, 0))
    ) OR EXISTS (
      SELECT 1 FROM round_one_result_candidates recorded LEFT JOIN contestants contestant ON contestant.id = recorded.contestant_id
      WHERE recorded.scope_id = scope_row.id AND (contestant.id IS NULL OR contestant.major_id <> NEW.major_id OR contestant.category <> 'QUEEN')
    ) THEN RAISE EXCEPTION 'QUEEN result candidate snapshot must include every contestant with the exact Round 1 tally'; END IF;
  END IF;
  SELECT vote_count INTO winner_votes FROM round_one_result_candidates WHERE source_session_id = NEW.source_session_id
    AND major_id = NEW.major_id AND category = NEW.category AND contestant_id = NEW.contestant_id;
  IF winner_votes IS NULL THEN RAISE EXCEPTION 'Winner must be present in the result candidate snapshot'; END IF;
  SELECT max(vote_count) INTO maximum_votes FROM round_one_result_candidates
    WHERE source_session_id = NEW.source_session_id AND major_id = NEW.major_id AND category = NEW.category;
  SELECT count(*)::integer INTO top_candidate_count FROM round_one_result_candidates WHERE source_session_id = NEW.source_session_id
    AND major_id = NEW.major_id AND category = NEW.category AND vote_count = maximum_votes;
  IF NEW.resolution_method = 'DIRECT' THEN
    IF scope_row.status IS DISTINCT FROM 'READY' OR winner_votes <= 0 OR winner_votes <> maximum_votes OR top_candidate_count <> 1 THEN
      RAISE EXCEPTION 'DIRECT confirmation requires the unique positive Round 1 vote leader';
    END IF;
    IF NEW.resolution_session_id IS NOT NULL THEN RAISE EXCEPTION 'DIRECT confirmation cannot reference a resolution session'; END IF;
  ELSE
    IF scope_row.status IS DISTINCT FROM 'TIED' OR winner_votes <= 0 OR winner_votes <> maximum_votes OR top_candidate_count < 2 THEN
      RAISE EXCEPTION 'TIE_BREAK confirmation requires a contestant from the unresolved top tie';
    END IF;
    SELECT type, status, event_id INTO resolution_type, resolution_status, resolution_event_id
      FROM voting_sessions WHERE id = NEW.resolution_session_id FOR SHARE;
    IF resolution_type IS DISTINCT FROM 'TIE_BREAK' OR resolution_status IS DISTINCT FROM 'COMPLETED'
      OR resolution_event_id IS DISTINCT FROM source_event_id THEN RAISE EXCEPTION 'Tie-break resolution must be a completed same-event session'; END IF;
    SELECT * INTO tie_meta FROM tie_break_sessions WHERE session_id = NEW.resolution_session_id FOR SHARE;
    SELECT * INTO tie_result FROM tie_break_results WHERE session_id = NEW.resolution_session_id FOR SHARE;
    IF tie_meta.source_result_scope_id IS DISTINCT FROM scope_row.id OR tie_meta.source_round_one_session_id IS DISTINCT FROM NEW.source_session_id
      OR tie_meta.major_id IS DISTINCT FROM NEW.major_id OR tie_meta.category IS DISTINCT FROM NEW.category
      OR tie_result.status IS DISTINCT FROM 'RESOLVED' OR tie_result.winner_contestant_id IS DISTINCT FROM NEW.contestant_id THEN
      RAISE EXCEPTION 'TIE_BREAK winner must match a resolved result in the correct source scope';
    END IF;
    IF EXISTS (SELECT 1 FROM tie_break_sessions later WHERE later.source_result_scope_id = scope_row.id
      AND later.round_number > tie_meta.round_number) THEN RAISE EXCEPTION 'Only the final tie-break round can resolve the source tie'; END IF;
    WITH RECURSIVE chain AS (
      SELECT session_id, previous_session_id, source_result_scope_id, round_number FROM tie_break_sessions WHERE session_id = NEW.resolution_session_id
      UNION ALL
      SELECT previous.session_id, previous.previous_session_id, previous.source_result_scope_id, previous.round_number
        FROM tie_break_sessions previous JOIN chain child ON child.previous_session_id = previous.session_id
    )
    SELECT count(*)::integer, min(round_number) INTO chain_count, lowest_round FROM chain;
    IF chain_count <> tie_meta.round_number OR lowest_round <> 1 THEN RAISE EXCEPTION 'TIE_BREAK provenance chain is incomplete'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "protect_tie_break_result_mutation"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE session_id_value uuid;
BEGIN
  session_id_value := COALESCE(OLD.session_id, NEW.session_id);
  PERFORM session_id FROM tie_break_sessions WHERE session_id = session_id_value FOR UPDATE;
  IF EXISTS (SELECT 1 FROM tie_break_sessions WHERE previous_session_id = session_id_value)
    OR EXISTS (SELECT 1 FROM round_one_confirmed_winners WHERE resolution_session_id = session_id_value) THEN
    RAISE EXCEPTION 'Tie-break results are immutable after continuation or confirmation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tie_break_results_immutable_after_continuation"
BEFORE UPDATE OR DELETE ON "tie_break_results"
FOR EACH ROW EXECUTE FUNCTION "protect_tie_break_result_mutation"();
