-- Isolated only: exact same-slug variant and immutable price-version binding.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE TABLE ravdic_ai_receipt_private.variant_routes(
 route_key text PRIMARY KEY CHECK(route_key ~ '^fixture-[a-z0-9.-]{1,100}$'),
 raw_model text NOT NULL CHECK(raw_model ~ '^fixture-[a-z0-9-]{1,100}$'),
 variant_key text NOT NULL CHECK(variant_key ~ '^[a-z0-9:_-]{1,100}$'),
 service_id uuid NOT NULL UNIQUE REFERENCES public.ravdic_billing_services(service_id) ON DELETE RESTRICT,
 unit_key text NOT NULL CHECK(unit_key IN('image','video_second','character','search_credit')),
 enabled boolean NOT NULL DEFAULT false,
 UNIQUE(raw_model,variant_key)
);
CREATE TABLE ravdic_ai_receipt_private.variant_versions(
 route_key text NOT NULL REFERENCES ravdic_ai_receipt_private.variant_routes(route_key) ON DELETE RESTRICT,
 price_id uuid NOT NULL UNIQUE REFERENCES public.ravdic_service_prices(price_id) ON DELETE RESTRICT,
 -- No public rate can populate this evidence type. All values here are synthetic.
 evidence_kind text NOT NULL CHECK(evidence_kind='synthetic_fixture'),
 reviewed boolean NOT NULL DEFAULT false,
 PRIMARY KEY(route_key,price_id)
);
CREATE TABLE ravdic_ai_receipt_private.variant_requests(
 request_id uuid PRIMARY KEY REFERENCES ravdic_ai_receipt_private.media_limits(request_id) ON DELETE RESTRICT,
 route_key text NOT NULL,
 price_id uuid NOT NULL,
 request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 raw_model text NOT NULL, variant_key text NOT NULL,
 FOREIGN KEY(route_key,price_id) REFERENCES ravdic_ai_receipt_private.variant_versions(route_key,price_id) ON DELETE RESTRICT
);
ALTER TABLE ravdic_ai_receipt_private.variant_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_receipt_private.variant_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_receipt_private.variant_requests ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION ravdic_ai_receipt_private.prepare_variant(
 p_user uuid,p_key text,p_route text,p_model text,p_variant text,p_price uuid,p_digest text,p_quantity bigint,p_expires timestamptz
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE route ravdic_ai_receipt_private.variant_routes%ROWTYPE; prior ravdic_ai_receipt_private.variant_requests%ROWTYPE; req uuid; result jsonb;
BEGIN
 IF p_key IS NULL OR p_key !~ '^fixture-media-variant-[a-z0-9-]{1,60}$' OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' OR p_price IS NULL THEN RAISE EXCEPTION 'Invalid variant binding' USING ERRCODE='22023'; END IF;
 SELECT * INTO route FROM ravdic_ai_receipt_private.variant_routes WHERE route_key=p_route FOR SHARE;
 IF NOT FOUND OR (route.raw_model,route.variant_key) IS DISTINCT FROM (p_model,p_variant) OR NOT route.enabled THEN RAISE EXCEPTION 'Exact enabled variant required' USING ERRCODE='22023'; END IF;
 -- Match native price to exact service+unit. Reviewed synthetic evidence is not account pricing.
 PERFORM 1 FROM ravdic_ai_receipt_private.variant_versions v
 JOIN public.ravdic_service_prices p USING(price_id)
 JOIN public.ravdic_billing_services s ON s.service_id=p.service_id
 WHERE v.route_key=p_route AND v.price_id=p_price AND v.reviewed AND p.service_id=route.service_id
 AND p.unit_key=route.unit_key AND p.currency_code='RUB' AND s.provider_key='synthetic' AND s.model_key=p_model AND s.is_enabled
 FOR SHARE OF v,s;
 IF NOT FOUND THEN RAISE EXCEPTION 'Exact reviewed price version required' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('usage-request:'||p_key,0));
 SELECT request_id INTO req FROM public.ravdic_usage_requests WHERE idempotency_key=p_key;
 IF FOUND THEN
  SELECT * INTO prior FROM ravdic_ai_receipt_private.variant_requests WHERE request_id=req;
  IF NOT FOUND OR (prior.route_key,prior.price_id,prior.request_digest,prior.raw_model,prior.variant_key)
     IS DISTINCT FROM (p_route,p_price,p_digest,p_model,p_variant) THEN RAISE EXCEPTION 'Variant request conflict' USING ERRCODE='22023'; END IF;
 END IF;
 result:=ravdic_ai_receipt_private.prepare_media(p_user,route.service_id,p_key,p_digest,p_model,route.unit_key,p_quantity,p_expires);
 req:=(result->>'requestId')::uuid;
 -- Native snapshot selected under service lock; if price changed, exception rolls back request/hold/claim.
 IF (SELECT count(*) FROM public.ravdic_usage_request_prices WHERE request_id=req)<>1 OR NOT EXISTS(
 SELECT 1 FROM public.ravdic_usage_request_prices WHERE request_id=req AND unit_key=route.unit_key AND price_id=p_price
 ) THEN RAISE EXCEPTION 'Price snapshot drift; review before dispatch' USING ERRCODE='22023'; END IF;
 INSERT INTO ravdic_ai_receipt_private.variant_requests(request_id,route_key,price_id,request_digest,raw_model,variant_key)
 VALUES(req,p_route,p_price,p_digest,p_model,p_variant) ON CONFLICT(request_id) DO NOTHING;
 RETURN result;
END $f$;

CREATE FUNCTION ravdic_ai_receipt_private.finish_variant(
 p_request uuid,p_task text,p_status text,p_external text,p_route text,p_model text,p_variant text,p_price uuid,p_digest text,p_unit text,p_quantity text,p_cost text
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE b ravdic_ai_receipt_private.variant_requests%ROWTYPE; safe_ref text;
BEGIN
 PERFORM 1 FROM public.ravdic_usage_requests WHERE request_id=p_request FOR UPDATE;
 SELECT * INTO b FROM ravdic_ai_receipt_private.variant_requests WHERE request_id=p_request;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unmanaged variant request' USING ERRCODE='22023'; END IF;
 IF (b.route_key,b.raw_model,b.variant_key,b.price_id,b.request_digest) IS DISTINCT FROM (p_route,p_model,p_variant,p_price,p_digest) THEN
  safe_ref:=CASE WHEN p_external ~ '^[A-Za-z0-9_-]{1,128}$' THEN p_external ELSE 'variant-identity-mismatch' END;
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason)
  VALUES(p_request,'synthetic',safe_ref,'binding_mismatch') ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('status','review_required');
 END IF;
 RETURN ravdic_ai_receipt_private.finish_media(p_request,p_task,p_status,p_external,p_model,p_unit,p_quantity,p_cost);
END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_receipt_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_receipt_private FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
