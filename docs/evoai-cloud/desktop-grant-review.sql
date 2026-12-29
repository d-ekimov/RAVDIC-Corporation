-- Isolated review of the desktop proof-bound authorization code exchange.
-- Rollback-only gateway credential-state review. No upstream tokens are retained or RPCs exposed.
BEGIN;
CREATE SCHEMA ravdic_desktop_grant_private;
REVOKE ALL ON SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
DO $f$ DECLARE p oid:=to_regprocedure('public.ravdic_user_has_product_access(uuid,text)');BEGIN
 IF p IS NULL OR md5(pg_get_functiondef(p)) IS DISTINCT FROM '937766a624d23d70f710ca8b7bcd9842' OR has_function_privilege('authenticated',p,'execute') OR has_function_privilege('service_role',p,'execute') THEN RAISE EXCEPTION 'Product helper or ACL drift';END IF;
END $f$;
CREATE TABLE ravdic_desktop_grant_private.control (
 singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot')),
 upstream_client_id uuid REFERENCES auth.oauth_clients(id),
 generation uuid NOT NULL DEFAULT gen_random_uuid(),
 CHECK(mode='disabled' OR upstream_client_id IS NOT NULL)
);
INSERT INTO ravdic_desktop_grant_private.control(singleton,mode,upstream_client_id) VALUES(true,'disabled',NULL);
CREATE FUNCTION ravdic_desktop_grant_private.bump_control_generation() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$ BEGIN NEW.generation:=gen_random_uuid(); RETURN NEW; END $f$;
CREATE TRIGGER desktop_control_generation BEFORE UPDATE ON ravdic_desktop_grant_private.control FOR EACH ROW EXECUTE FUNCTION ravdic_desktop_grant_private.bump_control_generation();
ALTER TABLE ravdic_desktop_grant_private.control ENABLE ROW LEVEL SECURITY;
CREATE TABLE ravdic_desktop_grant_private.grants (
  code_hash bytea PRIMARY KEY CHECK(octet_length(code_hash)=32),
  subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  upstream_session_id uuid NOT NULL REFERENCES auth.sessions(id) ON DELETE CASCADE,
  upstream_client_id uuid NOT NULL,
  issued_aal text NOT NULL CHECK(issued_aal IN ('aal1','aal2')),
  product_revision timestamptz NOT NULL,
  client_revision timestamptz NOT NULL,
  control_generation uuid NOT NULL,
  redirect_uri text NOT NULL CHECK(redirect_uri ~ '^http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/callback$'),
  challenge text NOT NULL CHECK(challenge ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK(expires_at > created_at AND expires_at <= created_at+interval '2 minutes')
);
ALTER TABLE ravdic_desktop_grant_private.grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_desktop_grant_private.valid_redirect(p_uri text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT CASE WHEN p_uri ~ '^http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/callback$'
 THEN split_part(split_part(p_uri,':',3),'/',1)::int BETWEEN 1024 AND 65535 ELSE false END
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.authoritative_session(p_subject uuid,p_session uuid,p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(
  SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id JOIN auth.oauth_clients oc ON oc.id=s.oauth_client_id JOIN ravdic_desktop_grant_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.upstream_client_id=oc.id
   WHERE u.id=p_subject AND s.id=p_session AND s.oauth_client_id=p_client
   AND oc.deleted_at IS NULL AND oc.client_type::text='confidential' AND oc.token_endpoint_auth_method IN('client_secret_basic','client_secret_post')
   AND public.ravdic_user_has_product_access(u.id,'evoai') IS TRUE
   AND (s.not_after IS NULL OR s.not_after>statement_timestamp())
   AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE
   AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
   AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL)
   AND(NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified') OR s.aal::text='aal2')
 );
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.issue_grant(
 p_hash bytea,p_subject uuid,p_session uuid,p_client uuid,p_redirect text,p_challenge text,p_expires timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF octet_length(p_hash) IS DISTINCT FROM 32 OR NOT coalesce(ravdic_desktop_grant_private.valid_redirect(p_redirect),false)
  OR coalesce(p_challenge,'') !~ '^[A-Za-z0-9_-]{43}$'
  OR p_expires IS NULL OR p_expires<=statement_timestamp() OR p_expires>statement_timestamp()+interval '2 minutes'
  OR NOT ravdic_desktop_grant_private.authoritative_session(p_subject,p_session,p_client)
 THEN RETURN false;END IF;
 INSERT INTO ravdic_desktop_grant_private.grants(code_hash,subject_id,upstream_session_id,upstream_client_id,issued_aal,product_revision,client_revision,control_generation,redirect_uri,challenge,expires_at)
 SELECT p_hash,p_subject,p_session,p_client,s.aal::text,p.updated_at,oc.updated_at,cfg.generation,p_redirect,p_challenge,p_expires FROM auth.sessions s JOIN public.ravdic_user_products p ON p.user_id=s.user_id AND p.product_key='evoai' JOIN auth.oauth_clients oc ON oc.id=s.oauth_client_id JOIN ravdic_desktop_grant_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.upstream_client_id=oc.id WHERE s.id=p_session AND s.user_id=p_subject AND s.oauth_client_id=p_client AND s.aal::text IN('aal1','aal2') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.consume_grant(p_code text,p_verifier text,p_redirect text,p_client uuid)
 RETURNS TABLE(subject_id uuid,upstream_session_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF coalesce(p_code,'') !~ '^[A-Za-z0-9_-]{43}$' OR coalesce(p_verifier,'') !~ '^[A-Za-z0-9_-]{43}$'
 OR NOT coalesce(ravdic_desktop_grant_private.valid_redirect(p_redirect),false) OR p_client IS NULL THEN RETURN;END IF;
 -- Atomic one-winner consumption. No bearer access token/refresh token stored or returned.
 RETURN QUERY DELETE FROM ravdic_desktop_grant_private.grants g
  WHERE g.code_hash=sha256(convert_to(p_code,'UTF8'))
    AND g.challenge=translate(rtrim(encode(sha256(convert_to(p_verifier,'UTF8')),'base64'),'='),'+/','-_')
    AND g.redirect_uri=p_redirect AND g.upstream_client_id=p_client
    AND g.expires_at>statement_timestamp()
    AND EXISTS(SELECT 1 FROM auth.oauth_clients oc WHERE oc.id=g.upstream_client_id AND oc.updated_at=g.client_revision)
    AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control cfg WHERE cfg.singleton AND cfg.generation=g.control_generation)
    AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=g.upstream_session_id AND s.aal::text=g.issued_aal)
    AND EXISTS(SELECT 1 FROM public.ravdic_user_products p WHERE p.user_id=g.subject_id AND p.product_key='evoai' AND p.updated_at=g.product_revision)
    AND ravdic_desktop_grant_private.authoritative_session(g.subject_id,g.upstream_session_id,g.upstream_client_id)
  RETURNING g.subject_id,g.upstream_session_id;
END $f$;
-- Opaque credentials are generated with CSPRNG outside SQL; the trusted gateway
-- passes hashes. The application cannot access these tables or execute these routines.
-- Proposed fixture ceilings, not approved production session policy.
CREATE TABLE ravdic_desktop_grant_private.app_sessions (
 id uuid PRIMARY KEY,
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 upstream_session_id uuid NOT NULL UNIQUE REFERENCES auth.sessions(id) ON DELETE CASCADE,
 upstream_client_id uuid NOT NULL,
 issued_aal text NOT NULL CHECK(issued_aal IN('aal1','aal2')),
 product_revision timestamptz NOT NULL,
 client_revision timestamptz NOT NULL,
 control_generation uuid NOT NULL,
 access_hash bytea NOT NULL UNIQUE CHECK(octet_length(access_hash)=32),
 refresh_hash bytea NOT NULL UNIQUE CHECK(octet_length(refresh_hash)=32),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 access_until timestamptz NOT NULL,
 refresh_until timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK(access_hash<>refresh_hash),
 CHECK(access_until<=refresh_until),
 CHECK(refresh_until>created_at AND refresh_until<=created_at+interval '30 days')
);
ALTER TABLE ravdic_desktop_grant_private.app_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.app_sessions FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_desktop_grant_private.app_session_live(p ravdic_desktop_grant_private.app_sessions) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT (p.revoked_at IS NULL AND p.refresh_until>statement_timestamp()
 AND ravdic_desktop_grant_private.authoritative_session(p.subject_id,p.upstream_session_id,p.upstream_client_id)
 AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=p.upstream_session_id AND s.aal::text=p.issued_aal)
 AND EXISTS(SELECT 1 FROM public.ravdic_user_products u WHERE u.user_id=p.subject_id AND u.product_key='evoai' AND u.updated_at=p.product_revision)
 AND EXISTS(SELECT 1 FROM auth.oauth_clients oc WHERE oc.id=p.upstream_client_id AND oc.updated_at=p.client_revision)
 AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control cfg WHERE cfg.singleton AND cfg.generation=p.control_generation)) IS TRUE;
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.exchange_for_session(
 p_code text,p_verifier text,p_redirect text,p_client uuid,p_id uuid,p_access_hash bytea,p_refresh_hash bytea,
 p_access_until timestamptz,p_refresh_until timestamptz
) RETURNS TABLE(subject_id uuid,session_id uuid,access_until timestamptz,refresh_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE k record;t timestamptz:=statement_timestamp();BEGIN
 IF p_id IS NULL OR octet_length(p_access_hash) IS DISTINCT FROM 32 OR octet_length(p_refresh_hash) IS DISTINCT FROM 32 OR p_access_hash=p_refresh_hash
 OR p_access_until IS NULL OR p_refresh_until IS NULL OR p_access_until<=t OR p_access_until>t+interval '15 minutes'
 OR p_refresh_until<p_access_until OR p_refresh_until>t+interval '30 days' THEN RETURN;END IF;
 SELECT * INTO k FROM ravdic_desktop_grant_private.consume_grant(p_code,p_verifier,p_redirect,p_client);
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY INSERT INTO ravdic_desktop_grant_private.app_sessions AS a(
 id,subject_id,upstream_session_id,upstream_client_id,issued_aal,product_revision,client_revision,control_generation,access_hash,refresh_hash,access_until,refresh_until)
 SELECT p_id,k.subject_id,k.upstream_session_id,p_client,s.aal::text,u.updated_at,oc.updated_at,cfg.generation,p_access_hash,p_refresh_hash,p_access_until,p_refresh_until
 FROM auth.sessions s JOIN public.ravdic_user_products u ON u.user_id=s.user_id AND u.product_key='evoai'
 JOIN auth.oauth_clients oc ON oc.id=s.oauth_client_id JOIN ravdic_desktop_grant_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.upstream_client_id=oc.id
 WHERE s.id=k.upstream_session_id AND s.user_id=k.subject_id AND oc.id=p_client
 AND ravdic_desktop_grant_private.authoritative_session(k.subject_id,k.upstream_session_id,p_client)
 RETURNING a.subject_id,a.id,a.access_until,a.refresh_until;
 -- If session creation collides, the whole transaction aborts and consumes no grant.
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.authenticate_access(p_access text)
 RETURNS TABLE(subject_id uuid,session_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT a.subject_id,a.id FROM ravdic_desktop_grant_private.app_sessions a
 WHERE coalesce(p_access,'')~'^[A-Za-z0-9_-]{43} FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;

 AND a.access_hash=sha256(convert_to(p_access,'UTF8'))
 AND a.access_until>statement_timestamp() AND ravdic_desktop_grant_private.app_session_live(a);
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.rotate_session(
 p_id uuid,p_refresh text,p_access_hash bytea,p_refresh_hash bytea,p_access_until timestamptz
) RETURNS TABLE(subject_id uuid,session_id uuid,access_until timestamptz,refresh_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE t timestamptz:=statement_timestamp();BEGIN
 IF coalesce(p_refresh,'')!~'^[A-Za-z0-9_-]{43} FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;
 OR p_id IS NULL OR octet_length(p_access_hash) IS DISTINCT FROM 32 OR octet_length(p_refresh_hash) IS DISTINCT FROM 32
 OR p_access_hash=p_refresh_hash OR p_access_until IS NULL OR p_access_until<=t OR p_access_until>t+interval '15 minutes' THEN RETURN;END IF;
 RETURN QUERY UPDATE ravdic_desktop_grant_private.app_sessions a SET access_hash=p_access_hash,refresh_hash=p_refresh_hash,access_until=p_access_until
 WHERE a.id=p_id AND a.refresh_hash=sha256(convert_to(p_refresh,'UTF8')) AND p_access_hash NOT IN(a.access_hash,a.refresh_hash) AND p_refresh_hash NOT IN(a.access_hash,a.refresh_hash)
 AND p_access_until<=a.refresh_until AND ravdic_desktop_grant_private.app_session_live(a)
 RETURNING a.subject_id,a.id,a.access_until,a.refresh_until;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.revoke_session(p_id uuid,p_access text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF coalesce(p_access,'')!~'^[A-Za-z0-9_-]{43} FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;
 OR p_id IS NULL THEN RETURN false;END IF;
 UPDATE ravdic_desktop_grant_private.app_sessions a SET revoked_at=statement_timestamp()
 WHERE a.id=p_id AND a.access_hash=sha256(convert_to(p_access,'UTF8')) AND a.access_until>statement_timestamp()
 AND ravdic_desktop_grant_private.app_session_live(a);
 RETURN FOUND;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;
