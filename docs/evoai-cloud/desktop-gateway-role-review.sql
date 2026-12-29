-- Review only. No production role installed, no LOGIN password or secret.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $f$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ravdic_evoai_gateway') THEN RAISE EXCEPTION 'Gateway role already exists';END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.prosecdef AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
 AND EXISTS(SELECT 1 FROM aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) e WHERE e.grantee=0 AND e.privilege_type='USAGE')
 AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) e WHERE e.grantee=0 AND e.privilege_type='EXECUTE'))
 THEN RAISE EXCEPTION 'Public executable security definer drift; review before role installation';END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relkind IN('r','p','v','m','S') AND n.nspname IN('public','auth','storage')
 AND EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 's'::"char" ELSE 'r'::"char" END,c.relowner))) e WHERE e.grantee=0))
 THEN RAISE EXCEPTION 'Public relation ACL drift; review before role installation';END IF;
END $f$;
CREATE ROLE ravdic_evoai_gateway NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA ravdic_desktop_grant_private TO ravdic_evoai_gateway;
CREATE FUNCTION ravdic_desktop_grant_private.gateway_health(p_authority uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control c WHERE c.singleton AND c.mode='pilot' AND c.authority_key=p_authority);
$f$;
REVOKE ALL ON FUNCTION ravdic_desktop_grant_private.gateway_health(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.gateway_health(uuid) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.begin_browser(bytea,bytea,uuid,text,text,text,text,timestamptz) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.browser_context(text,text,uuid) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.finish_browser(text,text,uuid,uuid,uuid,text,timestamptz,bytea,boolean) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.exchange_idempotent(bytea,bytea,text,bytea,text,text,text,uuid,uuid,bytea,bytea,timestamptz,timestamptz) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.refresh_idempotent(bytea,bytea,text,bytea,uuid,text,bytea,bytea,timestamptz) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.execute_action(text,text,text,jsonb) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.authenticate_access(text) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.read_profile(text) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.list_devices(text) TO ravdic_evoai_gateway;
DO $f$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','auth','storage','ravdic_desktop_grant_private') AND c.relkind IN('r','p','v','m')
 AND (has_table_privilege('ravdic_evoai_gateway',c.oid,'select') OR has_table_privilege('ravdic_evoai_gateway',c.oid,'insert') OR has_table_privilege('ravdic_evoai_gateway',c.oid,'update') OR has_table_privilege('ravdic_evoai_gateway',c.oid,'delete')))
 THEN RAISE EXCEPTION 'Gateway has direct relation privilege';END IF;
 IF pg_has_role('ravdic_evoai_gateway','authenticated','MEMBER') OR pg_has_role('ravdic_evoai_gateway','service_role','MEMBER') OR pg_has_role('ravdic_evoai_gateway','anon','MEMBER') THEN RAISE EXCEPTION 'Unexpected role membership';END IF;
END $f$;
ROLLBACK;
