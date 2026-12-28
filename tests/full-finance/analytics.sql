-- Private, disposable analytics rehearsal, not a production reporting migration.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE SCHEMA ravdic_ai_analytics_private;
REVOKE ALL ON SCHEMA ravdic_ai_analytics_private FROM PUBLIC,anon,authenticated,service_role;
-- Exact synthetic service identifiers only. No inference from a name or shared provider slug.
CREATE TABLE ravdic_ai_analytics_private.dimensions(
 service_key text PRIMARY KEY, provider_key text NOT NULL, model_key text NOT NULL,
 family text NOT NULL, category text NOT NULL CHECK(category IN('text','image','video','audio','research','search'))
);
INSERT INTO ravdic_ai_analytics_private.dimensions VALUES
 ('fixture.text','synthetic','test-model','other','text'),
 ('fixture.image','synthetic','fixture-image','other','image'),
 ('fixture.video','synthetic','fixture-video','other','video'),
 ('fixture.tts','synthetic','fixture-tts','other','audio');
ALTER TABLE ravdic_ai_analytics_private.dimensions ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION ravdic_ai_analytics_private.summary(
 p_from timestamptz,p_until timestamptz,p_product text DEFAULT NULL,p_provider text DEFAULT NULL,
 p_model text DEFAULT NULL,p_family text DEFAULT NULL,p_category text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=''
AS $f$
DECLARE result jsonb;
BEGIN
 IF p_from IS NULL OR p_until IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_until) OR p_until<=p_from OR p_until-p_from>interval '93 days'
 OR EXISTS(SELECT 1 FROM unnest(ARRAY[p_product,p_provider,p_model,p_family,p_category]) AS x(v) WHERE v IS NOT NULL AND (length(v) NOT BETWEEN 1 AND 200 OR btrim(v)<>v))
 OR (p_category IS NOT NULL AND p_category NOT IN('text','image','video','audio','research','search','unknown')) THEN
 RAISE EXCEPTION 'Invalid analytics filter' USING ERRCODE='22023';
 END IF;
 WITH chosen AS MATERIALIZED (
   SELECT r.request_id,r.user_id,r.currency_code,r.created_at,s.product_key,s.provider_key,s.model_key,s.service_key,
    COALESCE(d.family,'unknown') AS family,COALESCE(d.category,'unknown') AS category
   FROM public.ravdic_usage_requests r JOIN public.ravdic_billing_services s USING(service_id)
   LEFT JOIN ravdic_ai_analytics_private.dimensions d ON (d.service_key,d.provider_key,d.model_key)=(s.service_key,s.provider_key,s.model_key)
   WHERE r.created_at>=p_from AND r.created_at<p_until AND r.currency_code='RUB'
   AND (p_product IS NULL OR s.product_key=p_product) AND (p_provider IS NULL OR s.provider_key=p_provider)
   AND (p_model IS NULL OR s.model_key=p_model) AND (p_family IS NULL OR COALESCE(d.family,'unknown')=p_family)
   AND (p_category IS NULL OR COALESCE(d.category,'unknown')=p_category)
 ), items AS (
   SELECT i.request_id,
   sum(i.quantity) FILTER(WHERE i.unit_key='input_token') AS input_tokens,
   sum(i.quantity) FILTER(WHERE i.unit_key='output_token') AS output_tokens,
   sum(i.quantity) FILTER(WHERE i.unit_key='image') AS images,
   sum(i.quantity) FILTER(WHERE i.unit_key='video_second') AS video_seconds,
   sum(i.quantity) FILTER(WHERE i.unit_key='character') AS characters
   FROM public.ravdic_usage_items i JOIN chosen c USING(request_id) GROUP BY i.request_id
 ), evidence AS (
   SELECT c.*,e.started_at,cl.status AS closure_status,cl.cost_atoms,cl.markup_atoms,st.amount_minor,st.created_at AS settled_at,st.compensation_atoms,
   (st.request_id IS NOT NULL) AS settled,(p.request_id IS NOT NULL) AS proof_exists,
   COALESCE(rec.identity_correct AND rec.ledger_correct,false) AS ledger_matched,
   ravdic_ai_receipt_private.review_required(c.request_id) AS review_required,
   EXISTS(SELECT 1 FROM ravdic_ai_receipt_private.reviews rr WHERE (rr.request_id=c.request_id OR rr.peer_request_id=c.request_id) AND rr.reason='task_failed') AS recorded_failed_task,
   COALESCE(p.receipt_digest=claim.envelope_digest AND p.provider_cost_atoms=cl.cost_atoms AND p.charged_minor=st.amount_minor AND cl.status='completed' AND st.usage_atoms=cl.total_atoms AND rec.identity_correct AND rec.ledger_correct,false) AS proof_matches,
   i.input_tokens,i.output_tokens,i.images,i.video_seconds,i.characters
   FROM chosen c
   LEFT JOIN public.ravdic_usage_executions e USING(request_id)
   LEFT JOIN public.ravdic_usage_closures cl USING(request_id)
   LEFT JOIN public.ravdic_usage_settlements st USING(request_id)
   LEFT JOIN public.ravdic_reconcile_usage_settlements() rec USING(request_id)
   LEFT JOIN ravdic_ai_receipt_private.settlement_proofs p USING(request_id)
   LEFT JOIN ravdic_ai_receipt_private.claims claim USING(request_id)
   LEFT JOIN items i USING(request_id)
 ), classified AS (
   SELECT *, (settled AND proof_exists AND proof_matches AND NOT review_required) AS verified,
   CASE WHEN review_required OR (settled AND (NOT ledger_matched OR (proof_exists AND NOT proof_matches))) THEN 'review_required'
        WHEN settled AND proof_exists AND proof_matches THEN 'verified_settled'
        WHEN settled THEN 'legacy_settled'
        WHEN closure_status='cancelled' THEN 'cancelled'
        WHEN started_at IS NOT NULL THEN 'pending'
        ELSE 'not_started' END AS state
   FROM evidence
 ), aggregates AS (
 SELECT GROUPING(product_key,provider_key,model_key,family,category,service_key)<>0 AS overall,
  product_key,provider_key,model_key,family,category,service_key,
  jsonb_build_object(
   'requests',count(*)::text,'uniqueUsers',count(DISTINCT user_id)::text,
   'startedRequests',count(*) FILTER(WHERE started_at IS NOT NULL)::text,
   'verifiedSettled',count(*) FILTER(WHERE state='verified_settled')::text,
   'legacySettled',count(*) FILTER(WHERE state='legacy_settled')::text,
   'reviewRequired',count(*) FILTER(WHERE state='review_required')::text,
   'cancelled',count(*) FILTER(WHERE state='cancelled')::text,
   'pending',count(*) FILTER(WHERE state='pending')::text,
   'notStarted',count(*) FILTER(WHERE state='not_started')::text,
   'settledRequests',count(*) FILTER(WHERE settled)::text,
   'settledLedgerDiscrepancies',count(*) FILTER(WHERE settled AND NOT ledger_matched)::text,
   'settledProofDiscrepancies',count(*) FILTER(WHERE settled AND proof_exists AND NOT proof_matches)::text,
   'reviewedSettlements',count(*) FILTER(WHERE settled AND review_required)::text,
   'unknownCostRequests',count(*) FILTER(WHERE started_at IS NOT NULL AND NOT verified)::text,
   'verifiedInputTokens',sum(input_tokens) FILTER(WHERE verified)::text,
   'verifiedOutputTokens',sum(output_tokens) FILTER(WHERE verified)::text,
   'verifiedImages',sum(images) FILTER(WHERE verified)::text,
   'verifiedVideoOperations',count(*) FILTER(WHERE verified AND category='video')::text,
   'verifiedVideoSeconds',sum(video_seconds) FILTER(WHERE verified)::text,
   'verifiedAudioOperations',count(*) FILTER(WHERE verified AND category='audio')::text,
   'verifiedAudioCharacters',sum(characters) FILTER(WHERE verified)::text,
   'verifiedResearchOperations',count(*) FILTER(WHERE verified AND category='research')::text,
   'verifiedSearchOperations',count(*) FILTER(WHERE verified AND category='search')::text,
   'verifiedCostAtoms',sum(cost_atoms) FILTER(WHERE verified)::text,
   'verifiedMarkupAtoms',sum(markup_atoms) FILTER(WHERE verified)::text,
   'recordedWalletChargeMinor',sum(amount_minor) FILTER(WHERE settled AND ledger_matched)::text,
   'recordedCompensationAtoms',sum(compensation_atoms) FILTER(WHERE settled AND ledger_matched)::text,
   'recordedFailedTasks',count(*) FILTER(WHERE recorded_failed_task)::text,
   'averageSettlementMillis',round(avg(extract(epoch FROM settled_at-started_at)*1000) FILTER(WHERE verified AND started_at IS NOT NULL AND settled_at>=started_at),3)::text,
   'averageProviderResponseMillis',NULL,'providerErrorCount',NULL,'cashRevenueMinor',NULL,'netProfitMinor',NULL
  ) AS metric
 FROM classified GROUP BY GROUPING SETS((),(product_key,provider_key,model_key,family,category,service_key))
 ) SELECT jsonb_build_object('currency','RUB','atomsPerRub','1000000000000000','minorPerRub','100','cohort','request_created_at_half_open','verification','synthetic_receipts_only','runtimeEnabled',false,
 'total',(SELECT metric FROM aggregates WHERE overall),
 'groups',COALESCE((SELECT jsonb_agg(jsonb_build_object('product',product_key,'provider',provider_key,'model',model_key,'family',family,'category',category,'service',service_key,'metrics',metric) ORDER BY product_key,provider_key,model_key,service_key) FROM aggregates WHERE NOT overall),'[]'::jsonb)) INTO result;
 RETURN result;
END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_analytics_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_analytics_private FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
