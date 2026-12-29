-- Server-only, encrypted transient browser PKCE flow. Review transaction; no production install.
BEGIN;
CREATE TABLE ravdic_desktop_grant_private.provider_pending(
 nonce_hash bytea PRIMARY KEY REFERENCES ravdic_desktop_grant_private.browser_pending(nonce_hash) ON DELETE CASCADE,
 stage text NOT NULL CHECK(stage IN('prepared','exchanging','authenticated','challenging','challenged','verifying','consenting')),
 key_version text NOT NULL CHECK(key_version~'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
 ciphertext bytea NOT NULL CHECK(octet_length(ciphertext) BETWEEN 32 AND 32768),
 lease_hash bytea,lease_until timestamptz,
 CHECK((stage IN('exchanging','challenging','verifying','consenting'))=(lease_hash IS NOT NULL AND lease_until IS NOT NULL)),
 CHECK(lease_hash IS NULL OR octet_length(lease_hash)=32)
);
ALTER TABLE ravdic_desktop_grant_private.provider_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.provider_pending FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_desktop_grant_private.lock_provider_browser(p_nonce text,p_csrf text,p_authority uuid) RETURNS bytea
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE k bytea;BEGIN
 IF coalesce(p_nonce,'')!~'^[A-Za-z0-9_-]{43}$' OR coalesce(p_csrf,'')!~'^[A-Za-z0-9_-]{43}$' OR p_authority IS NULL THEN RETURN NULL;END IF;
 SELECT b.nonce_hash INTO k FROM ravdic_desktop_grant_private.browser_pending b
 WHERE b.nonce_hash=sha256(convert_to(p_nonce,'UTF8')) AND b.csrf_hash=sha256(convert_to(p_csrf,'UTF8')) AND b.authority_key=p_authority AND b.method='site' AND b.expires_at>statement_timestamp()
 AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control c WHERE c.singleton AND c.mode='pilot' AND c.authority_key=p_authority AND c.generation=b.control_generation)
 FOR UPDATE;
 RETURN k;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.bff_start(p_nonce text,p_csrf text,p_authority uuid,p_key text,p_cipher bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE k bytea;BEGIN
 IF coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' OR coalesce(octet_length(p_cipher),0) NOT BETWEEN 32 AND 32768 THEN RETURN false;END IF;
 k:=ravdic_desktop_grant_private.lock_provider_browser(p_nonce,p_csrf,p_authority);IF k IS NULL THEN RETURN false;END IF;
 INSERT INTO ravdic_desktop_grant_private.provider_pending(nonce_hash,stage,key_version,ciphertext) VALUES(k,'prepared',p_key,p_cipher) ON CONFLICT DO NOTHING;RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.bff_inspect(p_nonce text,p_csrf text,p_authority uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE k bytea;r ravdic_desktop_grant_private.provider_pending%ROWTYPE;BEGIN
 k:=ravdic_desktop_grant_private.lock_provider_browser(p_nonce,p_csrf,p_authority);IF k IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO r FROM ravdic_desktop_grant_private.provider_pending p WHERE p.nonce_hash=k;IF NOT FOUND THEN RETURN NULL;END IF;
 IF r.stage NOT IN('authenticated','challenged') THEN RETURN jsonb_build_object('stage',r.stage);END IF;
 RETURN jsonb_build_object('stage',r.stage,'keyVersion',r.key_version,'ciphertext',encode(r.ciphertext,'hex'));
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.bff_claim(p_nonce text,p_csrf text,p_authority uuid,p_from text,p_to text,p_lease bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE k bytea;r ravdic_desktop_grant_private.provider_pending%ROWTYPE;BEGIN
 IF octet_length(p_lease) IS DISTINCT FROM 32 OR NOT coalesce((p_from,p_to) IN(('prepared','exchanging'),('authenticated','challenging'),('challenged','verifying'),('authenticated','consenting')),false) THEN RETURN NULL;END IF;
 k:=ravdic_desktop_grant_private.lock_provider_browser(p_nonce,p_csrf,p_authority);IF k IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO r FROM ravdic_desktop_grant_private.provider_pending p WHERE p.nonce_hash=k FOR UPDATE;
 IF NOT FOUND OR r.stage<>p_from THEN RETURN NULL;END IF;
 UPDATE ravdic_desktop_grant_private.provider_pending p SET stage=p_to,lease_hash=p_lease,lease_until=statement_timestamp()+interval '30 seconds' WHERE p.nonce_hash=k;
 RETURN jsonb_build_object('stage',r.stage,'keyVersion',r.key_version,'ciphertext',encode(r.ciphertext,'hex'));
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.bff_commit(p_nonce text,p_csrf text,p_authority uuid,p_lease bytea,p_stage text,p_key text,p_cipher bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE k bytea;BEGIN
 IF octet_length(p_lease) IS DISTINCT FROM 32 OR p_stage NOT IN('authenticated','challenged') OR coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' OR coalesce(octet_length(p_cipher),0) NOT BETWEEN 32 AND 32768 THEN RETURN false;END IF;
 k:=ravdic_desktop_grant_private.lock_provider_browser(p_nonce,p_csrf,p_authority);IF k IS NULL THEN RETURN false;END IF;
 UPDATE ravdic_desktop_grant_private.provider_pending p SET stage=p_stage,key_version=p_key,ciphertext=p_cipher,lease_hash=NULL,lease_until=NULL
 WHERE p.nonce_hash=k AND p.lease_hash=p_lease AND p.lease_until>statement_timestamp() AND ((p.stage IN('exchanging','verifying') AND p_stage='authenticated') OR(p.stage='challenging' AND p_stage='challenged'));RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.bff_abort(p_nonce text,p_csrf text,p_authority uuid,p_lease bytea DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE k bytea;BEGIN
 k:=ravdic_desktop_grant_private.lock_provider_browser(p_nonce,p_csrf,p_authority);IF k IS NULL THEN RETURN false;END IF;
 DELETE FROM ravdic_desktop_grant_private.browser_pending b WHERE b.nonce_hash=k AND (p_lease IS NULL OR EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.provider_pending p WHERE p.nonce_hash=k AND p.lease_hash=p_lease));RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.bff_finish(p_nonce text,p_csrf text,p_authority uuid,p_lease bytea,p_subject uuid,p_session uuid,p_aal text,p_exp timestamptz,p_code_hash bytea,p_key text,p_cipher bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE k bytea;BEGIN
 IF octet_length(p_lease) IS DISTINCT FROM 32 THEN RETURN NULL;END IF;
 k:=ravdic_desktop_grant_private.lock_provider_browser(p_nonce,p_csrf,p_authority);IF k IS NULL THEN RETURN NULL;END IF;
 IF NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.provider_pending p WHERE p.nonce_hash=k AND p.stage='consenting' AND p.lease_hash=p_lease AND p.lease_until>statement_timestamp()) THEN RETURN NULL;END IF;
 RETURN ravdic_desktop_grant_private.finish_browser_upstream_review(p_nonce,p_csrf,p_authority,p_subject,p_session,p_aal,p_exp,p_code_hash,p_key,p_cipher);
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.bff_reap(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n integer;BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>100 THEN RETURN 0;END IF;
 WITH stale AS(
 SELECT b.nonce_hash FROM ravdic_desktop_grant_private.browser_pending b JOIN ravdic_desktop_grant_private.provider_pending p ON p.nonce_hash=b.nonce_hash
 WHERE b.expires_at<=statement_timestamp() OR p.lease_until<=statement_timestamp() OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control c WHERE c.singleton AND c.mode='pilot' AND c.generation=b.control_generation AND c.authority_key=b.authority_key)
 ORDER BY b.expires_at LIMIT p_limit FOR UPDATE OF b SKIP LOCKED
 ),gone AS(DELETE FROM ravdic_desktop_grant_private.browser_pending b USING stale WHERE b.nonce_hash=stale.nonce_hash RETURNING 1)
 SELECT count(*)::integer INTO n FROM gone;RETURN n;
END $f$;
REVOKE ALL ON FUNCTION ravdic_desktop_grant_private.lock_provider_browser(text,text,uuid),ravdic_desktop_grant_private.bff_start(text,text,uuid,text,bytea),ravdic_desktop_grant_private.bff_inspect(text,text,uuid),ravdic_desktop_grant_private.bff_claim(text,text,uuid,text,text,bytea),ravdic_desktop_grant_private.bff_commit(text,text,uuid,bytea,text,text,bytea),ravdic_desktop_grant_private.bff_abort(text,text,uuid,bytea),ravdic_desktop_grant_private.bff_finish(text,text,uuid,bytea,uuid,uuid,text,timestamptz,bytea,text,bytea),ravdic_desktop_grant_private.bff_reap(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.bff_start(text,text,uuid,text,bytea),ravdic_desktop_grant_private.bff_inspect(text,text,uuid),ravdic_desktop_grant_private.bff_claim(text,text,uuid,text,text,bytea),ravdic_desktop_grant_private.bff_commit(text,text,uuid,bytea,text,text,bytea),ravdic_desktop_grant_private.bff_abort(text,text,uuid,bytea),ravdic_desktop_grant_private.bff_finish(text,text,uuid,bytea,uuid,uuid,text,timestamptz,bytea,text,bytea),ravdic_desktop_grant_private.bff_reap(integer) TO ravdic_evoai_gateway;
-- The new BFF path is the only future way for the service role to retain long upstream credentials.
REVOKE EXECUTE ON FUNCTION ravdic_desktop_grant_private.finish_browser_upstream_review(text,text,uuid,uuid,uuid,text,timestamptz,bytea,text,bytea) FROM ravdic_evoai_gateway;
DO $f$ BEGIN
 IF has_table_privilege('ravdic_evoai_gateway','ravdic_desktop_grant_private.provider_pending','SELECT') OR has_table_privilege('ravdic_evoai_gateway','ravdic_desktop_grant_private.provider_pending','UPDATE') OR has_function_privilege('ravdic_evoai_gateway','ravdic_desktop_grant_private.lock_provider_browser(text,text,uuid)','EXECUTE') OR has_function_privilege('authenticated','ravdic_desktop_grant_private.bff_claim(text,text,uuid,text,text,bytea)','EXECUTE') THEN RAISE EXCEPTION 'BFF privilege drift';END IF;
END $f$;
ROLLBACK;
