BEGIN;
DO $pre$
BEGIN
 IF to_regnamespace('ravdic_dialogues_private') IS NOT NULL OR md5(pg_get_functiondef('ravdic_notifications_private.admin_overview()'::regprocedure))<>'dc32d7e33750e906936a6f1989761385' THEN RAISE EXCEPTION 'Dialogue preflight drift'; END IF;
END $pre$;
CREATE SCHEMA ravdic_dialogues_private;
REVOKE ALL ON SCHEMA ravdic_dialogues_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_dialogues_private.threads(
 thread_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),recipient_id uuid NOT NULL,initiator_id uuid NOT NULL,
 initiator_kind text NOT NULL CHECK(initiator_kind IN('owner','admin')),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(recipient_id,initiator_id), CHECK(recipient_id<>initiator_id));
CREATE TABLE ravdic_dialogues_private.messages(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,message_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 thread_id uuid NOT NULL REFERENCES ravdic_dialogues_private.threads(thread_id),author_id uuid NOT NULL,
 author_kind text NOT NULL CHECK(author_kind IN('owner','admin','user')),body text NOT NULL CHECK(char_length(btrim(body)) BETWEEN 1 AND 4000),
 request_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(author_id,request_id));
CREATE INDEX ravdic_dialogues_recipient_idx ON ravdic_dialogues_private.threads(recipient_id);
CREATE INDEX ravdic_dialogues_initiator_idx ON ravdic_dialogues_private.threads(initiator_id);
CREATE INDEX ravdic_dialogues_messages_thread_idx ON ravdic_dialogues_private.messages(thread_id,seq DESC);
CREATE INDEX ravdic_dialogues_messages_rate_idx ON ravdic_dialogues_private.messages(author_id,created_at DESC);
ALTER TABLE ravdic_dialogues_private.threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_dialogues_private.messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_dialogues_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA ravdic_dialogues_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_dialogues_private.reject_edit() RETURNS trigger LANGUAGE plpgsql SET search_path=''
AS $f$ BEGIN RAISE EXCEPTION 'Dialogue history cannot be altered' USING ERRCODE='42501'; END $f$;
CREATE TRIGGER ravdic_dialogues_immutable BEFORE UPDATE OR DELETE ON ravdic_dialogues_private.messages FOR EACH ROW EXECUTE FUNCTION ravdic_dialogues_private.reject_edit();
CREATE FUNCTION ravdic_dialogues_private.admin_kind() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $f$ SELECT CASE WHEN auth.uid() IS NOT NULL AND auth.jwt()->>'aal'='aal2' AND public.ravdic_has_permission('users.read') THEN
 CASE WHEN EXISTS(SELECT 1 FROM public.ravdic_user_roles WHERE user_id=auth.uid() AND role_key='owner') THEN 'owner'
 WHEN EXISTS(SELECT 1 FROM public.ravdic_user_roles WHERE user_id=auth.uid() AND role_key='admin') THEN 'admin' ELSE NULL END ELSE NULL END $f$;
CREATE FUNCTION ravdic_dialogues_private.assert_mode(p_mode text) RETURNS text LANGUAGE plpgsql STABLE SET search_path=''
AS $f$ DECLARE k text; BEGIN
 IF auth.uid() IS NULL OR p_mode IS NULL OR p_mode NOT IN('admin','user') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF p_mode='user' THEN RETURN 'user'; END IF;
 k:=ravdic_dialogues_private.admin_kind();IF k IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;RETURN k;
END $f$;
CREATE FUNCTION ravdic_dialogues_private.list_threads(p_mode text,p_limit integer,p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$ DECLARE k text:=ravdic_dialogues_private.assert_mode(p_mode);a uuid:=auth.uid();result jsonb;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.last_seq::bigint DESC),'[]'::jsonb) INTO result FROM (
  SELECT th.thread_id,th.initiator_kind,th.created_at,m.seq::text AS last_seq,m.created_at AS last_at,m.author_kind AS last_kind,
   CASE WHEN p_mode='admin' THEN th.recipient_id ELSE NULL END AS recipient_id,
   CASE WHEN p_mode='admin' THEN u.email::text ELSE NULL END AS recipient_email,
   CASE WHEN p_mode='admin' THEN pr.display_name ELSE NULL END AS recipient_name,
   CASE WHEN p_mode='admin' THEN th.initiator_id ELSE NULL END AS initiator_id
  FROM ravdic_dialogues_private.threads th JOIN LATERAL(SELECT seq,created_at,author_kind FROM ravdic_dialogues_private.messages WHERE thread_id=th.thread_id ORDER BY seq DESC LIMIT 1) m ON true
  LEFT JOIN auth.users u ON u.id=th.recipient_id LEFT JOIN public.ravdic_profiles pr ON pr.user_id=th.recipient_id
  WHERE (p_mode='user' AND th.recipient_id=a) OR (p_mode='admin' AND (k='owner' OR th.initiator_id=a))
  ORDER BY m.seq DESC LIMIT p_limit OFFSET p_offset
 ) x; RETURN result;
END $f$;
CREATE FUNCTION ravdic_dialogues_private.read_messages(p_mode text,p_thread uuid,p_before bigint,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$ DECLARE k text:=ravdic_dialogues_private.assert_mode(p_mode);a uuid:=auth.uid();result jsonb;
BEGIN
 IF p_thread IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_before IS NOT NULL AND p_before<=0 THEN RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM ravdic_dialogues_private.threads th WHERE th.thread_id=p_thread AND ((p_mode='user' AND th.recipient_id=a) OR (p_mode='admin' AND (k='owner' OR th.initiator_id=a)))) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.seq::bigint DESC),'[]'::jsonb) INTO result FROM (
 SELECT m.seq::text,m.message_id,m.author_kind,m.body,m.created_at,CASE WHEN p_mode='admin' THEN m.author_id ELSE NULL END author_id,
 CASE WHEN p_mode='admin' THEN pr.display_name ELSE NULL END author_name
 FROM ravdic_dialogues_private.messages m LEFT JOIN public.ravdic_profiles pr ON pr.user_id=m.author_id
 WHERE m.thread_id=p_thread AND (p_before IS NULL OR m.seq<p_before) ORDER BY m.seq DESC LIMIT p_limit) x; RETURN result;
END $f$;
ALTER TABLE ravdic_notifications_private.notices DROP CONSTRAINT notices_kind_check, ADD CONSTRAINT notices_kind_check CHECK(kind IN('support_reply','support_resolved','bonus_grant','product_access','admin_message','user_dialogue_reply'));
CREATE OR REPLACE FUNCTION ravdic_notifications_private.admin_overview()
 RETURNS TABLE(kind text, total text, unread text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF auth.uid() IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2' OR public.ravdic_has_permission('audit.read') IS DISTINCT FROM true OR NOT EXISTS(SELECT 1 FROM public.ravdic_user_roles WHERE user_id=auth.uid() AND role_key='owner') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT k.kind,count(n.notification_id)::text,(count(n.notification_id) FILTER(WHERE n.read_at IS NULL))::text FROM (VALUES('support_reply'),('support_resolved'),('bonus_grant'),('product_access'),('admin_message'),('user_dialogue_reply')) k(kind) LEFT JOIN ravdic_notifications_private.notices n ON n.kind=k.kind GROUP BY k.kind ORDER BY k.kind;
END $function$;
CREATE FUNCTION ravdic_dialogues_private.send_message(p_mode text,p_thread uuid,p_target uuid,p_body text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$
DECLARE k text:=ravdic_dialogues_private.assert_mode(p_mode);a uuid:=auth.uid();th ravdic_dialogues_private.threads%ROWTYPE;m ravdic_dialogues_private.messages%ROWTYPE;v_audit uuid;notify_to uuid;msg text:=btrim(p_body);
BEGIN
 IF p_request IS NULL OR msg IS NULL OR char_length(msg) NOT BETWEEN 1 AND 4000 OR (p_thread IS NULL)=(p_target IS NULL) OR (p_mode='user' AND p_target IS NOT NULL) THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(a::text,20261227));
 IF p_target IS NOT NULL THEN
  IF p_target=a OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_target) THEN RAISE EXCEPTION 'Invalid recipient' USING ERRCODE='22023'; END IF;
  INSERT INTO ravdic_dialogues_private.threads(recipient_id,initiator_id,initiator_kind) VALUES(p_target,a,k) ON CONFLICT(recipient_id,initiator_id) DO NOTHING;
  SELECT * INTO STRICT th FROM ravdic_dialogues_private.threads WHERE recipient_id=p_target AND initiator_id=a FOR UPDATE;
 ELSE
  SELECT * INTO th FROM ravdic_dialogues_private.threads WHERE thread_id=p_thread FOR UPDATE;
  IF NOT FOUND OR NOT ((p_mode='user' AND th.recipient_id=a) OR (p_mode='admin' AND (k='owner' OR th.initiator_id=a) AND th.recipient_id<>a)) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO m FROM ravdic_dialogues_private.messages WHERE author_id=a AND request_id=p_request;
 IF FOUND THEN
  IF m.thread_id<>th.thread_id OR m.body<>msg OR m.author_kind<>k THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('thread_id',th.thread_id,'message_id',m.message_id,'already_sent',true);
 END IF;
 IF (SELECT count(*) FROM ravdic_dialogues_private.messages WHERE author_id=a AND created_at>clock_timestamp()-interval '1 minute')>=20 THEN RAISE EXCEPTION 'Too many messages' USING ERRCODE='22023'; END IF;
 INSERT INTO ravdic_dialogues_private.messages(thread_id,author_id,author_kind,body,request_id) VALUES(th.thread_id,a,k,msg,p_request) RETURNING * INTO m;
 IF p_mode='admin' THEN
  v_audit:=public.ravdic_write_audit_event(a,'dialogue.send','admin_dialogue',th.thread_id::text,'success',jsonb_build_object('recipient_id',th.recipient_id,'message_id',m.message_id));
  IF v_audit IS NULL THEN RAISE EXCEPTION 'Audit failed'; END IF;
  PERFORM ravdic_notifications_private.emit(th.recipient_id,'admin_message','dialogue:'||m.message_id::text);
 ELSE
  SELECT th.initiator_id INTO notify_to WHERE EXISTS(SELECT 1 FROM public.ravdic_user_roles WHERE user_id=th.initiator_id AND role_key IN('owner','admin'));
  IF notify_to IS NULL THEN SELECT user_id INTO notify_to FROM public.ravdic_user_roles WHERE role_key='owner' ORDER BY user_id LIMIT 1; END IF;
  IF notify_to IS NOT NULL THEN PERFORM ravdic_notifications_private.emit(notify_to,'user_dialogue_reply','dialogue:'||m.message_id::text); END IF;
 END IF;
 RETURN jsonb_build_object('thread_id',th.thread_id,'message_id',m.message_id,'already_sent',false);
END $f$;
CREATE FUNCTION public.ravdic_dialogue_list(p_mode text,p_limit integer,p_offset integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_dialogues_private.list_threads(p_mode,p_limit,p_offset) $f$;
CREATE FUNCTION public.ravdic_dialogue_history(p_mode text,p_thread uuid,p_before bigint,p_limit integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_dialogues_private.read_messages(p_mode,p_thread,p_before,p_limit) $f$;
CREATE FUNCTION public.ravdic_dialogue_send(p_mode text,p_thread uuid,p_target uuid,p_body text,p_request uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_dialogues_private.send_message(p_mode,p_thread,p_target,p_body,p_request) $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_dialogues_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ravdic_dialogue_list(text,integer,integer),public.ravdic_dialogue_history(text,uuid,bigint,integer),public.ravdic_dialogue_send(text,uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_dialogues_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_dialogues_private.list_threads(text,integer,integer),ravdic_dialogues_private.read_messages(text,uuid,bigint,integer),ravdic_dialogues_private.send_message(text,uuid,uuid,text,uuid),public.ravdic_dialogue_list(text,integer,integer),public.ravdic_dialogue_history(text,uuid,bigint,integer),public.ravdic_dialogue_send(text,uuid,uuid,text,uuid) TO authenticated;
COMMIT;
