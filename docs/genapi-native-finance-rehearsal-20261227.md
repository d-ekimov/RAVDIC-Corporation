# Partial native PostgreSQL accounting rehearsal (2026-12-27)

**Disposable CI fixture, no rollout, no production data, no production connection in CI.**

## Scope and provenance

The repository's main branch (63db6130a0aa28e43c7ca43257d2fd4aa0061106) and existing infrastructure, finance-read, bonus-balance and original auth review branches do not contain the base finance migrations. The four checked-in SQL migrations address direct dialogues, CMS media, diagnostics and sessions. The existing `tests/serve-finance-read-rehearsal.cjs` is browser synthetic transport, not a financial transaction test. Prior rollout reports reference a native synthetic rehearsal but its complete SQL/restore is not in this checkout. We did not retrieve private backups or user/device files.

With narrow read-only permission, selected **11** finance tables' exact column types, nullability, defaults, generated expressions, check/unique/PK constraints, intra-slice FKs, and actual trigger/routine definitions were extracted from `pg_catalog` without reading any table rows. The source project was main RAVDIC Cloud, not Staging. The fixture contains 75 local constraints, 22 actual triggers and 10 actual routine bodies. All 11 foreign keys to excluded product/auth/currency/unit/wallet/ledger tables are explicitly commented out in the test fixture; the constraint trigger is recreated from its actual trigger definition. Nonessential indexes, RLS policy/role environment, unrelated functions and full authorization lifecycle are NOT restored. PostgreSQL fixture is native, but it is **not a full schema restore** and cannot validate money balances or external FK/role policies.

`native-fixture.sql` is an isolated SQL test fixture, NOT a Supabase migration. It refuses to run outside the dedicated local-socket database named `ravdic_native_fixture`. The branch-only GitHub Actions workflow starts a disposable PostgreSQL 17.5 service container, sends SQL via local container `psql`, uses only synthetic UUIDs/rows and no production keys. Network in CI is used only for checkout/runtime/container dependencies; no Supabase, GenAPI, or external provider calls. No test creates real Auth users, currencies, wallets, or money.

## Native evidence

The actual `ravdic_calculate_service_price`, `ravdic_record_usage_item`, `ravdic_get_usage_totals`, `ravdic_guard_price_history`, immutable history triggers, `ravdic_hold_has_consumed_usage`, `ravdic_guard_consumed_hold_closure`, `ravdic_record_provider_report` bodies execute in native PostgreSQL. All selected routine PUBLIC grants are revoked, matching the observed postgres-owner-only ACL; this does not establish full hosted authorization.

Tested cases:
- Actual version guard rejects historical backdated price insertion; a later price version is permitted, and actual record_usage_item uses manually populated original snapshot IDs, returning same ID for identical retry and rejecting differing quantity.
- Native numeric numerator/atom calculations at 1 fractional token and 1000 input + 1000 output, distinct markup. Native div/mod reference demonstrates exact carry; exact settlement accounting CHECK rejects an inconsistent synthetic remainder. This is **not** a call to ravdic_complete_usage_request.
- Actual deferred consumed hold guard refuses transition of expired synthetic hold when an execution marker exists but no usage report. It permits matching synthetic zero settlement record. This validates guard behavior only, not balance changes, financial capture/release, expiry scheduler or actual cancellation function.
- Two real competing database transactions attempt identical receipt against same request; the second is observed waiting on a lock and receives the same report UUID. Conflicting same-ID JSONB and cross-request ID reuse remain accepted as separate evidence by current actual core, confirming the need for a narrow receipt reconciliation gate before charging.
- Existing pure BigInt synthetic tests run separately; they do not prove live provider usage.

## Remaining full-kernel blocker

No checked-in source/complete schema-only fixture exists for the actual production finance base in the inspected repository branches. Do not invent missing wallet/auth/audit/restriction functions or stub them into a passing “native” balance test. Before pricing/spending approval, obtain an owner-authorized and properly isolated **schema-only** source with actual functions, all constraints/indices/triggers/ACLs/RLS, Auth dependencies, product access, currency precision, currency/hold/wallet/ledger, funds allocation/entries, billing accumulators, resolution/reconciliation modules and extension dependencies. No real rows or credentials in Git/CI.

Restore it in a dedicated disposable database and verify the exact migration/ACL inventory. Then establish synthetic Auth identities, grants, product, currencies, wallets and prices only within this fixture; activate temporary synthetic spend flags there, never hosted. Test actual create_usage_request price snapshot assignment and idempotency, exact reserve/claim/record/complete/cancel and accumulator behavior, two simultaneous competing reservations on the same limited wallet (one succeeds, no negative/reserved overspend), consumed/unknown timeout/reconciliation, immutable receipts, overrun and exact ledger/hold/accumulator invariants under concurrent repeats. Test role denial and actual narrow worker wrapper when implemented. No deployment until the separately approved review and real provider usage/charge receipts; no automatic recovery of ambiguous paid dispatch by retrying.

This branch does not contain a migration to apply, any currency/spend activation, production financial operation, secret, or application release. The CI workflow is branch-only, not for release merge.
