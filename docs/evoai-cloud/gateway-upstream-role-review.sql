-- Rollback-only: new exact private functions, no direct tables and no upstream secret handling from public callers.
BEGIN;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.finish_browser_upstream_review(text,text,uuid,uuid,uuid,text,timestamptz,bytea,text,bytea) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.claim_upstream_renewal(uuid,text,bytea) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.commit_upstream_renewal(uuid,bytea,uuid,uuid,text,timestamptz,text,bytea) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.fail_upstream_renewal(uuid,bytea) TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.reap_upstream_review(integer) TO ravdic_evoai_gateway;
DO $f$ BEGIN
 IF has_table_privilege('ravdic_evoai_gateway','ravdic_desktop_grant_private.upstream_vault','SELECT') OR has_table_privilege('ravdic_evoai_gateway','ravdic_desktop_grant_private.upstream_vault','UPDATE') OR has_function_privilege('ravdic_evoai_gateway','ravdic_desktop_grant_private.store_upstream_fixture(uuid,uuid,uuid,text,timestamptz,text,bytea)','EXECUTE') OR has_function_privilege('authenticated','ravdic_desktop_grant_private.finish_browser_upstream_review(text,text,uuid,uuid,uuid,text,timestamptz,bytea,text,bytea)','EXECUTE') THEN RAISE EXCEPTION 'Renewal privilege drift';END IF;
END $f$;
ROLLBACK;
