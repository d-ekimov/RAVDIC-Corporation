-- PREVIEW ONLY. Not an applied migration. Never point the fixture at hosted Supabase.
BEGIN;
CREATE SCHEMA ravdic_ai_catalog_private;
REVOKE ALL ON SCHEMA ravdic_ai_catalog_private FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE ravdic_ai_catalog_private.routes (
  route_key text PRIMARY KEY CHECK (route_key ~ '^[a-z][a-z0-9.-]{1,99}$'),
  product_key text NOT NULL REFERENCES public.ravdic_products(product_key) ON DELETE RESTRICT,
  model_id text NOT NULL CHECK (model_id ~ '^[a-z][a-z0-9-]{1,79}$'),
  family_key text NOT NULL CHECK (family_key IN ('openai','deepseek','gemini','grok','other')),
  category text NOT NULL CHECK(category IN ('text','image','video','audio','research','search')),
  provider_key text NOT NULL CHECK(provider_key ~ '^[a-z][a-z0-9_-]{1,79}$'),
  provider_model_key text NOT NULL CHECK(provider_model_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$'),
  default_name text NOT NULL CHECK(char_length(default_name) BETWEEN 1 AND 100),
  context_tokens integer CHECK(context_tokens>0),
  max_output_tokens integer CHECK(max_output_tokens>0),
  required_units text[] NOT NULL CHECK(cardinality(required_units)>0 AND array_position(required_units,NULL) IS NULL),
  UNIQUE(product_key,model_id,route_key)
);
CREATE TABLE ravdic_ai_catalog_private.models (
  product_key text NOT NULL REFERENCES public.ravdic_products(product_key) ON DELETE RESTRICT,
  model_id text NOT NULL,
  route_key text NOT NULL,
  name text NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 100 AND name !~ '[<>]'),
  description_ru text NOT NULL DEFAULT '' CHECK(char_length(description_ru)<=2000 AND description_ru !~ '[<>]'),
  description_en text NOT NULL DEFAULT '' CHECK(char_length(description_en)<=2000 AND description_en !~ '[<>]'),
  sort_order integer NOT NULL DEFAULT 0 CHECK(sort_order BETWEEN 0 AND 100000),
  state text NOT NULL DEFAULT 'disabled' CHECK(state IN ('draft','disabled','configured','archived')),
  mobile_enabled boolean NOT NULL DEFAULT false,
  web_enabled boolean NOT NULL DEFAULT false,
  billing_service_id uuid UNIQUE REFERENCES public.ravdic_billing_services(service_id) ON DELETE RESTRICT,
  revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(product_key,model_id),
  FOREIGN KEY(product_key,model_id,route_key) REFERENCES ravdic_ai_catalog_private.routes(product_key,model_id,route_key) ON DELETE RESTRICT,
  CHECK(state='configured' OR (mobile_enabled=false AND web_enabled=false)),
  CHECK(state<>'configured' OR (billing_service_id IS NOT NULL AND (mobile_enabled OR web_enabled)))
);
CREATE INDEX ravdic_ai_catalog_order_idx ON ravdic_ai_catalog_private.models(product_key,state,sort_order,model_id);
ALTER TABLE ravdic_ai_catalog_private.routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_catalog_private.models ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_catalog_private FROM PUBLIC, anon, authenticated, service_role;

-- Registry identity is versioned by a reviewed code/migration allowlist only; no admin RPC writes routes.
-- Exact 15 route candidates mirror AI_Studio3.0 43c7b3c6e1aba2cf5a55a33f55287793e338744a / deployed GenAPI v29, including actual request slugs.
-- No alias/native pricing equivalence assumed; no entitlement, pricing, or runtime enablement. Retired IDs are not admitted.
INSERT INTO ravdic_ai_catalog_private.routes(route_key,product_key,model_id,family_key,category,provider_key,provider_model_key,default_name,context_tokens,max_output_tokens,required_units) VALUES
(('gpt-6-sol.genapi-v1','ai_studio','gpt-6-sol','openai','text','genapi','gpt-6-sol','GPT-6 Sol',1050000,128000,ARRAY['input_token','output_token']::text[]),
('gpt-5-6-sol.genapi-v1','ai_studio','gpt-5-6-sol','openai','text','genapi','gpt-5-6-sol','GPT-5.6 Sol',1000000,128000,ARRAY['input_token','output_token']::text[]),
('gpt-5-6-luna.genapi-v1','ai_studio','gpt-5-6-luna','openai','text','genapi','gpt-5-6-luna','GPT-5.6 Luna',1000000,128000,ARRAY['input_token','output_token']::text[]),
('gpt-5-6-terra.genapi-v1','ai_studio','gpt-5-6-terra','openai','text','genapi','gpt-5-6-terra','GPT-5.6 Terra',1000000,128000,ARRAY['input_token','output_token']::text[]),
('gpt-4-1-mini.genapi-v1','ai_studio','gpt-4-1-mini','openai','text','genapi','gpt-4.1-mini','GPT-4.1 mini',1050000,4096,ARRAY['input_token','output_token']::text[]),
('deepseek-v4-1-flash.genapi-v1','ai_studio','deepseek-v4-1-flash','deepseek','text','genapi','deepseek-v4-1-flash','DeepSeek V4.1 Flash',1048576,384000,ARRAY['input_token','output_token']::text[]),
('deepseek-v3-2.genapi-v1','ai_studio','deepseek-v3-2','deepseek','text','genapi','deepseek-chat','DeepSeek V3.2',128000,8000,ARRAY['input_token','output_token']::text[]),
('deepseek-v3.genapi-v1','ai_studio','deepseek-v3','deepseek','text','genapi','deepseek-v3','DeepSeek V3',64000,16000,ARRAY['input_token','output_token']::text[]),
('gemini-3-7-flash.genapi-v1','ai_studio','gemini-3-7-flash','gemini','text','genapi','gemini-3-7-flash','Gemini 3.7 Flash',1000000,65000,ARRAY['input_token','output_token']::text[]),
('gemini-3-8-flash.genapi-v1','ai_studio','gemini-3-8-flash','gemini','text','genapi','gemini-3-8-flash','Gemini 3.8 Flash',1000000,65000,ARRAY['input_token','output_token']::text[]),
('gemini-2-5-flash-lite.genapi-v1','ai_studio','gemini-2-5-flash-lite','gemini','text','genapi','gemini-2-5-flash-lite','Gemini 2.5 Flash-Lite',1048576,8192,ARRAY['input_token','output_token']::text[]),
('grok-4-7.genapi-v1','ai_studio','grok-4-7','grok','text','genapi','grok-4-7','Grok 4.7',500000,500000,ARRAY['input_token','output_token']::text[]),
('grok-4-6.genapi-v1','ai_studio','grok-4-6','grok','text','genapi','grok-4-6','Grok 4.6',500000,128000,ARRAY['input_token','output_token']::text[]),
('grok-4.genapi-v1','ai_studio','grok-4','grok','text','genapi','grok-4','Grok 4',131072,null,ARRAY['input_token','output_token']::text[]),
('grok-4-3.genapi-v1','ai_studio','grok-4-3','grok','text','genapi','grok-4-3','Grok 4.3',1000000,500000,ARRAY['input_token','output_token']::text[]);
INSERT INTO ravdic_ai_catalog_private.models(product_key,model_id,route_key,name,sort_order)
SELECT product_key,model_id,route_key,default_name, array_position(ARRAY['gpt-6-sol','gpt-5-6-sol','gpt-5-6-luna','gpt-5-6-terra','gpt-4-1-mini','deepseek-v4-1-flash','deepseek-v3-2','deepseek-v3','gemini-3-7-flash','gemini-3-8-flash','gemini-2-5-flash-lite','grok-4-7','grok-4-6','grok-4','grok-4-3']::text[],model_id)
FROM ravdic_ai_catalog_private.routes;
INSERT INTO public.ravdic_permissions(permission_key,name_ru,name_en,category) VALUES
 ('ai_catalog.read','Каталог ИИ: просмотр','AI catalog read','ai_catalog'),
 ('ai_catalog.manage','Каталог ИИ: управление','AI catalog manage','ai_catalog');
INSERT INTO public.ravdic_role_permissions(role_key,permission_key)
VALUES ('owner','ai_catalog.read'),('owner','ai_catalog.manage');

CREATE FUNCTION ravdic_ai_catalog_private.assert_access(p_permission text) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=''
AS $f$
DECLARE a uuid:=auth.uid();
BEGIN
 IF a IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2' OR (auth.jwt()->>'client_id') IS NOT NULL
 OR public.ravdic_has_permission(p_permission) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN a;
END $f$;
CREATE FUNCTION ravdic_ai_catalog_private.service_matches(p_service uuid,p_product text,p_provider text,p_model text,p_require_active boolean,p_units text[])
RETURNS boolean LANGUAGE sql STABLE SET search_path=''
AS $f$
 SELECT EXISTS(SELECT 1 FROM public.ravdic_billing_services s
 JOIN public.ravdic_products p ON p.product_key=s.product_key
 WHERE s.service_id=p_service AND s.product_key=p_product AND s.provider_key=p_provider AND s.model_key=p_model
 AND p.status<>'archived'
 AND (NOT p_require_active OR (s.is_enabled AND NOT EXISTS(
   SELECT 1 FROM unnest(p_units) AS required(unit_key)
   WHERE NOT EXISTS(SELECT 1 FROM public.ravdic_service_prices sp WHERE sp.service_id=s.service_id
       AND sp.currency_code='RUB' AND sp.unit_key=required.unit_key AND sp.effective_from<=statement_timestamp())
 ))))
$f$;
CREATE FUNCTION ravdic_ai_catalog_private.audit(p_actor uuid,p_action text,p_target text,p_old jsonb,p_new jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=''
AS $f$
BEGIN
 IF public.ravdic_write_audit_event(p_actor,p_action,'ai_catalog_model',p_target,'success',
 jsonb_build_object('before',p_old,'after',p_new)) IS NULL THEN RAISE EXCEPTION 'Audit write failed'; END IF;
END $f$;
CREATE FUNCTION ravdic_ai_catalog_private.snapshot(p ravdic_ai_catalog_private.models)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=''
AS $f$
 SELECT jsonb_build_object('name',p.name,'descriptionRu',p.description_ru,'descriptionEn',p.description_en,
 'routeKey',p.route_key,'sortOrder',p.sort_order,'state',p.state,'mobileEnabled',p.mobile_enabled,
 'webEnabled',p.web_enabled,'billingServiceId',p.billing_service_id,'revision',p.revision)
$f$;
CREATE FUNCTION ravdic_ai_catalog_private.admin_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
BEGIN
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 RETURN jsonb_build_object('catalogVersion',1,'runtimeEnabled',false,'models',
 COALESCE((SELECT jsonb_agg(ravdic_ai_catalog_private.snapshot(m) ||
  jsonb_build_object('id',m.model_id,'product',m.product_key,'family',r.family_key,'category',r.category,
  'contextTokens',r.context_tokens,'maxOutputTokens',r.max_output_tokens,
  'billingBindingValid',ravdic_ai_catalog_private.service_matches(m.billing_service_id,m.product_key,r.provider_key,r.provider_model_key,false,r.required_units))
  ORDER BY m.sort_order,m.model_id)
  FROM ravdic_ai_catalog_private.models m JOIN ravdic_ai_catalog_private.routes r ON r.route_key=m.route_key),'[]'::jsonb),
 'routeChoices',COALESCE((SELECT jsonb_agg(jsonb_build_object('routeKey',r.route_key,'id',r.model_id,
  'product',r.product_key,'family',r.family_key,'category',r.category) ORDER BY r.route_key)
 FROM ravdic_ai_catalog_private.routes r),'[]'::jsonb));
END $f$;
CREATE FUNCTION ravdic_ai_catalog_private.admin_create(p_route text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a uuid; r ravdic_ai_catalog_private.routes%ROWTYPE; m ravdic_ai_catalog_private.models%ROWTYPE;
BEGIN
 a:=ravdic_ai_catalog_private.assert_access('ai_catalog.manage');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 SELECT * INTO r FROM ravdic_ai_catalog_private.routes WHERE route_key=p_route;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unregistered route' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ravdic_products p WHERE p.product_key=r.product_key AND p.status<>'archived') THEN
 RAISE EXCEPTION 'Product unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO ravdic_ai_catalog_private.models(product_key,model_id,route_key,name)
 VALUES(r.product_key,r.model_id,r.route_key,r.default_name) RETURNING * INTO m;
 PERFORM ravdic_ai_catalog_private.audit(a,'ai_catalog.model_create',m.product_key||':'||m.model_id,NULL,ravdic_ai_catalog_private.snapshot(m));
 RETURN m.model_id;
END $f$;
CREATE FUNCTION ravdic_ai_catalog_private.admin_update(p_product text,p_model text,p_expected_revision bigint,p_route text,p_name text,
 p_description_ru text,p_description_en text,p_order integer,p_state text,p_mobile boolean,p_web boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a uuid; old_m ravdic_ai_catalog_private.models%ROWTYPE; new_m ravdic_ai_catalog_private.models%ROWTYPE; r ravdic_ai_catalog_private.routes%ROWTYPE; binding uuid;
BEGIN
 a:=ravdic_ai_catalog_private.assert_access('ai_catalog.manage');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 IF p_expected_revision IS NULL OR p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 100 OR p_name ~ '[<>]'
 OR p_description_ru IS NULL OR p_description_en IS NULL OR char_length(p_description_ru)>2000 OR char_length(p_description_en)>2000
 OR p_description_ru ~ '[<>]' OR p_description_en ~ '[<>]' OR p_order IS NULL OR p_order NOT BETWEEN 0 AND 100000
 OR p_state IS NULL OR p_state NOT IN ('draft','disabled','configured','archived') OR p_mobile IS NULL OR p_web IS NULL
 OR (p_state<>'configured' AND (p_mobile OR p_web))
 THEN RAISE EXCEPTION 'Invalid model change' USING ERRCODE='22023'; END IF;
 SELECT * INTO old_m FROM ravdic_ai_catalog_private.models WHERE product_key=p_product AND model_id=p_model FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Model not found' USING ERRCODE='22023'; END IF;
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.manage');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 IF old_m.revision<>p_expected_revision THEN RAISE EXCEPTION 'Catalog changed; reload' USING ERRCODE='40001'; END IF;
 SELECT * INTO r FROM ravdic_ai_catalog_private.routes WHERE route_key=p_route AND product_key=p_product AND model_id=p_model;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unregistered model route' USING ERRCODE='22023'; END IF;
 binding:=old_m.billing_service_id;
 IF p_route<>old_m.route_key THEN
   IF p_state<>'disabled' OR p_mobile OR p_web THEN RAISE EXCEPTION 'Disable model before route change' USING ERRCODE='22023'; END IF;
   binding:=NULL;
 END IF;
 IF p_state='configured' AND (NOT (p_mobile OR p_web) OR NOT ravdic_ai_catalog_private.service_matches(binding,p_product,r.provider_key,r.provider_model_key,true,r.required_units))
 THEN RAISE EXCEPTION 'Verified kernel service and current unit prices required' USING ERRCODE='22023'; END IF;
 IF (old_m.route_key,old_m.name,old_m.description_ru,old_m.description_en,old_m.sort_order,old_m.state,old_m.mobile_enabled,old_m.web_enabled,old_m.billing_service_id)
 IS NOT DISTINCT FROM (p_route,btrim(p_name),p_description_ru,p_description_en,p_order,p_state,p_mobile,p_web,binding) THEN RETURN false; END IF;
 UPDATE ravdic_ai_catalog_private.models SET route_key=p_route,name=btrim(p_name),description_ru=p_description_ru,description_en=p_description_en,
 sort_order=p_order,state=p_state,mobile_enabled=p_mobile,web_enabled=p_web,billing_service_id=binding,revision=revision+1,updated_at=clock_timestamp()
 WHERE product_key=p_product AND model_id=p_model RETURNING * INTO new_m;
 PERFORM ravdic_ai_catalog_private.audit(a,'ai_catalog.model_update',p_product||':'||p_model,
 ravdic_ai_catalog_private.snapshot(old_m),ravdic_ai_catalog_private.snapshot(new_m));
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_ai_catalog_private.finance_bind(p_product text,p_model text,p_expected_revision bigint,p_service uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a uuid; old_m ravdic_ai_catalog_private.models%ROWTYPE; new_m ravdic_ai_catalog_private.models%ROWTYPE; r ravdic_ai_catalog_private.routes%ROWTYPE;
BEGIN
 a:=ravdic_ai_catalog_private.assert_access('finance.pricing_manage');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 SELECT * INTO old_m FROM ravdic_ai_catalog_private.models WHERE product_key=p_product AND model_id=p_model FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Model not found' USING ERRCODE='22023'; END IF;
 PERFORM ravdic_ai_catalog_private.assert_access('finance.pricing_manage');
 IF p_expected_revision IS DISTINCT FROM old_m.revision THEN RAISE EXCEPTION 'Catalog changed; reload' USING ERRCODE='40001'; END IF;
 IF old_m.state NOT IN ('draft','disabled') THEN RAISE EXCEPTION 'Disable model before binding' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM ravdic_ai_catalog_private.routes WHERE route_key=old_m.route_key;
 IF p_service IS NOT NULL AND NOT ravdic_ai_catalog_private.service_matches(p_service,p_product,r.provider_key,r.provider_model_key,false,r.required_units)
 THEN RAISE EXCEPTION 'Billing service identity mismatch' USING ERRCODE='22023'; END IF;
 IF old_m.billing_service_id IS NOT DISTINCT FROM p_service THEN RETURN false; END IF;
 UPDATE ravdic_ai_catalog_private.models SET billing_service_id=p_service,revision=revision+1,updated_at=clock_timestamp()
 WHERE product_key=p_product AND model_id=p_model RETURNING * INTO new_m;
 PERFORM ravdic_ai_catalog_private.audit(a,'ai_catalog.billing_service_bind',p_product||':'||p_model,
 ravdic_ai_catalog_private.snapshot(old_m),ravdic_ai_catalog_private.snapshot(new_m));
 RETURN true;
END $f$;

-- Internal DTO fixture only. It cannot grant dispatch, return provider keys, route keys or price guesses.
CREATE FUNCTION ravdic_ai_catalog_private.preview_catalog(p_product text,p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=''
AS $f$
 SELECT jsonb_build_object('catalogVersion',1,'models',COALESCE(jsonb_agg(
 jsonb_build_object('id',m.model_id,'name',m.name,'family',r.family_key,'contextTokens',r.context_tokens,
 'maxOutputTokens',r.max_output_tokens,'available',false,'reason','pilot_disabled','pricing',NULL)
 ORDER BY m.sort_order,m.model_id),'[]'::jsonb))
 FROM ravdic_ai_catalog_private.models m JOIN ravdic_ai_catalog_private.routes r ON r.route_key=m.route_key
 WHERE m.product_key=p_product AND p_channel IN ('mobile','web') AND m.state<>'archived'
$f$;

-- Keep definer functions in non-exposed schema, grant only exact entrypoints after deny-by-default.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_catalog_private FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_ai_catalog_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_catalog_private.admin_read(),ravdic_ai_catalog_private.admin_create(text),
 ravdic_ai_catalog_private.admin_update(text,text,bigint,text,text,text,text,integer,text,boolean,boolean),
 ravdic_ai_catalog_private.finance_bind(text,text,bigint,uuid) TO authenticated;
CREATE FUNCTION public.ravdic_ai_catalog_admin_read() RETURNS jsonb LANGUAGE sql STABLE SET search_path=''
AS $f$ SELECT ravdic_ai_catalog_private.admin_read() $f$;
CREATE FUNCTION public.ravdic_ai_catalog_admin_create(p_route text) RETURNS text LANGUAGE sql SET search_path=''
AS $f$ SELECT ravdic_ai_catalog_private.admin_create(p_route) $f$;
CREATE FUNCTION public.ravdic_ai_catalog_admin_update(p_product text,p_model text,p_expected_revision bigint,p_route text,p_name text,
 p_description_ru text,p_description_en text,p_order integer,p_state text,p_mobile boolean,p_web boolean)
RETURNS boolean LANGUAGE sql SET search_path=''
AS $f$ SELECT ravdic_ai_catalog_private.admin_update(p_product,p_model,p_expected_revision,p_route,p_name,p_description_ru,p_description_en,p_order,p_state,p_mobile,p_web) $f$;
CREATE FUNCTION public.ravdic_ai_catalog_finance_bind(p_product text,p_model text,p_expected_revision bigint,p_service uuid)
RETURNS boolean LANGUAGE sql SET search_path=''
AS $f$ SELECT ravdic_ai_catalog_private.finance_bind(p_product,p_model,p_expected_revision,p_service) $f$;
REVOKE ALL ON FUNCTION public.ravdic_ai_catalog_admin_read(),public.ravdic_ai_catalog_admin_create(text),
 public.ravdic_ai_catalog_admin_update(text,text,bigint,text,text,text,text,integer,text,boolean,boolean),
 public.ravdic_ai_catalog_finance_bind(text,text,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ravdic_ai_catalog_admin_read(),public.ravdic_ai_catalog_admin_create(text),
 public.ravdic_ai_catalog_admin_update(text,text,bigint,text,text,text,text,integer,text,boolean,boolean),
 public.ravdic_ai_catalog_finance_bind(text,text,bigint,uuid) TO authenticated;
COMMIT;
