-- DISABLED OWNER-ONLY REVIEW. ROLLBACK by default; no deployment/activation authority.
-- No bridge/public wrapper or bot EXECUTE rights. Sender/chat/local-consent parameters
-- are fixture inputs, NOT independently authenticated evidence. Private poller boundary,
-- callback replay and delivery race must be separately reviewed before grants.
-- Rollback-only lifecycle proof: bind consent to immutable observed TG epochs.
-- Each TG control/subject INSERT or UPDATE creates a fresh epoch in NEW only;
-- no cross-table trigger writes, no dependency on an operator rotating a menu gate.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $pre$ BEGIN
 IF to_regnamespace('ravdic_evoai_menu_projection_review') IS NOT NULL
 OR to_regclass('ravdic_evoai_telegram_private.links') IS NULL
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid IN(to_regclass('ravdic_evoai_telegram_private.control'),to_regclass('ravdic_evoai_telegram_private.pilot_subjects')) AND attname='menu_epoch' AND NOT attisdropped)
 OR to_regprocedure('ravdic_desktop_grant_private.app_session_live(ravdic_desktop_grant_private.app_sessions)') IS NULL
 OR to_regprocedure('ravdic_desktop_grant_private.profile_projection(uuid)') IS NULL
 THEN RAISE EXCEPTION 'MENU_PROJECTION_PRECHECK';END IF;
END $pre$;
CREATE SCHEMA ravdic_evoai_menu_projection_review;
REVOKE ALL ON SCHEMA ravdic_evoai_menu_projection_review FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway,ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
-- Candidate adds two default-generated epoch columns, not a live migration.
ALTER TABLE ravdic_evoai_telegram_private.control ADD COLUMN menu_epoch uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE ravdic_evoai_telegram_private.pilot_subjects ADD COLUMN menu_epoch uuid NOT NULL DEFAULT gen_random_uuid();
CREATE FUNCTION ravdic_evoai_menu_projection_review.rotate_telegram_epoch() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN NEW.menu_epoch:=gen_random_uuid(); RETURN NEW; END $f$;
CREATE TRIGGER review_menu_control_epoch BEFORE INSERT OR UPDATE ON ravdic_evoai_telegram_private.control FOR EACH ROW EXECUTE FUNCTION ravdic_evoai_menu_projection_review.rotate_telegram_epoch();
CREATE TRIGGER review_menu_subject_epoch BEFORE INSERT OR UPDATE ON ravdic_evoai_telegram_private.pilot_subjects FOR EACH ROW EXECUTE FUNCTION ravdic_evoai_menu_projection_review.rotate_telegram_epoch();
CREATE TABLE ravdic_evoai_menu_projection_review.control(
 singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,
 generation uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO ravdic_evoai_menu_projection_review.control(singleton) VALUES(true);
CREATE TABLE ravdic_evoai_menu_projection_review.consents(
 attempt uuid PRIMARY KEY REFERENCES ravdic_evoai_telegram_private.attempts(attempt) ON DELETE CASCADE,
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 app_session_id uuid NOT NULL REFERENCES ravdic_desktop_grant_private.app_sessions(id) ON DELETE CASCADE,
 bot_key text NOT NULL CHECK(bot_key IN('evo','vexa')),
 purpose text NOT NULL CHECK(purpose='private_link_profile_status'),
 generation uuid NOT NULL,
 telegram_control_epoch uuid NOT NULL,
 telegram_subject_epoch uuid NOT NULL,
 telegram_cap timestamptz NOT NULL,
 allowed_until timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK(isfinite(telegram_cap) AND isfinite(allowed_until) AND allowed_until<=telegram_cap)
);
ALTER TABLE ravdic_evoai_menu_projection_review.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_menu_projection_review.consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_menu_projection_review FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway,ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
CREATE FUNCTION ravdic_evoai_menu_projection_review.rotate_generation() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN NEW.generation:=gen_random_uuid(); RETURN NEW; END $f$;
CREATE TRIGGER review_generation BEFORE UPDATE ON ravdic_evoai_menu_projection_review.control FOR EACH ROW EXECUTE FUNCTION ravdic_evoai_menu_projection_review.rotate_generation();
-- Invoker only: no bot-facing definer and no rights to underlying tables.
CREATE FUNCTION ravdic_evoai_menu_projection_review.project(p_bot text,p_sender text,p_chat text,p_private boolean,p_local_consent boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $f$
DECLARE result jsonb;
BEGIN
 IF p_bot IS NULL OR p_bot NOT IN('evo','vexa') OR p_private IS DISTINCT FROM true OR p_local_consent IS DISTINCT FROM true
 OR p_sender IS NULL OR p_chat IS DISTINCT FROM p_sender OR p_sender !~ '^[1-9][0-9]{0,15}$'
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF p_sender::numeric>=9007199254740992 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT CASE WHEN count(*)=1 THEN jsonb_build_object('link','linked','profile','verified')
 ELSE jsonb_build_object('status','unavailable') END INTO result
 FROM ravdic_evoai_menu_projection_review.control g
 JOIN ravdic_evoai_menu_projection_review.consents c ON c.generation=g.generation
 JOIN ravdic_evoai_telegram_private.attempts a ON a.attempt=c.attempt AND a.subject_id=c.subject_id AND a.app_session_id=c.app_session_id AND a.bot_key=c.bot_key
 JOIN ravdic_evoai_telegram_private.links l ON l.subject_id=a.subject_id AND l.telegram_id=a.telegram_id
 JOIN ravdic_evoai_telegram_private.control tc ON tc.singleton AND tc.mode='pilot' AND tc.menu_epoch=c.telegram_control_epoch
 JOIN ravdic_evoai_telegram_private.pilot_subjects p ON p.subject_id=a.subject_id AND p.allowed_until=c.telegram_cap AND p.menu_epoch=c.telegram_subject_epoch
 JOIN ravdic_desktop_grant_private.pilot_subjects d ON d.subject_id=a.subject_id
 JOIN ravdic_desktop_grant_private.app_sessions z ON z.id=a.app_session_id AND z.subject_id=a.subject_id
 WHERE g.singleton AND g.enabled AND c.purpose='private_link_profile_status' AND c.bot_key=p_bot AND c.revoked_at IS NULL
 AND c.allowed_until>statement_timestamp() AND c.allowed_until<=d.allowed_until AND c.allowed_until<=z.authority_until AND c.allowed_until<=z.refresh_until
 AND a.state='linked' AND a.telegram_id=p_sender AND l.revoked_at IS NULL AND p.enabled AND z.device_id IS NOT NULL
 AND ravdic_evoai_telegram_private.subject_enabled(a.subject_id)
 AND ravdic_desktop_grant_private.app_session_live(z)
 AND public.ravdic_user_has_product_access(a.subject_id,'evoai') IS TRUE
 AND ravdic_desktop_grant_private.profile_projection(a.subject_id) IS NOT NULL;
 RETURN result;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_menu_projection_review FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway,ravdic_evoai_telegram_evo,ravdic_evoai_telegram_vexa;
ROLLBACK;
