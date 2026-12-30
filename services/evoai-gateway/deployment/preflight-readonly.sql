-- Read-only preflight: run against the exact approved project before any installation.
-- These queries return metadata only, never user rows or credentials.
SELECT to_regnamespace('ravdic_desktop_grant_private') IS NOT NULL AS account_schema_exists,
 EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ravdic_evoai_gateway') AS gateway_role_exists,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ravdic_profiles'::regclass AND tgname='desktop_shared_profile_revision') AS revision_trigger_exists;
WITH meta AS (SELECT concat_ws('|',table_schema,table_name,column_name,ordinal_position,data_type,is_nullable,column_default) AS item
 FROM information_schema.columns WHERE(table_schema='auth' AND table_name IN('users','sessions','identities','mfa_factors'))
 OR(table_schema='public' AND table_name IN('ravdic_profiles','ravdic_products','ravdic_user_products','ravdic_user_roles','ravdic_roles','ravdic_role_permissions','ravdic_permissions')))
SELECT count(*) AS column_count,md5(string_agg(item,';' ORDER BY item)) AS fingerprint FROM meta;
SELECT p.oid::regprocedure::text AS signature,md5(pg_get_functiondef(p.oid)) AS definition_md5
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN('ravdic_user_has_product_access','ravdic_profile_before_update');

-- Additional isolated schema absence/read-only checks; names only, never rows.
SELECT name,to_regnamespace(name) IS NOT NULL AS installed FROM (VALUES('ravdic_evoai_sync_v1'),('ravdic_evoai_privacy_sync_v1'),('ravdic_evoai_events_private'),('ravdic_evoai_wallet_private')) AS x(name);
SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ravdic_evoai_gateway_login') AS dedicated_login_exists;
SELECT count(*) AS public_execute_security_definers FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prosecdef AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) e WHERE e.grantee=0 AND e.privilege_type='EXECUTE');
