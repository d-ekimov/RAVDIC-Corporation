\set ON_ERROR_STOP on
-- Runs AFTER existing catalog_fixture and manual evidence cases; synthetic current sessions and price kernel.
RESET ROLE;
CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,is_anonymous boolean DEFAULT false,confirmed_at timestamptz,banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users,oauth_client_id uuid,aal text NOT NULL,not_after timestamptz,factor_id uuid);
CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users,status text NOT NULL);
INSERT INTO auth.users(id,confirmed_at) SELECT DISTINCT user_id,now() FROM public.ravdic_user_roles;
INSERT INTO auth.mfa_factors SELECT gen_random_uuid(),id,'verified' FROM auth.users;
INSERT INTO auth.sessions SELECT ('aaaaaaaa-aaaa-4aaa-8aaa-'||right(u.id::text,12))::uuid,u.id,NULL,'aal2',NULL,f.id FROM auth.users u JOIN auth.mfa_factors f ON f.user_id=u.id;
INSERT INTO public.ravdic_roles VALUES('finance_editor');
INSERT INTO public.ravdic_role_permissions VALUES('finance_editor','finance.pricing_manage'),('finance_editor','ai_catalog.read');
INSERT INTO public.ravdic_user_roles VALUES('10000000-0000-0000-0000-000000000002','finance_editor');
ALTER TABLE public.ravdic_service_prices ADD COLUMN version_no int NOT NULL DEFAULT 1,ADD COLUMN quantity_per_rate bigint NOT NULL DEFAULT 1000,ADD COLUMN cost_calculation bigint NOT NULL DEFAULT 10000,ADD COLUMN markup_calculation bigint NOT NULL DEFAULT 5000,ADD COLUMN created_by uuid,ADD COLUMN created_at timestamptz DEFAULT clock_timestamp();
CREATE TABLE public.ravdic_currency_precision(currency_code text PRIMARY KEY,calculation_decimals int);
INSERT INTO public.ravdic_currency_precision VALUES('RUB',6);
-- Synthetic counterpart of the existing immutable publish RPC, never installed in hosted DB.
CREATE FUNCTION public.ravdic_publish_service_price(p_service_id uuid,p_currency_code text,p_unit_key text,p_quantity_per_rate bigint,p_cost_calculation bigint,p_markup_calculation bigint,p_effective_from timestamptz) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE id uuid:=gen_random_uuid();v int;last timestamptz;BEGIN
 IF auth.uid() IS NULL OR NOT public.ravdic_has_permission('finance.pricing_manage') THEN RAISE EXCEPTION 'fixture denied' USING ERRCODE='42501';END IF;
 SELECT coalesce(max(version_no),0),max(effective_from) INTO v,last FROM public.ravdic_service_prices WHERE service_id=p_service_id AND currency_code=p_currency_code AND unit_key=p_unit_key;
 IF last IS NOT NULL AND p_effective_from<=last THEN RAISE EXCEPTION 'fixture chronology';END IF;
 INSERT INTO public.ravdic_service_prices(price_id,service_id,currency_code,unit_key,effective_from,version_no,quantity_per_rate,cost_calculation,markup_calculation,created_by)
 VALUES(id,p_service_id,p_currency_code,p_unit_key,p_effective_from,v+1,p_quantity_per_rate,p_cost_calculation,p_markup_calculation,auth.uid());
 RETURN id;
END $f$;
REVOKE ALL ON FUNCTION public.ravdic_publish_service_price(uuid,text,text,bigint,bigint,bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
\ir admin-current-session-fixture.sql
\ir price-proposals-install-fixture.sql
DO $f$ DECLARE x jsonb;BEGIN
 IF has_table_privilege('authenticated','ravdic_ai_price_proposal_private.verified_tariffs','INSERT') OR has_table_privilege('service_role','ravdic_ai_price_proposal_private.verified_tariffs','INSERT') OR has_function_privilege('authenticated','ravdic_ai_price_proposal_private.apply_approved(uuid,text,uuid)','EXECUTE') OR has_function_privilege('authenticated','public.ravdic_ai_price_propose_v1(uuid,text,text,bigint,uuid,timestamptz,bigint,text)','EXECUTE') THEN RAISE EXCEPTION 'unexpected grants';END IF;
 x:=ravdic_ai_price_proposal_private.markup('input_token',1000,12345,NULL,NULL);IF x->>'markup'<>'5000' OR x->>'cost'<>'12345' THEN RAISE EXCEPTION 'token markup incorrect %',x;END IF;
 x:=ravdic_ai_price_proposal_private.markup('image',1,1,NULL,NULL);IF x->>'quantity'<>'20' OR x->>'cost'<>'20' OR x->>'markup'<>'1' THEN RAISE EXCEPTION 'exact micro scaling incorrect %',x;END IF;
 x:=ravdic_ai_price_proposal_private.markup('request',1,100,17,'explicit individual');IF x->>'kind'<>'explicit_override' OR x->>'markup'<>'17' THEN RAISE EXCEPTION 'override';END IF;
 BEGIN PERFORM ravdic_ai_price_proposal_private.markup('request',1000000000,1,NULL,NULL);RAISE EXCEPTION 'unrepresentable accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
END $f$;
-- Fixture-only grants for actual invoker API checks; publication stays ungranted.
GRANT USAGE ON SCHEMA ravdic_ai_price_proposal_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_price_proposal_private.read_proofs(text,text),ravdic_ai_price_proposal_private.read_proposals(int),ravdic_ai_price_proposal_private.propose(uuid,text,text,bigint,uuid,timestamptz,bigint,text),ravdic_ai_price_proposal_private.decide(uuid,text,text,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ravdic_ai_price_proofs_read_v1(text,text),public.ravdic_ai_price_proposals_read_v1(int),public.ravdic_ai_price_propose_v1(uuid,text,text,bigint,uuid,timestamptz,bigint,text),public.ravdic_ai_price_decide_v1(uuid,text,text,boolean) TO authenticated;
INSERT INTO public.ravdic_billing_services VALUES('20000000-0000-0000-0000-000000000010','ai_studio','fixture-proposal','genapi','gpt-4.1-mini',false);
-- Valid model binding, existing service must be exact provider slug (not the stable UI ID).
UPDATE ravdic_ai_catalog_private.models SET billing_service_id='20000000-0000-0000-0000-000000000010' WHERE model_id='gpt-4-1-mini';
INSERT INTO ravdic_ai_price_proposal_private.verified_tariffs VALUES('30000000-0000-0000-0000-000000000001','gpt-4-1-mini.genapi-v1','20000000-0000-0000-0000-000000000010','input_token','RUB',1000,12345,repeat('a',64),now()-interval '1 minute',now()+interval '1 day');
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-0000-0000-000000000002','aal','aal2','role','authenticated','session_id','aaaaaaaa-aaaa-4aaa-8aaa-000000000002','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
SELECT public.fixture_assert((public.ravdic_ai_price_proposals_read_v1(10)->>'reviewEnabled')::boolean=false,'default review disabled');
DO $f$ BEGIN PERFORM public.ravdic_ai_price_propose_v1('40000000-0000-0000-0000-000000000001','ai_studio','gpt-4-1-mini',1,'30000000-0000-0000-0000-000000000001',now()+interval '1 hour',NULL,NULL);RAISE EXCEPTION 'disabled review write';EXCEPTION WHEN insufficient_privilege THEN NULL;END $f$;
RESET ROLE;
UPDATE ravdic_ai_price_proposal_private.control SET review_enabled=true;
SET ROLE authenticated;
SELECT public.fixture_assert(jsonb_array_length(public.ravdic_ai_price_proofs_read_v1('ai_studio','gpt-4-1-mini')->'rows')=1,'verified proof read exact model/service');
DO $f$ DECLARE p jsonb;t timestamptz:=now()+interval '1 hour';id uuid:='40000000-0000-0000-0000-000000000001';BEGIN
 BEGIN PERFORM public.ravdic_ai_price_propose_v1(id,'ai_studio','gpt-4-1-mini',1,gen_random_uuid(),t,NULL,NULL);RAISE EXCEPTION 'unverified proof accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 p:=public.ravdic_ai_price_propose_v1(id,'ai_studio','gpt-4-1-mini',1,'30000000-0000-0000-0000-000000000001',t,NULL,NULL);
 IF p->>'state'<>'proposed' OR p->>'costCalculation'<>'12345' OR p->>'markupCalculation'<>'5000' THEN RAISE EXCEPTION 'wrong quote %',p;END IF;
 IF public.ravdic_ai_price_propose_v1(id,'ai_studio','gpt-4-1-mini',1,'30000000-0000-0000-0000-000000000001',t,NULL,NULL)->>'digest'<>p->>'digest' THEN RAISE EXCEPTION 'replay changed digest';END IF;
 BEGIN PERFORM public.ravdic_ai_price_decide_v1(id,p->>'digest','approve',true);RAISE EXCEPTION 'nonowner approved';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('fixture.proposal_digest',p->>'digest',false);
END $f$;
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=0 FROM public.ravdic_service_prices WHERE service_id='20000000-0000-0000-0000-000000000010'),'proposal does not publish');
DO $f$ BEGIN
 BEGIN UPDATE ravdic_ai_price_proposal_private.verified_tariffs SET cost_calculation=1;RAISE EXCEPTION 'evidence mutable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN UPDATE ravdic_ai_price_proposal_private.proposals SET cost_calculation=1;RAISE EXCEPTION 'proposal mutable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $f$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','10000000-0000-0000-0000-000000000001','aal','aal2','role','authenticated','session_id','aaaaaaaa-aaaa-4aaa-8aaa-000000000001','exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,false);
SET ROLE authenticated;
DO $f$ DECLARE id uuid:='40000000-0000-0000-0000-000000000001';dig text:=current_setting('fixture.proposal_digest');BEGIN
 BEGIN PERFORM public.ravdic_ai_price_decide_v1(id,dig,'approve',false);RAISE EXCEPTION 'unconfirmed approval';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.ravdic_ai_price_decide_v1(id,repeat('0',64),'approve',true);RAISE EXCEPTION 'mismatch approved';EXCEPTION WHEN serialization_failure THEN NULL;END;
 IF public.ravdic_ai_price_decide_v1(id,dig,'approve',true)->>'state'<>'approved' THEN RAISE EXCEPTION 'approval failed';END IF;
END $f$;
RESET ROLE;
SELECT public.fixture_assert((SELECT count(*)=0 FROM public.ravdic_service_prices WHERE service_id='20000000-0000-0000-0000-000000000010'),'owner approval alone does not publish');
DO $f$ DECLARE p ravdic_ai_price_proposal_private.proposals%ROWTYPE;BEGIN
 SELECT * INTO p FROM ravdic_ai_price_proposal_private.proposals WHERE proposal_id='40000000-0000-0000-0000-000000000001';
 BEGIN PERFORM ravdic_ai_price_proposal_private.apply_approved(p.proposal_id,ravdic_ai_price_proposal_private.digest(p),p.approval_id);RAISE EXCEPTION 'disabled publication ran';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $f$;
-- Only local owner simulation enables execution; no public apply route exists.
UPDATE ravdic_ai_price_proposal_private.control SET publication_enabled=true;
DO $f$ DECLARE p ravdic_ai_price_proposal_private.proposals%ROWTYPE;id uuid;BEGIN
 SELECT * INTO p FROM ravdic_ai_price_proposal_private.proposals WHERE proposal_id='40000000-0000-0000-0000-000000000001';
 id:=ravdic_ai_price_proposal_private.apply_approved(p.proposal_id,ravdic_ai_price_proposal_private.digest(p),p.approval_id);
 IF id IS DISTINCT FROM ravdic_ai_price_proposal_private.apply_approved(p.proposal_id,ravdic_ai_price_proposal_private.digest(p),p.approval_id) THEN RAISE EXCEPTION 'publication replay';END IF;
 IF (SELECT count(*) FROM public.ravdic_service_prices WHERE service_id=p.service_id)<>1 OR NOT EXISTS(SELECT 1 FROM public.ravdic_service_prices WHERE price_id=id AND quantity_per_rate=1000 AND cost_calculation=12345 AND markup_calculation=5000) THEN RAISE EXCEPTION 'price mismatch';END IF;
END $f$;
-- The same proof cannot approve a proposal after newer account evidence arrives.
DO $f$ DECLARE x jsonb;id uuid:='40000000-0000-0000-0000-000000000002';BEGIN
 x:=ravdic_ai_price_proposal_private.propose(id,'ai_studio','gpt-4-1-mini',1,'30000000-0000-0000-0000-000000000001',now()+interval '2 hours',6000,'explicit fixture override');
 INSERT INTO ravdic_ai_price_proposal_private.verified_tariffs VALUES('30000000-0000-0000-0000-000000000002','gpt-4-1-mini.genapi-v1','20000000-0000-0000-0000-000000000010','input_token','RUB',1000,54321,repeat('b',64),now(),now()+interval '1 day');
 BEGIN PERFORM ravdic_ai_price_proposal_private.decide(id,x->>'digest','approve',true);RAISE EXCEPTION 'stale proof approved';EXCEPTION WHEN serialization_failure THEN NULL;END;
END $f$;
SELECT public.fixture_assert((SELECT count(*)=1 FROM public.ravdic_service_prices WHERE service_id='20000000-0000-0000-0000-000000000010'),'stale quote unchanged');
SELECT 'AI_PRICE_PROPOSAL_PASS' result;
