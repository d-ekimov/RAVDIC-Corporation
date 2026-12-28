-- Atomic bridge between trusted synthetic canonical GET evidence and native ledger.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE SCHEMA ravdic_payment_bridge_fixture;
REVOKE ALL ON SCHEMA ravdic_payment_bridge_fixture FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_payment_bridge_fixture.control(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,merchant text NOT NULL CHECK(merchant='fixture-merchant'));
INSERT INTO ravdic_payment_bridge_fixture.control VALUES(true,false,'fixture-merchant');
CREATE TABLE ravdic_payment_bridge_fixture.bound_payments(payment_id uuid PRIMARY KEY REFERENCES public.ravdic_payments(payment_id) ON DELETE RESTRICT,merchant text NOT NULL CHECK(merchant='fixture-merchant'));
CREATE TABLE ravdic_payment_bridge_fixture.evidence(
 external_event_id text PRIMARY KEY,
 payment_id uuid NOT NULL REFERENCES public.ravdic_payments(payment_id) ON DELETE RESTRICT,
 refund_id uuid REFERENCES public.ravdic_payment_refunds(refund_id) ON DELETE RESTRICT,
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object' AND octet_length(body::text)<8192),
 outcome text NOT NULL CHECK(outcome IN('applied','duplicate','reconciliation_required'))
);
ALTER TABLE ravdic_payment_bridge_fixture.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_payment_bridge_fixture.bound_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_payment_bridge_fixture.evidence ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION ravdic_payment_bridge_fixture.apply_verified(e jsonb) RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE pid uuid; rid uuid; amount bigint; ext text; external_payment text; external_refund text; event_type text; evidence_hash text;
DECLARE p public.ravdic_payments%ROWTYPE; r public.ravdic_payment_refunds%ROWTYPE; seen ravdic_payment_bridge_fixture.evidence%ROWTYPE; native_id uuid; native_status text; outcome text;
DECLARE id_pattern text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
 IF e IS NULL OR jsonb_typeof(e)<>'object' OR octet_length(e::text)>=8192 OR NOT EXISTS(SELECT 1 FROM ravdic_payment_bridge_fixture.control WHERE singleton AND enabled AND merchant=e->>'merchant')
 OR e->>'provider' IS DISTINCT FROM 'fixture_yoo' OR e->>'currency' IS DISTINCT FROM 'RUB' OR e->'test' IS DISTINCT FROM 'true'::jsonb
 OR jsonb_typeof(e->'amountMinor') IS DISTINCT FROM 'string' OR coalesce(e->>'amountMinor','') !~ '^[1-9][0-9]{0,18}$'
 OR coalesce(e->>'paymentId','') !~ id_pattern OR coalesce(e->>'externalPaymentId','') !~ id_pattern OR coalesce(e->>'evidenceHash','') !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'Synthetic verified evidence unavailable' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM ravdic_payment_bridge_fixture.control WHERE singleton AND enabled AND merchant=e->>'merchant' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Synthetic bridge disabled' USING ERRCODE='22023'; END IF;
 pid:=(e->>'paymentId')::uuid;amount:=(e->>'amountMinor')::bigint;external_payment:=e->>'externalPaymentId';event_type:=e->>'eventType';evidence_hash:=e->>'evidenceHash';
 IF event_type='payment.succeeded' THEN
  IF NOT (e ?& ARRAY['provider','paymentId','externalPaymentId','currency','amountMinor','status','paid','merchant','test','eventType','externalEventId','evidenceHash'])
   OR (SELECT count(*) FROM jsonb_object_keys(e))<>12 OR e->>'status' IS DISTINCT FROM 'succeeded' OR e->'paid' IS DISTINCT FROM 'true'::jsonb
   THEN RAISE EXCEPTION 'Payment evidence invalid' USING ERRCODE='22023';END IF;
  ext:='fixture-yoo:'||external_payment||':payment.succeeded';
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('payment-event:fixture_yoo:'||ext,0));
 ELSIF event_type='refund.succeeded' THEN
  IF NOT (e ?& ARRAY['provider','refundId','paymentId','externalRefundId','externalPaymentId','currency','amountMinor','eventType','merchant','test','externalEventId','evidenceHash'])
   OR (SELECT count(*) FROM jsonb_object_keys(e))<>12 OR coalesce(e->>'refundId','') !~ id_pattern OR coalesce(e->>'externalRefundId','') !~ id_pattern
   THEN RAISE EXCEPTION 'Refund evidence invalid' USING ERRCODE='22023';END IF;
  rid:=(e->>'refundId')::uuid;external_refund:=e->>'externalRefundId';ext:='fixture-yoo:'||external_refund||':refund.succeeded';
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('refund-event:fixture_yoo:'||ext,0));
 ELSE RAISE EXCEPTION 'Unsupported event' USING ERRCODE='22023'; END IF;
 IF e->>'externalEventId' IS DISTINCT FROM ext THEN RAISE EXCEPTION 'Event identity invalid' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM public.ravdic_payments WHERE payment_id=pid FOR UPDATE;
 IF NOT FOUND OR p.provider_key<>'fixture_yoo' OR p.currency_code<>'RUB' OR p.external_payment_id IS DISTINCT FROM external_payment
 OR NOT EXISTS(SELECT 1 FROM ravdic_payment_bridge_fixture.bound_payments WHERE payment_id=pid AND merchant=e->>'merchant') THEN RAISE EXCEPTION 'Canonical payment binding mismatch' USING ERRCODE='22023'; END IF;
 IF rid IS NULL AND p.amount_minor<>amount THEN RAISE EXCEPTION 'Canonical payment amount mismatch' USING ERRCODE='22023'; END IF;
 IF rid IS NOT NULL THEN
  SELECT * INTO r FROM public.ravdic_payment_refunds WHERE refund_id=rid FOR UPDATE;
  IF NOT FOUND OR r.payment_id<>pid OR r.provider_key<>'fixture_yoo' OR r.currency_code<>'RUB' OR r.external_refund_id IS DISTINCT FROM external_refund OR r.amount_minor<>amount OR amount>p.amount_minor THEN RAISE EXCEPTION 'Canonical refund mismatch' USING ERRCODE='22023';END IF;
 END IF;
 SELECT * INTO seen FROM ravdic_payment_bridge_fixture.evidence WHERE external_event_id=ext;
 IF FOUND THEN
  IF seen.body IS DISTINCT FROM e OR seen.payment_id<>pid OR seen.refund_id IS DISTINCT FROM rid THEN RAISE EXCEPTION 'Evidence conflict requires review' USING ERRCODE='22023';END IF;
  RETURN CASE WHEN seen.outcome='reconciliation_required' THEN NULL ELSE false END;
 END IF;
 IF rid IS NULL THEN
  -- Native confirm and evidence append share one transaction. Any thrown error rolls back both.
  IF p.status IN('partially_refunded','refunded') AND p.credited_entry_id IS NOT NULL THEN outcome:='duplicate';
  ELSE native_id:=public.ravdic_register_verified_payment_event('fixture_yoo',ext,pid,'payment.succeeded');
    outcome:=CASE WHEN public.ravdic_confirm_payment(pid,native_id,'fixture_yoo',external_payment,'RUB',amount) THEN 'applied' ELSE 'duplicate' END;
  END IF;
 ELSE
  IF r.status='succeeded' AND r.ledger_entry_id IS NOT NULL THEN outcome:='duplicate';
  ELSE native_id:=public.ravdic_register_refund_event(rid,'fixture_yoo',ext,external_refund,external_payment,'RUB',amount,'refund.succeeded',evidence_hash);
   native_status:=public.ravdic_process_refund_event(native_id);
   outcome:=CASE WHEN native_status='processed' AND (SELECT status='succeeded' FROM public.ravdic_payment_refunds WHERE refund_id=rid) THEN 'applied' WHEN native_status='ignored' THEN 'duplicate' ELSE 'reconciliation_required' END;
  END IF;
 END IF;
 INSERT INTO ravdic_payment_bridge_fixture.evidence VALUES(ext,pid,rid,e,outcome);
 RETURN CASE outcome WHEN 'applied' THEN true WHEN 'duplicate' THEN false ELSE NULL END;
END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_payment_bridge_fixture FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_payment_bridge_fixture FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
