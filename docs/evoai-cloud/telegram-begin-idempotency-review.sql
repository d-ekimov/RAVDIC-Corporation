-- Additive, rollback-default candidate after telegram-link-independent-pilot-review.sql.
-- No deployment, no provider calls, no raw token/code/request key. Gateway-only.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $f$ BEGIN
 IF to_regclass('ravdic_evoai_telegram_private.begin_requests') IS NOT NULL
 OR to_regprocedure('ravdic_evoai_telegram_private.start_link(text,uuid,bytea,bytea,timestamptz)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.control WHERE singleton AND mode='disabled')
 OR EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.pilot_subjects UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.attempts UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.links UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.bot_receipts)
 THEN RAISE EXCEPTION 'Telegram begin mapping precondition changed'; END IF;
END $f$;
CREATE TABLE ravdic_evoai_telegram_private.begin_requests(
 request_digest bytea PRIMARY KEY CHECK(octet_length(request_digest)=32),
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 -- Retain the session identity as a replay tombstone even after app session cleanup.
 -- Every usable response still requires authenticate_registered_access on that exact live session.
 app_session_id uuid NOT NULL,
 attempt uuid NOT NULL UNIQUE,
 key_version text NOT NULL CHECK(key_version~'^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$'),
 state text NOT NULL CHECK(state IN('reserved','committed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes')
);
CREATE UNIQUE INDEX one_uncommitted_begin_per_subject ON ravdic_evoai_telegram_private.begin_requests(subject_id) WHERE state='reserved';
ALTER TABLE ravdic_evoai_telegram_private.begin_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_evoai_telegram_private.begin_requests FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway,ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
-- request_digest is a stable HMAC of the bounded HTTP Idempotency-Key under a gateway-only
-- digest domain; never raw, never derived from rotating access token. It is globally unique
-- during this retained pilot to reject cross-session reuse without disclosing metadata.
CREATE FUNCTION ravdic_evoai_telegram_private.reserve_begin(
 p_access text,p_request_digest bytea,p_candidate_attempt uuid,p_key_version text,p_candidate_expiry timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_telegram_private.begin_requests%ROWTYPE;a ravdic_evoai_telegram_private.attempts%ROWTYPE;actual_expiry timestamptz;
BEGIN
 IF NOT ravdic_evoai_telegram_private.pilot_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF octet_length(p_request_digest) IS DISTINCT FROM 32 OR p_candidate_attempt IS NULL OR coalesce(p_key_version,'')!~'^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$' OR p_candidate_expiry IS NULL OR p_candidate_expiry<=clock_timestamp() OR p_candidate_expiry>clock_timestamp()+interval '5 minutes' THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('telegram-begin-request:'||encode(p_request_digest,'hex'),0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 SELECT * INTO r FROM ravdic_evoai_telegram_private.begin_requests q WHERE q.request_digest=p_request_digest FOR UPDATE;
 IF FOUND THEN
  SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
  IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
  IF r.subject_id<>x.subject_id OR r.app_session_id<>x.session_id OR r.state='cancelled' OR r.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409);END IF;
  IF r.state='committed' THEN
   SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts z WHERE z.attempt=r.attempt AND z.subject_id=x.subject_id AND z.app_session_id=x.session_id AND z.expires_at=r.expires_at AND z.state IN('pending','ready');
   IF NOT FOUND THEN RETURN jsonb_build_object('status',409);END IF;
  END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.subject_id=x.subject_id AND l.revoked_at IS NULL) OR EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.begin_requests q WHERE q.attempt=p_candidate_attempt) OR EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.attempts z WHERE z.attempt=p_candidate_attempt) THEN RETURN jsonb_build_object('status',409);END IF;
  SELECT least(p_candidate_expiry,s.allowed_until) INTO actual_expiry FROM ravdic_evoai_telegram_private.pilot_subjects s WHERE s.subject_id=x.subject_id AND s.enabled;
  IF NOT FOUND OR actual_expiry<=clock_timestamp() OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
  -- New keys cancel prior *uncommitted* reservations only. Existing committed attempts
  -- remain usable until the new request actually commits, so a failed issuance is non-destructive.
  UPDATE ravdic_evoai_telegram_private.begin_requests q SET state='cancelled' WHERE q.subject_id=x.subject_id AND q.state='reserved';
  INSERT INTO ravdic_evoai_telegram_private.begin_requests(request_digest,subject_id,app_session_id,attempt,key_version,state,expires_at)
  VALUES(p_request_digest,x.subject_id,x.session_id,p_candidate_attempt,p_key_version,'reserved',actual_expiry)
  RETURNING * INTO r;
 END IF;
 -- Internal gateway response, never return sessionId or keyVersion to the HTTP client.
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('userId',r.subject_id,'sessionId',r.app_session_id,'attempt',r.attempt,'keyVersion',r.key_version,'expires',floor(extract(epoch FROM r.expires_at)*1000)::bigint,'committed',r.state='committed'));
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.commit_begin(
 p_access text,p_request_digest bytea,p_attempt uuid,p_key_version text,p_link_hash bytea,p_code_mac bytea
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_telegram_private.begin_requests%ROWTYPE;a ravdic_evoai_telegram_private.attempts%ROWTYPE;
BEGIN
 IF NOT ravdic_evoai_telegram_private.pilot_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF octet_length(p_request_digest) IS DISTINCT FROM 32 OR p_attempt IS NULL OR coalesce(p_key_version,'')!~'^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$' OR octet_length(p_link_hash) IS DISTINCT FROM 32 OR octet_length(p_code_mac) IS DISTINCT FROM 32 THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('telegram-begin-request:'||encode(p_request_digest,'hex'),0));
 SELECT * INTO r FROM ravdic_evoai_telegram_private.begin_requests q WHERE q.request_digest=p_request_digest FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 IF r.subject_id<>x.subject_id OR r.app_session_id<>x.session_id OR r.attempt<>p_attempt OR r.key_version<>p_key_version OR r.state='cancelled' OR r.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409);END IF;
 IF r.state='committed' THEN
  SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts z WHERE z.attempt=r.attempt AND z.subject_id=x.subject_id AND z.app_session_id=x.session_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status',409);END IF;
  SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
  IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
  IF x.session_id<>r.app_session_id OR a.state NOT IN('pending','ready') OR a.expires_at<>r.expires_at OR r.expires_at<=clock_timestamp() OR a.link_hash<>p_link_hash OR a.code_mac<>p_code_mac THEN RETURN jsonb_build_object('status',409);END IF;
  RETURN jsonb_build_object('status',200,'data',ravdic_evoai_telegram_private.link_json(a));
 END IF;
 -- Lock all old active attempts before rechecking the authority and expiry (bot ingress
 -- can hold these rows). No old attempt is changed unless this reservation commits.
 PERFORM 1 FROM ravdic_evoai_telegram_private.attempts z WHERE z.subject_id=x.subject_id AND z.state IN('pending','ready') ORDER BY z.attempt FOR UPDATE;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 IF x.session_id<>r.app_session_id OR r.expires_at<=clock_timestamp() OR EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.subject_id=x.subject_id AND l.revoked_at IS NULL) THEN RETURN jsonb_build_object('status',409);END IF;
 -- A hash collision or attempt identity conflict rolls back the inner savepoint, preserving
 -- old attempts and the uncommitted reservation rather than cancelling a valid link.
 BEGIN
  UPDATE ravdic_evoai_telegram_private.attempts z SET state='cancelled',telegram_id=NULL WHERE z.subject_id=x.subject_id AND z.state IN('pending','ready');
  INSERT INTO ravdic_evoai_telegram_private.attempts(attempt,subject_id,app_session_id,link_hash,code_mac,state,expires_at)
    VALUES(r.attempt,r.subject_id,r.app_session_id,p_link_hash,p_code_mac,'pending',r.expires_at) RETURNING * INTO a;
  UPDATE ravdic_evoai_telegram_private.begin_requests q SET state='committed' WHERE q.request_digest=p_request_digest AND q.state='reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation state drift';END IF;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);END;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_telegram_private.link_json(a));
END $f$;
-- Remove the legacy direct issuance path: no gateway or ingress can bypass mapping.
REVOKE ALL ON FUNCTION ravdic_evoai_telegram_private.start_link(text,uuid,bytea,bytea,timestamptz) FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway,ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
REVOKE ALL ON FUNCTION ravdic_evoai_telegram_private.reserve_begin(text,bytea,uuid,text,timestamptz),ravdic_evoai_telegram_private.commit_begin(text,bytea,uuid,text,bytea,bytea) FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway,ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
GRANT EXECUTE ON FUNCTION ravdic_evoai_telegram_private.reserve_begin(text,bytea,uuid,text,timestamptz),ravdic_evoai_telegram_private.commit_begin(text,bytea,uuid,text,bytea,bytea) TO ravdic_evoai_gateway;
DO $f$ DECLARE r text; f record; BEGIN
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='ravdic_evoai_telegram_private.begin_requests'::regclass)
 OR EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.begin_requests)
 OR ravdic_evoai_telegram_private.pilot_enabled() THEN RAISE EXCEPTION 'begin mapping disabled postcondition';END IF;
 FOR r IN SELECT unnest(ARRAY['anon','authenticated','service_role','ravdic_evoai_gateway','ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa']) LOOP
  IF has_table_privilege(r,'ravdic_evoai_telegram_private.begin_requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'begin mapping table grant';END IF;
  FOR f IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ravdic_evoai_telegram_private' LOOP
   IF has_function_privilege(r,f.oid,'EXECUTE') IS DISTINCT FROM ((r='ravdic_evoai_gateway' AND f.proname IN('reserve_begin','commit_begin','link_status','confirm_link','cancel_link','unlink')) OR (r='ravdic_evoai_telegram_evo' AND f.proname IN('evo_start','evo_pending','evo_code')) OR (r='ravdic_evoai_telegram_vexa' AND f.proname IN('vexa_start','vexa_pending','vexa_code'))) THEN RAISE EXCEPTION 'begin mapping execute drift';END IF;
  END LOOP;
 END LOOP;
END $f$;
ROLLBACK;
