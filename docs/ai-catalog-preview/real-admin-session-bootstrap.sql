\set ON_ERROR_STOP on
-- Disposable actual GoTrue/PostgREST, synthetic product/role/billing metadata only.
CREATE TABLE public.ravdic_products(product_key text PRIMARY KEY,status text NOT NULL);
INSERT INTO public.ravdic_products VALUES('ai_studio','development');
CREATE TABLE public.ravdic_billing_services(service_id uuid PRIMARY KEY,product_key text NOT NULL REFERENCES public.ravdic_products,service_key text NOT NULL,provider_key text NOT NULL,model_key text NOT NULL,is_enabled boolean NOT NULL DEFAULT false,UNIQUE(product_key,service_key));
CREATE TABLE public.ravdic_service_prices(price_id uuid PRIMARY KEY,service_id uuid NOT NULL REFERENCES public.ravdic_billing_services,currency_code text NOT NULL,unit_key text NOT NULL,effective_from timestamptz NOT NULL,version_no int NOT NULL DEFAULT 1,quantity_per_rate bigint NOT NULL DEFAULT 1000,cost_calculation bigint NOT NULL DEFAULT 0,markup_calculation bigint NOT NULL DEFAULT 0);
CREATE TABLE public.ravdic_currency_precision(currency_code text PRIMARY KEY,calculation_decimals int);
INSERT INTO public.ravdic_currency_precision VALUES('RUB',6);
CREATE TABLE public.ravdic_currencies(currency_code text PRIMARY KEY,is_enabled boolean,spending_enabled boolean);
INSERT INTO public.ravdic_currencies VALUES('RUB',false,false);
CREATE TABLE public.ravdic_roles(role_key text PRIMARY KEY);
INSERT INTO public.ravdic_roles VALUES('owner'),('admin'),('viewer');
CREATE TABLE public.ravdic_permissions(permission_key text PRIMARY KEY,name_ru text NOT NULL,name_en text NOT NULL,category text NOT NULL);
INSERT INTO public.ravdic_permissions VALUES('finance.pricing_manage','Finance','Finance','finance'),('products.manage','Products','Products','products');
CREATE TABLE public.ravdic_role_permissions(role_key text REFERENCES public.ravdic_roles,permission_key text REFERENCES public.ravdic_permissions,PRIMARY KEY(role_key,permission_key));
INSERT INTO public.ravdic_role_permissions VALUES('owner','finance.pricing_manage'),('owner','products.manage'),('admin','products.manage');
CREATE TABLE public.ravdic_user_roles(user_id uuid NOT NULL REFERENCES auth.users(id),role_key text REFERENCES public.ravdic_roles,PRIMARY KEY(user_id,role_key));
CREATE FUNCTION public.ravdic_has_permission(p_permission_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS(SELECT 1 FROM public.ravdic_user_roles u JOIN public.ravdic_role_permissions p ON p.role_key=u.role_key WHERE u.user_id=auth.uid() AND p.permission_key=p_permission_key) $$;
CREATE TABLE public.ravdic_audit_log(event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor_user_id uuid,action_key text,target_type text,target_id text,event_status text,details jsonb);
CREATE FUNCTION public.ravdic_write_audit_event(p_actor uuid,p_action text,p_type text,p_target text,p_status text,p_details jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$ DECLARE v uuid; BEGIN INSERT INTO public.ravdic_audit_log(actor_user_id,action_key,target_type,target_id,event_status,details)
VALUES(p_actor,p_action,p_type,p_target,p_status,p_details) RETURNING event_id INTO v; RETURN v; END $$;
REVOKE ALL ON FUNCTION public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.ravdic_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ravdic_billing_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ravdic_service_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ravdic_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ravdic_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ravdic_role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ravdic_user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ravdic_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ravdic_products,public.ravdic_billing_services,public.ravdic_service_prices,public.ravdic_roles,public.ravdic_permissions,public.ravdic_role_permissions,public.ravdic_user_roles,public.ravdic_audit_log FROM anon,authenticated,service_role;
\ir catalog.sql
\ir admin-current-session-fixture.sql
\ir price-proposals-install-fixture.sql
\ir media-variant-registry-install-fixture.sql
GRANT USAGE ON SCHEMA ravdic_ai_price_proposal_private,ravdic_ai_media_catalog_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_price_proposal_private.read_proofs(text,text),ravdic_ai_price_proposal_private.read_proposals(int),ravdic_ai_price_proposal_private.propose(uuid,text,text,bigint,uuid,timestamptz,bigint,text),ravdic_ai_price_proposal_private.decide(uuid,text,text,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ravdic_ai_price_proofs_read_v1(text,text),public.ravdic_ai_price_proposals_read_v1(int),public.ravdic_ai_price_propose_v1(uuid,text,text,bigint,uuid,timestamptz,bigint,text),public.ravdic_ai_price_decide_v1(uuid,text,text,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_media_catalog_private.read_modes(),ravdic_ai_media_catalog_private.read_services(text,bigint),ravdic_ai_media_catalog_private.bind_service(text,bigint,uuid),ravdic_ai_media_catalog_private.update_mode(text,bigint,text,int,text,boolean,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ravdic_ai_media_catalog_read_v1(),public.ravdic_ai_media_catalog_services_v1(text,bigint),public.ravdic_ai_media_catalog_bind_v1(text,bigint,uuid),public.ravdic_ai_media_catalog_update_v1(text,bigint,text,int,text,boolean,boolean) TO authenticated;
INSERT INTO public.ravdic_role_permissions VALUES('viewer','ai_catalog.read');
-- Empty ledger interface fixtures here exercise actual user JWT/AAL; the separate native job
-- restores the exact actual kernel and exercises actual synthetic wallet settlements.
INSERT INTO public.ravdic_permissions VALUES('finance.reports_read','Reports','Reports','finance'),('users.read','Users','Users','users');
INSERT INTO public.ravdic_role_permissions VALUES('owner','finance.reports_read'),('owner','users.read');
CREATE TABLE public.ravdic_usage_requests(request_id uuid PRIMARY KEY,user_id uuid,currency_code text,created_at timestamptz,service_id uuid);
CREATE TABLE public.ravdic_usage_request_prices(request_id uuid,unit_key text,price_id uuid);
CREATE TABLE public.ravdic_usage_items(usage_id uuid,request_id uuid,unit_key text,price_id uuid,quantity bigint);
CREATE TABLE public.ravdic_usage_executions(request_id uuid,started_at timestamptz);
CREATE TABLE public.ravdic_usage_closures(request_id uuid,status text,cost_atoms numeric,markup_atoms numeric);
CREATE TABLE public.ravdic_usage_settlements(request_id uuid,amount_minor bigint,compensation_atoms numeric,created_at timestamptz);
CREATE TABLE public.ravdic_usage_reservations(request_id uuid,hold_id uuid);
CREATE TABLE public.ravdic_wallet_holds(hold_id uuid,status text,expires_at timestamptz);
CREATE FUNCTION public.ravdic_reconcile_usage_prices() RETURNS TABLE(request_id uuid,unit_key text,price_id uuid,identity_correct boolean,version_correct boolean) LANGUAGE sql AS $f$ SELECT NULL::uuid,NULL::text,NULL::uuid,false,false WHERE false $f$;
CREATE FUNCTION public.ravdic_reconcile_usage_items() RETURNS TABLE(usage_id uuid,request_id uuid,calculation_correct boolean) LANGUAGE sql AS $f$ SELECT NULL::uuid,NULL::uuid,false WHERE false $f$;
CREATE FUNCTION public.ravdic_reconcile_usage_settlements() RETURNS TABLE(request_id uuid,identity_correct boolean,ledger_correct boolean) LANGUAGE sql AS $f$ SELECT NULL::uuid,false,false WHERE false $f$;
CREATE FUNCTION public.ravdic_reconcile_usage_closures() RETURNS TABLE(request_id uuid,amount_correct boolean,settlement_correct boolean) LANGUAGE sql AS $f$ SELECT NULL::uuid,false,false WHERE false $f$;
CREATE TABLE public.media_generation_tasks(kind text,status text,archived boolean,created_at timestamptz);
CREATE TABLE public.research_jobs(id uuid PRIMARY KEY,mode text,status text,created_at timestamptz);
CREATE TABLE public.research_calls(id uuid PRIMARY KEY,job_id uuid,status text);
\ir ledger-analytics-install-fixture.sql
GRANT USAGE ON SCHEMA ravdic_ai_ledger_analytics_private TO authenticated;
GRANT EXECUTE ON FUNCTION ravdic_ai_ledger_analytics_private.summary(timestamptz,timestamptz,text,text,text,text,text),public.ravdic_ai_admin_ledger_summary_v2(timestamptz,timestamptz,text,text,text,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
