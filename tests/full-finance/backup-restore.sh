#!/usr/bin/env bash
# CI disposable database only. Never connect to hosted Supabase or upload database archives.
set -euo pipefail
umask 077
: "${POSTGRES_CONTAINER:?CI disposable PostgreSQL container required}"
src=ravdic_full_finance_fixture
dst=ravdic_full_finance_restore_fixture
psql_db(){ local db="$1"; shift; docker exec -i "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
[[ "$(psql_db "$src" -c "select current_database()||':'||(inet_server_addr() is null)::text")" == "$src:true" ]]
tmp="$(mktemp -d)"
trap 'docker exec -i "$POSTGRES_CONTAINER" dropdb -U postgres --if-exists "$dst" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
docker exec -i "$POSTGRES_CONTAINER" pg_dump -U postgres -d "$src" --format=custom --no-owner > "$tmp/synthetic.dump"
[[ -s "$tmp/synthetic.dump" ]]
sha256sum "$tmp/synthetic.dump" > "$tmp/checksum"
sha256sum -c "$tmp/checksum" >/dev/null
docker exec -i "$POSTGRES_CONTAINER" createdb -U postgres "$dst"
docker exec -i "$POSTGRES_CONTAINER" pg_restore -U postgres -d "$dst" --no-owner --exit-on-error < "$tmp/synthetic.dump"
[[ "$(psql_db "$dst" -c "select current_database()||':'||(inet_server_addr() is null)::text")" == "$dst:true" ]]
cat >"$tmp/manifest.sql" <<'SQL'
select format('select %L, count(*), encode(sha256(convert_to(coalesce(string_agg(to_jsonb(t)::text,chr(10) order by to_jsonb(t)::text),''''),''UTF8'')),''hex'') from %I.%I t',
 schemaname||'.'||tablename,schemaname,tablename)
from pg_tables where schemaname in ('public','auth','ravdic_notifications_private','ravdic_ai_receipt_private','ravdic_ai_analytics_private','ravdic_ai_parent_private','ravdic_wallet_read_private','ravdic_wallet_view_private')
order by schemaname,tablename
\gexec
SQL
psql_db "$src" <"$tmp/manifest.sql" >"$tmp/source.manifest"
psql_db "$dst" <"$tmp/manifest.sql" >"$tmp/restore.manifest"
cmp -s "$tmp/source.manifest" "$tmp/restore.manifest"
count="$(wc -l <"$tmp/source.manifest")"
[[ "$count" -gt 40 ]]
echo "PASS: native pg_dump/pg_restore exact row-count and canonical content hashes match $count synthetic tables"
[[ "$(psql_db "$dst" -c "select bool_and(balance_correct and reserve_correct) from public.ravdic_reconcile_wallets()")" == t ]]
[[ "$(psql_db "$dst" -c "select bool_and(balance_correct and reserve_correct) from public.ravdic_reconcile_wallet_funds()")" == t ]]
[[ "$(psql_db "$dst" -c "select bool_and(identity_correct and ledger_correct) from public.ravdic_reconcile_usage_settlements()")" == t ]]
[[ "$(psql_db "$dst" -c "select bool_and(remainder_correct) from public.ravdic_reconcile_billing_accumulators()")" == t ]]
[[ "$(psql_db "$dst" -c "select bool_and(credit_correct and refund_correct and refund_limit_correct) from public.ravdic_reconcile_payments()")" == t ]]
[[ "$(psql_db "$dst" -c "select bool_and(loss_limit_correct) from public.ravdic_reconcile_payment_losses()")" == t ]]
echo 'PASS: restored native wallet, fund, usage, payment and fractional carry reconciliation'
[[ "$(psql_db "$dst" -c "select mode||':'||(select count(*) from ravdic_wallet_view_private.pilot_accounts) from ravdic_wallet_view_private.control")" == disabled:0 ]]
[[ "$(psql_db "$dst" -c "select not has_function_privilege('authenticated','public.ravdic_confirm_payment(uuid,uuid,text,text,text,bigint)','EXECUTE') and not has_function_privilege('service_role','public.ravdic_confirm_payment(uuid,uuid,text,text,text,bigint)','EXECUTE') and not has_table_privilege('authenticated','public.ravdic_wallets','insert,update,delete') and not has_table_privilege('authenticated','ravdic_wallet_view_private.control','select,insert,update,delete')")" == t ]]
echo 'PASS: restored rollout disabled, financial writes and gate-control ACL denied'
q="select n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname in ('public','auth','ravdic_notifications_private','ravdic_ai_receipt_private','ravdic_ai_analytics_private','ravdic_ai_parent_private','ravdic_wallet_read_private','ravdic_wallet_view_private') order by n.nspname,c.relname"
psql_db "$src" -c "$q" >"$tmp/source.rls"; psql_db "$dst" -c "$q" >"$tmp/restore.rls"
cmp -s "$tmp/source.rls" "$tmp/restore.rls"
echo 'PASS: restored RLS enablement and force flags exact'
# No backup archive or raw rows leave ephemeral CI.
