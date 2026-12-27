#!/usr/bin/env bash
# Native concurrent receipt test against only the GitHub Actions service container.
set -euo pipefail
: "${POSTGRES_CONTAINER:?CI disposable PostgreSQL container ID required}"
psql_fixture() {
  docker exec -i "$POSTGRES_CONTAINER" psql -X -U postgres -d ravdic_native_fixture -v ON_ERROR_STOP=1 "$@"
}
test_dir="$(mktemp -d)"
trap 'rm -rf "$test_dir"' EXIT
[[ "$(psql_fixture -qAt -c "select current_database() || ':' || (inet_server_addr() is null)::text")" == 'ravdic_native_fixture:true' ]]
# First transaction locks the real request row in ravdic_record_provider_report.
# The other uses a separately observed server session. Do not rely on timing alone.
docker exec -i -e PGAPPNAME=fixture_receipt_a "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d ravdic_native_fixture -v ON_ERROR_STOP=1 \
  -c "BEGIN; SELECT public.ravdic_record_provider_report('00000000-0000-4000-8000-000000000025','synthetic-receipt','{\"input\":1,\"output\":0}'::jsonb); SELECT pg_sleep(8); COMMIT;" >"$test_dir/a" &
a=$!
for i in {1..40}; do
  if [[ "$(psql_fixture -qAt -c "select count(*) from pg_stat_activity where application_name='fixture_receipt_a' and wait_event='PgSleep'")" == 1 ]]; then break; fi
  sleep .1
done
[[ "$i" -lt 40 ]]
docker exec -i -e PGAPPNAME=fixture_receipt_b "$POSTGRES_CONTAINER" psql -X -qAt -U postgres -d ravdic_native_fixture -v ON_ERROR_STOP=1 \
  -c "SELECT public.ravdic_record_provider_report('00000000-0000-4000-8000-000000000025','synthetic-receipt','{\"output\":0,\"input\":1}'::jsonb);" >"$test_dir/b" &
b=$!
observed=0
for i in {1..30}; do
  if [[ "$(psql_fixture -qAt -c "select count(*) from pg_stat_activity where application_name='fixture_receipt_b' and wait_event_type='Lock'")" == 1 ]]; then observed=1; break; fi
  sleep .1
done
wait "$a" "$b"
[[ "$observed" == 1 ]]
a_id="$(grep -E '^[0-9a-f-]{36}$' "$test_dir/a")"
b_id="$(grep -E '^[0-9a-f-]{36}$' "$test_dir/b")"
[[ "$a_id" == "$b_id" ]]
[[ "$(psql_fixture -qAt -c "select count(*) from public.ravdic_usage_provider_reports where external_report_id='synthetic-receipt'")" == 1 ]]
echo "PASS: real competing receipt transaction observed waiting on request lock; identical JSONB returns same report UUID"
psql_fixture <<'SQL'
DO $$ DECLARE first_id uuid; conflict_id uuid; other_id uuid; BEGIN
 SELECT report_id INTO first_id FROM public.ravdic_usage_provider_reports WHERE external_report_id='synthetic-receipt';
 SELECT public.ravdic_record_provider_report('00000000-0000-4000-8000-000000000025','synthetic-receipt','{"input":2,"output":0}'::jsonb) INTO conflict_id;
 IF conflict_id=first_id OR (SELECT count(*) FROM public.ravdic_usage_provider_reports WHERE external_report_id='synthetic-receipt')<>2 THEN
  RAISE EXCEPTION 'expected conflicting receipt retained separately';
 END IF;
 RAISE NOTICE 'PASS: existing native kernel retains conflicting payload as separate evidence (must reconcile, not charge)';
 SELECT public.ravdic_record_provider_report('00000000-0000-4000-8000-000000000024','synthetic-receipt','{"input":1,"output":0}'::jsonb) INTO other_id;
 IF other_id=first_id OR (SELECT count(*) FROM public.ravdic_usage_provider_reports WHERE external_report_id='synthetic-receipt')<>3 THEN
  RAISE EXCEPTION 'expected cross-request receipt reuse currently accepted';
 END IF;
 RAISE NOTICE 'PASS: actual kernel permits cross-request ID reuse, proving wrapper/reconciliation gate is still required';
END $$;
SQL
