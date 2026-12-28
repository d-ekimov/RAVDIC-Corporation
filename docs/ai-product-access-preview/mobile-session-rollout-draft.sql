-- REVIEW DRAFT ONLY. Production not applied. Ends in ROLLBACK.
\set ON_ERROR_STOP on
BEGIN;
DO $pre$ DECLARE p pg_proc%ROWTYPE;BEGIN
 IF to_regnamespace('ravdic_mobile_session_gate_private') IS NOT NULL THEN RAISE EXCEPTION 'Session rollout schema drift';END IF;
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure('public.ai_mobile_chat_cloud_authorized_v1(uuid)');
 IF NOT FOUND OR encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')<>'f2a76b320c36e2b7ad2a52205ccbe9044cdc9f779300b5a6369299712ce94a88' OR NOT p.prosecdef OR p.provolatile<>'s' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
 OR has_function_privilege('authenticated',p.oid,'execute') OR has_function_privilege('anon',p.oid,'execute') OR has_function_privilege('service_role',p.oid,'execute') THEN RAISE EXCEPTION 'Mobile helper drift or unexpected grants';END IF;
END $pre$;
CREATE SCHEMA ravdic_mobile_session_gate_private;
REVOKE ALL ON SCHEMA ravdic_mobile_session_gate_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_mobile_session_gate_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot','registered')));
INSERT INTO ravdic_mobile_session_gate_private.control VALUES(true,'disabled');
CREATE TABLE ravdic_mobile_session_gate_private.pilot_accounts(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE);
ALTER TABLE ravdic_mobile_session_gate_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_mobile_session_gate_private.pilot_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_mobile_session_gate_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_mobile_session_gate_private.applies(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=''
AS $f$ SELECT COALESCE((SELECT CASE mode WHEN 'disabled' THEN false WHEN 'registered' THEN true ELSE EXISTS(SELECT 1 FROM ravdic_mobile_session_gate_private.pilot_accounts WHERE user_id=p_user) END FROM ravdic_mobile_session_gate_private.control WHERE singleton=true),true) $f$;
CREATE FUNCTION ravdic_mobile_session_gate_private.current_account(p_expected uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a uuid:=auth.uid(); claims jsonb:=auth.jwt(); sid_text text; sess auth.sessions%ROWTYPE;
BEGIN
 sid_text:=claims->>'session_id';
 IF a IS NULL OR a IS DISTINCT FROM p_expected OR claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->>'client_id' IS NOT NULL OR sid_text IS NULL OR sid_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
 SELECT * INTO sess FROM auth.sessions WHERE id=sid_text::uuid AND user_id=a AND (not_after IS NULL OR not_after>statement_timestamp()) AND oauth_client_id IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM auth.users u WHERE u.id=a AND u.is_anonymous IS false AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL))
 AND (NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=a AND f.status::text='verified') OR ((claims->>'aal')='aal2' AND sess.aal::text='aal2')) IS TRUE;
END $f$;

CREATE OR REPLACE FUNCTION public.ai_mobile_chat_cloud_authorized_v1(p_expected_user uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
 SELECT auth.uid() IS NOT NULL AND auth.uid()=p_expected_user
 AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_expected_user AND NOT coalesce(u.is_anonymous,false) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL))
 AND (NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=p_expected_user AND f.status::text='verified') OR coalesce(auth.jwt()->>'aal','')='aal2')
 AND (NOT ravdic_mobile_session_gate_private.applies(auth.uid()) OR ravdic_mobile_session_gate_private.current_account(p_expected_user));
$function$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_mobile_session_gate_private FROM PUBLIC,anon,authenticated,service_role;
-- Existing helper's owner-only ACL remains exactly preserved. No direct public EXECUTE added.
ROLLBACK;
