#!/usr/bin/env bash
set -euo pipefail
: "${POSTGRES_CONTAINER:?CI disposable PostgreSQL container ID required}"
db=ravdic_full_finance_fixture
psql_fixture(){ docker exec -i "$POSTGRES_CONTAINER" psql -X -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
[[ "$(psql_fixture -qAt -c "select current_database() || ':' || (inet_server_addr() is null)::text")" == 'ravdic_full_finance_fixture:true' ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
plan=50000000-0000-4000-8000-000000000003
usr=10000000-0000-4000-8000-000000000002
call_step(){ echo "SELECT ravdic_ai_parent_private.prepare_step('$plan','$usr',$1,'text',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.text'),'test-model',repeat('$2',64),1000,1000,NULL,clock_timestamp()+interval '1 hour');"; }
docker exec -i -e PGAPPNAME=fixture_parent_a "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d "$db" -v ON_ERROR_STOP=1 -c "BEGIN; $(call_step 0 1) SELECT pg_sleep(8); COMMIT;" >"$tmp/a" &
a=$!
ready=0
for i in {1..40}; do
 if [[ "$(psql_fixture -qAt -c "select count(*) from pg_stat_activity where application_name='fixture_parent_a' and wait_event='PgSleep'")" == 1 ]]; then ready=1; break; fi
 sleep .1
done
[[ "$ready" == 1 ]]
docker exec -i -e PGAPPNAME=fixture_parent_b "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d "$db" -v ON_ERROR_STOP=1 -c "$(call_step 1 2)" >"$tmp/b" 2>&1 &
b=$!
observed=0
for i in {1..30}; do
 if [[ "$(psql_fixture -qAt -c "select count(*) from pg_stat_activity where application_name='fixture_parent_b' and wait_event_type='Lock'")" == 1 ]]; then observed=1; break; fi
 sleep .1
done
wait "$a"
if wait "$b"; then echo 'FAILED: parent cap race accepted both'; exit 1; fi
[[ "$observed" == 1 ]]
grep -q 'Parent budget exhausted' "$tmp/b"
[[ "$(psql_fixture -qAt -c "select count(*) from ravdic_ai_parent_private.steps where plan_id='$plan'")" == 1 ]]
[[ "$(psql_fixture -qAt -c "select count(*) from public.ravdic_usage_requests where idempotency_key='fixture-worker-parent-$plan-1'")" == 0 ]]
[[ "$(psql_fixture -qAt -c "select bool_and(balance_correct and reserve_correct) from public.ravdic_reconcile_wallets()")" == t ]]
echo 'PASS: concurrent parent steps serialize; exactly one dispatch admitted and native wallet reconciles'
