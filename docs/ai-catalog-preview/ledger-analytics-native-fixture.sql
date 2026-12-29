\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only local socket required';END IF;END $guard$;
ALTER TABLE auth.users ADD COLUMN deleted_at timestamptz,ADD COLUMN is_anonymous boolean DEFAULT false,ADD COLUMN confirmed_at timestamptz,ADD COLUMN banned_until timestamptz;
UPDATE auth.users SET confirmed_at=now();
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users,oauth_client_id uuid,aal text NOT NULL,not_after timestamptz,factor_id uuid);
CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users,status text NOT NULL);
INSERT INTO auth.mfa_factors SELECT gen_random_uuid(),id,'verified' FROM auth.users;
INSERT INTO auth.sessions SELECT ('aaaaaaaa-aaaa-4aaa-8aaa-'||right(u.id::text,12))::uuid,u.id,NULL,'aal2',NULL,f.id FROM auth.users u JOIN auth.mfa_factors f ON f.user_id=u.id;
INSERT INTO public.ravdic_permissions(permission_key,name_ru,name_en,category) VALUES('finance.reports_read','Reports','Reports','finance'),('users.read','Users','Users','users') ON CONFLICT DO NOTHING;
INSERT INTO public.ravdic_role_permissions(role_key,permission_key) VALUES('owner','finance.reports_read'),('owner','users.read') ON CONFLICT DO NOTHING;
\ir catalog.sql
\ir admin-current-session-fixture.sql
\ir media-variant-registry-install-fixture.sql
INSERT INTO public.ravdic_roles(role_key,name_ru,name_en) VALUES('fixture_analyst','Analyst','Analyst');
INSERT INTO public.ravdic_role_permissions(role_key,permission_key) VALUES('fixture_analyst','finance.reports_read'),('fixture_analyst','ai_catalog.read');
INSERT INTO public.ravdic_user_roles(user_id,role_key) VALUES('10000000-0000-4000-8000-000000000003','fixture_analyst');
-- Legacy telemetry is intentionally separate, only synthetic aggregate metadata columns.
CREATE TABLE public.media_generation_tasks(user_id uuid,id text PRIMARY KEY,kind text,model_id text,status text,archived boolean,created_at timestamptz);
CREATE TABLE public.research_jobs(id uuid PRIMARY KEY,user_id uuid,mode text,status text,created_at timestamptz);
CREATE TABLE public.research_calls(id uuid PRIMARY KEY,job_id uuid REFERENCES public.research_jobs,status text);
ALTER TABLE public.media_generation_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_calls ENABLE ROW LEVEL SECURITY;
INSERT INTO public.media_generation_tasks VALUES
 ('10000000-0000-4000-8000-000000000002','fixture-image-job-one','image','recraft-v4-1','success',false,now()),
 ('10000000-0000-4000-8000-000000000002','fixture-image-job-two','image','recraft-v4-1','error',true,now()),
 ('10000000-0000-4000-8000-000000000003','fixture-video-job','video','gemini-omni-flash-1-2','unknown',false,now()),
 ('10000000-0000-4000-8000-000000000003','fixture-audio-job','audio','gen-tts','processing',false,now());
INSERT INTO public.research_jobs VALUES
 ('99999999-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','deep','ready',now()),
 ('99999999-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','web','unknown',now());
INSERT INTO public.research_calls VALUES(gen_random_uuid(),'99999999-0000-4000-8000-000000000001','succeeded'),(gen_random_uuid(),'99999999-0000-4000-8000-000000000001','failed'),(gen_random_uuid(),'99999999-0000-4000-8000-000000000002','unknown');
\ir ledger-analytics-install-fixture.sql
DO $f$ BEGIN
 IF has_function_privilege('authenticated','public.ravdic_ai_admin_ledger_summary_v2(timestamptz,timestamptz,text,text,text,text,text)','EXECUTE') OR has_function_privilege('service_role','ravdic_ai_ledger_analytics_private.summary(timestamptz,timestamptz,text,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'default grant';END IF;
END $f$;
GRANT USAGE ON SCHEMA ravdic_ai_ledger_analytics_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_ledger_analytics_private.summary(timestamptz,timestamptz,text,text,text,text,text),public.ravdic_ai_admin_ledger_summary_v2(timestamptz,timestamptz,text,text,text,text,text) TO authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-4000-8000-000000000001','aal','aal2','role','authenticated','session_id','aaaaaaaa-aaaa-4aaa-8aaa-000000000001','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
DO $f$ BEGIN
 IF (public.ravdic_ai_admin_ledger_summary_v2(now()-interval '1 day',now()+interval '1 day')->>'reviewEnabled')::boolean THEN RAISE EXCEPTION 'default enabled';END IF;
END $f$;
RESET ROLE;
UPDATE ravdic_ai_ledger_analytics_private.control SET review_enabled=true;
-- Actual existing kernel, synthetic test-only prices and bonus balance from prior cases.
INSERT INTO public.ravdic_billing_units(unit_key,name_ru,name_en) VALUES('video_second','Fixture video sec','Fixture video sec') ON CONFLICT DO NOTHING;
SELECT public.ravdic_create_billing_service('ai_studio','variant:gemini-omni-flash-1-2.image.360p','genapi','variant:gemini-omni-flash-1-2.image.360p','Synthetic image video','Synthetic image video');
SELECT public.ravdic_publish_service_price((SELECT service_id FROM public.ravdic_billing_services WHERE service_key='variant:gemini-omni-flash-1-2.image.360p'),'RUB','video_second',1,100000,5000,transaction_timestamp());
SELECT public.ravdic_set_billing_service_enabled((SELECT service_id FROM public.ravdic_billing_services WHERE service_key='variant:gemini-omni-flash-1-2.image.360p'),true);
SELECT public.ravdic_create_usage_request('10000000-0000-4000-8000-000000000003',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='variant:gemini-omni-flash-1-2.image.360p'),'RUB','fixture-analytics-video');
SELECT public.ravdic_reserve_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-video'),40,clock_timestamp()+interval '1 hour');
SELECT public.ravdic_begin_usage_execution((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-video'));
SELECT public.ravdic_record_usage_item((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-video'),'video_second',3);
SELECT public.ravdic_complete_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-video'));
SELECT public.ravdic_create_billing_service('ai_studio','fixture.grok','genapi','grok-4-6','Synthetic text','Synthetic text');
SELECT public.ravdic_publish_service_price((SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.grok'),'RUB','input_token',1000,10000,5000,transaction_timestamp());
SELECT public.ravdic_publish_service_price((SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.grok'),'RUB','output_token',1000,10000,5000,transaction_timestamp());
SELECT public.ravdic_set_billing_service_enabled((SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.grok'),true);
SELECT public.ravdic_create_usage_request('10000000-0000-4000-8000-000000000002',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.grok'),'RUB','fixture-analytics-text');
SELECT public.ravdic_reserve_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-text'),10,clock_timestamp()+interval '1 hour');
SELECT public.ravdic_begin_usage_execution((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-text'));
SELECT public.ravdic_record_usage_item((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-text'),'input_token',1000);
SELECT public.ravdic_record_usage_item((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-text'),'output_token',1000);
SELECT public.ravdic_complete_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-text'));
SELECT public.ravdic_create_usage_request('10000000-0000-4000-8000-000000000002',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.grok'),'RUB','fixture-analytics-pending');
SELECT public.ravdic_reserve_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-pending'),10,clock_timestamp()+interval '1 hour');
SELECT public.ravdic_begin_usage_execution((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-pending'));
SELECT public.ravdic_create_usage_request('10000000-0000-4000-8000-000000000002',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.grok'),'RUB','fixture-analytics-reserved');
SELECT public.ravdic_reserve_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-reserved'),10,clock_timestamp()+interval '1 hour');
SELECT public.ravdic_create_usage_request('10000000-0000-4000-8000-000000000002',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.grok'),'RUB','fixture-analytics-unknown');
SELECT public.ravdic_reserve_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-unknown'),10,clock_timestamp()+interval '2 seconds');
SELECT public.ravdic_begin_usage_execution((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-analytics-unknown'));
SELECT pg_sleep(2.1);
DO $f$ DECLARE x jsonb;t jsonb;n bigint;amount numeric;v jsonb;BEGIN
 x:=public.ravdic_ai_admin_ledger_summary_v2(now()-interval '1 day',now()+interval '1 day');t:=x->'total';
 SELECT count(*) INTO n FROM public.ravdic_usage_requests WHERE currency_code='RUB';
 IF (t->>'requests')::bigint<>n OR (t->>'uniqueUsers')::bigint<>(SELECT count(DISTINCT user_id) FROM public.ravdic_usage_requests) THEN RAISE EXCEPTION 'cohort double count %',t;END IF;
 IF (t->>'requests')::bigint<>(SELECT sum((t->>k)::bigint) FROM unnest(ARRAY['ledgerSettled','reviewRequired','cancelled','pending','reservedNotStarted','notStarted']) k) OR (t->>'requests')::bigint<>(SELECT sum((g->'metrics'->>'requests')::bigint) FROM jsonb_array_elements(x->'groups') g) THEN RAISE EXCEPTION 'partition mismatch';END IF;
 IF (t->>'ledgerSettled')::bigint<4 OR (t->>'reviewRequired')::bigint<1 OR (t->>'pending')::bigint<1 OR (t->>'reservedNotStarted')::bigint<1 OR (t->>'cancelled')::bigint<1 THEN RAISE EXCEPTION 'missing status bucket %',t;END IF;
 SELECT sum(s.amount_minor) INTO amount FROM public.ravdic_usage_settlements s JOIN public.ravdic_reconcile_usage_settlements() r USING(request_id) WHERE r.identity_correct AND r.ledger_correct;
 IF (t->>'recordedWalletChargeMinor')::numeric IS DISTINCT FROM amount THEN RAISE EXCEPTION 'wallet charge mismatch';END IF;
 IF (t->>'recordedVideoSeconds')::bigint<>3 OR t->'verifiedProviderCostAtoms'<>'null'::jsonb OR t->'verifiedProviderUsage'<>'null'::jsonb OR t->'cashRevenueMinor'<>'null'::jsonb OR t->'netProfitMinor'<>'null'::jsonb THEN RAISE EXCEPTION 'false provider/revenue proof';END IF;
 IF x->>'registeredAccounts'<>'3' OR x::text LIKE '%10000000-0000-4000-8000-%' OR x::text LIKE '%fixture-analytics-text%' OR x::text LIKE '%fixture-image-job-one%' THEN RAISE EXCEPTION 'private IDs or wrong user count';END IF;
 IF x->'legacyJobs'->>'notAdditiveToWallet'<>'true' OR (SELECT sum((z->>'jobs')::bigint) FROM jsonb_array_elements(x->'legacyJobs'->'media') z)<>4 OR (SELECT sum((z->>'recordedCalls')::bigint) FROM jsonb_array_elements(x->'legacyJobs'->'research') z)<>3 THEN RAISE EXCEPTION 'legacy count mismatch';END IF;
 v:=public.ravdic_ai_admin_ledger_summary_v2(now()-interval '1 day',now()+interval '1 day','ai_studio','genapi','gemini-omni-flash-1-2','other','video');
 IF v->'total'->>'requests'<>'1' OR v->'total'->>'recordedVideoSeconds'<>'3' OR v->'legacyJobs'<>'null'::jsonb OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'groups') z WHERE z->>'identityStatus'='exact_registry') THEN RAISE EXCEPTION 'variant filter %',v;END IF;
 v:=public.ravdic_ai_admin_ledger_summary_v2(now()-interval '1 day',now()+interval '1 day','ai_studio','genapi','grok-4-6','grok','text');
 IF v->'total'->>'requests'<>'4' OR v->'total'->>'recordedInputTokens'<>'1000' THEN RAISE EXCEPTION 'text filter %',v;END IF;
 BEGIN PERFORM public.ravdic_ai_admin_ledger_summary_v2(now()-interval '94 days',now());RAISE EXCEPTION 'unbounded period';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
END $f$;
-- Actual SQL gate semantics with synthetic sessions. Genuine MFA independently tested.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-4000-8000-000000000003','aal','aal2','role','authenticated','session_id','aaaaaaaa-aaaa-4aaa-8aaa-000000000003','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
DO $f$ BEGIN
 IF public.ravdic_ai_admin_ledger_summary_v2(now()-interval '1 day',now()+interval '1 day')->'registeredAccounts'<>'null'::jsonb THEN RAISE EXCEPTION 'registered user count without users.read';END IF;
END $f$;
RESET ROLE;
DELETE FROM auth.sessions WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-000000000003';
SET ROLE authenticated;
DO $f$ BEGIN
 BEGIN PERFORM public.ravdic_ai_admin_ledger_summary_v2(now()-interval '1 day',now()+interval '1 day');RAISE EXCEPTION 'revoked session allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $f$;
RESET ROLE;
SELECT 'AI_LEDGER_ANALYTICS_NATIVE_PASS' result;
