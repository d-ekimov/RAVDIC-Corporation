\set ON_ERROR_STOP on
DO $f$ BEGIN IF to_regnamespace('ravdic_legacy_admin_session_private') IS NOT NULL THEN RAISE EXCEPTION 'default rollback failed';END IF;END $f$;
\ir legacy-admin-session-install-fixture.sql
DO $f$ DECLARE p record;BEGIN
 IF has_schema_privilege('authenticated','ravdic_legacy_admin_session_private','usage') OR has_function_privilege('authenticated','ravdic_legacy_admin_session_private.current_aal2()','execute') OR has_function_privilege('anon','ravdic_legacy_admin_session_private.current_aal2()','execute') THEN RAISE EXCEPTION 'guard exposed';END IF;
 FOR p IN SELECT m.qualified_name,proc.prosrc FROM public.legacy_fixture_manifest m JOIN pg_proc proc ON proc.oid=to_regprocedure(m.qualified_name) LOOP
  IF position('ravdic_legacy_admin_session_private.' in p.prosrc)=0 THEN RAISE EXCEPTION 'Missing guard %',p.qualified_name;END IF;
 END LOOP;
END $f$;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','11111111-1111-4111-8111-111111111111','role','authenticated','aal','aal2','session_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
DO $f$ BEGIN
 IF public.ravdic_admin_user_overview(1)<>'ok' THEN RAISE EXCEPTION 'active read denied';END IF;
 IF public.ravdic_assign_role('22222222-2222-4222-8222-222222222222','support')<>'ok' THEN RAISE EXCEPTION 'active mutation denied';END IF;
END $f$;
RESET ROLE;
DO $f$ BEGIN
 IF ravdic_dialogues_private.admin_kind()<>'owner' OR ravdic_support_quality_private.read_messages('22222222-2222-4222-8222-222222222222',1,0,true)<>'staff' THEN RAISE EXCEPTION 'active special route denied';END IF;
END $f$;
-- The same AAL2 token cannot keep administrative privileges after session removal.
DELETE FROM auth.sessions WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET ROLE authenticated;
DO $f$ BEGIN
 BEGIN PERFORM public.ravdic_admin_user_overview(1); RAISE EXCEPTION 'stale read accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.ravdic_assign_role('22222222-2222-4222-8222-222222222222','support'); RAISE EXCEPTION 'stale mutation accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $f$;
RESET ROLE;
DO $f$ BEGIN
 IF ravdic_dialogues_private.admin_kind() IS NOT NULL THEN RAISE EXCEPTION 'stale dialogue admin';END IF;
 BEGIN PERFORM ravdic_support_quality_private.read_messages('22222222-2222-4222-8222-222222222222',1,0,true);RAISE EXCEPTION 'stale staff accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF ravdic_support_quality_private.read_messages('22222222-2222-4222-8222-222222222222',1,0,false)<>'own' THEN RAISE EXCEPTION 'ordinary owner path changed';END IF;
END $f$;
INSERT INTO auth.sessions VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',NULL,'aal2','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',NULL);
UPDATE auth.mfa_factors SET status='unverified';
DO $f$ BEGIN IF ravdic_legacy_admin_session_private.current_aal2() THEN RAISE EXCEPTION 'unverified factor accepted';END IF;END $f$;
UPDATE auth.mfa_factors SET status='verified';
UPDATE auth.sessions SET not_after=now()-interval '1 second';
DO $f$ BEGIN IF ravdic_legacy_admin_session_private.current_aal2() THEN RAISE EXCEPTION 'expired session accepted';END IF;END $f$;
UPDATE auth.sessions SET not_after=NULL;
UPDATE auth.users SET banned_until=now()+interval '1 minute' WHERE id='11111111-1111-4111-8111-111111111111';
DO $f$ BEGIN IF ravdic_legacy_admin_session_private.current_aal2() THEN RAISE EXCEPTION 'banned account accepted';END IF;END $f$;
SELECT 'LEGACY_ADMIN_ACTIVE_SESSION_PASS';
