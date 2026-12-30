-- Exact combined default-disabled installer candidate, NO deployment authority.
-- Source: verified rollback-default 063 independent pilot + 064 begin mapping; one transaction.
-- No credentials, usable LOGIN membership, user records, live bot traffic, or production activation.
-- Independent disabled Telegram link pilot; candidate only, rollback by default.
-- No fixture proof functions, login credentials, or external traffic.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $pre$ BEGIN
 IF to_regnamespace('ravdic_evoai_telegram_private') IS NOT NULL
 OR to_regrole('ravdic_evoai_telegram_evo') IS NOT NULL OR to_regrole('ravdic_evoai_telegram_vexa') IS NOT NULL
 OR to_regrole('ravdic_evoai_gateway') IS NULL OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ravdic_evoai_gateway' AND (rolcanlogin OR rolsuper OR rolbypassrls))
 OR to_regclass('auth.users') IS NULL OR to_regclass('ravdic_desktop_grant_private.app_sessions') IS NULL
 OR to_regprocedure('ravdic_desktop_grant_private.authenticate_registered_access(text)') IS NULL
 THEN RAISE EXCEPTION 'Telegram disabled-install preflight drift'; END IF;
END $pre$;
CREATE SCHEMA ravdic_evoai_telegram_private;
REVOKE ALL ON SCHEMA ravdic_evoai_telegram_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_telegram_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot')));
INSERT INTO ravdic_evoai_telegram_private.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_telegram_private.pilot_subjects(
 subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false, allowed_until timestamptz NOT NULL
);
ALTER TABLE ravdic_evoai_telegram_private.pilot_subjects ENABLE ROW LEVEL SECURITY;
CREATE TABLE ravdic_evoai_telegram_private.attempts(
 attempt uuid PRIMARY KEY,subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 app_session_id uuid NOT NULL REFERENCES ravdic_desktop_grant_private.app_sessions(id) ON DELETE CASCADE,
 link_hash bytea NOT NULL UNIQUE CHECK(octet_length(link_hash)=32),
 code_mac bytea NOT NULL CHECK(octet_length(code_mac)=32),
 state text NOT NULL CHECK(state IN('pending','ready','linked','expired','cancelled')),
 failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 5),
 telegram_id text CHECK(telegram_id ~ '^[1-9][0-9]{0,15}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz NOT NULL,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes')
);
CREATE TABLE ravdic_evoai_telegram_private.links(
 subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 telegram_id text NOT NULL CHECK(telegram_id ~ '^[1-9][0-9]{0,15}$'),
 linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),revoked_at timestamptz
);
CREATE UNIQUE INDEX one_active_telegram_account ON ravdic_evoai_telegram_private.links(telegram_id) WHERE revoked_at IS NULL;
ALTER TABLE ravdic_evoai_telegram_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_telegram_private.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_telegram_private.links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_telegram_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_evoai_telegram_private.pilot_enabled() RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.control WHERE singleton AND mode='pilot');
$f$;
CREATE FUNCTION ravdic_evoai_telegram_private.subject_enabled(p_subject uuid) RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $f$
 SELECT ravdic_evoai_telegram_private.pilot_enabled() AND EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.pilot_subjects s WHERE s.subject_id=p_subject AND s.enabled AND s.allowed_until>clock_timestamp());
$f$;
CREATE FUNCTION ravdic_evoai_telegram_private.start_link(p_access text,p_attempt uuid,p_link_hash bytea,p_code_mac bytea,p_expires timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 IF NOT ravdic_evoai_telegram_private.pilot_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF p_attempt IS NULL OR octet_length(p_link_hash) IS DISTINCT FROM 32 OR octet_length(p_code_mac) IS DISTINCT FROM 32 OR p_expires IS NULL OR p_expires<=clock_timestamp() OR p_expires>clock_timestamp()+interval '5 minutes' THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 IF p_expires<=clock_timestamp() THEN RETURN jsonb_build_object('status',400);END IF;
 IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.subject_id=x.subject_id AND l.revoked_at IS NULL) THEN RETURN jsonb_build_object('status',409);END IF;
 UPDATE ravdic_evoai_telegram_private.attempts a SET state='cancelled',telegram_id=NULL WHERE a.subject_id=x.subject_id AND a.state IN('pending','ready');
 INSERT INTO ravdic_evoai_telegram_private.attempts(attempt,subject_id,app_session_id,link_hash,code_mac,state,expires_at) VALUES(p_attempt,x.subject_id,x.session_id,p_link_hash,p_code_mac,'pending',p_expires);
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('userId',x.subject_id,'attempt',p_attempt,'expires',floor(extract(epoch FROM p_expires)*1000)::bigint,'state','pending'));
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.link_json(a ravdic_evoai_telegram_private.attempts) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path='' AS $f$
 SELECT jsonb_build_object('userId',a.subject_id,'attempt',a.attempt,'expires',floor(extract(epoch FROM a.expires_at)*1000)::bigint,
 'state',CASE WHEN a.state IN('pending','ready') AND a.expires_at<=clock_timestamp() THEN 'expired' ELSE a.state END)
 || CASE WHEN a.telegram_id IS NOT NULL AND a.state IN('ready','linked') AND (a.state='linked' OR a.expires_at>clock_timestamp())
 THEN jsonb_build_object('identity','Telegram ID '||a.telegram_id) ELSE '{}'::jsonb END;
$f$;
CREATE FUNCTION ravdic_evoai_telegram_private.link_status(p_access text,p_attempt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_telegram_private.pilot_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts z WHERE z.attempt=p_attempt AND z.subject_id=x.subject_id AND z.app_session_id=x.session_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_telegram_private.link_json(a));
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.confirm_link(p_access text,p_attempt uuid,p_identity text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_telegram_private.pilot_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts z WHERE z.attempt=p_attempt AND z.subject_id=x.subject_id AND z.app_session_id=x.session_id FOR UPDATE;
 IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF x.session_id<>a.app_session_id OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 IF p_identity IS DISTINCT FROM 'Telegram ID '||a.telegram_id THEN RETURN jsonb_build_object('status',409);END IF;
 IF a.state='linked' AND EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.subject_id=x.subject_id AND l.telegram_id=a.telegram_id AND l.revoked_at IS NULL) THEN RETURN jsonb_build_object('status',200,'data',ravdic_evoai_telegram_private.link_json(a));END IF;
 IF a.state<>'ready' OR a.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409);END IF;
 BEGIN
 INSERT INTO ravdic_evoai_telegram_private.links AS l(subject_id,telegram_id) VALUES(x.subject_id,a.telegram_id)
 ON CONFLICT(subject_id) DO UPDATE SET telegram_id=excluded.telegram_id,linked_at=clock_timestamp(),revoked_at=NULL WHERE l.revoked_at IS NOT NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409);END IF;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);END;
 UPDATE ravdic_evoai_telegram_private.attempts z SET state='linked' WHERE z.attempt=a.attempt RETURNING * INTO a;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_telegram_private.link_json(a));
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.cancel_link(p_access text,p_attempt uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record; a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN false;END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts z WHERE z.attempt=p_attempt AND z.subject_id=x.subject_id AND z.app_session_id=x.session_id FOR UPDATE;
 IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN false;END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND OR x.session_id<>a.app_session_id OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN false;END IF;
 UPDATE ravdic_evoai_telegram_private.attempts z SET state='cancelled',telegram_id=NULL WHERE z.attempt=p_attempt AND z.subject_id=x.subject_id AND z.app_session_id=x.session_id AND z.state IN('pending','ready','cancelled');
 RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.unlink(p_access text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN false;END IF;
 DELETE FROM ravdic_evoai_telegram_private.links l WHERE l.subject_id=x.subject_id;
 UPDATE ravdic_evoai_telegram_private.attempts a SET state='cancelled',telegram_id=NULL WHERE a.subject_id=x.subject_id AND a.state IN('pending','ready','linked');
 RETURN true;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_telegram_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
-- Separate, minimum privilege ingress roles; no role LOGIN or membership created.
ALTER TABLE ravdic_evoai_telegram_private.attempts ADD COLUMN bot_key text CHECK(bot_key IN('evo','vexa'));
CREATE UNIQUE INDEX one_active_bot_sender ON ravdic_evoai_telegram_private.attempts(bot_key,telegram_id) WHERE bot_key IS NOT NULL AND telegram_id IS NOT NULL AND state IN('pending','ready');
CREATE TABLE ravdic_evoai_telegram_private.bot_receipts(
 bot_key text NOT NULL CHECK(bot_key IN('evo','vexa')),
 update_id bigint NOT NULL CHECK(update_id>=0 AND update_id<9007199254740991),
 kind text NOT NULL CHECK(kind IN('start','code')),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(bot_key,update_id)
);
ALTER TABLE ravdic_evoai_telegram_private.bot_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_evoai_telegram_private.bot_receipts FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
CREATE ROLE ravdic_evoai_telegram_evo NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE ravdic_evoai_telegram_vexa NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA ravdic_evoai_telegram_private TO ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
CREATE FUNCTION ravdic_evoai_telegram_private.valid_wire_id(p_bot text,p_sender text,p_update bigint) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT coalesce(p_bot IN('evo','vexa') AND p_update>=0 AND p_update<9007199254740991 AND CASE WHEN p_sender~'^[1-9][0-9]{0,15}$' THEN p_sender::numeric<9007199254740992 ELSE false END,false)
$f$;
CREATE FUNCTION ravdic_evoai_telegram_private.claim_bot_start(p_bot text,p_sender text,p_update bigint,p_link_hash bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_evoai_telegram_private.attempts%ROWTYPE;
BEGIN
 IF NOT ravdic_evoai_telegram_private.pilot_enabled() OR NOT ravdic_evoai_telegram_private.valid_wire_id(p_bot,p_sender,p_update) OR octet_length(p_link_hash) IS DISTINCT FROM 32 THEN RETURN false;END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.link_hash=p_link_hash AND x.state='pending' AND x.bot_key IS NULL AND x.telegram_id IS NULL AND x.expires_at>clock_timestamp();
 IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(a.subject_id) OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('telegram-link-sender:'||p_bot||':'||p_sender,0));
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.link_hash=p_link_hash AND x.state='pending' AND x.bot_key IS NULL AND x.telegram_id IS NULL AND x.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(a.subject_id) OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN false;END IF;
 INSERT INTO ravdic_evoai_telegram_private.bot_receipts(bot_key,update_id,kind) VALUES(p_bot,p_update,'start') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.telegram_id=p_sender AND l.revoked_at IS NULL) THEN RETURN false;END IF;
 UPDATE ravdic_evoai_telegram_private.attempts x SET state='expired' WHERE x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state IN('pending','ready') AND x.expires_at<=clock_timestamp();
 IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.attempts x WHERE x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state IN('pending','ready')) THEN RETURN false;END IF;
 UPDATE ravdic_evoai_telegram_private.attempts x SET bot_key=p_bot,telegram_id=p_sender WHERE x.attempt=a.attempt AND x.bot_key IS NULL AND x.telegram_id IS NULL AND x.state='pending';
 RETURN FOUND;
END $f$;
-- The transport calls this only for private verified sender code messages.
-- Return just attempt and link digest, no subject or credentials; gateway-side HMAC key is not in DB.
CREATE FUNCTION ravdic_evoai_telegram_private.bot_pending(p_bot text,p_sender text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_telegram_private.pilot_enabled() OR NOT ravdic_evoai_telegram_private.valid_wire_id(p_bot,p_sender,0) THEN RETURN NULL;END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state IN('pending','ready') AND x.expires_at>clock_timestamp();
 IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(a.subject_id) OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('attempt',a.attempt,'linkHash',encode(a.link_hash,'hex'),'state',a.state);
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.claim_bot_code(p_bot text,p_sender text,p_update bigint,p_attempt uuid,p_code_mac bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_telegram_private.pilot_enabled() OR NOT ravdic_evoai_telegram_private.valid_wire_id(p_bot,p_sender,p_update) OR p_attempt IS NULL OR octet_length(p_code_mac) IS DISTINCT FROM 32 THEN RETURN false;END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.attempt=p_attempt AND x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state='pending' AND x.expires_at>clock_timestamp();
 IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(a.subject_id) OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN false;END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.attempt=p_attempt AND x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state='pending' AND x.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT ravdic_evoai_telegram_private.subject_enabled(a.subject_id) OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN false;END IF;
 INSERT INTO ravdic_evoai_telegram_private.bot_receipts(bot_key,update_id,kind) VALUES(p_bot,p_update,'code') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false;END IF;
 IF a.code_mac<>p_code_mac THEN
  UPDATE ravdic_evoai_telegram_private.attempts x SET failures=failures+1,state=CASE WHEN failures+1>=5 THEN 'cancelled' ELSE 'pending' END WHERE x.attempt=a.attempt;RETURN false;
 END IF;
 IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.telegram_id=p_sender AND l.revoked_at IS NULL) THEN RETURN false;END IF;
 UPDATE ravdic_evoai_telegram_private.attempts x SET state='ready' WHERE x.attempt=a.attempt AND x.state='pending';
 RETURN FOUND;
END $f$;
-- Use distinct least-privilege wrappers; caller cannot select the other bot.
CREATE FUNCTION ravdic_evoai_telegram_private.evo_start(p_sender text,p_update bigint,p_link_hash bytea) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.claim_bot_start('evo',p_sender,p_update,p_link_hash) $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.vexa_start(p_sender text,p_update bigint,p_link_hash bytea) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.claim_bot_start('vexa',p_sender,p_update,p_link_hash) $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.evo_pending(p_sender text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.bot_pending('evo',p_sender) $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.vexa_pending(p_sender text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.bot_pending('vexa',p_sender) $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.evo_code(p_sender text,p_update bigint,p_attempt uuid,p_code_mac bytea) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.claim_bot_code('evo',p_sender,p_update,p_attempt,p_code_mac) $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.vexa_code(p_sender text,p_update bigint,p_attempt uuid,p_code_mac bytea) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.claim_bot_code('vexa',p_sender,p_update,p_attempt,p_code_mac) $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_telegram_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway,ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
GRANT EXECUTE ON FUNCTION ravdic_evoai_telegram_private.evo_start(text,bigint,bytea),ravdic_evoai_telegram_private.evo_pending(text),ravdic_evoai_telegram_private.evo_code(text,bigint,uuid,bytea) TO ravdic_evoai_telegram_evo;
GRANT EXECUTE ON FUNCTION ravdic_evoai_telegram_private.vexa_start(text,bigint,bytea),ravdic_evoai_telegram_private.vexa_pending(text),ravdic_evoai_telegram_private.vexa_code(text,bigint,uuid,bytea) TO ravdic_evoai_telegram_vexa;
GRANT USAGE ON SCHEMA ravdic_evoai_telegram_private TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_evoai_telegram_private.start_link(text,uuid,bytea,bytea,timestamptz),ravdic_evoai_telegram_private.link_status(text,uuid),ravdic_evoai_telegram_private.confirm_link(text,uuid,text),ravdic_evoai_telegram_private.cancel_link(text,uuid),ravdic_evoai_telegram_private.unlink(text) TO ravdic_evoai_gateway;
DO $f$ DECLARE r text; t text; f record; BEGIN
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ravdic_evoai_telegram_private' AND c.relkind='r')<>5
 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ravdic_evoai_telegram_private' AND c.relkind='r' AND NOT c.relrowsecurity)
 OR (SELECT count(*) FROM ravdic_evoai_telegram_private.control WHERE singleton AND mode='disabled')<>1
 OR EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.pilot_subjects UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.attempts UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.links UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.bot_receipts)
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa') AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
 THEN RAISE EXCEPTION 'Telegram disabled-schema postcondition';END IF;
 FOR r IN SELECT unnest(ARRAY['anon','authenticated','service_role','ravdic_evoai_gateway','ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa']) LOOP
  IF has_schema_privilege(r,'ravdic_evoai_telegram_private','USAGE') IS DISTINCT FROM (r IN('ravdic_evoai_gateway','ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa')) THEN RAISE EXCEPTION 'Telegram schema privilege drift';END IF;
  FOR t IN SELECT unnest(ARRAY['control','pilot_subjects','attempts','links','bot_receipts']) LOOP
   IF has_table_privilege(r,'ravdic_evoai_telegram_private.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Telegram direct table privilege drift'; END IF;
  END LOOP;
  FOR f IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ravdic_evoai_telegram_private' LOOP
   IF has_function_privilege(r,f.oid,'EXECUTE') IS DISTINCT FROM ((r='ravdic_evoai_gateway' AND f.proname IN('start_link','link_status','confirm_link','cancel_link','unlink')) OR (r='ravdic_evoai_telegram_evo' AND f.proname IN('evo_start','evo_pending','evo_code')) OR (r='ravdic_evoai_telegram_vexa' AND f.proname IN('vexa_start','vexa_pending','vexa_code'))) THEN RAISE EXCEPTION 'Telegram function privilege drift'; END IF;
  END LOOP;
 END LOOP;
END $f$;
DO $f$ BEGIN
 IF ravdic_evoai_telegram_private.pilot_enabled() OR
 to_regprocedure('ravdic_evoai_telegram_private.bot_verified_fixture(bytea,bytea,text)') IS NOT NULL OR
 to_regprocedure('ravdic_evoai_telegram_private.bot_attempt_fixture(bytea)') IS NOT NULL OR
 has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_telegram_private.pilot_subjects','SELECT,INSERT,UPDATE,DELETE') OR
 has_table_privilege('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_private.pilot_subjects','SELECT,INSERT,UPDATE,DELETE') OR
 has_table_privilege('ravdic_evoai_telegram_vexa','ravdic_evoai_telegram_private.pilot_subjects','SELECT,INSERT,UPDATE,DELETE') OR
 has_function_privilege('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_private.vexa_start(text,bigint,bytea)','EXECUTE') OR
 has_function_privilege('ravdic_evoai_telegram_vexa','ravdic_evoai_telegram_private.evo_start(text,bigint,bytea)','EXECUTE') OR
 has_function_privilege('ravdic_evoai_gateway','ravdic_evoai_telegram_private.evo_start(text,bigint,bytea)','EXECUTE') OR
 has_function_privilege('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_private.confirm_link(text,uuid,text)','EXECUTE') OR
 has_function_privilege('authenticated','ravdic_evoai_telegram_private.evo_pending(text)','EXECUTE') OR
 has_table_privilege('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_private.attempts','SELECT') OR
 has_table_privilege('ravdic_evoai_telegram_vexa','ravdic_evoai_telegram_private.links','SELECT')
 THEN RAISE EXCEPTION 'pilot privilege or enablement drift';END IF;
END $f$;

-- Additive, rollback-default candidate after telegram-link-independent-pilot-review.sql.
-- No deployment, no provider calls, no raw token/code/request key. Gateway-only.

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
DO $post$ DECLARE r text;t text;f record;members integer;creator_admin integer;unsafe integer;BEGIN
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ravdic_evoai_telegram_private' AND c.relkind='r')<>6 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ravdic_evoai_telegram_private' AND c.relkind='r' AND NOT c.relrowsecurity) THEN RAISE EXCEPTION 'Telegram disabled-install table or RLS drift';END IF;
 IF (SELECT count(*) FROM ravdic_evoai_telegram_private.control WHERE singleton AND mode='disabled')<>1
 OR EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.pilot_subjects UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.attempts UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.links UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.bot_receipts UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.begin_requests)
 OR ravdic_evoai_telegram_private.pilot_enabled()
 OR to_regprocedure('ravdic_evoai_telegram_private.bot_verified_fixture(bytea,bytea,text)') IS NOT NULL OR to_regprocedure('ravdic_evoai_telegram_private.bot_attempt_fixture(bytea)') IS NOT NULL
 THEN RAISE EXCEPTION 'Telegram disabled-install data state or fixture drift';END IF;
 IF (SELECT count(*) FROM pg_roles WHERE rolname IN('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa') AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls)<>2 THEN RAISE EXCEPTION 'Telegram disabled-install role attribute drift';END IF;
 -- PostgreSQL 16+ grants a newly created role to a non-superuser CREATEROLE creator
 -- with ADMIN only (SET and INHERIT false). This is administration bookkeeping, not a
 -- usable bot role grant. No actual login member is created by this candidate.
 SELECT count(*)::int,count(*) FILTER(WHERE p.rolname IN('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa') AND g.rolname=current_user AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option AND (gr.rolsuper OR gr.rolname=current_user))::int
 INTO members,creator_admin
 FROM pg_auth_members m JOIN pg_roles p ON p.oid=m.roleid JOIN pg_roles g ON g.oid=m.member JOIN pg_roles gr ON gr.oid=m.grantor
 WHERE p.rolname IN('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa') OR g.rolname IN('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa');
 unsafe:=members-creator_admin;
 RAISE NOTICE 'Telegram role membership metadata: total %, creator-admin-only %, unsafe %',members,creator_admin,unsafe;
 FOR f IN SELECT p.rolname AS bot_role,g.rolname AS member_role,gr.rolname AS grantor_role,m.admin_option,m.inherit_option,m.set_option
 FROM pg_auth_members m JOIN pg_roles p ON p.oid=m.roleid JOIN pg_roles g ON g.oid=m.member JOIN pg_roles gr ON gr.oid=m.grantor
 WHERE p.rolname IN('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa') OR g.rolname IN('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa') LOOP
  RAISE NOTICE 'Telegram role membership % -> % by %, ADMIN %, INHERIT %, SET %',f.bot_role,f.member_role,f.grantor_role,f.admin_option,f.inherit_option,f.set_option;
 END LOOP;
 IF unsafe<>0 OR creator_admin>2 THEN RAISE EXCEPTION 'Telegram disabled-install unexpected role membership';END IF;
 FOR r IN SELECT unnest(ARRAY['anon','authenticated','service_role','ravdic_evoai_gateway','ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa']) LOOP
  IF has_schema_privilege(r,'ravdic_evoai_telegram_private','USAGE') IS DISTINCT FROM (r IN('ravdic_evoai_gateway','ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa')) THEN RAISE EXCEPTION 'Telegram schema privilege drift';END IF;
  FOR t IN SELECT unnest(ARRAY['control','pilot_subjects','attempts','links','bot_receipts','begin_requests']) LOOP
   IF has_table_privilege(r,'ravdic_evoai_telegram_private.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Telegram direct grant drift';END IF;
  END LOOP;
  FOR f IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ravdic_evoai_telegram_private' LOOP
   IF has_function_privilege(r,f.oid,'EXECUTE') IS DISTINCT FROM ((r='ravdic_evoai_gateway' AND f.proname IN('reserve_begin','commit_begin','link_status','confirm_link','cancel_link','unlink')) OR (r='ravdic_evoai_telegram_evo' AND f.proname IN('evo_start','evo_pending','evo_code')) OR (r='ravdic_evoai_telegram_vexa' AND f.proname IN('vexa_start','vexa_pending','vexa_code'))) THEN RAISE EXCEPTION 'Telegram execute grant drift';END IF;
  END LOOP;
 END LOOP;
END $post$;
COMMIT;