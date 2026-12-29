\set ON_ERROR_STOP on
DO $f$ BEGIN IF to_regnamespace('ravdic_evoai_account_private') IS NOT NULL THEN RAISE EXCEPTION 'rollback did not restore';END IF;END $f$;
\ir account-probe-install-fixture.sql
DO $f$ BEGIN IF has_function_privilege('authenticated','public.ravdic_evoai_account_probe_v1(uuid)','execute') OR has_schema_privilege('authenticated','ravdic_evoai_account_private','usage') THEN RAISE EXCEPTION 'unapproved exposure';END IF;END $f$;
GRANT EXECUTE ON FUNCTION public.ravdic_evoai_account_probe_v1(uuid) TO authenticated; -- disposable fixture only
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','11111111-1111-4111-8111-111111111111','role','authenticated','aal','aal1','session_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
DO $f$ DECLARE a uuid:='11111111-1111-4111-8111-111111111111';BEGIN
 IF public.ravdic_evoai_account_probe_v1(a)->>'state'<>'not_enabled' THEN RAISE EXCEPTION 'default gate';END IF;
 BEGIN PERFORM public.ravdic_evoai_account_probe_v1('22222222-2222-4222-8222-222222222222');RAISE EXCEPTION 'foreign subject accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $f$;
RESET ROLE;
UPDATE ravdic_evoai_account_private.control SET mode='pilot';
INSERT INTO ravdic_evoai_account_private.pilot_accounts VALUES('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
SET ROLE authenticated;
DO $f$ DECLARE r jsonb;BEGIN
 r:=public.ravdic_evoai_account_probe_v1('11111111-1111-4111-8111-111111111111');
 IF r->>'state'<>'ready' OR r->'profile'->>'displayName'<>'Synthetic A' OR r->'profile'->>'hasAvatar'<>'true' OR (r->'profile')?'avatarUrl' OR r->'capabilities'->>'billing'<>'false' THEN RAISE EXCEPTION 'profile contract mismatch';END IF;
END $f$;
RESET ROLE;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','22222222-2222-4222-8222-222222222222','role','authenticated','aal','aal1','session_id','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
DO $f$ BEGIN IF public.ravdic_evoai_account_probe_v1('22222222-2222-4222-8222-222222222222')->>'state'<>'product_access_denied' THEN RAISE EXCEPTION 'product access bypass';END IF;END $f$;
RESET ROLE;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','11111111-1111-4111-8111-111111111111','role','authenticated','aal','aal1','session_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
INSERT INTO auth.mfa_factors VALUES('11111111-1111-4111-8111-111111111111','verified');
SET ROLE authenticated;
DO $f$ BEGIN BEGIN PERFORM public.ravdic_evoai_account_probe_v1('11111111-1111-4111-8111-111111111111');RAISE EXCEPTION 'MFA bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END $f$;
RESET ROLE;
UPDATE auth.sessions SET aal='aal2' WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','11111111-1111-4111-8111-111111111111','role','authenticated','aal','aal2','session_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
DO $f$ BEGIN IF public.ravdic_evoai_account_probe_v1('11111111-1111-4111-8111-111111111111')->>'state'<>'ready' THEN RAISE EXCEPTION 'current AAL2 denied';END IF;END $f$;
RESET ROLE;
DELETE FROM auth.sessions WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET ROLE authenticated;
DO $f$ BEGIN BEGIN PERFORM public.ravdic_evoai_account_probe_v1('11111111-1111-4111-8111-111111111111');RAISE EXCEPTION 'revoked token accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END $f$;
RESET ROLE;
DO $f$ BEGIN IF (SELECT count(*) FROM auth.users)<>2 OR (SELECT count(*) FROM public.ravdic_profiles)<>2 THEN RAISE EXCEPTION 'identity duplication';END IF;END $f$;
SELECT 'EVOAI_ACCOUNT_PROVISIONAL_SYNTHETIC_GUARD_PASS';
