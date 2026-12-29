-- Default-off proposal and explicit owner approval, rollback-only. No prices or proofs inserted.
-- Depends on catalog and current admin session candidate. No public publication endpoint.
BEGIN;
CREATE SCHEMA ravdic_ai_price_proposal_private;
REVOKE ALL ON SCHEMA ravdic_ai_price_proposal_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_ai_price_proposal_private.control(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),review_enabled boolean NOT NULL DEFAULT false,publication_enabled boolean NOT NULL DEFAULT false);
INSERT INTO ravdic_ai_price_proposal_private.control DEFAULT VALUES;
-- Independent exact provider-account tariff evidence. Manual public price observations are NOT
-- equivalent and cannot populate this table; no worker or role writer is granted in this draft.
CREATE TABLE ravdic_ai_price_proposal_private.verified_tariffs(
 proof_id uuid PRIMARY KEY,route_key text NOT NULL REFERENCES ravdic_ai_catalog_private.routes(route_key),service_id uuid NOT NULL REFERENCES public.ravdic_billing_services(service_id),
 unit_key text NOT NULL,currency_code text NOT NULL CHECK(currency_code='RUB'),
 quantity_per_rate bigint NOT NULL CHECK(quantity_per_rate BETWEEN 1 AND 1000000000 AND 1000000000%quantity_per_rate=0),
 cost_calculation bigint NOT NULL CHECK(cost_calculation>=0),evidence_hash text NOT NULL CHECK(evidence_hash~'^[0-9a-f]{64}$'),
 verified_at timestamptz NOT NULL,verified_until timestamptz NOT NULL CHECK(isfinite(verified_until) AND verified_until>verified_at),
 UNIQUE(route_key,service_id,unit_key,evidence_hash)
);
CREATE TABLE ravdic_ai_price_proposal_private.proposals(
 proposal_id uuid PRIMARY KEY,product_key text NOT NULL,model_id text NOT NULL,model_revision bigint NOT NULL,route_key text NOT NULL REFERENCES ravdic_ai_catalog_private.routes(route_key),
 service_id uuid NOT NULL REFERENCES public.ravdic_billing_services(service_id),proof_id uuid NOT NULL REFERENCES ravdic_ai_price_proposal_private.verified_tariffs(proof_id),
 unit_key text NOT NULL,currency_code text NOT NULL DEFAULT 'RUB' CHECK(currency_code='RUB'),base_price_id uuid REFERENCES public.ravdic_service_prices(price_id),
 base_price jsonb,quantity_per_rate bigint NOT NULL CHECK(quantity_per_rate BETWEEN 1 AND 1000000000 AND 1000000000%quantity_per_rate=0),
 cost_calculation bigint NOT NULL CHECK(cost_calculation>=0),markup_calculation bigint NOT NULL CHECK(markup_calculation>=0),
 markup_kind text NOT NULL CHECK(markup_kind IN('token_default','non_token_default','explicit_override')),override_reason text,
 effective_from timestamptz NOT NULL CHECK(isfinite(effective_from)),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'proposed' CHECK(state IN('proposed','approved','rejected','published')),
 approval_id uuid UNIQUE,approved_by uuid,approved_at timestamptz,published_price_id uuid UNIQUE REFERENCES public.ravdic_service_prices(price_id),
 FOREIGN KEY(product_key,model_id) REFERENCES ravdic_ai_catalog_private.models(product_key,model_id),
 CHECK((markup_kind='explicit_override')=(override_reason IS NOT NULL)),
 CHECK((state IN('approved','published'))=(approval_id IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL)),
 CHECK((state='published')=(published_price_id IS NOT NULL))
);
ALTER TABLE ravdic_ai_price_proposal_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_price_proposal_private.verified_tariffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_price_proposal_private.proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_price_proposal_private FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION ravdic_ai_price_proposal_private.owner_access() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;BEGIN
 a:=ravdic_ai_catalog_private.lock_access('finance.pricing_manage');
 PERFORM ravdic_ai_catalog_private.lock_access('ai_catalog.read');
 PERFORM 1 FROM public.ravdic_user_roles WHERE user_id=a AND role_key='owner' FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Owner approval required' USING ERRCODE='42501';END IF;
 RETURN a;
END $f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.review_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $f$ SELECT coalesce((SELECT review_enabled FROM ravdic_ai_price_proposal_private.control WHERE singleton),false) $f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.base_price(p_service uuid,p_unit text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $f$
 SELECT jsonb_build_object('priceId',price_id,'version',version_no,'quantityPerRate',quantity_per_rate,'costCalculation',cost_calculation::text,'markupCalculation',markup_calculation::text,'effectiveFrom',effective_from)
 FROM public.ravdic_service_prices WHERE service_id=p_service AND currency_code='RUB' AND unit_key=p_unit ORDER BY effective_from DESC,version_no DESC LIMIT 1
$f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.markup(p_unit text,p_qty bigint,p_cost bigint,p_override bigint,p_reason text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $f$
DECLARE qty numeric:=p_qty;cost numeric:=p_cost;mark numeric;kind text;f integer;found_factor boolean:=false;BEGIN
 IF p_qty IS NULL OR p_cost IS NULL OR p_qty NOT BETWEEN 1 AND 1000000000 OR 1000000000%p_qty<>0 OR p_cost<0 OR NOT EXISTS(SELECT 1 FROM public.ravdic_currency_precision WHERE currency_code='RUB' AND calculation_decimals=6)
 THEN RAISE EXCEPTION 'Invalid exact rate' USING ERRCODE='22023';END IF;
 IF p_unit IN('input_token','output_token','cached_token') THEN
  IF p_qty<>1000 THEN RAISE EXCEPTION 'Verified token rate per 1000 required' USING ERRCODE='22023';END IF;
  mark:=5000;kind:='token_default';
 ELSE
  -- 5% means cost/20 exactly. If necessary normalize the amount and denominator,
  -- preserving original per-unit cost. Refuse rather than round an unrepresentable price.
  FOREACH f IN ARRAY ARRAY[1,2,4,5,10,20] LOOP
   IF mod(cost*f,20)=0 AND qty*f<=1000000000 AND mod(1000000000::numeric,qty*f)=0 AND cost*f<=9223372036854775807::numeric THEN
    cost:=cost*f;qty:=qty*f;found_factor:=true;EXIT;
   END IF;
  END LOOP;
  IF NOT found_factor THEN RAISE EXCEPTION 'Exact 5 percent cannot be represented' USING ERRCODE='22023';END IF;
  mark:=cost/20;kind:='non_token_default';
 END IF;
 IF p_override IS NOT NULL THEN
  IF p_override<0 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Explicit individual override reason required' USING ERRCODE='22023';END IF;
  mark:=p_override;kind:='explicit_override';
 ELSIF p_reason IS NOT NULL THEN RAISE EXCEPTION 'Unexpected override reason' USING ERRCODE='22023';END IF;
 IF mark>9223372036854775807::numeric THEN RAISE EXCEPTION 'Price overflow' USING ERRCODE='22023';END IF;
 RETURN jsonb_build_object('quantity',qty::bigint,'cost',cost::bigint,'markup',mark::bigint,'kind',kind);
END $f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.snapshot(p ravdic_ai_price_proposal_private.proposals) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $f$
 SELECT jsonb_build_object('proposalId',p.proposal_id,'product',p.product_key,'modelId',p.model_id,'revision',p.model_revision,'routeKey',p.route_key,
 'serviceId',p.service_id,'proofId',p.proof_id,'unit',p.unit_key,'currency',p.currency_code,'previousPrice',p.base_price,
 'quantityPerRate',p.quantity_per_rate,'costCalculation',p.cost_calculation::text,'markupCalculation',p.markup_calculation::text,
 'saleCalculation',(p.cost_calculation::numeric+p.markup_calculation)::text,'markupKind',p.markup_kind,'overrideReason',p.override_reason,
 'effectiveFrom',p.effective_from,'createdBy',p.created_by,'createdAt',p.created_at)
$f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.digest(p ravdic_ai_price_proposal_private.proposals) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT encode(sha256(convert_to(ravdic_ai_price_proposal_private.snapshot(p)::text,'UTF8')),'hex')
$f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.immutable_proof() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN RAISE EXCEPTION 'Verified tariff evidence is append-only' USING ERRCODE='42501';END $f$;
CREATE TRIGGER ai_verified_tariffs_immutable BEFORE UPDATE OR DELETE ON ravdic_ai_price_proposal_private.verified_tariffs FOR EACH ROW EXECUTE FUNCTION ravdic_ai_price_proposal_private.immutable_proof();
CREATE FUNCTION ravdic_ai_price_proposal_private.immutable_proposal() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Price proposal is append-only' USING ERRCODE='42501';END IF;
 IF ravdic_ai_price_proposal_private.snapshot(NEW) IS DISTINCT FROM ravdic_ai_price_proposal_private.snapshot(OLD)
 OR NOT (OLD.state='proposed' AND NEW.state IN('approved','rejected') OR OLD.state='approved' AND NEW.state='published')
 OR (OLD.state='approved' AND (OLD.approval_id,OLD.approved_by,OLD.approved_at) IS DISTINCT FROM (NEW.approval_id,NEW.approved_by,NEW.approved_at)) THEN RAISE EXCEPTION 'Proposal identity is immutable' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER ai_price_proposal_immutable BEFORE UPDATE OR DELETE ON ravdic_ai_price_proposal_private.proposals FOR EACH ROW EXECUTE FUNCTION ravdic_ai_price_proposal_private.immutable_proposal();

CREATE FUNCTION ravdic_ai_price_proposal_private.fresh(p ravdic_ai_price_proposal_private.proposals) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE m ravdic_ai_catalog_private.models%ROWTYPE;r ravdic_ai_catalog_private.routes%ROWTYPE;e ravdic_ai_price_proposal_private.verified_tariffs%ROWTYPE; latest uuid;BEGIN
 SELECT * INTO m FROM ravdic_ai_catalog_private.models WHERE product_key=p.product_key AND model_id=p.model_id;
 SELECT * INTO r FROM ravdic_ai_catalog_private.routes WHERE route_key=p.route_key;
 SELECT * INTO e FROM ravdic_ai_price_proposal_private.verified_tariffs WHERE proof_id=p.proof_id;
 SELECT proof_id INTO latest FROM ravdic_ai_price_proposal_private.verified_tariffs WHERE route_key=p.route_key AND service_id=p.service_id AND unit_key=p.unit_key ORDER BY verified_at DESC,proof_id DESC LIMIT 1;
 RETURN coalesce(m.revision=p.model_revision AND m.route_key=p.route_key AND m.billing_service_id=p.service_id AND m.state<>'archived'
 AND e.route_key=p.route_key AND e.service_id=p.service_id AND e.unit_key=p.unit_key AND e.currency_code='RUB' AND e.proof_id=latest AND e.verified_at<=statement_timestamp() AND e.verified_until>statement_timestamp()
 AND p.unit_key=ANY(r.required_units) AND ravdic_ai_catalog_private.service_matches(p.service_id,p.product_key,r.provider_key,r.provider_model_key,false,r.required_units)
 AND p.base_price IS NOT DISTINCT FROM ravdic_ai_price_proposal_private.base_price(p.service_id,p.unit_key)
 AND p.effective_from>clock_timestamp() AND (p.base_price IS NULL OR p.effective_from>(p.base_price->>'effectiveFrom')::timestamptz),false);
END $f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.propose(p_proposal uuid,p_product text,p_model text,p_revision bigint,p_proof uuid,p_effective timestamptz,p_override bigint,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;m ravdic_ai_catalog_private.models%ROWTYPE;r ravdic_ai_catalog_private.routes%ROWTYPE;e ravdic_ai_price_proposal_private.verified_tariffs%ROWTYPE;p ravdic_ai_price_proposal_private.proposals%ROWTYPE;latest uuid;base jsonb;rate jsonb;BEGIN
 a:=ravdic_ai_catalog_private.lock_access('finance.pricing_manage');
 PERFORM ravdic_ai_catalog_private.lock_access('ai_catalog.read');
 IF NOT ravdic_ai_price_proposal_private.review_enabled() THEN RAISE EXCEPTION 'Price review disabled' USING ERRCODE='42501';END IF;
 IF p_proposal IS NULL OR p_revision IS NULL OR p_proof IS NULL OR p_effective IS NULL OR NOT isfinite(p_effective) OR p_effective<=clock_timestamp() OR p_effective>clock_timestamp()+interval '90 days' THEN RAISE EXCEPTION 'Invalid proposal' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('price-proposal:'||p_proposal,0));
 SELECT * INTO p FROM ravdic_ai_price_proposal_private.proposals WHERE proposal_id=p_proposal;
 IF FOUND THEN
  IF p.created_by IS DISTINCT FROM a OR p.product_key IS DISTINCT FROM p_product OR p.model_id IS DISTINCT FROM p_model OR p.model_revision IS DISTINCT FROM p_revision OR p.proof_id IS DISTINCT FROM p_proof OR p.effective_from IS DISTINCT FROM p_effective OR (CASE WHEN p.markup_kind='explicit_override' THEN p.markup_calculation ELSE NULL END) IS DISTINCT FROM p_override OR p.override_reason IS DISTINCT FROM (CASE WHEN p_reason IS NULL THEN NULL ELSE btrim(p_reason) END) THEN RAISE EXCEPTION 'Proposal key conflict' USING ERRCODE='22023';END IF;
  RETURN ravdic_ai_price_proposal_private.snapshot(p)||jsonb_build_object('state',p.state,'digest',ravdic_ai_price_proposal_private.digest(p),'publicationEnabled',false);
 END IF;
 SELECT * INTO m FROM ravdic_ai_catalog_private.models WHERE product_key=p_product AND model_id=p_model FOR SHARE;
 IF NOT FOUND OR m.revision<>p_revision OR m.billing_service_id IS NULL OR m.state='archived' THEN RAISE EXCEPTION 'Catalog changed; reload' USING ERRCODE='40001';END IF;
 SELECT * INTO r FROM ravdic_ai_catalog_private.routes WHERE route_key=m.route_key;
 SELECT * INTO e FROM ravdic_ai_price_proposal_private.verified_tariffs WHERE proof_id=p_proof FOR SHARE;
 IF NOT FOUND OR e.route_key<>m.route_key OR e.service_id<>m.billing_service_id OR e.unit_key<>ALL(r.required_units) OR e.verified_at>statement_timestamp() OR e.verified_until<=statement_timestamp()
 OR NOT ravdic_ai_catalog_private.service_matches(m.billing_service_id,p_product,r.provider_key,r.provider_model_key,false,r.required_units) THEN RAISE EXCEPTION 'Verified account tariff unavailable' USING ERRCODE='42501';END IF;
 SELECT proof_id INTO latest FROM ravdic_ai_price_proposal_private.verified_tariffs WHERE route_key=e.route_key AND service_id=e.service_id AND unit_key=e.unit_key ORDER BY verified_at DESC,proof_id DESC LIMIT 1;
 IF latest IS DISTINCT FROM e.proof_id THEN RAISE EXCEPTION 'Verified tariff changed; reload' USING ERRCODE='40001';END IF;
 PERFORM 1 FROM public.ravdic_billing_services WHERE service_id=m.billing_service_id FOR SHARE;
 base:=ravdic_ai_price_proposal_private.base_price(m.billing_service_id,e.unit_key);
 IF base IS NOT NULL AND p_effective<=(base->>'effectiveFrom')::timestamptz THEN RAISE EXCEPTION 'Price version must be chronological' USING ERRCODE='22023';END IF;
 rate:=ravdic_ai_price_proposal_private.markup(e.unit_key,e.quantity_per_rate,e.cost_calculation,p_override,p_reason);
 INSERT INTO ravdic_ai_price_proposal_private.proposals(proposal_id,product_key,model_id,model_revision,route_key,service_id,proof_id,unit_key,base_price_id,base_price,quantity_per_rate,cost_calculation,markup_calculation,markup_kind,override_reason,effective_from,created_by)
 VALUES(p_proposal,p_product,p_model,p_revision,m.route_key,m.billing_service_id,e.proof_id,e.unit_key,(base->>'priceId')::uuid,base,(rate->>'quantity')::bigint,(rate->>'cost')::bigint,(rate->>'markup')::bigint,rate->>'kind',CASE WHEN p_reason IS NULL THEN NULL ELSE btrim(p_reason) END,p_effective,a) RETURNING * INTO p;
 IF public.ravdic_write_audit_event(a,'ai_catalog.price_proposal','service_price_proposal',p_proposal::text,'success',jsonb_build_object('digest',ravdic_ai_price_proposal_private.digest(p),'serviceId',p.service_id,'unit',p.unit_key)) IS NULL THEN RAISE EXCEPTION 'Audit failed';END IF;
 RETURN ravdic_ai_price_proposal_private.snapshot(p)||jsonb_build_object('state',p.state,'digest',ravdic_ai_price_proposal_private.digest(p),'publicationEnabled',false);
END $f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.read_proposals(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;can_approve boolean;BEGIN
 a:=ravdic_ai_catalog_private.assert_access('finance.pricing_manage');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 SELECT EXISTS(SELECT 1 FROM public.ravdic_user_roles WHERE user_id=a AND role_key='owner') INTO can_approve;
 IF NOT ravdic_ai_price_proposal_private.review_enabled() THEN RETURN jsonb_build_object('version',1,'reviewEnabled',false,'publicationEnabled',false,'canApprove',false,'rows','[]'::jsonb);END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023';END IF;
 RETURN jsonb_build_object('version',1,'reviewEnabled',true,'publicationEnabled',false,'canApprove',can_approve,'rows',
 coalesce((SELECT jsonb_agg(ravdic_ai_price_proposal_private.snapshot(p)||jsonb_build_object('state',p.state,'digest',ravdic_ai_price_proposal_private.digest(p),'fresh',ravdic_ai_price_proposal_private.fresh(p),'approvedAt',p.approved_at,'publishedPriceId',p.published_price_id) ORDER BY p.created_at DESC,p.proposal_id DESC) FROM (SELECT * FROM ravdic_ai_price_proposal_private.proposals ORDER BY created_at DESC,proposal_id DESC LIMIT p_limit) p),'[]'::jsonb));
END $f$;
CREATE FUNCTION ravdic_ai_price_proposal_private.read_proofs(p_product text,p_model text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE m ravdic_ai_catalog_private.models%ROWTYPE;r ravdic_ai_catalog_private.routes%ROWTYPE;rows jsonb;BEGIN
 PERFORM ravdic_ai_catalog_private.assert_access('finance.pricing_manage');
 PERFORM ravdic_ai_catalog_private.assert_access('ai_catalog.read');
 IF NOT ravdic_ai_price_proposal_private.review_enabled() THEN RETURN jsonb_build_object('state','disabled','rows','[]'::jsonb);END IF;
 SELECT * INTO m FROM ravdic_ai_catalog_private.models WHERE product_key=p_product AND model_id=p_model;
 IF NOT FOUND OR m.state='archived' THEN RETURN jsonb_build_object('state','unavailable','rows','[]'::jsonb);END IF;
 SELECT * INTO r FROM ravdic_ai_catalog_private.routes WHERE route_key=m.route_key;
 IF m.billing_service_id IS NULL OR NOT ravdic_ai_catalog_private.service_matches(m.billing_service_id,m.product_key,r.provider_key,r.provider_model_key,false,r.required_units) THEN RETURN jsonb_build_object('state','binding_required','rows','[]'::jsonb);END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('proofId',e.proof_id,'unit',e.unit_key,'quantityPerRate',e.quantity_per_rate,'costCalculation',e.cost_calculation::text,'verifiedAt',e.verified_at,'verifiedUntil',e.verified_until,'fresh',e.verified_at<=statement_timestamp() AND e.verified_until>statement_timestamp(),'previousPrice',ravdic_ai_price_proposal_private.base_price(m.billing_service_id,e.unit_key)) ORDER BY e.unit_key),'[]'::jsonb) INTO rows FROM(
 SELECT DISTINCT ON(unit_key) * FROM ravdic_ai_price_proposal_private.verified_tariffs WHERE route_key=m.route_key AND service_id=m.billing_service_id AND unit_key=ANY(r.required_units) ORDER BY unit_key,verified_at DESC,proof_id DESC) e;
 RETURN jsonb_build_object('state','ok','product',p_product,'modelId',p_model,'revision',m.revision,'routeKey',m.route_key,'rows',rows);
END $f$;

CREATE FUNCTION ravdic_ai_price_proposal_private.decide(p_proposal uuid,p_digest text,p_decision text,p_confirmed boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;p ravdic_ai_price_proposal_private.proposals%ROWTYPE;cl uuid;BEGIN
 a:=ravdic_ai_price_proposal_private.owner_access();
 IF NOT ravdic_ai_price_proposal_private.review_enabled() OR p_confirmed IS DISTINCT FROM true OR p_decision IS NULL OR p_decision NOT IN('approve','reject') OR p_digest IS NULL THEN RAISE EXCEPTION 'Owner review required' USING ERRCODE='42501';END IF;
 SELECT * INTO p FROM ravdic_ai_price_proposal_private.proposals WHERE proposal_id=p_proposal FOR UPDATE;
 IF NOT FOUND OR ravdic_ai_price_proposal_private.digest(p) IS DISTINCT FROM p_digest THEN RAISE EXCEPTION 'Proposal changed; reload' USING ERRCODE='40001';END IF;
 IF p.state<>'proposed' THEN RETURN jsonb_build_object('state',p.state,'publicationEnabled',false);END IF;
 IF p_decision='approve' THEN
  PERFORM 1 FROM ravdic_ai_catalog_private.models WHERE product_key=p.product_key AND model_id=p.model_id FOR SHARE;
  PERFORM 1 FROM public.ravdic_billing_services WHERE service_id=p.service_id FOR SHARE;
  IF NOT ravdic_ai_price_proposal_private.fresh(p) THEN RAISE EXCEPTION 'Proposal changed; reload' USING ERRCODE='40001';END IF;
  cl:=gen_random_uuid();UPDATE ravdic_ai_price_proposal_private.proposals SET state='approved',approval_id=cl,approved_by=a,approved_at=clock_timestamp() WHERE proposal_id=p_proposal;
 ELSE UPDATE ravdic_ai_price_proposal_private.proposals SET state='rejected' WHERE proposal_id=p_proposal;END IF;
 IF public.ravdic_write_audit_event(a,'ai_catalog.price_proposal_'||p_decision,'service_price_proposal',p_proposal::text,'success',jsonb_build_object('digest',p_digest)) IS NULL THEN RAISE EXCEPTION 'Audit failed';END IF;
 RETURN jsonb_build_object('state',CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END,'publicationEnabled',false);
END $f$;
-- Intentionally private and ungranted. Not an admin UI action; later rollout must separately
-- authorize exact publication, enable control and grant only an exact reviewed execution path.
CREATE FUNCTION ravdic_ai_price_proposal_private.apply_approved(p_proposal uuid,p_digest text,p_approval uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid;p ravdic_ai_price_proposal_private.proposals%ROWTYPE;id uuid;BEGIN
 a:=ravdic_ai_price_proposal_private.owner_access();
 IF NOT EXISTS(SELECT 1 FROM ravdic_ai_price_proposal_private.control WHERE singleton AND review_enabled AND publication_enabled) THEN RAISE EXCEPTION 'Publication disabled' USING ERRCODE='42501';END IF;
 SELECT * INTO p FROM ravdic_ai_price_proposal_private.proposals WHERE proposal_id=p_proposal FOR UPDATE;
 IF NOT FOUND OR p.approval_id IS DISTINCT FROM p_approval OR p_approval IS NULL OR ravdic_ai_price_proposal_private.digest(p) IS DISTINCT FROM p_digest THEN RAISE EXCEPTION 'Exact approval required' USING ERRCODE='42501';END IF;
 IF p.state='published' THEN RETURN p.published_price_id;END IF;
 IF p.state<>'approved' THEN RAISE EXCEPTION 'Exact approval required' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM ravdic_ai_catalog_private.models WHERE product_key=p.product_key AND model_id=p.model_id FOR SHARE;
 PERFORM 1 FROM public.ravdic_billing_services WHERE service_id=p.service_id FOR UPDATE;
 IF NOT ravdic_ai_price_proposal_private.fresh(p) THEN RAISE EXCEPTION 'Proposal changed; reload' USING ERRCODE='40001';END IF;
 id:=public.ravdic_publish_service_price(p.service_id,'RUB',p.unit_key,p.quantity_per_rate,p.cost_calculation,p.markup_calculation,p.effective_from);
 IF id IS NULL OR NOT EXISTS(SELECT 1 FROM public.ravdic_service_prices WHERE price_id=id AND service_id=p.service_id AND currency_code='RUB' AND unit_key=p.unit_key AND quantity_per_rate=p.quantity_per_rate AND cost_calculation=p.cost_calculation AND markup_calculation=p.markup_calculation AND effective_from=p.effective_from) THEN RAISE EXCEPTION 'Price receipt mismatch' USING ERRCODE='42501';END IF;
 UPDATE ravdic_ai_price_proposal_private.proposals SET state='published',published_price_id=id WHERE proposal_id=p_proposal;
 IF public.ravdic_write_audit_event(a,'ai_catalog.price_proposal_publish','service_price_proposal',p_proposal::text,'success',jsonb_build_object('priceId',id,'digest',p_digest)) IS NULL THEN RAISE EXCEPTION 'Audit failed';END IF;
 RETURN id;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_price_proposal_private FROM PUBLIC,anon,authenticated,service_role;
-- Future authenticated preview may get these invoker entrypoints only after reviewed installation.
CREATE FUNCTION public.ravdic_ai_price_proofs_read_v1(p_product text,p_model text) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $f$ SELECT ravdic_ai_price_proposal_private.read_proofs(p_product,p_model) $f$;
CREATE FUNCTION public.ravdic_ai_price_proposals_read_v1(p_limit int) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $f$ SELECT ravdic_ai_price_proposal_private.read_proposals(p_limit) $f$;
CREATE FUNCTION public.ravdic_ai_price_propose_v1(p_proposal uuid,p_product text,p_model text,p_revision bigint,p_proof uuid,p_effective timestamptz,p_override bigint,p_reason text) RETURNS jsonb LANGUAGE sql SET search_path='' AS $f$ SELECT ravdic_ai_price_proposal_private.propose(p_proposal,p_product,p_model,p_revision,p_proof,p_effective,p_override,p_reason) $f$;
CREATE FUNCTION public.ravdic_ai_price_decide_v1(p_proposal uuid,p_digest text,p_decision text,p_confirmed boolean) RETURNS jsonb LANGUAGE sql SET search_path='' AS $f$ SELECT ravdic_ai_price_proposal_private.decide(p_proposal,p_digest,p_decision,p_confirmed) $f$;
REVOKE ALL ON FUNCTION public.ravdic_ai_price_proofs_read_v1(text,text),public.ravdic_ai_price_proposals_read_v1(int),public.ravdic_ai_price_propose_v1(uuid,text,text,bigint,uuid,timestamptz,bigint,text),public.ravdic_ai_price_decide_v1(uuid,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
-- No grants, no proof rows, no publication route, no currency changes.
ROLLBACK;
