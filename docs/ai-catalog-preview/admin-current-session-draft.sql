-- Isolated candidate only; apply after approved catalog schema. No role grants or policy expansion.
BEGIN;
CREATE OR REPLACE FUNCTION ravdic_ai_catalog_private.assert_access(p_permission text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid:=auth.uid();c jsonb:=auth.jwt();sid uuid;BEGIN
 IF a IS NULL OR c->>'role' IS DISTINCT FROM 'authenticated' OR c->>'sub' IS DISTINCT FROM a::text OR c->>'aal' IS DISTINCT FROM 'aal2' OR c->>'client_id' IS NOT NULL
 OR coalesce(c->>'session_id','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR coalesce(c->>'exp','')!~'^[0-9]{1,12}$'
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 IF (c->>'exp')::numeric<=extract(epoch FROM statement_timestamp()) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 sid:=(c->>'session_id')::uuid;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
 WHERE s.id=sid AND s.user_id=a AND s.oauth_client_id IS NULL AND s.aal::text='aal2' AND (s.not_after IS NULL OR s.not_after>statement_timestamp())
 AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE AND u.confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
 AND EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=a AND f.status::text='verified' AND (s.factor_id IS NULL OR s.factor_id=f.id)))
 OR public.ravdic_has_permission(p_permission) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 RETURN a;
END $f$;
-- Write caller holds a current session/account and existing permission rows through its transaction.
-- Revocation waits for the authorized transaction or wins first and denies it; do not cache JWT roles.
CREATE FUNCTION ravdic_ai_catalog_private.lock_access(p_permission text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;sid uuid;BEGIN
 a:=ravdic_ai_catalog_private.assert_access(p_permission);sid:=(auth.jwt()->>'session_id')::uuid;
 PERFORM 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
 WHERE s.id=sid AND s.user_id=a FOR KEY SHARE OF s,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM public.ravdic_user_roles ur JOIN public.ravdic_role_permissions rp ON rp.role_key=ur.role_key
 WHERE ur.user_id=a AND rp.permission_key=p_permission FOR KEY SHARE OF ur,rp;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 RETURN ravdic_ai_catalog_private.assert_access(p_permission);
END $f$;
REVOKE ALL ON FUNCTION ravdic_ai_catalog_private.assert_access(text),ravdic_ai_catalog_private.lock_access(text) FROM PUBLIC,anon,authenticated,service_role;
-- Existing catalog and manual evidence wrappers call the replaced current check. Later proposal
-- mutations use lock_access. The older unrelated admin endpoints require their own exact rollout.
ROLLBACK;
