-- REVIEW DRAFT ONLY. Not an applied migration. This file intentionally ends with ROLLBACK.
-- No commerce, real account grants, production user IDs, data conversion or existing write routes changed.
\set ON_ERROR_STOP on
BEGIN;
DO $pre$ BEGIN
 IF to_regnamespace('ravdic_wallet_view_private') IS NOT NULL OR to_regprocedure('public.ravdic_wallet_snapshot_v1(uuid,text)') IS NOT NULL OR to_regprocedure('public.ravdic_wallet_history_v1(uuid,text,text,integer,timestamptz,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'Wallet rollout draft preflight drift';END IF;
 IF to_regclass('public.ravdic_wallets') IS NULL OR to_regclass('public.ravdic_wallet_fund_balances') IS NULL OR to_regclass('public.ravdic_wallet_ledger') IS NULL OR to_regclass('public.ravdic_payments') IS NULL OR to_regclass('public.ravdic_currencies') IS NULL OR to_regclass('auth.users') IS NULL OR to_regclass('auth.sessions') IS NULL OR to_regclass('auth.mfa_factors') IS NULL OR to_regprocedure('public.ravdic_check_wallet_restriction(uuid,text,text)') IS NULL THEN RAISE EXCEPTION 'Wallet rollout dependencies unavailable';END IF;
END $pre$;
CREATE SCHEMA ravdic_wallet_view_private;
REVOKE ALL ON SCHEMA ravdic_wallet_view_private FROM PUBLIC,anon,authenticated,service_role;
-- Default disabled at server (not just a client flag); no production user is included.
CREATE TABLE ravdic_wallet_view_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot','registered')));
INSERT INTO ravdic_wallet_view_private.control(singleton,mode) VALUES(true,'disabled');
CREATE TABLE ravdic_wallet_view_private.pilot_accounts(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE);
ALTER TABLE ravdic_wallet_view_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_wallet_view_private.pilot_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_wallet_view_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_wallet_view_private.assert_account(p_expected uuid) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE a uuid:=auth.uid(); jwt jsonb:=auth.jwt(); sid text; sess auth.sessions%ROWTYPE; gate text;
BEGIN
 SELECT mode INTO gate FROM ravdic_wallet_view_private.control WHERE singleton=true;
 IF gate IS NULL OR gate='disabled' OR (gate='pilot' AND NOT EXISTS(SELECT 1 FROM ravdic_wallet_view_private.pilot_accounts WHERE user_id=a)) THEN RAISE EXCEPTION 'Wallet preview unavailable' USING ERRCODE='42501';END IF;
 sid:=jwt->>'session_id';
 IF a IS NULL OR a IS DISTINCT FROM p_expected OR jwt->>'role' IS DISTINCT FROM 'authenticated' OR jwt->>'client_id' IS NOT NULL OR sid IS NULL OR sid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Wallet access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO sess FROM auth.sessions WHERE id=sid::uuid AND user_id=a AND oauth_client_id IS NULL AND (not_after IS NULL OR not_after>statement_timestamp());
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=a AND u.deleted_at IS NULL AND NOT u.is_anonymous AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp()) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL))
 OR (EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=a AND f.status::text='verified') AND ((jwt->>'aal') IS DISTINCT FROM 'aal2' OR sess.aal::text IS DISTINCT FROM 'aal2')) THEN RAISE EXCEPTION 'Wallet access denied' USING ERRCODE='42501'; END IF;
 RETURN a;
END $f$;
CREATE FUNCTION ravdic_wallet_view_private.snapshot(p_expected uuid,p_currency text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE actor uuid:=ravdic_wallet_view_private.assert_account(p_expected); currency public.ravdic_currencies%ROWTYPE; wallet public.ravdic_wallets%ROWTYPE; funds jsonb; sum_balance numeric;sum_reserved numeric; restricting_spend boolean;restricting_deposit boolean;consistent boolean;available bigint;
BEGIN
 IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Invalid wallet currency' USING ERRCODE='22023'; END IF;
 SELECT * INTO currency FROM public.ravdic_currencies WHERE currency_code=p_currency;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown wallet currency' USING ERRCODE='22023';END IF;
 SELECT * INTO wallet FROM public.ravdic_wallets WHERE user_id=actor AND currency_code=p_currency;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','not_created','currency',p_currency,'minorUnits',currency.minor_units,'balanceMinor',NULL,'reservedMinor',NULL,'availableMinor',NULL,'funds','[]'::jsonb,'spendingRestricted',NULL,'depositsRestricted',NULL,'currencyEnabled',currency.is_enabled,'commercialEnabled',false);END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('fundType',f.fund_type,'balanceMinor',f.balance_minor::text,'reservedMinor',f.reserved_minor::text,'availableMinor',(f.balance_minor-f.reserved_minor)::text) ORDER BY f.fund_type),'[]'::jsonb),coalesce(sum(f.balance_minor),0),coalesce(sum(f.reserved_minor),0)
 INTO funds,sum_balance,sum_reserved FROM public.ravdic_wallet_fund_balances f WHERE f.user_id=actor AND f.currency_code=p_currency;
 consistent:=sum_balance=wallet.balance_minor AND sum_reserved=wallet.reserved_minor AND wallet.balance_minor>=wallet.reserved_minor;
 restricting_spend:=public.ravdic_check_wallet_restriction(actor,p_currency,'spending');
 restricting_deposit:=public.ravdic_check_wallet_restriction(actor,p_currency,'deposits');
 IF consistent THEN available:=wallet.balance_minor-wallet.reserved_minor; ELSE funds:='[]'::jsonb;END IF;
 RETURN jsonb_build_object('state',CASE WHEN consistent THEN 'ready' ELSE 'reconciliation_required' END,'currency',p_currency,'minorUnits',currency.minor_units,'balanceMinor',wallet.balance_minor::text,'reservedMinor',wallet.reserved_minor::text,'availableMinor',available::text,'funds',funds,'spendingRestricted',restricting_spend,'depositsRestricted',restricting_deposit,'currencyEnabled',currency.is_enabled,'commercialEnabled',false);
END $f$;
CREATE FUNCTION ravdic_wallet_view_private.history(p_expected uuid,p_currency text,p_kind text,p_limit integer,p_before_time timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE actor uuid:=ravdic_wallet_view_private.assert_account(p_expected); out jsonb;
BEGIN
 IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_kind IS NULL OR p_kind NOT IN('ledger','payments') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR ((p_before_time IS NULL)<>(p_before_id IS NULL)) OR (p_before_time IS NOT NULL AND NOT isfinite(p_before_time)) OR NOT EXISTS(SELECT 1 FROM public.ravdic_currencies WHERE currency_code=p_currency) THEN RAISE EXCEPTION 'Invalid history page' USING ERRCODE='22023';END IF;
 IF p_kind='ledger' THEN
  IF p_before_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.ravdic_wallet_ledger WHERE entry_id=p_before_id AND created_at=p_before_time AND user_id=actor AND currency_code=p_currency) THEN RAISE EXCEPTION 'Invalid history cursor' USING ERRCODE='22023'; END IF;
  WITH page AS MATERIALIZED (SELECT entry_id AS id,created_at,operation_type,amount_minor,balance_after_minor,product_key FROM public.ravdic_wallet_ledger WHERE user_id=actor AND currency_code=p_currency AND (p_before_id IS NULL OR (created_at,entry_id)<(p_before_time,p_before_id)) ORDER BY created_at DESC,entry_id DESC LIMIT p_limit+1),
  head AS (SELECT * FROM page ORDER BY created_at DESC,id DESC LIMIT p_limit)
  SELECT jsonb_build_object('kind','ledger','currency',p_currency,'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'createdAt',created_at,'operation',operation_type,'amountMinor',amount_minor::text,'balanceAfterMinor',balance_after_minor::text,'product',product_key) ORDER BY created_at DESC,id DESC) FROM head),'[]'::jsonb),
  'next',CASE WHEN (SELECT count(*) FROM page)>p_limit THEN (SELECT jsonb_build_object('createdAt',created_at,'id',id) FROM head ORDER BY created_at,id LIMIT 1) ELSE NULL END,'commercialEnabled',false) INTO out;
 ELSE
  IF p_before_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.ravdic_payments WHERE payment_id=p_before_id AND created_at=p_before_time AND user_id=actor AND currency_code=p_currency) THEN RAISE EXCEPTION 'Invalid history cursor' USING ERRCODE='22023'; END IF;
  WITH page AS MATERIALIZED (SELECT payment_id AS id,created_at,status,amount_minor,refunded_minor,updated_at FROM public.ravdic_payments WHERE user_id=actor AND currency_code=p_currency AND (p_before_id IS NULL OR (created_at,payment_id)<(p_before_time,p_before_id)) ORDER BY created_at DESC,payment_id DESC LIMIT p_limit+1),
  head AS (SELECT * FROM page ORDER BY created_at DESC,id DESC LIMIT p_limit)
  SELECT jsonb_build_object('kind','payments','currency',p_currency,'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'createdAt',created_at,'status',status,'amountMinor',amount_minor::text,'refundedMinor',refunded_minor::text,'updatedAt',updated_at) ORDER BY created_at DESC,id DESC) FROM head),'[]'::jsonb),
  'next',CASE WHEN (SELECT count(*) FROM page)>p_limit THEN (SELECT jsonb_build_object('createdAt',created_at,'id',id) FROM head ORDER BY created_at,id LIMIT 1) ELSE NULL END,'commercialEnabled',false) INTO out;
 END IF;
 RETURN out;
END $f$;
CREATE FUNCTION public.ravdic_wallet_snapshot_v1(p_expected uuid,p_currency text) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_wallet_view_private.snapshot(p_expected,p_currency) $f$;
CREATE FUNCTION public.ravdic_wallet_history_v1(p_expected uuid,p_currency text,p_kind text,p_limit integer,p_before_time timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $f$ SELECT ravdic_wallet_view_private.history(p_expected,p_currency,p_kind,p_limit,p_before_time,p_before_id) $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_wallet_view_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ravdic_wallet_snapshot_v1(uuid,text),public.ravdic_wallet_history_v1(uuid,text,text,integer,timestamptz,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA ravdic_wallet_view_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_wallet_view_private.snapshot(uuid,text),ravdic_wallet_view_private.history(uuid,text,text,integer,timestamptz,uuid),public.ravdic_wallet_snapshot_v1(uuid,text),public.ravdic_wallet_history_v1(uuid,text,text,integer,timestamptz,uuid) TO authenticated;
ROLLBACK;
