\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
BEGIN;
CREATE SCHEMA ravdic_ai_parent_private;
REVOKE ALL ON SCHEMA ravdic_ai_parent_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_ai_parent_private.plans(
 plan_id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users, mode text NOT NULL CHECK(mode IN('multi','research')),
 credit_contract text, budget_atoms numeric NOT NULL CHECK(budget_atoms BETWEEN 10000000000000 AND 250000000000000000 AND trunc(budget_atoms)=budget_atoms),
 state text NOT NULL DEFAULT 'open' CHECK(state IN('open','sealed')), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((mode='multi' AND credit_contract IS NULL) OR (mode='research' AND credit_contract='fixture-search-credit-v1'))
);
CREATE TABLE ravdic_ai_parent_private.steps(
 plan_id uuid NOT NULL REFERENCES ravdic_ai_parent_private.plans,
 step_index integer NOT NULL CHECK(step_index BETWEEN 0 AND 63), request_id uuid UNIQUE NOT NULL REFERENCES public.ravdic_usage_requests,
 bound_atoms numeric NOT NULL CHECK(bound_atoms>=0 AND trunc(bound_atoms)=bound_atoms), bound_minor bigint NOT NULL CHECK(bound_minor>0),
 binding jsonb NOT NULL, PRIMARY KEY(plan_id,step_index)
);
ALTER TABLE ravdic_ai_parent_private.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_ai_parent_private.steps ENABLE ROW LEVEL SECURITY;
-- Parent admission does not create a parent wallet hold or debit. Child native reservations are
-- atomically checked against the parent cap; every admitted upper consumes it for the whole plan.
CREATE FUNCTION ravdic_ai_parent_private.create_plan(p_plan uuid,p_user uuid,p_mode text,p_budget_atoms numeric,p_credit_contract text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE old ravdic_ai_parent_private.plans%ROWTYPE;
BEGIN
 IF p_plan IS NULL OR p_user IS NULL OR p_mode NOT IN('multi','research') OR p_mode IS NULL OR p_budget_atoms IS NULL OR p_budget_atoms NOT BETWEEN 10000000000000 AND 250000000000000000 OR trunc(p_budget_atoms)<>p_budget_atoms OR (p_mode='multi' AND p_credit_contract IS NOT NULL) OR (p_mode='research' AND p_credit_contract IS DISTINCT FROM 'fixture-search-credit-v1') THEN RAISE EXCEPTION 'Unknown or invalid budget contract' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('fixture-parent:'||p_plan::text,0));
 SELECT * INTO old FROM ravdic_ai_parent_private.plans WHERE plan_id=p_plan;
 IF FOUND THEN IF (old.user_id,old.mode,old.budget_atoms,old.credit_contract) IS DISTINCT FROM (p_user,p_mode,p_budget_atoms,p_credit_contract) THEN RAISE EXCEPTION 'Parent binding conflict' USING ERRCODE='22023'; END IF;RETURN false;END IF;
 INSERT INTO ravdic_ai_parent_private.plans(plan_id,user_id,mode,budget_atoms,credit_contract) VALUES(p_plan,p_user,p_mode,p_budget_atoms,p_credit_contract);
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_ai_parent_private.prepare_step(p_plan uuid,p_user uuid,p_step integer,p_kind text,p_service uuid,p_route text,p_digest text,p_input bigint,p_output bigint,p_credit bigint,p_expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path=''
AS $f$
DECLARE plan ravdic_ai_parent_private.plans%ROWTYPE; old ravdic_ai_parent_private.steps%ROWTYPE; svc public.ravdic_billing_services%ROWTYPE; binding jsonb; key text; result jsonb; req uuid; q record; hold bigint; allocated numeric; reserved numeric;
BEGIN
 SELECT * INTO plan FROM ravdic_ai_parent_private.plans WHERE plan_id=p_plan FOR UPDATE;
 IF NOT FOUND OR plan.user_id IS DISTINCT FROM p_user OR p_step IS NULL OR p_step NOT BETWEEN 0 AND 63 OR p_kind IS NULL OR p_kind NOT IN('text','search','extract') OR p_service IS NULL OR p_route IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' OR p_expires IS NULL THEN RAISE EXCEPTION 'Invalid parent step' USING ERRCODE='22023'; END IF;
 IF p_kind='text' THEN
  IF p_input IS NULL OR p_output IS NULL OR p_credit IS NOT NULL OR p_input NOT BETWEEN 0 AND 100000 OR p_output NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid text bound' USING ERRCODE='22023'; END IF;
 ELSE
  IF plan.mode<>'research' OR plan.credit_contract IS DISTINCT FROM 'fixture-search-credit-v1' OR p_input IS NOT NULL OR p_output IS NOT NULL OR p_credit IS NULL OR p_credit NOT BETWEEN 1 AND 20 OR p_route IS DISTINCT FROM (CASE WHEN p_kind='search' THEN 'fixture-search-basic' ELSE 'fixture-extract-basic' END) THEN RAISE EXCEPTION 'Unverified research credit route' USING ERRCODE='22023'; END IF;
 END IF;
 binding:=jsonb_build_object('kind',p_kind,'service',p_service,'route',p_route,'digest',p_digest,'input',p_input,'output',p_output,'credits',p_credit,'expires',p_expires);
 SELECT * INTO old FROM ravdic_ai_parent_private.steps WHERE plan_id=p_plan AND step_index=p_step;
 IF FOUND THEN
  IF old.binding IS DISTINCT FROM binding THEN RAISE EXCEPTION 'Parent step binding conflict' USING ERRCODE='22023';END IF;
  RETURN jsonb_build_object('requestId',old.request_id,'dispatch',false,'boundAtoms',old.bound_atoms::text,'holdMinor',old.bound_minor::text);
 END IF;
 IF plan.state<>'open' THEN RAISE EXCEPTION 'Parent sealed' USING ERRCODE='22023'; END IF;
 SELECT * INTO svc FROM public.ravdic_billing_services WHERE service_id=p_service;
 IF NOT FOUND OR svc.provider_key<>'synthetic' OR svc.model_key<>p_route OR svc.product_key<>'ai_studio' OR (p_kind='search' AND svc.service_key<>'fixture.search') OR (p_kind='extract' AND svc.service_key<>'fixture.extract') THEN RAISE EXCEPTION 'Unknown parent provider or service route' USING ERRCODE='22023'; END IF;
 SELECT coalesce(sum(bound_atoms),0),coalesce(sum(bound_minor),0) INTO allocated,reserved FROM ravdic_ai_parent_private.steps WHERE plan_id=p_plan;
 -- Never reuse freed upper budget automatically, even after a clean result that might later be disputed.
 IF allocated>=plan.budget_atoms OR reserved>=floor(plan.budget_atoms/public.ravdic_minor_factor_atoms('RUB')) THEN RAISE EXCEPTION 'Parent budget exhausted' USING ERRCODE='22023'; END IF;
 key:=(CASE WHEN p_kind='text' THEN 'fixture-worker-parent-' ELSE 'fixture-media-parent-' END)||p_plan::text||'-'||p_step::text;
 IF EXISTS(SELECT 1 FROM public.ravdic_usage_requests WHERE idempotency_key=key) THEN RAISE EXCEPTION 'Unmanaged child request' USING ERRCODE='22023';END IF;
 IF p_kind='text' THEN
  result:=ravdic_ai_receipt_private.prepare_text(p_user,p_service,key,p_digest,p_route,p_input,p_output,p_expires);
  req:=(result->>'requestId')::uuid;
  SELECT * INTO q FROM ravdic_ai_receipt_private.quote_text(req,p_input,p_output);
 ELSE
  result:=ravdic_ai_receipt_private.prepare_media(p_user,p_service,key,p_digest,p_route,'search_credit',p_credit,p_expires);
  req:=(result->>'requestId')::uuid;
  SELECT * INTO q FROM ravdic_ai_receipt_private.quote_media(req,'search_credit',p_credit);
 END IF;
 hold:=(result->>'holdMinor')::bigint;
 -- Failure rolls back child native request, reserve, execution claim in this same transaction.
 IF result->>'dispatch' IS DISTINCT FROM 'true' OR q.total_atoms IS NULL OR allocated+q.total_atoms>plan.budget_atoms OR reserved+hold>floor(plan.budget_atoms/public.ravdic_minor_factor_atoms('RUB')) THEN RAISE EXCEPTION 'Parent budget exhausted' USING ERRCODE='22023';END IF;
 INSERT INTO ravdic_ai_parent_private.steps VALUES(p_plan,p_step,req,q.total_atoms,hold,binding);
 RETURN jsonb_build_object('requestId',req,'dispatch',true,'boundAtoms',q.total_atoms::text,'holdMinor',hold::text);
END $f$;
CREATE FUNCTION ravdic_ai_parent_private.seal(p_plan uuid,p_user uuid) RETURNS boolean LANGUAGE plpgsql SET search_path=''
AS $f$ DECLARE plan ravdic_ai_parent_private.plans%ROWTYPE;BEGIN
 SELECT * INTO plan FROM ravdic_ai_parent_private.plans WHERE plan_id=p_plan FOR UPDATE;
 IF NOT FOUND OR plan.user_id IS DISTINCT FROM p_user THEN RAISE EXCEPTION 'Unknown parent' USING ERRCODE='22023';END IF;
 IF plan.state='sealed' THEN RETURN false;END IF;
 UPDATE ravdic_ai_parent_private.plans SET state='sealed' WHERE plan_id=p_plan;RETURN true;
END $f$;
CREATE FUNCTION ravdic_ai_parent_private.snapshot(p_plan uuid,p_user uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=''
AS $f$
DECLARE plan ravdic_ai_parent_private.plans%ROWTYPE; out jsonb;
BEGIN
 SELECT * INTO plan FROM ravdic_ai_parent_private.plans WHERE plan_id=p_plan AND user_id=p_user;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown parent' USING ERRCODE='22023'; END IF;
 WITH c AS (SELECT s.*,cl.cost_atoms,cl.markup_atoms,st.amount_minor,st.request_id AS settled,
 COALESCE(p.provider_cost_atoms=cl.cost_atoms AND p.charged_minor=st.amount_minor AND p.receipt_digest=claim.envelope_digest AND cl.total_atoms=st.usage_atoms AND cl.total_atoms<=s.bound_atoms AND rec.identity_correct AND rec.ledger_correct AND NOT ravdic_ai_receipt_private.review_required(s.request_id),false) AS verified,
 COALESCE(rec.identity_correct AND rec.ledger_correct,false) AS ledger_matched
 FROM ravdic_ai_parent_private.steps s LEFT JOIN public.ravdic_usage_closures cl USING(request_id) LEFT JOIN public.ravdic_usage_settlements st USING(request_id) LEFT JOIN ravdic_ai_receipt_private.settlement_proofs p USING(request_id) LEFT JOIN ravdic_ai_receipt_private.claims claim USING(request_id) LEFT JOIN public.ravdic_reconcile_usage_settlements() rec USING(request_id) WHERE s.plan_id=p_plan)
 SELECT jsonb_build_object('state',plan.state,'budgetAtoms',plan.budget_atoms::text,'allocatedUpperAtoms',coalesce(sum(bound_atoms),0)::text,'allocatedUpperMinor',coalesce(sum(bound_minor),0)::text,'steps',count(*)::text,
 'verifiedSteps',count(*) FILTER(WHERE verified)::text,'unknownSteps',count(*) FILTER(WHERE NOT verified)::text,'verifiedCostAtoms',sum(cost_atoms) FILTER(WHERE verified)::text,'verifiedMarkupAtoms',sum(markup_atoms) FILTER(WHERE verified)::text,'walletChargedMinor',sum(amount_minor) FILTER(WHERE ledger_matched)::text,'parentChargeMinor','0','runtimeEnabled',false) INTO out FROM c;
 RETURN out;
END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_ai_parent_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_ai_parent_private FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
