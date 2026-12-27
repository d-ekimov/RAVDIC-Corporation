-- Isolated manual public-price evidence; not a billing migration and no publication API.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'catalog_fixture' THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE SCHEMA ravdic_ai_price_evidence_private;
REVOKE ALL ON SCHEMA ravdic_ai_price_evidence_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_ai_price_evidence_private.observations(
 observation_id uuid PRIMARY KEY,
 route_key text NOT NULL REFERENCES ravdic_ai_catalog_private.routes(route_key) ON DELETE RESTRICT,
 unit_key text NOT NULL CHECK(unit_key IN('input_token','output_token')),
 source_kind text NOT NULL CHECK(source_kind IN('public_index','model_card')),
 source_url text NOT NULL,
 displayed_variant text NOT NULL CHECK(displayed_variant ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$'),
 cost_calculation bigint NOT NULL CHECK(cost_calculation>=0),
 quantity_per_rate bigint NOT NULL CHECK(quantity_per_rate=1000),
 currency_code text NOT NULL CHECK(currency_code='RUB'),
 actor_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX observations_latest ON ravdic_ai_price_evidence_private.observations(route_key,unit_key,source_kind,recorded_at DESC,observation_id);
ALTER TABLE ravdic_ai_price_evidence_private.observations ENABLE ROW LEVEL SECURITY;
-- Evidence only. No mutation to ravdic_service_prices and no activation flag.
CREATE FUNCTION ravdic_ai_price_evidence_private.record(p_observation uuid,p_route text,p_unit text,p_kind text,p_url text,p_variant text,p_cost text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $f$
DECLARE actor uuid; row_old ravdic_ai_price_evidence_private.observations%ROWTYPE; route public.ravdic_products%ROWTYPE; cost bigint;
BEGIN
 actor:=ravdic_ai_catalog_private.assert_access('finance.pricing_manage');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 IF p_observation IS NULL OR p_route IS NULL OR p_unit IS NULL OR p_kind IS NULL OR p_url IS NULL OR p_variant IS NULL OR p_cost IS NULL OR p_kind NOT IN('public_index','model_card') OR p_variant !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$' OR p_cost !~ '^(0|[1-9][0-9]{0,8})(\.[0-9]{1,6})?$' OR (p_kind='public_index' AND p_url<>'https://gen-api.ru/pricing') OR (p_kind='model_card' AND p_url !~ '^https://gen-api\.ru/model/[A-Za-z0-9._-]{1,200}$') THEN RAISE EXCEPTION 'Invalid evidence' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM ravdic_ai_catalog_private.routes r WHERE r.route_key=p_route AND r.product_key='ai_studio' AND r.category='text' AND r.provider_key='genapi' AND p_unit IN('input_token','output_token') AND p_unit=ANY(r.required_units)) THEN RAISE EXCEPTION 'Unregistered price unit or route' USING ERRCODE='22023'; END IF;
 cost:=(p_cost::numeric*1000000)::bigint;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('price-evidence:'||p_observation::text,0));
 SELECT * INTO row_old FROM ravdic_ai_price_evidence_private.observations WHERE observation_id=p_observation;
 IF FOUND THEN
  IF (row_old.route_key,row_old.unit_key,row_old.source_kind,row_old.source_url,row_old.displayed_variant,row_old.cost_calculation,row_old.actor_id) IS DISTINCT FROM (p_route,p_unit,p_kind,p_url,p_variant,cost,actor) THEN RAISE EXCEPTION 'Evidence key conflict' USING ERRCODE='22023'; END IF;
  RETURN false;
 END IF;
 INSERT INTO ravdic_ai_price_evidence_private.observations(observation_id,route_key,unit_key,source_kind,source_url,displayed_variant,cost_calculation,quantity_per_rate,currency_code,actor_id)
 VALUES(p_observation,p_route,p_unit,p_kind,p_url,p_variant,cost,1000,'RUB',actor);
 IF public.ravdic_write_audit_event(actor,'ai_catalog.price_evidence','ai_catalog_model',p_route,'success',jsonb_build_object('unit',p_unit,'source',p_kind,'costCalculation',cost::text,'observationId',p_observation)) IS NULL THEN RAISE EXCEPTION 'Audit failed'; END IF;
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_ai_price_evidence_private.summary(p_route text,p_unit text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE route ravdic_ai_catalog_private.routes%ROWTYPE; idx ravdic_ai_price_evidence_private.observations%ROWTYPE; card ravdic_ai_price_evidence_private.observations%ROWTYPE; old_idx bigint; old_card bigint; state text;
BEGIN
 PERFORM ravdic_ai_catalog_private.assert_access('finance.pricing_manage');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 SELECT * INTO route FROM ravdic_ai_catalog_private.routes WHERE route_key=p_route AND provider_key='genapi' AND category='text' AND product_key='ai_studio' AND p_unit IN('input_token','output_token') AND p_unit=ANY(required_units);
 IF NOT FOUND THEN RAISE EXCEPTION 'Unregistered route' USING ERRCODE='22023'; END IF;
 SELECT * INTO idx FROM ravdic_ai_price_evidence_private.observations WHERE route_key=p_route AND unit_key=p_unit AND source_kind='public_index' ORDER BY recorded_at DESC,observation_id DESC LIMIT 1;
 SELECT * INTO card FROM ravdic_ai_price_evidence_private.observations WHERE route_key=p_route AND unit_key=p_unit AND source_kind='model_card' ORDER BY recorded_at DESC,observation_id DESC LIMIT 1;
 SELECT cost_calculation INTO old_idx FROM ravdic_ai_price_evidence_private.observations WHERE route_key=p_route AND unit_key=p_unit AND source_kind='public_index' ORDER BY recorded_at DESC,observation_id DESC OFFSET 1 LIMIT 1;
 SELECT cost_calculation INTO old_card FROM ravdic_ai_price_evidence_private.observations WHERE route_key=p_route AND unit_key=p_unit AND source_kind='model_card' ORDER BY recorded_at DESC,observation_id DESC OFFSET 1 LIMIT 1;
 state:=CASE WHEN idx.observation_id IS NULL OR card.observation_id IS NULL THEN 'needs_sources' WHEN idx.cost_calculation<>card.cost_calculation THEN 'conflict' WHEN idx.displayed_variant<>route.provider_model_key OR card.displayed_variant<>route.provider_model_key THEN 'variant_unconfirmed' WHEN idx.recorded_at<statement_timestamp()-interval '24 hours' OR card.recorded_at<statement_timestamp()-interval '24 hours' THEN 'stale_observation' ELSE 'matching_public_unverified' END;
 RETURN jsonb_build_object('status',state,'publishable',false,'runtimeEnabled',false,'routeKey',p_route,'unit',p_unit,'currency','RUB','quantityPerRate',1000,
 'publicIndex',CASE WHEN idx.observation_id IS NULL THEN NULL ELSE jsonb_build_object('source',idx.source_url,'variant',idx.displayed_variant,'recordedAt',idx.recorded_at,'costCalculation',idx.cost_calculation::text,'proposedSaleCalculation',(idx.cost_calculation::numeric+5000)::text,'previousCostCalculation',old_idx::text,'deltaCalculation',(idx.cost_calculation::numeric-old_idx)::text) END,
 'modelCard',CASE WHEN card.observation_id IS NULL THEN NULL ELSE jsonb_build_object('source',card.source_url,'variant',card.displayed_variant,'recordedAt',card.recorded_at,'costCalculation',card.cost_calculation::text,'proposedSaleCalculation',(card.cost_calculation::numeric+5000)::text,'previousCostCalculation',old_card::text,'deltaCalculation',(card.cost_calculation::numeric-old_card)::text) END);
END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_price_evidence_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_price_evidence_private FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_ai_price_evidence_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_price_evidence_private.record(uuid,text,text,text,text,text,text),ravdic_ai_price_evidence_private.summary(text,text) TO authenticated;
CREATE FUNCTION public.ravdic_ai_record_price_evidence(p_observation uuid,p_route text,p_unit text,p_kind text,p_url text,p_variant text,p_cost text)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT ravdic_ai_price_evidence_private.record(p_observation,p_route,p_unit,p_kind,p_url,p_variant,p_cost) $f$;
CREATE FUNCTION public.ravdic_ai_price_evidence_summary(p_route text,p_unit text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT ravdic_ai_price_evidence_private.summary(p_route,p_unit) $f$;
REVOKE ALL ON FUNCTION public.ravdic_ai_record_price_evidence(uuid,text,text,text,text,text,text),public.ravdic_ai_price_evidence_summary(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ravdic_ai_record_price_evidence(uuid,text,text,text,text,text,text),public.ravdic_ai_price_evidence_summary(text,text) TO authenticated;
COMMIT;
