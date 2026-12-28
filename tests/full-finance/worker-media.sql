-- Synthetic asynchronous non-token worker candidate; no production provider or payment access.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE TABLE ravdic_ai_receipt_private.media_limits(
 request_id uuid PRIMARY KEY REFERENCES ravdic_ai_receipt_private.bindings(request_id) ON DELETE RESTRICT,
 unit_key text NOT NULL CHECK(unit_key IN('image','video_second','character','search_credit')),
 quantity_upper bigint NOT NULL CHECK(quantity_upper BETWEEN 1 AND 1000000),
 hold_minor bigint NOT NULL CHECK(hold_minor BETWEEN 1 AND 25000),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE ravdic_ai_receipt_private.media_tasks(
 request_id uuid PRIMARY KEY REFERENCES ravdic_ai_receipt_private.media_limits(request_id) ON DELETE RESTRICT,
 provider_namespace text NOT NULL CHECK(provider_namespace='synthetic'),
 task_id text NOT NULL CHECK(task_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(provider_namespace,task_id)
);
ALTER TABLE ravdic_ai_receipt_private.media_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_receipt_private.media_tasks ENABLE ROW LEVEL SECURITY;
-- No inferred cost: one exact reviewed unit, existing immutable price, exact 1/20 markup.
CREATE FUNCTION ravdic_ai_receipt_private.quote_media(p_request uuid,p_unit text,p_quantity bigint)
RETURNS TABLE(cost_atoms numeric,markup_atoms numeric,total_atoms numeric) LANGUAGE plpgsql STABLE SET search_path=''
AS $f$
DECLARE expected_denominator bigint;
BEGIN
 IF p_unit IS NULL OR p_unit NOT IN('image','video_second','character','search_credit') OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 1000000 THEN RAISE EXCEPTION 'Fixture media unit unavailable' USING ERRCODE='22023'; END IF;
 IF p_unit='search_credit' AND NOT EXISTS(SELECT 1 FROM ravdic_ai_receipt_private.bindings WHERE request_id=p_request AND expected_route IN('fixture-search-basic','fixture-extract-basic')) THEN RAISE EXCEPTION 'Fixture credit route unavailable' USING ERRCODE='22023'; END IF;
 expected_denominator:=CASE p_unit WHEN 'character' THEN 1000 ELSE 1 END;
 IF (SELECT count(*) FROM public.ravdic_usage_request_prices WHERE request_id=p_request)<>1 OR
    NOT EXISTS(SELECT 1 FROM public.ravdic_usage_request_prices rp JOIN public.ravdic_service_prices sp USING(price_id) WHERE rp.request_id=p_request AND rp.unit_key=p_unit AND rp.unit_key=sp.unit_key AND sp.currency_code='RUB' AND sp.quantity_per_rate=expected_denominator AND sp.cost_calculation::numeric=20*sp.markup_calculation::numeric) THEN RAISE EXCEPTION 'Fixture media snapshot not exact' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT q.cost_numerator*div(1000000000::numeric,q.denominator),q.markup_numerator*div(1000000000::numeric,q.denominator),q.total_numerator*div(1000000000::numeric,q.denominator)
 FROM public.ravdic_usage_request_prices rp CROSS JOIN LATERAL public.ravdic_calculate_service_price(rp.price_id,p_quantity) q WHERE rp.request_id=p_request AND rp.unit_key=p_unit;
END $f$;
CREATE FUNCTION ravdic_ai_receipt_private.prepare_media(p_user uuid,p_service uuid,p_key text,p_digest text,p_route text,p_unit text,p_upper bigint,p_expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE req uuid; existing uuid; lim ravdic_ai_receipt_private.media_limits%ROWTYPE; svc public.ravdic_billing_services%ROWTYPE; q record; hold numeric;
BEGIN
 IF p_key IS NULL OR p_key !~ '^fixture-media-[a-z0-9-]{1,100}$' OR p_unit IS NULL OR p_unit NOT IN('image','video_second','character','search_credit') OR p_upper IS NULL OR p_upper NOT BETWEEN 1 AND 1000000 OR p_expires IS NULL OR p_route IS NULL OR p_digest IS NULL THEN RAISE EXCEPTION 'Invalid fixture media request' USING ERRCODE='22023'; END IF;
 SELECT * INTO svc FROM public.ravdic_billing_services WHERE service_id=p_service FOR SHARE;
 IF NOT FOUND OR svc.provider_key<>'synthetic' OR svc.model_key<>p_route OR NOT svc.is_enabled THEN RAISE EXCEPTION 'Fixture worker route unavailable' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('usage-request:'||p_key,0));
 SELECT request_id INTO existing FROM public.ravdic_usage_requests WHERE idempotency_key=p_key;
 IF FOUND AND NOT EXISTS(SELECT 1 FROM ravdic_ai_receipt_private.media_limits WHERE request_id=existing) THEN RAISE EXCEPTION 'Existing unmanaged request requires review' USING ERRCODE='22023'; END IF;
 req:=public.ravdic_create_usage_request(p_user,p_service,'RUB',p_key);
 PERFORM ravdic_ai_receipt_private.bind_request(req,p_digest,p_route,'fixture-nontoken-v1');
 SELECT * INTO lim FROM ravdic_ai_receipt_private.media_limits WHERE request_id=req;
 IF FOUND THEN
  IF (lim.unit_key,lim.quantity_upper,lim.expires_at) IS DISTINCT FROM (p_unit,p_upper,p_expires) THEN RAISE EXCEPTION 'Worker bound conflict' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('requestId',req,'dispatch',false,'holdMinor',lim.hold_minor::text);
 END IF;
 SELECT * INTO q FROM ravdic_ai_receipt_private.quote_media(req,p_unit,p_upper);
 hold:=greatest(1,ceil(q.total_atoms/public.ravdic_minor_factor_atoms('RUB')));
 IF hold>25000 THEN RAISE EXCEPTION 'Fixture media upper reserve too high' USING ERRCODE='22023'; END IF;
 PERFORM public.ravdic_reserve_usage_request(req,hold::bigint,p_expires);
 INSERT INTO ravdic_ai_receipt_private.media_limits(request_id,unit_key,quantity_upper,hold_minor,expires_at) VALUES(req,p_unit,p_upper,hold::bigint,p_expires);
 IF NOT public.ravdic_begin_usage_execution(req) THEN RAISE EXCEPTION 'Fixture execution claim conflict' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('requestId',req,'dispatch',true,'holdMinor',hold::bigint::text);
END $f$;
CREATE FUNCTION ravdic_ai_receipt_private.bind_media_task(p_request uuid,p_task text) RETURNS text LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE existing ravdic_ai_receipt_private.media_tasks%ROWTYPE; peer ravdic_ai_receipt_private.media_tasks%ROWTYPE;
BEGIN
 IF p_task IS NULL OR p_task !~ '^[A-Za-z0-9_-]{1,128}$' THEN RAISE EXCEPTION 'Invalid fixture task ID' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.ravdic_usage_requests WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM ravdic_ai_receipt_private.media_limits WHERE request_id=p_request) OR NOT EXISTS(SELECT 1 FROM public.ravdic_usage_executions WHERE request_id=p_request) THEN RAISE EXCEPTION 'Unmanaged media task' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fixture-media-task:synthetic:'||p_task,0));
 SELECT * INTO existing FROM ravdic_ai_receipt_private.media_tasks WHERE request_id=p_request;
 SELECT * INTO peer FROM ravdic_ai_receipt_private.media_tasks WHERE provider_namespace='synthetic' AND task_id=p_task;
 IF peer.request_id IS NOT NULL AND peer.request_id<>p_request THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,peer_request_id,provider_namespace,external_report_id,reason) VALUES(p_request,peer.request_id,'synthetic',p_task,'task_reuse') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 IF existing.request_id IS NOT NULL AND existing.task_id<>p_task THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,'synthetic',p_task,'task_id_changed') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 IF ravdic_ai_receipt_private.review_required(p_request) OR (existing.request_id IS NULL AND EXISTS(SELECT 1 FROM public.ravdic_usage_closures WHERE request_id=p_request)) THEN RETURN 'review_required'; END IF;
 IF existing.request_id IS NOT NULL THEN RETURN 'identical_task'; END IF;
 INSERT INTO ravdic_ai_receipt_private.media_tasks(request_id,provider_namespace,task_id) VALUES(p_request,'synthetic',p_task);
 RETURN 'bound';
END $f$;
CREATE FUNCTION ravdic_ai_receipt_private.finish_media(p_request uuid,p_task text,p_status text,p_external_id text,p_route text,p_unit text,p_quantity text,p_provider_cost_atoms text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE lim ravdic_ai_receipt_private.media_limits%ROWTYPE; task ravdic_ai_receipt_private.media_tasks%ROWTYPE; evidence ravdic_ai_receipt_private.claims%ROWTYPE; proof ravdic_ai_receipt_private.settlement_proofs%ROWTYPE;
DECLARE decision text; q record; quantity bigint; cost numeric; amount bigint; why text; review_id text;
BEGIN
 PERFORM 1 FROM public.ravdic_usage_requests WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO lim FROM ravdic_ai_receipt_private.media_limits WHERE request_id=p_request;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unmanaged media request' USING ERRCODE='22023'; END IF;
 SELECT * INTO task FROM ravdic_ai_receipt_private.media_tasks WHERE request_id=p_request;
 review_id:=CASE WHEN p_task ~ '^[A-Za-z0-9_-]{1,128}$' THEN p_task ELSE 'invalid-task' END;
 IF task.request_id IS NULL OR task.task_id IS DISTINCT FROM p_task THEN why:='task_mismatch';
 ELSIF p_status IS NULL OR p_status NOT IN('pending','running','failed','succeeded') THEN why:='task_mismatch';
 ELSIF p_status='failed' THEN why:='task_failed';
 END IF;
 IF why IS NOT NULL THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,'synthetic',review_id,why) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('status','review_required');
 END IF;
 IF ravdic_ai_receipt_private.review_required(p_request) THEN RETURN jsonb_build_object('status','review_required'); END IF;
 -- Running/pending never creates price evidence or settlement. Older polls cannot erase a settled result.
 IF p_status IN('pending','running') THEN
  SELECT * INTO proof FROM ravdic_ai_receipt_private.settlement_proofs WHERE request_id=p_request;
  IF FOUND THEN RETURN jsonb_build_object('status','identical_settlement','chargedMinor',proof.charged_minor::text); END IF;
  RETURN jsonb_build_object('status','pending');
 END IF;
 IF p_unit IS DISTINCT FROM lim.unit_key THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,'synthetic',review_id,'unit_mismatch') ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('status','review_required');
 END IF;
 decision:=ravdic_ai_receipt_private.record_receipt(p_request,'synthetic',p_external_id,p_route,'fixture-nontoken-v1',jsonb_build_object('unit',p_unit,'quantity',p_quantity,'taskId',p_task));
 IF decision='review_required' THEN RETURN jsonb_build_object('status','review_required'); END IF;
 SELECT * INTO evidence FROM ravdic_ai_receipt_private.claims WHERE request_id=p_request;
 IF NOT FOUND THEN RAISE EXCEPTION 'Receipt claim unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO proof FROM ravdic_ai_receipt_private.settlement_proofs WHERE request_id=p_request;
 IF p_provider_cost_atoms IS NULL OR p_provider_cost_atoms !~ '^(0|[1-9][0-9]{0,39})$' THEN why:='provider_cost_mismatch'; ELSE cost:=p_provider_cost_atoms::numeric; END IF;
 IF proof.request_id IS NOT NULL AND why IS NULL THEN
  IF proof.receipt_digest=evidence.envelope_digest AND proof.provider_cost_atoms=cost THEN RETURN jsonb_build_object('status','identical_settlement','chargedMinor',proof.charged_minor::text); END IF;
  why:='provider_cost_mismatch';
 END IF;
 IF why IS NULL AND EXISTS(SELECT 1 FROM public.ravdic_usage_settlements WHERE request_id=p_request) THEN why:='settlement_rejected'; END IF;
 IF why IS NULL THEN
  quantity:=p_quantity::bigint;
  IF quantity>lim.quantity_upper THEN why:='bound_exceeded';
  ELSE SELECT * INTO q FROM ravdic_ai_receipt_private.quote_media(p_request,p_unit,quantity);
   IF q.cost_atoms<>cost THEN why:='provider_cost_mismatch'; END IF;
  END IF;
 END IF;
 IF why IS NOT NULL THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,'synthetic',p_external_id,evidence.envelope_digest,why) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('status','review_required');
 END IF;
 BEGIN
  PERFORM public.ravdic_record_usage_item(p_request,p_unit,quantity);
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
