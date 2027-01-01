-- PROPOSED CLOSED-PILOT PROFILE IDENTITY REVIEW. Not a production migration.
-- Candidate assumes client contract requires the exact verified LinkState.identity.
-- Only same live, registered linking session receives the optional field.
-- This does not implement final account-wide/cross-device visibility or edit responses.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $pre$
DECLARE f regprocedure := to_regprocedure('ravdic_desktop_grant_private.read_profile(text)');
BEGIN
 IF f IS NULL OR to_regclass('ravdic_evoai_telegram_private.links') IS NULL OR to_regclass('ravdic_evoai_telegram_private.attempts') IS NULL
 OR to_regprocedure('ravdic_evoai_telegram_private.subject_enabled(uuid)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=f AND p.prosecdef AND p.provolatile='s' AND p.proconfig=ARRAY['search_path=""']::text[]
 AND p.prosrc=$old$
DECLARE x record;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN ravdic_desktop_grant_private.profile_projection(x.subject_id);
END $old$)
 THEN RAISE EXCEPTION 'PROFILE_IDENTITY_BASE_DRIFT'; END IF;
END $pre$;
-- Compare catalog owner/ACL and the separate subject projection in this review transaction.
CREATE TEMP TABLE profile_identity_boundary_before ON COMMIT DROP AS
 SELECT p.oid,p.proowner,p.proacl,p.prosecdef,p.proconfig,p.provolatile,
 CASE WHEN p.oid=to_regprocedure('ravdic_desktop_grant_private.profile_projection(uuid)') THEN p.prosrc ELSE NULL END AS projection_body
 FROM pg_proc p WHERE p.oid IN(to_regprocedure('ravdic_desktop_grant_private.read_profile(text)'),to_regprocedure('ravdic_desktop_grant_private.profile_projection(uuid)'));
CREATE OR REPLACE FUNCTION ravdic_desktop_grant_private.read_profile(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record; result jsonb; linked_identity text;
BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN NULL;END IF;
 result:=ravdic_desktop_grant_private.profile_projection(x.subject_id);
 IF result IS NULL THEN RETURN NULL;END IF;
 IF NOT ravdic_evoai_telegram_private.subject_enabled(x.subject_id) THEN RETURN result;END IF;
 SELECT CASE WHEN count(*)=1 THEN min('Telegram ID '||l.telegram_id) ELSE NULL END INTO linked_identity
 FROM ravdic_evoai_telegram_private.links l
 JOIN ravdic_evoai_telegram_private.attempts a ON a.subject_id=l.subject_id AND a.telegram_id=l.telegram_id
 WHERE l.subject_id=x.subject_id AND l.revoked_at IS NULL AND a.state='linked' AND a.app_session_id=x.session_id
 AND ravdic_evoai_telegram_private.valid_wire_id(a.bot_key,l.telegram_id,0);
 IF linked_identity IS NULL THEN RETURN result;END IF;
 RETURN result||jsonb_build_object('telegram',linked_identity);
END $f$;
DO $post$ BEGIN
 IF (SELECT count(*) FROM pg_temp.profile_identity_boundary_before)<>2 OR EXISTS(
 SELECT 1 FROM pg_temp.profile_identity_boundary_before b LEFT JOIN pg_proc p ON p.oid=b.oid
 WHERE p.oid IS NULL OR p.proowner IS DISTINCT FROM b.proowner OR p.proacl IS DISTINCT FROM b.proacl
 OR p.prosecdef IS DISTINCT FROM b.prosecdef OR p.proconfig IS DISTINCT FROM b.proconfig OR p.provolatile IS DISTINCT FROM b.provolatile
 OR (b.projection_body IS NOT NULL AND p.prosrc IS DISTINCT FROM b.projection_body))
 THEN RAISE EXCEPTION 'PROFILE_IDENTITY_AUTHORITY_DRIFT'; END IF;
END $post$;
ROLLBACK;
