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
 authority_key uuid,
 generation uuid NOT NULL DEFAULT gen_random_uuid(),
 CHECK(mode='disabled' OR authority_key IS NOT NULL)
);
INSERT INTO ravdic_desktop_grant_private.control(singleton,mode,authority_key) VALUES(true,'disabled',NULL);
CREATE FUNCTION ravdic_desktop_grant_private.bump_control_generation() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$ BEGIN NEW.generation:=gen_random_uuid(); RETURN NEW; END $f$;
CREATE TRIGGER desktop_control_generation BEFORE UPDATE ON ravdic_desktop_grant_private.control FOR EACH ROW EXECUTE FUNCTION ravdic_desktop_grant_private.bump_control_generation();
ALTER TABLE ravdic_desktop_grant_private.control ENABLE ROW LEVEL SECURITY;
CREATE TABLE ravdic_desktop_grant_private.pilot_subjects (
 subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false,allowed_until timestamptz NOT NULL,
 revision uuid NOT NULL DEFAULT gen_random_uuid()
);
ALTER TABLE ravdic_desktop_grant_private.pilot_subjects ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION ravdic_desktop_grant_private.bump_pilot_revision() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$ BEGIN NEW.revision:=gen_random_uuid();RETURN NEW;END $f$;
CREATE TRIGGER pilot_revision_change BEFORE UPDATE ON ravdic_desktop_grant_private.pilot_subjects FOR EACH ROW EXECUTE FUNCTION ravdic_desktop_grant_private.bump_pilot_revision();
CREATE TABLE ravdic_desktop_grant_private.grants (
  code_hash bytea PRIMARY KEY CHECK(octet_length(code_hash)=32),
  subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  upstream_session_id uuid NOT NULL REFERENCES auth.sessions(id) ON DELETE CASCADE,
  authority_key uuid NOT NULL,
  issued_aal text NOT NULL CHECK(issued_aal IN ('aal1','aal2')),
  product_revision timestamptz NOT NULL,
  pilot_revision uuid NOT NULL,
  control_generation uuid NOT NULL,
  redirect_uri text NOT NULL CHECK(redirect_uri ~ '^http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/callback$'),
  challenge text NOT NULL CHECK(challenge ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz NOT NULL,
  authority_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK(expires_at > created_at AND expires_at <= created_at+interval '2 minutes' AND expires_at<=authority_until)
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
  SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id JOIN ravdic_desktop_grant_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.authority_key=p_client
   WHERE u.id=p_subject AND s.id=p_session AND s.oauth_client_id IS NULL AND s.aal::text IN('aal1','aal2')
   AND public.ravdic_user_has_product_access(u.id,'evoai') IS TRUE
   AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.pilot_subjects p WHERE p.subject_id=u.id AND p.enabled AND p.allowed_until>statement_timestamp())
   AND (s.not_after IS NULL OR s.not_after>statement_timestamp())
   AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE
   AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
   AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL)
   AND(NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified') OR s.aal::text='aal2')
 );
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.issue_grant(
 p_hash bytea,p_subject uuid,p_session uuid,p_client uuid,p_claim_aal text,p_claim_expires timestamptz,p_redirect text,p_challenge text,p_expires timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF octet_length(p_hash) IS DISTINCT FROM 32 OR NOT coalesce(ravdic_desktop_grant_private.valid_redirect(p_redirect),false)
  OR coalesce(p_claim_aal,'') NOT IN('aal1','aal2') OR coalesce(p_challenge,'') !~ '^[A-Za-z0-9_-]{43}$'
  OR p_claim_expires IS NULL OR p_claim_expires<=statement_timestamp()+interval '5 seconds' OR p_claim_expires>statement_timestamp()+interval '24 hours'
  OR p_expires IS NULL OR p_expires<=statement_timestamp() OR p_expires>statement_timestamp()+interval '2 minutes' OR p_expires>p_claim_expires
  OR NOT ravdic_desktop_grant_private.authoritative_session(p_subject,p_session,p_client)
 THEN RETURN false;END IF;
 INSERT INTO ravdic_desktop_grant_private.grants(code_hash,subject_id,upstream_session_id,authority_key,issued_aal,product_revision,pilot_revision,control_generation,redirect_uri,challenge,expires_at,authority_until)
 SELECT p_hash,p_subject,p_session,p_client,s.aal::text,p.updated_at,pl.revision,cfg.generation,p_redirect,p_challenge,p_expires,p_claim_expires FROM auth.sessions s JOIN public.ravdic_user_products p ON p.user_id=s.user_id AND p.product_key='evoai' JOIN ravdic_desktop_grant_private.pilot_subjects pl ON pl.subject_id=s.user_id AND pl.enabled AND pl.allowed_until>statement_timestamp() JOIN ravdic_desktop_grant_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.authority_key=p_client WHERE s.id=p_session AND s.user_id=p_subject AND s.oauth_client_id IS NULL AND s.aal::text=p_claim_aal ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.consume_grant(p_code text,p_verifier text,p_redirect text,p_client uuid)
 RETURNS TABLE(subject_id uuid,upstream_session_id uuid,authority_until timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF coalesce(p_code,'') !~ '^[A-Za-z0-9_-]{43}$' OR coalesce(p_verifier,'') !~ '^[A-Za-z0-9_-]{43}$'
 OR NOT coalesce(ravdic_desktop_grant_private.valid_redirect(p_redirect),false) OR p_client IS NULL THEN RETURN;END IF;
 -- Atomic one-winner consumption. No bearer access token/refresh token stored or returned.
 RETURN QUERY DELETE FROM ravdic_desktop_grant_private.grants g
  WHERE g.code_hash=sha256(convert_to(p_code,'UTF8'))
    AND g.challenge=translate(rtrim(encode(sha256(convert_to(p_verifier,'UTF8')),'base64'),'='),'+/','-_')
    AND g.redirect_uri=p_redirect AND g.authority_key=p_client
    AND g.expires_at>statement_timestamp() AND g.authority_until>statement_timestamp()
    AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control cfg WHERE cfg.singleton AND cfg.generation=g.control_generation)
    AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.pilot_subjects pl WHERE pl.subject_id=g.subject_id AND pl.enabled AND pl.allowed_until>statement_timestamp() AND pl.revision=g.pilot_revision)
    AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=g.upstream_session_id AND s.aal::text=g.issued_aal)
    AND EXISTS(SELECT 1 FROM public.ravdic_user_products p WHERE p.user_id=g.subject_id AND p.product_key='evoai' AND p.updated_at=g.product_revision)
    AND ravdic_desktop_grant_private.authoritative_session(g.subject_id,g.upstream_session_id,g.authority_key)
  RETURNING g.subject_id,g.upstream_session_id,g.authority_until;
END $f$;
-- Opaque credentials are generated with CSPRNG outside SQL; the trusted gateway
-- passes hashes. The application cannot access these tables or execute these routines.
-- Proposed fixture ceilings, not approved production session policy.
CREATE TABLE ravdic_desktop_grant_private.devices (
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 device_id text NOT NULL CHECK(device_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'),
 name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 64 AND name=btrim(name)),
 platform text NOT NULL CHECK(char_length(platform) BETWEEN 1 AND 254),
 version text NOT NULL CHECK(char_length(version) BETWEEN 1 AND 254),
 registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 last_active timestamptz NOT NULL DEFAULT statement_timestamp(),
 revoked_at timestamptz,
 PRIMARY KEY(subject_id,device_id)
);
ALTER TABLE ravdic_desktop_grant_private.devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.devices FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_desktop_grant_private.app_sessions (
 id uuid PRIMARY KEY,
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 upstream_session_id uuid NOT NULL UNIQUE REFERENCES auth.sessions(id) ON DELETE CASCADE,
 authority_key uuid NOT NULL,
 issued_aal text NOT NULL CHECK(issued_aal IN('aal1','aal2')),
 product_revision timestamptz NOT NULL,
 pilot_revision uuid NOT NULL,
 control_generation uuid NOT NULL,
 device_id text,
 FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_desktop_grant_private.devices(subject_id,device_id),
 access_hash bytea NOT NULL UNIQUE CHECK(octet_length(access_hash)=32),
 refresh_hash bytea NOT NULL UNIQUE CHECK(octet_length(refresh_hash)=32),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 access_until timestamptz NOT NULL,
 refresh_until timestamptz NOT NULL,
 authority_until timestamptz NOT NULL,
 policy_until timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK(access_hash<>refresh_hash),
 CHECK(access_until<=refresh_until AND refresh_until<=authority_until AND refresh_until<=policy_until),
 CHECK(refresh_until>created_at AND policy_until>created_at AND policy_until<=created_at+interval '30 days')
);
ALTER TABLE ravdic_desktop_grant_private.app_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.app_sessions FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_desktop_grant_private.app_session_live(p ravdic_desktop_grant_private.app_sessions) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT (p.revoked_at IS NULL AND p.refresh_until>statement_timestamp() AND p.authority_until>statement_timestamp()
 AND (p.device_id IS NULL OR EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.devices d WHERE d.subject_id=p.subject_id AND d.device_id=p.device_id AND d.revoked_at IS NULL))
 AND ravdic_desktop_grant_private.authoritative_session(p.subject_id,p.upstream_session_id,p.authority_key)
 AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=p.upstream_session_id AND s.aal::text=p.issued_aal)
 AND EXISTS(SELECT 1 FROM public.ravdic_user_products u WHERE u.user_id=p.subject_id AND u.product_key='evoai' AND u.updated_at=p.product_revision)
 AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control cfg WHERE cfg.singleton AND cfg.generation=p.control_generation)
 AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.pilot_subjects pl WHERE pl.subject_id=p.subject_id AND pl.enabled AND pl.allowed_until>statement_timestamp() AND pl.revision=p.pilot_revision)) IS TRUE;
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
 id,subject_id,upstream_session_id,authority_key,issued_aal,product_revision,pilot_revision,control_generation,access_hash,refresh_hash,access_until,refresh_until,authority_until,policy_until)
 SELECT p_id,k.subject_id,k.upstream_session_id,p_client,s.aal::text,u.updated_at,pl.revision,cfg.generation,p_access_hash,p_refresh_hash,least(p_access_until,k.authority_until),least(p_refresh_until,k.authority_until),k.authority_until,p_refresh_until
 FROM auth.sessions s JOIN public.ravdic_user_products u ON u.user_id=s.user_id AND u.product_key='evoai'
 JOIN ravdic_desktop_grant_private.pilot_subjects pl ON pl.subject_id=s.user_id AND pl.enabled AND pl.allowed_until>statement_timestamp()
 JOIN ravdic_desktop_grant_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.authority_key=p_client
 WHERE s.id=k.upstream_session_id AND s.user_id=k.subject_id AND s.oauth_client_id IS NULL
 AND ravdic_desktop_grant_private.authoritative_session(k.subject_id,k.upstream_session_id,p_client)
 RETURNING a.subject_id,a.id,a.access_until,a.refresh_until;
 -- If session creation collides, the whole transaction aborts and consumes no grant.
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.authenticate_access(p_access text)
 RETURNS TABLE(subject_id uuid,session_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT a.subject_id,a.id FROM ravdic_desktop_grant_private.app_sessions a
 WHERE coalesce(p_access,'')~'^[A-Za-z0-9_-]{43}$'
 AND a.access_hash=sha256(convert_to(p_access,'UTF8'))
 AND a.access_until>statement_timestamp() AND ravdic_desktop_grant_private.app_session_live(a);
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.rotate_session(
 p_id uuid,p_refresh text,p_access_hash bytea,p_refresh_hash bytea,p_access_until timestamptz
) RETURNS TABLE(subject_id uuid,session_id uuid,access_until timestamptz,refresh_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE t timestamptz:=statement_timestamp();BEGIN
 IF coalesce(p_refresh,'')!~'^[A-Za-z0-9_-]{43}$' OR p_id IS NULL OR octet_length(p_access_hash) IS DISTINCT FROM 32 OR octet_length(p_refresh_hash) IS DISTINCT FROM 32
 OR p_access_hash=p_refresh_hash OR p_access_until IS NULL OR p_access_until<=t OR p_access_until>t+interval '15 minutes' THEN RETURN;END IF;
 RETURN QUERY UPDATE ravdic_desktop_grant_private.app_sessions a SET access_hash=p_access_hash,refresh_hash=p_refresh_hash,access_until=least(p_access_until,a.refresh_until,a.authority_until)
 WHERE a.id=p_id AND a.refresh_hash=sha256(convert_to(p_refresh,'UTF8')) AND p_access_hash NOT IN(a.access_hash,a.refresh_hash) AND p_refresh_hash NOT IN(a.access_hash,a.refresh_hash)
 AND ravdic_desktop_grant_private.app_session_live(a)
 RETURNING a.subject_id,a.id,a.access_until,a.refresh_until;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.revoke_session(p_id uuid,p_access text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF coalesce(p_access,'')!~'^[A-Za-z0-9_-]{43}$' OR p_id IS NULL THEN RETURN false;END IF;
 UPDATE ravdic_desktop_grant_private.app_sessions a SET revoked_at=statement_timestamp()
 WHERE a.id=p_id AND a.access_hash=sha256(convert_to(p_access,'UTF8')) AND a.access_until>statement_timestamp()
 AND ravdic_desktop_grant_private.app_session_live(a);
 RETURN FOUND;
END $f$;
-- No device fingerprint, hardware ID, IP address or remote-control permission is collected.
CREATE FUNCTION ravdic_desktop_grant_private.device_json(d ravdic_desktop_grant_private.devices) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT jsonb_build_object('deviceId',d.device_id,'name',d.name,'platform',d.platform,'version',d.version,
 'registeredAt',floor(extract(epoch FROM d.registered_at)*1000)::bigint,'lastActive',floor(extract(epoch FROM d.last_active)*1000)::bigint,
 'trusted',false,'status',CASE WHEN d.revoked_at IS NULL THEN 'active' ELSE 'revoked' END);
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.authenticate_registered_access(p_access text)
 RETURNS TABLE(subject_id uuid,session_id uuid,device_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT a.subject_id,a.id,a.device_id FROM ravdic_desktop_grant_private.authenticate_access(p_access) x
 JOIN ravdic_desktop_grant_private.app_sessions a ON a.id=x.session_id AND a.subject_id=x.subject_id
 WHERE a.device_id IS NOT NULL;
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.register_device(p_access text,p_device text,p_name text,p_platform text,p_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;a ravdic_desktop_grant_private.app_sessions%ROWTYPE;d ravdic_desktop_grant_private.devices%ROWTYPE;BEGIN
 IF coalesce(p_device,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR coalesce(char_length(p_name),0) NOT BETWEEN 1 AND 64 OR p_name<>btrim(p_name)
 OR coalesce(char_length(p_platform),0) NOT BETWEEN 1 AND 254 OR coalesce(char_length(p_version),0) NOT BETWEEN 1 AND 254
 OR p_name~'[[:cntrl:]]' OR p_platform~'[[:cntrl:]]' OR p_version~'[[:cntrl:]]' THEN RETURN NULL;END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_access(p_access);
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Acquire the per-owner enrollment lock before row locks, same order as revocation.
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO a FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=x.session_id AND z.subject_id=x.subject_id FOR UPDATE;
 IF NOT FOUND OR a.access_hash<>sha256(convert_to(p_access,'UTF8')) OR a.access_until<=statement_timestamp()
 OR NOT ravdic_desktop_grant_private.app_session_live(a) OR (a.device_id IS NOT NULL AND a.device_id<>p_device) THEN RETURN NULL;END IF;
 -- Owner lock already held. Prevent unbounded device list.
 SELECT * INTO d FROM ravdic_desktop_grant_private.devices y WHERE y.subject_id=a.subject_id AND y.device_id=p_device FOR UPDATE;
 IF FOUND THEN
  IF d.revoked_at IS NOT NULL THEN RETURN NULL;END IF;
  UPDATE ravdic_desktop_grant_private.devices y SET last_active=statement_timestamp(),platform=p_platform,version=p_version
   WHERE y.subject_id=a.subject_id AND y.device_id=p_device RETURNING * INTO d;
 ELSE
  IF (SELECT count(*) FROM ravdic_desktop_grant_private.devices y WHERE y.subject_id=a.subject_id)>=100 THEN RETURN NULL;END IF;
  INSERT INTO ravdic_desktop_grant_private.devices(subject_id,device_id,name,platform,version) VALUES(a.subject_id,p_device,p_name,p_platform,p_version) RETURNING * INTO d;
 END IF;
 UPDATE ravdic_desktop_grant_private.app_sessions z SET device_id=p_device WHERE z.id=a.id;
 RETURN ravdic_desktop_grant_private.device_json(d);
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.list_devices(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(ravdic_desktop_grant_private.device_json(d) ORDER BY d.registered_at,d.device_id) FROM ravdic_desktop_grant_private.devices d WHERE d.subject_id=x.subject_id),'[]'::jsonb));
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.rename_device(p_access text,p_device text,p_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;d ravdic_desktop_grant_private.devices%ROWTYPE;BEGIN
 IF coalesce(p_device,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR coalesce(char_length(p_name),0) NOT BETWEEN 1 AND 64 OR p_name<>btrim(p_name) OR p_name~'[[:cntrl:]]' THEN RETURN NULL;END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN NULL;END IF;
 UPDATE ravdic_desktop_grant_private.devices y SET name=p_name WHERE y.subject_id=x.subject_id AND y.device_id=p_device AND y.revoked_at IS NULL RETURNING * INTO d;
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN ravdic_desktop_grant_private.device_json(d);
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.revoke_device_sessions(p_access text,p_device text,p_permanent boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;d ravdic_desktop_grant_private.devices%ROWTYPE;BEGIN
 IF coalesce(p_device,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR p_permanent IS NULL THEN RETURN false;END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO d FROM ravdic_desktop_grant_private.devices y WHERE y.subject_id=x.subject_id AND y.device_id=p_device FOR UPDATE;
 IF NOT FOUND THEN RETURN false;END IF;
 IF p_permanent THEN UPDATE ravdic_desktop_grant_private.devices y SET revoked_at=coalesce(y.revoked_at,statement_timestamp()) WHERE y.subject_id=x.subject_id AND y.device_id=p_device;END IF;
 UPDATE ravdic_desktop_grant_private.app_sessions a SET revoked_at=coalesce(a.revoked_at,statement_timestamp())
 WHERE a.subject_id=x.subject_id AND a.device_id=p_device AND a.revoked_at IS NULL;
 RETURN true;
END $f$;
-- The shared profile stays in its existing table; revision is private and does not
-- alter the columns returned by legacy SELECT * clients. No production plan assigned.
-- Strict metadata preflight, hold writes only within the reviewed transaction.
SET LOCAL lock_timeout='3s';
LOCK TABLE public.ravdic_profiles IN SHARE ROW EXCLUSIVE MODE;
DO $f$ DECLARE p oid:=to_regprocedure('public.ravdic_profile_before_update()');BEGIN
 IF p IS NULL OR md5(pg_get_functiondef(p)) IS DISTINCT FROM '2960c5889e80084aff75d8b99b4a70d2' OR NOT EXISTS(
  SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.ravdic_profiles'::regclass AND t.tgname='ravdic_profile_update_guard' AND t.tgfoid=p AND t.tgenabled='O')
 THEN RAISE EXCEPTION 'Shared profile guard drift';END IF;
END $f$;
CREATE SEQUENCE ravdic_desktop_grant_private.profile_revision_seq AS bigint MINVALUE 1 MAXVALUE 9007199254740991 NO CYCLE;
CREATE TABLE ravdic_desktop_grant_private.profile_revisions(
 subject_id uuid PRIMARY KEY REFERENCES public.ravdic_profiles(user_id) ON DELETE CASCADE,
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991)
);
CREATE TABLE ravdic_desktop_grant_private.profile_plan_assignments(
 subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 plan_key text NOT NULL CHECK(plan_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'),
 enabled boolean NOT NULL DEFAULT false,
 active_from timestamptz NOT NULL,
 active_until timestamptz,
 CHECK(active_until IS NULL OR active_until>active_from)
);
ALTER TABLE ravdic_desktop_grant_private.profile_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_desktop_grant_private.profile_plan_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SEQUENCE ravdic_desktop_grant_private.profile_revision_seq FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ravdic_desktop_grant_private.profile_revisions,ravdic_desktop_grant_private.profile_plan_assignments FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO ravdic_desktop_grant_private.profile_revisions(subject_id,revision)
 SELECT user_id,nextval('ravdic_desktop_grant_private.profile_revision_seq'::regclass) FROM public.ravdic_profiles;
CREATE FUNCTION ravdic_desktop_grant_private.bump_profile_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 INSERT INTO ravdic_desktop_grant_private.profile_revisions(subject_id,revision)
 VALUES(NEW.user_id,nextval('ravdic_desktop_grant_private.profile_revision_seq'::regclass))
 ON CONFLICT(subject_id) DO UPDATE SET revision=excluded.revision;
 RETURN NEW;
END $f$;
CREATE TRIGGER desktop_shared_profile_revision AFTER INSERT OR UPDATE ON public.ravdic_profiles
 FOR EACH ROW EXECUTE FUNCTION ravdic_desktop_grant_private.bump_profile_revision();
CREATE FUNCTION ravdic_desktop_grant_private.profile_projection(p_subject uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('userId',p.user_id,'displayName',p.display_name,'username',p.username,'email',u.email,
 'language',p.language,'timezone',p.timezone,'registeredAt',floor(extract(epoch FROM u.created_at)*1000)::bigint,'status','active',
 'verified',(u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL),
 'plan',pl.plan_key,'methods',coalesce((SELECT jsonb_agg(provider ORDER BY provider) FROM
  (SELECT DISTINCT i.provider FROM auth.identities i WHERE i.user_id=p.user_id AND i.provider ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' ORDER BY i.provider LIMIT 10) m),'[]'::jsonb),
 'settings',jsonb_build_object('uiLanguage',p.language),'revision',rv.revision)
 FROM public.ravdic_profiles p JOIN auth.users u ON u.id=p.user_id
 JOIN ravdic_desktop_grant_private.profile_revisions rv ON rv.subject_id=p.user_id
 JOIN ravdic_desktop_grant_private.profile_plan_assignments pl ON pl.subject_id=p.user_id AND pl.enabled AND pl.active_from<=statement_timestamp() AND(pl.active_until IS NULL OR pl.active_until>statement_timestamp())
 WHERE p.user_id=p_subject AND u.created_at IS NOT NULL AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE AND(u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
 AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL)
 AND public.ravdic_user_has_product_access(p_subject,'evoai') IS TRUE;
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.read_profile(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN ravdic_desktop_grant_private.profile_projection(x.subject_id);
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.edit_profile_name(p_access text,p_name text,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;cur bigint;result jsonb;BEGIN
 IF p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 9007199254740991
 OR coalesce(char_length(p_name),0) NOT BETWEEN 1 AND 80 OR p_name<>btrim(p_name) OR p_name~'[[:cntrl:]]' THEN RETURN jsonb_build_object('state','invalid');END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unavailable');END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unavailable');END IF;
 PERFORM 1 FROM public.ravdic_profiles p WHERE p.user_id=x.subject_id FOR UPDATE;
 IF NOT FOUND OR ravdic_desktop_grant_private.profile_projection(x.subject_id) IS NULL THEN RETURN jsonb_build_object('state','unavailable');END IF;
 SELECT revision INTO cur FROM ravdic_desktop_grant_private.profile_revisions WHERE subject_id=x.subject_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unavailable');END IF;
 IF cur<>p_revision THEN RETURN jsonb_build_object('state','conflict');END IF;
 UPDATE public.ravdic_profiles p SET display_name=p_name WHERE p.user_id=x.subject_id;
 result:=ravdic_desktop_grant_private.profile_projection(x.subject_id);
 IF result IS NULL THEN RAISE EXCEPTION 'Profile projection not available after edit';END IF;
 RETURN jsonb_build_object('state','ok','data',result);
END $f$;
-- Durable browser transaction. Store only hashes of nonce and CSRF proof, never a browser bearer.
-- HTTP gateway must separately enforce exact Origin, secure cookie flags, bounded inputs and rate limits.
CREATE TABLE ravdic_desktop_grant_private.browser_pending(
 nonce_hash bytea PRIMARY KEY CHECK(octet_length(nonce_hash)=32),
 csrf_hash bytea NOT NULL CHECK(octet_length(csrf_hash)=32),
 authority_key uuid NOT NULL,
 control_generation uuid NOT NULL,
 redirect_uri text NOT NULL,
 state text NOT NULL CHECK(state ~ '^[A-Za-z0-9_-]{43}$'),
 challenge text NOT NULL CHECK(challenge ~ '^[A-Za-z0-9_-]{43}$'),
 method text NOT NULL CHECK(method IN('site','register','email','recover','telegram')),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '10 minutes')
);
ALTER TABLE ravdic_desktop_grant_private.browser_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.browser_pending FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_desktop_grant_private.begin_browser(
 p_nonce_hash bytea,p_csrf_hash bytea,p_authority uuid,p_redirect text,p_state text,p_challenge text,p_method text,p_expires timestamptz)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF octet_length(p_nonce_hash) IS DISTINCT FROM 32 OR octet_length(p_csrf_hash) IS DISTINCT FROM 32 OR p_nonce_hash=p_csrf_hash
 OR p_authority IS NULL OR NOT coalesce(ravdic_desktop_grant_private.valid_redirect(p_redirect),false)
 OR coalesce(p_state,'')!~'^[A-Za-z0-9_-]{43}$' OR coalesce(p_challenge,'')!~'^[A-Za-z0-9_-]{43}$'
 OR coalesce(p_method,'') NOT IN('site','register','email','recover','telegram') OR p_expires IS NULL OR p_expires<=statement_timestamp() OR p_expires>statement_timestamp()+interval '10 minutes' THEN RETURN false;END IF;
 INSERT INTO ravdic_desktop_grant_private.browser_pending(nonce_hash,csrf_hash,authority_key,control_generation,redirect_uri,state,challenge,method,expires_at)
 SELECT p_nonce_hash,p_csrf_hash,p_authority,cfg.generation,p_redirect,p_state,p_challenge,p_method,p_expires FROM ravdic_desktop_grant_private.control cfg
 WHERE cfg.singleton AND cfg.mode='pilot' AND cfg.authority_key=p_authority ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.finish_browser(
 p_nonce text,p_csrf text,p_authority uuid,p_subject uuid,p_session uuid,p_claim_aal text,p_claim_expires timestamptz,p_code_hash bytea,p_approve boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE flow ravdic_desktop_grant_private.browser_pending%ROWTYPE;BEGIN
 IF coalesce(p_nonce,'')!~'^[A-Za-z0-9_-]{43}$' OR coalesce(p_csrf,'')!~'^[A-Za-z0-9_-]{43}$' OR p_approve IS NULL OR p_authority IS NULL THEN RETURN NULL;END IF;
 IF p_approve AND (octet_length(p_code_hash) IS DISTINCT FROM 32 OR p_subject IS NULL OR p_session IS NULL OR coalesce(p_claim_aal,'') NOT IN('aal1','aal2') OR p_claim_expires IS NULL) THEN RETURN NULL;END IF;
 DELETE FROM ravdic_desktop_grant_private.browser_pending b WHERE b.nonce_hash=sha256(convert_to(p_nonce,'UTF8'))
 AND b.csrf_hash=sha256(convert_to(p_csrf,'UTF8')) AND b.authority_key=p_authority AND b.expires_at>statement_timestamp()
 AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control cfg WHERE cfg.singleton AND cfg.mode='pilot' AND cfg.generation=b.control_generation AND cfg.authority_key=p_authority)
 RETURNING * INTO flow;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF NOT p_approve THEN RETURN jsonb_build_object('state','denied');END IF;
 IF NOT ravdic_desktop_grant_private.issue_grant(p_code_hash,p_subject,p_session,p_authority,p_claim_aal,p_claim_expires,flow.redirect_uri,flow.challenge,least(statement_timestamp()+interval '90 seconds',p_claim_expires)) THEN RETURN jsonb_build_object('state','denied');END IF;
 RETURN jsonb_build_object('state','authorized','redirectUri',flow.redirect_uri,'callbackState',flow.state);
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.prune_pending(p_limit integer) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n bigint;BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'Invalid limit';END IF;
 DELETE FROM ravdic_desktop_grant_private.browser_pending b WHERE b.nonce_hash IN(SELECT x.nonce_hash FROM ravdic_desktop_grant_private.browser_pending x WHERE x.expires_at<=statement_timestamp() ORDER BY x.expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $f$;
-- Short-lived, encrypted credential response receipt. Gateway generates nonce/key version,
-- AEAD ciphertext (not plaintext); the encryption key is never stored in Postgres.
-- Idempotency and the credential write are in one transaction. Gateway must independently
-- authenticate/decrypt the returned bytes and bind AAD to operation, key, fingerprint and session.
CREATE TABLE ravdic_desktop_grant_private.credential_receipts(
 operation text NOT NULL CHECK(operation IN('exchange','refresh')),
 idempotency_hash bytea NOT NULL CHECK(octet_length(idempotency_hash)=32),
 request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 session_id uuid NOT NULL REFERENCES ravdic_desktop_grant_private.app_sessions(id) ON DELETE CASCADE,
 access_hash bytea NOT NULL CHECK(octet_length(access_hash)=32),
 key_version text NOT NULL CHECK(key_version ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
 ciphertext bytea NOT NULL CHECK(octet_length(ciphertext) BETWEEN 32 AND 4096),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(operation,idempotency_hash)
);
ALTER TABLE ravdic_desktop_grant_private.credential_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.credential_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_desktop_grant_private.credential_receipt_json(p_operation text,p_key bytea,p_request bytea) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE r ravdic_desktop_grant_private.credential_receipts%ROWTYPE;a ravdic_desktop_grant_private.app_sessions%ROWTYPE;BEGIN
 SELECT * INTO r FROM ravdic_desktop_grant_private.credential_receipts x WHERE x.operation=p_operation AND x.idempotency_hash=p_key;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF r.request_hash<>p_request THEN RETURN jsonb_build_object('state','conflict');END IF;
 SELECT * INTO a FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=r.session_id;
 IF NOT FOUND OR r.expires_at<=statement_timestamp() OR a.access_hash<>r.access_hash OR a.access_until<=statement_timestamp()
 OR NOT ravdic_desktop_grant_private.app_session_live(a) THEN RETURN jsonb_build_object('state','expired');END IF;
 RETURN jsonb_build_object('state','ready','userId',a.subject_id,'sessionId',a.id,
 'expires',floor(extract(epoch FROM a.access_until)*1000)::bigint,'refreshExpires',floor(extract(epoch FROM a.refresh_until)*1000)::bigint,
 'keyVersion',r.key_version,'ciphertext',encode(r.ciphertext,'hex'));
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.credential_receipt_input(p_key bytea,p_request bytea,p_key_version text,p_ciphertext bytea) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT (octet_length(p_key)=32 AND octet_length(p_request)=32 AND coalesce(p_key_version,'')~'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' AND octet_length(p_ciphertext) BETWEEN 32 AND 4096) IS TRUE;
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.exchange_idempotent(
 p_key bytea,p_request bytea,p_key_version text,p_ciphertext bytea,p_code text,p_verifier text,p_redirect text,p_client uuid,p_id uuid,
 p_access_hash bytea,p_refresh_hash bytea,p_access_until timestamptz,p_refresh_until timestamptz)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE old jsonb;x record;BEGIN
 IF NOT ravdic_desktop_grant_private.credential_receipt_input(p_key,p_request,p_key_version,p_ciphertext) THEN RETURN jsonb_build_object('state','invalid');END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('exchange:'||encode(p_key,'hex'),0));
 old:=ravdic_desktop_grant_private.credential_receipt_json('exchange',p_key,p_request);
 IF old IS NOT NULL THEN RETURN old;END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.exchange_for_session(p_code,p_verifier,p_redirect,p_client,p_id,p_access_hash,p_refresh_hash,p_access_until,p_refresh_until);
 IF NOT FOUND THEN RETURN jsonb_build_object('state','denied');END IF;
 INSERT INTO ravdic_desktop_grant_private.credential_receipts VALUES('exchange',p_key,p_request,x.session_id,p_access_hash,p_key_version,p_ciphertext,least(x.access_until,statement_timestamp()+interval '2 minutes'));
 RETURN ravdic_desktop_grant_private.credential_receipt_json('exchange',p_key,p_request);
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.refresh_idempotent(
 p_key bytea,p_request bytea,p_key_version text,p_ciphertext bytea,p_id uuid,p_refresh text,p_access_hash bytea,p_refresh_hash bytea,p_access_until timestamptz)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE old jsonb;x record;BEGIN
 IF NOT ravdic_desktop_grant_private.credential_receipt_input(p_key,p_request,p_key_version,p_ciphertext) THEN RETURN jsonb_build_object('state','invalid');END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('refresh:'||encode(p_key,'hex'),0));
 old:=ravdic_desktop_grant_private.credential_receipt_json('refresh',p_key,p_request);
 IF old IS NOT NULL THEN RETURN old;END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.rotate_session(p_id,p_refresh,p_access_hash,p_refresh_hash,p_access_until);
 IF NOT FOUND THEN RETURN jsonb_build_object('state','denied');END IF;
 INSERT INTO ravdic_desktop_grant_private.credential_receipts VALUES('refresh',p_key,p_request,x.session_id,p_access_hash,p_key_version,p_ciphertext,least(x.access_until,statement_timestamp()+interval '2 minutes'));
 RETURN ravdic_desktop_grant_private.credential_receipt_json('refresh',p_key,p_request);
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.prune_receipts(p_limit integer) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n bigint;BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'Invalid limit';END IF;
 DELETE FROM ravdic_desktop_grant_private.credential_receipts r WHERE (r.operation,r.idempotency_hash) IN(SELECT x.operation,x.idempotency_hash FROM ravdic_desktop_grant_private.credential_receipts x WHERE x.expires_at<=statement_timestamp() ORDER BY x.expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $f$;
-- Noncredential action receipts, scoped to a verified app session and short TTL.
-- No raw bearer, idempotency key or upstream credential is stored. The response is
-- restricted to the same user's existing profile/device projection or accepted:true.
CREATE TABLE ravdic_desktop_grant_private.action_receipts(
 operation text NOT NULL CHECK(operation IN('logout','revokeSessions','revokeDevice','registerDevice','renameDevice','editProfile')),
 session_id uuid NOT NULL REFERENCES ravdic_desktop_grant_private.app_sessions(id) ON DELETE CASCADE,
 idempotency_hash bytea NOT NULL CHECK(octet_length(idempotency_hash)=32),
 request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 original_access_hash bytea NOT NULL CHECK(octet_length(original_access_hash)=32),
 response jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(operation,session_id,idempotency_hash)
);
ALTER TABLE ravdic_desktop_grant_private.action_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.action_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_desktop_grant_private.action_replay_after_revoke(p_operation text,p_access_hash bytea,p_key_hash bytea,p_request_hash bytea) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('status',200,'data',jsonb_build_object('accepted',true))
 WHERE p_operation IN('logout','revokeSessions','revokeDevice') AND EXISTS(
 SELECT 1 FROM ravdic_desktop_grant_private.action_receipts r WHERE r.operation=p_operation AND r.original_access_hash=p_access_hash
 AND r.idempotency_hash=p_key_hash AND r.request_hash=p_request_hash AND r.expires_at>statement_timestamp()
 AND r.response=jsonb_build_object('accepted',true));
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.execute_action(p_access text,p_operation text,p_key text,p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;a ravdic_desktop_grant_private.action_receipts%ROWTYPE;k bytea;fp bytea;ah bytea;out_data jsonb;changed jsonb;v bigint;BEGIN
 IF coalesce(p_access,'')!~'^[A-Za-z0-9_-]{43}$' OR coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'
 OR coalesce(p_operation,'') NOT IN('logout','revokeSessions','revokeDevice','registerDevice','renameDevice','editProfile')
 OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' OR octet_length(p_body::text)>8192 THEN RETURN jsonb_build_object('status',400);END IF;
 IF p_operation='logout' THEN
  IF NOT(p_body? 'sessionId') OR (SELECT count(*) FROM jsonb_object_keys(p_body))<>1 OR jsonb_typeof(p_body->'sessionId') IS DISTINCT FROM 'string'
   OR (p_body->>'sessionId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('status',400);END IF;
 ELSIF p_operation IN('revokeSessions','revokeDevice') THEN
  IF NOT(p_body?'deviceId') OR(SELECT count(*) FROM jsonb_object_keys(p_body))<>1 OR jsonb_typeof(p_body->'deviceId') IS DISTINCT FROM 'string' THEN RETURN jsonb_build_object('status',400);END IF;
 ELSIF p_operation='registerDevice' THEN
  IF NOT(p_body?&ARRAY['deviceId','name','platform','version']) OR(SELECT count(*) FROM jsonb_object_keys(p_body))<>4 OR EXISTS(SELECT 1 FROM jsonb_each(p_body) e WHERE jsonb_typeof(e.value)<>'string') THEN RETURN jsonb_build_object('status',400);END IF;
 ELSIF p_operation='renameDevice' THEN
  IF NOT(p_body?&ARRAY['deviceId','name']) OR(SELECT count(*) FROM jsonb_object_keys(p_body))<>2 OR EXISTS(SELECT 1 FROM jsonb_each(p_body) e WHERE jsonb_typeof(e.value)<>'string') THEN RETURN jsonb_build_object('status',400);END IF;
 ELSE
  IF NOT(p_body?&ARRAY['displayName','revision']) OR(SELECT count(*) FROM jsonb_object_keys(p_body))<>2
  OR jsonb_typeof(p_body->'displayName') IS DISTINCT FROM 'string' OR jsonb_typeof(p_body->'revision') IS DISTINCT FROM 'number'
  OR coalesce(p_body->>'revision','')!~'^[0-9]{1,16}$' THEN RETURN jsonb_build_object('status',400);END IF;
  v:=(p_body->>'revision')::bigint;IF v>9007199254740991 THEN RETURN jsonb_build_object('status',400);END IF;
 END IF;
 k:=sha256(convert_to(p_key,'UTF8'));ah:=sha256(convert_to(p_access,'UTF8'));fp:=sha256(convert_to(p_body::text,'UTF8'));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_access(p_access);
 IF NOT FOUND THEN RETURN coalesce(ravdic_desktop_grant_private.action_replay_after_revoke(p_operation,ah,k,fp),jsonb_build_object('status',401));END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('action:'||x.session_id::text||':'||p_operation||':'||encode(k,'hex'),0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_access(p_access);
 IF NOT FOUND THEN RETURN coalesce(ravdic_desktop_grant_private.action_replay_after_revoke(p_operation,ah,k,fp),jsonb_build_object('status',401));END IF;
 SELECT * INTO a FROM ravdic_desktop_grant_private.action_receipts r WHERE r.operation=p_operation AND r.session_id=x.session_id AND r.idempotency_hash=k;
 IF FOUND THEN
  IF a.request_hash<>fp OR a.expires_at<=statement_timestamp() THEN RETURN jsonb_build_object('status',409);END IF;
  RETURN jsonb_build_object('status',200,'data',a.response);
 END IF;
 CASE p_operation
 WHEN 'logout' THEN
  IF NOT ravdic_desktop_grant_private.revoke_session((p_body->>'sessionId')::uuid,p_access) THEN RETURN jsonb_build_object('status',403);END IF;
  out_data:=jsonb_build_object('accepted',true);
 WHEN 'revokeSessions' THEN
  IF NOT ravdic_desktop_grant_private.revoke_device_sessions(p_access,p_body->>'deviceId',false) THEN RETURN jsonb_build_object('status',403);END IF;
  out_data:=jsonb_build_object('accepted',true);
 WHEN 'revokeDevice' THEN
  IF NOT ravdic_desktop_grant_private.revoke_device_sessions(p_access,p_body->>'deviceId',true) THEN RETURN jsonb_build_object('status',403);END IF;
  out_data:=jsonb_build_object('accepted',true);
 WHEN 'registerDevice' THEN
  out_data:=ravdic_desktop_grant_private.register_device(p_access,p_body->>'deviceId',p_body->>'name',p_body->>'platform',p_body->>'version');
  IF out_data IS NULL THEN RETURN jsonb_build_object('status',409);END IF;
 WHEN 'renameDevice' THEN
  out_data:=ravdic_desktop_grant_private.rename_device(p_access,p_body->>'deviceId',p_body->>'name');
  IF out_data IS NULL THEN RETURN jsonb_build_object('status',403);END IF;
 WHEN 'editProfile' THEN
  changed:=ravdic_desktop_grant_private.edit_profile_name(p_access,p_body->>'displayName',v);
  IF changed->>'state'<>'ok' THEN RETURN jsonb_build_object('status',CASE changed->>'state' WHEN 'conflict' THEN 409 WHEN 'invalid' THEN 400 ELSE 503 END);END IF;
  out_data:=changed->'data';
 END CASE;
 INSERT INTO ravdic_desktop_grant_private.action_receipts VALUES(p_operation,x.session_id,k,fp,ah,out_data,statement_timestamp()+interval '5 minutes');
 RETURN jsonb_build_object('status',200,'data',out_data);
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.prune_actions(p_limit integer) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n bigint;BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'Invalid limit';END IF;
 DELETE FROM ravdic_desktop_grant_private.action_receipts r WHERE(r.operation,r.session_id,r.idempotency_hash) IN(SELECT x.operation,x.session_id,x.idempotency_hash FROM ravdic_desktop_grant_private.action_receipts x WHERE x.expires_at<=statement_timestamp() ORDER BY x.expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.browser_context(p_nonce text,p_csrf text,p_authority uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('method',b.method,'expiresAt',floor(extract(epoch FROM b.expires_at)*1000)::bigint)
 FROM ravdic_desktop_grant_private.browser_pending b
 JOIN ravdic_desktop_grant_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.authority_key=b.authority_key AND cfg.generation=b.control_generation
 WHERE coalesce(p_nonce,'')~'^[A-Za-z0-9_-]{43}$' AND coalesce(p_csrf,'')~'^[A-Za-z0-9_-]{43}$'
 AND b.nonce_hash=sha256(convert_to(p_nonce,'UTF8')) AND b.csrf_hash=sha256(convert_to(p_csrf,'UTF8')) AND b.authority_key=p_authority AND b.expires_at>statement_timestamp();
$f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_desktop_grant_private.upstream_vault(
 upstream_session_id uuid PRIMARY KEY REFERENCES auth.sessions(id) ON DELETE CASCADE,
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,authority_key uuid NOT NULL,issued_aal text NOT NULL CHECK(issued_aal IN('aal1','aal2')),
 control_generation uuid NOT NULL,pilot_revision uuid NOT NULL,authority_until timestamptz NOT NULL,key_version text NOT NULL CHECK(key_version~'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
 ciphertext bytea,state text NOT NULL CHECK(state IN('live','refreshing','ambiguous','revoked')),
 lease_hash bytea,lease_until timestamptz,
 CHECK(ciphertext IS NULL OR octet_length(ciphertext) BETWEEN 32 AND 16384),
 CHECK((state IN('live','refreshing'))=(ciphertext IS NOT NULL)),
 CHECK((state='refreshing')=(lease_hash IS NOT NULL AND lease_until IS NOT NULL)),CHECK(lease_hash IS NULL OR octet_length(lease_hash)=32)
);
ALTER TABLE ravdic_desktop_grant_private.upstream_vault ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.upstream_vault FROM PUBLIC,anon,authenticated,service_role;
-- Only a future trusted server-side PKCE/BFF, after official Auth verification, may call this.
CREATE FUNCTION ravdic_desktop_grant_private.store_upstream_fixture(p_subject uuid,p_session uuid,p_authority uuid,p_aal text,p_exp timestamptz,p_key text,p_cipher bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF p_exp IS NULL OR p_exp<=statement_timestamp() OR p_exp>statement_timestamp()+interval '24 hours' OR coalesce(p_aal,'') NOT IN('aal1','aal2')
 OR coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' OR coalesce(octet_length(p_cipher),0) NOT BETWEEN 32 AND 16384
 OR NOT ravdic_desktop_grant_private.authoritative_session(p_subject,p_session,p_authority) THEN RETURN false;END IF;
 INSERT INTO ravdic_desktop_grant_private.upstream_vault(upstream_session_id,subject_id,authority_key,issued_aal,control_generation,pilot_revision,authority_until,key_version,ciphertext,state)
 SELECT p_session,p_subject,p_authority,p_aal,cfg.generation,pl.revision,p_exp,p_key,p_cipher,'live'
 FROM auth.sessions s JOIN ravdic_desktop_grant_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.authority_key=p_authority
 JOIN ravdic_desktop_grant_private.pilot_subjects pl ON pl.subject_id=p_subject AND pl.enabled AND pl.allowed_until>statement_timestamp()
 WHERE s.id=p_session AND s.user_id=p_subject AND s.oauth_client_id IS NULL AND s.aal::text=p_aal ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.app_session_renewable(p ravdic_desktop_grant_private.app_sessions) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT (p.revoked_at IS NULL AND p.policy_until>statement_timestamp()
 AND (p.device_id IS NULL OR EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.devices d WHERE d.subject_id=p.subject_id AND d.device_id=p.device_id AND d.revoked_at IS NULL))
 AND ravdic_desktop_grant_private.authoritative_session(p.subject_id,p.upstream_session_id,p.authority_key)
 AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=p.upstream_session_id AND s.aal::text=p.issued_aal)
 AND EXISTS(SELECT 1 FROM public.ravdic_user_products u WHERE u.user_id=p.subject_id AND u.product_key='evoai' AND u.updated_at=p.product_revision)
 AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.control cfg WHERE cfg.singleton AND cfg.generation=p.control_generation)
 AND EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.pilot_subjects pl WHERE pl.subject_id=p.subject_id AND pl.enabled AND pl.allowed_until>statement_timestamp() AND pl.revision=p.pilot_revision)) IS TRUE;
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.claim_upstream_renewal(p_id uuid,p_refresh text,p_lease_hash bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_desktop_grant_private.app_sessions%ROWTYPE;v ravdic_desktop_grant_private.upstream_vault%ROWTYPE;BEGIN
 IF p_id IS NULL OR coalesce(p_refresh,'')!~'^[A-Za-z0-9_-]{43}$' OR octet_length(p_lease_hash) IS DISTINCT FROM 32 THEN RETURN jsonb_build_object('state','denied');END IF;
 SELECT * INTO a FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=p_id AND z.refresh_hash=sha256(convert_to(p_refresh,'UTF8')) FOR UPDATE;
 IF NOT FOUND OR NOT ravdic_desktop_grant_private.app_session_renewable(a) THEN RETURN jsonb_build_object('state','denied');END IF;
 IF a.authority_until>statement_timestamp()+interval '5 minutes' THEN RETURN jsonb_build_object('state','not_needed');END IF;
 SELECT * INTO v FROM ravdic_desktop_grant_private.upstream_vault z WHERE z.upstream_session_id=a.upstream_session_id AND z.subject_id=a.subject_id AND z.authority_key=a.authority_key AND z.issued_aal=a.issued_aal AND z.control_generation=a.control_generation AND z.pilot_revision=a.pilot_revision FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','not_configured');END IF;
 IF v.state IN('ambiguous','revoked') THEN RETURN jsonb_build_object('state','reauth_required');END IF;
 IF v.state='refreshing' THEN
  IF v.lease_until<=statement_timestamp() THEN
   UPDATE ravdic_desktop_grant_private.upstream_vault z SET state='ambiguous',ciphertext=NULL,lease_hash=NULL,lease_until=NULL WHERE z.upstream_session_id=v.upstream_session_id;
   UPDATE ravdic_desktop_grant_private.app_sessions z SET revoked_at=coalesce(z.revoked_at,statement_timestamp()) WHERE z.id=a.id;
   RETURN jsonb_build_object('state','reauth_required');
  END IF;
  RETURN jsonb_build_object('state','busy');END IF;
 UPDATE ravdic_desktop_grant_private.upstream_vault z SET state='refreshing',lease_hash=p_lease_hash,lease_until=statement_timestamp()+interval '30 seconds' WHERE z.upstream_session_id=v.upstream_session_id;
 RETURN jsonb_build_object('state','claimed','userId',v.subject_id,'upstreamSessionId',v.upstream_session_id,'issuedAal',v.issued_aal,'keyVersion',v.key_version,'ciphertext',encode(v.ciphertext,'hex'));
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.commit_upstream_renewal(p_id uuid,p_lease_hash bytea,p_subject uuid,p_session uuid,p_aal text,p_exp timestamptz,p_key text,p_cipher bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_desktop_grant_private.app_sessions%ROWTYPE;v ravdic_desktop_grant_private.upstream_vault%ROWTYPE;BEGIN
 IF octet_length(p_lease_hash) IS DISTINCT FROM 32 OR p_exp IS NULL OR p_exp<=statement_timestamp() OR p_exp>statement_timestamp()+interval '24 hours'
 OR coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' OR coalesce(octet_length(p_cipher),0) NOT BETWEEN 32 AND 16384 THEN RETURN false;END IF;
 SELECT * INTO a FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=p_id FOR UPDATE;
 IF NOT FOUND OR a.subject_id IS DISTINCT FROM p_subject OR a.upstream_session_id IS DISTINCT FROM p_session OR a.issued_aal IS DISTINCT FROM p_aal OR NOT ravdic_desktop_grant_private.app_session_renewable(a) THEN RETURN false;END IF;
 SELECT * INTO v FROM ravdic_desktop_grant_private.upstream_vault z WHERE z.upstream_session_id=a.upstream_session_id AND z.subject_id=a.subject_id AND z.authority_key=a.authority_key AND z.issued_aal=a.issued_aal AND z.control_generation=a.control_generation AND z.pilot_revision=a.pilot_revision FOR UPDATE;
 IF NOT FOUND OR v.state<>'refreshing' OR v.lease_hash IS DISTINCT FROM p_lease_hash OR v.lease_until<=statement_timestamp() OR p_exp<=v.authority_until OR p_exp<=a.authority_until THEN RETURN false;END IF;
 UPDATE ravdic_desktop_grant_private.upstream_vault z SET state='live',authority_until=p_exp,key_version=p_key,ciphertext=p_cipher,lease_hash=NULL,lease_until=NULL WHERE z.upstream_session_id=v.upstream_session_id;
 UPDATE ravdic_desktop_grant_private.app_sessions z SET authority_until=p_exp,refresh_until=least(z.policy_until,p_exp) WHERE z.id=a.id;
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.fail_upstream_renewal(p_id uuid,p_lease_hash bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_desktop_grant_private.app_sessions%ROWTYPE;BEGIN
 SELECT * INTO a FROM ravdic_desktop_grant_private.app_sessions z WHERE z.id=p_id FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 UPDATE ravdic_desktop_grant_private.upstream_vault z SET state='ambiguous',ciphertext=NULL,lease_hash=NULL,lease_until=NULL WHERE z.upstream_session_id=a.upstream_session_id AND z.state='refreshing' AND z.lease_hash=p_lease_hash;
 IF NOT FOUND THEN RETURN false;END IF;
 UPDATE ravdic_desktop_grant_private.app_sessions z SET revoked_at=coalesce(z.revoked_at,statement_timestamp()) WHERE z.id=a.id;RETURN true;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.wipe_upstream_on_revoke() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
 UPDATE ravdic_desktop_grant_private.upstream_vault z SET ciphertext=NULL,state=CASE WHEN z.state='ambiguous' THEN 'ambiguous' ELSE 'revoked' END,lease_hash=NULL,lease_until=NULL WHERE z.upstream_session_id=NEW.upstream_session_id;
 END IF;RETURN NEW;
END $f$;
CREATE TRIGGER wipe_upstream_on_revoke AFTER UPDATE OF revoked_at ON ravdic_desktop_grant_private.app_sessions FOR EACH ROW EXECUTE FUNCTION ravdic_desktop_grant_private.wipe_upstream_on_revoke();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
-- Atomic server-only consent + encrypted refresh retention. Existing short-lived browser flow remains unchanged.
CREATE FUNCTION ravdic_desktop_grant_private.finish_browser_upstream_review(
 p_nonce text,p_csrf text,p_authority uuid,p_subject uuid,p_session uuid,p_aal text,p_exp timestamptz,p_code_hash bytea,p_key text,p_cipher bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE result jsonb;
BEGIN
 result:=ravdic_desktop_grant_private.finish_browser(p_nonce,p_csrf,p_authority,p_subject,p_session,p_aal,p_exp,p_code_hash,true);
 IF result IS NULL OR result->>'state'<>'authorized' THEN RETURN result;END IF;
 IF NOT ravdic_desktop_grant_private.store_upstream_fixture(p_subject,p_session,p_authority,p_aal,p_exp,p_key,p_cipher)
 THEN RAISE EXCEPTION 'Encrypted upstream retention unavailable';END IF;
 RETURN result;
END $f$;
-- Reaps abandoned/expired leases or invalidated pilot/device/product/policy sessions.
-- Lock order app then vault matches claim/commit/revoke. No refresh attempt by reaper.
CREATE FUNCTION ravdic_desktop_grant_private.reap_upstream_review(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a ravdic_desktop_grant_private.app_sessions%ROWTYPE;v ravdic_desktop_grant_private.upstream_vault%ROWTYPE;n integer:=0;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>100 THEN RETURN 0;END IF;
 FOR a IN SELECT z.* FROM ravdic_desktop_grant_private.app_sessions z JOIN ravdic_desktop_grant_private.upstream_vault x ON x.upstream_session_id=z.upstream_session_id
  WHERE x.state IN('live','refreshing') AND (NOT ravdic_desktop_grant_private.app_session_renewable(z) OR x.state='refreshing' AND x.lease_until<=statement_timestamp())
  ORDER BY z.id LIMIT p_limit FOR UPDATE OF z SKIP LOCKED
 LOOP
  SELECT * INTO v FROM ravdic_desktop_grant_private.upstream_vault x WHERE x.upstream_session_id=a.upstream_session_id FOR UPDATE;
  IF FOUND AND v.state IN('live','refreshing') AND (NOT ravdic_desktop_grant_private.app_session_renewable(a) OR v.state='refreshing' AND v.lease_until<=statement_timestamp()) THEN
   UPDATE ravdic_desktop_grant_private.upstream_vault x SET state=CASE WHEN v.state='refreshing' THEN 'ambiguous' ELSE 'revoked' END,ciphertext=NULL,lease_hash=NULL,lease_until=NULL WHERE x.upstream_session_id=v.upstream_session_id;
   UPDATE ravdic_desktop_grant_private.app_sessions z SET revoked_at=coalesce(z.revoked_at,statement_timestamp()) WHERE z.id=a.id;
   n:=n+1;
  END IF;
 END LOOP;
 -- Unexchanged expired authorization grants must not retain credentials.
 IF n<p_limit THEN
  WITH stale AS (
   SELECT x.upstream_session_id FROM ravdic_desktop_grant_private.upstream_vault x
   WHERE x.state IN('live','refreshing') AND NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions z WHERE z.upstream_session_id=x.upstream_session_id)
   AND NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.grants g WHERE g.upstream_session_id=x.upstream_session_id AND g.expires_at>statement_timestamp())
   ORDER BY x.upstream_session_id LIMIT (p_limit-n) FOR UPDATE OF x SKIP LOCKED
  ),purged AS (UPDATE ravdic_desktop_grant_private.upstream_vault x SET state='revoked',ciphertext=NULL,lease_hash=NULL,lease_until=NULL FROM stale WHERE x.upstream_session_id=stale.upstream_session_id RETURNING 1)
  SELECT n+count(*)::integer INTO n FROM purged;
 END IF;
 RETURN n;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;
