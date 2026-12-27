BEGIN;
DO $pre$
BEGIN
 IF EXISTS(SELECT 1 FROM storage.buckets WHERE id='ravdic-cms-media') OR to_regprocedure('ravdic_cms_private.valid_media(text)') IS NOT NULL OR md5(pg_get_functiondef('ravdic_cms_private.change(text,uuid,bigint,text,text,text,text,text[],text,timestamptz)'::regprocedure))<>'c2e7d76431e1b58bf5c13f3452fa5b41' THEN RAISE EXCEPTION 'CMS media preflight drift'; END IF;
END $pre$;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('ravdic-cms-media','ravdic-cms-media',false,5242880,ARRAY['image/jpeg','image/png','image/webp']);
CREATE POLICY ravdic_cms_media_upload ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='ravdic-cms-media' AND storage.allow_only_operation('storage.object.upload') AND auth.uid() IS NOT NULL AND auth.jwt()->>'aal'='aal2' AND public.ravdic_has_permission('news.publish') AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$' AND split_part(name,'/',1)=auth.uid()::text);
CREATE POLICY ravdic_cms_media_staff_download ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='ravdic-cms-media' AND storage.allow_only_operation('storage.object.get_authenticated') AND auth.uid() IS NOT NULL AND auth.jwt()->>'aal'='aal2' AND public.ravdic_has_permission('news.publish'));
CREATE POLICY ravdic_cms_media_published_download ON storage.objects FOR SELECT TO anon,authenticated
USING (bucket_id='ravdic-cms-media' AND storage.allow_only_operation('storage.object.get_authenticated') AND EXISTS(SELECT 1 FROM public.ravdic_cms_publications p WHERE p.media_key=storage.objects.name AND p.publish_at<=now()));
ALTER TABLE ravdic_cms_private.drafts DROP CONSTRAINT drafts_media_key_check, ADD CONSTRAINT drafts_media_key_check CHECK (media_key IS NULL OR media_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$');
ALTER TABLE public.ravdic_cms_publications DROP CONSTRAINT ravdic_cms_publications_media_key_check, ADD CONSTRAINT ravdic_cms_publications_media_key_check CHECK (media_key IS NULL OR media_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$');
CREATE INDEX ravdic_cms_publications_media_idx ON public.ravdic_cms_publications(media_key) WHERE media_key IS NOT NULL;
CREATE FUNCTION ravdic_cms_private.valid_media(p_media_key text) RETURNS boolean LANGUAGE sql STABLE SET search_path=''
AS $f$ SELECT p_media_key IS NULL OR (p_media_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$' AND EXISTS(
 SELECT 1 FROM storage.objects o WHERE o.bucket_id='ravdic-cms-media' AND o.name=p_media_key
 AND (o.metadata->>'mimetype')=CASE split_part(p_media_key,'.',2) WHEN 'jpg' THEN 'image/jpeg' WHEN 'png' THEN 'image/png' WHEN 'webp' THEN 'image/webp' END
 AND CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,7}$' THEN (o.metadata->>'size')::integer BETWEEN 1 AND 5242880 ELSE false END
 )) $f$;
REVOKE ALL ON FUNCTION ravdic_cms_private.valid_media(text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION ravdic_cms_private.change(p_action text, p_article_id uuid, p_expected_revision bigint, p_title_ru text, p_title_en text, p_body_ru text, p_body_en text, p_sites text[], p_media_key text, p_publish_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_actor uuid; v_d ravdic_cms_private.drafts%ROWTYPE; v_snapshot jsonb;
 v_audit uuid; v_pub_time timestamptz;
BEGIN
 v_actor:=ravdic_cms_private.assert_admin();
 IF p_action IS NULL OR p_action NOT IN ('save_draft','publish','unpublish') THEN
   RAISE EXCEPTION 'Invalid CMS action' USING ERRCODE='22023';
 END IF;
 IF p_action='save_draft' THEN
   IF p_media_key IS DISTINCT FROM 'remove' AND ravdic_cms_private.valid_media(p_media_key) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid CMS media' USING ERRCODE='22023'; END IF;
 ELSIF p_media_key IS NOT NULL THEN RAISE EXCEPTION 'Media may only be changed when saving a draft' USING ERRCODE='22023'; END IF;
 IF p_article_id IS NULL THEN
   IF p_action <> 'save_draft' OR p_expected_revision IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'Invalid new draft' USING ERRCODE='22023';
   END IF;
   INSERT INTO ravdic_cms_private.drafts(revision,title_ru,title_en,body_ru,body_en,sites,media_key)
   VALUES(1,p_title_ru,p_title_en,p_body_ru,p_body_en,p_sites,NULLIF(p_media_key,'remove')) RETURNING * INTO v_d;
 ELSE
   SELECT * INTO v_d FROM ravdic_cms_private.drafts WHERE article_id=p_article_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='22023'; END IF;
   IF p_expected_revision IS DISTINCT FROM v_d.revision THEN
      RAISE EXCEPTION 'Revision changed, reload draft' USING ERRCODE='40001';
   END IF;
   IF p_action='save_draft' THEN
      UPDATE ravdic_cms_private.drafts SET revision=revision+1,title_ru=p_title_ru,title_en=p_title_en,
       body_ru=p_body_ru,body_en=p_body_en,sites=p_sites,media_key=CASE WHEN p_media_key='remove' THEN NULL WHEN p_media_key IS NULL THEN v_d.media_key ELSE p_media_key END,updated_at=now()
      WHERE article_id=p_article_id RETURNING * INTO v_d;
   ELSE
      -- Every action consumes the optimistic revision; duplicate publish/unpublish requests fail.
      UPDATE ravdic_cms_private.drafts SET revision=revision+1,updated_at=now()
      WHERE article_id=p_article_id RETURNING * INTO v_d;
   END IF;
 END IF;
 IF p_action='publish' THEN
    IF ravdic_cms_private.valid_media(v_d.media_key) IS NOT TRUE THEN RAISE EXCEPTION 'CMS media unavailable' USING ERRCODE='22023'; END IF;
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
$function$;
COMMIT;
