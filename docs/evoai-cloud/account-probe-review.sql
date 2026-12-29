-- Independent provisional account snapshot review, NOT a production installation.
-- Uses the existing Supabase Auth and existing RAVDIC product authorization.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $f$ DECLARE p oid:=to_regprocedure('public.ravdic_has_product_access(text)');BEGIN
 IF p IS NULL OR md5(pg_get_functiondef(p)) IS DISTINCT FROM '18615e2aba45c5abb1cf2366c6dd4889' OR NOT has_function_privilege('authenticated',p,'execute') OR has_function_privilege('anon',p,'execute') THEN RAISE EXCEPTION 'Existing product access definition or ACL drift';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ravdic_products WHERE product_key='evoai') THEN RAISE EXCEPTION 'Existing EvoAI product missing';END IF;
END $f$;
CREATE SCHEMA ravdic_evoai_account_private;
REVOKE ALL ON SCHEMA ravdic_evoai_account_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_account_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot')));
INSERT INTO ravdic_evoai_account_private.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_account_private.pilot_accounts(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE);
ALTER TABLE ravdic_evoai_account_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_account_private.pilot_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_account_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_evoai_account_private.current_subject(p_expected uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid:=auth.uid();c jsonb:=auth.jwt();sid uuid;s auth.sessions%ROWTYPE;BEGIN
 IF a IS NULL OR a IS DISTINCT FROM p_expected OR c->>'role' IS DISTINCT FROM 'authenticated' OR c->>'sub' IS DISTINCT FROM a::text OR c->>'client_id' IS NOT NULL
 OR coalesce(c->>'session_id','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR coalesce(c->>'exp','')!~'^[0-9]{1,12}$'
 OR coalesce(c->>'aal','') NOT IN('aal1','aal2') THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';END IF;
 IF (c->>'exp')::numeric<=extract(epoch FROM statement_timestamp()) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';END IF;
 sid:=(c->>'session_id')::uuid;
 SELECT * INTO s FROM auth.sessions WHERE id=sid AND user_id=a AND oauth_client_id IS NULL AND (not_after IS NULL OR not_after>statement_timestamp());
 IF NOT FOUND OR s.aal::text IS DISTINCT FROM c->>'aal' THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=a AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()) AND(u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL)) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=a AND f.status::text='verified') AND (c->>'aal') IS DISTINCT FROM 'aal2' THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';END IF;
 RETURN a;
END $f$;
REVOKE ALL ON FUNCTION ravdic_evoai_account_private.current_subject(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.ravdic_evoai_account_probe_v1(p_expected uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;p public.ravdic_profiles%ROWTYPE;BEGIN
 a:=ravdic_evoai_account_private.current_subject(p_expected);
 IF NOT EXISTS(SELECT 1 FROM ravdic_evoai_account_private.control c JOIN ravdic_evoai_account_private.pilot_accounts pa ON pa.user_id=a WHERE c.singleton AND c.mode='pilot') THEN RETURN jsonb_build_object('version',1,'state','not_enabled');END IF;
 IF public.ravdic_has_product_access('evoai') IS DISTINCT FROM true THEN RETURN jsonb_build_object('version',1,'state','product_access_denied');END IF;
 SELECT * INTO p FROM public.ravdic_profiles WHERE user_id=a;
 IF NOT FOUND THEN RETURN jsonb_build_object('version',1,'state','profile_missing');END IF;
 RETURN jsonb_build_object('version',1,'state','ready','profile',jsonb_build_object(
 'userId',a,'displayName',p.display_name,'username',p.username,'language',p.language,'timezone',p.timezone,
 'createdAt',p.created_at,'revision',p.updated_at,'hasAvatar',(p.avatar_url IS NOT NULL OR p.mobile_avatar_path IS NOT NULL)),
 'capabilities',jsonb_build_object('accountSnapshot',true,'deviceEnrollment',false,'telegramLink',false,'cloudSync',false,'billing',false));
END $f$;
REVOKE ALL ON FUNCTION public.ravdic_evoai_account_probe_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;
