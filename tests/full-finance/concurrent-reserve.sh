#!/usr/bin/env bash
# Against disposable service in CI only; no external connections.
set -euo pipefail
: "${POSTGRES_CONTAINER:?CI disposable PostgreSQL container ID required}"
psql_fixture() { docker exec -i "$POSTGRES_CONTAINER" psql -X -U postgres -d ravdic_full_finance_fixture -v ON_ERROR_STOP=1 "$@"; }
[[ "$(psql_fixture -qAt -c "select current_database() || ':' || (inet_server_addr() is null)::text")" == 'ravdic_full_finance_fixture:true' ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
docker exec -i -e PGAPPNAME=fixture_reserve_a "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d ravdic_full_finance_fixture -v ON_ERROR_STOP=1 -c "BEGIN; SELECT public.ravdic_reserve_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-race-a'),80,clock_timestamp()+interval '1 hour'); SELECT pg_sleep(8); COMMIT;" >"$tmp/a" &
a=$!
ready=0
for i in {1..40}; do
 if [[ "$(psql_fixture -qAt -c "select count(*) from pg_stat_activity where application_name='fixture_reserve_a' and wait_event='PgSleep'")" == 1 ]]; then ready=1; break; fi
 sleep .1
done
[[ "$ready" == 1 ]]
docker exec -i -e PGAPPNAME=fixture_reserve_b "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d ravdic_full_finance_fixture -v ON_ERROR_STOP=1 -c "SELECT public.ravdic_reserve_usage_request((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-race-b'),80,clock_timestamp()+interval '1 hour');" >"$tmp/b" 2>&1 &
b=$!
observed=0
for i in {1..30}; do
 if [[ "$(psql_fixture -qAt -c "select count(*) from pg_stat_activity where application_name='fixture_reserve_b' and wait_event_type='Lock'")" == 1 ]]; then observed=1; break; fi
 sleep .1
done
wait "$a"
if wait "$b"; then echo 'FAILED: competing reservation unexpectedly accepted'; exit 1; fi
[[ "$observed" == 1 ]]
grep -q 'Insufficient available balance' "$tmp/b"
[[ "$(psql_fixture -qAt -c "select balance_minor||':'||reserved_minor from public.ravdic_wallets where user_id='10000000-0000-4000-8000-000000000003'")" == '100:80' ]]
[[ "$(psql_fixture -qAt -c "select count(*) from public.ravdic_wallet_holds where user_id='10000000-0000-4000-8000-000000000003' and status='active'")" == 1 ]]
[[ "$(psql_fixture -qAt -c "select bool_and(balance_correct and reserve_correct) from public.ravdic_reconcile_wallets()")" == t ]]
[[ "$(psql_fixture -qAt -c "select bool_and(balance_correct and reserve_correct) from public.ravdic_reconcile_wallet_funds()")" == t ]]
echo 'PASS: real competing reservation waited on row lock; only one accepted, wallet and funds reconcile'
