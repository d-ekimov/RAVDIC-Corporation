-- Disposable security regression. Exact observed mobile predicate, reduced synthetic rows.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_product_guard_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE SCHEMA ravdic_ai_session_private;
REVOKE ALL ON SCHEMA ravdic_ai_session_private FROM PUBLIC,anon,authenticated,service_role;
-- Prior fixture has deliberately deleted one auth session. Restore a synthetic current session.
INSERT INTO auth.sessions(id,user_id,aal) VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','aal2');
CREATE TABLE public.fixture_legacy_chat(id uuid PRIMARY KEY,user_id uuid NOT NULL,payload text NOT NULL);
CREATE TABLE public.fixture_mobile_cloud(id text,user_id uuid NOT NULL,payload text NOT NULL,PRIMARY KEY(user_id,id));
INSERT INTO public.fixture_legacy_chat VALUES('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','fixture-a'),('40000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','fixture-b');
INSERT INTO public.fixture_mobile_cloud VALUES('same','10000000-0000-4000-8000-000000000001','fixture-a'),('same','10000000-0000-4000-8000-000000000002','fixture-b');
ALTER TABLE public.fixture_legacy_chat ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fixture_mobile_cloud ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.fixture_legacy_chat TO authenticated;
REVOKE ALL ON public.fixture_mobile_cloud FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY fixture_own ON public.fixture_legacy_chat TO authenticated USING(user_id=(SELECT auth.uid())) WITH CHECK(user_id=(SELECT auth.uid()));
-- The existing live helper body, observed as metadata only, not an actual request to production.
CREATE FUNCTION ravdic_ai_session_private.baseline(p_expected_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $f$ SELECT auth.uid() IS NOT NULL AND auth.uid()=p_expected_user
 AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_expected_user AND NOT coalesce(u.is_anonymous,false) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL))
 AND (NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=p_expected_user AND f.status::text='verified') OR coalesce(auth.jwt()->>'aal','')='aal2'); $f$;
-- Exact same end-user ownership check, with current stored session and current account state.
-- Supabase first-party social login uses a normal user JWT; separate OAuth-server client tokens
-- with client_id/oauth_client_id are not accepted by this isolated candidate pending explicit review.
CREATE FUNCTION ravdic_ai_session_private.current_account(p_expected_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a uuid:=auth.uid(); claims jsonb:=auth.jwt(); sid_text text; sess auth.sessions%ROWTYPE;
BEGIN
 sid_text:=claims->>'session_id';
 IF a IS NULL OR a IS DISTINCT FROM p_expected_user OR claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->>'client_id' IS NOT NULL OR sid_text IS NULL OR sid_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
 SELECT * INTO sess FROM auth.sessions WHERE id=sid_text::uuid AND user_id=a AND (not_after IS NULL OR not_after>statement_timestamp()) AND oauth_client_id IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM auth.users u WHERE u.id=a AND u.is_anonymous IS false AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL))
 AND (NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=a AND f.status::text='verified') OR ((claims->>'aal')='aal2' AND sess.aal::text='aal2')) IS TRUE;
END $f$;
CREATE FUNCTION public.fixture_mobile_read(p_expected_user uuid,p_id text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$ BEGIN
 IF NOT coalesce(ravdic_ai_session_private.baseline(p_expected_user),false) THEN RAISE EXCEPTION 'account mismatch' USING ERRCODE='42501'; END IF;
 RETURN (SELECT payload FROM public.fixture_mobile_cloud WHERE user_id=p_expected_user AND id=p_id);
END $f$;
CREATE FUNCTION public.fixture_mobile_write(p_expected_user uuid,p_id text,p_payload text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$ BEGIN
 IF NOT coalesce(ravdic_ai_session_private.current_account(p_expected_user),false) THEN RAISE EXCEPTION 'account mismatch' USING ERRCODE='42501'; END IF;
 UPDATE public.fixture_mobile_cloud SET payload=p_payload WHERE user_id=p_expected_user AND id=p_id;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_session_private FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_ai_session_private TO authenticated;
-- Boolean own check only, required to evaluate the explicitly restrictive legacy RLS policy.
GRANT EXECUTE ON FUNCTION ravdic_ai_session_private.current_account(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.fixture_mobile_read(uuid,text),public.fixture_mobile_write(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fixture_mobile_read(uuid,text),public.fixture_mobile_write(uuid,text,text) TO authenticated;
COMMIT;

-- Demonstrate the exact gap structurally in the scratch fixture, no actual account accessed.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"20000000-0000-4000-8000-000000000001"}',false);
SELECT public.fixture_assert(public.fixture_mobile_read(auth.uid(),'same')='fixture-a','baseline mobile read own identical chat ID');
SELECT public.fixture_assert((SELECT count(*) FROM public.fixture_legacy_chat)=1,'baseline legacy RLS ownership');
RESET ROLE;
DELETE FROM auth.sessions WHERE id='20000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_mobile_read(auth.uid(),'same')='fixture-a','scratch baseline mobile predicate does not verify current stored session');
SELECT public.fixture_assert((SELECT count(*) FROM public.fixture_legacy_chat)=1,'scratch baseline legacy own-row policy alone does not verify current stored session');
RESET ROLE;
-- Replace only the disposable wrapper and add a restrictive boundary, not a permissive OR-policy.
CREATE OR REPLACE FUNCTION public.fixture_mobile_read(p_expected_user uuid,p_id text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$ BEGIN
 IF NOT coalesce(ravdic_ai_session_private.current_account(p_expected_user),false) THEN RAISE EXCEPTION 'account mismatch' USING ERRCODE='42501'; END IF;
 RETURN (SELECT payload FROM public.fixture_mobile_cloud WHERE user_id=p_expected_user AND id=p_id);
END $f$;
CREATE POLICY fixture_session_required ON public.fixture_legacy_chat AS RESTRICTIVE TO authenticated USING((SELECT ravdic_ai_session_private.current_account(auth.uid()))) WITH CHECK((SELECT ravdic_ai_session_private.current_account(auth.uid())));
CREATE FUNCTION public.fixture_expect_mobile_denied(p_user uuid) RETURNS boolean LANGUAGE plpgsql SET search_path=''
AS $f$ BEGIN
 BEGIN PERFORM public.fixture_mobile_read(p_user,'same'); RETURN false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.fixture_mobile_write(p_user,'same','unexpected'); RETURN false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RETURN true;
END $f$;
REVOKE ALL ON FUNCTION public.fixture_expect_mobile_denied(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fixture_expect_mobile_denied(uuid) TO authenticated;
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()),'revoked session blocks mobile read and write');
SELECT public.fixture_assert((SELECT count(*) FROM public.fixture_legacy_chat)=0,'revoked session hides legacy own rows');
DO $f$ BEGIN BEGIN INSERT INTO public.fixture_legacy_chat VALUES('40000000-0000-4000-8000-000000000003',auth.uid(),'wrong');RAISE EXCEPTION 'revoked write accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL;END;RAISE NOTICE 'PASS: revoked session blocks direct INSERT';END $f$;
RESET ROLE;
INSERT INTO auth.sessions(id,user_id,aal) VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','aal2');
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_mobile_read(auth.uid(),'same')='fixture-a','restored live AAL2 session reads own record');
SELECT public.fixture_assert(public.fixture_expect_mobile_denied('10000000-0000-4000-8000-000000000002'),'foreign expected account rejected in both RPCs');
SELECT public.fixture_assert((SELECT count(*) FROM public.fixture_legacy_chat)=1,'restored session retains own rows only');
DO $f$ DECLARE changed integer; BEGIN UPDATE public.fixture_legacy_chat SET payload='wrong' WHERE user_id='10000000-0000-4000-8000-000000000002';GET DIAGNOSTICS changed=ROW_COUNT;PERFORM public.fixture_assert(changed=0,'foreign legacy row cannot be modified');END $f$;
SELECT public.fixture_mobile_write(auth.uid(),'same','updated-a');
SELECT public.fixture_assert(public.fixture_mobile_read(auth.uid(),'same')='updated-a','valid own mobile write');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"20000000-0000-4000-8000-000000000002"}',false);
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()),'another user session ID denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"bad"}',false);
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()),'invalid session ID denied without exception leakage');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"20000000-0000-4000-8000-000000000001"}',false);
RESET ROLE;
UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id='20000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()),'expired stored session denied');
RESET ROLE;
UPDATE auth.sessions SET not_after=NULL,aal='aal1' WHERE id='20000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()),'AAL2 claim cannot override stored AAL1 with verified factor');
RESET ROLE;
UPDATE auth.sessions SET aal='aal2' WHERE id='20000000-0000-4000-8000-000000000001';
UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()) AND (SELECT count(*) FROM public.fixture_legacy_chat)=0,'current user ban applies to both RPC and RLS');
RESET ROLE;
UPDATE auth.users SET banned_until=NULL,deleted_at=now() WHERE id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()),'deleted account marker denied');
RESET ROLE;
UPDATE auth.users SET deleted_at=NULL,is_anonymous=true WHERE id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()),'anonymous Auth account denied');
RESET ROLE;
UPDATE auth.users SET is_anonymous=false,email_confirmed_at=NULL,phone_confirmed_at=NULL WHERE id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT public.fixture_assert(public.fixture_expect_mobile_denied(auth.uid()),'unconfirmed account denied');
RESET ROLE;
UPDATE auth.users SET email_confirmed_at=now() WHERE id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1","session_id":"20000000-0000-4000-8000-000000000002","app_metadata":{"provider":"google"}}',false);
SELECT public.fixture_assert(public.fixture_mobile_read(auth.uid(),'same')='fixture-b','confirmed second account without configured MFA still admitted; synthetic first-party social claim');
SELECT public.fixture_assert((SELECT count(*) FROM public.fixture_legacy_chat)=1,'second user sees only own row');
SELECT public.fixture_assert(public.fixture_expect_mobile_denied('10000000-0000-4000-8000-000000000001'),'same logical chat ID remains isolated');
RESET ROLE;
SELECT public.fixture_assert(NOT has_function_privilege('anon','public.fixture_mobile_read(uuid,text)','EXECUTE') AND NOT has_function_privilege('service_role','public.fixture_mobile_write(uuid,text,text)','EXECUTE') AND NOT has_table_privilege('authenticated','public.fixture_mobile_cloud','SELECT'),'no anonymous/service callable wrapper or direct mobile table grant');
