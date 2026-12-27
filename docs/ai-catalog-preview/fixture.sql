-- Isolated PostgreSQL fixture only; no production URL, user data or secrets.
\set ON_ERROR_STOP on
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT COALESCE(NULLIF(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE TABLE public.ravdic_products(product_key text PRIMARY KEY,status text NOT NULL);
INSERT INTO public.ravdic_products VALUES('ai_studio','development'),('other_product','development');
CREATE TABLE public.ravdic_billing_services(service_id uuid PRIMARY KEY,product_key text NOT NULL REFERENCES public.ravdic_products,service_key text NOT NULL,provider_key text NOT NULL,model_key text NOT NULL,is_enabled boolean NOT NULL DEFAULT false,UNIQUE(product_key,service_key));
CREATE TABLE public.ravdic_service_prices(price_id uuid PRIMARY KEY,service_id uuid NOT NULL REFERENCES public.ravdic_billing_services,currency_code text NOT NULL,unit_key text NOT NULL,effective_from timestamptz NOT NULL);
CREATE TABLE public.ravdic_roles(role_key text PRIMARY KEY);
INSERT INTO public.ravdic_roles VALUES('owner'),('admin'),('catalog_editor'),('viewer'),('support');
CREATE TABLE public.ravdic_permissions(permission_key text PRIMARY KEY,name_ru text NOT NULL,name_en text NOT NULL,category text NOT NULL);
INSERT INTO public.ravdic_permissions VALUES('finance.pricing_manage','Finance','Finance','finance'),('products.manage','Products','Products','products');
CREATE TABLE public.ravdic_role_permissions(role_key text REFERENCES public.ravdic_roles,permission_key text REFERENCES public.ravdic_permissions,PRIMARY KEY(role_key,permission_key));
INSERT INTO public.ravdic_role_permissions VALUES('owner','finance.pricing_manage'),('owner','products.manage'),('admin','products.manage');
CREATE TABLE public.ravdic_user_roles(user_id uuid NOT NULL,role_key text REFERENCES public.ravdic_roles,PRIMARY KEY(user_id,role_key));
INSERT INTO public.ravdic_user_roles VALUES
 ('10000000-0000-0000-0000-000000000001','owner'),
 ('10000000-0000-0000-0000-000000000002','admin'),
 ('10000000-0000-0000-0000-000000000003','catalog_editor'),
 ('10000000-0000-0000-0000-000000000004','viewer'),
 ('10000000-0000-0000-0000-000000000005','support');
CREATE FUNCTION public.ravdic_has_permission(p_permission_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS(SELECT 1 FROM public.ravdic_user_roles u JOIN public.ravdic_role_permissions p ON p.role_key=u.role_key WHERE u.user_id=auth.uid() AND p.permission_key=p_permission_key) $$;
CREATE TABLE public.ravdic_audit_log(event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor_user_id uuid,action_key text,target_type text,target_id text,event_status text,details jsonb);
CREATE FUNCTION public.ravdic_write_audit_event(p_actor uuid,p_action text,p_type text,p_target text,p_status text,p_details jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$ DECLARE v uuid; BEGIN INSERT INTO public.ravdic_audit_log(actor_user_id,action_key,target_type,target_id,event_status,details)
VALUES(p_actor,p_action,p_type,p_target,p_status,p_details) RETURNING event_id INTO v; RETURN v; END $$;
REVOKE ALL ON FUNCTION public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.fixture_assert(p_ok boolean,p_label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',p_label; END IF;
 RAISE NOTICE 'PASS: %',p_label;
END $$;
\ir catalog.sql
-- Independently compare every seed's stable ID, family, exact dispatched slug, name, limits and order.
WITH expected(model_id,family_key,provider_model_key,default_name,context_tokens,max_output_tokens,sort_order) AS (VALUES
 ('gpt-6-sol','openai','gpt-6-sol','GPT-6 Sol',1050000,128000,1),
 ('gpt-5-6-sol','openai','gpt-5-6-sol','GPT-5.6 Sol',1000000,128000,2),
 ('gpt-5-6-luna','openai','gpt-5-6-luna','GPT-5.6 Luna',1000000,128000,3),
 ('gpt-5-6-terra','openai','gpt-5-6-terra','GPT-5.6 Terra',1000000,128000,4),
 ('gpt-4-1-mini','openai','gpt-4.1-mini','GPT-4.1 mini',1050000,4096,5),
 ('deepseek-v4-1-flash','deepseek','deepseek-v4-1-flash','DeepSeek V4.1 Flash',1048576,384000,6),
 ('deepseek-v3-2','deepseek','deepseek-chat','DeepSeek V3.2',128000,8000,7),
 ('deepseek-v3','deepseek','deepseek-v3','DeepSeek V3',64000,16000,8),
 ('gemini-3-7-flash','gemini','gemini-3-7-flash','Gemini 3.7 Flash',1000000,65000,9),
 ('gemini-3-8-flash','gemini','gemini-3-8-flash','Gemini 3.8 Flash',1000000,65000,10),
 ('gemini-2-5-flash-lite','gemini','gemini-2-5-flash-lite','Gemini 2.5 Flash-Lite',1048576,8192,11),
 ('grok-4-7','grok','grok-4-7','Grok 4.7',500000,500000,12),
 ('grok-4-6','grok','grok-4-6','Grok 4.6',500000,128000,13),
 ('grok-4','grok','grok-4','Grok 4',131072,null,14),
 ('grok-4-3','grok','grok-4-3','Grok 4.3',1000000,500000,15)
), actual AS (
 SELECT m.model_id,r.family_key,r.provider_model_key,r.default_name,r.context_tokens,r.max_output_tokens,m.sort_order
 FROM ravdic_ai_catalog_private.models m JOIN ravdic_ai_catalog_private.routes r ON r.route_key=m.route_key
 WHERE m.product_key='ai_studio'
), diff AS ((SELECT * FROM expected EXCEPT SELECT * FROM actual) UNION ALL (SELECT * FROM actual EXCEPT SELECT * FROM expected))
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM diff),'all 15 exact deployed gateway IDs, slugs, limits, names and order');
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM ravdic_ai_catalog_private.routes WHERE model_id IN ('grok-3','grok-4-1','gemini-2-5-flash')),'retired variants not admitted (historical records unaffected)');
INSERT INTO public.ravdic_role_permissions VALUES('catalog_editor','ai_catalog.read'),('catalog_editor','ai_catalog.manage'),('viewer','ai_catalog.read');
-- Synthetic approved second route demonstrates switching/rebinding; never a production route.
INSERT INTO ravdic_ai_catalog_private.routes VALUES
 ('gpt-6-sol.synthetic-v2','ai_studio','gpt-6-sol','openai','text','genapi','synthetic-route','Synthetic route',1000,100,ARRAY['input_token','output_token']),
 ('synthetic-model.test','ai_studio','synthetic-model','other','text','genapi','synthetic-model','Synthetic approved model',100,20,ARRAY['input_token','output_token']);
INSERT INTO public.ravdic_billing_services VALUES
 ('20000000-0000-0000-0000-000000000001','ai_studio','fixture-a','genapi','gpt-6-sol',true),
 ('20000000-0000-0000-0000-000000000002','other_product','fixture-b','genapi','gpt-6-sol',true),
 ('20000000-0000-0000-0000-000000000003','ai_studio','fixture-c','genapi','other-model',true),
 ('20000000-0000-0000-0000-000000000004','ai_studio','fixture-d','genapi','synthetic-route',false);
INSERT INTO public.ravdic_service_prices VALUES
 (gen_random_uuid(),'20000000-0000-0000-0000-000000000001','RUB','input_token',now()-interval '1 day');
SELECT public.fixture_assert((SELECT count(*)=15 AND bool_and(state='disabled' AND NOT mobile_enabled AND NOT web_enabled AND billing_service_id IS NULL) FROM ravdic_ai_catalog_private.models),'15 exact seed IDs, disabled, no billing links');
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ravdic_ai_catalog_private' AND c.relkind='r' AND NOT c.relrowsecurity),'all private tables use RLS');
SELECT public.fixture_assert(NOT has_table_privilege('authenticated','ravdic_ai_catalog_private.routes','SELECT') AND NOT has_table_privilege('authenticated','ravdic_ai_catalog_private.models','UPDATE') AND NOT has_table_privilege('service_role','ravdic_ai_catalog_private.models','INSERT'),'no direct table privileges');
SELECT public.fixture_assert(NOT has_function_privilege('anon','public.ravdic_ai_catalog_admin_read()','EXECUTE') AND NOT has_function_privilege('service_role','public.ravdic_ai_catalog_admin_read()','EXECUTE') AND NOT has_function_privilege('authenticated','ravdic_ai_catalog_private.preview_catalog(text,text)','EXECUTE'),'no anonymous/service RPC or direct preview grants');
SELECT public.fixture_assert(
 NOT EXISTS(SELECT 1 FROM jsonb_array_elements(ravdic_ai_catalog_private.preview_catalog('ai_studio','mobile')->'models') m
 WHERE m->>'available'<>'false' OR m->'pricing'<>'null'::jsonb OR m ? 'routeKey' OR m ? 'provider_model_key' OR m ? 'billingServiceId'),
 'preview DTO always disabled, no internal IDs/rates');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claims','{"aal":"aal1"}',false);
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_read(); RAISE EXCEPTION 'AAL1 bypass'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: owner AAL1 denied'; END $$;
SELECT set_config('request.jwt.claims','{"aal":"aal2","client_id":"oauth-client"}',false);
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_read(); RAISE EXCEPTION 'OAuth client bypass'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: OAuth-client token denied'; END $$;
SELECT set_config('request.jwt.claims','{"aal":"aal2"}',false);
SELECT public.fixture_assert(jsonb_array_length(public.ravdic_ai_catalog_admin_read()->'models')=15,'owner reads catalog');
SELECT public.fixture_assert(position('provider_model_key' IN public.ravdic_ai_catalog_admin_read()::text)=0 AND position('gpt-5.6-sol' IN public.ravdic_ai_catalog_admin_read()::text)=0,'admin DTO does not expose raw routing keys');
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_create('grok-3.genapi-v1'); RAISE EXCEPTION 'Retired route admitted'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: retired route rejected'; END $$;
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_create('grok-4-1.genapi-v1'); RAISE EXCEPTION 'Retired route admitted'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: retired 4.1 route rejected'; END $$;
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_create('gemini-2-5-flash.genapi-v1'); RAISE EXCEPTION 'Retired route admitted'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: retired Gemini route rejected'; END $$;
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_create('https://evil.example'); RAISE EXCEPTION 'Unknown route accepted'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: arbitrary route rejected'; END $$;
SELECT public.fixture_assert(public.ravdic_ai_catalog_admin_create('synthetic-model.test')='synthetic-model','create only catalog-listed route');
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_create('synthetic-model.test'); RAISE EXCEPTION 'duplicate created'; EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS: duplicate stable ID rejected'; END $$;

SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_read(); RAISE EXCEPTION 'admin inherited new access'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: default admin has no implicit AI-catalog access'; END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000005',false);
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_read(); RAISE EXCEPTION 'support bypass'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: support denied'; END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',false);
SELECT public.fixture_assert(jsonb_array_length(public.ravdic_ai_catalog_admin_read()->'models')=16,'explicit read-only grant works');
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_create('gpt-6-sol.genapi-v1'); RAISE EXCEPTION 'viewer write bypass'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: read-only cannot mutate'; END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_finance_bind('ai_studio','gpt-6-sol',1,'20000000-0000-0000-0000-000000000001'); RAISE EXCEPTION 'editor billing bypass'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS: metadata editor cannot bind finance service'; END $$;
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',1,'gpt-6-sol.genapi-v1','GPT','des','des',1,'configured',true,false); RAISE EXCEPTION 'unbound model configured'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: unbound model cannot configure'; END $$;
SELECT public.fixture_assert(public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',1,'gpt-6-sol.genapi-v1','GPT revised','ru','en',1,'disabled',false,false),'explicit editor metadata update');
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',1,'gpt-6-sol.genapi-v1','stale','ru','en',1,'disabled',false,false); RAISE EXCEPTION 'stale accepted'; EXCEPTION WHEN serialization_failure THEN RAISE NOTICE 'PASS: stale revision rejected'; END $$;
SELECT public.fixture_assert(NOT public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',2,'gpt-6-sol.genapi-v1','GPT revised','ru','en',1,'disabled',false,false),'identical edit no-op');
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',2,'gpt-4-1-mini.genapi-v1','bad alias','ru','en',1,'disabled',false,false); RAISE EXCEPTION 'cross-model route accepted'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: cross-model route denied'; END $$;
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',2,'gpt-6-sol.genapi-v1','<script>','ru','en',1,'disabled',false,false); RAISE EXCEPTION 'unsafe metadata accepted'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: unsafe metadata rejected'; END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_finance_bind('ai_studio','gpt-6-sol',2,'20000000-0000-0000-0000-000000000002'); RAISE EXCEPTION 'cross-product service accepted'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: cross-product service rejected'; END $$;
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_finance_bind('ai_studio','gpt-6-sol',2,'20000000-0000-0000-0000-000000000003'); RAISE EXCEPTION 'wrong service accepted'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: wrong model service rejected'; END $$;
SELECT public.fixture_assert(public.ravdic_ai_catalog_finance_bind('ai_studio','gpt-6-sol',2,'20000000-0000-0000-0000-000000000001'),'matching service bound by finance permission');
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',3,'gpt-6-sol.genapi-v1','GPT revised','ru','en',1,'configured',true,false); RAISE EXCEPTION 'missing output price allowed'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: all required unit prices required'; END $$;
RESET ROLE;
INSERT INTO public.ravdic_service_prices VALUES(gen_random_uuid(),'20000000-0000-0000-0000-000000000001','RUB','output_token',now()-interval '1 day');
SET ROLE authenticated;
SELECT public.fixture_assert(public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',3,'gpt-6-sol.genapi-v1','GPT revised','ru','en',1,'configured',true,false),'configured candidate with exact kernel service and unit coverage, no actual runtime enable');
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_finance_bind('ai_studio','gpt-6-sol',4,NULL); RAISE EXCEPTION 'configured binding mutated'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: configured model binding immutable until disabled'; END $$;
DO $$ BEGIN PERFORM public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',4,'gpt-6-sol.synthetic-v2','GPT revised','ru','en',1,'configured',true,false); RAISE EXCEPTION 'route swapped live'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS: route change requires disabled state'; END $$;
SELECT public.fixture_assert(public.ravdic_ai_catalog_admin_update('ai_studio','gpt-6-sol',4,'gpt-6-sol.synthetic-v2','GPT revised','ru','en',1,'disabled',false,false),'changing approved route disables and clears billing link');
RESET ROLE;
SELECT public.fixture_assert((SELECT billing_service_id IS NULL AND state='disabled' AND NOT mobile_enabled AND NOT web_enabled FROM ravdic_ai_catalog_private.models WHERE model_id='gpt-6-sol'),'route change cleared old binding');
SELECT public.fixture_assert((SELECT count(*)=5 AND bool_and(actor_user_id IS NOT NULL AND details ? 'after') FROM public.ravdic_audit_log),'every successful change audited, failed/no-op not logged');
SELECT public.fixture_assert((SELECT count(*)=4 FROM public.ravdic_billing_services) AND (SELECT count(*)=2 FROM public.ravdic_service_prices),'kernel rows unchanged by catalog RPCs');
SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(ravdic_ai_catalog_private.preview_catalog('ai_studio','web')->'models') m WHERE m->>'available'<>'false'),'preview remains fail closed even after configured state');
SELECT 'CATALOG_FIXTURE_PASS' AS result;
