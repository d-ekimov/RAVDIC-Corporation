-- Local disposable PostgreSQL only. No Supabase credentials, production data or live payment operations.
\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only local socket database required'; END IF; END $guard$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
-- Minimal synthetic identity adapter; NOT an Auth/GoTrue schema restore.
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $f$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $f$;
REVOKE ALL ON SCHEMA auth FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
CREATE SCHEMA ravdic_notifications_private;
REVOKE ALL ON SCHEMA ravdic_notifications_private FROM PUBLIC,anon,authenticated,service_role;
SET search_path=public,pg_catalog;
BEGIN;
CREATE TABLE "public"."ravdic_audit_log" (
  "event_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "actor_user_id" uuid,
  "action_key" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text,
  "event_status" text DEFAULT 'success'::text NOT NULL,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_billing_accumulators" (
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "remainder_atoms" numeric DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_billing_services" (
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
CREATE TABLE "public"."ravdic_billing_units" (
  "unit_key" text NOT NULL,
  "name_ru" text NOT NULL,
  "name_en" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_chargeback_settlements" (
  "settlement_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "dispute_id" uuid NOT NULL,
  "event_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "debited_minor" bigint NOT NULL,
  "debt_minor" bigint NOT NULL,
  "ledger_entry_id" uuid,
  "debt_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_currencies" (
  "currency_code" text NOT NULL,
  "name_ru" text NOT NULL,
  "name_en" text NOT NULL,
  "symbol" text NOT NULL,
  "minor_units" smallint NOT NULL,
  "is_enabled" boolean DEFAULT false NOT NULL,
  "deposits_enabled" boolean DEFAULT false NOT NULL,
  "spending_enabled" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_currency_precision" (
  "currency_code" text NOT NULL,
  "calculation_decimals" smallint DEFAULT 6 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_debt_recovery_items" (
  "recovery_id" uuid NOT NULL,
  "repayment_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_debt_recovery_runs" (
  "recovery_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "provider_key" text NOT NULL,
  "deposit_minor" bigint NOT NULL,
  "recovered_minor" bigint NOT NULL,
  "remaining_minor" bigint NOT NULL,
  "repayment_count" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_debt_repayments" (
  "repayment_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "debt_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "outstanding_before_minor" bigint NOT NULL,
  "outstanding_after_minor" bigint NOT NULL,
  "ledger_entry_id" uuid NOT NULL,
  "idempotency_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_fund_types" (
  "fund_type" text NOT NULL,
  "name_ru" text NOT NULL,
  "name_en" text NOT NULL,
  "bank_refundable" boolean NOT NULL,
  "debt_eligible" boolean NOT NULL,
  "spending_priority" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_hold_fund_allocations" (
  "hold_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "fund_type" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_payment_dispute_events" (
  "event_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL,
  "provider_key" text NOT NULL,
  "external_event_id" text NOT NULL,
  "external_dispute_id" text NOT NULL,
  "external_payment_id" text NOT NULL,
  "currency_code" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "event_type" text NOT NULL,
  "evidence_hash" text NOT NULL,
  "processing_status" text DEFAULT 'pending'::text NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);
CREATE TABLE "public"."ravdic_payment_disputes" (
  "dispute_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "provider_key" text NOT NULL,
  "external_dispute_id" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "status" text DEFAULT 'opened'::text NOT NULL,
  "reason" text DEFAULT ''::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone
);
CREATE TABLE "public"."ravdic_payment_events" (
  "event_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "provider_key" text NOT NULL,
  "external_event_id" text NOT NULL,
  "payment_id" uuid,
  "event_type" text NOT NULL,
  "verification_status" text DEFAULT 'pending'::text NOT NULL,
  "processing_status" text DEFAULT 'pending'::text NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);
CREATE TABLE "public"."ravdic_payment_providers" (
  "provider_key" text NOT NULL,
  "name" text NOT NULL,
  "is_enabled" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_payment_refund_events" (
  "event_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "refund_id" uuid NOT NULL,
  "provider_key" text NOT NULL,
  "external_event_id" text NOT NULL,
  "external_refund_id" text NOT NULL,
  "external_payment_id" text NOT NULL,
  "currency_code" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "event_type" text NOT NULL,
  "evidence_hash" text NOT NULL,
  "processing_status" text DEFAULT 'pending'::text NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);
CREATE TABLE "public"."ravdic_payment_refunds" (
  "refund_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "provider_key" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "status" text DEFAULT 'requested'::text NOT NULL,
  "idempotency_key" text NOT NULL,
  "external_refund_id" text,
  "reason" text NOT NULL,
  "requested_by" uuid,
  "approved_by" uuid,
  "ledger_entry_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone,
  "reserved_minor" bigint DEFAULT 0 NOT NULL
);
CREATE TABLE "public"."ravdic_payments" (
  "payment_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "provider_key" text NOT NULL,
  "currency_code" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "external_payment_id" text,
  "idempotency_key" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "credited_entry_id" uuid,
  "refunded_minor" bigint DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "confirmed_at" timestamp with time zone
);
CREATE TABLE "public"."ravdic_permissions" (
  "permission_key" text NOT NULL,
  "name_ru" text NOT NULL,
  "name_en" text NOT NULL,
  "category" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_products" (
  "product_key" text NOT NULL,
  "name" text NOT NULL,
  "description_ru" text DEFAULT ''::text NOT NULL,
  "description_en" text DEFAULT ''::text NOT NULL,
  "status" text DEFAULT 'development'::text NOT NULL,
  "is_public" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_role_permissions" (
  "role_key" text NOT NULL,
  "permission_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_roles" (
  "role_key" text NOT NULL,
  "name_ru" text NOT NULL,
  "name_en" text NOT NULL,
  "description" text DEFAULT ''::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_service_prices" (
  "price_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "service_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "unit_key" text NOT NULL,
  "version_no" integer NOT NULL,
  "quantity_per_rate" bigint NOT NULL,
  "cost_calculation" bigint NOT NULL,
  "markup_calculation" bigint NOT NULL,
  "sale_calculation" numeric GENERATED ALWAYS AS (cost_calculation::numeric + markup_calculation::numeric) STORED,
  "effective_from" timestamp with time zone NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_closures" (
  "request_id" uuid NOT NULL,
  "status" text NOT NULL,
  "cost_atoms" numeric NOT NULL,
  "markup_atoms" numeric NOT NULL,
  "total_atoms" numeric GENERATED ALWAYS AS (cost_atoms + markup_atoms) STORED,
  "reason" text DEFAULT ''::text NOT NULL,
  "closed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_executions" (
  "request_id" uuid NOT NULL,
  "started_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_items" (
  "usage_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "request_id" uuid NOT NULL,
  "unit_key" text NOT NULL,
  "price_id" uuid NOT NULL,
  "quantity" bigint NOT NULL,
  "denominator" bigint NOT NULL,
  "cost_numerator" numeric NOT NULL,
  "markup_numerator" numeric NOT NULL,
  "total_numerator" numeric GENERATED ALWAYS AS (cost_numerator + markup_numerator) STORED,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_provider_reports" (
  "report_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "request_id" uuid NOT NULL,
  "external_report_id" text NOT NULL,
  "report_payload" jsonb NOT NULL,
  "received_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_request_prices" (
  "request_id" uuid NOT NULL,
  "unit_key" text NOT NULL,
  "price_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_requests" (
  "request_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "pricing_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_reservations" (
  "request_id" uuid NOT NULL,
  "hold_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_resolutions" (
  "request_id" uuid NOT NULL,
  "approved_by" uuid NOT NULL,
  "reason" text NOT NULL,
  "approved_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE "public"."ravdic_usage_settlements" (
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
CREATE TABLE "public"."ravdic_user_products" (
  "user_id" uuid NOT NULL,
  "product_key" text NOT NULL,
  "access_status" text DEFAULT 'active'::text NOT NULL,
  "granted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone,
  "granted_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_user_roles" (
  "user_id" uuid NOT NULL,
  "role_key" text NOT NULL,
  "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  "assigned_by" uuid
);
CREATE TABLE "public"."ravdic_wallet_adjustments" (
  "adjustment_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "actor_user_id" uuid NOT NULL,
  "ledger_entry_id" uuid NOT NULL,
  "idempotency_key" text NOT NULL,
  "reason" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_wallet_debts" (
  "debt_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "dispute_id" uuid NOT NULL,
  "original_minor" bigint NOT NULL,
  "outstanding_minor" bigint NOT NULL,
  "status" text DEFAULT 'outstanding'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_at" timestamp with time zone
);
CREATE TABLE "public"."ravdic_wallet_fund_balances" (
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "fund_type" text NOT NULL,
  "balance_minor" bigint DEFAULT 0 NOT NULL,
  "reserved_minor" bigint DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_wallet_fund_entries" (
  "fund_entry_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "ledger_entry_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "fund_type" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "balance_before_minor" bigint NOT NULL,
  "balance_after_minor" bigint NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_wallet_holds" (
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
CREATE TABLE "public"."ravdic_wallet_ledger" (
  "entry_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "operation_type" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "balance_before_minor" bigint NOT NULL,
  "balance_after_minor" bigint NOT NULL,
  "product_key" text,
  "idempotency_key" text NOT NULL,
  "description" text DEFAULT ''::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_wallet_refunds" (
  "refund_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "charge_entry_id" uuid NOT NULL,
  "refund_entry_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "idempotency_key" text NOT NULL,
  "reason" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "public"."ravdic_wallet_restrictions" (
  "restriction_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "restriction_type" text NOT NULL,
  "reason_code" text NOT NULL,
  "reason" text NOT NULL,
  "dispute_id" uuid,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "released_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "released_at" timestamp with time zone
);
CREATE TABLE "public"."ravdic_wallets" (
  "user_id" uuid NOT NULL,
  "currency_code" text NOT NULL,
  "balance_minor" bigint DEFAULT 0 NOT NULL,
  "reserved_minor" bigint DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "ravdic_notifications_private"."notices" (
  "notification_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "source_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "read_at" timestamp with time zone
);
ALTER TABLE "public"."ravdic_audit_log" ADD CONSTRAINT "ravdic_audit_log_pkey" PRIMARY KEY (event_id);
ALTER TABLE "public"."ravdic_billing_accumulators" ADD CONSTRAINT "ravdic_billing_accumulators_pkey" PRIMARY KEY (user_id, currency_code);
ALTER TABLE "public"."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_pkey" PRIMARY KEY (service_id);
ALTER TABLE "public"."ravdic_billing_units" ADD CONSTRAINT "ravdic_billing_units_pkey" PRIMARY KEY (unit_key);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_pkey" PRIMARY KEY (settlement_id);
ALTER TABLE "public"."ravdic_currencies" ADD CONSTRAINT "ravdic_currencies_pkey" PRIMARY KEY (currency_code);
ALTER TABLE "public"."ravdic_currency_precision" ADD CONSTRAINT "ravdic_currency_precision_pkey" PRIMARY KEY (currency_code);
ALTER TABLE "public"."ravdic_debt_recovery_items" ADD CONSTRAINT "ravdic_debt_recovery_items_pkey" PRIMARY KEY (recovery_id, repayment_id);
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_pkey" PRIMARY KEY (recovery_id);
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_pkey" PRIMARY KEY (repayment_id);
ALTER TABLE "public"."ravdic_fund_types" ADD CONSTRAINT "ravdic_fund_types_pkey" PRIMARY KEY (fund_type);
ALTER TABLE "public"."ravdic_hold_fund_allocations" ADD CONSTRAINT "ravdic_hold_fund_allocations_pkey" PRIMARY KEY (hold_id, fund_type);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_pkey" PRIMARY KEY (event_id);
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_pkey" PRIMARY KEY (dispute_id);
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_pkey" PRIMARY KEY (event_id);
ALTER TABLE "public"."ravdic_payment_providers" ADD CONSTRAINT "ravdic_payment_providers_pkey" PRIMARY KEY (provider_key);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_pkey" PRIMARY KEY (event_id);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_pkey" PRIMARY KEY (refund_id);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_pkey" PRIMARY KEY (payment_id);
ALTER TABLE "public"."ravdic_permissions" ADD CONSTRAINT "ravdic_permissions_pkey" PRIMARY KEY (permission_key);
ALTER TABLE "public"."ravdic_products" ADD CONSTRAINT "ravdic_products_pkey" PRIMARY KEY (product_key);
ALTER TABLE "public"."ravdic_role_permissions" ADD CONSTRAINT "ravdic_role_permissions_pkey" PRIMARY KEY (role_key, permission_key);
ALTER TABLE "public"."ravdic_roles" ADD CONSTRAINT "ravdic_roles_pkey" PRIMARY KEY (role_key);
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_pkey" PRIMARY KEY (price_id);
ALTER TABLE "public"."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_pkey" PRIMARY KEY (request_id);
ALTER TABLE "public"."ravdic_usage_executions" ADD CONSTRAINT "ravdic_usage_executions_pkey" PRIMARY KEY (request_id);
ALTER TABLE "public"."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_pkey" PRIMARY KEY (usage_id);
ALTER TABLE "public"."ravdic_usage_provider_reports" ADD CONSTRAINT "ravdic_usage_provider_reports_pkey" PRIMARY KEY (report_id);
ALTER TABLE "public"."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_pkey" PRIMARY KEY (request_id, unit_key);
ALTER TABLE "public"."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_pkey" PRIMARY KEY (request_id);
ALTER TABLE "public"."ravdic_usage_reservations" ADD CONSTRAINT "ravdic_usage_reservations_pkey" PRIMARY KEY (request_id);
ALTER TABLE "public"."ravdic_usage_resolutions" ADD CONSTRAINT "ravdic_usage_resolutions_pkey" PRIMARY KEY (request_id);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_pkey" PRIMARY KEY (request_id);
ALTER TABLE "public"."ravdic_user_products" ADD CONSTRAINT "ravdic_user_products_pkey" PRIMARY KEY (user_id, product_key);
ALTER TABLE "public"."ravdic_user_roles" ADD CONSTRAINT "ravdic_user_roles_pkey" PRIMARY KEY (user_id, role_key);
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_pkey" PRIMARY KEY (adjustment_id);
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_pkey" PRIMARY KEY (debt_id);
ALTER TABLE "public"."ravdic_wallet_fund_balances" ADD CONSTRAINT "ravdic_wallet_fund_balances_pkey" PRIMARY KEY (user_id, currency_code, fund_type);
ALTER TABLE "public"."ravdic_wallet_fund_entries" ADD CONSTRAINT "ravdic_wallet_fund_entries_pkey" PRIMARY KEY (fund_entry_id);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_pkey" PRIMARY KEY (hold_id);
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_pkey" PRIMARY KEY (entry_id);
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_pkey" PRIMARY KEY (refund_id);
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_pkey" PRIMARY KEY (restriction_id);
ALTER TABLE "public"."ravdic_wallets" ADD CONSTRAINT "ravdic_wallets_pkey" PRIMARY KEY (user_id, currency_code);
ALTER TABLE "ravdic_notifications_private"."notices" ADD CONSTRAINT "notices_pkey" PRIMARY KEY (notification_id);
ALTER TABLE "public"."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_product_key_service_key_key" UNIQUE (product_key, service_key);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_debt_id_key" UNIQUE (debt_id);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_dispute_id_key" UNIQUE (dispute_id);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_event_id_key" UNIQUE (event_id);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE "public"."ravdic_debt_recovery_items" ADD CONSTRAINT "ravdic_debt_recovery_items_repayment_id_key" UNIQUE (repayment_id);
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_payment_id_key" UNIQUE (payment_id);
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE "public"."ravdic_fund_types" ADD CONSTRAINT "ravdic_fund_types_spending_priority_key" UNIQUE (spending_priority);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_provider_key_external_event_i_key" UNIQUE (provider_key, external_event_id);
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_provider_key_external_dispute_id_key" UNIQUE (provider_key, external_dispute_id);
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_wallet_unique" UNIQUE (dispute_id, user_id, currency_code);
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_provider_key_external_event_id_key" UNIQUE (provider_key, external_event_id);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_provider_key_external_event_id_key" UNIQUE (provider_key, external_event_id);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_provider_key_external_refund_id_key" UNIQUE (provider_key, external_refund_id);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_credited_entry_id_key" UNIQUE (credited_entry_id);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_identity_unique" UNIQUE (payment_id, user_id, currency_code, provider_key);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_provider_key_external_payment_id_key" UNIQUE (provider_key, external_payment_id);
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_service_id_currency_code_unit_key_eff_key" UNIQUE (service_id, currency_code, unit_key, effective_from);
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_service_id_currency_code_unit_key_ver_key" UNIQUE (service_id, currency_code, unit_key, version_no);
ALTER TABLE "public"."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_request_id_unit_key_key" UNIQUE (request_id, unit_key);
ALTER TABLE "public"."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_request_id_unit_key_price_id_key" UNIQUE (request_id, unit_key, price_id);
ALTER TABLE "public"."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE "public"."ravdic_usage_reservations" ADD CONSTRAINT "ravdic_usage_reservations_hold_id_key" UNIQUE (hold_id);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_hold_id_key" UNIQUE (hold_id);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_dispute_id_key" UNIQUE (dispute_id);
ALTER TABLE "public"."ravdic_wallet_fund_entries" ADD CONSTRAINT "ravdic_wallet_fund_entries_ledger_entry_id_fund_type_key" UNIQUE (ledger_entry_id, fund_type);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_refund_entry_id_key" UNIQUE (refund_entry_id);
ALTER TABLE "ravdic_notifications_private"."notices" ADD CONSTRAINT "notices_user_id_source_key_key" UNIQUE (user_id, source_key);
ALTER TABLE "public"."ravdic_audit_log" ADD CONSTRAINT "ravdic_audit_log_action_key_check" CHECK (char_length(action_key) >= 1 AND char_length(action_key) <= 100);
ALTER TABLE "public"."ravdic_audit_log" ADD CONSTRAINT "ravdic_audit_log_details_check" CHECK (jsonb_typeof(details) = 'object'::text AND octet_length(details::text) <= 16384);
ALTER TABLE "public"."ravdic_audit_log" ADD CONSTRAINT "ravdic_audit_log_event_status_check" CHECK (event_status = ANY (ARRAY['success'::text, 'denied'::text, 'failed'::text]));
ALTER TABLE "public"."ravdic_audit_log" ADD CONSTRAINT "ravdic_audit_log_target_id_check" CHECK (char_length(target_id) <= 255);
ALTER TABLE "public"."ravdic_audit_log" ADD CONSTRAINT "ravdic_audit_log_target_type_check" CHECK (char_length(target_type) >= 1 AND char_length(target_type) <= 100);
ALTER TABLE "public"."ravdic_billing_accumulators" ADD CONSTRAINT "ravdic_billing_accumulators_remainder_atoms_check" CHECK (remainder_atoms >= 0::numeric AND remainder_atoms = trunc(remainder_atoms) AND remainder_atoms < 'Infinity'::numeric);
ALTER TABLE "public"."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_model_key_check" CHECK (length(btrim(model_key)) >= 1 AND length(btrim(model_key)) <= 200);
ALTER TABLE "public"."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_name_en_check" CHECK (length(btrim(name_en)) >= 1 AND length(btrim(name_en)) <= 200);
ALTER TABLE "public"."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_name_ru_check" CHECK (length(btrim(name_ru)) >= 1 AND length(btrim(name_ru)) <= 200);
ALTER TABLE "public"."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_provider_key_check" CHECK (length(btrim(provider_key)) >= 1 AND length(btrim(provider_key)) <= 100);
ALTER TABLE "public"."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_service_key_check" CHECK (service_key ~ '^[a-z][a-z0-9_.-]{1,99}$'::text);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_check" CHECK (amount_minor::numeric = (debited_minor::numeric + debt_minor::numeric));
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_check1" CHECK (debited_minor = 0 AND ledger_entry_id IS NULL OR debited_minor > 0 AND ledger_entry_id IS NOT NULL);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_check2" CHECK (debt_minor = 0 AND debt_id IS NULL OR debt_minor > 0 AND debt_id IS NOT NULL);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_debited_minor_check" CHECK (debited_minor >= 0);
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_debt_minor_check" CHECK (debt_minor >= 0);
ALTER TABLE "public"."ravdic_currencies" ADD CONSTRAINT "ravdic_currencies_check" CHECK (is_enabled OR NOT deposits_enabled AND NOT spending_enabled);
ALTER TABLE "public"."ravdic_currencies" ADD CONSTRAINT "ravdic_currencies_currency_code_check" CHECK (currency_code ~ '^[A-Z]{3}$'::text);
ALTER TABLE "public"."ravdic_currencies" ADD CONSTRAINT "ravdic_currencies_minor_units_check" CHECK (minor_units >= 0 AND minor_units <= 4);
ALTER TABLE "public"."ravdic_currency_precision" ADD CONSTRAINT "ravdic_currency_precision_calculation_decimals_check" CHECK (calculation_decimals >= 4 AND calculation_decimals <= 9);
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_check" CHECK (deposit_minor::numeric = (recovered_minor::numeric + remaining_minor::numeric));
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_deposit_minor_check" CHECK (deposit_minor > 0);
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_recovered_minor_check" CHECK (recovered_minor >= 0);
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_remaining_minor_check" CHECK (remaining_minor >= 0);
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_repayment_count_check" CHECK (repayment_count >= 0);
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_check" CHECK (outstanding_before_minor::numeric = (outstanding_after_minor::numeric + amount_minor::numeric));
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_idempotency_key_check" CHECK (char_length(idempotency_key) >= 1 AND char_length(idempotency_key) <= 240);
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_outstanding_after_minor_check" CHECK (outstanding_after_minor >= 0);
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_outstanding_before_minor_check" CHECK (outstanding_before_minor > 0);
ALTER TABLE "public"."ravdic_fund_types" ADD CONSTRAINT "ravdic_fund_types_spending_priority_check" CHECK (spending_priority > 0);
ALTER TABLE "public"."ravdic_hold_fund_allocations" ADD CONSTRAINT "ravdic_hold_fund_allocations_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_check" CHECK (processing_status = 'pending'::text AND processed_at IS NULL OR processing_status <> 'pending'::text AND processed_at IS NOT NULL);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_event_type_check" CHECK (event_type = ANY (ARRAY['dispute.opened'::text, 'dispute.won'::text, 'dispute.lost'::text, 'dispute.cancelled'::text]));
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_evidence_hash_check" CHECK (evidence_hash ~ '^[a-f0-9]{64}$'::text);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_external_dispute_id_check" CHECK (char_length(TRIM(BOTH FROM external_dispute_id)) >= 1 AND char_length(TRIM(BOTH FROM external_dispute_id)) <= 255);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_external_event_id_check" CHECK (char_length(TRIM(BOTH FROM external_event_id)) >= 1 AND char_length(TRIM(BOTH FROM external_event_id)) <= 255);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_external_payment_id_check" CHECK (char_length(TRIM(BOTH FROM external_payment_id)) >= 1 AND char_length(TRIM(BOTH FROM external_payment_id)) <= 255);
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_processing_status_check" CHECK (processing_status = ANY (ARRAY['pending'::text, 'processed'::text, 'ignored'::text, 'reconciliation_required'::text]));
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_check" CHECK ((status <> ALL (ARRAY['won'::text, 'lost'::text, 'cancelled'::text])) OR resolved_at IS NOT NULL);
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_external_dispute_id_check" CHECK (char_length(TRIM(BOTH FROM external_dispute_id)) >= 1 AND char_length(TRIM(BOTH FROM external_dispute_id)) <= 255);
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_reason_check" CHECK (char_length(reason) <= 500);
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_status_check" CHECK (status = ANY (ARRAY['opened'::text, 'under_review'::text, 'won'::text, 'lost'::text, 'cancelled'::text, 'reconciliation_required'::text]));
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_check" CHECK (processing_status <> 'processed'::text OR verification_status = 'verified'::text);
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_event_type_check" CHECK (char_length(event_type) >= 1 AND char_length(event_type) <= 100);
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_external_event_id_check" CHECK (char_length(external_event_id) >= 1 AND char_length(external_event_id) <= 255);
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_processing_status_check" CHECK (processing_status = ANY (ARRAY['pending'::text, 'processed'::text, 'failed'::text, 'ignored'::text]));
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_verification_status_check" CHECK (verification_status = ANY (ARRAY['pending'::text, 'verified'::text, 'rejected'::text]));
ALTER TABLE "public"."ravdic_payment_providers" ADD CONSTRAINT "ravdic_payment_providers_provider_key_check" CHECK (provider_key ~ '^[a-z][a-z0-9_]{1,47}$'::text);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_check" CHECK (processing_status = 'pending'::text AND processed_at IS NULL OR processing_status <> 'pending'::text AND processed_at IS NOT NULL);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_event_type_check" CHECK (event_type = ANY (ARRAY['refund.succeeded'::text, 'refund.failed'::text]));
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_evidence_hash_check" CHECK (evidence_hash ~ '^[a-f0-9]{64}$'::text);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_external_event_id_check" CHECK (char_length(TRIM(BOTH FROM external_event_id)) >= 1 AND char_length(TRIM(BOTH FROM external_event_id)) <= 255);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_external_payment_id_check" CHECK (char_length(TRIM(BOTH FROM external_payment_id)) >= 1 AND char_length(TRIM(BOTH FROM external_payment_id)) <= 255);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_external_refund_id_check" CHECK (char_length(TRIM(BOTH FROM external_refund_id)) >= 1 AND char_length(TRIM(BOTH FROM external_refund_id)) <= 255);
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_processing_status_check" CHECK (processing_status = ANY (ARRAY['pending'::text, 'processed'::text, 'ignored'::text, 'reconciliation_required'::text]));
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_check" CHECK (approved_by IS NULL OR approved_by IS DISTINCT FROM requested_by);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_check1" CHECK (status <> 'succeeded'::text OR external_refund_id IS NOT NULL AND ledger_entry_id IS NOT NULL AND completed_at IS NOT NULL);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_check2" CHECK ((status <> ALL (ARRAY['approved'::text, 'processing'::text, 'succeeded'::text])) OR approved_by IS NOT NULL);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_external_refund_id_check" CHECK (external_refund_id IS NULL OR char_length(TRIM(BOTH FROM external_refund_id)) >= 1 AND char_length(TRIM(BOTH FROM external_refund_id)) <= 255);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_idempotency_key_check" CHECK (char_length(idempotency_key) >= 1 AND char_length(idempotency_key) <= 240);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_reason_check" CHECK (char_length(TRIM(BOTH FROM reason)) >= 1 AND char_length(TRIM(BOTH FROM reason)) <= 500);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_reserve_check" CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'processing'::text, 'reconciliation_required'::text])) AND reserved_minor = amount_minor OR (status = ANY (ARRAY['succeeded'::text, 'failed'::text, 'cancelled'::text])) AND reserved_minor = 0);
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_status_check" CHECK (status = ANY (ARRAY['requested'::text, 'approved'::text, 'processing'::text, 'succeeded'::text, 'failed'::text, 'cancelled'::text, 'reconciliation_required'::text]));
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_check" CHECK (refunded_minor <= amount_minor);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_external_payment_id_check" CHECK (char_length(external_payment_id) >= 1 AND char_length(external_payment_id) <= 255);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_idempotency_key_check" CHECK (char_length(idempotency_key) >= 1 AND char_length(idempotency_key) <= 255);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_refunded_minor_check" CHECK (refunded_minor >= 0);
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'processing'::text, 'succeeded'::text, 'failed'::text, 'cancelled'::text, 'partially_refunded'::text, 'refunded'::text, 'chargeback'::text]));
ALTER TABLE "public"."ravdic_permissions" ADD CONSTRAINT "ravdic_permissions_permission_key_check" CHECK (permission_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'::text AND char_length(permission_key) <= 100);
ALTER TABLE "public"."ravdic_products" ADD CONSTRAINT "ravdic_products_product_key_check" CHECK (product_key ~ '^[a-z][a-z0-9_]{1,47}$'::text);
ALTER TABLE "public"."ravdic_products" ADD CONSTRAINT "ravdic_products_status_check" CHECK (status = ANY (ARRAY['planned'::text, 'development'::text, 'alpha'::text, 'beta'::text, 'released'::text, 'maintenance'::text, 'archived'::text]));
ALTER TABLE "public"."ravdic_roles" ADD CONSTRAINT "ravdic_roles_role_key_check" CHECK (role_key ~ '^[a-z][a-z0-9_]{1,31}$'::text);
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_price_exact_denominator" CHECK ((1000000000::bigint % quantity_per_rate) = 0);
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_cost_calculation_check" CHECK (cost_calculation >= 0);
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_effective_from_check" CHECK (isfinite(effective_from));
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_markup_calculation_check" CHECK (markup_calculation >= 0);
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_quantity_per_rate_check" CHECK (quantity_per_rate >= 1 AND quantity_per_rate <= 1000000000);
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_version_no_check" CHECK (version_no > 0);
ALTER TABLE "public"."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_check" CHECK (status <> 'cancelled'::text OR cost_atoms = 0::numeric AND markup_atoms = 0::numeric);
ALTER TABLE "public"."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_cost_atoms_check" CHECK (cost_atoms >= 0::numeric AND cost_atoms = trunc(cost_atoms) AND cost_atoms < 'Infinity'::numeric);
ALTER TABLE "public"."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_markup_atoms_check" CHECK (markup_atoms >= 0::numeric AND markup_atoms = trunc(markup_atoms) AND markup_atoms < 'Infinity'::numeric);
ALTER TABLE "public"."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_reason_check" CHECK (length(reason) <= 500);
ALTER TABLE "public"."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_status_check" CHECK (status = ANY (ARRAY['completed'::text, 'cancelled'::text]));
ALTER TABLE "public"."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_cost_numerator_check" CHECK (cost_numerator >= 0::numeric AND cost_numerator = trunc(cost_numerator) AND cost_numerator < 'Infinity'::numeric);
ALTER TABLE "public"."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_denominator_check" CHECK (denominator > 0);
ALTER TABLE "public"."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_markup_numerator_check" CHECK (markup_numerator >= 0::numeric AND markup_numerator = trunc(markup_numerator) AND markup_numerator < 'Infinity'::numeric);
ALTER TABLE "public"."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_quantity_check" CHECK (quantity >= 0);
ALTER TABLE "public"."ravdic_usage_provider_reports" ADD CONSTRAINT "ravdic_usage_provider_reports_external_report_id_check" CHECK (char_length(btrim(external_report_id)) >= 1 AND char_length(btrim(external_report_id)) <= 255);
ALTER TABLE "public"."ravdic_usage_provider_reports" ADD CONSTRAINT "ravdic_usage_provider_reports_report_payload_check" CHECK (jsonb_typeof(report_payload) = 'object'::text AND octet_length(report_payload::text) <= 262144);
ALTER TABLE "public"."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_idempotency_key_check" CHECK (length(btrim(idempotency_key)) >= 1 AND length(btrim(idempotency_key)) <= 255);
ALTER TABLE "public"."ravdic_usage_resolutions" ADD CONSTRAINT "ravdic_usage_resolutions_reason_check" CHECK (char_length(btrim(reason)) >= 1 AND char_length(btrim(reason)) <= 500);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_settlement_accounting_equation" CHECK ((remainder_before_atoms + usage_atoms) = (amount_minor::numeric * minor_factor_atoms + remainder_after_atoms + compensation_atoms));
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_settlement_compensation_valid" CHECK (compensation_atoms >= 0::numeric AND compensation_atoms = trunc(compensation_atoms) AND compensation_atoms < 'Infinity'::numeric AND compensation_atoms <= usage_atoms);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_amount_minor_check" CHECK (amount_minor >= 0);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_check" CHECK (remainder_before_atoms < minor_factor_atoms AND remainder_after_atoms < minor_factor_atoms);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_check2" CHECK (amount_minor = 0 AND ledger_entry_id IS NULL OR amount_minor > 0 AND ledger_entry_id IS NOT NULL);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_minor_factor_atoms_check" CHECK (minor_factor_atoms > 0::numeric AND minor_factor_atoms = trunc(minor_factor_atoms) AND minor_factor_atoms < 'Infinity'::numeric);
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_remainder_after_atoms_check" CHECK (remainder_after_atoms >= 0::numeric AND remainder_after_atoms = trunc(remainder_after_atoms));
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_remainder_before_atoms_check" CHECK (remainder_before_atoms >= 0::numeric AND remainder_before_atoms = trunc(remainder_before_atoms));
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_usage_atoms_check" CHECK (usage_atoms >= 0::numeric AND usage_atoms = trunc(usage_atoms) AND usage_atoms < 'Infinity'::numeric);
ALTER TABLE "public"."ravdic_user_products" ADD CONSTRAINT "ravdic_user_products_access_status_check" CHECK (access_status = ANY (ARRAY['active'::text, 'early_access'::text, 'suspended'::text, 'revoked'::text]));
ALTER TABLE "public"."ravdic_user_products" ADD CONSTRAINT "ravdic_user_products_check" CHECK (expires_at IS NULL OR expires_at > granted_at);
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_amount_minor_check" CHECK (amount_minor <> 0);
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_check" CHECK (actor_user_id <> user_id);
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_idempotency_key_check" CHECK (char_length(idempotency_key) >= 1 AND char_length(idempotency_key) <= 244);
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_reason_check" CHECK (char_length(TRIM(BOTH FROM reason)) >= 1 AND char_length(TRIM(BOTH FROM reason)) <= 500);
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_check" CHECK (outstanding_minor >= 0 AND outstanding_minor <= original_minor);
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_check1" CHECK (status = 'outstanding'::text AND outstanding_minor > 0 AND closed_at IS NULL OR (status = ANY (ARRAY['settled'::text, 'waived'::text])) AND outstanding_minor = 0 AND closed_at IS NOT NULL);
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_original_minor_check" CHECK (original_minor > 0);
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_status_check" CHECK (status = ANY (ARRAY['outstanding'::text, 'settled'::text, 'waived'::text]));
ALTER TABLE "public"."ravdic_wallet_fund_balances" ADD CONSTRAINT "ravdic_wallet_fund_balances_balance_minor_check" CHECK (balance_minor >= 0);
ALTER TABLE "public"."ravdic_wallet_fund_balances" ADD CONSTRAINT "ravdic_wallet_fund_balances_check" CHECK (reserved_minor <= balance_minor);
ALTER TABLE "public"."ravdic_wallet_fund_balances" ADD CONSTRAINT "ravdic_wallet_fund_balances_reserved_minor_check" CHECK (reserved_minor >= 0);
ALTER TABLE "public"."ravdic_wallet_fund_entries" ADD CONSTRAINT "ravdic_wallet_fund_entries_amount_minor_check" CHECK (amount_minor <> 0);
ALTER TABLE "public"."ravdic_wallet_fund_entries" ADD CONSTRAINT "ravdic_wallet_fund_entries_balance_after_minor_check" CHECK (balance_after_minor >= 0);
ALTER TABLE "public"."ravdic_wallet_fund_entries" ADD CONSTRAINT "ravdic_wallet_fund_entries_balance_before_minor_check" CHECK (balance_before_minor >= 0);
ALTER TABLE "public"."ravdic_wallet_fund_entries" ADD CONSTRAINT "ravdic_wallet_fund_entries_check" CHECK (balance_after_minor::numeric = (balance_before_minor::numeric + amount_minor::numeric));
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_captured_minor_check" CHECK (captured_minor >= 0);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_check" CHECK (expires_at > created_at);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_check1" CHECK (captured_minor <= amount_minor);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_check2" CHECK (status = 'active'::text AND closed_at IS NULL OR status <> 'active'::text AND closed_at IS NOT NULL);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_check3" CHECK (status = 'captured'::text AND captured_minor > 0 AND ledger_entry_id IS NOT NULL OR status <> 'captured'::text AND captured_minor = 0 AND ledger_entry_id IS NULL);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_description_check" CHECK (char_length(description) <= 500);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_idempotency_key_check" CHECK (char_length(idempotency_key) >= 1 AND char_length(idempotency_key) <= 255);
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_status_check" CHECK (status = ANY (ARRAY['active'::text, 'captured'::text, 'released'::text, 'expired'::text]));
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_amount_minor_check" CHECK (amount_minor <> 0);
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_balance_after_minor_check" CHECK (balance_after_minor >= 0);
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_balance_before_minor_check" CHECK (balance_before_minor >= 0);
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_check" CHECK (balance_after_minor = (balance_before_minor + amount_minor));
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_check1" CHECK (operation_type = 'adjustment'::text OR (operation_type = ANY (ARRAY['deposit'::text, 'refund'::text])) AND amount_minor > 0 OR (operation_type = ANY (ARRAY['charge'::text, 'chargeback'::text, 'deposit_refund'::text, 'debt_repayment'::text])) AND amount_minor < 0);
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_description_check" CHECK (char_length(description) <= 500);
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_idempotency_key_check" CHECK (char_length(idempotency_key) >= 1 AND char_length(idempotency_key) <= 255);
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_operation_type_check" CHECK (operation_type = ANY (ARRAY['deposit'::text, 'charge'::text, 'refund'::text, 'adjustment'::text, 'chargeback'::text, 'deposit_refund'::text, 'debt_repayment'::text]));
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_amount_minor_check" CHECK (amount_minor > 0);
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_check" CHECK (charge_entry_id <> refund_entry_id);
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_idempotency_key_check" CHECK (char_length(idempotency_key) >= 1 AND char_length(idempotency_key) <= 248);
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_reason_check" CHECK (char_length(TRIM(BOTH FROM reason)) >= 1 AND char_length(TRIM(BOTH FROM reason)) <= 500);
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_check" CHECK (is_active AND released_at IS NULL AND released_by IS NULL OR NOT is_active AND released_at IS NOT NULL);
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_check1" CHECK (reason_code <> 'payment_dispute'::text OR dispute_id IS NOT NULL);
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_reason_check" CHECK (char_length(TRIM(BOTH FROM reason)) >= 1 AND char_length(TRIM(BOTH FROM reason)) <= 500);
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_reason_code_check" CHECK (reason_code = ANY (ARRAY['payment_dispute'::text, 'outstanding_debt'::text, 'security_review'::text, 'manual_review'::text]));
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_restriction_type_check" CHECK (restriction_type = ANY (ARRAY['spending'::text, 'deposits'::text, 'all'::text]));
ALTER TABLE "public"."ravdic_wallets" ADD CONSTRAINT "ravdic_wallets_balance_minor_check" CHECK (balance_minor >= 0);
ALTER TABLE "public"."ravdic_wallets" ADD CONSTRAINT "ravdic_wallets_check" CHECK (reserved_minor <= balance_minor);
ALTER TABLE "public"."ravdic_wallets" ADD CONSTRAINT "ravdic_wallets_reserved_minor_check" CHECK (reserved_minor >= 0);
ALTER TABLE "ravdic_notifications_private"."notices" ADD CONSTRAINT "notices_kind_check" CHECK (kind = ANY (ARRAY['support_reply'::text, 'support_resolved'::text, 'bonus_grant'::text, 'product_access'::text, 'admin_message'::text, 'user_dialogue_reply'::text]));
ALTER TABLE "ravdic_notifications_private"."notices" ADD CONSTRAINT "notices_source_key_check" CHECK (char_length(source_key) >= 1 AND char_length(source_key) <= 250);
ALTER TABLE "public"."ravdic_billing_accumulators" ADD CONSTRAINT "ravdic_billing_accumulators_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_billing_services" ADD CONSTRAINT "ravdic_billing_services_product_key_fkey" FOREIGN KEY (product_key) REFERENCES ravdic_products(product_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_debt_id_fkey" FOREIGN KEY (debt_id) REFERENCES ravdic_wallet_debts(debt_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_dispute_id_fkey" FOREIGN KEY (dispute_id) REFERENCES ravdic_payment_disputes(dispute_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_dispute_id_user_id_currency__fkey" FOREIGN KEY (dispute_id, user_id, currency_code) REFERENCES ravdic_payment_disputes(dispute_id, user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_event_id_fkey" FOREIGN KEY (event_id) REFERENCES ravdic_payment_dispute_events(event_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_chargeback_settlements" ADD CONSTRAINT "ravdic_chargeback_settlements_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_currency_precision" ADD CONSTRAINT "ravdic_currency_precision_currency_code_fkey" FOREIGN KEY (currency_code) REFERENCES ravdic_currencies(currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_debt_recovery_items" ADD CONSTRAINT "ravdic_debt_recovery_items_recovery_id_fkey" FOREIGN KEY (recovery_id) REFERENCES ravdic_debt_recovery_runs(recovery_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_debt_recovery_items" ADD CONSTRAINT "ravdic_debt_recovery_items_repayment_id_fkey" FOREIGN KEY (repayment_id) REFERENCES ravdic_debt_repayments(repayment_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES ravdic_payments(payment_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_debt_recovery_runs" ADD CONSTRAINT "ravdic_debt_recovery_runs_payment_id_user_id_currency_code_fkey" FOREIGN KEY (payment_id, user_id, currency_code, provider_key) REFERENCES ravdic_payments(payment_id, user_id, currency_code, provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_debt_id_fkey" FOREIGN KEY (debt_id) REFERENCES ravdic_wallet_debts(debt_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_debt_repayments" ADD CONSTRAINT "ravdic_debt_repayments_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_hold_fund_allocations" ADD CONSTRAINT "ravdic_hold_fund_allocations_hold_id_fkey" FOREIGN KEY (hold_id) REFERENCES ravdic_wallet_holds(hold_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_hold_fund_allocations" ADD CONSTRAINT "ravdic_hold_fund_allocations_user_id_currency_code_fund_ty_fkey" FOREIGN KEY (user_id, currency_code, fund_type) REFERENCES ravdic_wallet_fund_balances(user_id, currency_code, fund_type) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_currency_code_fkey" FOREIGN KEY (currency_code) REFERENCES ravdic_currencies(currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES ravdic_payments(payment_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_dispute_events" ADD CONSTRAINT "ravdic_payment_dispute_events_provider_key_fkey" FOREIGN KEY (provider_key) REFERENCES ravdic_payment_providers(provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_identity_fkey" FOREIGN KEY (payment_id, user_id, currency_code, provider_key) REFERENCES ravdic_payments(payment_id, user_id, currency_code, provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES ravdic_payments(payment_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_provider_key_fkey" FOREIGN KEY (provider_key) REFERENCES ravdic_payment_providers(provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_disputes" ADD CONSTRAINT "ravdic_payment_disputes_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES ravdic_payments(payment_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_events" ADD CONSTRAINT "ravdic_payment_events_provider_key_fkey" FOREIGN KEY (provider_key) REFERENCES ravdic_payment_providers(provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_currency_code_fkey" FOREIGN KEY (currency_code) REFERENCES ravdic_currencies(currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_provider_key_fkey" FOREIGN KEY (provider_key) REFERENCES ravdic_payment_providers(provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_refund_events" ADD CONSTRAINT "ravdic_payment_refund_events_refund_id_fkey" FOREIGN KEY (refund_id) REFERENCES ravdic_payment_refunds(refund_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_identity_fkey" FOREIGN KEY (payment_id, user_id, currency_code, provider_key) REFERENCES ravdic_payments(payment_id, user_id, currency_code, provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES ravdic_payments(payment_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_provider_key_fkey" FOREIGN KEY (provider_key) REFERENCES ravdic_payment_providers(provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payment_refunds" ADD CONSTRAINT "ravdic_payment_refunds_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_credited_entry_id_fkey" FOREIGN KEY (credited_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_currency_code_fkey" FOREIGN KEY (currency_code) REFERENCES ravdic_currencies(currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_provider_key_fkey" FOREIGN KEY (provider_key) REFERENCES ravdic_payment_providers(provider_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_payments" ADD CONSTRAINT "ravdic_payments_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_role_permissions" ADD CONSTRAINT "ravdic_role_permissions_permission_key_fkey" FOREIGN KEY (permission_key) REFERENCES ravdic_permissions(permission_key) ON DELETE CASCADE;
ALTER TABLE "public"."ravdic_role_permissions" ADD CONSTRAINT "ravdic_role_permissions_role_key_fkey" FOREIGN KEY (role_key) REFERENCES ravdic_roles(role_key) ON DELETE CASCADE;
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_currency_code_fkey" FOREIGN KEY (currency_code) REFERENCES ravdic_currency_precision(currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_service_id_fkey" FOREIGN KEY (service_id) REFERENCES ravdic_billing_services(service_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_service_prices" ADD CONSTRAINT "ravdic_service_prices_unit_key_fkey" FOREIGN KEY (unit_key) REFERENCES ravdic_billing_units(unit_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_closures" ADD CONSTRAINT "ravdic_usage_closures_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_executions" ADD CONSTRAINT "ravdic_usage_executions_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id);
ALTER TABLE "public"."ravdic_usage_items" ADD CONSTRAINT "ravdic_usage_items_request_id_unit_key_price_id_fkey" FOREIGN KEY (request_id, unit_key, price_id) REFERENCES ravdic_usage_request_prices(request_id, unit_key, price_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_provider_reports" ADD CONSTRAINT "ravdic_usage_provider_reports_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id);
ALTER TABLE "public"."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_price_id_fkey" FOREIGN KEY (price_id) REFERENCES ravdic_service_prices(price_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_request_prices" ADD CONSTRAINT "ravdic_usage_request_prices_unit_key_fkey" FOREIGN KEY (unit_key) REFERENCES ravdic_billing_units(unit_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_currency_code_fkey" FOREIGN KEY (currency_code) REFERENCES ravdic_currency_precision(currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_service_id_fkey" FOREIGN KEY (service_id) REFERENCES ravdic_billing_services(service_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_requests" ADD CONSTRAINT "ravdic_usage_requests_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_reservations" ADD CONSTRAINT "ravdic_usage_reservations_hold_id_fkey" FOREIGN KEY (hold_id) REFERENCES ravdic_wallet_holds(hold_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_reservations" ADD CONSTRAINT "ravdic_usage_reservations_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_resolutions" ADD CONSTRAINT "ravdic_usage_resolutions_approved_by_fkey" FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_resolutions" ADD CONSTRAINT "ravdic_usage_resolutions_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_requests(request_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_hold_id_fkey" FOREIGN KEY (hold_id) REFERENCES ravdic_wallet_holds(hold_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_request_id_fkey" FOREIGN KEY (request_id) REFERENCES ravdic_usage_closures(request_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_usage_settlements" ADD CONSTRAINT "ravdic_usage_settlements_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_user_products" ADD CONSTRAINT "ravdic_user_products_granted_by_fkey" FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE "public"."ravdic_user_products" ADD CONSTRAINT "ravdic_user_products_product_key_fkey" FOREIGN KEY (product_key) REFERENCES ravdic_products(product_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_user_products" ADD CONSTRAINT "ravdic_user_products_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE "public"."ravdic_user_roles" ADD CONSTRAINT "ravdic_user_roles_assigned_by_fkey" FOREIGN KEY (assigned_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE "public"."ravdic_user_roles" ADD CONSTRAINT "ravdic_user_roles_role_key_fkey" FOREIGN KEY (role_key) REFERENCES ravdic_roles(role_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_user_roles" ADD CONSTRAINT "ravdic_user_roles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_adjustments" ADD CONSTRAINT "ravdic_wallet_adjustments_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_dispute_id_fkey" FOREIGN KEY (dispute_id) REFERENCES ravdic_payment_disputes(dispute_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_identity_fkey" FOREIGN KEY (dispute_id, user_id, currency_code) REFERENCES ravdic_payment_disputes(dispute_id, user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_debts" ADD CONSTRAINT "ravdic_wallet_debts_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_fund_balances" ADD CONSTRAINT "ravdic_wallet_fund_balances_fund_type_fkey" FOREIGN KEY (fund_type) REFERENCES ravdic_fund_types(fund_type) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_fund_balances" ADD CONSTRAINT "ravdic_wallet_fund_balances_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_fund_entries" ADD CONSTRAINT "ravdic_wallet_fund_entries_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_fund_entries" ADD CONSTRAINT "ravdic_wallet_fund_entries_user_id_currency_code_fund_type_fkey" FOREIGN KEY (user_id, currency_code, fund_type) REFERENCES ravdic_wallet_fund_balances(user_id, currency_code, fund_type) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_product_key_fkey" FOREIGN KEY (product_key) REFERENCES ravdic_products(product_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_holds" ADD CONSTRAINT "ravdic_wallet_holds_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_product_key_fkey" FOREIGN KEY (product_key) REFERENCES ravdic_products(product_key) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_ledger" ADD CONSTRAINT "ravdic_wallet_ledger_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_charge_entry_id_fkey" FOREIGN KEY (charge_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_refund_entry_id_fkey" FOREIGN KEY (refund_entry_id) REFERENCES ravdic_wallet_ledger(entry_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_refunds" ADD CONSTRAINT "ravdic_wallet_refunds_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_dispute_id_fkey" FOREIGN KEY (dispute_id) REFERENCES ravdic_payment_disputes(dispute_id) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_identity_fkey" FOREIGN KEY (dispute_id, user_id, currency_code) REFERENCES ravdic_payment_disputes(dispute_id, user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallet_restrictions" ADD CONSTRAINT "ravdic_wallet_restrictions_user_id_currency_code_fkey" FOREIGN KEY (user_id, currency_code) REFERENCES ravdic_wallets(user_id, currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallets" ADD CONSTRAINT "ravdic_wallets_currency_code_fkey" FOREIGN KEY (currency_code) REFERENCES ravdic_currencies(currency_code) ON DELETE RESTRICT;
ALTER TABLE "public"."ravdic_wallets" ADD CONSTRAINT "ravdic_wallets_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT;
ALTER TABLE "ravdic_notifications_private"."notices" ADD CONSTRAINT "notices_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
CREATE INDEX ravdic_audit_log_action_key_idx ON public.ravdic_audit_log USING btree (action_key);
CREATE INDEX ravdic_audit_log_actor_user_id_idx ON public.ravdic_audit_log USING btree (actor_user_id);
CREATE INDEX ravdic_audit_log_created_at_idx ON public.ravdic_audit_log USING btree (created_at DESC);
CREATE INDEX ravdic_audit_log_target_type_target_id_idx ON public.ravdic_audit_log USING btree (target_type, target_id);
CREATE INDEX ravdic_chargeback_settlements_user_id_currency_code_idx ON public.ravdic_chargeback_settlements USING btree (user_id, currency_code);
CREATE INDEX ravdic_debt_recovery_runs_user_id_currency_code_idx ON public.ravdic_debt_recovery_runs USING btree (user_id, currency_code);
CREATE INDEX ravdic_debt_repayments_debt_id_idx ON public.ravdic_debt_repayments USING btree (debt_id);
CREATE INDEX ravdic_debt_repayments_user_id_currency_code_idx ON public.ravdic_debt_repayments USING btree (user_id, currency_code);
CREATE INDEX ravdic_hold_fund_allocations_user_id_currency_code_fund_typ_idx ON public.ravdic_hold_fund_allocations USING btree (user_id, currency_code, fund_type);
CREATE INDEX ravdic_payment_dispute_events_payment_id_idx ON public.ravdic_payment_dispute_events USING btree (payment_id);
CREATE INDEX ravdic_payment_dispute_events_processing_status_received_at_idx ON public.ravdic_payment_dispute_events USING btree (processing_status, received_at);
CREATE INDEX ravdic_payment_dispute_events_provider_key_external_dispute_idx ON public.ravdic_payment_dispute_events USING btree (provider_key, external_dispute_id);
CREATE INDEX ravdic_payment_disputes_payment_id_idx ON public.ravdic_payment_disputes USING btree (payment_id);
CREATE INDEX ravdic_payment_disputes_status_created_at_idx ON public.ravdic_payment_disputes USING btree (status, created_at);
CREATE INDEX ravdic_payment_disputes_user_id_created_at_idx ON public.ravdic_payment_disputes USING btree (user_id, created_at DESC);
CREATE INDEX ravdic_payment_events_payment_id_idx ON public.ravdic_payment_events USING btree (payment_id);
CREATE INDEX ravdic_payment_events_processing_status_received_at_idx ON public.ravdic_payment_events USING btree (processing_status, received_at);
CREATE INDEX ravdic_payment_refund_events_processing_status_received_at_idx ON public.ravdic_payment_refund_events USING btree (processing_status, received_at);
CREATE INDEX ravdic_payment_refund_events_refund_id_idx ON public.ravdic_payment_refund_events USING btree (refund_id);
CREATE INDEX ravdic_payment_refunds_payment_id_idx ON public.ravdic_payment_refunds USING btree (payment_id);
CREATE INDEX ravdic_payment_refunds_status_created_at_idx ON public.ravdic_payment_refunds USING btree (status, created_at);
CREATE INDEX ravdic_payment_refunds_user_id_created_at_idx ON public.ravdic_payment_refunds USING btree (user_id, created_at DESC);
CREATE INDEX ravdic_payments_status_created_at_idx ON public.ravdic_payments USING btree (status, created_at);
CREATE INDEX ravdic_payments_user_id_created_at_idx ON public.ravdic_payments USING btree (user_id, created_at DESC);
CREATE INDEX ravdic_role_permissions_permission_key_idx ON public.ravdic_role_permissions USING btree (permission_key);
CREATE INDEX ravdic_service_prices_service_id_currency_code_unit_key_eff_idx ON public.ravdic_service_prices USING btree (service_id, currency_code, unit_key, effective_from DESC);
CREATE INDEX ravdic_usage_provider_reports_request_idx ON public.ravdic_usage_provider_reports USING btree (request_id, received_at);
CREATE INDEX ravdic_usage_requests_service_id_created_at_idx ON public.ravdic_usage_requests USING btree (service_id, created_at DESC);
CREATE INDEX ravdic_usage_requests_user_id_created_at_idx ON public.ravdic_usage_requests USING btree (user_id, created_at DESC);
CREATE INDEX ravdic_usage_settlements_user_id_currency_code_created_at_idx ON public.ravdic_usage_settlements USING btree (user_id, currency_code, created_at);
CREATE INDEX ravdic_user_products_product_key_idx ON public.ravdic_user_products USING btree (product_key);
CREATE INDEX ravdic_user_roles_role_key_idx ON public.ravdic_user_roles USING btree (role_key);
CREATE INDEX ravdic_wallet_adjustments_actor_user_id_created_at_idx ON public.ravdic_wallet_adjustments USING btree (actor_user_id, created_at DESC);
CREATE INDEX ravdic_wallet_adjustments_user_id_created_at_idx ON public.ravdic_wallet_adjustments USING btree (user_id, created_at DESC);
CREATE INDEX ravdic_wallet_debts_status_created_at_idx ON public.ravdic_wallet_debts USING btree (status, created_at);
CREATE INDEX ravdic_wallet_debts_user_id_currency_code_idx ON public.ravdic_wallet_debts USING btree (user_id, currency_code);
CREATE INDEX ravdic_wallet_fund_entries_user_id_currency_code_fund_type__idx ON public.ravdic_wallet_fund_entries USING btree (user_id, currency_code, fund_type, created_at);
CREATE INDEX ravdic_wallet_holds_expires_at_idx ON public.ravdic_wallet_holds USING btree (expires_at) WHERE (status = 'active'::text);
CREATE INDEX ravdic_wallet_holds_user_id_currency_code_idx ON public.ravdic_wallet_holds USING btree (user_id, currency_code);
CREATE INDEX ravdic_wallet_ledger_product_key_idx ON public.ravdic_wallet_ledger USING btree (product_key);
CREATE INDEX ravdic_wallet_ledger_user_id_currency_code_created_at_idx ON public.ravdic_wallet_ledger USING btree (user_id, currency_code, created_at DESC);
CREATE INDEX ravdic_wallet_refunds_charge_entry_id_idx ON public.ravdic_wallet_refunds USING btree (charge_entry_id);
CREATE INDEX ravdic_wallet_refunds_user_id_created_at_idx ON public.ravdic_wallet_refunds USING btree (user_id, created_at DESC);
CREATE UNIQUE INDEX ravdic_dispute_active_restriction_unique ON public.ravdic_wallet_restrictions USING btree (dispute_id) WHERE (is_active AND (reason_code = 'payment_dispute'::text));
CREATE INDEX ravdic_wallet_restrictions_dispute_id_idx ON public.ravdic_wallet_restrictions USING btree (dispute_id);
CREATE INDEX ravdic_wallet_restrictions_user_id_currency_code_idx ON public.ravdic_wallet_restrictions USING btree (user_id, currency_code) WHERE is_active;
CREATE INDEX ravdic_notice_unread ON ravdic_notifications_private.notices USING btree (user_id) WHERE (read_at IS NULL);
CREATE INDEX ravdic_notice_user_order ON ravdic_notifications_private.notices USING btree (user_id, created_at DESC, notification_id DESC);

-- Actual routine bodies; restore dependency order with body checks deferred only during isolated DDL.
SET check_function_bodies=false;
CREATE OR REPLACE FUNCTION public.ravdic_allocate_hold_funds(p_hold_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE b public.ravdic_wallet_fund_balances%ROWTYPE;
DECLARE v_existing numeric;
DECLARE v_balance numeric;
DECLARE v_reserved numeric;
DECLARE v_remaining bigint;
DECLARE v_amount bigint;
BEGIN
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE hold_id=p_hold_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Hold unavailable' USING ERRCODE='22023';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=h.user_id AND currency_code=h.currency_code FOR UPDATE;
SELECT COALESCE(sum(amount_minor),0) INTO v_existing FROM public.ravdic_hold_fund_allocations WHERE hold_id=p_hold_id;
IF v_existing=h.amount_minor THEN RETURN false; END IF;
IF v_existing<>0 OR h.status<>'active' OR h.expires_at<=clock_timestamp() THEN
RAISE EXCEPTION 'Hold not eligible for allocation' USING ERRCODE='22023';
END IF;
PERFORM public.ravdic_initialize_wallet_funds(h.user_id,h.currency_code);
SELECT COALESCE(sum(balance_minor),0),COALESCE(sum(reserved_minor),0) INTO v_balance,v_reserved FROM public.ravdic_wallet_fund_balances WHERE user_id=h.user_id AND currency_code=h.currency_code;
IF v_balance<>w.balance_minor OR v_reserved+h.amount_minor<>w.reserved_minor THEN
RAISE EXCEPTION 'Wallet fund reserve mismatch' USING ERRCODE='22023';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_wallet_holds x WHERE x.user_id=h.user_id AND x.currency_code=h.currency_code AND x.status='active' AND x.hold_id<>p_hold_id AND x.amount_minor<>(SELECT COALESCE(sum(a.amount_minor),0) FROM public.ravdic_hold_fund_allocations a WHERE a.hold_id=x.hold_id)) THEN
RAISE EXCEPTION 'Existing hold requires reconciliation' USING ERRCODE='22023';
END IF;

v_remaining:=h.amount_minor;
FOR b IN SELECT f.* FROM public.ravdic_wallet_fund_balances f JOIN public.ravdic_fund_types t USING(fund_type) WHERE f.user_id=h.user_id AND f.currency_code=h.currency_code ORDER BY t.spending_priority FOR UPDATE OF f LOOP
EXIT WHEN v_remaining=0;
v_amount:=least(v_remaining,b.balance_minor-b.reserved_minor);
IF v_amount>0 THEN
UPDATE public.ravdic_wallet_fund_balances SET reserved_minor=reserved_minor+v_amount,updated_at=now() WHERE user_id=h.user_id AND currency_code=h.currency_code AND fund_type=b.fund_type;
INSERT INTO public.ravdic_hold_fund_allocations(hold_id,user_id,currency_code,fund_type,amount_minor)
VALUES(h.hold_id,h.user_id,h.currency_code,b.fund_type,v_amount);
v_remaining:=v_remaining-v_amount;
END IF;
END LOOP;
IF v_remaining<>0 THEN
RAISE EXCEPTION 'Insufficient available funds' USING ERRCODE='22023';
END IF;
PERFORM public.ravdic_write_audit_event(NULL,'finance.hold_fund_allocation','wallet_hold',h.hold_id::text,'success',jsonb_build_object('amount_minor',h.amount_minor));
RETURN true;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_allocate_ledger_funds(p_ledger_entry_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE l public.ravdic_wallet_ledger%ROWTYPE;
DECLARE b public.ravdic_wallet_fund_balances%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE v_existing numeric;
DECLARE v_remaining numeric;
DECLARE v_amount bigint;
DECLARE v_balance numeric;
DECLARE v_reserved numeric;
BEGIN
SELECT * INTO l FROM public.ravdic_wallet_ledger WHERE entry_id=p_ledger_entry_id;
IF NOT FOUND THEN
RAISE EXCEPTION 'Ledger entry unavailable' USING ERRCODE='22023';
END IF;
PERFORM public.ravdic_initialize_wallet_funds(l.user_id,l.currency_code);
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=l.user_id AND currency_code=l.currency_code FOR UPDATE;
SELECT COALESCE(sum(amount_minor),0) INTO v_existing FROM public.ravdic_wallet_fund_entries WHERE ledger_entry_id=p_ledger_entry_id;
IF v_existing=l.amount_minor THEN
RETURN false;
END IF;
IF v_existing<>0 THEN
RAISE EXCEPTION 'Incomplete allocation requires reconciliation' USING ERRCODE='22023';
END IF;
SELECT COALESCE(sum(balance_minor),0),COALESCE(sum(reserved_minor),0) INTO v_balance,v_reserved FROM public.ravdic_wallet_fund_balances WHERE user_id=l.user_id AND currency_code=l.currency_code;
IF v_balance<>l.balance_before_minor OR w.balance_minor<>l.balance_after_minor OR v_reserved<>w.reserved_minor THEN
RAISE EXCEPTION 'Wallet requires fund reconciliation' USING ERRCODE='22023';
END IF;
IF l.operation_type='deposit' THEN
PERFORM public.ravdic_apply_fund_entry(l.entry_id,'cash',l.amount_minor);
ELSIF l.operation_type='adjustment' AND l.amount_minor>0 THEN
PERFORM public.ravdic_apply_fund_entry(l.entry_id,'bonus',l.amount_minor);
ELSIF l.operation_type='adjustment' AND l.amount_minor<0 THEN
PERFORM public.ravdic_apply_fund_entry(l.entry_id,'bonus',l.amount_minor);
ELSIF l.operation_type='charge' THEN
v_remaining:=-l.amount_minor::numeric;
FOR b IN SELECT f.* FROM public.ravdic_wallet_fund_balances f JOIN public.ravdic_fund_types t USING(fund_type) WHERE f.user_id=l.user_id AND f.currency_code=l.currency_code ORDER BY t.spending_priority FOR UPDATE OF f LOOP
EXIT WHEN v_remaining=0;
v_amount:=least(v_remaining,b.balance_minor-b.reserved_minor)::bigint;
IF v_amount>0 THEN
PERFORM public.ravdic_apply_fund_entry(l.entry_id,b.fund_type,-v_amount);
v_remaining:=v_remaining-v_amount;
END IF;
END LOOP;
IF v_remaining<>0 THEN
RAISE EXCEPTION 'Insufficient allocated funds' USING ERRCODE='22023';
END IF;
ELSE
RAISE EXCEPTION 'Unsupported allocation operation' USING ERRCODE='22023';
END IF;
SELECT COALESCE(sum(amount_minor),0) INTO v_existing FROM public.ravdic_wallet_fund_entries WHERE ledger_entry_id=p_ledger_entry_id;
IF v_existing<>l.amount_minor THEN
RAISE EXCEPTION 'Allocation mismatch' USING ERRCODE='22023';
END IF;
SELECT COALESCE(sum(balance_minor),0) INTO v_balance FROM public.ravdic_wallet_fund_balances WHERE user_id=l.user_id AND currency_code=l.currency_code;
IF v_balance<>w.balance_minor THEN
RAISE EXCEPTION 'Fund balance mismatch' USING ERRCODE='22023';
END IF;
PERFORM public.ravdic_write_audit_event(NULL,'finance.fund_allocation','wallet_ledger',l.entry_id::text,'success',jsonb_build_object('amount_minor',l.amount_minor,'operation_type',l.operation_type));
RETURN true;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_apply_fund_entry(p_ledger_entry_id uuid, p_fund_type text, p_amount_minor bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE l public.ravdic_wallet_ledger%ROWTYPE;
DECLARE b public.ravdic_wallet_fund_balances%ROWTYPE;
DECLARE e public.ravdic_wallet_fund_entries%ROWTYPE;
DECLARE v_total numeric;
DECLARE v_after numeric;
DECLARE v_id uuid;
BEGIN
IF p_ledger_entry_id IS NULL OR p_fund_type IS NULL OR p_amount_minor IS NULL OR p_amount_minor=0 THEN
RAISE EXCEPTION 'Invalid fund entry' USING ERRCODE='22023';
END IF;
SELECT * INTO l FROM public.ravdic_wallet_ledger WHERE entry_id=p_ledger_entry_id;
IF NOT FOUND OR sign(l.amount_minor)<>sign(p_amount_minor) THEN
RAISE EXCEPTION 'Ledger mismatch' USING ERRCODE='22023';
END IF;
PERFORM public.ravdic_initialize_wallet_funds(l.user_id,l.currency_code);
SELECT * INTO e FROM public.ravdic_wallet_fund_entries WHERE ledger_entry_id=p_ledger_entry_id AND fund_type=p_fund_type;
IF FOUND THEN
IF e.amount_minor<>p_amount_minor OR e.user_id<>l.user_id OR e.currency_code<>l.currency_code THEN
RAISE EXCEPTION 'Fund entry conflict' USING ERRCODE='22023';
END IF;
RETURN e.fund_entry_id;
END IF;
IF l.operation_type='deposit' THEN
IF p_fund_type<>'cash' OR NOT EXISTS(SELECT 1 FROM public.ravdic_payments WHERE credited_entry_id=l.entry_id AND user_id=l.user_id AND currency_code=l.currency_code AND amount_minor=l.amount_minor AND status='succeeded') THEN
RAISE EXCEPTION 'Unconfirmed cash origin' USING ERRCODE='22023';
END IF;
ELSIF l.operation_type='adjustment' AND l.amount_minor>0 THEN
IF p_fund_type<>'bonus' OR NOT EXISTS(SELECT 1 FROM public.ravdic_wallet_adjustments WHERE ledger_entry_id=l.entry_id AND user_id=l.user_id AND currency_code=l.currency_code AND amount_minor=l.amount_minor) THEN
RAISE EXCEPTION 'Invalid bonus origin' USING ERRCODE='22023';
END IF;
ELSIF l.operation_type='adjustment' AND l.amount_minor<0 THEN
IF p_fund_type<>'bonus' OR NOT EXISTS(SELECT 1 FROM public.ravdic_wallet_adjustments WHERE ledger_entry_id=l.entry_id AND user_id=l.user_id AND currency_code=l.currency_code AND amount_minor=l.amount_minor) THEN
RAISE EXCEPTION 'Invalid bonus correction' USING ERRCODE='22023';
END IF;
ELSIF l.operation_type='charge' THEN
IF EXISTS(SELECT 1 FROM public.ravdic_wallet_holds WHERE ledger_entry_id=l.entry_id) THEN
RAISE EXCEPTION 'Reserved charge requires allocation' USING ERRCODE='22023';
END IF;
ELSE
RAISE EXCEPTION 'Unsupported fund operation' USING ERRCODE='22023';
END IF;
SELECT COALESCE(sum(amount_minor),0) INTO v_total FROM public.ravdic_wallet_fund_entries WHERE ledger_entry_id=p_ledger_entry_id;
IF abs(v_total+p_amount_minor::numeric)>abs(l.amount_minor::numeric) THEN
RAISE EXCEPTION 'Fund allocation exceeds ledger amount' USING ERRCODE='22023';
END IF;
SELECT * INTO b FROM public.ravdic_wallet_fund_balances WHERE user_id=l.user_id AND currency_code=l.currency_code AND fund_type=p_fund_type FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Fund balance unavailable' USING ERRCODE='22023';
END IF;
v_after:=b.balance_minor::numeric+p_amount_minor;
IF v_after<b.reserved_minor OR v_after>9223372036854775807::numeric THEN
RAISE EXCEPTION 'Insufficient fund balance or overflow' USING ERRCODE='22023';
END IF;
UPDATE public.ravdic_wallet_fund_balances SET balance_minor=v_after::bigint,updated_at=now() WHERE user_id=l.user_id AND currency_code=l.currency_code AND fund_type=p_fund_type;
INSERT INTO public.ravdic_wallet_fund_entries(ledger_entry_id,user_id,currency_code,fund_type,amount_minor,balance_before_minor,balance_after_minor)
VALUES(l.entry_id,l.user_id,l.currency_code,p_fund_type,p_amount_minor,b.balance_minor,v_after::bigint) RETURNING fund_entry_id INTO v_id;
RETURN v_id;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_begin_usage_execution(p_request_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_usage_requests%ROWTYPE;
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE s public.ravdic_billing_services%ROWTYPE;
BEGIN
SELECT * INTO r FROM public.ravdic_usage_requests WHERE request_id=p_request_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Usage request unavailable' USING ERRCODE='22023'; END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_usage_executions WHERE request_id=p_request_id) THEN RETURN false; END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_usage_closures WHERE request_id=p_request_id) THEN RAISE EXCEPTION 'Usage already closed' USING ERRCODE='22023'; END IF;
SELECT * INTO s FROM public.ravdic_billing_services WHERE service_id=r.service_id FOR SHARE;
IF NOT FOUND OR NOT s.is_enabled THEN RAISE EXCEPTION 'Service unavailable' USING ERRCODE='22023'; END IF;
IF NOT public.ravdic_user_has_product_access(r.user_id,s.product_key) THEN RAISE EXCEPTION 'Product access denied' USING ERRCODE='42501'; END IF;
SELECT wh.* INTO h FROM public.ravdic_usage_reservations ur JOIN public.ravdic_wallet_holds wh ON wh.hold_id=ur.hold_id WHERE ur.request_id=p_request_id FOR UPDATE OF wh;
IF NOT FOUND OR h.status<>'active' OR h.expires_at<=clock_timestamp() OR h.user_id<>r.user_id OR h.currency_code<>r.currency_code OR h.product_key<>s.product_key THEN RAISE EXCEPTION 'Usage reservation unavailable' USING ERRCODE='22023'; END IF;
PERFORM 1 FROM public.ravdic_wallets WHERE user_id=r.user_id AND currency_code=r.currency_code FOR UPDATE;
IF public.ravdic_check_wallet_restriction(r.user_id,r.currency_code,'spending') THEN RAISE EXCEPTION 'Spending restricted' USING ERRCODE='42501'; END IF;
INSERT INTO public.ravdic_usage_executions(request_id) VALUES(p_request_id);
PERFORM public.ravdic_write_audit_event(NULL,'finance.usage_execution','usage_request',p_request_id::text,'success','{}'::jsonb);
RETURN true;
END;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_cancel_usage_request(p_request_id uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_usage_requests%ROWTYPE;
DECLARE c public.ravdic_usage_closures%ROWTYPE;
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE v_hold uuid;
BEGIN
IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 OR length(p_reason)>500 THEN
RAISE EXCEPTION 'Cancellation reason required' USING ERRCODE='22023';
END IF;
SELECT * INTO r FROM public.ravdic_usage_requests WHERE request_id=p_request_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Usage request unavailable' USING ERRCODE='22023';
END IF;
SELECT * INTO c FROM public.ravdic_usage_closures WHERE request_id=p_request_id;
IF FOUND THEN
IF c.status='cancelled' AND c.reason=p_reason THEN RETURN false; END IF;
RAISE EXCEPTION 'Usage closure conflict' USING ERRCODE='22023';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_usage_executions WHERE request_id=p_request_id) OR EXISTS(SELECT 1 FROM public.ravdic_usage_items WHERE request_id=p_request_id AND quantity>0) THEN
RAISE EXCEPTION 'Consumed usage requires settlement or review' USING ERRCODE='22023';
END IF;
SELECT hold_id INTO v_hold FROM public.ravdic_usage_reservations WHERE request_id=p_request_id;
IF FOUND THEN
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE hold_id=v_hold FOR UPDATE;
IF h.status='active' THEN
PERFORM public.ravdic_release_wallet_funds_hold(v_hold);
ELSIF h.status NOT IN('released','expired') THEN
RAISE EXCEPTION 'Usage reserve already captured' USING ERRCODE='22023';
END IF;
END IF;
INSERT INTO public.ravdic_usage_closures(request_id,status,cost_atoms,markup_atoms,reason)
VALUES(p_request_id,'cancelled',0,0,p_reason);
PERFORM public.ravdic_write_audit_event(NULL,'finance.usage_cancel','usage_request',p_request_id::text,'success',jsonb_build_object('reason',p_reason));
RETURN true;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_capture_wallet_funds_hold(p_hold_id uuid, p_amount_minor bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE a record;
DECLARE b public.ravdic_wallet_fund_balances%ROWTYPE;
DECLARE v_total numeric;
DECLARE v_balance numeric;
DECLARE v_reserved numeric;
DECLARE v_remaining bigint;
DECLARE v_amount bigint;
DECLARE v_entry uuid;
BEGIN
IF p_amount_minor IS NULL OR p_amount_minor<=0 THEN
RAISE EXCEPTION 'Invalid capture amount' USING ERRCODE='22023';
END IF;
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE hold_id=p_hold_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Hold unavailable' USING ERRCODE='22023';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=h.user_id AND currency_code=h.currency_code FOR UPDATE;
IF h.status='captured' THEN
IF h.captured_minor<>p_amount_minor THEN
RAISE EXCEPTION 'Capture amount conflict' USING ERRCODE='22023';
END IF;
IF NOT EXISTS(SELECT 1 FROM public.ravdic_reconcile_fund_entries() WHERE ledger_entry_id=h.ledger_entry_id AND amount_correct AND identity_correct) THEN
RAISE EXCEPTION 'Capture requires reconciliation' USING ERRCODE='22023';
END IF;
RETURN false;
END IF;
IF h.status<>'active' OR (h.expires_at<=clock_timestamp() AND NOT public.ravdic_hold_has_consumed_usage(h.hold_id)) OR p_amount_minor>h.amount_minor THEN
RAISE EXCEPTION 'Hold not eligible for capture' USING ERRCODE='22023';
END IF;
SELECT COALESCE(sum(amount_minor),0) INTO v_total FROM public.ravdic_hold_fund_allocations WHERE hold_id=p_hold_id;
IF v_total<>h.amount_minor THEN
RAISE EXCEPTION 'Hold allocation mismatch' USING ERRCODE='22023';
END IF;
SELECT COALESCE(sum(balance_minor),0),COALESCE(sum(reserved_minor),0) INTO v_balance,v_reserved FROM public.ravdic_wallet_fund_balances WHERE user_id=h.user_id AND currency_code=h.currency_code;
IF v_balance<>w.balance_minor OR v_reserved<>w.reserved_minor THEN
RAISE EXCEPTION 'Wallet fund mismatch' USING ERRCODE='22023';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_reconcile_fund_reserves() r WHERE r.user_id=h.user_id AND r.currency_code=h.currency_code AND NOT r.reserve_correct) THEN
RAISE EXCEPTION 'Fund reserves require reconciliation' USING ERRCODE='22023';
END IF;
IF NOT public.ravdic_capture_wallet_hold(p_hold_id,p_amount_minor) THEN
RAISE EXCEPTION 'Capture failed' USING ERRCODE='22023';
END IF;
SELECT ledger_entry_id INTO v_entry FROM public.ravdic_wallet_holds WHERE hold_id=p_hold_id;
IF v_entry IS NULL THEN
RAISE EXCEPTION 'Capture ledger unavailable' USING ERRCODE='22023';
END IF;
v_remaining:=p_amount_minor;
FOR a IN SELECT x.* FROM public.ravdic_hold_fund_allocations x JOIN public.ravdic_fund_types t USING(fund_type) WHERE x.hold_id=p_hold_id ORDER BY t.spending_priority LOOP
IF a.user_id<>h.user_id OR a.currency_code<>h.currency_code THEN
RAISE EXCEPTION 'Hold allocation identity mismatch' USING ERRCODE='22023';
END IF;
SELECT * INTO b FROM public.ravdic_wallet_fund_balances WHERE user_id=a.user_id AND currency_code=a.currency_code AND fund_type=a.fund_type FOR UPDATE;
IF NOT FOUND OR b.reserved_minor<a.amount_minor THEN
RAISE EXCEPTION 'Fund reserve unavailable' USING ERRCODE='22023';
END IF;
v_amount:=least(v_remaining,a.amount_minor);
UPDATE public.ravdic_wallet_fund_balances SET balance_minor=balance_minor-v_amount,reserved_minor=reserved_minor-a.amount_minor,updated_at=now()
WHERE user_id=a.user_id AND currency_code=a.currency_code AND fund_type=a.fund_type;
IF v_amount>0 THEN
INSERT INTO public.ravdic_wallet_fund_entries(ledger_entry_id,user_id,currency_code,fund_type,amount_minor,balance_before_minor,balance_after_minor)
VALUES(v_entry,a.user_id,a.currency_code,a.fund_type,-v_amount,b.balance_minor,b.balance_minor-v_amount);
END IF;
v_remaining:=v_remaining-v_amount;
END LOOP;
IF v_remaining<>0 THEN
RAISE EXCEPTION 'Capture allocation incomplete' USING ERRCODE='22023';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_reconcile_wallet_funds() r WHERE r.user_id=h.user_id AND r.currency_code=h.currency_code AND (NOT r.balance_correct OR NOT r.reserve_correct)) THEN
RAISE EXCEPTION 'Capture reconciliation failed' USING ERRCODE='22023';
END IF;
IF NOT EXISTS(SELECT 1 FROM public.ravdic_reconcile_fund_entries() WHERE ledger_entry_id=v_entry AND amount_correct AND identity_correct) THEN
RAISE EXCEPTION 'Capture ledger mismatch' USING ERRCODE='22023';
END IF;
PERFORM public.ravdic_write_audit_event(NULL,'finance.hold_fund_capture','wallet_hold',p_hold_id::text,'success',jsonb_build_object('captured_minor',p_amount_minor,'released_minor',h.amount_minor-p_amount_minor));
RETURN true;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_check_wallet_restriction(p_user_id uuid, p_currency_code text, p_operation text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
IF p_user_id IS NULL OR p_currency_code IS NULL OR p_operation IS NULL OR p_operation NOT IN('spending','deposits') THEN
RAISE EXCEPTION 'Invalid restriction check' USING ERRCODE='22023';
END IF;
RETURN EXISTS(SELECT 1 FROM public.ravdic_wallet_restrictions r WHERE r.user_id=p_user_id AND r.currency_code=p_currency_code AND r.is_active AND r.restriction_type IN(p_operation,'all')) OR (p_operation='spending' AND EXISTS(SELECT 1 FROM public.ravdic_wallet_debts d WHERE d.user_id=p_user_id AND d.currency_code=p_currency_code AND d.status='outstanding'));
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_complete_usage_request(p_request_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_usage_requests%ROWTYPE;
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE c record;
DECLARE v_hold uuid;
DECLARE v_factor numeric;
DECLARE v_before numeric;
DECLARE v_after numeric;
DECLARE v_charge numeric;
DECLARE v_amount bigint;
DECLARE v_ledger uuid; DECLARE v_compensation numeric:=0;
BEGIN
SELECT * INTO r FROM public.ravdic_usage_requests WHERE request_id=p_request_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Usage request unavailable' USING ERRCODE='22023';
END IF;
SELECT amount_minor INTO v_amount FROM public.ravdic_usage_settlements WHERE request_id=p_request_id;
IF FOUND THEN RETURN v_amount; END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_usage_closures WHERE request_id=p_request_id) THEN
RAISE EXCEPTION 'Usage already closed' USING ERRCODE='22023';
END IF;
SELECT hold_id INTO v_hold FROM public.ravdic_usage_reservations WHERE request_id=p_request_id;
IF NOT FOUND THEN
RAISE EXCEPTION 'Usage reservation required' USING ERRCODE='22023';
END IF;
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE hold_id=v_hold FOR UPDATE;
IF NOT FOUND OR h.status<>'active' OR (h.expires_at<=clock_timestamp() AND NOT public.ravdic_hold_has_consumed_usage(h.hold_id)) OR h.user_id<>r.user_id OR h.currency_code<>r.currency_code THEN
RAISE EXCEPTION 'Usage reservation unavailable' USING ERRCODE='22023';
END IF;
PERFORM 1 FROM public.ravdic_wallets WHERE user_id=r.user_id AND currency_code=r.currency_code FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='22023';
END IF;

IF EXISTS(SELECT 1 FROM public.ravdic_usage_request_prices p WHERE p.request_id=p_request_id AND NOT EXISTS(SELECT 1 FROM public.ravdic_usage_items u WHERE u.request_id=p.request_id AND u.unit_key=p.unit_key)) THEN
RAISE EXCEPTION 'Usage report incomplete' USING ERRCODE='22023';
END IF;
SELECT * INTO c FROM public.ravdic_get_usage_totals(p_request_id);
IF c.item_count=0 THEN
RAISE EXCEPTION 'Usage report required' USING ERRCODE='22023';
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_reconcile_usage_items() x WHERE x.request_id=p_request_id AND NOT x.calculation_correct) THEN
RAISE EXCEPTION 'Usage calculation invalid' USING ERRCODE='22023';
END IF;
v_factor:=public.ravdic_minor_factor_atoms(r.currency_code);
INSERT INTO public.ravdic_billing_accumulators(user_id,currency_code) VALUES(r.user_id,r.currency_code) ON CONFLICT DO NOTHING;
SELECT remainder_atoms INTO v_before FROM public.ravdic_billing_accumulators WHERE user_id=r.user_id AND currency_code=r.currency_code FOR UPDATE;
IF v_before>=v_factor THEN
RAISE EXCEPTION 'Billing remainder invalid' USING ERRCODE='22023';
END IF;
v_charge:=div(v_before+c.total_atoms,v_factor);
v_after:=mod(v_before+c.total_atoms,v_factor);
IF v_charge>h.amount_minor::numeric AND EXISTS(SELECT 1 FROM public.ravdic_usage_resolutions WHERE request_id=p_request_id) THEN
v_compensation:=c.total_atoms-h.amount_minor::numeric*v_factor+v_before-v_after;
v_charge:=h.amount_minor;
END IF;
IF v_charge>h.amount_minor::numeric OR v_charge>9223372036854775807::numeric THEN
RAISE EXCEPTION 'Usage exceeds reservation' USING ERRCODE='22023';
END IF;
v_amount:=v_charge::bigint;
IF (c.total_atoms>0 OR v_amount>0) AND public.ravdic_check_wallet_restriction(r.user_id,r.currency_code,'spending') THEN
RAISE EXCEPTION 'Spending restricted' USING ERRCODE='42501';
END IF;
IF v_amount>0 THEN

IF NOT public.ravdic_capture_wallet_funds_hold(v_hold,v_amount) THEN
RAISE EXCEPTION 'Usage capture failed' USING ERRCODE='22023';
END IF;
SELECT ledger_entry_id INTO v_ledger FROM public.ravdic_wallet_holds WHERE hold_id=v_hold;
ELSE
IF NOT public.ravdic_release_wallet_funds_hold(v_hold) THEN
RAISE EXCEPTION 'Usage reserve release failed' USING ERRCODE='22023';
END IF;
END IF;
INSERT INTO public.ravdic_usage_closures(request_id,status,cost_atoms,markup_atoms)
VALUES(p_request_id,'completed',c.cost_atoms,c.markup_atoms);
INSERT INTO public.ravdic_usage_settlements(request_id,user_id,currency_code,hold_id,ledger_entry_id,amount_minor,minor_factor_atoms,usage_atoms,remainder_before_atoms,remainder_after_atoms,compensation_atoms)
VALUES(p_request_id,r.user_id,r.currency_code,v_hold,v_ledger,v_amount,v_factor,c.total_atoms,v_before,v_after,v_compensation);
UPDATE public.ravdic_billing_accumulators SET remainder_atoms=v_after,updated_at=now() WHERE user_id=r.user_id AND currency_code=r.currency_code;
PERFORM public.ravdic_write_audit_event(NULL,'finance.usage_settlement','usage_request',p_request_id::text,'success',jsonb_build_object('amount_minor',v_amount,'currency_code',r.currency_code));
RETURN v_amount;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_create_usage_request(p_user_id uuid, p_service_id uuid, p_currency_code text, p_idempotency_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_usage_requests%ROWTYPE;
DECLARE s public.ravdic_billing_services%ROWTYPE;
DECLARE v_id uuid;
DECLARE v_at timestamptz;
DECLARE v_count integer;
BEGIN
IF p_user_id IS NULL OR p_service_id IS NULL OR p_currency_code IS NULL OR p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 1 AND 255 OR btrim(p_idempotency_key)<>p_idempotency_key THEN
RAISE EXCEPTION 'Invalid usage request' USING ERRCODE='22023';
END IF;
PERFORM pg_advisory_xact_lock(hashtextextended('usage-request:'||p_idempotency_key,0));
SELECT * INTO r FROM public.ravdic_usage_requests WHERE idempotency_key=p_idempotency_key;
IF FOUND THEN
IF r.user_id<>p_user_id OR r.service_id<>p_service_id OR r.currency_code<>p_currency_code THEN
RAISE EXCEPTION 'Usage request identity conflict' USING ERRCODE='22023';
END IF;
RETURN r.request_id;
END IF;
IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN
RAISE EXCEPTION 'User unavailable' USING ERRCODE='22023';
END IF;
SELECT * INTO s FROM public.ravdic_billing_services WHERE service_id=p_service_id FOR SHARE;
IF NOT FOUND OR NOT s.is_enabled THEN
RAISE EXCEPTION 'Billing service unavailable' USING ERRCODE='22023';
END IF;
IF NOT EXISTS(SELECT 1 FROM public.ravdic_products WHERE product_key=s.product_key AND status<>'archived') THEN
RAISE EXCEPTION 'Product unavailable' USING ERRCODE='22023';
END IF;
IF NOT EXISTS(SELECT 1 FROM public.ravdic_currencies WHERE currency_code=p_currency_code AND is_enabled AND spending_enabled) THEN
RAISE EXCEPTION 'Billing currency unavailable' USING ERRCODE='22023';
END IF;
IF public.ravdic_check_wallet_restriction(p_user_id,p_currency_code,'spending') THEN
RAISE EXCEPTION 'Spending restricted' USING ERRCODE='42501';
END IF;
IF NOT public.ravdic_user_has_product_access(p_user_id,s.product_key) THEN RAISE EXCEPTION 'Product access denied' USING ERRCODE='42501'; END IF; v_at:=clock_timestamp();
INSERT INTO public.ravdic_usage_requests(user_id,service_id,currency_code,idempotency_key,pricing_at)
VALUES(p_user_id,p_service_id,p_currency_code,p_idempotency_key,v_at)
RETURNING request_id INTO v_id;
INSERT INTO public.ravdic_usage_request_prices(request_id,unit_key,price_id)
SELECT DISTINCT ON(p.unit_key) v_id,p.unit_key,p.price_id
FROM public.ravdic_service_prices p
WHERE p.service_id=p_service_id AND p.currency_code=p_currency_code AND p.effective_from<=v_at
ORDER BY p.unit_key,p.effective_from DESC;
GET DIAGNOSTICS v_count=ROW_COUNT;
IF v_count=0 THEN
RAISE EXCEPTION 'No applicable prices' USING ERRCODE='22023';
END IF;
PERFORM public.ravdic_write_audit_event(p_user_id,'finance.usage_request_create','usage_request',v_id::text,'success',jsonb_build_object('service_id',p_service_id,'currency_code',p_currency_code,'price_count',v_count));
RETURN v_id;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_create_wallet(p_user_id uuid, p_currency_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 DECLARE n bigint;
 BEGIN
  IF p_user_id IS NULL OR p_currency_code IS NULL THEN
   RAISE EXCEPTION 'Invalid parameters' USING ERRCODE='22023'; END IF;
    IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN
     RAISE EXCEPTION 'Unknown user' USING ERRCODE='22023'; END IF;
      PERFORM 1 FROM public.ravdic_currencies
       WHERE currency_code=p_currency_code AND is_enabled FOR SHARE;
        IF NOT FOUND THEN
         RAISE EXCEPTION 'Currency unavailable' USING ERRCODE='22023'; END IF;
          INSERT INTO public.ravdic_wallets(user_id,currency_code)
           VALUES(p_user_id,p_currency_code) ON CONFLICT DO NOTHING;
            GET DIAGNOSTICS n=ROW_COUNT;
             IF n=1 THEN PERFORM public.ravdic_write_audit_event(
              NULL,'finance.wallet_create','user',p_user_id::text,'success',
               jsonb_build_object('currency_code',p_currency_code)); END IF;
                RETURN n=1;
                END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_guard_ledger_spending()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
IF NEW.operation_type='charge' THEN
PERFORM 1 FROM public.ravdic_wallets WHERE user_id=NEW.user_id AND currency_code=NEW.currency_code FOR UPDATE;
IF public.ravdic_check_wallet_restriction(NEW.user_id,NEW.currency_code,'spending') THEN
RAISE EXCEPTION 'Wallet spending restricted' USING ERRCODE='42501';
END IF;
END IF;
RETURN NEW;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_guard_wallet_spending()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
IF NEW.reserved_minor>OLD.reserved_minor THEN
IF public.ravdic_check_wallet_restriction(NEW.user_id,NEW.currency_code,'spending') THEN
RAISE EXCEPTION 'Wallet spending restricted' USING ERRCODE='42501';
END IF;
END IF;
RETURN NEW;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_initialize_wallet_funds(p_user_id uuid, p_currency_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE v_count integer;
BEGIN
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=p_user_id AND currency_code=p_currency_code FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='22023';
END IF;
INSERT INTO public.ravdic_wallet_fund_balances(user_id,currency_code,fund_type)
SELECT p_user_id,p_currency_code,fund_type FROM public.ravdic_fund_types
ON CONFLICT(user_id,currency_code,fund_type) DO NOTHING;
GET DIAGNOSTICS v_count=ROW_COUNT;
RETURN v_count>0;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_lock_restricted_wallet()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
IF TG_OP='UPDATE' THEN
IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.currency_code IS DISTINCT FROM OLD.currency_code THEN
RAISE EXCEPTION 'Wallet identity immutable' USING ERRCODE='42501';
END IF;
END IF;
PERFORM 1 FROM public.ravdic_wallets WHERE user_id=NEW.user_id AND currency_code=NEW.currency_code FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='22023';
END IF;
RETURN NEW;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_protect_wallet_ledger()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
                          BEGIN
                           RAISE EXCEPTION 'Financial ledger is append-only' USING ERRCODE='42501';
                           END;
                           $function$;
CREATE OR REPLACE FUNCTION public.ravdic_release_wallet_funds_hold(p_hold_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE a public.ravdic_hold_fund_allocations%ROWTYPE;
DECLARE v_total numeric;
DECLARE v_changed boolean;
BEGIN
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE hold_id=p_hold_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Hold unavailable' USING ERRCODE='22023';
END IF;
IF h.status IN('released','expired') THEN RETURN false; END IF;
IF h.status<>'active' THEN
RAISE EXCEPTION 'Hold cannot be released' USING ERRCODE='22023';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=h.user_id AND currency_code=h.currency_code FOR UPDATE;
SELECT COALESCE(sum(amount_minor),0) INTO v_total FROM public.ravdic_hold_fund_allocations WHERE hold_id=p_hold_id;
IF v_total<>h.amount_minor THEN
RAISE EXCEPTION 'Hold allocation mismatch' USING ERRCODE='22023';
END IF;
FOR a IN SELECT * FROM public.ravdic_hold_fund_allocations WHERE hold_id=p_hold_id ORDER BY fund_type LOOP
IF a.user_id<>h.user_id OR a.currency_code<>h.currency_code THEN
RAISE EXCEPTION 'Hold allocation identity mismatch' USING ERRCODE='22023';
END IF;
UPDATE public.ravdic_wallet_fund_balances SET reserved_minor=reserved_minor-a.amount_minor,updated_at=now()
WHERE user_id=a.user_id AND currency_code=a.currency_code AND fund_type=a.fund_type AND reserved_minor>=a.amount_minor;
IF NOT FOUND THEN
RAISE EXCEPTION 'Fund reserve unavailable' USING ERRCODE='22023';
END IF;
END LOOP;
v_changed:=public.ravdic_release_wallet_hold(p_hold_id);
IF NOT v_changed THEN
RAISE EXCEPTION 'Hold release mismatch' USING ERRCODE='22023';
END IF;
PERFORM public.ravdic_write_audit_event(NULL,'finance.hold_fund_release','wallet_hold',p_hold_id::text,'success',jsonb_build_object('amount_minor',h.amount_minor));
RETURN true;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reserve_usage_request(p_request_id uuid, p_amount_minor bigint, p_expires_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.ravdic_usage_requests%ROWTYPE;
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE v_hold uuid;
DECLARE v_product text;
BEGIN
IF p_amount_minor IS NULL OR p_amount_minor<=0 OR p_expires_at IS NULL THEN
RAISE EXCEPTION 'Invalid usage reserve' USING ERRCODE='22023';
END IF;
SELECT * INTO r FROM public.ravdic_usage_requests WHERE request_id=p_request_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Usage request unavailable' USING ERRCODE='22023';
END IF;
SELECT hold_id INTO v_hold FROM public.ravdic_usage_reservations WHERE request_id=p_request_id;
IF FOUND THEN
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE hold_id=v_hold;
IF h.amount_minor<>p_amount_minor OR h.expires_at<>p_expires_at THEN
RAISE EXCEPTION 'Usage reserve conflict' USING ERRCODE='22023';
END IF;
RETURN v_hold;
END IF;
IF EXISTS(SELECT 1 FROM public.ravdic_usage_closures WHERE request_id=p_request_id) OR EXISTS(SELECT 1 FROM public.ravdic_usage_items WHERE request_id=p_request_id) THEN
RAISE EXCEPTION 'Usage already started or closed' USING ERRCODE='22023';
END IF;
SELECT product_key INTO v_product FROM public.ravdic_billing_services WHERE service_id=r.service_id;
IF NOT public.ravdic_user_has_product_access(r.user_id,v_product) THEN RAISE EXCEPTION 'Product access denied' USING ERRCODE='42501'; END IF;
IF NOT EXISTS(SELECT 1 FROM public.ravdic_billing_services WHERE service_id=r.service_id AND is_enabled) THEN RAISE EXCEPTION 'Service unavailable' USING ERRCODE='22023'; END IF;
v_hold:=public.ravdic_reserve_wallet_funds(r.user_id,r.currency_code,p_amount_minor,v_product,'usage:'||p_request_id::text,p_expires_at,'Usage reservation');
INSERT INTO public.ravdic_usage_reservations(request_id,hold_id) VALUES(p_request_id,v_hold);
RETURN v_hold;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reserve_wallet_funds(p_user_id uuid, p_currency_code text, p_amount_minor bigint, p_product_key text, p_idempotency_key text, p_expires_at timestamp with time zone, p_description text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_id uuid;
BEGIN
v_id:=public.ravdic_reserve_wallet(p_user_id,p_currency_code,p_amount_minor,p_product_key,p_idempotency_key,p_expires_at,p_description);
PERFORM public.ravdic_allocate_hold_funds(v_id);
RETURN v_id;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_user_has_product_access(p_user_id uuid, p_product_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT p_user_id IS NOT NULL
AND EXISTS(SELECT 1 FROM public.ravdic_user_roles ur JOIN public.ravdic_role_permissions rp ON rp.role_key=ur.role_key WHERE ur.user_id=p_user_id AND rp.permission_key='products.use')
AND EXISTS(SELECT 1 FROM public.ravdic_user_products up JOIN public.ravdic_products p ON p.product_key=up.product_key WHERE up.user_id=p_user_id AND up.product_key=p_product_key AND up.access_status IN('active','early_access') AND (up.expires_at IS NULL OR up.expires_at>statement_timestamp()) AND p.status<>'archived');
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_adjust_wallet(p_user_id uuid, p_currency_code text, p_amount_minor bigint, p_idempotency_key text, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a uuid:=auth.uid();
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE r public.ravdic_wallet_adjustments%ROWTYPE;
DECLARE v_entry uuid;
DECLARE v_id uuid;
DECLARE v_balance numeric;
BEGIN
IF a IS NULL OR NOT public.ravdic_has_permission('finance.adjustments_manage') THEN
RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501';
END IF;
IF p_user_id IS NULL OR p_currency_code IS NULL OR p_amount_minor IS NULL OR p_amount_minor=0 OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 1 AND 244 OR p_idempotency_key<>trim(p_idempotency_key) OR p_reason IS NULL OR char_length(trim(p_reason)) NOT BETWEEN 1 AND 500 OR char_length(p_reason)>500 THEN
RAISE EXCEPTION 'Invalid adjustment parameters' USING ERRCODE='22023';
END IF;
IF a=p_user_id THEN RAISE EXCEPTION 'Self adjustment forbidden' USING ERRCODE='42501'; END IF;
PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('adjustment:'||p_idempotency_key,0));
SELECT * INTO r FROM public.ravdic_wallet_adjustments WHERE idempotency_key=p_idempotency_key;
IF FOUND THEN
IF r.user_id=p_user_id AND r.currency_code=p_currency_code AND r.amount_minor=p_amount_minor AND r.actor_user_id=a AND r.reason=p_reason THEN RETURN r.adjustment_id; END IF;
RAISE EXCEPTION 'Adjustment key conflict' USING ERRCODE='22023';
END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=p_user_id AND currency_code=p_currency_code FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='22023'; END IF;
v_balance:=w.balance_minor::numeric+p_amount_minor::numeric;
IF v_balance<w.reserved_minor OR v_balance>9223372036854775807::numeric THEN
RAISE EXCEPTION 'Invalid resulting balance' USING ERRCODE='22023';
END IF;
UPDATE public.ravdic_wallets SET balance_minor=v_balance::bigint,updated_at=now() WHERE user_id=p_user_id AND currency_code=p_currency_code;
INSERT INTO public.ravdic_wallet_ledger(user_id,currency_code,operation_type,amount_minor,balance_before_minor,balance_after_minor,idempotency_key,description)
VALUES(p_user_id,p_currency_code,'adjustment',p_amount_minor,w.balance_minor,v_balance::bigint,'adjustment:'||p_idempotency_key,'Balance adjustment')
RETURNING entry_id INTO v_entry;
INSERT INTO public.ravdic_wallet_adjustments(user_id,currency_code,amount_minor,actor_user_id,ledger_entry_id,idempotency_key,reason)
VALUES(p_user_id,p_currency_code,p_amount_minor,a,v_entry,p_idempotency_key,p_reason)
RETURNING adjustment_id INTO v_id;
PERFORM public.ravdic_write_audit_event(a,'finance.wallet_adjustment','adjustment',v_id::text,'success',jsonb_build_object('user_id',p_user_id,'currency',p_currency_code,'amount_minor',p_amount_minor,'entry_id',v_entry));
PERFORM public.ravdic_allocate_ledger_funds((SELECT ledger_entry_id FROM public.ravdic_wallet_adjustments WHERE adjustment_id=v_id)); RETURN v_id; END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_create_billing_service(p_product_key text, p_service_key text, p_provider_key text, p_model_key text, p_name_ru text, p_name_en text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid:=auth.uid();
DECLARE v_id uuid;
BEGIN
IF v_actor IS NULL OR NOT public.ravdic_has_permission('finance.pricing_manage') THEN
RAISE EXCEPTION 'Pricing permission required' USING ERRCODE='42501';
END IF;
IF p_product_key IS NULL OR p_service_key IS NULL OR p_provider_key IS NULL OR p_model_key IS NULL OR p_name_ru IS NULL OR p_name_en IS NULL THEN
RAISE EXCEPTION 'Invalid service parameters' USING ERRCODE='22023';
END IF;
IF NOT EXISTS(SELECT 1 FROM public.ravdic_products WHERE product_key=p_product_key AND status<>'archived') THEN
RAISE EXCEPTION 'Product unavailable' USING ERRCODE='22023';
END IF;
INSERT INTO public.ravdic_billing_services(product_key,service_key,provider_key,model_key,name_ru,name_en)
VALUES(p_product_key,p_service_key,p_provider_key,p_model_key,p_name_ru,p_name_en)
RETURNING service_id INTO v_id;
PERFORM public.ravdic_write_audit_event(v_actor,'finance.billing_service_create','billing_service',v_id::text,'success',jsonb_build_object('product_key',p_product_key,'service_key',p_service_key));
RETURN v_id;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_credit_wallet(p_user_id uuid, p_currency_code text, p_amount_minor bigint, p_idempotency_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
                  DECLARE b bigint;
                  DECLARE e public.ravdic_wallet_ledger%ROWTYPE;
                  BEGIN
                   IF p_user_id IS NULL OR p_currency_code IS NULL
                    OR p_amount_minor IS NULL OR p_amount_minor<=0
                     OR p_idempotency_key IS NULL
                      OR char_length(trim(p_idempotency_key)) NOT BETWEEN 1 AND 255
                       OR p_idempotency_key<>trim(p_idempotency_key) THEN
                        RAISE EXCEPTION 'Invalid parameters' USING ERRCODE='22023'; END IF;
                         PERFORM pg_catalog.pg_advisory_xact_lock(
                          pg_catalog.hashtextextended(p_idempotency_key,0));
                           SELECT * INTO e FROM public.ravdic_wallet_ledger
                            WHERE idempotency_key=p_idempotency_key;
                             IF FOUND THEN
                              IF e.user_id=p_user_id AND e.currency_code=p_currency_code
                               AND e.amount_minor=p_amount_minor AND e.operation_type='deposit' THEN
                                RETURN false; END IF;
                                 RAISE EXCEPTION 'Operation key conflict' USING ERRCODE='22023';
                                  END IF;
                                   PERFORM 1 FROM public.ravdic_currencies
                                    WHERE currency_code=p_currency_code
                                     AND is_enabled AND deposits_enabled FOR SHARE;
                                      IF NOT FOUND THEN
                                       RAISE EXCEPTION 'Deposits unavailable' USING ERRCODE='22023'; END IF;
                                        PERFORM public.ravdic_create_wallet(p_user_id,p_currency_code);
                                         SELECT balance_minor INTO b FROM public.ravdic_wallets
                                          WHERE user_id=p_user_id AND currency_code=p_currency_code FOR UPDATE;
                                           IF NOT FOUND THEN
                                            RAISE EXCEPTION 'Wallet unavailable'; END IF;
                                             UPDATE public.ravdic_wallets
                                              SET balance_minor=b+p_amount_minor,updated_at=now()
                                               WHERE user_id=p_user_id AND currency_code=p_currency_code;
                                                INSERT INTO public.ravdic_wallet_ledger
                                                 (user_id,currency_code,operation_type,amount_minor,
                                                  balance_before_minor,balance_after_minor,idempotency_key)
                                                   VALUES(p_user_id,p_currency_code,'deposit',p_amount_minor,
                                                    b,b+p_amount_minor,p_idempotency_key);
                                                     RETURN true;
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
CREATE OR REPLACE FUNCTION public.ravdic_publish_service_price(p_service_id uuid, p_currency_code text, p_unit_key text, p_quantity_per_rate bigint, p_cost_calculation bigint, p_markup_calculation bigint, p_effective_from timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid:=auth.uid();
DECLARE v_id uuid;
DECLARE v_version integer;
DECLARE v_last timestamptz;
BEGIN
IF v_actor IS NULL OR NOT public.ravdic_has_permission('finance.pricing_manage') THEN
RAISE EXCEPTION 'Pricing permission required' USING ERRCODE='42501';
END IF;
IF p_service_id IS NULL OR p_currency_code IS NULL OR p_unit_key IS NULL OR p_quantity_per_rate IS NULL OR p_cost_calculation IS NULL OR p_markup_calculation IS NULL OR p_effective_from IS NULL THEN
RAISE EXCEPTION 'Price parameters required' USING ERRCODE='22023';
END IF;
IF p_quantity_per_rate NOT BETWEEN 1 AND 1000000000 OR p_cost_calculation<0 OR p_markup_calculation<0 OR NOT isfinite(p_effective_from) OR p_effective_from<transaction_timestamp() THEN
RAISE EXCEPTION 'Invalid price parameters' USING ERRCODE='22023';
END IF;
PERFORM 1 FROM public.ravdic_billing_services WHERE service_id=p_service_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Billing service unavailable' USING ERRCODE='22023';
END IF;
IF NOT EXISTS(SELECT 1 FROM public.ravdic_currency_precision WHERE currency_code=p_currency_code) OR NOT EXISTS(SELECT 1 FROM public.ravdic_billing_units WHERE unit_key=p_unit_key) THEN
RAISE EXCEPTION 'Currency or billing unit unavailable' USING ERRCODE='22023';
END IF;
SELECT COALESCE(max(version_no),0),max(effective_from) INTO v_version,v_last FROM public.ravdic_service_prices WHERE service_id=p_service_id AND currency_code=p_currency_code AND unit_key=p_unit_key;
IF v_last IS NOT NULL AND p_effective_from<=v_last THEN
RAISE EXCEPTION 'Price version must be chronological' USING ERRCODE='22023';
END IF;
INSERT INTO public.ravdic_service_prices(service_id,currency_code,unit_key,version_no,quantity_per_rate,cost_calculation,markup_calculation,effective_from,created_by)
VALUES(p_service_id,p_currency_code,p_unit_key,v_version+1,p_quantity_per_rate,p_cost_calculation,p_markup_calculation,p_effective_from,v_actor)
RETURNING price_id INTO v_id;
PERFORM public.ravdic_write_audit_event(v_actor,'finance.service_price_publish','service_price',v_id::text,'success',jsonb_build_object('service_id',p_service_id,'currency_code',p_currency_code,'unit_key',p_unit_key,'version',v_version+1));
RETURN v_id;
END;$function$;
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
CREATE OR REPLACE FUNCTION public.ravdic_set_billing_service_enabled(p_service_id uuid, p_enabled boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid:=auth.uid();
DECLARE s public.ravdic_billing_services%ROWTYPE;
BEGIN
IF v_actor IS NULL OR NOT public.ravdic_has_permission('finance.pricing_manage') THEN
RAISE EXCEPTION 'Pricing permission required' USING ERRCODE='42501';
END IF;
IF p_enabled IS NULL THEN
RAISE EXCEPTION 'Service state required' USING ERRCODE='22023';
END IF;
SELECT * INTO s FROM public.ravdic_billing_services WHERE service_id=p_service_id FOR UPDATE;
IF NOT FOUND THEN
RAISE EXCEPTION 'Service unavailable' USING ERRCODE='22023';
END IF;
IF s.is_enabled=p_enabled THEN RETURN false; END IF;
IF p_enabled AND NOT EXISTS(SELECT 1 FROM public.ravdic_service_prices WHERE service_id=p_service_id AND effective_from<=clock_timestamp()) THEN
RAISE EXCEPTION 'Published price required' USING ERRCODE='22023';
END IF;
UPDATE public.ravdic_billing_services SET is_enabled=p_enabled WHERE service_id=p_service_id;
PERFORM public.ravdic_write_audit_event(v_actor,'finance.billing_service_state','billing_service',p_service_id::text,'success',jsonb_build_object('enabled',p_enabled));
RETURN true;
END;$function$;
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
CREATE OR REPLACE FUNCTION public.ravdic_hold_has_consumed_usage(p_hold_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT EXISTS(SELECT 1 FROM public.ravdic_usage_reservations r WHERE r.hold_id=p_hold_id AND (EXISTS(SELECT 1 FROM public.ravdic_usage_items i WHERE i.request_id=r.request_id AND i.quantity>0) OR EXISTS(SELECT 1 FROM public.ravdic_usage_executions e WHERE e.request_id=r.request_id)));
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_billing_accumulators()
 RETURNS TABLE(user_id uuid, currency_code text, remainder_atoms numeric, expected_atoms numeric, remainder_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
WITH totals AS(
SELECT s.user_id,s.currency_code,sum(s.usage_atoms-s.amount_minor::numeric*s.minor_factor_atoms-s.compensation_atoms) AS expected
FROM public.ravdic_usage_settlements s GROUP BY s.user_id,s.currency_code
)
SELECT COALESCE(a.user_id,t.user_id),COALESCE(a.currency_code,t.currency_code),a.remainder_atoms,COALESCE(t.expected,0),
COALESCE(a.remainder_atoms=COALESCE(t.expected,0) AND a.remainder_atoms<public.ravdic_minor_factor_atoms(a.currency_code),false)
FROM public.ravdic_billing_accumulators a
FULL JOIN totals t ON t.user_id=a.user_id AND t.currency_code=a.currency_code;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_fund_entries()
 RETURNS TABLE(ledger_entry_id uuid, ledger_amount bigint, allocated_amount numeric, amount_correct boolean, identity_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT l.entry_id,l.amount_minor,x.amount,l.amount_minor::numeric=x.amount,x.identity_correct
FROM public.ravdic_wallet_ledger l
CROSS JOIN LATERAL(
SELECT COALESCE(sum(f.amount_minor),0) AS amount,COALESCE(bool_and(f.user_id=l.user_id AND f.currency_code=l.currency_code AND sign(f.amount_minor)=sign(l.amount_minor)),false) AS identity_correct
FROM public.ravdic_wallet_fund_entries f WHERE f.ledger_entry_id=l.entry_id
) x;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_wallet_funds()
 RETURNS TABLE(user_id uuid, currency_code text, wallet_balance bigint, fund_balance numeric, wallet_reserved bigint, fund_reserved numeric, balance_correct boolean, reserve_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT w.user_id,w.currency_code,w.balance_minor,x.balance,w.reserved_minor,x.reserved,w.balance_minor::numeric=x.balance,w.reserved_minor::numeric=x.reserved
FROM public.ravdic_wallets w
CROSS JOIN LATERAL(
SELECT COALESCE(sum(f.balance_minor),0) AS balance,COALESCE(sum(f.reserved_minor),0) AS reserved
FROM public.ravdic_wallet_fund_balances f
WHERE f.user_id=w.user_id AND f.currency_code=w.currency_code
) x;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_wallets()
 RETURNS TABLE(user_id uuid, currency_code text, balance_minor bigint, ledger_total numeric, reserved_minor bigint, service_reserves numeric, refund_reserves numeric, outstanding_debt numeric, balance_correct boolean, reserve_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT w.user_id,w.currency_code,w.balance_minor,l.total,w.reserved_minor,h.total,r.total,d.total,w.balance_minor::numeric=l.total,w.reserved_minor::numeric=h.total+r.total
FROM public.ravdic_wallets w
CROSS JOIN LATERAL(SELECT COALESCE(sum(x.amount_minor),0) AS total FROM public.ravdic_wallet_ledger x WHERE x.user_id=w.user_id AND x.currency_code=w.currency_code) l
CROSS JOIN LATERAL(SELECT COALESCE(sum(x.amount_minor),0) AS total FROM public.ravdic_wallet_holds x WHERE x.user_id=w.user_id AND x.currency_code=w.currency_code AND x.status='active') h
CROSS JOIN LATERAL(SELECT COALESCE(sum(x.reserved_minor),0) AS total FROM public.ravdic_payment_refunds x WHERE x.user_id=w.user_id AND x.currency_code=w.currency_code) r
CROSS JOIN LATERAL(SELECT COALESCE(sum(x.outstanding_minor),0) AS total FROM public.ravdic_wallet_debts x WHERE x.user_id=w.user_id AND x.currency_code=w.currency_code AND x.status='outstanding') d;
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
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_fund_reserves()
 RETURNS TABLE(user_id uuid, currency_code text, fund_type text, reserved_minor bigint, active_hold_minor numeric, reserve_correct boolean)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT b.user_id,b.currency_code,b.fund_type,b.reserved_minor,x.total+y.total,b.reserved_minor::numeric=x.total+y.total
FROM public.ravdic_wallet_fund_balances b
CROSS JOIN LATERAL(
SELECT COALESCE(sum(a.amount_minor),0) AS total
FROM public.ravdic_hold_fund_allocations a
JOIN public.ravdic_wallet_holds h ON h.hold_id=a.hold_id
WHERE a.user_id=b.user_id AND a.currency_code=b.currency_code AND a.fund_type=b.fund_type AND h.status='active'
) x
CROSS JOIN LATERAL(
SELECT COALESCE(sum(r.reserved_minor),0) AS total
FROM public.ravdic_payment_refunds r
WHERE r.user_id=b.user_id AND r.currency_code=b.currency_code AND b.fund_type='cash'
) y;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_hold_fund_captures()
 RETURNS TABLE(hold_id uuid, captured_minor bigint, allocated_minor numeric, amount_correct boolean, source_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT h.hold_id,h.captured_minor,x.total,h.captured_minor::numeric=x.total,x.valid
FROM public.ravdic_wallet_holds h
CROSS JOIN LATERAL(
SELECT COALESCE(sum(-e.amount_minor::numeric),0) AS total,
COALESCE(bool_and(e.amount_minor<0 AND e.user_id=h.user_id AND e.currency_code=h.currency_code AND a.hold_id IS NOT NULL AND -e.amount_minor::numeric<=a.amount_minor AND a.user_id=h.user_id AND a.currency_code=h.currency_code),false) AS valid
FROM public.ravdic_wallet_fund_entries e
LEFT JOIN public.ravdic_hold_fund_allocations a ON a.hold_id=h.hold_id AND a.fund_type=e.fund_type
WHERE e.ledger_entry_id=h.ledger_entry_id
) x WHERE h.status='captured';
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_hold_funds()
 RETURNS TABLE(hold_id uuid, status text, hold_amount bigint, allocated_amount numeric, amount_correct boolean, identity_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT h.hold_id,h.status,h.amount_minor,x.total,h.amount_minor::numeric=x.total,x.valid
FROM public.ravdic_wallet_holds h
CROSS JOIN LATERAL(
SELECT COALESCE(sum(a.amount_minor),0) AS total,COALESCE(bool_and(a.user_id=h.user_id AND a.currency_code=h.currency_code),false) AS valid
FROM public.ravdic_hold_fund_allocations a WHERE a.hold_id=h.hold_id
) x;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_usage_closures()
 RETURNS TABLE(request_id uuid, amount_correct boolean, settlement_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT c.request_id,
CASE WHEN c.status='completed' THEN c.cost_atoms=t.cost_atoms AND c.markup_atoms=t.markup_atoms AND t.item_count>0
ELSE c.total_atoms=0 AND NOT EXISTS(SELECT 1 FROM public.ravdic_usage_items u WHERE u.request_id=c.request_id AND u.quantity>0) END,
CASE WHEN c.status='completed' THEN COALESCE(s.request_id IS NOT NULL AND s.usage_atoms=c.total_atoms,false)
ELSE s.request_id IS NULL END
FROM public.ravdic_usage_closures c
CROSS JOIN LATERAL public.ravdic_get_usage_totals(c.request_id)t
LEFT JOIN public.ravdic_usage_settlements s ON s.request_id=c.request_id;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_usage_items()
 RETURNS TABLE(usage_id uuid, request_id uuid, calculation_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT u.usage_id,u.request_id,
(u.denominator=p.quantity_per_rate AND u.cost_numerator=u.quantity::numeric*p.cost_calculation AND u.markup_numerator=u.quantity::numeric*p.markup_calculation AND u.total_numerator=u.quantity::numeric*p.sale_calculation)
FROM public.ravdic_usage_items u
JOIN public.ravdic_service_prices p ON p.price_id=u.price_id;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_usage_prices()
 RETURNS TABLE(request_id uuid, unit_key text, price_id uuid, identity_correct boolean, version_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT r.request_id,x.unit_key,x.price_id,
(p.service_id=r.service_id AND p.currency_code=r.currency_code AND p.unit_key=x.unit_key),
(p.effective_from<=r.pricing_at AND NOT EXISTS(SELECT 1 FROM public.ravdic_service_prices n WHERE n.service_id=r.service_id AND n.currency_code=r.currency_code AND n.unit_key=x.unit_key AND n.effective_from>p.effective_from AND n.effective_from<=r.pricing_at))
FROM public.ravdic_usage_requests r
JOIN public.ravdic_usage_request_prices x ON x.request_id=r.request_id
JOIN public.ravdic_service_prices p ON p.price_id=x.price_id;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_usage_settlements()
 RETURNS TABLE(request_id uuid, identity_correct boolean, ledger_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT s.request_id,
COALESCE(s.user_id=r.user_id AND s.currency_code=r.currency_code AND s.hold_id=v.hold_id AND h.user_id=r.user_id AND h.currency_code=r.currency_code AND h.product_key=b.product_key AND s.minor_factor_atoms=public.ravdic_minor_factor_atoms(s.currency_code),false),
CASE WHEN s.amount_minor=0 THEN s.ledger_entry_id IS NULL AND h.status IN('released','expired')
ELSE COALESCE(h.status='captured' AND h.captured_minor=s.amount_minor AND h.ledger_entry_id=s.ledger_entry_id AND l.amount_minor=-s.amount_minor AND l.operation_type='charge' AND l.user_id=s.user_id AND l.currency_code=s.currency_code,false) END
FROM public.ravdic_usage_settlements s
JOIN public.ravdic_usage_requests r ON r.request_id=s.request_id
JOIN public.ravdic_billing_services b ON b.service_id=r.service_id
LEFT JOIN public.ravdic_usage_reservations v ON v.request_id=s.request_id
JOIN public.ravdic_wallet_holds h ON h.hold_id=s.hold_id
LEFT JOIN public.ravdic_wallet_ledger l ON l.entry_id=s.ledger_entry_id;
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
CREATE OR REPLACE FUNCTION public.ravdic_guard_payment_creation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
PERFORM 1 FROM public.ravdic_wallets WHERE user_id=NEW.user_id AND currency_code=NEW.currency_code FOR UPDATE;
IF public.ravdic_check_wallet_restriction(NEW.user_id,NEW.currency_code,'deposits') THEN
RAISE EXCEPTION 'Wallet deposits restricted' USING ERRCODE='42501';
END IF;
RETURN NEW;
END;$function$;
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
CREATE OR REPLACE FUNCTION public.ravdic_protect_refund_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
IF (to_jsonb(NEW)-'processing_status'-'processed_at') IS DISTINCT FROM (to_jsonb(OLD)-'processing_status'-'processed_at') THEN
RAISE EXCEPTION 'Refund evidence immutable' USING ERRCODE='42501';
END IF;
IF OLD.processing_status<>'pending' OR NEW.processing_status='pending' THEN
RAISE EXCEPTION 'Invalid event transition' USING ERRCODE='42501';
END IF;
RETURN NEW;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reconcile_usage_compensations()
 RETURNS TABLE(request_id uuid, compensation_atoms numeric, resolution_correct boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT COALESCE(s.request_id,r.request_id),s.compensation_atoms,COALESCE(s.request_id IS NOT NULL AND ((s.compensation_atoms=0 AND r.request_id IS NULL) OR (s.compensation_atoms>0 AND r.request_id IS NOT NULL AND s.amount_minor=h.amount_minor)),false)
FROM public.ravdic_usage_settlements s FULL JOIN public.ravdic_usage_resolutions r ON r.request_id=s.request_id LEFT JOIN public.ravdic_wallet_holds h ON h.hold_id=s.hold_id;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_sync_bank_refund_funds()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_old bigint:=0;
DECLARE v_delta bigint;
DECLARE v_before bigint;
DECLARE v_after bigint;
DECLARE v_debit bigint:=0;
DECLARE l public.ravdic_wallet_ledger%ROWTYPE;
BEGIN
IF TG_OP='UPDATE' THEN
v_old:=OLD.reserved_minor;
END IF;
v_delta:=NEW.reserved_minor-v_old;
IF v_delta=0 THEN RETURN NEW; END IF;
PERFORM public.ravdic_initialize_wallet_funds(NEW.user_id,NEW.currency_code);
SELECT balance_minor INTO v_before FROM public.ravdic_wallet_fund_balances WHERE user_id=NEW.user_id AND currency_code=NEW.currency_code AND fund_type='cash' FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Cash fund unavailable' USING ERRCODE='22023'; END IF;
IF NEW.status='succeeded' THEN
SELECT * INTO l FROM public.ravdic_wallet_ledger WHERE entry_id=NEW.ledger_entry_id;
IF NOT FOUND OR l.operation_type<>'deposit_refund' OR l.amount_minor<>-NEW.amount_minor OR l.user_id<>NEW.user_id OR l.currency_code<>NEW.currency_code OR v_old<>NEW.amount_minor THEN
RAISE EXCEPTION 'Refund ledger mismatch' USING ERRCODE='22023';
END IF;
v_debit:=NEW.amount_minor;
END IF;
UPDATE public.ravdic_wallet_fund_balances SET balance_minor=balance_minor-v_debit,reserved_minor=reserved_minor+v_delta,updated_at=now() WHERE user_id=NEW.user_id AND currency_code=NEW.currency_code AND fund_type='cash' AND reserved_minor+v_delta>=0 AND balance_minor-v_debit>=reserved_minor+v_delta RETURNING balance_minor INTO v_after;
IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient cash funds' USING ERRCODE='22023'; END IF;
IF v_debit>0 THEN
INSERT INTO public.ravdic_wallet_fund_entries(ledger_entry_id,user_id,currency_code,fund_type,amount_minor,balance_before_minor,balance_after_minor) VALUES(NEW.ledger_entry_id,NEW.user_id,NEW.currency_code,'cash',-v_debit,v_before,v_after);
END IF;
RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_capture_wallet_hold(p_hold_id uuid, p_amount_minor bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE v_entry uuid;
BEGIN
IF p_hold_id IS NULL OR p_amount_minor IS NULL OR p_amount_minor<=0 THEN RAISE EXCEPTION 'Invalid capture parameters' USING ERRCODE='22023'; END IF;
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE hold_id=p_hold_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Unknown hold' USING ERRCODE='22023'; END IF;
IF h.status='captured' AND h.captured_minor=p_amount_minor THEN RETURN false; END IF;
IF h.status<>'active' OR (h.expires_at<=clock_timestamp() AND NOT public.ravdic_hold_has_consumed_usage(h.hold_id)) OR p_amount_minor>h.amount_minor THEN RAISE EXCEPTION 'Invalid capture state' USING ERRCODE='22023'; END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=h.user_id AND currency_code=h.currency_code FOR UPDATE;
IF NOT FOUND OR w.reserved_minor<h.amount_minor OR w.balance_minor<p_amount_minor THEN RAISE EXCEPTION 'Invalid wallet state' USING ERRCODE='22023'; END IF;
IF (h.expires_at<=clock_timestamp() AND NOT public.ravdic_hold_has_consumed_usage(h.hold_id)) THEN RAISE EXCEPTION 'Hold expired' USING ERRCODE='22023'; END IF;
UPDATE public.ravdic_wallets SET balance_minor=w.balance_minor-p_amount_minor,reserved_minor=w.reserved_minor-h.amount_minor,updated_at=now() WHERE user_id=h.user_id AND currency_code=h.currency_code;
INSERT INTO public.ravdic_wallet_ledger(user_id,currency_code,operation_type,amount_minor,balance_before_minor,balance_after_minor,product_key,idempotency_key,description)
VALUES(h.user_id,h.currency_code,'charge',-p_amount_minor,w.balance_minor,w.balance_minor-p_amount_minor,h.product_key,'capture:'||p_hold_id::text,h.description)
RETURNING entry_id INTO v_entry;
UPDATE public.ravdic_wallet_holds SET status='captured',captured_minor=p_amount_minor,ledger_entry_id=v_entry,closed_at=now(),updated_at=now() WHERE hold_id=p_hold_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.hold_capture','hold',p_hold_id::text,'success',jsonb_build_object('amount_minor',p_amount_minor,'entry_id',v_entry));
RETURN true;
END;$function$;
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
CREATE OR REPLACE FUNCTION public.ravdic_minor_factor_atoms(p_currency_code text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT public.ravdic_minor_to_calculation(p_currency_code,1)*1000000000::numeric;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_release_wallet_hold(p_hold_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE v_status text;
BEGIN
IF p_hold_id IS NULL THEN RAISE EXCEPTION 'Invalid hold' USING ERRCODE='22023'; END IF;
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE hold_id=p_hold_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Unknown hold' USING ERRCODE='22023'; END IF;
IF h.status IN ('released','expired') THEN RETURN false; END IF;
IF h.status<>'active' THEN RAISE EXCEPTION 'Hold already captured' USING ERRCODE='22023'; END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=h.user_id AND currency_code=h.currency_code FOR UPDATE;
IF NOT FOUND OR w.reserved_minor<h.amount_minor THEN RAISE EXCEPTION 'Invalid wallet state' USING ERRCODE='22023'; END IF;
v_status:=CASE WHEN h.expires_at<=clock_timestamp() THEN 'expired' ELSE 'released' END;
UPDATE public.ravdic_wallets SET reserved_minor=w.reserved_minor-h.amount_minor,updated_at=now() WHERE user_id=h.user_id AND currency_code=h.currency_code;
UPDATE public.ravdic_wallet_holds SET status=v_status,closed_at=now(),updated_at=now() WHERE hold_id=p_hold_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.hold_release','hold',p_hold_id::text,'success',jsonb_build_object('status',v_status));
RETURN true;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_reserve_wallet(p_user_id uuid, p_currency_code text, p_amount_minor bigint, p_product_key text, p_idempotency_key text, p_expires_at timestamp with time zone, p_description text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE w public.ravdic_wallets%ROWTYPE;
DECLARE h public.ravdic_wallet_holds%ROWTYPE;
DECLARE v_id uuid;
BEGIN
IF p_user_id IS NULL OR p_currency_code IS NULL OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_product_key IS NULL OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 1 AND 255 OR p_idempotency_key<>trim(p_idempotency_key) OR p_expires_at IS NULL OR p_description IS NULL OR char_length(p_description)>500 THEN
RAISE EXCEPTION 'Invalid reserve parameters' USING ERRCODE='22023';
END IF;
PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hold:'||p_idempotency_key,0));
SELECT * INTO h FROM public.ravdic_wallet_holds WHERE idempotency_key=p_idempotency_key;
IF FOUND THEN
IF h.user_id=p_user_id AND h.currency_code=p_currency_code AND h.amount_minor=p_amount_minor AND h.product_key=p_product_key AND h.expires_at=p_expires_at AND h.description=p_description THEN RETURN h.hold_id; END IF;
RAISE EXCEPTION 'Reserve key conflict' USING ERRCODE='22023';
END IF;
IF p_expires_at<=clock_timestamp() OR p_expires_at>clock_timestamp()+interval '24 hours' THEN
RAISE EXCEPTION 'Invalid reserve expiration' USING ERRCODE='22023';
END IF;
PERFORM 1 FROM public.ravdic_currencies WHERE currency_code=p_currency_code AND is_enabled AND spending_enabled FOR SHARE;
IF NOT FOUND THEN RAISE EXCEPTION 'Spending unavailable' USING ERRCODE='22023'; END IF;
PERFORM 1 FROM public.ravdic_products WHERE product_key=p_product_key AND status<>'archived' FOR SHARE;
IF NOT FOUND THEN RAISE EXCEPTION 'Product unavailable' USING ERRCODE='22023'; END IF;
SELECT * INTO w FROM public.ravdic_wallets WHERE user_id=p_user_id AND currency_code=p_currency_code FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='22023'; END IF;
IF w.balance_minor-w.reserved_minor<p_amount_minor THEN RAISE EXCEPTION 'Insufficient available balance' USING ERRCODE='22023'; END IF;
IF p_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Reserve already expired' USING ERRCODE='22023'; END IF;
UPDATE public.ravdic_wallets SET reserved_minor=w.reserved_minor+p_amount_minor,updated_at=now() WHERE user_id=p_user_id AND currency_code=p_currency_code;
INSERT INTO public.ravdic_wallet_holds(user_id,currency_code,product_key,amount_minor,idempotency_key,expires_at,description)
VALUES(p_user_id,p_currency_code,p_product_key,p_amount_minor,p_idempotency_key,p_expires_at,p_description) RETURNING hold_id INTO v_id;
PERFORM public.ravdic_write_audit_event(NULL,'finance.hold_create','hold',v_id::text);
RETURN v_id;
END;$function$;
CREATE OR REPLACE FUNCTION public.ravdic_sync_cash_debt_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_before bigint;
DECLARE v_after bigint;
BEGIN
IF NEW.operation_type NOT IN('chargeback','debt_repayment') THEN RETURN NEW; END IF;
IF NEW.amount_minor>=0 THEN RAISE EXCEPTION 'Invalid cash debit' USING ERRCODE='22023'; END IF;
PERFORM public.ravdic_initialize_wallet_funds(NEW.user_id,NEW.currency_code);
SELECT balance_minor INTO v_before FROM public.ravdic_wallet_fund_balances WHERE user_id=NEW.user_id AND currency_code=NEW.currency_code AND fund_type='cash' FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'Cash fund unavailable' USING ERRCODE='22023'; END IF;
UPDATE public.ravdic_wallet_fund_balances SET balance_minor=balance_minor+NEW.amount_minor,updated_at=now() WHERE user_id=NEW.user_id AND currency_code=NEW.currency_code AND fund_type='cash' AND balance_minor::numeric+NEW.amount_minor>=reserved_minor RETURNING balance_minor INTO v_after;
IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient available cash' USING ERRCODE='22023'; END IF;
INSERT INTO public.ravdic_wallet_fund_entries(ledger_entry_id,user_id,currency_code,fund_type,amount_minor,balance_before_minor,balance_after_minor) VALUES(NEW.entry_id,NEW.user_id,NEW.currency_code,'cash',NEW.amount_minor,v_before,v_after);
RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.ravdic_write_audit_event(p_actor_user_id uuid, p_action_key text, p_target_type text, p_target_id text DEFAULT NULL::text, p_event_status text DEFAULT 'success'::text, p_details jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
             DECLARE v_id uuid;
             BEGIN
              INSERT INTO public.ravdic_audit_log
               (actor_user_id,action_key,target_type,target_id,event_status,details)
                VALUES(p_actor_user_id,p_action_key,p_target_type,p_target_id,p_event_status,p_details)
                 RETURNING event_id INTO v_id;
                  RETURN v_id;
                  END;
                  $function$;
CREATE OR REPLACE FUNCTION public.ravdic_has_permission(p_permission_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT EXISTS(
 SELECT 1 FROM public.ravdic_user_roles ur
  JOIN public.ravdic_role_permissions rp ON rp.role_key=ur.role_key
   WHERE ur.user_id=auth.uid()
    AND rp.permission_key=p_permission_key
    );
    $function$;
CREATE OR REPLACE FUNCTION public.ravdic_minor_to_calculation(p_currency_code text, p_amount_minor bigint)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_minor integer;
DECLARE v_calc integer;
BEGIN
IF p_amount_minor IS NULL THEN
RAISE EXCEPTION 'Amount required' USING ERRCODE='22023';
END IF;
SELECT c.minor_units,p.calculation_decimals INTO v_minor,v_calc FROM public.ravdic_currencies c JOIN public.ravdic_currency_precision p USING(currency_code) WHERE c.currency_code=p_currency_code;
IF NOT FOUND OR v_calc<v_minor THEN
RAISE EXCEPTION 'Currency precision unavailable' USING ERRCODE='22023';
END IF;
RETURN p_amount_minor::numeric*power(10::numeric,v_calc-v_minor);
END;$function$;
CREATE OR REPLACE FUNCTION ravdic_notifications_private.bonus_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ BEGIN IF NEW.amount_minor>0 AND NEW.idempotency_key LIKE 'owner-bonus:%' THEN PERFORM ravdic_notifications_private.emit(NEW.user_id,'bonus_grant','bonus:'||NEW.adjustment_id::text); END IF; RETURN NEW; END $function$;
CREATE OR REPLACE FUNCTION ravdic_notifications_private.product_access()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ BEGIN IF TG_OP='INSERT' OR OLD.access_status IS DISTINCT FROM NEW.access_status OR OLD.expires_at IS DISTINCT FROM NEW.expires_at THEN PERFORM ravdic_notifications_private.emit(NEW.user_id,'product_access','product:'||NEW.product_key||':'||extract(epoch FROM NEW.updated_at)::text); END IF; RETURN NEW; END $function$;
CREATE OR REPLACE FUNCTION ravdic_notifications_private.emit(p_user uuid, p_kind text, p_source text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$ INSERT INTO ravdic_notifications_private.notices(user_id,kind,source_key) VALUES(p_user,p_kind,p_source) ON CONFLICT(user_id,source_key) DO NOTHING $function$;
SET check_function_bodies=true;
CREATE TRIGGER ravdic_billing_accumulators_no_delete BEFORE DELETE ON ravdic_billing_accumulators FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_billing_accumulators_no_truncate BEFORE TRUNCATE ON ravdic_billing_accumulators FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_billing_units_immutable BEFORE DELETE OR UPDATE ON ravdic_billing_units FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_billing_units_no_truncate BEFORE TRUNCATE ON ravdic_billing_units FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_chargeback_settlements_immutable BEFORE DELETE OR UPDATE ON ravdic_chargeback_settlements FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_chargeback_settlements_no_truncate BEFORE TRUNCATE ON ravdic_chargeback_settlements FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_currency_precision_immutable BEFORE DELETE OR UPDATE ON ravdic_currency_precision FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_currency_precision_no_truncate BEFORE TRUNCATE ON ravdic_currency_precision FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_debt_recovery_items_immutable BEFORE DELETE OR UPDATE ON ravdic_debt_recovery_items FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_debt_recovery_items_no_truncate BEFORE TRUNCATE ON ravdic_debt_recovery_items FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_debt_recovery_runs_immutable BEFORE DELETE OR UPDATE ON ravdic_debt_recovery_runs FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_debt_recovery_runs_no_truncate BEFORE TRUNCATE ON ravdic_debt_recovery_runs FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_debt_repayments_immutable BEFORE DELETE OR UPDATE ON ravdic_debt_repayments FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_debt_repayments_no_truncate BEFORE TRUNCATE ON ravdic_debt_repayments FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_fund_types_immutable BEFORE DELETE OR UPDATE ON ravdic_fund_types FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_fund_types_no_truncate BEFORE TRUNCATE ON ravdic_fund_types FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_hold_funds_immutable BEFORE DELETE OR UPDATE ON ravdic_hold_fund_allocations FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_hold_funds_no_truncate BEFORE TRUNCATE ON ravdic_hold_fund_allocations FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_dispute_event_no_delete BEFORE DELETE ON ravdic_payment_dispute_events FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_dispute_event_no_truncate BEFORE TRUNCATE ON ravdic_payment_dispute_events FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_dispute_event_protection BEFORE UPDATE ON ravdic_payment_dispute_events FOR EACH ROW EXECUTE FUNCTION ravdic_protect_refund_event();
CREATE TRIGGER ravdic_payment_disputes_no_delete BEFORE DELETE ON ravdic_payment_disputes FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_payment_disputes_no_truncate BEFORE TRUNCATE ON ravdic_payment_disputes FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_refund_event_no_delete BEFORE DELETE ON ravdic_payment_refund_events FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_refund_event_no_truncate BEFORE TRUNCATE ON ravdic_payment_refund_events FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_refund_event_protection BEFORE UPDATE ON ravdic_payment_refund_events FOR EACH ROW EXECUTE FUNCTION ravdic_protect_refund_event();
CREATE TRIGGER ravdic_payment_refunds_no_delete BEFORE DELETE ON ravdic_payment_refunds FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_payment_refunds_no_truncate BEFORE TRUNCATE ON ravdic_payment_refunds FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_sync_bank_refund_funds AFTER INSERT OR UPDATE ON ravdic_payment_refunds FOR EACH ROW EXECUTE FUNCTION ravdic_sync_bank_refund_funds();
CREATE TRIGGER ravdic_guard_payment_creation BEFORE INSERT ON ravdic_payments FOR EACH ROW EXECUTE FUNCTION ravdic_guard_payment_creation();
CREATE TRIGGER ravdic_guard_price_history BEFORE INSERT ON ravdic_service_prices FOR EACH ROW EXECUTE FUNCTION ravdic_guard_price_history();
CREATE TRIGGER ravdic_service_prices_immutable BEFORE DELETE OR UPDATE ON ravdic_service_prices FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_service_prices_no_truncate BEFORE TRUNCATE ON ravdic_service_prices FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_closures_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_closures FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_closures_no_truncate BEFORE TRUNCATE ON ravdic_usage_closures FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_execution_history_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_executions FOR EACH ROW EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_execution_history_no_truncate BEFORE TRUNCATE ON ravdic_usage_executions FOR EACH STATEMENT EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_guard_usage_item_insert BEFORE INSERT ON ravdic_usage_items FOR EACH ROW EXECUTE FUNCTION ravdic_guard_usage_insert();
CREATE TRIGGER ravdic_usage_items_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_items FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_items_no_truncate BEFORE TRUNCATE ON ravdic_usage_items FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_provider_reports_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_provider_reports FOR EACH ROW EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_provider_reports_no_truncate BEFORE TRUNCATE ON ravdic_usage_provider_reports FOR EACH STATEMENT EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_guard_usage_price_insert BEFORE INSERT ON ravdic_usage_request_prices FOR EACH ROW EXECUTE FUNCTION ravdic_guard_usage_insert();
CREATE TRIGGER ravdic_usage_prices_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_request_prices FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_prices_no_truncate BEFORE TRUNCATE ON ravdic_usage_request_prices FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_requests_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_requests FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_requests_no_truncate BEFORE TRUNCATE ON ravdic_usage_requests FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_reservations_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_reservations FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_reservations_no_truncate BEFORE TRUNCATE ON ravdic_usage_reservations FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_resolutions_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_resolutions FOR EACH ROW EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_usage_resolutions_no_truncate BEFORE TRUNCATE ON ravdic_usage_resolutions FOR EACH STATEMENT EXECUTE FUNCTION ravdic_guard_execution_history();
CREATE TRIGGER ravdic_usage_settlements_immutable BEFORE DELETE OR UPDATE ON ravdic_usage_settlements FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_usage_settlements_no_truncate BEFORE TRUNCATE ON ravdic_usage_settlements FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_notify_product_access AFTER INSERT OR UPDATE ON ravdic_user_products FOR EACH ROW EXECUTE FUNCTION ravdic_notifications_private.product_access();
CREATE TRIGGER ravdic_notify_bonus_grant AFTER INSERT ON ravdic_wallet_adjustments FOR EACH ROW EXECUTE FUNCTION ravdic_notifications_private.bonus_grant();
CREATE TRIGGER ravdic_wallet_adjustments_immutable BEFORE DELETE OR UPDATE ON ravdic_wallet_adjustments FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_wallet_adjustments_no_truncate BEFORE TRUNCATE ON ravdic_wallet_adjustments FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_lock_wallet_debts BEFORE INSERT OR UPDATE ON ravdic_wallet_debts FOR EACH ROW EXECUTE FUNCTION ravdic_lock_restricted_wallet();
CREATE TRIGGER ravdic_wallet_debts_no_delete BEFORE DELETE ON ravdic_wallet_debts FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_wallet_debts_no_truncate BEFORE TRUNCATE ON ravdic_wallet_debts FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_fund_entries_immutable BEFORE DELETE OR UPDATE ON ravdic_wallet_fund_entries FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_fund_entries_no_truncate BEFORE TRUNCATE ON ravdic_wallet_fund_entries FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE CONSTRAINT TRIGGER ravdic_consumed_hold_closure_guard AFTER UPDATE ON ravdic_wallet_holds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (old.status = 'active'::text AND (new.status = ANY (ARRAY['captured'::text, 'released'::text, 'expired'::text]))) EXECUTE FUNCTION ravdic_guard_consumed_hold_closure();
CREATE TRIGGER ravdic_guard_ledger_spending BEFORE INSERT ON ravdic_wallet_ledger FOR EACH ROW EXECUTE FUNCTION ravdic_guard_ledger_spending();
CREATE TRIGGER ravdic_sync_cash_debt_entry AFTER INSERT ON ravdic_wallet_ledger FOR EACH ROW WHEN (new.operation_type = ANY (ARRAY['chargeback'::text, 'debt_repayment'::text])) EXECUTE FUNCTION ravdic_sync_cash_debt_entry();
CREATE TRIGGER ravdic_wallet_ledger_immutable BEFORE DELETE OR UPDATE ON ravdic_wallet_ledger FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_wallet_ledger_no_truncate BEFORE TRUNCATE ON ravdic_wallet_ledger FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_wallet_refunds_immutable BEFORE DELETE OR UPDATE ON ravdic_wallet_refunds FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_wallet_refunds_no_truncate BEFORE TRUNCATE ON ravdic_wallet_refunds FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_lock_wallet_restrictions BEFORE INSERT OR UPDATE ON ravdic_wallet_restrictions FOR EACH ROW EXECUTE FUNCTION ravdic_lock_restricted_wallet();
CREATE TRIGGER ravdic_wallet_restrictions_no_delete BEFORE DELETE ON ravdic_wallet_restrictions FOR EACH ROW EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_wallet_restrictions_no_truncate BEFORE TRUNCATE ON ravdic_wallet_restrictions FOR EACH STATEMENT EXECUTE FUNCTION ravdic_protect_wallet_ledger();
CREATE TRIGGER ravdic_guard_wallet_spending BEFORE UPDATE OF reserved_minor ON ravdic_wallets FOR EACH ROW EXECUTE FUNCTION ravdic_guard_wallet_spending();
ALTER TABLE public."ravdic_audit_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_billing_accumulators" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_billing_services" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_billing_units" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_chargeback_settlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_currencies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_currency_precision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_debt_recovery_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_debt_recovery_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_debt_repayments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_fund_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_hold_fund_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_payment_dispute_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_payment_disputes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_payment_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_payment_providers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_payment_refund_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_payment_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_role_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_service_prices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_closures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_executions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_provider_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_request_prices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_reservations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_resolutions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_usage_settlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_user_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_user_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallet_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallet_debts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallet_fund_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallet_fund_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallet_holds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallet_ledger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallet_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallet_restrictions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ravdic_wallets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_notifications_private.notices ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read RAVDIC currencies" ON "public"."ravdic_currencies" AS PERMISSIVE FOR SELECT TO "anon","authenticated" USING (true);
CREATE POLICY "Read enabled payment providers" ON "public"."ravdic_payment_providers" AS PERMISSIVE FOR SELECT TO "anon","authenticated" USING (is_enabled);
CREATE POLICY "Users read own payments" ON "public"."ravdic_payments" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Read public RAVDIC products" ON "public"."ravdic_products" AS PERMISSIVE FOR SELECT TO "anon","authenticated" USING ((is_public = true));
CREATE POLICY "Users read own product access" ON "public"."ravdic_user_products" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users read own roles" ON "public"."ravdic_user_roles" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users read own wallet holds" ON "public"."ravdic_wallet_holds" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users read own RAVDIC ledger" ON "public"."ravdic_wallet_ledger" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users read own refunds" ON "public"."ravdic_wallet_refunds" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users read own RAVDIC wallets" ON "public"."ravdic_wallets" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));
REVOKE ALL ON ALL TABLES IN SCHEMA public,ravdic_notifications_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public,ravdic_notifications_private FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON "public"."ravdic_currencies" TO "anon";
GRANT SELECT ON "public"."ravdic_currencies" TO "authenticated";
GRANT SELECT ON "public"."ravdic_payment_providers" TO "anon";
GRANT SELECT ON "public"."ravdic_payment_providers" TO "authenticated";
GRANT SELECT ON "public"."ravdic_payments" TO "authenticated";
GRANT SELECT ON "public"."ravdic_products" TO "anon";
GRANT SELECT ON "public"."ravdic_products" TO "authenticated";
GRANT SELECT ON "public"."ravdic_user_products" TO "authenticated";
GRANT SELECT ON "public"."ravdic_user_roles" TO "authenticated";
GRANT SELECT ON "public"."ravdic_wallet_holds" TO "authenticated";
GRANT SELECT ON "public"."ravdic_wallet_ledger" TO "authenticated";
GRANT SELECT ON "public"."ravdic_wallet_refunds" TO "authenticated";
GRANT SELECT ON "public"."ravdic_wallets" TO "authenticated";
GRANT EXECUTE ON FUNCTION "public"."ravdic_create_wallet"(p_user_id uuid, p_currency_code text) TO "service_role";
GRANT EXECUTE ON FUNCTION "public"."ravdic_has_permission"(p_permission_key text) TO "authenticated";
GRANT EXECUTE ON FUNCTION "public"."ravdic_write_audit_event"(p_actor_user_id uuid, p_action_key text, p_target_type text, p_target_id text, p_event_status text, p_details jsonb) TO "service_role";
COMMIT;
