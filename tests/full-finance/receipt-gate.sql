-- Isolated candidate only. Do not apply to Supabase/production.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE SCHEMA ravdic_ai_receipt_private;
REVOKE ALL ON SCHEMA ravdic_ai_receipt_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_ai_receipt_private.bindings(
 request_id uuid PRIMARY KEY REFERENCES public.ravdic_usage_requests(request_id) ON DELETE RESTRICT,
 provider_namespace text NOT NULL CHECK(provider_namespace='synthetic'),
 expected_route text NOT NULL CHECK(length(expected_route) BETWEEN 1 AND 200),
 contract_version text NOT NULL CHECK(contract_version IN('fixture-normalized-v1','fixture-nontoken-v1')),
 request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE ravdic_ai_receipt_private.claims(
 request_id uuid PRIMARY KEY REFERENCES ravdic_ai_receipt_private.bindings(request_id) ON DELETE RESTRICT,
 provider_namespace text NOT NULL,
 external_report_id text NOT NULL CHECK(length(external_report_id) BETWEEN 1 AND 255 AND btrim(external_report_id)=external_report_id),
 envelope_digest text NOT NULL CHECK(envelope_digest ~ '^[0-9a-f]{64}$'),
 report_id uuid NOT NULL UNIQUE REFERENCES public.ravdic_usage_provider_reports(report_id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(provider_namespace,external_report_id)
);
CREATE TABLE ravdic_ai_receipt_private.reviews(
 review_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL REFERENCES ravdic_ai_receipt_private.bindings(request_id) ON DELETE RESTRICT,
 peer_request_id uuid REFERENCES ravdic_ai_receipt_private.bindings(request_id) ON DELETE RESTRICT,
 provider_namespace text NOT NULL,
 external_report_id text NOT NULL,
 envelope_digest text,
 reason text NOT NULL CHECK(reason IN('receipt_conflict','cross_request_reuse','multiple_receipts','binding_mismatch','late_unclaimed_receipt','invalid_usage','unbound_native_evidence','provider_cost_mismatch','bound_exceeded','settlement_rejected','task_mismatch','task_reuse','task_id_changed','task_failed','unit_mismatch')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE NULLS NOT DISTINCT(request_id,peer_request_id,provider_namespace,external_report_id,envelope_digest,reason)
);
CREATE INDEX receipt_peer_idx ON ravdic_ai_receipt_private.reviews(peer_request_id);
ALTER TABLE ravdic_ai_receipt_private.bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_receipt_private.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_receipt_private.reviews ENABLE ROW LEVEL SECURITY;
-- Candidate binding must precede an execution claim. Only the synthetic service is admitted.
CREATE FUNCTION ravdic_ai_receipt_private.bind_request(p_request uuid,p_digest text,p_route text,p_contract text)
RETURNS boolean LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE existing ravdic_ai_receipt_private.bindings%ROWTYPE; svc public.ravdic_billing_services%ROWTYPE;
BEGIN
 IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' OR p_route IS NULL OR (p_contract IS NULL OR p_contract NOT IN('fixture-normalized-v1','fixture-nontoken-v1')) THEN RAISE EXCEPTION 'Invalid fixture binding' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.ravdic_usage_requests WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO existing FROM ravdic_ai_receipt_private.bindings WHERE request_id=p_request;
 IF FOUND THEN
  IF (existing.request_digest,existing.expected_route,existing.contract_version) IS DISTINCT FROM (p_digest,p_route,p_contract) THEN RAISE EXCEPTION 'Request binding conflict' USING ERRCODE='22023'; END IF;
  RETURN false;
 END IF;
 IF EXISTS(SELECT 1 FROM public.ravdic_usage_executions WHERE request_id=p_request) OR EXISTS(SELECT 1 FROM public.ravdic_usage_closures WHERE request_id=p_request) THEN RAISE EXCEPTION 'Binding required before dispatch' USING ERRCODE='22023'; END IF;
 SELECT s.* INTO svc FROM public.ravdic_usage_requests r JOIN public.ravdic_billing_services s USING(service_id) WHERE r.request_id=p_request FOR SHARE OF s;
 IF NOT FOUND OR svc.provider_key<>'synthetic' OR svc.model_key<>p_route OR NOT svc.is_enabled THEN RAISE EXCEPTION 'Fixture route unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO ravdic_ai_receipt_private.bindings(request_id,provider_namespace,expected_route,contract_version,request_digest) VALUES(p_request,'synthetic',p_route,p_contract,p_digest);
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_ai_receipt_private.review_required(p_request uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=''
AS $f$ SELECT EXISTS(SELECT 1 FROM ravdic_ai_receipt_private.reviews WHERE request_id=p_request OR peer_request_id=p_request) $f$;
CREATE FUNCTION ravdic_ai_receipt_private.status(p_request uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=''
AS $f$ SELECT CASE WHEN ravdic_ai_receipt_private.review_required(p_request) THEN 'review_required' WHEN EXISTS(SELECT 1 FROM ravdic_ai_receipt_private.claims WHERE request_id=p_request) THEN 'candidate_for_review' ELSE 'unclaimed' END $f$;
-- No provider is contacted; no price, usage item, settlement or ledger mutation occurs here.
-- Exact normalized counts are decimal strings, so fractional/negative/overflow/wide JS number data is not accepted.
CREATE FUNCTION ravdic_ai_receipt_private.record_receipt(p_request uuid,p_namespace text,p_external_id text,p_route text,p_contract text,p_usage jsonb)
RETURNS text LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE binding ravdic_ai_receipt_private.bindings%ROWTYPE; same_request ravdic_ai_receipt_private.claims%ROWTYPE; same_receipt ravdic_ai_receipt_private.claims%ROWTYPE;
DECLARE key text; v numeric; i numeric; o numeric; t numeric; cache numeric; reasoning numeric; digest text; report uuid; unbound_evidence boolean;
BEGIN
 IF p_external_id IS NULL OR length(p_external_id) NOT BETWEEN 1 AND 255 OR btrim(p_external_id)<>p_external_id OR p_namespace IS DISTINCT FROM 'synthetic' THEN RAISE EXCEPTION 'Invalid fixture receipt identity' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.ravdic_usage_requests WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO binding FROM ravdic_ai_receipt_private.bindings WHERE request_id=p_request;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.ravdic_usage_executions WHERE request_id=p_request) THEN RAISE EXCEPTION 'Receipt has no bound execution' USING ERRCODE='22023'; END IF;
 IF (binding.provider_namespace,binding.expected_route,binding.contract_version) IS DISTINCT FROM (p_namespace,p_route,p_contract) THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,p_namespace,p_external_id,'binding_mismatch') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 IF p_usage IS NULL OR jsonb_typeof(p_usage)<>'object' THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,p_namespace,p_external_id,'invalid_usage') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 IF p_contract='fixture-normalized-v1' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_usage))<>5 THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,p_namespace,p_external_id,'invalid_usage') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 FOREACH key IN ARRAY ARRAY['inputTokens','outputTokens','totalTokens','cachedInputTokens','reasoningOutputTokens'] LOOP
  IF jsonb_typeof(p_usage->key) IS DISTINCT FROM 'string' OR (p_usage->>key) !~ '^(0|[1-9][0-9]{0,18})$' THEN
   INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,p_namespace,p_external_id,'invalid_usage') ON CONFLICT DO NOTHING;
   RETURN 'review_required';
  END IF;
  v:=(p_usage->>key)::numeric;
  IF v>9223372036854775807::numeric THEN
   INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,p_namespace,p_external_id,'invalid_usage') ON CONFLICT DO NOTHING;
   RETURN 'review_required';
  END IF;
 END LOOP;
 i:=(p_usage->>'inputTokens')::numeric;o:=(p_usage->>'outputTokens')::numeric;t:=(p_usage->>'totalTokens')::numeric;cache:=(p_usage->>'cachedInputTokens')::numeric;reasoning:=(p_usage->>'reasoningOutputTokens')::numeric;
 IF i+o<>t OR cache>i OR reasoning>o THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,p_namespace,p_external_id,'invalid_usage') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 -- Canonical database-specific v1 encoding; no prompt, answer, secret or client-supplied digest.
 digest:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_array(p_namespace,p_external_id,p_route,p_contract,i::text,o::text,t::text,cache::text,reasoning::text)::text,'UTF8')),'hex');
 ELSE
  -- Synthetic non-token receipt has one exact unit, decimal quantity string, and bound task identity.
  IF p_contract IS DISTINCT FROM 'fixture-nontoken-v1' OR (SELECT count(*) FROM jsonb_object_keys(p_usage))<>3 OR jsonb_typeof(p_usage->'unit') IS DISTINCT FROM 'string' OR (p_usage->>'unit') NOT IN('image','video_second','character','search_credit') OR jsonb_typeof(p_usage->'taskId') IS DISTINCT FROM 'string' OR (p_usage->>'taskId') !~ '^[A-Za-z0-9_-]{1,128}$' OR jsonb_typeof(p_usage->'quantity') IS DISTINCT FROM 'string' OR (p_usage->>'quantity') !~ '^[1-9][0-9]{0,18}$' THEN
   INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,p_namespace,p_external_id,'invalid_usage') ON CONFLICT DO NOTHING;
   RETURN 'review_required';
  END IF;
  v:=(p_usage->>'quantity')::numeric;
  IF v>9223372036854775807::numeric THEN
   INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,reason) VALUES(p_request,p_namespace,p_external_id,'invalid_usage') ON CONFLICT DO NOTHING;
   RETURN 'review_required';
  END IF;
  digest:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_array(p_namespace,p_external_id,p_route,p_contract,p_usage->>'unit',v::text,p_usage->>'taskId')::text,'UTF8')),'hex');
 END IF;
 -- Request row lock above serializes same-request claims. Receipt advisory lock serializes across requests.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fixture-receipt:'||p_namespace||':'||p_external_id,0));
 SELECT * INTO same_request FROM ravdic_ai_receipt_private.claims WHERE request_id=p_request;
 SELECT * INTO same_receipt FROM ravdic_ai_receipt_private.claims WHERE provider_namespace=p_namespace AND external_report_id=p_external_id;
 -- Pre-gate/native history may already contain the same receipt ID (or another receipt for this request).
 -- A previously unpaired native report must never be treated as a fresh receipt, even if its payload appears identical.
 SELECT EXISTS(SELECT 1 FROM public.ravdic_usage_provider_reports pr JOIN public.ravdic_usage_requests r USING(request_id) JOIN public.ravdic_billing_services s USING(service_id)
  WHERE ((s.provider_key=p_namespace AND pr.external_report_id=p_external_id) OR pr.request_id=p_request)
    AND (same_receipt.report_id IS NULL OR pr.report_id<>same_receipt.report_id)
    AND (same_request.report_id IS NULL OR pr.report_id<>same_request.report_id)) INTO unbound_evidence;
 -- Preserve minimized evidence in actual native core; it intentionally retains differing payloads.
 report:=public.ravdic_record_provider_report(p_request,p_external_id,jsonb_build_object('route',p_route,'contract',p_contract,'normalizedUsage',p_usage,'digest',digest));
 IF same_receipt.request_id IS NOT NULL AND same_receipt.request_id<>p_request THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,peer_request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,same_receipt.request_id,p_namespace,p_external_id,digest,'cross_request_reuse') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 IF unbound_evidence AND same_request.request_id IS NULL THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,p_namespace,p_external_id,digest,'unbound_native_evidence') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 IF same_request.request_id IS NOT NULL THEN
  IF (same_request.provider_namespace,same_request.external_report_id) IS DISTINCT FROM (p_namespace,p_external_id) THEN
   INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,p_namespace,p_external_id,digest,'multiple_receipts') ON CONFLICT DO NOTHING;
   RETURN 'review_required';
  END IF;
  IF same_request.envelope_digest<>digest THEN
   INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,p_namespace,p_external_id,digest,'receipt_conflict') ON CONFLICT DO NOTHING;
   RETURN 'review_required';
  END IF;
  IF unbound_evidence THEN
   INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,p_namespace,p_external_id,digest,'unbound_native_evidence') ON CONFLICT DO NOTHING;
   RETURN 'review_required';
  END IF;
  IF ravdic_ai_receipt_private.review_required(p_request) THEN RETURN 'review_required'; END IF;
  RETURN 'identical_replay';
 END IF;
 IF EXISTS(SELECT 1 FROM public.ravdic_usage_closures WHERE request_id=p_request) THEN
  INSERT INTO ravdic_ai_receipt_private.reviews(request_id,provider_namespace,external_report_id,envelope_digest,reason) VALUES(p_request,p_namespace,p_external_id,digest,'late_unclaimed_receipt') ON CONFLICT DO NOTHING;
  RETURN 'review_required';
 END IF;
 IF ravdic_ai_receipt_private.review_required(p_request) THEN RETURN 'review_required'; END IF;
 INSERT INTO ravdic_ai_receipt_private.claims(request_id,provider_namespace,external_report_id,envelope_digest,report_id) VALUES(p_request,p_namespace,p_external_id,digest,report);
 RETURN 'candidate_for_review';
END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_receipt_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_receipt_private FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
