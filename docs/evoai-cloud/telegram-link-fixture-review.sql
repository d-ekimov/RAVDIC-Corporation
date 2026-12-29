-- Isolated linking-state rehearsal. No live bot token, bot traffic, QR or external service.
-- The bot proof entry is not granted to the account gateway. A later separately authorized
-- trusted Telegram ingress must verify official private-chat updates and sender identity.
BEGIN;
CREATE SCHEMA ravdic_evoai_telegram_private;
REVOKE ALL ON SCHEMA ravdic_evoai_telegram_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_telegram_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','fixture')));
INSERT INTO ravdic_evoai_telegram_private.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_telegram_private.attempts(
 attempt uuid PRIMARY KEY,subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 app_session_id uuid NOT NULL REFERENCES ravdic_desktop_grant_private.app_sessions(id) ON DELETE CASCADE,
 link_hash bytea NOT NULL UNIQUE CHECK(octet_length(link_hash)=32),
 code_mac bytea NOT NULL CHECK(octet_length(code_mac)=32),
 state text NOT NULL CHECK(state IN('pending','ready','linked','expired','cancelled')),
 failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 5),
 telegram_id text CHECK(telegram_id ~ '^[1-9][0-9]{0,15}$'),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),expires_at timestamptz NOT NULL,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes')
);
CREATE TABLE ravdic_evoai_telegram_private.links(
 subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 telegram_id text NOT NULL CHECK(telegram_id ~ '^[1-9][0-9]{0,15}$'),
 linked_at timestamptz NOT NULL DEFAULT statement_timestamp(),revoked_at timestamptz
);
CREATE UNIQUE INDEX one_active_telegram_account ON ravdic_evoai_telegram_private.links(telegram_id) WHERE revoked_at IS NULL;
ALTER TABLE ravdic_evoai_telegram_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_telegram_private.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_telegram_private.links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_telegram_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_evoai_telegram_private.fixture_enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.control WHERE singleton AND mode='fixture');
$f$;
CREATE FUNCTION ravdic_evoai_telegram_private.start_link(p_access text,p_attempt uuid,p_link_hash bytea,p_code_mac bytea,p_expires timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 IF NOT ravdic_evoai_telegram_private.fixture_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF p_attempt IS NULL OR octet_length(p_link_hash) IS DISTINCT FROM 32 OR octet_length(p_code_mac) IS DISTINCT FROM 32 OR p_expires IS NULL OR p_expires<=statement_timestamp() OR p_expires>statement_timestamp()+interval '5 minutes' THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.subject_id=x.subject_id AND l.revoked_at IS NULL) THEN RETURN jsonb_build_object('status',409);END IF;
 UPDATE ravdic_evoai_telegram_private.attempts a SET state='cancelled',telegram_id=NULL WHERE a.subject_id=x.subject_id AND a.state IN('pending','ready');
 INSERT INTO ravdic_evoai_telegram_private.attempts(attempt,subject_id,app_session_id,link_hash,code_mac,state,expires_at) VALUES(p_attempt,x.subject_id,x.session_id,p_link_hash,p_code_mac,'pending',p_expires);
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('userId',x.subject_id,'attempt',p_attempt,'expires',floor(extract(epoch FROM p_expires)*1000)::bigint,'state','pending'));
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.bot_verified_fixture(p_link_hash bytea,p_code_mac bytea,p_telegram_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_telegram_private.fixture_enabled() OR octet_length(p_link_hash) IS DISTINCT FROM 32 OR octet_length(p_code_mac) IS DISTINCT FROM 32 OR coalesce(p_telegram_id,'')!~'^[1-9][0-9]{0,15}$' THEN RETURN false;END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.link_hash=p_link_hash AND x.state='pending' AND x.expires_at>statement_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN false;END IF;
 IF a.code_mac<>p_code_mac THEN
  UPDATE ravdic_evoai_telegram_private.attempts x SET failures=failures+1,state=CASE WHEN failures+1>=5 THEN 'cancelled' ELSE 'pending' END WHERE x.attempt=a.attempt;RETURN false;
 END IF;
 IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.telegram_id=p_telegram_id AND l.revoked_at IS NULL) THEN RETURN false;END IF;
 UPDATE ravdic_evoai_telegram_private.attempts x SET state='ready',telegram_id=p_telegram_id WHERE x.attempt=a.attempt;
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.link_json(a ravdic_evoai_telegram_private.attempts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT jsonb_build_object('userId',a.subject_id,'attempt',a.attempt,'expires',floor(extract(epoch FROM a.expires_at)*1000)::bigint,
 'state',CASE WHEN a.state IN('pending','ready') AND a.expires_at<=statement_timestamp() THEN 'expired' ELSE a.state END)
 || CASE WHEN a.telegram_id IS NOT NULL AND a.state IN('ready','linked') AND (a.state='linked' OR a.expires_at>statement_timestamp())
 THEN jsonb_build_object('identity','Telegram ID '||a.telegram_id) ELSE '{}'::jsonb END;
$f$;
CREATE FUNCTION ravdic_evoai_telegram_private.link_status(p_access text,p_attempt uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.fixture_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts z WHERE z.attempt=p_attempt AND z.subject_id=x.subject_id AND z.app_session_id=x.session_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_telegram_private.link_json(a));
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.confirm_link(p_access text,p_attempt uuid,p_identity text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_telegram_private.fixture_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts z WHERE z.attempt=p_attempt AND z.subject_id=x.subject_id AND z.app_session_id=x.session_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 IF p_identity IS DISTINCT FROM 'Telegram ID '||a.telegram_id THEN RETURN jsonb_build_object('status',409);END IF;
 IF a.state='linked' AND EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.subject_id=x.subject_id AND l.telegram_id=a.telegram_id AND l.revoked_at IS NULL) THEN RETURN jsonb_build_object('status',200,'data',ravdic_evoai_telegram_private.link_json(a));END IF;
 IF a.state<>'ready' OR a.expires_at<=statement_timestamp() THEN RETURN jsonb_build_object('status',409);END IF;
 BEGIN
 INSERT INTO ravdic_evoai_telegram_private.links AS l(subject_id,telegram_id) VALUES(x.subject_id,a.telegram_id)
 ON CONFLICT(subject_id) DO UPDATE SET telegram_id=excluded.telegram_id,linked_at=statement_timestamp(),revoked_at=NULL WHERE l.revoked_at IS NOT NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409);END IF;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);END;
 UPDATE ravdic_evoai_telegram_private.attempts z SET state='linked' WHERE z.attempt=a.attempt RETURNING * INTO a;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_telegram_private.link_json(a));
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.cancel_link(p_access text,p_attempt uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND OR NOT ravdic_evoai_telegram_private.fixture_enabled() THEN RETURN false;END IF;
 UPDATE ravdic_evoai_telegram_private.attempts a SET state='cancelled',telegram_id=NULL WHERE a.attempt=p_attempt AND a.subject_id=x.subject_id AND a.app_session_id=x.session_id AND a.state IN('pending','ready','cancelled');
 RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.unlink(p_access text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND OR NOT ravdic_evoai_telegram_private.fixture_enabled() THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN false;END IF;
 DELETE FROM ravdic_evoai_telegram_private.links l WHERE l.subject_id=x.subject_id;
 UPDATE ravdic_evoai_telegram_private.attempts a SET state='cancelled',telegram_id=NULL WHERE a.subject_id=x.subject_id AND a.state IN('pending','ready','linked');
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.bot_attempt_fixture(p_link_hash bytea) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT a.attempt FROM ravdic_evoai_telegram_private.attempts a JOIN ravdic_desktop_grant_private.app_sessions z ON z.id=a.app_session_id AND z.subject_id=a.subject_id
 WHERE ravdic_evoai_telegram_private.fixture_enabled() AND octet_length(p_link_hash)=32 AND a.link_hash=p_link_hash AND a.state='pending' AND a.expires_at>statement_timestamp() AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z);
$f$;
CREATE FUNCTION ravdic_evoai_telegram_private.prune_attempts(p_limit integer) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n bigint;BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'Invalid limit';END IF;
 DELETE FROM ravdic_evoai_telegram_private.attempts a WHERE a.attempt IN(SELECT x.attempt FROM ravdic_evoai_telegram_private.attempts x WHERE x.expires_at<=statement_timestamp() ORDER BY x.expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_telegram_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
ROLLBACK;
