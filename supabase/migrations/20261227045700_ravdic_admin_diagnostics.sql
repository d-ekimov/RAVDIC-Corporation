BEGIN;
DO $pre$ BEGIN IF to_regnamespace('ravdic_diagnostics_private') IS NOT NULL OR to_regprocedure('public.ravdic_admin_diagnostics()') IS NOT NULL THEN RAISE EXCEPTION 'Diagnostics preflight drift'; END IF; END $pre$;
CREATE SCHEMA ravdic_diagnostics_private;
REVOKE ALL ON SCHEMA ravdic_diagnostics_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_diagnostics_private.snapshot() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
BEGIN
 IF auth.uid() IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2' OR public.ravdic_has_permission('diagnostics.read') IS DISTINCT FROM true THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'checked_at',pg_catalog.statement_timestamp(),
 'db_started_at',pg_catalog.pg_postmaster_start_time(),
 'db_bytes',pg_catalog.pg_database_size(pg_catalog.current_database())::text,
 'client_connections',(SELECT count(*)::text FROM pg_catalog.pg_stat_activity WHERE datname=pg_catalog.current_database() AND backend_type='client backend'),
 'active_connections',(SELECT count(*)::text FROM pg_catalog.pg_stat_activity WHERE datname=pg_catalog.current_database() AND backend_type='client backend' AND state='active'),
 'public_tables',(SELECT count(*)::text FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN('r','p')),
 'rls_tables',(SELECT count(*)::text FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN('r','p') AND c.relrowsecurity),
 'storage_buckets',(SELECT count(*)::text FROM storage.buckets),
 'storage_objects',(SELECT count(*)::text FROM storage.objects));
END $f$;
CREATE FUNCTION public.ravdic_admin_diagnostics() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_diagnostics_private.snapshot() $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_diagnostics_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ravdic_admin_diagnostics() FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_diagnostics_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_diagnostics_private.snapshot(),public.ravdic_admin_diagnostics() TO authenticated;
COMMIT;
