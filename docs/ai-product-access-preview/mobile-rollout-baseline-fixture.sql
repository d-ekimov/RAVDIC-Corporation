\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_real_auth_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required';END IF;END $guard$;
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
CREATE FUNCTION public.fixture_pilot_mobile_read(p_expected uuid,p_id text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$ BEGIN IF NOT coalesce(public.ai_mobile_chat_cloud_authorized_v1(p_expected),false) THEN RAISE EXCEPTION 'account denied' USING ERRCODE='42501';END IF;RETURN (SELECT payload FROM public.fixture_mobile_cloud WHERE owner_id=p_expected AND id=p_id);END $f$;
REVOKE ALL ON FUNCTION public.fixture_pilot_mobile_read(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fixture_pilot_mobile_read(uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
