\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'Fixture only';END IF;END $guard$;
-- Previous tests installed the isolated candidate; reset only those isolated objects.
DROP FUNCTION public.ravdic_wallet_snapshot_v1(uuid,text), public.ravdic_wallet_history_v1(uuid,text,text,integer,timestamptz,uuid);
DROP SCHEMA ravdic_wallet_view_private CASCADE;
CREATE OR REPLACE FUNCTION public.ai_mobile_chat_cloud_authorized_v1(p_expected_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT auth.uid() IS NOT NULL AND auth.uid()=p_expected_user
 AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_expected_user AND NOT coalesce(u.is_anonymous,false) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL))
 AND (NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=p_expected_user AND f.status::text='verified') OR coalesce(auth.jwt()->>'aal','')='aal2');
$function$;
REVOKE ALL ON FUNCTION public.ai_mobile_chat_cloud_authorized_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $p$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ai_mobile_chat_cloud_authorized_v1(uuid)'))<>'f2a76b320c36e2b7ad2a52205ccbe9044cdc9f779300b5a6369299712ce94a88' THEN RAISE EXCEPTION 'Baseline mismatch';END IF;
END $p$;
