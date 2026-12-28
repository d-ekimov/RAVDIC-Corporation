\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
CREATE FUNCTION pg_temp.check_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $f$;
CREATE FUNCTION pg_temp.analytics(p_model text DEFAULT NULL,p_category text DEFAULT NULL,p_family text DEFAULT NULL,p_product text DEFAULT NULL,p_provider text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $f$
 SELECT ravdic_ai_analytics_private.summary(clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 second',p_product,p_provider,p_model,p_family,p_category)
$f$;
-- A new fully matched synthetic text settlement, independent of previous disputed one.
DO $f$ DECLARE s uuid; q record; request uuid; result jsonb; BEGIN
 SELECT service_id INTO s FROM public.ravdic_billing_services WHERE service_key='fixture.text';
 request:=(ravdic_ai_receipt_private.prepare_text('10000000-0000-4000-8000-000000000002',s,'fixture-worker-analytics-verified',repeat('8',64),'test-model',1000,1000,clock_timestamp()+interval '1 hour')->>'requestId')::uuid;
 SELECT * INTO q FROM ravdic_ai_receipt_private.quote_text(request,1000,1000);
 result:=ravdic_ai_receipt_private.finish_text(request,'fixture-analytics-receipt','test-model',jsonb_build_object('inputTokens','1000','outputTokens','1000','totalTokens','2000','cachedInputTokens','0','reasoningOutputTokens','0'),q.cost_atoms::text);
 PERFORM pg_temp.check_true(result->>'status'='settled','new synthetic clean text settlement');
END $f$;
DO $f$ DECLARE x jsonb; t jsonb; raw bigint; verified bigint; BEGIN
 x:=pg_temp.analytics();t:=x->'total';
 SELECT count(*) INTO raw FROM public.ravdic_usage_requests WHERE created_at>=clock_timestamp()-interval '1 day' AND currency_code='RUB';
 SELECT count(*) INTO verified FROM ravdic_ai_receipt_private.settlement_proofs p WHERE NOT ravdic_ai_receipt_private.review_required(p.request_id);
 PERFORM pg_temp.check_true((t->>'requests')::bigint=raw,'requests counted once despite multi-unit/receipt/review joins');
 PERFORM pg_temp.check_true((t->>'verifiedSettled')::bigint=verified AND verified>=4,'clean proof versus review/legacy split');
 PERFORM pg_temp.check_true((t->>'uniqueUsers')::bigint=(SELECT count(DISTINCT user_id) FROM public.ravdic_usage_requests WHERE created_at>=clock_timestamp()-interval '1 day' AND currency_code='RUB'),'unique users counted globally rather than summed across model groups');
 PERFORM pg_temp.check_true((t->>'requests')::bigint=(SELECT sum((g->'metrics'->>'requests')::bigint) FROM jsonb_array_elements(x->'groups') g),'group request totals reconcile');
 PERFORM pg_temp.check_true((t->>'requests')::bigint=(t->>'verifiedSettled')::bigint+(t->>'legacySettled')::bigint+(t->>'reviewRequired')::bigint+(t->>'cancelled')::bigint+(t->>'pending')::bigint+(t->>'notStarted')::bigint,'status buckets partition cohort');
 PERFORM pg_temp.check_true((t->>'recordedWalletChargeMinor')::numeric=(SELECT sum(st.amount_minor) FROM public.ravdic_usage_settlements st JOIN public.ravdic_reconcile_usage_settlements() r USING(request_id) WHERE r.identity_correct AND r.ledger_correct),'ledger-backed wallet debits reconcile including disputed prior charge');
 PERFORM pg_temp.check_true((t->>'settledLedgerDiscrepancies')::bigint=0 AND (t->>'settledProofDiscrepancies')::bigint=0 AND (t->>'reviewedSettlements')::bigint>=1,'separate matched ledger, proof discrepancy and quarantined settlements');
 PERFORM pg_temp.check_true((t->>'reviewRequired')::bigint>=6 AND (t->>'unknownCostRequests')::bigint>0,'ambiguity not treated as free usage');
 PERFORM pg_temp.check_true((t->>'recordedFailedTasks')::bigint>=1 AND t->'providerErrorCount'='null'::jsonb AND t->'averageProviderResponseMillis'='null'::jsonb,'explicit task failure distinct from missing response/error telemetry');
 PERFORM pg_temp.check_true(t->'cashRevenueMinor'='null'::jsonb AND t->'netProfitMinor'='null'::jsonb AND x->>'runtimeEnabled'='false','wallet debit and markup never called cash revenue or net profit');
 PERFORM pg_temp.check_true(x::text NOT LIKE '%10000000-0000-4000-8000-%' AND x::text NOT LIKE '%fixture-analytics-receipt%' AND x::text NOT LIKE '%fixture-worker-success%','no user identifiers, receipt IDs or request keys in aggregate');
END $f$;
DO $f$ DECLARE x jsonb; BEGIN
 x:=pg_temp.analytics('fixture-image','image','other','ai_studio','synthetic')->'total';
 PERFORM pg_temp.check_true(x->>'verifiedImages'='1' AND x->>'verifiedCostAtoms'='1750000000000000' AND x->>'verifiedMarkupAtoms'='87500000000000','image source cost and exact markup only once, despite repeat and six review paths');
 PERFORM pg_temp.check_true(x->>'recordedWalletChargeMinor'='183' AND (x->>'unknownCostRequests')::bigint>=6,'image wallet carry separated from exact source cost and unknown requests');
 x:=pg_temp.analytics('fixture-video','video')->'total';
 PERFORM pg_temp.check_true(x->>'verifiedVideoOperations'='1' AND x->>'verifiedVideoSeconds'='3' AND x->>'verifiedCostAtoms'='21000000000000000' AND x->>'verifiedMarkupAtoms'='1050000000000000','video count and seconds distinct, exact settled atoms');
 x:=pg_temp.analytics('fixture-tts','audio')->'total';
 PERFORM pg_temp.check_true(x->>'verifiedAudioOperations'='1' AND x->>'verifiedAudioCharacters'='22' AND x->>'verifiedCostAtoms'='19800000000000' AND x->>'verifiedMarkupAtoms'='990000000000','TTS recorded characters and 5 percent exact');
 x:=pg_temp.analytics('test-model','text')->'total';
 PERFORM pg_temp.check_true(x->>'verifiedInputTokens'='1000' AND x->>'verifiedOutputTokens'='1000' AND x->>'verifiedSettled'='1' AND (x->>'reviewedSettlements')::bigint>=1,'text input/output counted without duplicate total or disputed proof');
 x:=pg_temp.analytics('nonexistent','text')->'total';
 PERFORM pg_temp.check_true(x->>'requests'='0' AND x->'verifiedCostAtoms'='null'::jsonb AND x->'recordedWalletChargeMinor'='null'::jsonb AND x->'verifiedInputTokens'='null'::jsonb,'empty filtered cohort does not fabricate zero cost or tokens');
 PERFORM pg_temp.check_true((pg_temp.analytics('fixture-image','video')->'total'->>'requests')='0' AND (pg_temp.analytics(NULL,NULL,NULL,'nonexistent')->'total'->>'requests')='0' AND (pg_temp.analytics(NULL,NULL,NULL,NULL,'nonexistent')->'total'->>'requests')='0','strict category, product and provider filters');
END $f$;
DO $f$ DECLARE t timestamptz; a jsonb; b jsonb; BEGIN
 SELECT created_at INTO t FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-worker-analytics-verified';
 a:=ravdic_ai_analytics_private.summary(t,t+interval '1 microsecond','ai_studio','synthetic','test-model','other','text');
 b:=ravdic_ai_analytics_private.summary(t-interval '1 microsecond',t,'ai_studio','synthetic','test-model','other','text');
 PERFORM pg_temp.check_true((a->'total'->>'requests')='1' AND (b->'total'->>'requests')='0','half-open UTC time filter boundary');
 BEGIN PERFORM ravdic_ai_analytics_private.summary(t,t+interval '94 days'); RAISE EXCEPTION 'unbounded period accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM ravdic_ai_analytics_private.summary(t,t); RAISE EXCEPTION 'empty period accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 RAISE NOTICE 'PASS: invalid and overlong period rejected';
END $f$;
SELECT pg_temp.check_true(NOT has_schema_privilege('authenticated','ravdic_ai_analytics_private','USAGE') AND NOT has_function_privilege('authenticated','ravdic_ai_analytics_private.summary(timestamptz,timestamptz,text,text,text,text,text)','EXECUTE') AND NOT has_function_privilege('service_role','ravdic_ai_analytics_private.summary(timestamptz,timestamptz,text,text,text,text,text)','EXECUTE'),'no browser, service-role or public aggregate endpoint');
SELECT pg_temp.check_true((SELECT bool_and(balance_correct AND reserve_correct) FROM public.ravdic_reconcile_wallets()) AND (SELECT bool_and(remainder_correct) FROM public.ravdic_reconcile_billing_accumulators()),'analytics reading preserves native reconciliation');
