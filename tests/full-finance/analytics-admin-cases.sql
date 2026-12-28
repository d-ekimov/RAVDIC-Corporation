\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
-- Local synthetic Auth evidence only; existing finance fixture stored only user IDs.
ALTER TABLE auth.users ADD COLUMN email_confirmed_at timestamptz,ADD COLUMN phone_confirmed_at timestamptz,ADD COLUMN banned_until timestamptz,ADD COLUMN deleted_at timestamptz,ADD COLUMN is_anonymous boolean NOT NULL DEFAULT false;
UPDATE auth.users SET email_confirmed_at=clock_timestamp();
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users,aal text NOT NULL CHECK(aal IN('aal1','aal2')),not_after timestamptz,oauth_client_id uuid);
INSERT INTO auth.sessions(id,user_id,aal) VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','aal2'),('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','aal2');
INSERT INTO public.ravdic_permissions(permission_key,name_ru,name_en,category) VALUES('finance.reports_read','Reports','Reports','finance'),('ai_catalog.read','AI catalog read','AI catalog read','products');
INSERT INTO public.ravdic_role_permissions(role_key,permission_key) VALUES('owner','finance.reports_read'),('owner','ai_catalog.read');
CREATE FUNCTION ravdic_ai_analytics_private.admin_read(p_from timestamptz,p_until timestamptz,p_product text,p_provider text,p_model text,p_family text,p_category text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE actor uuid:=auth.uid(); jwt jsonb:=auth.jwt(); sid text;
BEGIN
 sid:=jwt->>'session_id';
 IF actor IS NULL OR jwt->>'role' IS DISTINCT FROM 'authenticated' OR jwt->>'aal' IS DISTINCT FROM 'aal2' OR jwt->>'client_id' IS NOT NULL OR sid IS NULL OR sid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Analytics access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id WHERE s.id=sid::uuid AND s.user_id=actor AND s.aal='aal2' AND s.oauth_client_id IS NULL AND (s.not_after IS NULL OR s.not_after>statement_timestamp()) AND u.deleted_at IS NULL AND NOT u.is_anonymous AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL))
 OR public.ravdic_has_permission('finance.reports_read') IS DISTINCT FROM true OR public.ravdic_has_permission('ai_catalog.read') IS DISTINCT FROM true THEN RAISE EXCEPTION 'Analytics access denied' USING ERRCODE='42501'; END IF;
 RETURN ravdic_ai_analytics_private.summary(p_from,p_until,p_product,p_provider,p_model,p_family,p_category);
END $f$;
CREATE FUNCTION public.ravdic_ai_admin_usage_summary_v1(p_from timestamptz,p_until timestamptz,p_product text,p_provider text,p_model text,p_family text,p_category text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_ai_analytics_private.admin_read(p_from,p_until,p_product,p_provider,p_model,p_family,p_category) $f$;
REVOKE ALL ON FUNCTION ravdic_ai_analytics_private.admin_read(timestamptz,timestamptz,text,text,text,text,text),public.ravdic_ai_admin_usage_summary_v1(timestamptz,timestamptz,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_ai_analytics_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_analytics_private.admin_read(timestamptz,timestamptz,text,text,text,text,text),public.ravdic_ai_admin_usage_summary_v1(timestamptz,timestamptz,text,text,text,text,text) TO authenticated;
COMMIT;
CREATE FUNCTION pg_temp.check_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $f$;
CREATE FUNCTION pg_temp.read_summary() RETURNS jsonb LANGUAGE sql AS $f$ SELECT public.ravdic_ai_admin_usage_summary_v1(clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 second','ai_studio',NULL,NULL,NULL,NULL) $f$;
CREATE FUNCTION pg_temp.denied() RETURNS boolean LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_temp.read_summary();RETURN false;EXCEPTION WHEN insufficient_privilege THEN RETURN true;END $f$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"20000000-0000-4000-8000-000000000001"}',false);
SELECT pg_temp.check_true(pg_temp.read_summary()->>'verification'='synthetic_receipts_only' AND (pg_temp.read_summary()->'total'->>'requests')::bigint>0,'owner current AAL2 and both permissions reads actual fixture aggregate');
SELECT pg_temp.check_true(NOT has_function_privilege('authenticated','ravdic_ai_analytics_private.summary(timestamptz,timestamptz,text,text,text,text,text)','EXECUTE') AND NOT has_table_privilege('authenticated','ravdic_ai_analytics_private.dimensions','SELECT'),'unchecked summary and dimensions not privileged for client');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1","session_id":"20000000-0000-4000-8000-000000000001"}',false);
SELECT pg_temp.check_true(pg_temp.denied(),'AAL1 owner denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"20000000-0000-4000-8000-000000000002"}',false);
SELECT pg_temp.check_true(pg_temp.denied(),'foreign session ID denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"20000000-0000-4000-8000-000000000001"}',false);
RESET ROLE;
DELETE FROM public.ravdic_role_permissions WHERE role_key='owner' AND permission_key='ai_catalog.read';
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.denied(),'revoked catalog permission denied with same token');
RESET ROLE;
INSERT INTO public.ravdic_role_permissions VALUES('owner','ai_catalog.read');
DELETE FROM public.ravdic_role_permissions WHERE role_key='owner' AND permission_key='finance.reports_read';
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.denied(),'revoked report permission denied with same token');
RESET ROLE;
INSERT INTO public.ravdic_role_permissions VALUES('owner','finance.reports_read');
UPDATE auth.sessions SET aal='aal1' WHERE id='20000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.denied(),'stored AAL1 cannot be elevated by AAL2 claim');
RESET ROLE;
UPDATE auth.sessions SET aal='aal2' WHERE id='20000000-0000-4000-8000-000000000001';
UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 day' WHERE id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.denied(),'banned owner denied despite current session');
RESET ROLE;
UPDATE auth.users SET banned_until=NULL WHERE id='10000000-0000-4000-8000-000000000001';
DELETE FROM auth.sessions WHERE id='20000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.denied(),'revoked session denied');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"20000000-0000-4000-8000-000000000002"}',false);
SELECT pg_temp.check_true(pg_temp.denied(),'ordinary AAL2 user denied report regardless of wallet access');
RESET ROLE;
SELECT pg_temp.check_true(NOT has_function_privilege('anon','public.ravdic_ai_admin_usage_summary_v1(timestamptz,timestamptz,text,text,text,text,text)','EXECUTE') AND NOT has_function_privilege('service_role','public.ravdic_ai_admin_usage_summary_v1(timestamptz,timestamptz,text,text,text,text,text)','EXECUTE'),'anonymous and service role cannot execute fixture report');
