\set ON_ERROR_STOP on
RESET ROLE;
CREATE TABLE public.ravdic_currencies(currency_code text PRIMARY KEY,is_enabled boolean,spending_enabled boolean);
INSERT INTO public.ravdic_currencies VALUES('RUB',false,false);
\ir media-variant-registry-install-fixture.sql
DO $f$ BEGIN
 IF (SELECT count(*) FROM ravdic_ai_media_catalog_private.modes)<>28 OR EXISTS(SELECT 1 FROM ravdic_ai_media_catalog_private.settings WHERE state<>'disabled' OR mobile_enabled OR web_enabled OR billing_service_id IS NOT NULL) THEN RAISE EXCEPTION 'seed state';END IF;
 IF has_table_privilege('authenticated','ravdic_ai_media_catalog_private.proofs','INSERT') OR has_table_privilege('service_role','ravdic_ai_media_catalog_private.proofs','INSERT') OR has_function_privilege('authenticated','public.ravdic_ai_media_catalog_update_v1(text,bigint,text,int,text,boolean,boolean)','EXECUTE') THEN RAISE EXCEPTION 'default grants';END IF;
 IF (SELECT count(*) FROM ravdic_ai_media_catalog_private.modes WHERE model_id='gemini-omni-flash-1-2')<>12 OR (SELECT count(DISTINCT billing_identity) FROM ravdic_ai_media_catalog_private.modes WHERE model_id='gemini-omni-flash-1-2')<>12 THEN RAISE EXCEPTION 'mode identities collapsed';END IF;
END $f$;
GRANT USAGE ON SCHEMA ravdic_ai_media_catalog_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_media_catalog_private.read_modes(),ravdic_ai_media_catalog_private.read_services(text,bigint),ravdic_ai_media_catalog_private.bind_service(text,bigint,uuid),ravdic_ai_media_catalog_private.update_mode(text,bigint,text,int,text,boolean,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ravdic_ai_media_catalog_read_v1(),public.ravdic_ai_media_catalog_services_v1(text,bigint),public.ravdic_ai_media_catalog_bind_v1(text,bigint,uuid),public.ravdic_ai_media_catalog_update_v1(text,bigint,text,int,text,boolean,boolean) TO authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-0000-0000-000000000001','aal','aal2','role','authenticated','session_id','aaaaaaaa-aaaa-4aaa-8aaa-000000000001','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
SELECT public.fixture_assert((public.ravdic_ai_media_catalog_read_v1()->>'reviewEnabled')::boolean=false,'media default review disabled');
RESET ROLE;
UPDATE ravdic_ai_media_catalog_private.control SET review_enabled=true;
INSERT INTO public.ravdic_billing_services VALUES
 ('20000000-0000-0000-0000-000000000020','ai_studio','variant:gemini-omni-flash-1-2.text.360p','genapi','variant:gemini-omni-flash-1-2.text.360p',true),
 ('20000000-0000-0000-0000-000000000021','ai_studio','variant:gemini-omni-flash-1-2.image.360p','genapi','variant:gemini-omni-flash-1-2.image.360p',true),
 ('20000000-0000-0000-0000-000000000022','ai_studio','ordinary-gemini-slug','genapi','gemini-omni-flash-1-2',true),
 ('20000000-0000-0000-0000-000000000023','ai_studio','variant:tavily.search.basic','tavily','variant:tavily.search.basic',true);
SET ROLE authenticated;
SELECT public.fixture_assert(jsonb_array_length(public.ravdic_ai_media_catalog_read_v1()->'rows')=28,'all modes read');
SELECT public.fixture_assert(jsonb_array_length(public.ravdic_ai_media_catalog_services_v1('gemini-omni-flash-1-2.image.360p',1)->'rows')=1,'exact service choice only');
DO $f$ DECLARE mode text:='gemini-omni-flash-1-2.image.360p';BEGIN
 FOR i IN 20..22 LOOP
  IF i<>21 THEN
   BEGIN PERFORM public.ravdic_ai_media_catalog_bind_v1(mode,1,('20000000-0000-0000-0000-0000000000'||i)::uuid);RAISE EXCEPTION 'cross-variant or shared slug accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
  END IF;
 END LOOP;
 BEGIN PERFORM public.ravdic_ai_media_catalog_bind_v1('tavily.search.basic',1,'20000000-0000-0000-0000-000000000023');RAISE EXCEPTION 'unknown billing units bound';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 IF NOT public.ravdic_ai_media_catalog_bind_v1(mode,1,'20000000-0000-0000-0000-000000000021') THEN RAISE EXCEPTION 'exact variant binding failed';END IF;
 BEGIN PERFORM public.ravdic_ai_media_catalog_update_v1(mode,2,'Omni image 360p',1,'configured',true,true);RAISE EXCEPTION 'no proof configured';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
END $f$;
RESET ROLE;
-- Only local synthetic proof, no actual provider invocation.
INSERT INTO public.ravdic_service_prices(price_id,service_id,currency_code,unit_key,effective_from,version_no,quantity_per_rate,cost_calculation,markup_calculation)
VALUES('30000000-0000-0000-0000-000000000021','20000000-0000-0000-0000-000000000021','RUB','video_second',now()-interval '10 minutes',1,1,7000000,350000);
INSERT INTO ravdic_ai_media_catalog_private.proofs SELECT gen_random_uuid(),mode_key,'20000000-0000-0000-0000-000000000021',ravdic_ai_media_catalog_private.contract_hash(m),'{"video_second":"30000000-0000-0000-0000-000000000021"}'::jsonb,repeat('a',64),now()-interval '1 second',now()+interval '1 hour' FROM ravdic_ai_media_catalog_private.modes m WHERE mode_key='gemini-omni-flash-1-2.image.360p';
SET ROLE authenticated;
DO $f$ BEGIN
 BEGIN PERFORM public.ravdic_ai_media_catalog_update_v1('gemini-omni-flash-1-2.image.360p',2,'Omni image 360p',1,'configured',true,true);RAISE EXCEPTION 'disabled currency configured';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
END $f$;
RESET ROLE;
UPDATE public.ravdic_currencies SET is_enabled=true,spending_enabled=true;
SET ROLE authenticated;
SELECT public.fixture_assert(public.ravdic_ai_media_catalog_update_v1('gemini-omni-flash-1-2.image.360p',2,'Omni image 360p',1,'configured',true,true),'exact proof configured metadata');
SELECT public.fixture_assert((public.ravdic_ai_media_catalog_read_v1()->>'runtimeEnabled')::boolean=false,'runtime stays disabled even with configured metadata');
DO $f$ BEGIN
 BEGIN PERFORM public.ravdic_ai_media_catalog_update_v1('gemini-omni-flash-1-2.image.360p',2,'Old version',1,'disabled',false,false);RAISE EXCEPTION 'stale CAS';EXCEPTION WHEN serialization_failure THEN NULL;END;
 BEGIN PERFORM public.ravdic_ai_media_catalog_bind_v1('gemini-omni-flash-1-2.image.360p',3,NULL);RAISE EXCEPTION 'configured binding mutated';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
END $f$;
RESET ROLE;
INSERT INTO public.ravdic_service_prices(price_id,service_id,currency_code,unit_key,effective_from,version_no,quantity_per_rate,cost_calculation,markup_calculation)
VALUES('30000000-0000-0000-0000-000000000022','20000000-0000-0000-0000-000000000021','RUB','video_second',now()-interval '1 second',2,1,8000000,400000);
SELECT public.fixture_assert(NOT ravdic_ai_media_catalog_private.proven(m,s.billing_service_id),'stale price version invalidates proof') FROM ravdic_ai_media_catalog_private.modes m JOIN ravdic_ai_media_catalog_private.settings s USING(mode_key) WHERE mode_key='gemini-omni-flash-1-2.image.360p';
SELECT 'AI_MEDIA_VARIANT_REGISTRY_PASS' result;
