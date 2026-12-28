\set ON_ERROR_STOP on
DO $g$ BEGIN IF current_database()<>'ravdic_real_auth_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF;END $g$;
-- Run after genuine GoTrue migrations. PostgREST populates signed request.jwt.claims.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD 'fixture-authenticator-only';
GRANT anon,authenticated TO authenticator;
REVOKE ALL ON SCHEMA auth FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE SET search_path=''
AS $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $f$;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path=''
AS $f$ SELECT nullif(auth.jwt()->>'sub','')::uuid $f$;
GRANT EXECUTE ON FUNCTION auth.jwt(),auth.uid() TO authenticated;
CREATE SCHEMA ravdic_real_session_private;
REVOKE ALL ON SCHEMA ravdic_real_session_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_real_session_private.baseline(p_expected uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $f$ SELECT auth.uid() IS NOT NULL AND auth.uid()=p_expected
 AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_expected AND NOT coalesce(u.is_anonymous,false) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL))
 AND (NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=p_expected AND f.status::text='verified') OR coalesce(auth.jwt()->>'aal','')='aal2'); $f$;
CREATE FUNCTION ravdic_real_session_private.current_account(p_expected uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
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
CREATE TABLE public.fixture_legacy_chat(id text NOT NULL,owner_id uuid NOT NULL REFERENCES auth.users,payload text NOT NULL,PRIMARY KEY(owner_id,id));
CREATE TABLE public.fixture_guarded_chat(LIKE public.fixture_legacy_chat INCLUDING ALL);
CREATE TABLE public.fixture_mobile_cloud(LIKE public.fixture_legacy_chat INCLUDING ALL);
ALTER TABLE public.fixture_legacy_chat ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fixture_guarded_chat ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fixture_mobile_cloud ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_legacy ON public.fixture_legacy_chat TO authenticated USING(owner_id=(SELECT auth.uid())) WITH CHECK(owner_id=(SELECT auth.uid()));
CREATE POLICY own_guarded ON public.fixture_guarded_chat TO authenticated USING(owner_id=(SELECT auth.uid())) WITH CHECK(owner_id=(SELECT auth.uid()));
CREATE POLICY current_guarded ON public.fixture_guarded_chat AS RESTRICTIVE TO authenticated USING((SELECT ravdic_real_session_private.current_account(auth.uid()))) WITH CHECK((SELECT ravdic_real_session_private.current_account(auth.uid())));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.fixture_legacy_chat,public.fixture_guarded_chat TO authenticated;
REVOKE ALL ON public.fixture_mobile_cloud FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.fixture_read_baseline(p_expected uuid,p_id text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$ BEGIN IF NOT coalesce(ravdic_real_session_private.baseline(p_expected),false) THEN RAISE EXCEPTION 'account denied' USING ERRCODE='42501';END IF;RETURN (SELECT payload FROM public.fixture_mobile_cloud WHERE owner_id=p_expected AND id=p_id);END $f$;
CREATE FUNCTION public.fixture_read_current(p_expected uuid,p_id text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$ BEGIN IF NOT coalesce(ravdic_real_session_private.current_account(p_expected),false) THEN RAISE EXCEPTION 'account denied' USING ERRCODE='42501';END IF;RETURN (SELECT payload FROM public.fixture_mobile_cloud WHERE owner_id=p_expected AND id=p_id);END $f$;
CREATE FUNCTION public.fixture_write_current(p_expected uuid,p_id text,p_payload text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$ BEGIN IF NOT coalesce(ravdic_real_session_private.current_account(p_expected),false) THEN RAISE EXCEPTION 'account denied' USING ERRCODE='42501';END IF;UPDATE public.fixture_mobile_cloud SET payload=p_payload WHERE owner_id=p_expected AND id=p_id; RETURN FOUND;END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_real_session_private FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_real_session_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_real_session_private.current_account(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.fixture_read_baseline(uuid,text),public.fixture_read_current(uuid,text),public.fixture_write_current(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fixture_read_baseline(uuid,text),public.fixture_read_current(uuid,text),public.fixture_write_current(uuid,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
