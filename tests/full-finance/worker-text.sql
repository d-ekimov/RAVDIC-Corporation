-- Synthetic trusted-worker orchestration candidate. Not a migration or production permission grant.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE TABLE ravdic_ai_receipt_private.worker_limits(
 request_id uuid PRIMARY KEY REFERENCES ravdic_ai_receipt_private.bindings(request_id) ON DELETE RESTRICT,
 input_upper bigint NOT NULL CHECK(input_upper BETWEEN 0 AND 100000),
 output_upper bigint NOT NULL CHECK(output_upper BETWEEN 0 AND 100000),
 hold_minor bigint NOT NULL CHECK(hold_minor BETWEEN 1 AND 1000),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE ravdic_ai_receipt_private.settlement_proofs(
 request_id uuid PRIMARY KEY REFERENCES public.ravdic_usage_settlements(request_id) ON DELETE RESTRICT,
 receipt_digest text NOT NULL CHECK(receipt_digest ~ '^[0-9a-f]{64}$'),
 provider_cost_atoms numeric NOT NULL CHECK(provider_cost_atoms>=0 AND trunc(provider_cost_atoms)=provider_cost_atoms),
 charged_minor bigint NOT NULL CHECK(charged_minor>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE ravdic_ai_receipt_private.worker_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_receipt_private.settlement_proofs ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION ravdic_ai_receipt_private.quote_text(p_request uuid,p_input bigint,p_output bigint)
RETURNS TABLE(cost_atoms numeric,markup_atoms numeric,total_atoms numeric) LANGUAGE plpgsql STABLE SET search_path=''
AS $f$
BEGIN
 IF p_input IS NULL OR p_output IS NULL OR p_input NOT BETWEEN 0 AND 100000 OR p_output NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Fixture token bounds invalid' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.ravdic_usage_request_prices WHERE request_id=p_request)<>2 OR
    (SELECT count(*) FROM public.ravdic_usage_request_prices rp JOIN public.ravdic_service_prices sp USING(price_id)
     WHERE rp.request_id=p_request AND rp.unit_key IN('input_token','output_token') AND rp.unit_key=sp.unit_key AND sp.currency_code='RUB' AND sp.quantity_per_rate=1000 AND sp.markup_calculation=5000)<>2 THEN
  RAISE EXCEPTION 'Fixture snapshot not exact' USING ERRCODE='22023';
 END IF;
 RETURN QUERY SELECT sum(q.cost_numerator*div(1000000000::numeric,q.denominator)),sum(q.markup_numerator*div(1000000000::numeric,q.denominator)),sum(q.total_numerator*div(1000000000::numeric,q.denominator))
 FROM public.ravdic_usage_request_prices rp CROSS JOIN LATERAL public.ravdic_calculate_service_price(rp.price_id,CASE rp.unit_key WHEN 'input_token' THEN p_input ELSE p_output END) q
 WHERE rp.request_id=p_request;
END $f$;
-- The caller is the fixture postgres owner, not browser/Edge/service_role. In production the
-- user/session/route and billable upper-bound proof must be obtained by a separately reviewed worker.
CREATE FUNCTION ravdic_ai_receipt_private.prepare_text(p_user uuid,p_service uuid,p_key text,p_digest text,p_route text,p_input_upper bigint,p_output_upper bigint,p_expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE req uuid; existing uuid; lim ravdic_ai_receipt_private.worker_limits%ROWTYPE; svc public.ravdic_billing_services%ROWTYPE; q record; factor numeric; hold numeric; claimed boolean;
BEGIN
 IF p_key IS NULL OR p_key !~ '^fixture-worker-[a-z0-9-]{1,100}$' OR p_input_upper IS NULL OR p_output_upper IS NULL OR p_input_upper NOT BETWEEN 0 AND 100000 OR p_output_upper NOT BETWEEN 0 AND 100000 OR p_expires IS NULL OR p_route IS NULL OR p_digest IS NULL THEN RAISE EXCEPTION 'Invalid fixture worker request' USING ERRCODE='22023'; END IF;
 SELECT * INTO svc FROM public.ravdic_billing_services WHERE service_id=p_service FOR SHARE;
 IF NOT FOUND OR svc.provider_key<>'synthetic' OR svc.model_key<>p_route OR NOT svc.is_enabled THEN RAISE EXCEPTION 'Fixture worker route unavailable' USING ERRCODE='22023'; END IF;
 -- Use the same idempotency advisory lock as the actual core so a legacy request cannot be adopted by racing.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('usage-request:'||p_key,0));
 SELECT request_id INTO existing FROM public.ravdic_usage_requests WHERE idempotency_key=p_key;
 IF FOUND AND NOT EXISTS(SELECT 1 FROM ravdic_ai_receipt_private.worker_limits WHERE request_id=existing) THEN RAISE EXCEPTION 'Existing unmanaged request requires review' USING ERRCODE='22023'; END IF;
 req:=public.ravdic_create_usage_request(p_user,p_service,'RUB',p_key);
 PERFORM ravdic_ai_receipt_private.bind_request(req,p_digest,p_route,'fixture-normalized-v1');
 SELECT * INTO lim FROM ravdic_ai_receipt_private.worker_limits WHERE request_id=req;
 IF FOUND THEN
  IF (lim.input_upper,lim.output_upper,lim.expires_at) IS DISTINCT FROM (p_input_upper,p_output_upper,p_expires) THEN RAISE EXCEPTION 'Worker bound conflict' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('requestId',req,'dispatch',false,'holdMinor',lim.hold_minor::text);
 END IF;
 SELECT * INTO q FROM ravdic_ai_receipt_private.quote_text(req,p_input_upper,p_output_upper);
 factor:=public.ravdic_minor_factor_atoms('RUB');hold:=greatest(1,ceil(q.total_atoms/factor));
 IF hold>1000 THEN RAISE EXCEPTION 'Fixture upper reserve too high' USING ERRCODE='22023'; END IF;
 PERFORM public.ravdic_reserve_usage_request(req,hold::bigint,p_expires);
 INSERT INTO ravdic_ai_receipt_private.worker_limits(request_id,input_upper,output_upper,hold_minor,expires_at) VALUES(req,p_input_upper,p_output_upper,hold::bigint,p_expires);
 claimed:=public.ravdic_begin_usage_execution(req);
 IF NOT claimed THEN RAISE EXCEPTION 'Fixture execution claim conflict' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('requestId',req,'dispatch',true,'holdMinor',hold::bigint::text);
END $f$;
-- In synthetic CI the provider-cost evidence is an explicit integer atom string. Real provider
-- receipts, exact pricing, authentication and namespace are NOT verified by this fixture.
CREATE FUNCTION ravdic_ai_receipt_private.finish_text(p_request uuid,p_external_id text,p_route text,p_usage jsonb,p_provider_cost_atoms text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE limits ravdic_ai_receipt_private.worker_limits%ROWTYPE; evidence ravdic_ai_receipt_private.claims%ROWTYPE; proof ravdic_ai_receipt_private.settlement_proofs%ROWTYPE;
DECLARE decision text; q record; input bigint; output bigint; cost numeric; amount bigint; why text;
BEGIN
 PERFORM 1 FROM public.ravdic_usage_requests WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO limits FROM ravdic_ai_receipt_private.worker_limits WHERE request_id=p_request;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unmanaged request' USING ERRCODE='22023'; END IF;
 decision:=ravdic_ai_receipt_private.record_receipt(p_request,'synthetic',p_external_id,p_route,'fixture-normalized-v1',p_usage);
 IF decision='review_required' THEN RETURN jsonb_build_object('status','review_required'); END IF;
 SELECT * INTO evidence FROM ravdic_ai_receipt_private.claims WHERE request_id=p_request;
 IF NOT FOUND THEN RAISE EXCEPTION 'Receipt claim unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO proof FROM ravdic_ai_receipt_private.settlement_proofs WHERE request_id=p_request;
 IF p_provider_cost_atoms IS NULL OR p_provider_cost_atoms !~ '^(0|[1-9][0-9]{0,39})$' THEN why:='provider_cost_mismatch';
 ELSE cost:=p_provider_cost_atoms::numeric; END IF;
 IF proof.request_id IS NOT NULL AND why IS NULL THEN
  IF proof.receipt_digest=evidence.envelope_digest AND proof.provider_cost_atoms=cost THEN RETURN jsonb_build_object('status','identical_settlement','chargedMinor',proof.charged_minor::text); END IF;
  why:='provider_cost_mismatch';
 END IF;
 IF why IS NULL AND EXISTS(SELECT 1 FROM public.ravdic_usage_settlements WHERE request_id=p_request) THEN why:='settlement_rejected'; END IF;
 IF why IS NULL THEN
  input:=(p_usage->>'inputTokens')::bigint;output:=(p_usage->>'outputTokens')::bigint;
  IF input>limits.input_upper OR output>limits.output_upper THEN why:='bound_exceeded';
  ELSE
   SELECT * INTO q FROM ravdic_ai_receipt_private.quote_text(p_request,input,output);
   IF q.cost_atoms<>cost THEN why:='provider_cost_mismatch'; END IF;
  END IF;
 END IF;
 IF why IS NOT NULL THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,'synthetic',p_external_id,evidence.envelope_digest,why) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('status','review_required');
 END IF;
 -- Same transaction, including receipt conflict check and actual kernel. Roll back partial usage/settlement on any core failure.
 BEGIN
  PERFORM public.ravdic_record_usage_item(p_request,'input_token',input);
  PERFORM public.ravdic_record_usage_item(p_request,'output_token',output);
  amount:=public.ravdic_complete_usage_request(p_request);
  INSERT INTO ravdic_ai_receipt_private.settlement_proofs(request_id,receipt_digest,provider_cost_atoms,charged_minor) VALUES(p_request,evidence.envelope_digest,cost,amount);
 EXCEPTION WHEN OTHERS THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,'synthetic',p_external_id,evidence.envelope_digest,'settlement_rejected') ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('status','review_required');
 END;
 RETURN jsonb_build_object('status','settled','chargedMinor',amount::text);
END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_receipt_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_receipt_private FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
