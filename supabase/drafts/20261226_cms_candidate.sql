-- LOCAL DESIGN DRAFT. Do not apply to a connected project.
-- Prerequisites: disposable schema, reviewed grants, existing audit and permission APIs,
-- and verified server-side AAL2 protections. No finance or auth mutations.
BEGIN;
DO $preflight$
BEGIN
 IF to_regprocedure('public.ravdic_has_permission(text)') IS NULL OR
    to_regprocedure('public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb)') IS NULL THEN
   RAISE EXCEPTION 'Existing RAVDIC permission/audit API required';
 END IF;
 IF NOT has_function_privilege(current_user,'public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb)','EXECUTE') THEN
   RAISE EXCEPTION 'Migration principal cannot write audit events';
 END IF;
 IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='ravdic_cms_private') OR
    to_regclass('public.ravdic_cms_publications') IS NOT NULL THEN
   RAISE EXCEPTION 'CMS namespace already exists; review manually';
 END IF;
END
$preflight$;
CREATE SCHEMA ravdic_cms_private;
REVOKE ALL ON SCHEMA ravdic_cms_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA ravdic_cms_private TO authenticated;

-- One mutable draft per logical article. A publish copies a complete snapshot.
CREATE TABLE ravdic_cms_private.drafts (
 article_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 revision bigint NOT NULL CHECK (revision>0),
 title_ru text NOT NULL CHECK (char_length(btrim(title_ru)) BETWEEN 1 AND 160 AND title_ru !~ '[<>]'),
 title_en text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 160 AND title_en !~ '[<>]'),
 body_ru text NOT NULL CHECK (char_length(btrim(body_ru)) BETWEEN 1 AND 20000 AND body_ru !~ '[<>]'),
 body_en text NOT NULL CHECK (char_length(btrim(body_en)) BETWEEN 1 AND 20000 AND body_en !~ '[<>]'),
 sites text[] NOT NULL CHECK (cardinality(sites) BETWEEN 1 AND 5 AND array_ndims(sites)=1 AND array_position(sites,NULL) IS NULL AND sites <@ ARRAY['corporation','games','robotics','apps','web']::text[]),
 -- Media deliberately gated until a specific managed Storage bucket and its policies are reviewed.
 media_key text CHECK (media_key IS NULL),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ravdic_cms_private.history (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 article_id uuid NOT NULL REFERENCES ravdic_cms_private.drafts(article_id),
 revision bigint NOT NULL,
 action text NOT NULL CHECK (action IN ('save_draft','publish','unpublish')),
 actor_id uuid NOT NULL,
 snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
 audit_event_id uuid NOT NULL UNIQUE,
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cms_history_article_order ON ravdic_cms_private.history(article_id,occurred_at DESC,event_id DESC);
CREATE TABLE public.ravdic_cms_publications (
 article_id uuid PRIMARY KEY REFERENCES ravdic_cms_private.drafts(article_id),
 revision bigint NOT NULL,
 title_ru text NOT NULL, title_en text NOT NULL, body_ru text NOT NULL, body_en text NOT NULL,
 sites text[] NOT NULL,
 media_key text CHECK (media_key IS NULL),
 publish_at timestamptz NOT NULL
);
CREATE INDEX cms_publication_schedule ON public.ravdic_cms_publications(publish_at,article_id);
CREATE INDEX cms_publication_sites ON public.ravdic_cms_publications USING gin(sites);

ALTER TABLE ravdic_cms_private.drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_cms_private.history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ravdic_cms_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_cms_private.drafts,ravdic_cms_private.history,public.ravdic_cms_publications FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.ravdic_cms_publications TO anon,authenticated;
CREATE POLICY cms_public_read ON public.ravdic_cms_publications FOR SELECT TO anon,authenticated
 USING (publish_at <= now());
-- Defense in depth: no direct SELECT is granted, but any future private read grant is still AAL2/permission-scoped.
CREATE POLICY cms_draft_admin_read ON ravdic_cms_private.drafts FOR SELECT TO authenticated
 USING (auth.uid() IS NOT NULL AND (auth.jwt()->>'aal')='aal2' AND public.ravdic_has_permission('news.publish'));
CREATE POLICY cms_history_admin_read ON ravdic_cms_private.history FOR SELECT TO authenticated
 USING (auth.uid() IS NOT NULL AND (auth.jwt()->>'aal')='aal2' AND public.ravdic_has_permission('news.publish'));
-- No direct grants on private relations, no client DML policy, no client history edits.
-- Private SECURITY DEFINER only; explicit admin identity/claim/permission check each invocation.
CREATE FUNCTION ravdic_cms_private.assert_admin() RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $f$
BEGIN
 IF auth.uid() IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2'
      OR public.ravdic_has_permission('news.publish') IS NOT TRUE THEN
   RAISE EXCEPTION 'CMS administrator required' USING ERRCODE='42501';
 END IF;
 RETURN auth.uid();
END
$f$;
REVOKE ALL ON FUNCTION ravdic_cms_private.assert_admin() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION ravdic_cms_private.change(
 p_action text,p_article_id uuid,p_expected_revision bigint,p_title_ru text,p_title_en text,
 p_body_ru text,p_body_en text,p_sites text[],p_media_key text,p_publish_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$
DECLARE
 v_actor uuid; v_d ravdic_cms_private.drafts%ROWTYPE; v_snapshot jsonb;
 v_audit uuid; v_pub_time timestamptz;
BEGIN
 v_actor:=ravdic_cms_private.assert_admin();
 IF p_action IS NULL OR p_action NOT IN ('save_draft','publish','unpublish') THEN
   RAISE EXCEPTION 'Invalid CMS action' USING ERRCODE='22023';
 END IF;
 IF p_media_key IS NOT NULL THEN RAISE EXCEPTION 'Managed media not configured' USING ERRCODE='22023'; END IF;
 IF p_article_id IS NULL THEN
   IF p_action <> 'save_draft' OR p_expected_revision IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'Invalid new draft' USING ERRCODE='22023';
   END IF;
   INSERT INTO ravdic_cms_private.drafts(revision,title_ru,title_en,body_ru,body_en,sites)
   VALUES(1,p_title_ru,p_title_en,p_body_ru,p_body_en,p_sites) RETURNING * INTO v_d;
 ELSE
   SELECT * INTO v_d FROM ravdic_cms_private.drafts WHERE article_id=p_article_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='22023'; END IF;
   IF p_expected_revision IS DISTINCT FROM v_d.revision THEN
      RAISE EXCEPTION 'Revision changed, reload draft' USING ERRCODE='40001';
   END IF;
   IF p_action='save_draft' THEN
      UPDATE ravdic_cms_private.drafts SET revision=revision+1,title_ru=p_title_ru,title_en=p_title_en,
       body_ru=p_body_ru,body_en=p_body_en,sites=p_sites,updated_at=now()
      WHERE article_id=p_article_id RETURNING * INTO v_d;
   ELSE
      -- Every action consumes the optimistic revision; duplicate publish/unpublish requests fail.
      UPDATE ravdic_cms_private.drafts SET revision=revision+1,updated_at=now()
      WHERE article_id=p_article_id RETURNING * INTO v_d;
   END IF;
 END IF;
 IF p_action='publish' THEN
    v_pub_time:=COALESCE(p_publish_at,now());
    -- Do not hide an already visible publication while waiting for an unsupported scheduled replacement.
    IF v_pub_time > now() AND EXISTS (
      SELECT 1 FROM public.ravdic_cms_publications
      WHERE article_id=v_d.article_id AND publish_at<=now()
    ) THEN RAISE EXCEPTION 'Scheduled replacement of a visible publication not supported' USING ERRCODE='22023'; END IF;
    INSERT INTO public.ravdic_cms_publications(article_id,revision,title_ru,title_en,body_ru,body_en,sites,media_key,publish_at)
    VALUES(v_d.article_id,v_d.revision,v_d.title_ru,v_d.title_en,v_d.body_ru,v_d.body_en,v_d.sites,v_d.media_key,v_pub_time)
    ON CONFLICT(article_id) DO UPDATE SET revision=EXCLUDED.revision,title_ru=EXCLUDED.title_ru,
      title_en=EXCLUDED.title_en,body_ru=EXCLUDED.body_ru,body_en=EXCLUDED.body_en,
      sites=EXCLUDED.sites,media_key=EXCLUDED.media_key,publish_at=EXCLUDED.publish_at;
 ELSIF p_action='unpublish' THEN
    DELETE FROM public.ravdic_cms_publications WHERE article_id=v_d.article_id;
 END IF;
 SELECT publish_at INTO v_pub_time FROM public.ravdic_cms_publications WHERE article_id=v_d.article_id;
 v_snapshot:=to_jsonb(v_d)||jsonb_build_object('published_at',v_pub_time);
 -- Actor comes from verified session; audit event contains only identifiers/metadata, not content.
 v_audit:=public.ravdic_write_audit_event(v_actor,'cms.'||p_action,'cms_article',v_d.article_id::text,
    'success',jsonb_build_object('revision',v_d.revision));
 IF v_audit IS NULL THEN RAISE EXCEPTION 'Audit failed'; END IF;
 INSERT INTO ravdic_cms_private.history(article_id,revision,action,actor_id,snapshot,audit_event_id)
 VALUES(v_d.article_id,v_d.revision,p_action,v_actor,v_snapshot,v_audit);
 RETURN jsonb_build_object('article_id',v_d.article_id,'revision',v_d.revision,'publish_at',v_pub_time);
END
$f$;

CREATE FUNCTION ravdic_cms_private.admin_read(p_article_id uuid,p_history boolean,p_limit integer,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$
DECLARE v_data jsonb;
BEGIN
 PERFORM ravdic_cms_private.assert_admin();
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 OR p_history IS NULL THEN
   RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023';
 END IF;
 IF p_history THEN
   IF p_article_id IS NULL THEN RAISE EXCEPTION 'Article required' USING ERRCODE='22023'; END IF;
   SELECT COALESCE(jsonb_agg(to_jsonb(h) ORDER BY h.occurred_at DESC,h.event_id DESC),'[]'::jsonb) INTO v_data
   FROM (SELECT * FROM ravdic_cms_private.history WHERE article_id=p_article_id
      ORDER BY occurred_at DESC,event_id DESC LIMIT p_limit OFFSET p_offset) h;
 ELSE
   SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.updated_at DESC,d.article_id DESC),'[]'::jsonb) INTO v_data
   FROM (SELECT d.*,p.publish_at,p.revision AS published_revision
       FROM ravdic_cms_private.drafts d LEFT JOIN public.ravdic_cms_publications p USING(article_id)
       WHERE p_article_id IS NULL OR d.article_id=p_article_id ORDER BY d.updated_at DESC,d.article_id DESC
       LIMIT p_limit OFFSET p_offset) d;
 END IF;
 RETURN v_data;
END
$f$;

-- Public API wrappers are SECURITY INVOKER; private implementations retain the gate.
CREATE FUNCTION public.ravdic_cms_change(p_action text,p_article_id uuid,p_expected_revision bigint,
 p_title_ru text DEFAULT NULL,p_title_en text DEFAULT NULL,p_body_ru text DEFAULT NULL,p_body_en text DEFAULT NULL,
 p_sites text[] DEFAULT NULL,p_media_key text DEFAULT NULL,p_publish_at timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_cms_private.change(p_action,p_article_id,p_expected_revision,p_title_ru,p_title_en,p_body_ru,p_body_en,p_sites,p_media_key,p_publish_at); $f$;
CREATE FUNCTION public.ravdic_cms_admin_read(p_article_id uuid DEFAULT NULL,p_history boolean DEFAULT false,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_cms_private.admin_read(p_article_id,p_history,p_limit,p_offset); $f$;
REVOKE ALL ON FUNCTION ravdic_cms_private.change(text,uuid,bigint,text,text,text,text,text[],text,timestamptz),
 ravdic_cms_private.admin_read(uuid,boolean,integer,integer),
 public.ravdic_cms_change(text,uuid,bigint,text,text,text,text,text[],text,timestamptz),
 public.ravdic_cms_admin_read(uuid,boolean,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION ravdic_cms_private.change(text,uuid,bigint,text,text,text,text,text[],text,timestamptz),
 ravdic_cms_private.admin_read(uuid,boolean,integer,integer),
 public.ravdic_cms_change(text,uuid,bigint,text,text,text,text,text[],text,timestamptz),
 public.ravdic_cms_admin_read(uuid,boolean,integer,integer) TO authenticated;
COMMIT;
