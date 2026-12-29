-- Rollback-only actual-ledger reporting candidate. No provider receipt proof is assumed.
-- Depends on current-session AI admin gate, text and media variant registries, existing finance
-- kernel. Not a commercial report, no new ledger/provider writes or production activation.
BEGIN;
CREATE SCHEMA ravdic_ai_ledger_analytics_private;
REVOKE ALL ON SCHEMA ravdic_ai_ledger_analytics_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_ai_ledger_analytics_private.control(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),review_enabled boolean NOT NULL DEFAULT false);
INSERT INTO ravdic_ai_ledger_analytics_private.control DEFAULT VALUES;
ALTER TABLE ravdic_ai_ledger_analytics_private.control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_ledger_analytics_private FROM PUBLIC,anon,authenticated,service_role;

-- Exact immutable service identity: text provider route or variant billing identity.
-- Never infer category from a display name, shared provider slug, or account data.
CREATE FUNCTION ravdic_ai_ledger_analytics_private.dimensions()
RETURNS TABLE(service_id uuid,model_id text,family text,category text,identity_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 WITH candidates AS (
 SELECT s.service_id,r.model_id,r.family_key family,r.category
 FROM public.ravdic_billing_services s JOIN ravdic_ai_catalog_private.routes r
 ON (r.product_key,r.provider_key,r.provider_model_key)=(s.product_key,s.provider_key,s.model_key)
 WHERE r.category='text'
 UNION
 SELECT s.service_id,m.model_id,'other'::text,m.category
 FROM public.ravdic_billing_services s JOIN ravdic_ai_media_catalog_private.modes m
 ON (m.product_key,m.provider_key,m.billing_identity,m.billing_identity)=(s.product_key,s.provider_key,s.service_key,s.model_key)
 ), grouped AS (
 SELECT service_id,count(*) n,min(model_id) model_id,min(family) family,min(category) category FROM candidates GROUP BY service_id
 )
 SELECT s.service_id,CASE WHEN g.n=1 THEN g.model_id ELSE s.model_key END,
 CASE WHEN g.n=1 THEN g.family ELSE 'unknown' END,CASE WHEN g.n=1 THEN g.category ELSE 'unknown' END,
 CASE WHEN g.n=1 THEN 'exact_registry' WHEN g.n>1 THEN 'ambiguous' ELSE 'unmapped' END
 FROM public.ravdic_billing_services s LEFT JOIN grouped g USING(service_id)
$f$;

-- Legacy job telemetry is explicitly separate from the wallet cohort. Never add task counts to
-- wallet requests: there is no proven one-to-one binding yet. No prompts, URLs, source contents
-- or reported provider cost are selected. Counts are task/call records, not generated file counts.
CREATE FUNCTION ravdic_ai_ledger_analytics_private.legacy_jobs(p_from timestamptz,p_until timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE media jsonb;research jsonb;BEGIN
 IF (SELECT count(*) FROM (SELECT 1 FROM public.media_generation_tasks WHERE created_at>=p_from AND created_at<p_until LIMIT 50001) x)>50000
 OR (SELECT count(*) FROM (SELECT 1 FROM public.research_jobs WHERE created_at>=p_from AND created_at<p_until LIMIT 50001) x)>50000
 OR (SELECT count(*) FROM (SELECT 1 FROM public.research_calls c JOIN public.research_jobs j ON j.id=c.job_id WHERE j.created_at>=p_from AND j.created_at<p_until LIMIT 200001) x)>200000 THEN
 RAISE EXCEPTION 'Narrow analytics period' USING ERRCODE='22023';END IF;
 WITH kinds(kind) AS (VALUES('image'),('video'),('audio')), stats AS (
 SELECT kind,count(*) requests,count(*) FILTER(WHERE status='success') successful,count(*) FILTER(WHERE status='error') failed,
 count(*) FILTER(WHERE status IN('unknown','archived_unknown')) unknown,count(*) FILTER(WHERE status IN('dispatching','processing')) active,
 count(*) FILTER(WHERE status='result_unavailable') result_unavailable,count(*) FILTER(WHERE archived) archived
 FROM public.media_generation_tasks WHERE created_at>=p_from AND created_at<p_until GROUP BY kind)
 SELECT jsonb_agg(jsonb_build_object('kind',k.kind,'jobs',coalesce(s.requests,0)::text,'successful',coalesce(s.successful,0)::text,'failed',coalesce(s.failed,0)::text,'unknown',coalesce(s.unknown,0)::text,'active',coalesce(s.active,0)::text,'resultUnavailable',coalesce(s.result_unavailable,0)::text,'archived',coalesce(s.archived,0)::text) ORDER BY k.kind)
 INTO media FROM kinds k LEFT JOIN stats s USING(kind);
 WITH modes(mode) AS (VALUES('web'),('deep')), jobs AS MATERIALIZED(SELECT id,mode,status FROM public.research_jobs WHERE created_at>=p_from AND created_at<p_until),
 stats AS (SELECT mode,count(*) requests,count(*) FILTER(WHERE status='ready') ready,count(*) FILTER(WHERE status='failed') failed,count(*) FILTER(WHERE status='cancelled') cancelled,count(*) FILTER(WHERE status='unknown') unknown,count(*) FILTER(WHERE status IN('queued','running')) active FROM jobs GROUP BY mode),
 calls AS (SELECT j.mode,count(*) calls,count(*) FILTER(WHERE c.status='succeeded') succeeded,count(*) FILTER(WHERE c.status='failed') failed,count(*) FILTER(WHERE c.status='unknown') unknown,count(*) FILTER(WHERE c.status='requested') pending FROM public.research_calls c JOIN jobs j ON j.id=c.job_id GROUP BY j.mode)
 SELECT jsonb_agg(jsonb_build_object('mode',m.mode,'jobs',coalesce(s.requests,0)::text,'ready',coalesce(s.ready,0)::text,'failed',coalesce(s.failed,0)::text,'cancelled',coalesce(s.cancelled,0)::text,'unknown',coalesce(s.unknown,0)::text,'active',coalesce(s.active,0)::text,
 'recordedCalls',coalesce(c.calls,0)::text,'successfulCalls',coalesce(c.succeeded,0)::text,'failedCalls',coalesce(c.failed,0)::text,'unknownCalls',coalesce(c.unknown,0)::text,'pendingCalls',coalesce(c.pending,0)::text) ORDER BY m.mode)
 INTO research FROM modes m LEFT JOIN stats s USING(mode) LEFT JOIN calls c USING(mode);
 RETURN jsonb_build_object('cohort','job_created_at_half_open','notAdditiveToWallet',true,'verifiedProviderCostAtoms',NULL,'verifiedSearchOperations',NULL,'media',media,'research',research);
END $f$;

CREATE FUNCTION ravdic_ai_ledger_analytics_private.summary(p_from timestamptz,p_until timestamptz,p_product text DEFAULT NULL,p_provider text DEFAULT NULL,p_model text DEFAULT NULL,p_family text DEFAULT NULL,p_category text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE registered text;groups_json jsonb;total_json jsonb;legacy jsonb;BEGIN
 PERFORM ravdic_ai_catalog_private.assert_access('finance.reports_read');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 IF NOT coalesce((SELECT review_enabled FROM ravdic_ai_ledger_analytics_private.control WHERE singleton),false) THEN RETURN jsonb_build_object('version',2,'reviewEnabled',false,'runtimeEnabled',false,'verification','ledger_only_provider_unverified','currency','RUB','cohort','request_created_at_half_open','registeredAccounts',NULL,'total',NULL,'groups','[]'::jsonb,'legacyJobs',NULL);END IF;
 IF p_from IS NULL OR p_until IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_until) OR p_until<=p_from OR p_until-p_from>interval '93 days'
 OR EXISTS(SELECT 1 FROM unnest(ARRAY[p_product,p_provider,p_model,p_family,p_category]) x(v) WHERE v IS NOT NULL AND (length(v) NOT BETWEEN 1 AND 200 OR v!~'^[A-Za-z0-9][A-Za-z0-9._:-]*$'))
 OR (p_family IS NOT NULL AND p_family NOT IN('openai','deepseek','gemini','grok','other','unknown'))
 OR (p_category IS NOT NULL AND p_category NOT IN('text','image','video','audio','research','search','unknown')) THEN RAISE EXCEPTION 'Invalid analytics filter' USING ERRCODE='22023';END IF;
 IF (SELECT count(*) FROM (SELECT 1 FROM public.ravdic_usage_requests r WHERE r.currency_code='RUB' AND r.created_at>=p_from AND r.created_at<p_until LIMIT 50001) x)>50000 THEN RAISE EXCEPTION 'Narrow analytics period' USING ERRCODE='22023';END IF;
 -- Current permission only. Registered confirmed account count is all-time, separate from
 -- distinct request users in the selected cohort, and absent without user-read permission.
 IF public.ravdic_has_permission('users.read') IS TRUE THEN
  SELECT count(*)::text INTO registered FROM auth.users WHERE deleted_at IS NULL AND is_anonymous IS FALSE AND confirmed_at IS NOT NULL;
 END IF;
 WITH chosen AS MATERIALIZED (
 SELECT r.request_id,r.user_id,r.created_at,s.service_id,s.product_key,s.provider_key,s.service_key,d.model_id,d.family,d.category,d.identity_status
 FROM public.ravdic_usage_requests r JOIN public.ravdic_billing_services s USING(service_id) JOIN ravdic_ai_ledger_analytics_private.dimensions() d USING(service_id)
 WHERE r.currency_code='RUB' AND r.created_at>=p_from AND r.created_at<p_until
 AND (p_product IS NULL OR s.product_key=p_product) AND (p_provider IS NULL OR s.provider_key=p_provider) AND (p_model IS NULL OR d.model_id=p_model)
 AND (p_family IS NULL OR d.family=p_family) AND (p_category IS NULL OR d.category=p_category)
 ), price_checks AS (
 SELECT p.request_id,count(*) price_count,bool_and(coalesce(k.identity_correct AND k.version_correct,false)) price_valid,
 bool_and(EXISTS(SELECT 1 FROM public.ravdic_usage_items u WHERE u.request_id=p.request_id AND u.unit_key=p.unit_key AND u.price_id=p.price_id)) all_units_present
 FROM public.ravdic_usage_request_prices p JOIN chosen c USING(request_id)
 LEFT JOIN public.ravdic_reconcile_usage_prices() k ON (k.request_id,k.unit_key,k.price_id)=(p.request_id,p.unit_key,p.price_id)
 GROUP BY p.request_id
 ), item_checks AS (
 SELECT i.request_id,count(*) item_count,bool_and(coalesce(k.calculation_correct,false)) item_valid,
 sum(i.quantity) FILTER(WHERE unit_key='input_token') input_tokens,sum(i.quantity) FILTER(WHERE unit_key='output_token') output_tokens,sum(i.quantity) FILTER(WHERE unit_key='cached_token') cached_tokens,
 sum(i.quantity) FILTER(WHERE unit_key='image') images,sum(i.quantity) FILTER(WHERE unit_key='video_second') video_seconds,sum(i.quantity) FILTER(WHERE unit_key='character') characters,
 sum(i.quantity) FILTER(WHERE unit_key='audio_second') audio_seconds,sum(i.quantity) FILTER(WHERE unit_key='request') request_units
 FROM public.ravdic_usage_items i JOIN chosen c USING(request_id) LEFT JOIN public.ravdic_reconcile_usage_items() k ON (k.usage_id,k.request_id)=(i.usage_id,i.request_id) GROUP BY i.request_id
 ), evidence AS (
 SELECT c.*,e.started_at,cl.status closure_status,cl.cost_atoms,cl.markup_atoms,st.amount_minor,st.compensation_atoms,st.created_at settled_at,st.request_id IS NOT NULL settled,
 coalesce(rs.identity_correct AND rs.ledger_correct,false) ledger_matched,
 coalesce(rc.amount_correct AND rc.settlement_correct,false) closure_matched,
 coalesce(p.price_valid AND p.all_units_present AND i.item_valid AND p.price_count=i.item_count AND p.price_count>0,false) internal_matched,
 h.status hold_status,h.expires_at,i.item_count,i.input_tokens,i.output_tokens,i.cached_tokens,i.images,i.video_seconds,i.characters,i.audio_seconds,i.request_units
 FROM chosen c LEFT JOIN public.ravdic_usage_executions e USING(request_id) LEFT JOIN public.ravdic_usage_closures cl USING(request_id)
 LEFT JOIN public.ravdic_usage_settlements st USING(request_id) LEFT JOIN public.ravdic_reconcile_usage_settlements() rs USING(request_id)
 LEFT JOIN public.ravdic_reconcile_usage_closures() rc USING(request_id)
 LEFT JOIN public.ravdic_usage_reservations res USING(request_id) LEFT JOIN public.ravdic_wallet_holds h ON h.hold_id=res.hold_id
 LEFT JOIN price_checks p USING(request_id) LEFT JOIN item_checks i USING(request_id)
 ), classified AS (
 SELECT *,
 CASE WHEN settled THEN CASE WHEN ledger_matched AND closure_matched AND internal_matched AND closure_status='completed' THEN 'ledger_settled' ELSE 'review' END
 WHEN closure_status='cancelled' AND closure_matched AND started_at IS NULL AND coalesce(item_count,0)=0 THEN 'cancelled'
 WHEN closure_status IS NOT NULL OR (started_at IS NOT NULL AND (hold_status IS DISTINCT FROM 'active' OR expires_at IS NULL OR expires_at<=statement_timestamp())) OR (started_at IS NULL AND coalesce(item_count,0)>0) THEN 'review'
 WHEN started_at IS NOT NULL THEN 'pending'
 WHEN hold_status='active' AND expires_at>statement_timestamp() THEN 'reserved'
 ELSE 'not_started' END bucket
 FROM evidence
 ), metrics AS (
 SELECT product_key,provider_key,model_id,family,category,service_id,service_key,identity_status,grouping(service_id)=1 is_total,
 jsonb_build_object('requests',count(*)::text,'uniqueUsers',count(DISTINCT user_id)::text,'startedRequests',count(*) FILTER(WHERE started_at IS NOT NULL)::text,
 'ledgerSettled',count(*) FILTER(WHERE bucket='ledger_settled')::text,'reviewRequired',count(*) FILTER(WHERE bucket='review')::text,'cancelled',count(*) FILTER(WHERE bucket='cancelled')::text,
 'pending',count(*) FILTER(WHERE bucket='pending')::text,'reservedNotStarted',count(*) FILTER(WHERE bucket='reserved')::text,'notStarted',count(*) FILTER(WHERE bucket='not_started')::text,
 'settledRequests',count(*) FILTER(WHERE settled)::text,'ledgerDiscrepancies',count(*) FILTER(WHERE settled AND NOT ledger_matched)::text,
 'internalDiscrepancies',count(*) FILTER(WHERE settled AND (NOT closure_matched OR NOT internal_matched OR closure_status IS DISTINCT FROM 'completed'))::text,
 'providerCostUnknownRequests',count(*) FILTER(WHERE started_at IS NOT NULL OR settled OR coalesce(item_count,0)>0)::text,
 'recordedWalletChargeMinor',(sum(amount_minor) FILTER(WHERE settled AND ledger_matched))::text,
 'recordedCalculatedCostAtoms',(sum(cost_atoms) FILTER(WHERE bucket='ledger_settled'))::text,
 'recordedCalculatedMarkupAtoms',(sum(markup_atoms) FILTER(WHERE bucket='ledger_settled'))::text,
 'recordedCompensationAtoms',(sum(compensation_atoms) FILTER(WHERE settled AND ledger_matched))::text,
 'recordedInputTokens',(sum(input_tokens) FILTER(WHERE bucket='ledger_settled'))::text,'recordedOutputTokens',(sum(output_tokens) FILTER(WHERE bucket='ledger_settled'))::text,
 'recordedCachedTokens',(sum(cached_tokens) FILTER(WHERE bucket='ledger_settled'))::text,'recordedImages',(sum(images) FILTER(WHERE bucket='ledger_settled'))::text,
 'recordedVideoSeconds',(sum(video_seconds) FILTER(WHERE bucket='ledger_settled'))::text,'recordedCharacters',(sum(characters) FILTER(WHERE bucket='ledger_settled'))::text,
 'recordedAudioSeconds',(sum(audio_seconds) FILTER(WHERE bucket='ledger_settled'))::text,'recordedRequestUnits',(sum(request_units) FILTER(WHERE bucket='ledger_settled'))::text,
 'averageSettlementMillis',(round(avg(extract(epoch FROM settled_at-started_at)*1000) FILTER(WHERE bucket='ledger_settled' AND started_at IS NOT NULL AND settled_at>=started_at),3))::text,
 'verifiedProviderCostAtoms',NULL,'verifiedProviderUsage',NULL,'verifiedSearchOperations',NULL,'providerErrorCount',NULL,'averageProviderResponseMillis',NULL,'cashRevenueMinor',NULL,'netProfitMinor',NULL) AS data
 FROM classified GROUP BY GROUPING SETS ((product_key,provider_key,model_id,family,category,service_id,service_key,identity_status),())
 )
 SELECT (SELECT data FROM metrics WHERE is_total),
 coalesce((SELECT jsonb_agg(jsonb_build_object('product',product_key,'provider',provider_key,'model',model_id,'family',family,'category',category,'serviceId',service_id,'service',service_key,'identityStatus',identity_status,'metrics',data) ORDER BY product_key,provider_key,model_id,service_id) FROM metrics WHERE NOT is_total),'[]'::jsonb)
 INTO total_json,groups_json;
 IF jsonb_array_length(groups_json)>500 THEN RAISE EXCEPTION 'Narrow analytics group filter' USING ERRCODE='22023';END IF;
 IF (p_product IS NULL OR p_product='ai_studio') AND p_provider IS NULL AND p_model IS NULL AND p_family IS NULL AND p_category IS NULL THEN legacy:=ravdic_ai_ledger_analytics_private.legacy_jobs(p_from,p_until);END IF;
 RETURN jsonb_build_object('version',2,'reviewEnabled',true,'runtimeEnabled',false,'verification','ledger_only_provider_unverified','currency','RUB','cohort','request_created_at_half_open','registeredAccounts',registered,'total',total_json,'groups',groups_json,'legacyJobs',legacy);
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_ledger_analytics_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.ravdic_ai_admin_ledger_summary_v2(p_from timestamptz,p_until timestamptz,p_product text DEFAULT NULL,p_provider text DEFAULT NULL,p_model text DEFAULT NULL,p_family text DEFAULT NULL,p_category text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $f$ SELECT ravdic_ai_ledger_analytics_private.summary(p_from,p_until,p_product,p_provider,p_model,p_family,p_category) $f$;
REVOKE ALL ON FUNCTION public.ravdic_ai_admin_ledger_summary_v2(timestamptz,timestamptz,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
-- Future exact reviewed read-only grant. Does not expose a user identifier or any provider proof.
ROLLBACK;
