\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
INSERT INTO auth.users(id,email_confirmed_at) VALUES('10000000-0000-4000-8000-000000000011',now()),('10000000-0000-4000-8000-000000000012',now());
INSERT INTO public.ravdic_currencies(currency_code,name_ru,name_en,symbol,minor_units,is_enabled,deposits_enabled,spending_enabled) VALUES('RUB','Fixture','Fixture','R',2,false,false,false);
INSERT INTO public.ravdic_currency_precision(currency_code,calculation_decimals) VALUES('RUB',6);
INSERT INTO public.ravdic_fund_types(fund_type,name_ru,name_en,bank_refundable,debt_eligible,spending_priority) VALUES('bonus','Bonus','Bonus',false,false,1),('cash','Cash','Cash',true,true,2);
DO $f$ BEGIN
 IF has_function_privilege('authenticated','public.ravdic_create_wallet(uuid,text)','EXECUTE') OR has_function_privilege('anon','public.ravdic_create_wallet(uuid,text)','EXECUTE') OR NOT has_function_privilege('service_role','public.ravdic_create_wallet(uuid,text)','EXECUTE') OR has_function_privilege('service_role','public.ravdic_initialize_wallet_funds(uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'Provisioning privileges drift';END IF;
 BEGIN PERFORM public.ravdic_create_wallet('10000000-0000-4000-8000-000000000011','RUB');RAISE EXCEPTION 'Disabled currency accepted';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'Currency unavailable' THEN RAISE;END IF;END;
 IF EXISTS(SELECT 1 FROM public.ravdic_wallets) OR EXISTS(SELECT 1 FROM public.ravdic_wallet_ledger) THEN RAISE EXCEPTION 'Unexpected wallet/money';END IF;
 RAISE NOTICE 'PASS: current disabled currency correctly refuses wallet creation';
END $f$;
-- Synthetic fixture only. Never activate a production currency implicitly.
UPDATE public.ravdic_currencies SET is_enabled=true WHERE currency_code='RUB';
SET ROLE service_role;
DO $f$ BEGIN
 IF NOT public.ravdic_create_wallet('10000000-0000-4000-8000-000000000011','RUB') THEN RAISE EXCEPTION 'Expected initial provision';END IF;
 IF public.ravdic_create_wallet('10000000-0000-4000-8000-000000000011','RUB') THEN RAISE EXCEPTION 'Duplicate wallet provision';END IF;
 BEGIN PERFORM public.ravdic_create_wallet('10000000-0000-4000-8000-000000000099','RUB');RAISE EXCEPTION 'Unknown owner accepted';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'Unknown user' THEN RAISE;END IF;END;
END $f$;
RESET ROLE;
DO $f$ BEGIN
 IF NOT public.ravdic_initialize_wallet_funds('10000000-0000-4000-8000-000000000011','RUB') THEN RAISE EXCEPTION 'Expected synthetic fund rows';END IF;
 IF public.ravdic_initialize_wallet_funds('10000000-0000-4000-8000-000000000011','RUB') THEN RAISE EXCEPTION 'Duplicate funds initialized';END IF;
 IF (SELECT count(*) FROM public.ravdic_wallets)<>1 OR NOT EXISTS(SELECT 1 FROM public.ravdic_wallets WHERE user_id='10000000-0000-4000-8000-000000000011' AND currency_code='RUB' AND balance_minor=0 AND reserved_minor=0) THEN RAISE EXCEPTION 'Zero wallet invariant';END IF;
 IF (SELECT count(*) FROM public.ravdic_wallet_fund_balances)<>2 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_fund_balances WHERE balance_minor<>0 OR reserved_minor<>0) THEN RAISE EXCEPTION 'Zero fund invariant';END IF;
 IF (SELECT count(*) FROM public.ravdic_audit_log WHERE action_key='finance.wallet_create' AND target_id='10000000-0000-4000-8000-000000000011')<>1 THEN RAISE EXCEPTION 'Audit idempotency';END IF;
 IF EXISTS(SELECT 1 FROM public.ravdic_wallet_ledger) OR EXISTS(SELECT 1 FROM public.ravdic_wallet_fund_entries) OR EXISTS(SELECT 1 FROM public.ravdic_wallet_holds) OR EXISTS(SELECT 1 FROM public.ravdic_payments) THEN RAISE EXCEPTION 'Money/payment writes';END IF;
 IF EXISTS(SELECT 1 FROM public.ravdic_currencies WHERE deposits_enabled OR spending_enabled) THEN RAISE EXCEPTION 'Payment/spending flags drift';END IF;
 RAISE NOTICE 'WALLET_PROVISIONING_FIXTURE_PASS zero rows only, one audit, repeat no-op, disabled spend/deposit, no ledger or payment';
END $f$;
