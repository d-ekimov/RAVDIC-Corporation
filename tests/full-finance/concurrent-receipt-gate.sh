#!/usr/bin/env bash
set -euo pipefail
: "${POSTGRES_CONTAINER:?CI disposable PostgreSQL container ID required}"
psql_fixture() { docker exec -i "$POSTGRES_CONTAINER" psql -X -U postgres -d ravdic_full_finance_fixture -v ON_ERROR_STOP=1 "$@"; }
[[ "$(psql_fixture -qAt -c "select current_database() || ':' || (inet_server_addr() is null)::text")" == 'ravdic_full_finance_fixture:true' ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
payload='{"inputTokens":"10","outputTokens":"2","totalTokens":"12","cachedInputTokens":"0","reasoningOutputTokens":"1"}'
docker exec -i -e PGAPPNAME=fixture_gate_a "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d ravdic_full_finance_fixture -v ON_ERROR_STOP=1 -c "BEGIN; SELECT ravdic_ai_receipt_private.record_receipt((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-gate-race-a'),'synthetic','fixture-cross-race','test-model','fixture-normalized-v1','$payload'); SELECT pg_sleep(8); COMMIT;" >"$tmp/a" &
a=$!
ready=0
for i in {1..40}; do
 if [[ "$(psql_fixture -qAt -c "select count(*) from pg_stat_activity where application_name='fixture_gate_a' and wait_event='PgSleep'")" == 1 ]]; then ready=1; break; fi
 sleep .1
done
[[ "$ready" == 1 ]]
docker exec -i -e PGAPPNAME=fixture_gate_b "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d ravdic_full_finance_fixture -v ON_ERROR_STOP=1 -c "SELECT ravdic_ai_receipt_private.record_receipt((SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-gate-race-b'),'synthetic','fixture-cross-race','test-model','fixture-normalized-v1','$payload');" >"$tmp/b" &
b=$!
observed=0
for i in {1..30}; do
 if [[ "$(psql_fixture -qAt -c "select count(*) from pg_stat_activity where application_name='fixture_gate_b' and wait_event_type='Lock'")" == 1 ]]; then observed=1; break; fi
 sleep .1
done
wait "$a" "$b"
[[ "$observed" == 1 ]]
grep -qx 'candidate_for_review' "$tmp/a"
grep -qx 'review_required' "$tmp/b"
[[ "$(psql_fixture -qAt -c "select count(*) from ravdic_ai_receipt_private.claims where external_report_id='fixture-cross-race'")" == 1 ]]
[[ "$(psql_fixture -qAt -c "select bool_and(ravdic_ai_receipt_private.status(request_id)='review_required') from public.ravdic_usage_requests where idempotency_key in ('fixture-gate-race-a','fixture-gate-race-b')")" == t ]]
[[ "$(psql_fixture -qAt -c "select count(*) from public.ravdic_usage_settlements s join public.ravdic_usage_requests r using(request_id) where r.idempotency_key like 'fixture-gate-%'")" == 0 ]]
echo 'PASS: competing cross-request receipt waited on exact namespace advisory lock, one claim retained, both requests quarantined, no settlement'
