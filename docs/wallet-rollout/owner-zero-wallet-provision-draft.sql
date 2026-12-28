-- DRAFT ONLY. Separate explicit owner approval required for GLOBAL RUB is_enabled
-- and zero-balance owner wallet creation. Never run on production without approval,
-- fresh verified backup and exact current preflight. Default final ROLLBACK.
-- Operator sets ravdic.owner_zero_wallet_target to the independently verified owner UUID
-- in the same connection; this parameter is not authorization.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
-- Small control records locked, no payment activity or provider calls.
LOCK TABLE ravdic_wallet_view_private.control,ravdic_wallet_view_private.pilot_accounts,
 ravdic_media_gallery_private.control,ravdic_media_gallery_private.pilot_accounts,
 ravdic_mobile_session_gate_private.control,ravdic_mobile_session_gate_private.pilot_accounts IN SHARE MODE;
LOCK TABLE public.ravdic_currencies IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.ravdic_payment_providers IN SHARE MODE;
DO $f$
DECLARE raw text:=current_setting('ravdic.owner_zero_wallet_target',true);owner uuid;created boolean;initialized boolean;n bigint;
BEGIN
 IF raw IS NULL OR raw !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Exact independently verified owner required';END IF;
 owner:=raw::uuid;
 IF (SELECT mode FROM ravdic_wallet_view_private.control WHERE singleton=true) IS DISTINCT FROM 'pilot'
 OR (SELECT mode FROM ravdic_media_gallery_private.control WHERE singleton=true) IS DISTINCT FROM 'pilot'
 OR (SELECT count(*) FROM ravdic_wallet_view_private.pilot_accounts)<>1 OR NOT EXISTS(SELECT 1 FROM ravdic_wallet_view_private.pilot_accounts WHERE user_id=owner)
 OR (SELECT count(*) FROM ravdic_media_gallery_private.pilot_accounts)<>1 OR NOT EXISTS(SELECT 1 FROM ravdic_media_gallery_private.pilot_accounts WHERE user_id=owner)
 OR (SELECT mode FROM ravdic_mobile_session_gate_private.control WHERE singleton=true) IS DISTINCT FROM 'disabled'
 OR EXISTS(SELECT 1 FROM ravdic_mobile_session_gate_private.pilot_accounts) THEN RAISE EXCEPTION 'Pilot scope drift';END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=owner AND u.deleted_at IS NULL AND NOT u.is_anonymous AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()) AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider='google')) THEN RAISE EXCEPTION 'Verified owner identity unavailable';END IF;
 IF has_function_privilege('authenticated','public.ravdic_create_wallet(uuid,text)','EXECUTE') OR has_function_privilege('anon','public.ravdic_create_wallet(uuid,text)','EXECUTE') OR NOT has_function_privilege('service_role','public.ravdic_create_wallet(uuid,text)','EXECUTE') OR has_function_privilege('service_role','public.ravdic_initialize_wallet_funds(uuid,text)','EXECUTE') OR has_function_privilege('authenticated','public.ravdic_initialize_wallet_funds(uuid,text)','EXECUTE') OR has_function_privilege('anon','public.ravdic_initialize_wallet_funds(uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'Provision privileges drift';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ravdic_currencies WHERE currency_code='RUB' AND minor_units=2 AND NOT is_enabled AND NOT deposits_enabled AND NOT spending_enabled)
 OR EXISTS(SELECT 1 FROM public.ravdic_currencies WHERE deposits_enabled OR spending_enabled)
 OR EXISTS(SELECT 1 FROM public.ravdic_payment_providers WHERE is_enabled)
 OR (SELECT count(*) FROM public.ravdic_fund_types)<>2 OR NOT EXISTS(SELECT 1 FROM public.ravdic_fund_types WHERE fund_type='cash') OR NOT EXISTS(SELECT 1 FROM public.ravdic_fund_types WHERE fund_type='bonus') THEN RAISE EXCEPTION 'Finance control drift'; END IF;
 IF EXISTS(SELECT 1 FROM public.ravdic_wallets WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_fund_balances WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_ledger WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_fund_entries WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_holds WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_debts WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_payments WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_audit_log WHERE action_key='finance.wallet_create' AND target_id=owner::text AND details->>'currency_code'='RUB') THEN RAISE EXCEPTION 'Nonempty prior wallet history; review instead';END IF;
 -- Global availability ONLY. Real deposits and spending stay false.
 UPDATE public.ravdic_currencies SET is_enabled=true WHERE currency_code='RUB' AND NOT is_enabled AND NOT deposits_enabled AND NOT spending_enabled;
 GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RAISE EXCEPTION 'Currency update not exact';END IF;
 SELECT public.ravdic_create_wallet(owner,'RUB') INTO created;IF created IS DISTINCT FROM true THEN RAISE EXCEPTION 'Wallet creation not exactly new';END IF;
 SELECT public.ravdic_initialize_wallet_funds(owner,'RUB') INTO initialized;IF initialized IS DISTINCT FROM true THEN RAISE EXCEPTION 'Wallet funds not exactly new';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ravdic_wallets WHERE user_id=owner AND currency_code='RUB' AND balance_minor=0 AND reserved_minor=0)
 OR (SELECT count(*) FROM public.ravdic_wallet_fund_balances WHERE user_id=owner AND currency_code='RUB')<>2 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_fund_balances WHERE user_id=owner AND currency_code='RUB' AND (balance_minor<>0 OR reserved_minor<>0))
 OR (SELECT count(*) FROM public.ravdic_audit_log WHERE action_key='finance.wallet_create' AND target_id=owner::text AND details->>'currency_code'='RUB')<>1
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_ledger WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_fund_entries WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_holds WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_wallet_debts WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_payments WHERE user_id=owner AND currency_code='RUB')
 OR EXISTS(SELECT 1 FROM public.ravdic_currencies WHERE deposits_enabled OR spending_enabled)
 OR EXISTS(SELECT 1 FROM public.ravdic_payment_providers WHERE is_enabled) THEN RAISE EXCEPTION 'Zero-wallet invariant not proven';END IF;
 RAISE NOTICE 'OWNER_ZERO_WALLET_DRAFT_PASS one zero wallet, two zero funds, one audit, no spend/deposit/provider/ledger/payment';
END $f$;
ROLLBACK;
