-- Isolated reviewed candidate, not an applied migration. No production policy changes.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_product_guard_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only local database required'; END IF; END $guard$;
BEGIN;
CREATE SCHEMA ravdic_ai_access_private;
REVOKE ALL ON SCHEMA ravdic_ai_access_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_ai_access_private.snapshot() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a uuid:=auth.uid(); claims jsonb:=auth.jwt(); sid_text text; sid uuid; sess auth.sessions%ROWTYPE; u auth.users%ROWTYPE;
BEGIN
 sid_text:=claims->>'session_id';
 IF a IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated' OR (claims->>'client_id') IS NOT NULL OR sid_text IS NULL OR sid_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  RETURN jsonb_build_object('version',1,'allowed',false,'reason','session_required');
 END IF;
 sid:=sid_text::uuid;
 SELECT * INTO sess FROM auth.sessions WHERE id=sid AND user_id=a AND (not_after IS NULL OR not_after>statement_timestamp()) AND oauth_client_id IS NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('version',1,'allowed',false,'reason','session_required'); END IF;
 SELECT * INTO u FROM auth.users WHERE id=a;
 IF NOT FOUND OR u.is_anonymous IS DISTINCT FROM false OR u.deleted_at IS NOT NULL OR (u.banned_until IS NOT NULL AND u.banned_until>statement_timestamp()) OR (u.email_confirmed_at IS NULL AND u.phone_confirmed_at IS NULL) THEN
  RETURN jsonb_build_object('version',1,'allowed',false,'reason','account_unavailable');
 END IF;
 IF EXISTS(SELECT 1 FROM auth.mfa_factors WHERE user_id=a AND status::text='verified') AND ((claims->>'aal') IS DISTINCT FROM 'aal2' OR sess.aal::text IS DISTINCT FROM 'aal2') THEN
  RETURN jsonb_build_object('version',1,'allowed',false,'reason','mfa_required');
 END IF;
 IF public.ravdic_user_has_product_access(a,'ai_studio') IS DISTINCT FROM true THEN
  RETURN jsonb_build_object('version',1,'allowed',false,'reason','entitlement_required');
 END IF;
 RETURN jsonb_build_object('version',1,'allowed',true,'reason',NULL);
END $f$;
CREATE FUNCTION public.ravdic_ai_service_guard_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_ai_access_private.snapshot() $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_access_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ravdic_ai_service_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_ai_access_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_access_private.snapshot(),public.ravdic_ai_service_guard_v1() TO authenticated;
COMMIT;
