BEGIN;
DO $pre$ BEGIN IF to_regnamespace('ravdic_sessions_private') IS NOT NULL OR to_regprocedure('public.ravdic_my_sessions()') IS NOT NULL THEN RAISE EXCEPTION 'Session read preflight drift';END IF;END $pre$;
CREATE SCHEMA ravdic_sessions_private;
REVOKE ALL ON SCHEMA ravdic_sessions_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_sessions_private.own_snapshot() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a uuid:=auth.uid();s text:=auth.jwt()->>'session_id';sid uuid;items jsonb;total bigint;
BEGIN
 IF a IS NULL OR (auth.jwt()->>'client_id') IS NOT NULL OR s IS NULL OR s !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 sid:=s::uuid;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=sid AND user_id=a AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Session unavailable' USING ERRCODE='42501';END IF;
 SELECT count(*) INTO total FROM auth.sessions WHERE user_id=a AND (not_after IS NULL OR not_after>now());
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.is_current DESC,x.created_at DESC),'[]'::jsonb) INTO items FROM (
 SELECT (id=sid) is_current,created_at,updated_at,not_after FROM auth.sessions WHERE user_id=a AND (not_after IS NULL OR not_after>now()) ORDER BY (id=sid) DESC,created_at DESC LIMIT 50
 ) x;
 RETURN jsonb_build_object('total',total::text,'rows',items);
END $f$;
CREATE FUNCTION public.ravdic_my_sessions() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_sessions_private.own_snapshot() $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_sessions_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ravdic_my_sessions() FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_sessions_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_sessions_private.own_snapshot(),public.ravdic_my_sessions() TO authenticated;
COMMIT;
