-- DISPOSABLE PARTIAL FIXTURE, NOT A MIGRATION. No real rows.
-- Source: narrow 2026-12-27 pg_catalog metadata and exact pg_get_functiondef/pg_get_triggerdef
-- from main RAVDIC Cloud, read only. All selected 11 tables' column definitions/generated expressions
-- and all local constraints/triggers are retained; external FKs are explicitly omitted below.
-- Run only against the dedicated local PostgreSQL container database.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database() <> 'ravdic_native_fixture' OR inet_server_addr() IS NOT NULL THEN
  RAISE EXCEPTION 'Native fixture requires dedicated local socket database';
 END IF;
END $$;
SET search_path = public, pg_catalog;

CREATE TABLE public."ravdic_billing_services" (
  "service_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_key" text NOT NULL,
  "service_key" text NOT NULL,
  "provider_key" text NOT NULL,
  "model_key" text NOT NULL,
  "name_ru" text NOT NULL,
  "name_en" text NOT NULL,
  "is_enabled" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."ravdic_service_prices" (
  "price_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "service_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "unit_key" text NOT NULL,
  "version_no" integer NOT NULL,
  "quantity_per_rate" bigint NOT NULL,
  "cost_calculation" bigint NOT NULL,
  "markup_calculation" bigint NOT NULL,
  "sale_calculation" numeric GENERATED ALWAYS AS (((cost_calculation)::numeric + (markup_calculation)::numeric)) STORED,
  "effective_from" timestamp with time zone NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."ravdic_usage_closures" (
  "request_id" uuid NOT NULL,
  "status" text NOT NULL,
  "cost_atoms" numeric NOT NULL,
  "markup_atoms" numeric NOT NULL,
  "total_atoms" numeric GENERATED ALWAYS AS ((cost_atoms + markup_atoms)) STORED,
  "reason" text DEFAULT ''::text NOT NULL,
  "closed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE public."ravdic_usage_executions" (
  "request_id" uuid NOT NULL,
  "started_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE public."ravdic_usage_items" (
  "usage_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "request_id" uuid NOT NULL,
  "unit_key" text NOT NULL,
  "price_id" uuid NOT NULL,
  "quantity" bigint NOT NULL,
  "denominator" bigint NOT NULL,
  "cost_numerator" numeric NOT NULL,
  "markup_numerator" numeric NOT NULL,
  "total_numerator" numeric GENERATED ALWAYS AS ((cost_numerator + markup_numerator)) STORED,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."ravdic_usage_provider_reports" (
  "report_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "request_id" uuid NOT NULL,
  "external_report_id" text NOT NULL,
  "report_payload" jsonb NOT NULL,
  "received_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE public."ravdic_usage_request_prices" (
  "request_id" uuid NOT NULL,
  "unit_key" text NOT NULL,
  "price_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."ravdic_usage_requests" (
  "request_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "pricing_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."ravdic_usage_reservations" (
  "request_id" uuid NOT NULL,
  "hold_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."ravdic_usage_settlements" (
  "request_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "hold_id" uuid NOT NULL,
  "ledger_entry_id" uuid,
  "amount_minor" bigint NOT NULL,
  "minor_factor_atoms" numeric NOT NULL,
  "usage_atoms" numeric NOT NULL,
  "remainder_before_atoms" numeric NOT NULL,
  "remainder_after_atoms" numeric NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "compensation_atoms" numeric DEFAULT 0 NOT NULL
);

CREATE TABLE public."ravdic_wallet_holds" (
  "hold_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "product_key" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "captured_minor" bigint DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "idempotency_key" text NOT NULL,
  "description" text DEFAULT ''::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "closed_at" timestamp with time zone,
  "ledger_entry_id" uuid
);

ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_price_exact_denominator" CHECK ((((1000000000)::bigint % quantity_per_rate) = 0));
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_cost_calculation_check" CHECK ((cost_calculation >= 0));
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_effective_from_check" CHECK (isfinite(effective_from));
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_markup_calculation_check" CHECK ((markup_calculation >= 0));
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_pkey" PRIMARY KEY (price_id);
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_quantity_per_rate_check" CHECK (((quantity_per_rate >= 1) AND (quantity_per_rate <= 1000000000)));
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_service_id_currency_code_unit_key_eff_key" UNIQUE (service_id, currency_code, unit_key, effective_from);
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_service_id_currency_code_unit_key_ver_key" UNIQUE (service_id, currency_code, unit_key, version_no);
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_version_no_check" CHECK ((version_no > 0));
ALTER TABLE public."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_idempotency_key_check" CHECK (((length(btrim(idempotency_key)) >= 1) AND (length(btrim(idempotency_key)) <= 255)));
ALTER TABLE public."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE public."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_pkey" PRIMARY KEY (request_id);
ALTER TABLE public."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_pkey" PRIMARY KEY (request_id, unit_key);
ALTER TABLE public."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_request_id_unit_key_price_id_key" UNIQUE (request_id, unit_key, price_id);
ALTER TABLE public."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_cost_numerator_check" CHECK (((cost_numerator >= (0)::numeric) AND (cost_numerator = trunc(cost_numerator)) AND (cost_numerator < 'Infinity'::numeric)));
ALTER TABLE public."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_denominator_check" CHECK ((denominator > 0));
ALTER TABLE public."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_markup_numerator_check" CHECK (((markup_numerator >= (0)::numeric) AND (markup_numerator = trunc(markup_numerator)) AND (markup_numerator < 'Infinity'::numeric)));
ALTER TABLE public."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_pkey" PRIMARY KEY (usage_id);
ALTER TABLE public."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_quantity_check" CHECK ((quantity >= 0));
ALTER TABLE public."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_request_id_unit_key_key" UNIQUE (request_id, unit_key);
ALTER TABLE public."ravdic_usage_reservations" ADD CONSTRAINT "ravdic_usage_reservations_hold_id_key" UNIQUE (hold_id);
ALTER TABLE public."ravdic_usage_reservations" ADD CONSTRAINT "ravdic_usage_reservations_pkey" PRIMARY KEY (request_id);
ALTER TABLE public."ravdic_usage_executions" ADD CONSTRAINT "ravdic_usage_executions_pkey" PRIMARY KEY (request_id);
ALTER TABLE public."ravdic_usage_provider_reports" ADD CONSTRAINT "ravdic_usage_provider_reports_external_report_id_check" CHECK (((char_length(btrim(external_report_id)) >= 1) AND (char_length(btrim(external_report_id)) <= 255)));
ALTER TABLE public."ravdic_usage_provider_reports" ADD CONSTRAINT "ravdic_usage_provider_reports_pkey" PRIMARY KEY (report_id);
ALTER TABLE public."ravdic_usage_provider_reports" ADD CONSTRAINT "ravdic_usage_provider_reports_report_payload_check" CHECK (((jsonb_typeof(report_payload) = 'object'::text) AND (octet_length((report_payload)::text) <= 262144)));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_amount_minor_check" CHECK ((amount_minor > 0));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_captured_minor_check" CHECK ((captured_minor >= 0));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_check" CHECK ((expires_at > created_at));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_check1" CHECK ((captured_minor <= amount_minor));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_check2" CHECK ((((status = 'active'::text) AND (closed_at IS NULL)) OR ((status <> 'active'::text) AND (closed_at IS NOT NULL))));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_check3" CHECK ((((status = 'captured'::text) AND (captured_minor > 0) AND (ledger_entry_id IS NOT NULL)) OR ((status <> 'captured'::text) AND (captured_minor = 0) AND (ledger_entry_id IS NULL))));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_description_check" CHECK ((char_length(description) <= 500));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_idempotency_key_check" CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 255)));
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_pkey" PRIMARY KEY (hold_id);
ALTER TABLE public."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'captured'::text, 'released'::text, 'expired'::text])));
ALTER TABLE public."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_model_key_check" CHECK (((length(btrim(model_key)) >= 1) AND (length(btrim(model_key)) <= 200)));
ALTER TABLE public."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_name_en_check" CHECK (((length(btrim(name_en)) >= 1) AND (length(btrim(name_en)) <= 200)));
ALTER TABLE public."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_name_ru_check" CHECK (((length(btrim(name_ru)) >= 1) AND (length(btrim(name_ru)) <= 200)));
ALTER TABLE public."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_pkey" PRIMARY KEY (service_id);
ALTER TABLE public."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_product_key_service_key_key" UNIQUE (product_key, service_key);
ALTER TABLE public."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_provider_key_check" CHECK (((length(btrim(provider_key)) >= 1) AND (length(btrim(provider_key)) <= 100)));
ALTER TABLE public."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_service_key_check" CHECK ((service_key ~ '^[a-z][a-z0-9_.-]{1,99}$'::text));
ALTER TABLE public."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_check" CHECK (((status <> 'cancelled'::text) OR ((cost_atoms = (0)::numeric) AND (markup_atoms = (0)::numeric))));
ALTER TABLE public."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_cost_atoms_check" CHECK (((cost_atoms >= (0)::numeric) AND (cost_atoms = trunc(cost_atoms)) AND (cost_atoms < 'Infinity'::numeric)));
ALTER TABLE public."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_markup_atoms_check" CHECK (((markup_atoms >= (0)::numeric) AND (markup_atoms = trunc(markup_atoms)) AND (markup_atoms < 'Infinity'::numeric)));
ALTER TABLE public."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_pkey" PRIMARY KEY (request_id);
ALTER TABLE public."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_reason_check" CHECK ((length(reason) <= 500));
ALTER TABLE public."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_status_check" CHECK ((status = ANY (ARRAY['completed'::text, 'cancelled'::text])));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_settlement_accounting_equation" CHECK (((remainder_before_atoms + usage_atoms) = ((((amount_minor)::numeric * minor_factor_atoms) + remainder_after_atoms) + compensation_atoms)));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_settlement_compensation_valid" CHECK (((compensation_atoms >= (0)::numeric) AND (compensation_atoms = trunc(compensation_atoms)) AND (compensation_atoms < 'Infinity'::numeric) AND (compensation_atoms <= usage_atoms)));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_amount_minor_check" CHECK ((amount_minor >= 0));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_check" CHECK (((remainder_before_atoms < minor_factor_atoms) AND (remainder_after_atoms < minor_factor_atoms)));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_check2" CHECK ((((amount_minor = 0) AND (ledger_entry_id IS NULL)) OR ((amount_minor > 0) AND (ledger_entry_id IS NOT NULL))));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_hold_id_key" UNIQUE (hold_id);
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_minor_factor_atoms_check" CHECK (((minor_factor_atoms > (0)::numeric) AND (minor_factor_atoms = trunc(minor_factor_atoms)) AND (minor_factor_atoms < 'Infinity'::numeric)));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_pkey" PRIMARY KEY (request_id);
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_remainder_after_atoms_check" CHECK (((remainder_after_atoms >= (0)::numeric) AND (remainder_after_atoms = trunc(remainder_after_atoms))));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_remainder_before_atoms_check" CHECK (((remainder_before_atoms >= (0)::numeric) AND (remainder_before_atoms = trunc(remainder_before_atoms))));
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_usage_atoms_check" CHECK (((usage_atoms >= (0)::numeric) AND (usage_atoms = trunc(usage_atoms)) AND (usage_atoms < 'Infinity'::numeric)));
ALTER TABLE public."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_service_id_fkey" FOREIGN KEY (service_id) REFERENCES ravdic_billing_services(service_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_service_id_fkey" FOREIGN KEY (service_id) REFERENCES ravdic_billing_services(service_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_price_id_fkey" FOREIGN KEY (price_id) REFERENCES ravdic_service_prices(price_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_request_id_unit_key_price_id_fkey" FOREIGN KEY (request_id, unit_key, price_id) REFERENCES ravdic_usage_request_prices(request_id, unit_key, price_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_reservations" ADD CONSTRAINT "ravdic_usage_reservations_hold_id_fkey" FOREIGN KEY (hold_id) REFERENCES ravdic_wallet_holds(hold_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_reservations" ADD CONSTRAINT "ravdic_usage_reservations_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_executions" ADD CONSTRAINT "ravdic_usage_executions_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id);
ALTER TABLE public."ravdic_usage_provider_reports" ADD CONSTRAINT "ravdic_usage_provider_reports_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id);
ALTER TABLE public."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_hold_id_fkey" FOREIGN KEY (hold_id) REFERENCES ravdic_wallet_holds(hold_id) ON DELETE RESTRICT;
ALTER TABLE public."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_closures(request_id) ON DELETE RESTRICT;

-- External FKs intentionally omitted (not restored, cannot establish full wallet/account integrity):
-- ravdic_service_prices.ravdic_service_prices_currency_code_fkey: FOREIGN KEY (currency_code) REFERENCES ravdic_currency_precision(currency_code) ON DELETE RESTRICT
-- ravdic_service_prices.ravdic_service_prices_unit_key_fkey: FOREIGN KEY (unit_key) REFERENCES ravdic_billing_units(unit_key) ON DELETE RESTRICT
-- ravdic_usage_requests.ravdic_usage_requests_currency_code_fkey: FOREIGN KEY (currency_code) REFERENCES ravdic_currency_precision(currency_code) ON DELETE RESTRICT
-- ravdic_usage_requests.ravdic_usage_requests_user_id_fkey: FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT
-- ravdic_usage_request_prices.ravdic_usage_request_prices_unit_key_fkey: FOREIGN KEY (unit_key) REFERENCES ravdic_billing_units(unit_key) ON DELETE RESTRICT
-- ravdic_wallet_holds.ravdic_wallet_holds_ledger_entry_id_fkey: FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT
-- ravdic_wallet_holds.ravdic_wallet_holds_product_key_fkey: FOREIGN KEY (product_key) REFERENCES ravdic_products(product_key) ON DELETE RESTRICT
-- ravdic_wallet_holds.ravdic_wallet_holds_user_id_currency_code_fkey: FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT
-- ravdic_billing_services.ravdic_billing_services_product_key_fkey: FOREIGN KEY (product_key) REFERENCES ravdic_products(product_key) ON DELETE RESTRICT
-- ravdic_usage_settlements.ravdic_usage_settlements_ledger_entry_id_fkey: FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT
-- ravdic_usage_settlements.ravdic_usage_settlements_user_id_currency_code_fkey: FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT

-- Exact routine bodies; owner is local postgres; observed owner-only ACL restored below.
CREATE OR REPLACE FUNCTION public.ravdic_protect_wallet_ledger()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
                          BEGIN
                           RAISE EXCEPTION 'Financial ledger is append-only' USING ERRCODE='42501';
                           END;
                           $function$;

CREATE OR REPLACE FUNCTION public.ravdic_guard_execution_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
RAISE EXCEPTION 'Execution history is immutable' USING ERRCODE='42501';
END;
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_calculate_service_price(p_price_id uuid, p_quantity bigint)
 RETURNS TABLE(price_id uuid, currency_code text, quantity bigint, denominator bigint, cost_numerator numeric, markup_numerator numeric, total_numerator numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE p public.ravdic_service_prices%ROWTYPE;
BEGIN
IF p_quantity IS NULL OR p_quantity<0 THEN
RAISE EXCEPTION 'Invalid usage quantity' USING ERRCODE='22023';
END IF;
SELECT * INTO p FROM public.ravdic_service_prices x WHERE x.price_id=p_price_id;
IF NOT FOUND THEN
RAISE EXCEPTION 'Price unavailable' USING ERRCODE='22023';
END IF;
RETURN QUERY SELECT p.price_id,p.currency_code,p_quantity,p.quantity_per_rate,p_quantity::numeric*p.cost_calculation,p_quantity::numeric*p.markup_calculation,p_quantity::numeric*p.sale_calculation;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_get_usage_totals(p_request_id uuid)
 RETURNS TABLE(cost_atoms numeric, markup_atoms numeric, total_atoms numeric, item_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT COALESCE(sum(u.cost_numerator*div(1000000000::numeric,u.denominator::numeric)),0),
COALESCE(sum(u.markup_numerator*div(1000000000::numeric,u.denominator::numeric)),0),
COALESCE(sum(u.total_numerator*div(1000000000::numeric,u.denominator::numeric)),0),
count(*)
FROM public.ravdic_usage_items u WHERE u.request_id=p_request_id;
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_hold_has_consumed_usage(p_hold_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT EXISTS(SELECT 1 FROM public.ravdic_usage_reservations r WHERE r.hold_id=p_hold_id AND (EXISTS(SELECT 1 FROM public.ravdic_usage_items i WHERE i.request_id=r.request_id AND i.quantity>0) OR EXISTS(SELECT 1 FROM public.ravdic_usage_executions e WHERE e.request_id=r.request_id)));
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_guard_consumed_hold_closure()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_request uuid;
BEGIN
SELECT request_id INTO v_request FROM public.ravdic_usage_reservations WHERE hold_id=NEW.hold_id;
IF NOT FOUND THEN RETURN NEW; END IF;
IF NOT public.ravdic_hold_has_consumed_usage(NEW.hold_id) THEN RETURN NEW; END IF;
IF NOT EXISTS(SELECT 1 FROM public.ravdic_usage_settlements s JOIN public.ravdic_usage_closures c ON c.request_id=s.request_id WHERE s.request_id=v_request AND s.hold_id=NEW.hold_id AND c.status='completed' AND s.user_id=NEW.user_id AND s.currency_code=NEW.currency_code AND ((NEW.status='captured' AND s.amount_minor=NEW.captured_minor AND s.ledger_entry_id=NEW.ledger_entry_id) OR (NEW.status IN('released','expired') AND s.amount_minor=0 AND s.ledger_entry_id IS NULL))) THEN
RAISE EXCEPTION 'Consumed usage hold requires settlement' USING ERRCODE='42501';
END IF;
RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_guard_price_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
PERFORM 1 FROM public.ravdic_billing_services WHERE service_id=NEW.service_id FOR UPDATE;
IF EXISTS(SELECT 1 FROM public.ravdic_usage_requests r WHERE r.service_id=NEW.service_id AND r.currency_code=NEW.currency_code AND r.pricing_at>=NEW.effective_from) THEN
RAISE EXCEPTION 'Price would change historical request' USING ERRCODE='22023';
END IF;
RETURN NEW;
END;$function$;

CREATE OR REPLACE FUNCTION public.ravdic_guard_usage_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
BEGIN
PERFORM 1 FROM public.ravdic_usage_requests WHERE request_id=NEW.request_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Usage request unavailable' USING ERRCODE='22023'; END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_usage_closures WHERE request_id=NEW.request_id) THEN RAISE EXCEPTION 'Usage already closed' USING ERRCODE='22023'; END IF;
IF TG_TABLE_NAME='ravdic_usage_items' THEN
SELECT wh.* INTO h FROM public.ravdic_usage_reservations ur JOIN public.ravdic_wallet_holds wh ON wh.hold_id=ur.hold_id WHERE ur.request_id=NEW.request_id FOR UPDATE OF wh;
IF NOT FOUND OR h.status<>'active' THEN RAISE EXCEPTION 'Usage reservation unavailable' USING ERRCODE='22023'; END IF;
IF h.expires_at<=clock_timestamp() AND NOT EXISTS(SELECT 1 FROM public.ravdic_usage_executions WHERE request_id=NEW.request_id) THEN RAISE EXCEPTION 'Usage reservation expired' USING ERRCODE='22023'; END IF;
END IF;
RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_record_provider_report(p_request_id uuid, p_external_report_id text, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_id uuid;
BEGIN
PERFORM 1 FROM public.ravdic_usage_requests WHERE request_id=p_request_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Usage request unavailable' USING ERRCODE='22023'; END IF;
IF p_external_report_id IS NULL OR char_length(btrim(p_external_report_id)) NOT BETWEEN 1 AND 255 OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>262144 THEN RAISE EXCEPTION 'Invalid provider report' USING ERRCODE='22023'; END IF;
SELECT report_id INTO v_id FROM public.ravdic_usage_provider_reports WHERE request_id=p_request_id AND external_report_id=p_external_report_id AND report_payload=p_payload ORDER BY received_at LIMIT 1;
IF FOUND THEN RETURN v_id; END IF;
INSERT INTO public.ravdic_usage_provider_reports(request_id,external_report_id,report_payload) VALUES(p_request_id,p_external_report_id,p_payload) RETURNING report_id INTO v_id;
RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ravdic_record_usage_item(p_request_id uuid, p_unit_key text, p_quantity bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_usage_requests%ROWTYPE;
DECLARE x public.ravdic_usage_items%ROWTYPE;
DECLARE v_price uuid;
DECLARE v_id uuid;
DECLARE c record;
BEGIN
IF p_request_id IS NULL OR p_unit_key IS NULL OR p_quantity IS NULL OR p_quantity<0 THEN
RAISE EXCEPTION 'Invalid usage item' USING ERRCODE='22023';
END IF;
SELECT * INTO r FROM public.ravdic_usage_requests WHERE request_id=p_request_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Usage request unavailable' USING ERRCODE='22023';
END IF;
SELECT * INTO x FROM public.ravdic_usage_items WHERE request_id=p_request_id AND unit_key=p_unit_key;
IF FOUND THEN
IF x.quantity<>p_quantity THEN
RAISE EXCEPTION 'Usage quantity conflict' USING ERRCODE='22023';
END IF;
RETURN x.usage_id;
END IF;
SELECT price_id INTO v_price FROM public.ravdic_usage_request_prices WHERE request_id=p_request_id AND unit_key=p_unit_key;
IF NOT FOUND THEN
RAISE EXCEPTION 'Usage unit not priced' USING ERRCODE='22023';
END IF;
SELECT * INTO c FROM public.ravdic_calculate_service_price(v_price,p_quantity);
INSERT INTO public.ravdic_usage_items(request_id,unit_key,price_id,quantity,denominator,cost_numerator,markup_numerator)
VALUES(p_request_id,p_unit_key,v_price,p_quantity,c.denominator,c.cost_numerator,c.markup_numerator)
RETURNING usage_id INTO v_id;
RETURN v_id;
END;$function$;
REVOKE ALL ON FUNCTION public.ravdic_protect_wallet_ledger() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_guard_execution_history() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_calculate_service_price(uuid,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_get_usage_totals(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_hold_has_consumed_usage(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_guard_consumed_hold_closure() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_guard_price_history() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_guard_usage_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_record_provider_report(uuid,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ravdic_record_usage_item(uuid,text,bigint) FROM PUBLIC;

-- Exact trigger definitions, including deferred consumed-hold closure guard. The constraint trigger is represented here, not duplicated as ALTER TABLE.
CREATE TRIGGER ravdic_guard_price_history BEFORE INSERT ON public.ravdic_service_prices FOR EACH ROW EXECUTE FUNCTION ravdic_guard_price_history();
CREATE TRIGGER ravdic_service_prices_immutable BEFORE DELETE OR UPDATE ON public.ravdic_service_prices FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_service_prices_no_truncate BEFORE TRUNCATE ON public.ravdic_service_prices FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_closures_immutable BEFORE DELETE OR UPDATE ON public.ravdic_usage_closures FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_closures_no_truncate BEFORE TRUNCATE ON public.ravdic_usage_closures FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_execution_history_immutable BEFORE DELETE OR UPDATE ON public.ravdic_usage_executions FOR EACH ROW EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_execution_history_no_truncate BEFORE TRUNCATE ON public.ravdic_usage_executions FOR EACH STATEMENT EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_guard_usage_item_insert BEFORE INSERT ON public.ravdic_usage_items FOR EACH ROW EXECUTE FUNCTION ravdic_guard_usage_insert();
CREATE TRIGGER ravdic_usage_items_immutable BEFORE DELETE OR UPDATE ON public.ravdic_usage_items FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_items_no_truncate BEFORE TRUNCATE ON public.ravdic_usage_items FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_provider_reports_immutable BEFORE DELETE OR UPDATE ON public.ravdic_usage_provider_reports FOR EACH ROW EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_provider_reports_no_truncate BEFORE TRUNCATE ON public.ravdic_usage_provider_reports FOR EACH STATEMENT EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_guard_usage_price_insert BEFORE INSERT ON public.ravdic_usage_request_prices FOR EACH ROW EXECUTE FUNCTION ravdic_guard_usage_insert();
CREATE TRIGGER ravdic_usage_prices_immutable BEFORE DELETE OR UPDATE ON public.ravdic_usage_request_prices FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_prices_no_truncate BEFORE TRUNCATE ON public.ravdic_usage_request_prices FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_requests_immutable BEFORE DELETE OR UPDATE ON public.ravdic_usage_requests FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_requests_no_truncate BEFORE TRUNCATE ON public.ravdic_usage_requests FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_reservations_immutable BEFORE DELETE OR UPDATE ON public.ravdic_usage_reservations FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_reservations_no_truncate BEFORE TRUNCATE ON public.ravdic_usage_reservations FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_settlements_immutable BEFORE DELETE OR UPDATE ON public.ravdic_usage_settlements FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_settlements_no_truncate BEFORE TRUNCATE ON public.ravdic_usage_settlements FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE CONSTRAINT TRIGGER ravdic_consumed_hold_closure_guard AFTER UPDATE ON public.ravdic_wallet_holds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (((old.status = 'active'::text) AND (new.status = ANY (ARRAY['captured'::text, 'released'::text, 'expired'::text])))) EXECUTE FUNCTION ravdic_guard_consumed_hold_closure();
