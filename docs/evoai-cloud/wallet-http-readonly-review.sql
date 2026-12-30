-- Isolated shared-wallet DTO adapter. Read-only financial data; never creates a wallet,
-- changes currency flags, adds funds, reserves money or calls paid providers.
BEGIN;
CREATE SCHEMA ravdic_evoai_wallet_private;
REVOKE ALL ON SCHEMA ravdic_evoai_wallet_private FROM PUBLIC,anon,authenticated,service_role;
DO $f$ DECLARE p oid:=to_regprocedure('public.ravdic_check_wallet_restriction(uuid,text,text)');BEGIN
 IF p IS NULL OR md5(pg_get_functiondef(p)) IS DISTINCT FROM 'e21752ca2d60307e786a490bd976c391' OR has_function_privilege('authenticated',p,'execute') THEN RAISE EXCEPTION 'Existing restriction helper drift';END IF;
END $f$;
CREATE TABLE ravdic_evoai_wallet_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot')),currency text NOT NULL CHECK(currency~'^[A-Z]{3}$'));
INSERT INTO ravdic_evoai_wallet_private.control VALUES(true,'disabled','RUB');
ALTER TABLE ravdic_evoai_wallet_private.control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_evoai_wallet_private.control FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
-- Existing production wallet API is first-party JWT-bound. This adapter does not impersonate
-- an authenticated user or set request.jwt.claims; it derives the subject from its own valid gateway token.
CREATE FUNCTION ravdic_evoai_wallet_private.read_balance(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;c public.ravdic_currencies%ROWTYPE;w public.ravdic_wallets%ROWTYPE;sb numeric;sr numeric;BEGIN
 SELECT cur.* INTO c FROM public.ravdic_currencies cur JOIN ravdic_evoai_wallet_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.currency=cur.currency_code;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 -- v1 Balance has no currency-disabled or wallet-missing status; fail closed instead of fake zero.
 IF c.is_enabled IS DISTINCT FROM true OR c.spending_enabled IS DISTINCT FROM true OR c.minor_units NOT BETWEEN 0 AND 9 THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO w FROM public.ravdic_wallets z WHERE z.user_id=x.subject_id AND z.currency_code=c.currency_code;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT coalesce(sum(f.balance_minor),0),coalesce(sum(f.reserved_minor),0) INTO sb,sr FROM public.ravdic_wallet_fund_balances f WHERE f.user_id=x.subject_id AND f.currency_code=c.currency_code;
 IF sb IS DISTINCT FROM w.balance_minor OR sr IS DISTINCT FROM w.reserved_minor OR w.reserved_minor<0 OR w.balance_minor<w.reserved_minor
 OR public.ravdic_check_wallet_restriction(x.subject_id,c.currency_code,'spending') IS DISTINCT FROM false THEN RETURN jsonb_build_object('status',503);END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('currency',c.currency_code,'scale',c.minor_units,
 'available',(w.balance_minor-w.reserved_minor)::text,'reserved',w.reserved_minor::text,'at',floor(extract(epoch FROM w.updated_at)*1000)::bigint));
END $f$;
CREATE FUNCTION ravdic_evoai_wallet_private.read_transactions(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;c public.ravdic_currencies%ROWTYPE;items jsonb;BEGIN
 SELECT cur.* INTO c FROM public.ravdic_currencies cur JOIN ravdic_evoai_wallet_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.currency=cur.currency_code;
 IF NOT FOUND OR c.minor_units NOT BETWEEN 0 AND 9 THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ravdic_wallets w WHERE w.user_id=x.subject_id AND w.currency_code=c.currency_code) THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('amount',q.amount_minor::text,'at',floor(extract(epoch FROM q.created_at)*1000)::bigint,'category',q.operation_type,'currency',c.currency_code,'scale',c.minor_units) ORDER BY q.created_at DESC,q.entry_id DESC),'[]') INTO items
 FROM(SELECT l.entry_id,l.amount_minor,l.created_at,l.operation_type FROM public.ravdic_wallet_ledger l WHERE l.user_id=x.subject_id AND l.currency_code=c.currency_code ORDER BY l.created_at DESC,l.entry_id DESC LIMIT 200) q;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(items) j WHERE j->>'category'!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$') THEN RETURN jsonb_build_object('status',503);END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('items',items));
END $f$;
CREATE FUNCTION ravdic_evoai_wallet_private.read_usage(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;c public.ravdic_currencies%ROWTYPE;items jsonb;bad boolean;BEGIN
 SELECT cur.* INTO c FROM public.ravdic_currencies cur JOIN ravdic_evoai_wallet_private.control cfg ON cfg.singleton AND cfg.mode='pilot' AND cfg.currency=cur.currency_code;
 IF NOT FOUND OR c.minor_units NOT BETWEEN 0 AND 9 THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ravdic_wallets w WHERE w.user_id=x.subject_id AND w.currency_code=c.currency_code) THEN RETURN jsonb_build_object('status',503);END IF;
 -- Use settled usage only, exact ledger amount if present. Never infer character owner.
 WITH page AS MATERIALIZED(SELECT s.request_id,s.created_at,s.amount_minor,s.ledger_entry_id,a.service_key,l.entry_id,l.operation_type,l.amount_minor AS ledger_amount
 FROM public.ravdic_usage_settlements s JOIN public.ravdic_usage_requests r ON r.request_id=s.request_id AND r.user_id=s.user_id AND r.currency_code=s.currency_code
 JOIN public.ravdic_billing_services a ON a.service_id=r.service_id AND a.product_key='evoai'
 LEFT JOIN public.ravdic_wallet_ledger l ON l.entry_id=s.ledger_entry_id AND l.user_id=s.user_id AND l.currency_code=s.currency_code AND l.product_key='evoai'
 WHERE s.user_id=x.subject_id AND s.currency_code=c.currency_code ORDER BY s.created_at DESC,s.request_id DESC LIMIT 200)
 SELECT coalesce(jsonb_agg(jsonb_build_object('amount',CASE WHEN q.entry_id IS NULL THEN '0' ELSE q.ledger_amount::text END,'at',floor(extract(epoch FROM q.created_at)*1000)::bigint,
 'category',q.service_key,'currency',c.currency_code,'scale',c.minor_units) ORDER BY q.created_at DESC,q.request_id DESC),'[]'),
 coalesce(bool_or((q.entry_id IS NULL AND(q.amount_minor<>0 OR q.ledger_entry_id IS NOT NULL)) OR (q.entry_id IS NOT NULL AND(q.operation_type<>'charge' OR q.ledger_amount::numeric<>-q.amount_minor::numeric OR q.amount_minor<=0)) OR q.service_key!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'),false)
 INTO items,bad FROM page q;
 IF bad THEN RETURN jsonb_build_object('status',503);END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('items',items));
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_wallet_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
GRANT USAGE ON SCHEMA ravdic_evoai_wallet_private TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_evoai_wallet_private.read_balance(text),ravdic_evoai_wallet_private.read_transactions(text),ravdic_evoai_wallet_private.read_usage(text) TO ravdic_evoai_gateway;
DO $f$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN('ravdic_wallets','ravdic_wallet_ledger','ravdic_wallet_fund_balances','ravdic_billing_services','ravdic_usage_requests','ravdic_usage_settlements') AND (has_table_privilege('ravdic_evoai_gateway',c.oid,'select') OR has_table_privilege('ravdic_evoai_gateway',c.oid,'insert') OR has_table_privilege('ravdic_evoai_gateway',c.oid,'update') OR has_table_privilege('ravdic_evoai_gateway',c.oid,'delete'))) OR has_function_privilege('authenticated','ravdic_evoai_wallet_private.read_balance(text)','execute') THEN RAISE EXCEPTION 'wallet read privilege drift';END IF;
END $f$;
ROLLBACK;
