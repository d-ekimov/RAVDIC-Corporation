-- Isolated additive review after telegram-link-fixture-review.sql; rollback by default.
-- No deployment, no actual bot credentials, no public API, no real data or provider calls.
BEGIN;
ALTER TABLE ravdic_evoai_telegram_private.attempts ADD COLUMN bot_key text CHECK(bot_key IN('evo','vexa'));
CREATE UNIQUE INDEX one_active_bot_sender ON ravdic_evoai_telegram_private.attempts(bot_key,telegram_id) WHERE bot_key IS NOT NULL AND telegram_id IS NOT NULL AND state IN('pending','ready');
CREATE TABLE ravdic_evoai_telegram_private.bot_receipts(
 bot_key text NOT NULL CHECK(bot_key IN('evo','vexa')),
 update_id bigint NOT NULL CHECK(update_id>=0 AND update_id<9007199254740991),
 kind text NOT NULL CHECK(kind IN('start','code')),
 claimed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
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
 IF NOT ravdic_evoai_telegram_private.fixture_enabled() OR NOT ravdic_evoai_telegram_private.valid_wire_id(p_bot,p_sender,p_update) OR octet_length(p_link_hash) IS DISTINCT FROM 32 THEN RETURN false;END IF;
 INSERT INTO ravdic_evoai_telegram_private.bot_receipts(bot_key,update_id,kind) VALUES(p_bot,p_update,'start') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('telegram-link-sender:'||p_bot||':'||p_sender,0));
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.link_hash=p_link_hash AND x.state='pending' AND x.bot_key IS NULL AND x.telegram_id IS NULL AND x.expires_at>statement_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.links l WHERE l.telegram_id=p_sender AND l.revoked_at IS NULL) THEN RETURN false;END IF;
 UPDATE ravdic_evoai_telegram_private.attempts x SET state='expired' WHERE x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state IN('pending','ready') AND x.expires_at<=statement_timestamp();
 IF EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.attempts x WHERE x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state IN('pending','ready')) THEN RETURN false;END IF;
 UPDATE ravdic_evoai_telegram_private.attempts x SET bot_key=p_bot,telegram_id=p_sender WHERE x.attempt=a.attempt AND x.bot_key IS NULL AND x.telegram_id IS NULL AND x.state='pending';
 RETURN FOUND;
END $f$;
-- The transport calls this only for private verified sender code messages.
-- Return just attempt and link digest, no subject or credentials; gateway-side HMAC key is not in DB.
CREATE FUNCTION ravdic_evoai_telegram_private.bot_pending(p_bot text,p_sender text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_telegram_private.fixture_enabled() OR NOT ravdic_evoai_telegram_private.valid_wire_id(p_bot,p_sender,0) THEN RETURN NULL;END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state IN('pending','ready') AND x.expires_at>statement_timestamp();
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('attempt',a.attempt,'linkHash',encode(a.link_hash,'hex'),'state',a.state);
END $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.claim_bot_code(p_bot text,p_sender text,p_update bigint,p_attempt uuid,p_code_mac bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_evoai_telegram_private.attempts%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_telegram_private.fixture_enabled() OR NOT ravdic_evoai_telegram_private.valid_wire_id(p_bot,p_sender,p_update) OR p_attempt IS NULL OR octet_length(p_code_mac) IS DISTINCT FROM 32 THEN RETURN false;END IF;
 INSERT INTO ravdic_evoai_telegram_private.bot_receipts(bot_key,update_id,kind) VALUES(p_bot,p_update,'code') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO a FROM ravdic_evoai_telegram_private.attempts x WHERE x.attempt=p_attempt AND x.bot_key=p_bot AND x.telegram_id=p_sender AND x.state='pending' AND x.expires_at>statement_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=a.app_session_id AND z.subject_id=a.subject_id AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) THEN RETURN false;END IF;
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
CREATE FUNCTION ravdic_evoai_telegram_private.evo_pending(p_sender text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.bot_pending('evo',p_sender) $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.vexa_pending(p_sender text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.bot_pending('vexa',p_sender) $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.evo_code(p_sender text,p_update bigint,p_attempt uuid,p_code_mac bytea) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.claim_bot_code('evo',p_sender,p_update,p_attempt,p_code_mac) $f$;
CREATE FUNCTION ravdic_evoai_telegram_private.vexa_code(p_sender text,p_update bigint,p_attempt uuid,p_code_mac bytea) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT ravdic_evoai_telegram_private.claim_bot_code('vexa',p_sender,p_update,p_attempt,p_code_mac) $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_telegram_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway,ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
GRANT EXECUTE ON FUNCTION ravdic_evoai_telegram_private.evo_start(text,bigint,bytea),ravdic_evoai_telegram_private.evo_pending(text),ravdic_evoai_telegram_private.evo_code(text,bigint,uuid,bytea) TO ravdic_evoai_telegram_evo;
GRANT EXECUTE ON FUNCTION ravdic_evoai_telegram_private.vexa_start(text,bigint,bytea),ravdic_evoai_telegram_private.vexa_pending(text),ravdic_evoai_telegram_private.vexa_code(text,bigint,uuid,bytea) TO ravdic_evoai_telegram_vexa;
DO $f$ BEGIN
 IF ravdic_evoai_telegram_private.fixture_enabled() OR
 has_function_privilege('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_private.vexa_start(text,bigint,bytea)','EXECUTE') OR
 has_function_privilege('ravdic_evoai_telegram_vexa','ravdic_evoai_telegram_private.evo_start(text,bigint,bytea)','EXECUTE') OR
 has_function_privilege('ravdic_evoai_gateway','ravdic_evoai_telegram_private.evo_start(text,bigint,bytea)','EXECUTE') OR
 has_function_privilege('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_private.confirm_link(text,uuid,text)','EXECUTE') OR
 has_function_privilege('authenticated','ravdic_evoai_telegram_private.evo_pending(text)','EXECUTE') OR
 has_table_privilege('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_private.attempts','SELECT') OR
 has_table_privilege('ravdic_evoai_telegram_vexa','ravdic_evoai_telegram_private.links','SELECT')
 THEN RAISE EXCEPTION 'fixture privilege or enablement drift';END IF;
END $f$;
ROLLBACK;
