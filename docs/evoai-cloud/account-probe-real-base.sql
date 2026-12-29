CREATE TABLE public.ravdic_products(product_key text PRIMARY KEY);
INSERT INTO public.ravdic_products VALUES('evoai');
CREATE TABLE public.ravdic_profiles(user_id uuid PRIMARY KEY,display_name text,username text,language text,timezone text,avatar_url text,mobile_avatar_path text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE TABLE public.fixture_product_access(user_id uuid,product_key text,allowed boolean,PRIMARY KEY(user_id,product_key));
CREATE FUNCTION public.ravdic_has_product_access(p_product_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$ SELECT EXISTS(SELECT 1 FROM public.fixture_product_access WHERE user_id=auth.uid() AND product_key=p_product_key AND allowed) $f$;
REVOKE ALL ON FUNCTION public.ravdic_has_product_access(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ravdic_has_product_access(text) TO authenticated;
