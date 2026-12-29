\set ON_ERROR_STOP on
-- Disposable actual GoTrue/PostgREST, synthetic product/role/billing metadata only.
CREATE TABLE public.ravdic_products(product_key text PRIMARY KEY,status text NOT NULL);
INSERT INTO public.ravdic_products VALUES('ai_studio','development');
CREATE TABLE public.ravdic_billing_services(service_id uuid PRIMARY KEY,product_key text NOT NULL REFERENCES public.ravdic_products,service_key text NOT NULL,provider_key text NOT NULL,model_key text NOT NULL,is_enabled boolean NOT NULL DEFAULT false,UNIQUE(product_key,service_key));
CREATE TABLE public.ravdic_service_prices(price_id uuid PRIMARY KEY,service_id uuid NOT NULL REFERENCES public.ravdic_billing_services,currency_code text NOT NULL,unit_key text NOT NULL,effective_from timestamptz NOT NULL);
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
INSERT INTO public.ravdic_role_permissions VALUES('viewer','ai_catalog.read');
NOTIFY pgrst,'reload schema';
