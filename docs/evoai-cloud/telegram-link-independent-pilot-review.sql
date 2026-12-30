-- Independent disabled Telegram link pilot; candidate only, rollback by default.
-- No fixture proof functions, login credentials, or external traffic.
BEGIN;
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
ROLLBACK;
