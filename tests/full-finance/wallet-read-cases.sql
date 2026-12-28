\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
CREATE FUNCTION pg_temp.check_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $f$;
CREATE FUNCTION pg_temp.snapshot(p_expected uuid DEFAULT auth.uid()) RETURNS jsonb LANGUAGE sql AS $f$ SELECT public.ravdic_wallet_snapshot_candidate_v1(p_expected,'RUB') $f$;
CREATE FUNCTION pg_temp.history(p_kind text,p_limit integer,p_time timestamptz DEFAULT NULL,p_id uuid DEFAULT NULL,p_expected uuid DEFAULT auth.uid()) RETURNS jsonb LANGUAGE sql AS $f$ SELECT public.ravdic_wallet_history_candidate_v1(p_expected,'RUB',p_kind,p_limit,p_time,p_id) $f$;
CREATE FUNCTION pg_temp.denied(p_expected uuid) RETURNS boolean LANGUAGE plpgsql AS $f$ BEGIN
 BEGIN PERFORM pg_temp.snapshot(p_expected);RETURN false;EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM pg_temp.history('ledger',2,NULL,NULL,p_expected);RETURN false;EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RETURN true;
END $f$;
-- Only synthetic pending records; no provider, deposit or successful payment created.
INSERT INTO public.ravdic_payment_providers(provider_key,name,is_enabled) VALUES('fixture_provider','Fixture provider',false);
DO $f$ DECLARE before_count bigint;BEGIN
 SELECT count(*) INTO before_count FROM public.ravdic_wallet_ledger;
 INSERT INTO public.ravdic_payments(payment_id,user_id,provider_key,currency_code,amount_minor,external_payment_id,idempotency_key,status,created_at)
 VALUES('60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','fixture_provider','RUB',123,'fixture-external-a','fixture-payment-a','pending','2026-12-28 15:00:00+00'),
 ('60000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','fixture_provider','RUB',456,'fixture-external-b','fixture-payment-b','pending','2026-12-28 15:00:00+00');
 PERFORM pg_temp.check_true((SELECT count(*)=before_count FROM public.ravdic_wallet_ledger),'synthetic pending payment does not credit wallet');
END $f$;
INSERT INTO auth.sessions(id,user_id,aal) VALUES('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','aal1');
INSERT INTO auth.users(id,email_confirmed_at) VALUES('10000000-0000-4000-8000-000000000004',now());
INSERT INTO auth.sessions(id,user_id,aal) VALUES('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004','aal1');
UPDATE auth.sessions SET aal='aal1' WHERE id='20000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1","session_id":"20000000-0000-4000-8000-000000000002"}',false);
DO $f$ DECLARE x jsonb; w record;first jsonb;second jsonb; pay jsonb; BEGIN
 x:=pg_temp.snapshot();SELECT balance_minor,reserved_minor INTO w FROM public.ravdic_wallets WHERE user_id=auth.uid() AND currency_code='RUB';
 PERFORM pg_temp.check_true(x->>'state'='ready' AND (x->>'balanceMinor')::bigint=w.balance_minor AND (x->>'reservedMinor')::bigint=w.reserved_minor AND (x->>'availableMinor')::bigint=w.balance_minor-w.reserved_minor AND x->>'commercialEnabled'='false','own wallet totals and availability match native books without enabling payment');
 PERFORM pg_temp.check_true((SELECT sum((f->>'balanceMinor')::bigint) FROM jsonb_array_elements(x->'funds') f)=w.balance_minor AND (SELECT sum((f->>'reservedMinor')::bigint) FROM jsonb_array_elements(x->'funds') f)=w.reserved_minor,'cash and bonus balances reconcile to same wallet');
 PERFORM pg_temp.check_true(x::text NOT LIKE '%10000000-0000-4000-8000-%','wallet aggregate exposes no internal subject');
 first:=pg_temp.history('ledger',2);
 PERFORM pg_temp.check_true(jsonb_array_length(first->'rows')=2 AND first->'next'<>'null'::jsonb,'bounded own ledger page returns cursor');
 second:=pg_temp.history('ledger',2,(first->'next'->>'createdAt')::timestamptz,(first->'next'->>'id')::uuid);
 PERFORM pg_temp.check_true(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(first->'rows') a JOIN jsonb_array_elements(second->'rows') b ON a->>'id'=b->>'id'),'stable keyset pages do not duplicate transactions');
 PERFORM pg_temp.check_true(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(first->'rows') a WHERE NOT EXISTS(SELECT 1 FROM public.ravdic_wallet_ledger l WHERE l.entry_id=(a->>'id')::uuid AND l.user_id=auth.uid())),'ledger entries belong only to current subject');
 PERFORM pg_temp.check_true(first::text NOT LIKE '%idempotency%' AND first::text NOT LIKE '%fixture-worker%' AND first::text NOT LIKE '%description%','ledger transport omits private descriptions and idempotency keys');
 pay:=pg_temp.history('payments',20);
 PERFORM pg_temp.check_true(jsonb_array_length(pay->'rows')=1 AND pay->'rows'->0->>'status'='pending' AND pay->'rows'->0->>'amountMinor'='123' AND pay::text NOT LIKE '%fixture-external%' AND pay::text NOT LIKE '%fixture-payment-b%','own pending payment status only, no external payment ID or secrets');
 BEGIN PERFORM pg_temp.history('payments',2,'2026-12-28 15:00:00+00','60000000-0000-4000-8000-000000000002');RAISE EXCEPTION 'foreign cursor accepted';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'Invalid history cursor' THEN RAISE;END IF;END;
 RAISE NOTICE 'PASS: foreign payment cursor rejected';
 BEGIN PERFORM pg_temp.history('ledger',51);RAISE EXCEPTION 'unbounded accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 RAISE NOTICE 'PASS: history page bound enforced';
END $f$;
SELECT pg_temp.check_true(pg_temp.denied('10000000-0000-4000-8000-000000000003'),'foreign expected account denied even with own valid session');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1","session_id":"20000000-0000-4000-8000-000000000003"}',false);
SELECT pg_temp.check_true(pg_temp.denied(auth.uid()),'foreign session denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1","session_id":"20000000-0000-4000-8000-000000000002"}',false);
RESET ROLE;
INSERT INTO public.ravdic_wallet_restrictions(user_id,currency_code,restriction_type,reason_code,reason) VALUES('10000000-0000-4000-8000-000000000002','RUB','spending','manual_review','Synthetic restriction');
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.snapshot()->>'spendingRestricted'='true' AND pg_temp.snapshot()->>'state'='ready','current spending restriction visible without hiding own accounting');
RESET ROLE;
UPDATE public.ravdic_wallet_restrictions SET is_active=false,released_at=now() WHERE user_id='10000000-0000-4000-8000-000000000002' AND reason='Synthetic restriction';
INSERT INTO auth.mfa_factors VALUES('10000000-0000-4000-8000-000000000002','verified');
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.denied(auth.uid()),'configured MFA requires AAL2');
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","session_id":"20000000-0000-4000-8000-000000000002"}',false);
SELECT pg_temp.check_true(pg_temp.denied(auth.uid()),'forged claim elevation without stored AAL2 denied');
RESET ROLE;
UPDATE auth.sessions SET aal='aal2' WHERE id='20000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.snapshot()->>'state'='ready','stored and claimed AAL2 unlock own wallet read');
RESET ROLE;
DELETE FROM auth.sessions WHERE id='20000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT pg_temp.check_true(pg_temp.denied(auth.uid()),'revoked session denies both wallet read operations');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',false);
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1","session_id":"20000000-0000-4000-8000-000000000003"}',false);
SELECT pg_temp.check_true(pg_temp.history('payments',20)->'rows'->0->>'amountMinor'='456','second subject receives only its own payment');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',false);
SELECT set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1","session_id":"20000000-0000-4000-8000-000000000004"}',false);
SELECT pg_temp.check_true(pg_temp.snapshot()->>'state'='not_created' AND pg_temp.snapshot()->'balanceMinor'='null'::jsonb AND jsonb_array_length(pg_temp.history('ledger',2)->'rows')=0,'missing wallet explicitly unavailable, not fabricated or created by read');
RESET ROLE;
SELECT pg_temp.check_true(NOT EXISTS(SELECT 1 FROM public.ravdic_wallets WHERE user_id='10000000-0000-4000-8000-000000000004'),'wallet read creates no row');
SELECT pg_temp.check_true(NOT has_function_privilege('anon','public.ravdic_wallet_snapshot_candidate_v1(uuid,text)','EXECUTE') AND NOT has_function_privilege('service_role','public.ravdic_wallet_history_candidate_v1(uuid,text,text,integer,timestamptz,uuid)','EXECUTE') AND NOT has_table_privilege('authenticated','public.ravdic_wallets','insert,update,delete') AND NOT has_table_privilege('authenticated','public.ravdic_wallet_ledger','insert,update,delete'),'no anon/service wrapper or authenticated wallet write grant');
SELECT pg_temp.check_true((SELECT bool_and(balance_correct AND reserve_correct) FROM public.ravdic_reconcile_wallets()) AND (SELECT bool_and(balance_correct AND reserve_correct) FROM public.ravdic_reconcile_wallet_funds()),'snapshot and history never change reconciled balances');
