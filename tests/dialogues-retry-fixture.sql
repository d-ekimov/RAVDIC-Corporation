\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'dialogue_review_fixture' OR current_user<>'fixture_root' THEN RAISE EXCEPTION 'fixture-only'; END IF; END $$;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.uid',true),'')::uuid$$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT jsonb_build_object('aal',current_setting('fixture.aal',true))$$;
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated;
CREATE TABLE public.ravdic_user_roles(user_id uuid,role_key text);
CREATE TABLE public.ravdic_profiles(user_id uuid PRIMARY KEY,display_name text);
CREATE FUNCTION public.ravdic_has_permission(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1='users.read' AND EXISTS(SELECT FROM public.ravdic_user_roles WHERE user_id=auth.uid() AND role_key IN('owner','admin'))$$;
CREATE TABLE public.fixture_audit(id uuid DEFAULT gen_random_uuid(),actor uuid,event text,target text);
CREATE FUNCTION public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb) RETURNS uuid LANGUAGE sql AS $$INSERT INTO public.fixture_audit(actor,event,target) VALUES($1,$2,$4) RETURNING id$$;
CREATE SCHEMA ravdic_notifications_private;
CREATE TABLE ravdic_notifications_private.notices(notification_id uuid DEFAULT gen_random_uuid(),recipient_id uuid,kind text,source_key text,read_at timestamptz,CONSTRAINT notices_kind_check CHECK(kind IN('support_reply','support_resolved','bonus_grant','product_access')),UNIQUE(recipient_id,kind,source_key));
CREATE FUNCTION ravdic_notifications_private.admin_overview() RETURNS TABLE(kind text,total text,unread text) LANGUAGE sql AS $$SELECT 'fixture','0','0'$$;
CREATE FUNCTION ravdic_notifications_private.emit(uuid,text,text) RETURNS void LANGUAGE sql AS $$INSERT INTO ravdic_notifications_private.notices(recipient_id,kind,source_key) VALUES($1,$2,$3)$$;
INSERT INTO auth.users VALUES ('10000000-0000-4000-8000-000000000001','owner@example.invalid'),('10000000-0000-4000-8000-000000000002','admin@example.invalid'),('10000000-0000-4000-8000-000000000003','recipient@example.invalid'),('10000000-0000-4000-8000-000000000004','foreign@example.invalid');
INSERT INTO public.ravdic_user_roles VALUES ('10000000-0000-4000-8000-000000000001','owner'),('10000000-0000-4000-8000-000000000002','admin');
