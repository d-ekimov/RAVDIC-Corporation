-- Actual local disposable Supabase auth schemas are provided by the official stack.
CREATE TABLE public.ravdic_user_products(user_id uuid REFERENCES auth.users,product_key text NOT NULL,allowed boolean NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(user_id,product_key));
ALTER TABLE public.ravdic_user_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ravdic_user_products FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.ravdic_user_has_product_access(p_user_id uuid,p_product_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$ SELECT EXISTS(SELECT 1 FROM public.ravdic_user_products WHERE user_id=p_user_id AND product_key=p_product_key AND allowed) $f$;
REVOKE ALL ON FUNCTION public.ravdic_user_has_product_access(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE public.ravdic_profiles(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,display_name text NOT NULL CHECK(char_length(btrim(display_name)) BETWEEN 1 AND 80),username text,language text NOT NULL DEFAULT 'ru',timezone text NOT NULL DEFAULT 'UTC',created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),avatar_url text,mobile_avatar_path text,bio text NOT NULL DEFAULT '');
CREATE FUNCTION public.ravdic_profile_before_update() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$ BEGIN NEW.display_name=btrim(NEW.display_name);NEW.updated_at=now();RETURN NEW;END $f$;
CREATE TRIGGER ravdic_profile_update_guard BEFORE UPDATE ON public.ravdic_profiles FOR EACH ROW EXECUTE FUNCTION public.ravdic_profile_before_update();
