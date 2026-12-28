-- Exact routine metadata copied read-only from RAVDIC Cloud; disposable synthetic native finance fixture only.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF;END $guard$;
BEGIN;
CREATE OR REPLACE FUNCTION public.ravdic_approve_payment_refund(p_refund_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a uuid:=auth.uid();
DECLARE r public.ravdic_payment_refunds%ROWTYPE;
DECLARE p public.ravdic_payments%ROWTYPE;
DECLARE v_payment uuid;
BEGIN
IF a IS NULL OR NOT public.ravdic_has_permission('finance.refunds_manage') THEN
RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501';
END IF;
SELECT payment_id INTO v_payment FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id;
IF NOT FOUND THEN RAISE EXCEPTION 'Refund unavailable' USING ERRCODE='22023'; END IF;
SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=v_payment FOR UPDATE;
SELECT * INTO r FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id FOR UPDATE;
IF a=r.requested_by OR a=r.user_id THEN
RAISE EXCEPTION 'Independent approval required' USING ERRCODE='42501';
END IF;
IF r.status='approved' AND r.approved_by=a THEN RETURN false; END IF;
IF r.status<>'requested' OR r.requested_by IS NULL OR r.reserved_minor<>r.amount_minor THEN
RAISE EXCEPTION 'Refund not approvable' USING ERRCODE='22023';
END IF;
IF p.status NOT IN('succeeded','partially_refunded') OR p.credited_entry_id IS NULL THEN
RAISE EXCEPTION 'Payment not refundable' USING ERRCODE='22023';
END IF;
PERFORM 1 FROM public.ravdic_wallets WHERE user_id=r.user_id AND currency_code=r.currency_code FOR UPDATE;
IF public.ravdic_check_wallet_restriction(r.user_id,r.currency_code,'spending') THEN
RAISE EXCEPTION 'Wallet restricted' USING ERRCODE='42501';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_payment_disputes WHERE payment_id=r.payment_id AND status NOT IN('won','cancelled')) THEN
RAISE EXCEPTION 'Payment disputed' USING ERRCODE='22023';
END IF;
UPDATE public.ravdic_payment_refunds SET status='approved',approved_by=a,updated_at=now() WHERE refund_id=p_refund_id;
PERFORM public.ravdic_write_audit_event(a,'finance.payment_refund_approve','payment_refund',p_refund_id::text,'success','{}'::jsonb);
RETURN true;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_bind_payment(p_payment_id uuid, p_external_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE p public.ravdic_payments%ROWTYPE;
BEGIN
IF p_payment_id IS NULL OR p_external_id IS NULL OR char_length(p_external_id) NOT BETWEEN 1 AND 255 OR p_external_id<>trim(p_external_id) THEN
RAISE EXCEPTION 'Invalid parameters' USING ERRCODE='22023';
END IF;
SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=p_payment_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Unknown payment' USING ERRCODE='22023';
END IF;
IF p.external_payment_id=p_external_id THEN RETURN false; END IF;
IF p.external_payment_id IS NOT NULL OR p.status<>'pending' THEN
RAISE EXCEPTION 'Payment binding conflict' USING ERRCODE='22023';
END IF;
UPDATE public.ravdic_payments SET external_payment_id=p_external_id,status='processing',updated_at=now() WHERE payment_id=p_payment_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_bind','payment',p_payment_id::text);
RETURN true;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_bind_payment_refund(p_refund_id uuid, p_external_refund_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_payment_refunds%ROWTYPE;
DECLARE v_payment uuid;
BEGIN
IF p_external_refund_id IS NULL OR char_length(p_external_refund_id) NOT BETWEEN 1 AND 255 OR p_external_refund_id<>trim(p_external_refund_id) THEN RAISE EXCEPTION 'Invalid external refund ID' USING ERRCODE='22023'; END IF;
SELECT payment_id INTO v_payment FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id;
IF NOT FOUND THEN RAISE EXCEPTION 'Refund unavailable' USING ERRCODE='22023'; END IF;
PERFORM 1 FROM public.ravdic_payments WHERE payment_id=v_payment FOR UPDATE;
SELECT * INTO r FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id FOR UPDATE;
IF r.external_refund_id=p_external_refund_id THEN RETURN false; END IF;
IF r.status<>'processing' OR r.external_refund_id IS NOT NULL THEN RAISE EXCEPTION 'Refund binding conflict' USING ERRCODE='22023'; END IF;
UPDATE public.ravdic_payment_refunds SET external_refund_id=p_external_refund_id,updated_at=now() WHERE refund_id=p_refund_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_refund_bind','payment_refund',p_refund_id::text,'success',jsonb_build_object('external_refund_id',p_external_refund_id));
RETURN true;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_cancel_payment_refund(p_refund_id uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a uuid:=auth.uid();
DECLARE r public.ravdic_payment_refunds%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE v_payment uuid;
BEGIN
IF a IS NULL OR NOT public.ravdic_has_permission('finance.refunds_manage') THEN
RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501';
END IF;
IF p_reason IS NULL OR char_length(trim(p_reason)) NOT BETWEEN 1 AND 500 OR char_length(p_reason)>500 THEN
RAISE EXCEPTION 'Invalid cancellation reason' USING ERRCODE='22023';
END IF;
SELECT payment_id INTO v_payment FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id;
IF NOT FOUND THEN RAISE EXCEPTION 'Refund unavailable' USING ERRCODE='22023'; END IF;
PERFORM 1 FROM public.ravdic_payments WHERE payment_id=v_payment FOR UPDATE;
SELECT * INTO r FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id FOR UPDATE;
IF a=r.user_id THEN RAISE EXCEPTION 'Self refund forbidden' USING ERRCODE='42501'; END IF;
IF r.status='cancelled' THEN RETURN false; END IF;
IF r.status NOT IN('requested','approved') OR r.external_refund_id IS NOT NULL THEN
RAISE EXCEPTION 'Refund cannot be cancelled' USING ERRCODE='22023';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=r.user_id AND currency_code=r.currency_code FOR UPDATE;
IF NOT FOUND OR w.reserved_minor<r.reserved_minor THEN
RAISE EXCEPTION 'Invalid wallet reserve' USING ERRCODE='22023';
END IF;
UPDATE public.ravdic_wallets SET reserved_minor=reserved_minor-r.reserved_minor,updated_at=now() WHERE user_id=r.user_id AND currency_code=r.currency_code;
UPDATE public.ravdic_payment_refunds SET status='cancelled',reserved_minor=0,updated_at=now(),completed_at=now() WHERE refund_id=p_refund_id;
PERFORM public.ravdic_write_audit_event(a,'finance.payment_refund_cancel','payment_refund',p_refund_id::text,'success',jsonb_build_object('reason',p_reason));
RETURN true;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_confirm_payment(p_payment_id uuid, p_event_id uuid, p_provider_key text, p_external_payment_id text, p_currency_code text, p_amount_minor bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE p public.ravdic_payments%ROWTYPE;
DECLARE e public.ravdic_payment_events%ROWTYPE;
DECLARE v_entry uuid;
DECLARE v_key text;
BEGIN
IF p_payment_id IS NULL OR p_event_id IS NULL OR p_provider_key IS NULL OR p_external_payment_id IS NULL OR p_currency_code IS NULL OR p_amount_minor IS NULL OR p_amount_minor<=0 THEN
RAISE EXCEPTION 'Invalid confirmation' USING ERRCODE='22023';
END IF;
SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=p_payment_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Unknown payment' USING ERRCODE='22023'; END IF;
IF p.provider_key IS DISTINCT FROM p_provider_key OR p.external_payment_id IS DISTINCT FROM p_external_payment_id OR p.currency_code IS DISTINCT FROM p_currency_code OR p.amount_minor IS DISTINCT FROM p_amount_minor THEN
RAISE EXCEPTION 'Payment confirmation mismatch' USING ERRCODE='22023';
END IF;
SELECT * INTO e FROM public.ravdic_payment_events WHERE event_id=p_event_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Unknown event' USING ERRCODE='22023'; END IF;
IF e.payment_id IS DISTINCT FROM p_payment_id OR e.provider_key IS DISTINCT FROM p_provider_key OR e.verification_status<>'verified' OR e.event_type<>'payment.succeeded' THEN
RAISE EXCEPTION 'Invalid payment evidence' USING ERRCODE='22023';
END IF;
IF p.status='succeeded' AND p.credited_entry_id IS NOT NULL THEN
IF e.processing_status='pending' THEN
UPDATE public.ravdic_payment_events SET processing_status='ignored',processed_at=now() WHERE event_id=p_event_id;
END IF;
RETURN false;
END IF;
IF p.status<>'processing' OR p.credited_entry_id IS NOT NULL OR e.processing_status<>'pending' THEN
RAISE EXCEPTION 'Invalid payment state' USING ERRCODE='22023';
END IF;
v_key:='payment:'||p_payment_id::text;
IF NOT public.ravdic_credit_wallet(p.user_id,p.currency_code,p.amount_minor,v_key) THEN
RAISE EXCEPTION 'Unexpected existing credit' USING ERRCODE='22023';
END IF;
SELECT entry_id INTO STRICT v_entry FROM public.ravdic_wallet_ledger WHERE idempotency_key=v_key;
UPDATE public.ravdic_payments SET status='succeeded',credited_entry_id=v_entry,confirmed_at=now(),updated_at=now() WHERE payment_id=p_payment_id;
UPDATE public.ravdic_payment_events SET processing_status='processed',processed_at=now() WHERE event_id=p_event_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_confirm','payment',p_payment_id::text,'success',jsonb_build_object('entry_id',v_entry,'amount_minor',p.amount_minor,'currency',p.currency_code));
PERFORM public.ravdic_allocate_ledger_funds((SELECT credited_entry_id FROM public.ravdic_payments WHERE payment_id=p_payment_id));
IF NOT EXISTS(SELECT 1 FROM public.ravdic_wallet_restrictions WHERE user_id=p.user_id AND currency_code=p.currency_code AND is_active AND reason_code IN('security_review','manual_review')) THEN
PERFORM public.ravdic_recover_debts_from_payment(p_payment_id);
ELSE
INSERT INTO public.ravdic_debt_recovery_runs(payment_id,user_id,currency_code,provider_key,deposit_minor,recovered_minor,remaining_minor,repayment_count) VALUES(p.payment_id,p.user_id,p.currency_code,p.provider_key,p.amount_minor,0,p.amount_minor,0); PERFORM public.ravdic_write_audit_event(NULL,'finance.debt_recovery_deferred','payment',p_payment_id::text,'success',jsonb_build_object('reason','manual_or_security_review'));
END IF;
 RETURN true; END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_create_payment(p_user_id uuid, p_provider_key text, p_currency_code text, p_amount_minor bigint, p_idempotency_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE p public.ravdic_payments%ROWTYPE;
DECLARE v_id uuid;
BEGIN
IF p_user_id IS NULL OR p_provider_key IS NULL
OR p_currency_code IS NULL OR p_amount_minor IS NULL
OR p_amount_minor<=0 OR p_idempotency_key IS NULL
OR char_length(p_idempotency_key) NOT BETWEEN 1 AND 255
OR p_idempotency_key<>trim(p_idempotency_key) THEN
RAISE EXCEPTION 'Invalid payment parameters' USING ERRCODE='22023';
END IF;
PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_idempotency_key,0));
SELECT * INTO p FROM public.ravdic_payments WHERE idempotency_key=p_idempotency_key;
IF FOUND THEN
IF p.user_id=p_user_id AND p.provider_key=p_provider_key
AND p.currency_code=p_currency_code AND p.amount_minor=p_amount_minor THEN
RETURN p.payment_id;
END IF;
RAISE EXCEPTION 'Payment key conflict' USING ERRCODE='22023';
END IF;
PERFORM 1 FROM auth.users WHERE id=p_user_id;
IF NOT FOUND THEN
RAISE EXCEPTION 'Unknown user' USING ERRCODE='22023';
END IF;
PERFORM 1 FROM public.ravdic_payment_providers
WHERE provider_key=p_provider_key AND is_enabled FOR SHARE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Provider unavailable' USING ERRCODE='22023';
END IF;
PERFORM 1 FROM public.ravdic_currencies
WHERE currency_code=p_currency_code AND is_enabled AND deposits_enabled FOR SHARE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Currency unavailable' USING ERRCODE='22023';
END IF;
INSERT INTO public.ravdic_payments(user_id,provider_key,currency_code,amount_minor,idempotency_key)
VALUES(p_user_id,p_provider_key,p_currency_code,p_amount_minor,p_idempotency_key)
RETURNING payment_id INTO v_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_create','payment',v_id::text,'success',
jsonb_build_object('user_id',p_user_id,'provider',p_provider_key,'currency',p_currency_code,'amount_minor',p_amount_minor));
RETURN v_id;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_process_refund_event(p_event_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE e public.ravdic_payment_refund_events%ROWTYPE;
DECLARE r public.ravdic_payment_refunds%ROWTYPE;
DECLARE p public.ravdic_payments%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE v_refund uuid;
DECLARE v_payment uuid;
DECLARE v_entry uuid;
DECLARE v_total bigint;
BEGIN
SELECT refund_id INTO v_refund FROM public.ravdic_payment_refund_events WHERE event_id=p_event_id;
IF NOT FOUND THEN RAISE EXCEPTION 'Event unavailable' USING ERRCODE='22023'; END IF;
SELECT payment_id INTO v_payment FROM public.ravdic_payment_refunds WHERE refund_id=v_refund;
SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=v_payment FOR UPDATE;
SELECT * INTO r FROM public.ravdic_payment_refunds WHERE refund_id=v_refund FOR UPDATE;
SELECT * INTO e FROM public.ravdic_payment_refund_events WHERE event_id=p_event_id FOR UPDATE;
IF e.processing_status<>'pending' THEN RETURN e.processing_status; END IF;
IF e.provider_key IS DISTINCT FROM r.provider_key OR e.external_refund_id IS DISTINCT FROM r.external_refund_id OR e.external_payment_id IS DISTINCT FROM p.external_payment_id OR e.currency_code IS DISTINCT FROM r.currency_code OR e.amount_minor IS DISTINCT FROM r.amount_minor THEN
RAISE EXCEPTION 'Event identity mismatch' USING ERRCODE='22023';
END IF;
IF (r.status='succeeded' AND e.event_type='refund.succeeded') OR (r.status='failed' AND e.event_type='refund.failed') THEN
UPDATE public.ravdic_payment_refund_events SET processing_status='ignored',processed_at=now() WHERE event_id=p_event_id;
RETURN 'ignored';
END IF;
IF r.status<>'processing' OR p.status NOT IN('succeeded','partially_refunded') OR EXISTS(SELECT 1 FROM public.ravdic_payment_disputes WHERE payment_id=r.payment_id AND status NOT IN('won','cancelled')) THEN
IF r.status='processing' THEN UPDATE public.ravdic_payment_refunds SET status='reconciliation_required',updated_at=now() WHERE refund_id=v_refund; END IF;
UPDATE public.ravdic_payment_refund_events SET processing_status='reconciliation_required',processed_at=now() WHERE event_id=p_event_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_refund_reconciliation','payment_refund',v_refund::text,'success',jsonb_build_object('event_id',p_event_id));
RETURN 'reconciliation_required';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=r.user_id AND currency_code=r.currency_code FOR UPDATE;
IF NOT FOUND OR r.reserved_minor<>r.amount_minor OR w.reserved_minor<r.amount_minor OR w.balance_minor<r.amount_minor THEN
UPDATE public.ravdic_payment_refunds SET status='reconciliation_required',updated_at=now() WHERE refund_id=v_refund;
UPDATE public.ravdic_payment_refund_events SET processing_status='reconciliation_required',processed_at=now() WHERE event_id=p_event_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_refund_reconciliation','payment_refund',v_refund::text,'success',jsonb_build_object('event_id',p_event_id,'reason','invalid_reserve'));
RETURN 'reconciliation_required';
END IF;
IF e.event_type='refund.succeeded' THEN
IF p.refunded_minor::numeric+r.amount_minor>p.amount_minor THEN
UPDATE public.ravdic_payment_refunds SET status='reconciliation_required',updated_at=now() WHERE refund_id=v_refund;
UPDATE public.ravdic_payment_refund_events SET processing_status='reconciliation_required',processed_at=now() WHERE event_id=p_event_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_refund_reconciliation','payment_refund',v_refund::text,'success',jsonb_build_object('event_id',p_event_id,'reason','refund_limit'));
RETURN 'reconciliation_required';
END IF;
v_total:=p.refunded_minor+r.amount_minor;
UPDATE public.ravdic_wallets SET balance_minor=balance_minor-r.amount_minor,reserved_minor=reserved_minor-r.amount_minor,updated_at=now() WHERE user_id=r.user_id AND currency_code=r.currency_code;
INSERT INTO public.ravdic_wallet_ledger(user_id,currency_code,operation_type,amount_minor,balance_before_minor,balance_after_minor,idempotency_key,description)
VALUES(r.user_id,r.currency_code,'deposit_refund',-r.amount_minor,w.balance_minor,w.balance_minor-r.amount_minor,'bank-refund:'||v_refund::text,'Bank payment refund') RETURNING entry_id INTO v_entry;
UPDATE public.ravdic_payments SET refunded_minor=v_total,status=CASE WHEN v_total=amount_minor THEN 'refunded' ELSE 'partially_refunded' END,updated_at=now() WHERE payment_id=v_payment;
UPDATE public.ravdic_payment_refunds SET status='succeeded',reserved_minor=0,ledger_entry_id=v_entry,completed_at=now(),updated_at=now() WHERE refund_id=v_refund;
ELSE
UPDATE public.ravdic_wallets SET reserved_minor=reserved_minor-r.amount_minor,updated_at=now() WHERE user_id=r.user_id AND currency_code=r.currency_code;
UPDATE public.ravdic_payment_refunds SET status='failed',reserved_minor=0,completed_at=now(),updated_at=now() WHERE refund_id=v_refund;
END IF;
UPDATE public.ravdic_payment_refund_events SET processing_status='processed',processed_at=now() WHERE event_id=p_event_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_refund_complete','payment_refund',v_refund::text,'success',jsonb_build_object('event_id',p_event_id,'event_type',e.event_type,'amount_minor',r.amount_minor,'ledger_entry_id',v_entry));
RETURN 'processed';
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_reconcile_payments()
 RETURNS TABLE(payment_id uuid, amount_minor bigint, refunded_minor bigint, completed_refunds numeric, pending_refunds numeric, credit_correct boolean, refund_correct boolean, refund_limit_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT p.payment_id,p.amount_minor,p.refunded_minor,r.completed,r.pending,
CASE WHEN p.status IN('pending','processing','failed','cancelled') THEN p.credited_entry_id IS NULL ELSE COALESCE(l.operation_type='deposit' AND l.amount_minor=p.amount_minor AND l.user_id=p.user_id AND l.currency_code=p.currency_code,false) END,
p.refunded_minor::numeric=r.completed,
r.completed+r.pending<=p.amount_minor::numeric
FROM public.ravdic_payments p
LEFT JOIN public.ravdic_wallet_ledger l ON l.entry_id=p.credited_entry_id
CROSS JOIN LATERAL(
SELECT COALESCE(sum(x.amount_minor) FILTER(WHERE x.status='succeeded'),0) AS completed,
COALESCE(sum(x.amount_minor) FILTER(WHERE x.status IN('requested','approved','processing','reconciliation_required')),0) AS pending
FROM public.ravdic_payment_refunds x WHERE x.payment_id=p.payment_id
) r;
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_register_refund_event(p_refund_id uuid, p_provider_key text, p_external_event_id text, p_external_refund_id text, p_external_payment_id text, p_currency_code text, p_amount_minor bigint, p_event_type text, p_evidence_hash text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_payment_refunds%ROWTYPE;
DECLARE p public.ravdic_payments%ROWTYPE;
DECLARE e public.ravdic_payment_refund_events%ROWTYPE;
DECLARE v_payment uuid;
DECLARE v_id uuid;
BEGIN
IF p_refund_id IS NULL OR p_provider_key IS NULL OR p_external_event_id IS NULL OR char_length(p_external_event_id) NOT BETWEEN 1 AND 255 OR p_external_event_id<>trim(p_external_event_id) OR p_external_refund_id IS NULL OR p_external_payment_id IS NULL OR p_currency_code IS NULL OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_event_type IS NULL OR p_event_type NOT IN('refund.succeeded','refund.failed') OR p_evidence_hash IS NULL OR p_evidence_hash!~'^[a-f0-9]{64}$' THEN
RAISE EXCEPTION 'Invalid refund event' USING ERRCODE='22023';
END IF;
PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('refund-event:'||p_provider_key||':'||p_external_event_id,0));
SELECT * INTO e FROM public.ravdic_payment_refund_events WHERE provider_key=p_provider_key AND external_event_id=p_external_event_id;
IF FOUND THEN
IF e.refund_id=p_refund_id AND e.external_refund_id=p_external_refund_id AND e.external_payment_id=p_external_payment_id AND e.currency_code=p_currency_code AND e.amount_minor=p_amount_minor AND e.event_type=p_event_type AND e.evidence_hash=p_evidence_hash THEN RETURN e.event_id; END IF;
RAISE EXCEPTION 'Refund event conflict' USING ERRCODE='22023';
END IF;
SELECT payment_id INTO v_payment FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id;
IF NOT FOUND THEN RAISE EXCEPTION 'Refund unavailable' USING ERRCODE='22023'; END IF;
SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=v_payment FOR UPDATE;
SELECT * INTO r FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id FOR UPDATE;
IF r.provider_key IS DISTINCT FROM p_provider_key OR r.external_refund_id IS DISTINCT FROM p_external_refund_id OR p.external_payment_id IS DISTINCT FROM p_external_payment_id OR r.currency_code IS DISTINCT FROM p_currency_code OR r.amount_minor IS DISTINCT FROM p_amount_minor THEN
RAISE EXCEPTION 'Refund event identity mismatch' USING ERRCODE='22023';
END IF;
IF r.status NOT IN('processing','succeeded','failed','reconciliation_required') THEN RAISE EXCEPTION 'Invalid refund state' USING ERRCODE='22023'; END IF;
INSERT INTO public.ravdic_payment_refund_events(refund_id,provider_key,external_event_id,external_refund_id,external_payment_id,currency_code,amount_minor,event_type,evidence_hash)
VALUES(p_refund_id,p_provider_key,p_external_event_id,p_external_refund_id,p_external_payment_id,p_currency_code,p_amount_minor,p_event_type,p_evidence_hash) RETURNING event_id INTO v_id;
RETURN v_id;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_register_verified_payment_event(p_provider_key text, p_external_event_id text, p_payment_id uuid, p_event_type text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE e public.ravdic_payment_events%ROWTYPE;
DECLARE v_id uuid;
BEGIN
IF p_provider_key IS NULL OR p_external_event_id IS NULL OR p_payment_id IS NULL OR p_event_type IS NULL
OR char_length(p_external_event_id) NOT BETWEEN 1 AND 255
OR char_length(p_event_type) NOT BETWEEN 1 AND 100
OR p_external_event_id<>trim(p_external_event_id)
OR p_event_type<>trim(p_event_type) THEN
RAISE EXCEPTION 'Invalid event parameters' USING ERRCODE='22023';
END IF;
PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('payment-event:'||p_provider_key||':'||p_external_event_id,0));
SELECT * INTO e FROM public.ravdic_payment_events WHERE provider_key=p_provider_key AND external_event_id=p_external_event_id;
IF FOUND THEN
IF e.payment_id=p_payment_id AND e.event_type=p_event_type AND e.verification_status='verified' THEN RETURN e.event_id; END IF;
RAISE EXCEPTION 'Event conflict' USING ERRCODE='22023';
END IF;
PERFORM 1 FROM public.ravdic_payments WHERE payment_id=p_payment_id AND provider_key=p_provider_key AND external_payment_id IS NOT NULL;
IF NOT FOUND THEN
RAISE EXCEPTION 'Payment mismatch' USING ERRCODE='22023';
END IF;
INSERT INTO public.ravdic_payment_events(provider_key,external_event_id,payment_id,event_type,verification_status)
VALUES(p_provider_key,p_external_event_id,p_payment_id,p_event_type,'verified') RETURNING event_id INTO v_id;
RETURN v_id;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_request_payment_refund(p_payment_id uuid, p_amount_minor bigint, p_idempotency_key text, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a uuid:=auth.uid();
DECLARE p public.ravdic_payments%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE r public.ravdic_payment_refunds%ROWTYPE;
DECLARE v_total numeric;
DECLARE v_id uuid;
BEGIN
IF a IS NULL OR NOT public.ravdic_has_permission('finance.refunds_manage') THEN
RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501';
END IF;
IF p_payment_id IS NULL OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 1 AND 240 OR p_idempotency_key<>trim(p_idempotency_key) OR p_reason IS NULL OR char_length(trim(p_reason)) NOT BETWEEN 1 AND 500 OR char_length(p_reason)>500 THEN
RAISE EXCEPTION 'Invalid refund parameters' USING ERRCODE='22023';
END IF;
PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bank-refund:'||p_idempotency_key,0));
SELECT * INTO r FROM public.ravdic_payment_refunds WHERE idempotency_key=p_idempotency_key;
IF FOUND THEN
IF r.payment_id=p_payment_id AND r.amount_minor=p_amount_minor AND r.requested_by=a AND r.reason=p_reason THEN RETURN r.refund_id; END IF;
RAISE EXCEPTION 'Refund key conflict' USING ERRCODE='22023';
END IF;
SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=p_payment_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Payment unavailable' USING ERRCODE='22023'; END IF;
IF p.user_id=a THEN RAISE EXCEPTION 'Self refund forbidden' USING ERRCODE='42501'; END IF;
IF p.status NOT IN('succeeded','partially_refunded') OR p.credited_entry_id IS NULL THEN
RAISE EXCEPTION 'Payment not refundable' USING ERRCODE='22023';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=p.user_id AND currency_code=p.currency_code FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='22023'; END IF;
IF public.ravdic_check_wallet_restriction(p.user_id,p.currency_code,'spending') THEN
RAISE EXCEPTION 'Wallet restricted' USING ERRCODE='42501';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_payment_disputes WHERE payment_id=p.payment_id AND status NOT IN('won','cancelled')) THEN
RAISE EXCEPTION 'Payment disputed' USING ERRCODE='22023';
END IF;
SELECT COALESCE(sum(amount_minor),0) INTO v_total FROM public.ravdic_payment_refunds WHERE payment_id=p.payment_id AND status IN('requested','approved','processing','reconciliation_required');
IF p.refunded_minor::numeric+v_total+p_amount_minor+public.ravdic_payment_recovered_minor(p.payment_id)>p.amount_minor THEN
RAISE EXCEPTION 'Refund exceeds payment' USING ERRCODE='22023';
END IF;
IF w.balance_minor-w.reserved_minor<p_amount_minor THEN
RAISE EXCEPTION 'Insufficient available balance' USING ERRCODE='22023';
END IF;
UPDATE public.ravdic_wallets SET reserved_minor=reserved_minor+p_amount_minor,updated_at=now() WHERE user_id=p.user_id AND currency_code=p.currency_code;
INSERT INTO public.ravdic_payment_refunds(payment_id,user_id,currency_code,provider_key,amount_minor,reserved_minor,idempotency_key,reason,requested_by)
VALUES(p.payment_id,p.user_id,p.currency_code,p.provider_key,p_amount_minor,p_amount_minor,p_idempotency_key,p_reason,a)
RETURNING refund_id INTO v_id;
PERFORM public.ravdic_write_audit_event(a,'finance.payment_refund_request','payment_refund',v_id::text,'success',jsonb_build_object('payment_id',p.payment_id,'amount_minor',p_amount_minor,'currency',p.currency_code));
RETURN v_id;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_start_payment_refund(p_refund_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_payment_refunds%ROWTYPE;
DECLARE p public.ravdic_payments%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE v_payment uuid;
BEGIN
SELECT payment_id INTO v_payment FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id;
IF NOT FOUND THEN RAISE EXCEPTION 'Refund unavailable' USING ERRCODE='22023'; END IF;
SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=v_payment FOR UPDATE;
SELECT * INTO r FROM public.ravdic_payment_refunds WHERE refund_id=p_refund_id FOR UPDATE;
IF r.status='processing' THEN RETURN false; END IF;
IF r.status<>'approved' OR r.approved_by IS NULL OR r.requested_by IS NULL OR r.approved_by=r.requested_by OR r.approved_by=r.user_id OR r.requested_by=r.user_id OR r.reserved_minor<>r.amount_minor THEN
RAISE EXCEPTION 'Refund not approved' USING ERRCODE='22023';
END IF;
IF p.status NOT IN('succeeded','partially_refunded') OR p.credited_entry_id IS NULL OR p.external_payment_id IS NULL OR p.refunded_minor::numeric+r.amount_minor+public.ravdic_payment_recovered_minor(p.payment_id)>p.amount_minor THEN
RAISE EXCEPTION 'Payment not refundable' USING ERRCODE='22023';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=r.user_id AND currency_code=r.currency_code FOR UPDATE;
IF NOT FOUND OR w.reserved_minor<r.amount_minor THEN RAISE EXCEPTION 'Invalid reserve' USING ERRCODE='22023'; END IF;
IF public.ravdic_check_wallet_restriction(r.user_id,r.currency_code,'spending') THEN RAISE EXCEPTION 'Wallet restricted' USING ERRCODE='42501'; END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_payment_disputes WHERE payment_id=r.payment_id AND status NOT IN('won','cancelled')) THEN RAISE EXCEPTION 'Payment disputed' USING ERRCODE='22023'; END IF;
UPDATE public.ravdic_payment_refunds SET status='processing',updated_at=now() WHERE refund_id=p_refund_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.payment_refund_start','payment_refund',p_refund_id::text,'success','{}'::jsonb);
RETURN true;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_payment_recovered_minor(p_payment_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT COALESCE((SELECT recovered_minor FROM public.ravdic_debt_recovery_runs WHERE payment_id=p_payment_id),0::bigint);
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_reconcile_payment_losses()
 RETURNS TABLE(payment_id uuid, amount_minor bigint, refunded_minor bigint, chargeback_minor numeric, pending_refund_minor numeric, loss_limit_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT p.payment_id,p.amount_minor,p.refunded_minor,c.total,r.total,p.refunded_minor::numeric+c.total+r.total<=p.amount_minor::numeric
FROM public.ravdic_payments p
CROSS JOIN LATERAL(SELECT COALESCE(sum(s.amount_minor),0) AS total FROM public.ravdic_chargeback_settlements s JOIN public.ravdic_payment_disputes d ON d.dispute_id=s.dispute_id WHERE d.payment_id=p.payment_id) c
CROSS JOIN LATERAL(SELECT COALESCE(sum(x.amount_minor),0) AS total FROM public.ravdic_payment_refunds x WHERE x.payment_id=p.payment_id AND x.status IN('requested','approved','processing','reconciliation_required')) r;
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_recover_debts_from_payment(p_payment_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE p public.ravdic_payments%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE d public.ravdic_wallet_debts%ROWTYPE;
DECLARE r public.ravdic_debt_recovery_runs%ROWTYPE;
DECLARE l public.ravdic_wallet_ledger%ROWTYPE;
DECLARE v_budget bigint;
DECLARE v_amount bigint;
DECLARE v_recovered bigint:=0;
DECLARE v_count integer:=0;
DECLARE v_id uuid;
DECLARE v_repayment uuid;
DECLARE v_items uuid[]:=ARRAY[]::uuid[];
BEGIN
IF p_payment_id IS NULL THEN
RAISE EXCEPTION 'Payment required' USING ERRCODE='22023';
END IF;
SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=p_payment_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Payment unavailable' USING ERRCODE='22023';
END IF;
SELECT * INTO r FROM public.ravdic_debt_recovery_runs WHERE payment_id=p_payment_id;
IF FOUND THEN RETURN r.recovery_id; END IF;
IF p.status<>'succeeded' OR p.credited_entry_id IS NULL OR p.refunded_minor<>0 THEN
RAISE EXCEPTION 'Payment not eligible for recovery' USING ERRCODE='22023';
END IF;
SELECT * INTO l FROM public.ravdic_wallet_ledger WHERE entry_id=p.credited_entry_id;
IF NOT FOUND OR l.operation_type<>'deposit' OR l.amount_minor<>p.amount_minor OR l.user_id<>p.user_id OR l.currency_code<>p.currency_code THEN
RAISE EXCEPTION 'Deposit ledger mismatch' USING ERRCODE='22023';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_payment_disputes WHERE payment_id=p_payment_id AND status NOT IN('won','cancelled')) THEN
RAISE EXCEPTION 'Payment dispute requires reconciliation' USING ERRCODE='22023';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_payment_refunds WHERE payment_id=p_payment_id AND status NOT IN('failed','cancelled')) THEN
RAISE EXCEPTION 'Payment refund requires reconciliation' USING ERRCODE='22023';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=p.user_id AND currency_code=p.currency_code FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='22023';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_wallet_restrictions WHERE user_id=p.user_id AND currency_code=p.currency_code AND is_active AND reason_code IN('security_review','manual_review')) THEN
RAISE EXCEPTION 'Wallet requires manual review' USING ERRCODE='42501';
END IF;
v_budget:=least(p.amount_minor,public.ravdic_available_cash(p.user_id,p.currency_code));
FOR d IN SELECT * FROM public.ravdic_wallet_debts WHERE user_id=p.user_id AND currency_code=p.currency_code AND status='outstanding' ORDER BY created_at,debt_id FOR UPDATE LOOP
EXIT WHEN v_budget<=0;
v_amount:=least(v_budget,d.outstanding_minor);
IF v_amount>0 THEN
v_repayment:=public.ravdic_repay_wallet_debt(d.debt_id,v_amount,'auto:'||p_payment_id::text||':'||d.debt_id::text);
v_items:=array_append(v_items,v_repayment);
v_budget:=v_budget-v_amount;
v_recovered:=v_recovered+v_amount;
v_count:=v_count+1;
END IF;
END LOOP;
INSERT INTO public.ravdic_debt_recovery_runs(payment_id,user_id,currency_code,provider_key,deposit_minor,recovered_minor,remaining_minor,repayment_count)
VALUES(p_payment_id,p.user_id,p.currency_code,p.provider_key,p.amount_minor,v_recovered,p.amount_minor-v_recovered,v_count) RETURNING recovery_id INTO v_id;
FOREACH v_repayment IN ARRAY v_items LOOP
INSERT INTO public.ravdic_debt_recovery_items(recovery_id,repayment_id) VALUES(v_id,v_repayment);
END LOOP;
PERFORM public.ravdic_write_audit_event(NULL,'finance.debt_auto_recovery','payment',p_payment_id::text,'success',jsonb_build_object('recovery_id',v_id,'deposit_minor',p.amount_minor,'recovered_minor',v_recovered,'remaining_minor',p.amount_minor-v_recovered,'repayment_count',v_count));
RETURN v_id;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_available_cash(p_user_id uuid, p_currency_code text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_cash bigint;
BEGIN
PERFORM public.ravdic_initialize_wallet_funds(p_user_id,p_currency_code);
SELECT balance_minor-reserved_minor INTO v_cash FROM public.ravdic_wallet_fund_balances WHERE user_id=p_user_id AND currency_code=p_currency_code AND fund_type='cash' FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Cash fund unavailable' USING ERRCODE='22023'; END IF;
RETURN v_cash;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_repay_wallet_debt(p_debt_id uuid, p_amount_minor bigint, p_idempotency_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE d public.ravdic_wallet_debts%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE r public.ravdic_debt_repayments%ROWTYPE;
DECLARE v_user uuid;
DECLARE v_currency text;
DECLARE v_entry uuid;
DECLARE v_id uuid;
DECLARE v_after bigint;
BEGIN
IF p_debt_id IS NULL OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 1 AND 240 OR p_idempotency_key<>trim(p_idempotency_key) THEN
RAISE EXCEPTION 'Invalid repayment parameters' USING ERRCODE='22023';
END IF;
SELECT user_id,currency_code INTO v_user,v_currency FROM public.ravdic_wallet_debts WHERE debt_id=p_debt_id;
IF NOT FOUND THEN RAISE EXCEPTION 'Debt unavailable' USING ERRCODE='22023'; END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=v_user AND currency_code=v_currency FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='22023'; END IF;
PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('debt-repayment:'||p_idempotency_key,0));
SELECT * INTO r FROM public.ravdic_debt_repayments WHERE idempotency_key=p_idempotency_key;
IF FOUND THEN
IF r.debt_id=p_debt_id AND r.amount_minor=p_amount_minor THEN RETURN r.repayment_id; END IF;
RAISE EXCEPTION 'Repayment key conflict' USING ERRCODE='22023';
END IF;
SELECT * INTO d FROM public.ravdic_wallet_debts WHERE debt_id=p_debt_id FOR UPDATE;
IF d.status<>'outstanding' OR p_amount_minor>d.outstanding_minor THEN
RAISE EXCEPTION 'Invalid repayment amount' USING ERRCODE='22023';
END IF;
IF public.ravdic_available_cash(d.user_id,d.currency_code)<p_amount_minor THEN
RAISE EXCEPTION 'Insufficient available balance' USING ERRCODE='22023';
END IF;
v_after:=d.outstanding_minor-p_amount_minor;
UPDATE public.ravdic_wallets SET balance_minor=balance_minor-p_amount_minor,updated_at=now() WHERE user_id=d.user_id AND currency_code=d.currency_code;
INSERT INTO public.ravdic_wallet_ledger(user_id,currency_code,operation_type,amount_minor,balance_before_minor,balance_after_minor,idempotency_key,description)
VALUES(d.user_id,d.currency_code,'debt_repayment',-p_amount_minor,w.balance_minor,w.balance_minor-p_amount_minor,'debt-repayment:'||p_idempotency_key,'Chargeback debt repayment') RETURNING entry_id INTO v_entry;
UPDATE public.ravdic_wallet_debts SET outstanding_minor=v_after,status=CASE WHEN v_after=0 THEN 'settled' ELSE 'outstanding' END,closed_at=CASE WHEN v_after=0 THEN now() ELSE NULL END,updated_at=now() WHERE debt_id=p_debt_id;
IF v_after=0 THEN
UPDATE public.ravdic_wallet_restrictions SET is_active=false,released_at=now() WHERE dispute_id=d.dispute_id AND reason_code='outstanding_debt' AND is_active;
END IF;
INSERT INTO public.ravdic_debt_repayments(debt_id,user_id,currency_code,amount_minor,outstanding_before_minor,outstanding_after_minor,ledger_entry_id,idempotency_key)
VALUES(p_debt_id,d.user_id,d.currency_code,p_amount_minor,d.outstanding_minor,v_after,v_entry,p_idempotency_key) RETURNING repayment_id INTO v_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.debt_repayment','wallet_debt',p_debt_id::text,'success',jsonb_build_object('repayment_id',v_id,'amount_minor',p_amount_minor,'remaining_minor',v_after));
RETURN v_id;
END;$function$;

REVOKE ALL ON FUNCTION public.ravdic_approve_payment_refund(uuid),
public.ravdic_bind_payment(uuid,text),
public.ravdic_bind_payment_refund(uuid,text),
public.ravdic_cancel_payment_refund(uuid,text),
public.ravdic_confirm_payment(uuid,uuid,text,text,text,bigint),
public.ravdic_create_payment(uuid,text,text,bigint,text),
public.ravdic_process_refund_event(uuid),
public.ravdic_reconcile_payments(),
public.ravdic_register_refund_event(uuid,text,text,text,text,text,bigint,text,text),
public.ravdic_register_verified_payment_event(text,text,uuid,text),
public.ravdic_request_payment_refund(uuid,bigint,text,text),
public.ravdic_start_payment_refund(uuid),
public.ravdic_payment_recovered_minor(uuid),
public.ravdic_reconcile_payment_losses(),
public.ravdic_recover_debts_from_payment(uuid),
public.ravdic_available_cash(uuid,text),
public.ravdic_repay_wallet_debt(uuid,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ravdic_create_payment(uuid,text,text,bigint,text),public.ravdic_bind_payment(uuid,text) TO service_role;
COMMIT;
