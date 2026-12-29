-- Disposable fixture shaped like actual RAVDIC financial tables; no production rows copied.
CREATE TABLE public.ravdic_currencies(currency_code text PRIMARY KEY,minor_units smallint NOT NULL,is_enabled boolean NOT NULL,spending_enabled boolean NOT NULL,deposits_enabled boolean NOT NULL);
CREATE TABLE public.ravdic_wallets(user_id uuid REFERENCES auth.users,currency_code text REFERENCES public.ravdic_currencies,balance_minor bigint NOT NULL,reserved_minor bigint NOT NULL,updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),PRIMARY KEY(user_id,currency_code));
CREATE TABLE public.ravdic_wallet_fund_balances(user_id uuid,currency_code text,fund_type text,balance_minor bigint NOT NULL,reserved_minor bigint NOT NULL,PRIMARY KEY(user_id,currency_code,fund_type));
CREATE TABLE public.ravdic_wallet_ledger(entry_id uuid PRIMARY KEY,user_id uuid,currency_code text,operation_type text,amount_minor bigint,balance_before_minor bigint,balance_after_minor bigint,product_key text,idempotency_key text,description text,created_at timestamptz DEFAULT statement_timestamp());
CREATE TABLE public.ravdic_billing_services(service_id uuid PRIMARY KEY,product_key text,service_key text,provider_key text,model_key text,is_enabled boolean DEFAULT false);
CREATE TABLE public.ravdic_usage_requests(request_id uuid PRIMARY KEY,user_id uuid,service_id uuid,currency_code text);
CREATE TABLE public.ravdic_usage_settlements(request_id uuid PRIMARY KEY,user_id uuid,currency_code text,ledger_entry_id uuid,amount_minor bigint,created_at timestamptz DEFAULT statement_timestamp());
CREATE TABLE public.fixture_wallet_restrictions(user_id uuid,currency_code text,restricted boolean);
CREATE FUNCTION public.ravdic_check_wallet_restriction(p_user uuid,p_currency text,p_operation text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$ SELECT EXISTS(SELECT 1 FROM public.fixture_wallet_restrictions WHERE user_id=p_user AND currency_code=p_currency AND restricted) $f$;
REVOKE ALL ON FUNCTION public.ravdic_check_wallet_restriction(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.ravdic_currencies VALUES('RUB',2,false,false,false);
CREATE TABLE public.ravdic_service_prices(service_id uuid REFERENCES public.ravdic_billing_services,currency_code text,unit_key text,effective_from timestamptz);
CREATE TABLE public.ravdic_wallet_holds(hold_id uuid PRIMARY KEY,user_id uuid,currency_code text,product_key text,status text,expires_at timestamptz,amount_minor bigint);
CREATE TABLE public.ravdic_usage_reservations(request_id uuid PRIMARY KEY,hold_id uuid REFERENCES public.ravdic_wallet_holds);
CREATE TABLE public.ravdic_usage_executions(request_id uuid PRIMARY KEY,started_at timestamptz DEFAULT statement_timestamp());
