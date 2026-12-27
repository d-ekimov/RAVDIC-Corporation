-- Native PostgreSQL partial tests. All UUIDs and rows below are synthetic.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database() <> 'ravdic_native_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database'; END IF;
END $$;
CREATE FUNCTION pg_temp.check_true(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %', label; END IF; RAISE NOTICE 'PASS: %', label; END;
$$;
INSERT INTO public.ravdic_billing_services(service_id,product_key,service_key,provider_key,model_key,name_ru,name_en)
VALUES('00000000-0000-4000-8000-000000000001','fixture','text.native','fixture','fixture','Synthetic','Synthetic');
INSERT INTO public.ravdic_service_prices(price_id,service_id,currency_code,unit_key,version_no,quantity_per_rate,cost_calculation,markup_calculation,effective_from,created_by)
VALUES
('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','RUB','input_token',1,1000,93750,5000,'2026-01-01','00000000-0000-4000-8000-000000000099'),
('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001','RUB','output_token',1,1000,468750,5000,'2026-01-01','00000000-0000-4000-8000-000000000099');
-- Directly populate synthetic request/snapshot rows because auth, access and currency lifecycle are not restored.
INSERT INTO public.ravdic_usage_requests(request_id,user_id,service_id,currency_code,idempotency_key,pricing_at)
VALUES
('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000001','RUB','fixture-request-1','2026-01-02');
INSERT INTO public.ravdic_usage_request_prices(request_id,unit_key,price_id) VALUES
('00000000-0000-4000-8000-000000000021','input_token','00000000-0000-4000-8000-000000000011'),
('00000000-0000-4000-8000-000000000021','output_token','00000000-0000-4000-8000-000000000012');
-- Real price-history trigger rejects a later insertion that would change past pricing.
DO $$ BEGIN
 BEGIN
  INSERT INTO public.ravdic_service_prices(service_id,currency_code,unit_key,version_no,quantity_per_rate,cost_calculation,markup_calculation,effective_from,created_by)
  VALUES('00000000-0000-4000-8000-000000000001','RUB','input_token',2,1000,1,1,'2026-01-01 01:00Z','00000000-0000-4000-8000-000000000099');
  RAISE EXCEPTION 'expected historical price rejection';
 EXCEPTION WHEN SQLSTATE '22023' THEN
  IF SQLERRM <> 'Price would change historical request' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.check_true(true,'historical price rejected by actual trigger');
END $$;
INSERT INTO public.ravdic_service_prices(price_id,service_id,currency_code,unit_key,version_no,quantity_per_rate,cost_calculation,markup_calculation,effective_from,created_by)
VALUES
('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000001','RUB','input_token',2,1000,187500,5000,'2026-01-03','00000000-0000-4000-8000-000000000099'),
('00000000-0000-4000-8000-000000000014','00000000-0000-4000-8000-000000000001','RUB','output_token',2,1000,937500,5000,'2026-01-03','00000000-0000-4000-8000-000000000099');
INSERT INTO public.ravdic_usage_requests(request_id,user_id,service_id,currency_code,idempotency_key,pricing_at)
VALUES
('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000001','RUB','fixture-request-2','2026-01-04'),
('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000001','RUB','fixture-request-3','2026-01-04'),
('00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000001','RUB','fixture-request-4','2026-01-04'),
('00000000-0000-4000-8000-000000000025','00000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000001','RUB','fixture-request-5','2026-01-04');
INSERT INTO public.ravdic_usage_request_prices(request_id,unit_key,price_id) VALUES
('00000000-0000-4000-8000-000000000022','input_token','00000000-0000-4000-8000-000000000013'),
('00000000-0000-4000-8000-000000000022','output_token','00000000-0000-4000-8000-000000000014');
-- Holds below are synthetic inserted rows; actual reservation, balance and ledger procedures are NOT tested.
INSERT INTO public.ravdic_wallet_holds(hold_id,user_id,currency_code,product_key,amount_minor,idempotency_key,created_at,expires_at) VALUES
('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000099','RUB','fixture',1,'fixture-hold-1','2026-01-01',clock_timestamp()+interval '1 hour'),
('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000099','RUB','fixture',114,'fixture-hold-2','2026-01-01',clock_timestamp()+interval '1 hour'),
('00000000-0000-4000-8000-000000000033','00000000-0000-4000-8000-000000000099','RUB','fixture',1,'fixture-hold-3','2026-01-01','2026-01-02'),
('00000000-0000-4000-8000-000000000034','00000000-0000-4000-8000-000000000099','RUB','fixture',1,'fixture-hold-4','2026-01-01','2026-01-02');
INSERT INTO public.ravdic_usage_reservations(request_id,hold_id) VALUES
('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000031'),
('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000032'),
('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000033'),
('00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000034');
INSERT INTO public.ravdic_usage_executions(request_id) VALUES
('00000000-0000-4000-8000-000000000021'),('00000000-0000-4000-8000-000000000022'),('00000000-0000-4000-8000-000000000023');
DO $$ DECLARE first_id uuid; second_id uuid; totals record; BEGIN
 SELECT public.ravdic_record_usage_item('00000000-0000-4000-8000-000000000021','input_token',1) INTO first_id;
 SELECT public.ravdic_record_usage_item('00000000-0000-4000-8000-000000000021','input_token',1) INTO second_id;
 PERFORM pg_temp.check_true(first_id=second_id,'native identical usage repeat returns same ID');
 BEGIN
  PERFORM public.ravdic_record_usage_item('00000000-0000-4000-8000-000000000021','input_token',2);
  RAISE EXCEPTION 'expected quantity conflict';
 EXCEPTION WHEN SQLSTATE '22023' THEN
  IF SQLERRM<>'Usage quantity conflict' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.check_true(true,'native conflicting quantity rejected');
 PERFORM public.ravdic_record_usage_item('00000000-0000-4000-8000-000000000021','output_token',0);
 PERFORM pg_temp.check_true((SELECT price_id='00000000-0000-4000-8000-000000000011'::uuid FROM public.ravdic_usage_items WHERE usage_id=first_id),'old request uses retained snapshot after new price version');
 SELECT * INTO totals FROM public.ravdic_get_usage_totals('00000000-0000-4000-8000-000000000021');
 PERFORM pg_temp.check_true(totals.cost_atoms=93750000000 AND totals.markup_atoms=5000000000 AND totals.total_atoms=98750000000 AND totals.item_count=2,'native one-token fractional exact atoms including zero output');
 PERFORM pg_temp.check_true(div(totals.total_atoms,10000000000000::numeric)=0 AND mod(totals.total_atoms,10000000000000::numeric)=98750000000,'native numeric floor/remainder reference (not settlement RPC)');
 PERFORM pg_temp.check_true(div(totals.total_atoms+9901250000000,10000000000000::numeric)=1 AND mod(totals.total_atoms+9901250000000,10000000000000::numeric)=0,'native fractional carry reaches one minor unit exactly');
 PERFORM public.ravdic_record_usage_item('00000000-0000-4000-8000-000000000022','input_token',1000);
 PERFORM public.ravdic_record_usage_item('00000000-0000-4000-8000-000000000022','output_token',1000);
 SELECT * INTO totals FROM public.ravdic_get_usage_totals('00000000-0000-4000-8000-000000000022');
 PERFORM pg_temp.check_true(totals.cost_atoms=1125000000000000 AND totals.markup_atoms=10000000000000 AND totals.total_atoms=1135000000000000,'native 1000 input + 1000 output new snapshot exact total');
 BEGIN
  UPDATE public.ravdic_service_prices SET cost_calculation=1 WHERE price_id='00000000-0000-4000-8000-000000000011';
  RAISE EXCEPTION 'expected immutable history rejection';
 EXCEPTION WHEN SQLSTATE '42501' THEN
  IF SQLERRM<>'Financial ledger is append-only' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.check_true(true,'actual immutable price history trigger enforced');
END $$;
-- Unknown/executed request has no usage items and expired hold; exact predicate + deferred guard.
SELECT pg_temp.check_true(public.ravdic_hold_has_consumed_usage('00000000-0000-4000-8000-000000000033'),'execution marker alone marks hold consumed');
SELECT pg_temp.check_true(NOT public.ravdic_hold_has_consumed_usage('00000000-0000-4000-8000-000000000034'),'no-execution no-usage hold not consumed');
DO $$ BEGIN
 BEGIN
  UPDATE public.ravdic_wallet_holds SET status='expired',closed_at=clock_timestamp() WHERE hold_id='00000000-0000-4000-8000-000000000033';
  SET CONSTRAINTS ALL IMMEDIATE;
  RAISE EXCEPTION 'expected consumed hold guard rejection';
 EXCEPTION WHEN SQLSTATE '42501' THEN
  IF SQLERRM<>'Consumed usage hold requires settlement' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.check_true((SELECT status='active' FROM public.ravdic_wallet_holds WHERE hold_id='00000000-0000-4000-8000-000000000033'),'deferred consumed hold guard rejects expired unknown request and rolls back');
END $$;
-- Exact native settlement CHECK equation only; no actual settlement/capture or wallet record is involved.
INSERT INTO public.ravdic_usage_closures(request_id,status,cost_atoms,markup_atoms) VALUES
('00000000-0000-4000-8000-000000000021','completed',93750000000,5000000000);
DO $$ DECLARE failed_constraint text; BEGIN
 BEGIN
  INSERT INTO public.ravdic_usage_settlements(request_id,user_id,currency_code,hold_id,amount_minor,minor_factor_atoms,usage_atoms,remainder_before_atoms,remainder_after_atoms)
  VALUES('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000099','RUB','00000000-0000-4000-8000-000000000031',0,10000000000000,98750000000,0,1);
  RAISE EXCEPTION 'expected accounting equation rejection';
 EXCEPTION WHEN check_violation THEN
  GET STACKED DIAGNOSTICS failed_constraint = CONSTRAINT_NAME;
  IF failed_constraint <> 'ravdic_settlement_accounting_equation' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.check_true(true,'native settlement accounting equation rejects inconsistent remainder');
END $$;
INSERT INTO public.ravdic_usage_settlements(request_id,user_id,currency_code,hold_id,amount_minor,minor_factor_atoms,usage_atoms,remainder_before_atoms,remainder_after_atoms)
VALUES('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000099','RUB','00000000-0000-4000-8000-000000000031',0,10000000000000,98750000000,0,98750000000);
UPDATE public.ravdic_wallet_holds SET status='released',closed_at=clock_timestamp() WHERE hold_id='00000000-0000-4000-8000-000000000031';
SELECT pg_temp.check_true((SELECT status='released' FROM public.ravdic_wallet_holds WHERE hold_id='00000000-0000-4000-8000-000000000031'),'exact guard allows matching synthetic zero settlement record');
-- No authenticated application roles restored in this partial fixture.
SELECT pg_temp.check_true(NOT EXISTS(SELECT 1 FROM pg_proc WHERE proname IN ('ravdic_record_provider_report','ravdic_record_usage_item') AND proacl IS NULL),'native restored selected routines do not retain default public ACL');
