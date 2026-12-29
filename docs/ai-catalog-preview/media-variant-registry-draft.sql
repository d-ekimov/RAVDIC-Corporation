-- Rollback-only variant-aware administration. Existing text catalog stays unchanged.
BEGIN;
CREATE SCHEMA ravdic_ai_media_catalog_private;
REVOKE ALL ON SCHEMA ravdic_ai_media_catalog_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_ai_media_catalog_private.control(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),review_enabled boolean NOT NULL DEFAULT false);
INSERT INTO ravdic_ai_media_catalog_private.control DEFAULT VALUES;
CREATE TABLE ravdic_ai_media_catalog_private.modes(
 mode_key text PRIMARY KEY CHECK(mode_key~'^[a-z][a-z0-9._-]{1,119}$'),model_id text NOT NULL,category text NOT NULL CHECK(category IN('image','video','audio','research','search')),
 provider_key text NOT NULL,provider_slug text NOT NULL,default_name text NOT NULL,variant text NOT NULL,source_state text NOT NULL CHECK(source_state IN('pipeline_tested','metadata_only','unverified','provider_unavailable','voice_unverified','account_unit_unverified')),
 required_units text[] NOT NULL CHECK(array_position(required_units,NULL) IS NULL),contract jsonb NOT NULL CHECK(jsonb_typeof(contract)='object'),
 product_key text NOT NULL DEFAULT 'ai_studio' REFERENCES public.ravdic_products(product_key),
 -- Finance identity is per exact variant, not the shared provider slug.
 billing_identity text GENERATED ALWAYS AS ('variant:'||mode_key) STORED UNIQUE
);
CREATE TABLE ravdic_ai_media_catalog_private.settings(
 mode_key text PRIMARY KEY REFERENCES ravdic_ai_media_catalog_private.modes(mode_key),name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100 AND name!~'[<>]'),sort_order int NOT NULL CHECK(sort_order BETWEEN 0 AND 100000),
 state text NOT NULL DEFAULT 'disabled' CHECK(state IN('draft','disabled','configured','archived')),mobile_enabled boolean NOT NULL DEFAULT false,web_enabled boolean NOT NULL DEFAULT false,
 billing_service_id uuid UNIQUE REFERENCES public.ravdic_billing_services(service_id),revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(state='configured' OR (NOT mobile_enabled AND NOT web_enabled)),CHECK(state<>'configured' OR (billing_service_id IS NOT NULL AND (mobile_enabled OR web_enabled)))
);
-- Independently verified exact runtime parameters, billing units and current price versions.
-- No service/role writer or proof rows in this draft; known public arithmetic is NOT a proof.
CREATE TABLE ravdic_ai_media_catalog_private.proofs(
 proof_id uuid PRIMARY KEY,mode_key text NOT NULL REFERENCES ravdic_ai_media_catalog_private.modes(mode_key),service_id uuid NOT NULL REFERENCES public.ravdic_billing_services(service_id),contract_hash text NOT NULL CHECK(contract_hash~'^[0-9a-f]{64}$'),
 price_ids jsonb NOT NULL CHECK(jsonb_typeof(price_ids)='object'),evidence_hash text NOT NULL CHECK(evidence_hash~'^[0-9a-f]{64}$'),verified_at timestamptz NOT NULL,verified_until timestamptz NOT NULL CHECK(verified_until>verified_at)
);
ALTER TABLE ravdic_ai_media_catalog_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_media_catalog_private.modes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_media_catalog_private.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_media_catalog_private.proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_media_catalog_private FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO ravdic_ai_media_catalog_private.modes(mode_key,model_id,category,provider_key,provider_slug,default_name,variant,source_state,required_units,contract) VALUES
('recraft-v4-1.flash','recraft-v4-1','image','genapi','recraft-v4-1','Recraft V4.1','flash','pipeline_tested',ARRAY['image']::text[],'{"mode":"flash","width":1024,"height":1024,"outputCount":1}'::jsonb),
('recraft-v4-1.utility','recraft-v4-1','image','genapi','recraft-v4-1','Recraft V4.1','utility','metadata_only',ARRAY['image']::text[],'{"mode":"utility","parametersVerified":false}'::jsonb),
('recraft-v4-1.utility_pro','recraft-v4-1','image','genapi','recraft-v4-1','Recraft V4.1','utility_pro','metadata_only',ARRAY['image']::text[],'{"mode":"utility_pro","parametersVerified":false}'::jsonb),
('recraft-v4-1.image','recraft-v4-1','image','genapi','recraft-v4-1','Recraft V4.1','image','metadata_only',ARRAY['image']::text[],'{"mode":"image","parametersVerified":false}'::jsonb),
('recraft-v4-1.image_pro','recraft-v4-1','image','genapi','recraft-v4-1','Recraft V4.1','image_pro','metadata_only',ARRAY['image']::text[],'{"mode":"image_pro","parametersVerified":false}'::jsonb),
('recraft-v4-1.vector','recraft-v4-1','image','genapi','recraft-v4-1','Recraft V4.1','vector','metadata_only',ARRAY['image']::text[],'{"mode":"vector","parametersVerified":false}'::jsonb),
('recraft-v4-1.vector_pro','recraft-v4-1','image','genapi','recraft-v4-1','Recraft V4.1','vector_pro','metadata_only',ARRAY['image']::text[],'{"mode":"vector_pro","parametersVerified":false}'::jsonb),
('gemini-omni-flash-1-2.text.360p','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','text:360p','pipeline_tested',ARRAY['video_second']::text[],'{"mode":"text","resolution":"360p","durationMin":3,"durationMax":15}'::jsonb),
('gemini-omni-flash-1-2.text.720p','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','text:720p','metadata_only',ARRAY['video_second']::text[],'{"mode":"text","resolution":"720p","durationMin":3,"durationMax":15}'::jsonb),
('gemini-omni-flash-1-2.text.1080p','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','text:1080p','metadata_only',ARRAY['video_second']::text[],'{"mode":"text","resolution":"1080p","durationMin":3,"durationMax":15}'::jsonb),
('gemini-omni-flash-1-2.text.4k','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','text:4k','metadata_only',ARRAY['video_second']::text[],'{"mode":"text","resolution":"4k","durationMin":3,"durationMax":15}'::jsonb),
('gemini-omni-flash-1-2.image.360p','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','image:360p','pipeline_tested',ARRAY['video_second']::text[],'{"mode":"image","resolution":"360p","durationMin":3,"durationMax":15,"maxInputBytes":1048576,"inputFormats":["png","jpg","webp"]}'::jsonb),
('gemini-omni-flash-1-2.image.720p','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','image:720p','metadata_only',ARRAY['video_second']::text[],'{"mode":"image","resolution":"720p","durationMin":3,"durationMax":15,"maxInputBytes":1048576,"inputFormats":["png","jpg","webp"]}'::jsonb),
('gemini-omni-flash-1-2.image.1080p','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','image:1080p','metadata_only',ARRAY['video_second']::text[],'{"mode":"image","resolution":"1080p","durationMin":3,"durationMax":15,"maxInputBytes":1048576,"inputFormats":["png","jpg","webp"]}'::jsonb),
('gemini-omni-flash-1-2.image.4k','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','image:4k','metadata_only',ARRAY['video_second']::text[],'{"mode":"image","resolution":"4k","durationMin":3,"durationMax":15,"maxInputBytes":1048576,"inputFormats":["png","jpg","webp"]}'::jsonb),
('gemini-omni-flash-1-2.reference','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','reference','unverified',ARRAY[]::text[],'{"mode":"reference","parametersVerified":false}'::jsonb),
('gemini-omni-flash-1-2.edit','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','edit','unverified',ARRAY[]::text[],'{"mode":"edit","parametersVerified":false}'::jsonb),
('gemini-omni-flash-1-2.extend','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','extend','unverified',ARRAY[]::text[],'{"mode":"extend","parametersVerified":false}'::jsonb),
('gemini-omni-flash-1-2.upscale','gemini-omni-flash-1-2','video','genapi','gemini-omni-flash-1-2','Gemini Omni Flash 1.2','upscale','unverified',ARRAY[]::text[],'{"mode":"upscale","parametersVerified":false}'::jsonb),
('runway-gen-4-aleph.edit','runway-gen-4-aleph','video','genapi','runway-gen-4-aleph','Runway Gen-4 Aleph','gen4_aleph','provider_unavailable',ARRAY[]::text[],'{"mode":"edit","inputKind":"video","parametersVerified":false}'::jsonb),
('eleven-v4.turbo','eleven-v4','audio','genapi','eleven-v4','ElevenLabs Eleven v4','turbo','voice_unverified',ARRAY['character']::text[],'{"mode":"turbo","voiceCatalogVerified":false}'::jsonb),
('eleven-v4.standard','eleven-v4','audio','genapi','eleven-v4','ElevenLabs Eleven v4','standard','voice_unverified',ARRAY['character']::text[],'{"mode":"standard","voiceCatalogVerified":false}'::jsonb),
('gen-tts.tts','gen-tts','audio','genapi','gen-tts','GenAPI TTS','tts','pipeline_tested',ARRAY['character']::text[],'{"mode":"tts","maxCharacters":1500,"outputFormat":"mp3","speed":1,"voiceIds":["gen-tts-male","gen-tts-female"]}'::jsonb),
('tavily.search.basic','search','search','tavily','search','Tavily search','basic','account_unit_unverified',ARRAY[]::text[],'{"mode":"search","depth":"basic","creditUnitUnverified":true}'::jsonb),
('tavily.search.advanced','search','search','tavily','search','Tavily search','advanced','account_unit_unverified',ARRAY[]::text[],'{"mode":"search","depth":"advanced","creditUnitUnverified":true}'::jsonb),
('tavily.extract.basic','extract','search','tavily','extract','Tavily extract','basic','account_unit_unverified',ARRAY[]::text[],'{"mode":"extract","depth":"basic","creditUnitUnverified":true}'::jsonb),
('tavily.extract.advanced','extract','search','tavily','extract','Tavily extract','advanced','account_unit_unverified',ARRAY[]::text[],'{"mode":"extract","depth":"advanced","creditUnitUnverified":true}'::jsonb),
('ravdic.deep-research.composite','deep-research','research','ravdic','deep-research','Deep Research','composite','account_unit_unverified',ARRAY[]::text[],'{"mode":"composite","separateComponents":true}'::jsonb);
INSERT INTO ravdic_ai_media_catalog_private.settings(mode_key,name,sort_order) SELECT mode_key,default_name,row_number() OVER(ORDER BY category,model_id,mode_key) FROM ravdic_ai_media_catalog_private.modes;
CREATE FUNCTION ravdic_ai_media_catalog_private.immutable() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN RAISE EXCEPTION 'Reviewed mode registry and evidence are append-only' USING ERRCODE='42501';END $f$;
CREATE TRIGGER ai_media_mode_immutable BEFORE UPDATE OR DELETE ON ravdic_ai_media_catalog_private.modes FOR EACH ROW EXECUTE FUNCTION ravdic_ai_media_catalog_private.immutable();
CREATE TRIGGER ai_media_proof_immutable BEFORE UPDATE OR DELETE ON ravdic_ai_media_catalog_private.proofs FOR EACH ROW EXECUTE FUNCTION ravdic_ai_media_catalog_private.immutable();
CREATE FUNCTION ravdic_ai_media_catalog_private.enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT coalesce((SELECT review_enabled FROM ravdic_ai_media_catalog_private.control WHERE singleton),false)
$f$;
CREATE FUNCTION ravdic_ai_media_catalog_private.service_matches(m ravdic_ai_media_catalog_private.modes,p_service uuid,p_active boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM public.ravdic_billing_services s WHERE s.service_id=p_service AND s.product_key=m.product_key AND s.provider_key=m.provider_key AND s.model_key=m.billing_identity AND s.service_key=m.billing_identity AND (NOT p_active OR s.is_enabled))
$f$;
CREATE FUNCTION ravdic_ai_media_catalog_private.current_prices(p_service uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT coalesce(jsonb_object_agg(unit_key,price_id),'{}'::jsonb) FROM (SELECT DISTINCT ON(unit_key) unit_key,price_id FROM public.ravdic_service_prices WHERE service_id=p_service AND currency_code='RUB' AND effective_from<=statement_timestamp() ORDER BY unit_key,effective_from DESC,version_no DESC) s
$f$;
CREATE FUNCTION ravdic_ai_media_catalog_private.contract_hash(m ravdic_ai_media_catalog_private.modes) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT encode(sha256(convert_to(jsonb_build_object('modeKey',m.mode_key,'provider',m.provider_key,'slug',m.provider_slug,'variant',m.variant,'contract',m.contract,'billingIdentity',m.billing_identity,'units',m.required_units)::text,'UTF8')),'hex')
$f$;
CREATE FUNCTION ravdic_ai_media_catalog_private.proven(m ravdic_ai_media_catalog_private.modes,p_service uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE p ravdic_ai_media_catalog_private.proofs%ROWTYPE;BEGIN
 IF m.source_state='provider_unavailable' OR cardinality(m.required_units)=0 OR NOT ravdic_ai_media_catalog_private.service_matches(m,p_service,true) OR NOT EXISTS(SELECT 1 FROM public.ravdic_currencies WHERE currency_code='RUB' AND is_enabled AND spending_enabled) THEN RETURN false;END IF;
 SELECT * INTO p FROM ravdic_ai_media_catalog_private.proofs WHERE mode_key=m.mode_key AND service_id=p_service ORDER BY verified_at DESC,proof_id DESC LIMIT 1;
 RETURN coalesce(p.contract_hash=ravdic_ai_media_catalog_private.contract_hash(m) AND p.verified_at<=statement_timestamp() AND p.verified_until>statement_timestamp() AND p.price_ids=ravdic_ai_media_catalog_private.current_prices(p_service)
 AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p.price_ids) k)=(SELECT array_agg(k ORDER BY k) FROM unnest(m.required_units) k),false);
END $f$;
CREATE FUNCTION ravdic_ai_media_catalog_private.snapshot(s ravdic_ai_media_catalog_private.settings) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT jsonb_build_object('modeKey',s.mode_key,'name',s.name,'sortOrder',s.sort_order,'state',s.state,'mobileEnabled',s.mobile_enabled,'webEnabled',s.web_enabled,'billingServiceId',s.billing_service_id,'revision',s.revision)
$f$;
CREATE FUNCTION ravdic_ai_media_catalog_private.read_modes() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 IF NOT ravdic_ai_media_catalog_private.enabled() THEN RETURN jsonb_build_object('version',1,'reviewEnabled',false,'runtimeEnabled',false,'rows','[]'::jsonb);END IF;
 RETURN jsonb_build_object('version',1,'reviewEnabled',true,'runtimeEnabled',false,'rows',coalesce((SELECT jsonb_agg(ravdic_ai_media_catalog_private.snapshot(s)||jsonb_build_object('modelId',m.model_id,'category',m.category,'provider',m.provider_key,'providerSlug',m.provider_slug,'variant',m.variant,'sourceState',m.source_state,'billingIdentity',m.billing_identity,'requiredUnits',m.required_units,'contract',m.contract,'bindingValid',ravdic_ai_media_catalog_private.service_matches(m,s.billing_service_id,false),'priceProofValid',ravdic_ai_media_catalog_private.proven(m,s.billing_service_id)) ORDER BY s.sort_order,m.mode_key) FROM ravdic_ai_media_catalog_private.settings s JOIN ravdic_ai_media_catalog_private.modes m USING(mode_key)),'[]'::jsonb));
END $f$;
CREATE FUNCTION ravdic_ai_media_catalog_private.read_services(p_mode text,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE m ravdic_ai_media_catalog_private.modes%ROWTYPE;o ravdic_ai_media_catalog_private.settings%ROWTYPE;rows jsonb;BEGIN
 PERFORM ravdic_ai_catalog_private.assert_access('finance.pricing_manage');PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 IF NOT ravdic_ai_media_catalog_private.enabled() THEN RETURN jsonb_build_object('state','disabled','rows','[]'::jsonb);END IF;
 SELECT * INTO o FROM ravdic_ai_media_catalog_private.settings WHERE mode_key=p_mode;
 IF NOT FOUND OR o.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'Catalog changed; reload' USING ERRCODE='40001';END IF;
 SELECT * INTO m FROM ravdic_ai_media_catalog_private.modes WHERE mode_key=p_mode;
 IF cardinality(m.required_units)=0 OR m.source_state='provider_unavailable' OR o.state NOT IN('draft','disabled') THEN RETURN jsonb_build_object('state','unavailable','rows','[]'::jsonb);END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('serviceId',s.service_id,'enabled',s.is_enabled) ORDER BY s.service_id),'[]'::jsonb) INTO rows FROM public.ravdic_billing_services s WHERE ravdic_ai_media_catalog_private.service_matches(m,s.service_id,false);
 RETURN jsonb_build_object('state','ok','modeKey',p_mode,'revision',p_revision,'rows',rows);
END $f$;

CREATE FUNCTION ravdic_ai_media_catalog_private.bind_service(p_mode text,p_revision bigint,p_service uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;m ravdic_ai_media_catalog_private.modes%ROWTYPE;o ravdic_ai_media_catalog_private.settings%ROWTYPE;n ravdic_ai_media_catalog_private.settings%ROWTYPE;BEGIN
 a:=ravdic_ai_catalog_private.lock_access('finance.pricing_manage');PERFORM ravdic_ai_catalog_private.lock_access('ai_catalog.read');
 IF NOT ravdic_ai_media_catalog_private.enabled() THEN RAISE EXCEPTION 'Media review disabled' USING ERRCODE='42501';END IF;
 SELECT * INTO o FROM ravdic_ai_media_catalog_private.settings WHERE mode_key=p_mode FOR UPDATE;
 IF NOT FOUND OR o.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'Catalog changed; reload' USING ERRCODE='40001';END IF;
 SELECT * INTO m FROM ravdic_ai_media_catalog_private.modes WHERE mode_key=p_mode;
 IF o.state NOT IN('draft','disabled') OR p_service IS NOT NULL AND (cardinality(m.required_units)=0 OR m.source_state='provider_unavailable' OR NOT ravdic_ai_media_catalog_private.service_matches(m,p_service,false)) THEN RAISE EXCEPTION 'Exact variant service required' USING ERRCODE='22023';END IF;
 IF o.billing_service_id IS NOT DISTINCT FROM p_service THEN RETURN false;END IF;
 UPDATE ravdic_ai_media_catalog_private.settings SET billing_service_id=p_service,revision=revision+1,updated_at=clock_timestamp() WHERE mode_key=p_mode RETURNING * INTO n;
 IF public.ravdic_write_audit_event(a,'ai_catalog.media_mode_bind','ai_media_mode',p_mode,'success',jsonb_build_object('before',ravdic_ai_media_catalog_private.snapshot(o),'after',ravdic_ai_media_catalog_private.snapshot(n))) IS NULL THEN RAISE EXCEPTION 'Audit failed';END IF;RETURN true;
END $f$;
CREATE FUNCTION ravdic_ai_media_catalog_private.update_mode(p_mode text,p_revision bigint,p_name text,p_order int,p_state text,p_mobile boolean,p_web boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;m ravdic_ai_media_catalog_private.modes%ROWTYPE;o ravdic_ai_media_catalog_private.settings%ROWTYPE;n ravdic_ai_media_catalog_private.settings%ROWTYPE;BEGIN
 a:=ravdic_ai_catalog_private.lock_access('ai_catalog.manage');PERFORM ravdic_ai_catalog_private.lock_access('ai_catalog.read');
 IF NOT ravdic_ai_media_catalog_private.enabled() THEN RAISE EXCEPTION 'Media review disabled' USING ERRCODE='42501';END IF;
 IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 100 OR p_name~'[<>]' OR p_order IS NULL OR p_order NOT BETWEEN 0 AND 100000 OR p_state IS NULL OR p_state NOT IN('draft','disabled','configured','archived') OR p_mobile IS NULL OR p_web IS NULL OR p_state<>'configured' AND (p_mobile OR p_web) THEN RAISE EXCEPTION 'Invalid mode change' USING ERRCODE='22023';END IF;
 SELECT * INTO o FROM ravdic_ai_media_catalog_private.settings WHERE mode_key=p_mode FOR UPDATE;
 IF NOT FOUND OR o.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'Catalog changed; reload' USING ERRCODE='40001';END IF;
 SELECT * INTO m FROM ravdic_ai_media_catalog_private.modes WHERE mode_key=p_mode;
 IF p_state='configured' AND (NOT(p_mobile OR p_web) OR NOT ravdic_ai_media_catalog_private.proven(m,o.billing_service_id)) THEN RAISE EXCEPTION 'Verified variant, receipt and tariff required' USING ERRCODE='22023';END IF;
 IF (o.name,o.sort_order,o.state,o.mobile_enabled,o.web_enabled) IS NOT DISTINCT FROM (btrim(p_name),p_order,p_state,p_mobile,p_web) THEN RETURN false;END IF;
 UPDATE ravdic_ai_media_catalog_private.settings SET name=btrim(p_name),sort_order=p_order,state=p_state,mobile_enabled=p_mobile,web_enabled=p_web,revision=revision+1,updated_at=clock_timestamp() WHERE mode_key=p_mode RETURNING * INTO n;
 IF public.ravdic_write_audit_event(a,'ai_catalog.media_mode_update','ai_media_mode',p_mode,'success',jsonb_build_object('before',ravdic_ai_media_catalog_private.snapshot(o),'after',ravdic_ai_media_catalog_private.snapshot(n))) IS NULL THEN RAISE EXCEPTION 'Audit failed';END IF;RETURN true;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_media_catalog_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.ravdic_ai_media_catalog_read_v1() RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $f$ SELECT ravdic_ai_media_catalog_private.read_modes() $f$;
CREATE FUNCTION public.ravdic_ai_media_catalog_services_v1(p_mode text,p_revision bigint) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $f$ SELECT ravdic_ai_media_catalog_private.read_services(p_mode,p_revision) $f$;
CREATE FUNCTION public.ravdic_ai_media_catalog_bind_v1(p_mode text,p_revision bigint,p_service uuid) RETURNS boolean LANGUAGE sql SET search_path='' AS $f$ SELECT ravdic_ai_media_catalog_private.bind_service(p_mode,p_revision,p_service) $f$;
CREATE FUNCTION public.ravdic_ai_media_catalog_update_v1(p_mode text,p_revision bigint,p_name text,p_order int,p_state text,p_mobile boolean,p_web boolean) RETURNS boolean LANGUAGE sql SET search_path='' AS $f$ SELECT ravdic_ai_media_catalog_private.update_mode(p_mode,p_revision,p_name,p_order,p_state,p_mobile,p_web) $f$;
REVOKE ALL ON FUNCTION public.ravdic_ai_media_catalog_read_v1(),public.ravdic_ai_media_catalog_services_v1(text,bigint),public.ravdic_ai_media_catalog_bind_v1(text,bigint,uuid),public.ravdic_ai_media_catalog_update_v1(text,bigint,text,int,text,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
-- Future exact UI review only; no grants, no finance services, no provider routes or activation.
ROLLBACK;
