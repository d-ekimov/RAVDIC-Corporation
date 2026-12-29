-- Isolated model catalog and proxy dispatch gate, no provider call or financial mutation.
-- Only synthetic text projections accepted. Actual provider message/price schema remains unapproved.
BEGIN;
CREATE SCHEMA ravdic_evoai_proxy_private;
REVOKE ALL ON SCHEMA ravdic_evoai_proxy_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_proxy_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','fixture')),currency text NOT NULL CHECK(currency~'^[A-Z]{3}$'));
INSERT INTO ravdic_evoai_proxy_private.control VALUES(true,'disabled','RUB');
CREATE TABLE ravdic_evoai_proxy_private.bindings(
 wire_model text PRIMARY KEY CHECK(char_length(wire_model) BETWEEN 1 AND 254),
 service_id uuid NOT NULL REFERENCES public.ravdic_billing_services(service_id),
 feature_key text NOT NULL CHECK(feature_key~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'),
 enabled boolean NOT NULL DEFAULT false,fixture_reserve_minor bigint NOT NULL CHECK(fixture_reserve_minor>0)
);
CREATE TABLE ravdic_evoai_proxy_private.requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 app_session_id uuid NOT NULL REFERENCES ravdic_desktop_grant_private.app_sessions(id) ON DELETE CASCADE,
 owner text NOT NULL CHECK(owner IN('robot','waifu')),wire_model text NOT NULL REFERENCES ravdic_evoai_proxy_private.bindings(wire_model),service_id uuid NOT NULL,
 idem_hash bytea NOT NULL CHECK(octet_length(idem_hash)=32),request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 currency text NOT NULL,reserve_minor bigint NOT NULL,
 state text NOT NULL CHECK(state IN('prepared','reserved','dispatch_started','ambiguous','settled','cancelled')),
 finance_request_id uuid UNIQUE,hold_id uuid UNIQUE,created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 UNIQUE(subject_id,idem_hash),CHECK((finance_request_id IS NULL)=(hold_id IS NULL))
);
ALTER TABLE ravdic_evoai_proxy_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_proxy_private.bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_proxy_private.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_proxy_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
CREATE FUNCTION ravdic_evoai_proxy_private.eligible(p_subject uuid,p_model text,p_currency text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_proxy_private.control cfg
 JOIN ravdic_evoai_proxy_private.bindings b ON b.wire_model=p_model AND b.enabled
 JOIN public.ravdic_billing_services s ON s.service_id=b.service_id AND s.product_key='evoai' AND s.is_enabled
 JOIN public.ravdic_currencies c ON c.currency_code=cfg.currency AND c.is_enabled AND c.spending_enabled
 WHERE cfg.singleton AND cfg.mode='fixture' AND cfg.currency=p_currency
 AND public.ravdic_user_has_product_access(p_subject,'evoai') IS TRUE
 AND EXISTS(SELECT 1 FROM ravdic_evoai_entitlement_private.effective_grants(p_subject) g WHERE g.feature_key=b.feature_key)
 AND EXISTS(SELECT 1 FROM public.ravdic_service_prices p WHERE p.service_id=s.service_id AND p.currency_code=c.currency_code AND p.effective_from<=statement_timestamp()));
$f$;
CREATE FUNCTION ravdic_evoai_proxy_private.read_models(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;currency text;items jsonb;BEGIN
 SELECT cfg.currency INTO currency FROM ravdic_evoai_proxy_private.control cfg WHERE cfg.singleton AND cfg.mode='fixture';IF NOT FOUND THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('model',b.wire_model,'feature',b.feature_key,'kinds',jsonb_build_array('text')) ORDER BY b.wire_model),'[]') INTO items
 FROM ravdic_evoai_proxy_private.bindings b WHERE ravdic_evoai_proxy_private.eligible(x.subject_id,b.wire_model,currency);
 IF jsonb_array_length(items)>200 THEN RETURN jsonb_build_object('status',503);END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('items',items));
END $f$;
CREATE FUNCTION ravdic_evoai_proxy_private.valid_fixture_body(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $f$
DECLARE m jsonb;BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>16384 OR NOT(p?&ARRAY['model','kind','owner','product','messages','attachments'])
 OR(SELECT count(*) FROM jsonb_object_keys(p))<>6 OR p->>'kind' IS DISTINCT FROM 'text' OR p->>'product' IS DISTINCT FROM 'evoai'
 OR coalesce(p->>'owner','') NOT IN('robot','waifu') OR jsonb_typeof(p->'model') IS DISTINCT FROM 'string' OR coalesce(char_length(p->>'model'),0) NOT BETWEEN 1 AND 254
 OR jsonb_typeof(p->'messages') IS DISTINCT FROM 'array' OR p->'attachments' IS DISTINCT FROM '[]'::jsonb THEN RETURN false;END IF;
 IF jsonb_array_length(p->'messages') NOT BETWEEN 1 AND 100 THEN RETURN false;END IF;
 FOR m IN SELECT value FROM jsonb_array_elements(p->'messages') LOOP
  IF jsonb_typeof(m) IS DISTINCT FROM 'object' THEN RETURN false;END IF;
  IF NOT(m?&ARRAY['role','content']) OR(SELECT count(*) FROM jsonb_object_keys(m))<>2 OR coalesce(m->>'role','') NOT IN('user','assistant')
  OR jsonb_typeof(m->'content') IS DISTINCT FROM 'string' OR coalesce(m->>'content','')!~'^synthetic-[A-Za-z0-9_-]{1,64}$' THEN RETURN false;END IF;
 END LOOP;RETURN true;
END $f$;
CREATE FUNCTION ravdic_evoai_proxy_private.prepare_fixture(p_access text,p_key text,p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;currency text;b ravdic_evoai_proxy_private.bindings%ROWTYPE;w public.ravdic_wallets%ROWTYPE;old ravdic_evoai_proxy_private.requests%ROWTYPE;k bytea;fp bytea;newid uuid;BEGIN
 SELECT cfg.currency INTO currency FROM ravdic_evoai_proxy_private.control cfg WHERE cfg.singleton AND cfg.mode='fixture';IF NOT FOUND THEN RETURN jsonb_build_object('status',503);END IF;
 IF coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR NOT ravdic_evoai_proxy_private.valid_fixture_body(p_body) THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_proxy_private.eligible(x.subject_id,p_body->>'model',currency) THEN RETURN jsonb_build_object('status',403);END IF;
 SELECT * INTO b FROM ravdic_evoai_proxy_private.bindings q WHERE q.wire_model=p_body->>'model';
 k:=sha256(convert_to(p_key,'UTF8'));fp:=sha256(convert_to(p_body::text,'UTF8'));
 SELECT * INTO old FROM ravdic_evoai_proxy_private.requests q WHERE q.subject_id=x.subject_id AND q.idem_hash=k;
 IF FOUND THEN IF old.request_hash<>fp THEN RETURN jsonb_build_object('status',409);END IF;RETURN jsonb_build_object('status',200,'requestId',old.id,'state',old.state);END IF;
 SELECT * INTO w FROM public.ravdic_wallets q WHERE q.user_id=x.subject_id AND q.currency_code=currency;
 IF NOT FOUND OR w.balance_minor-w.reserved_minor<b.fixture_reserve_minor OR public.ravdic_check_wallet_restriction(x.subject_id,currency,'spending') IS DISTINCT FROM false THEN RETURN jsonb_build_object('status',403);END IF;
 INSERT INTO ravdic_evoai_proxy_private.requests(subject_id,app_session_id,owner,wire_model,service_id,idem_hash,request_hash,currency,reserve_minor,state)
 VALUES(x.subject_id,x.session_id,p_body->>'owner',b.wire_model,b.service_id,k,fp,currency,b.fixture_reserve_minor,'prepared') RETURNING id INTO newid;
 RETURN jsonb_build_object('status',200,'requestId',newid,'state','prepared');
END $f$;
-- Fixture trusted finance bridge only: the common RAVDIC engine must actually create
-- and reserve a usage request before binding. This routine makes no financial change.
CREATE FUNCTION ravdic_evoai_proxy_private.bind_reserved_fixture(p_id uuid,p_finance uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE r ravdic_evoai_proxy_private.requests%ROWTYPE;hid uuid;BEGIN
 SELECT * INTO r FROM ravdic_evoai_proxy_private.requests q WHERE q.id=p_id FOR UPDATE;
 IF NOT FOUND OR r.state<>'prepared' OR NOT ravdic_evoai_proxy_private.eligible(r.subject_id,r.wire_model,r.currency) THEN RETURN false;END IF;
 SELECT h.hold_id INTO hid FROM public.ravdic_usage_requests u JOIN public.ravdic_usage_reservations v ON v.request_id=u.request_id JOIN public.ravdic_wallet_holds h ON h.hold_id=v.hold_id
 WHERE u.request_id=p_finance AND u.user_id=r.subject_id AND u.service_id=r.service_id AND u.currency_code=r.currency
 AND h.user_id=r.subject_id AND h.currency_code=r.currency AND h.product_key='evoai' AND h.status='active' AND h.expires_at>statement_timestamp() AND h.amount_minor>=r.reserve_minor;
 IF NOT FOUND THEN RETURN false;END IF;
 UPDATE ravdic_evoai_proxy_private.requests q SET finance_request_id=p_finance,hold_id=hid,state='reserved' WHERE q.id=r.id;
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_evoai_proxy_private.claim_dispatch_fixture(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE r ravdic_evoai_proxy_private.requests%ROWTYPE;BEGIN
 SELECT * INTO r FROM ravdic_evoai_proxy_private.requests q WHERE q.id=p_id FOR UPDATE;
 IF NOT FOUND OR r.state<>'reserved' OR NOT ravdic_evoai_proxy_private.eligible(r.subject_id,r.wire_model,r.currency) THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ravdic_usage_executions e WHERE e.request_id=r.finance_request_id)
 OR NOT EXISTS(SELECT 1 FROM public.ravdic_wallet_holds h WHERE h.hold_id=r.hold_id AND h.status='active' AND h.expires_at>statement_timestamp())
 OR public.ravdic_check_wallet_restriction(r.subject_id,r.currency,'spending') IS DISTINCT FROM false THEN RETURN false;END IF;
 UPDATE ravdic_evoai_proxy_private.requests q SET state='dispatch_started' WHERE q.id=r.id;
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_evoai_proxy_private.mark_ambiguous_fixture(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN UPDATE ravdic_evoai_proxy_private.requests q SET state='ambiguous' WHERE q.id=p_id AND q.state='dispatch_started';RETURN FOUND;END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_proxy_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
ROLLBACK;
