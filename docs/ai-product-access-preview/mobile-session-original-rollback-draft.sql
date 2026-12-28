-- REVIEW ONLY, preflight source captured read-only on 28.12.2026.
-- Run only as part of explicitly authorized rollback of the new disabled session gate.
BEGIN;
DO $pre$ BEGIN
 IF to_regprocedure('public.ai_mobile_chat_cloud_authorized_v1(uuid)') IS NULL OR
    (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=to_regprocedure('public.ai_mobile_chat_cloud_authorized_v1(uuid)'))<>'postgres' THEN RAISE EXCEPTION 'Unexpected helper';END IF;
END $pre$;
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
DO $post$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.ai_mobile_chat_cloud_authorized_v1(uuid)'))<>'f2a76b320c36e2b7ad2a52205ccbe9044cdc9f779300b5a6369299712ce94a88' THEN RAISE EXCEPTION 'Original source mismatch'; END IF;
END $post$;
ROLLBACK;
