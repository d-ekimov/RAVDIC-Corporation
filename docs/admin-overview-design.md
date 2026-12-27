# Administration overview: narrow data-read candidate

> **Актуальный статус 27.12.2026:** [итог опубликованной интеграции и проверок](production-review-20261227-ru.md). Дальнейший текст — исходный исторический план, а не текущий статус.

**Local candidate only**, not a hosted API. Main RAVDIC Cloud is the intended future deployment project. The existing hosted Staging remains unused. No candidate migration has been applied. Do not treat this as functioning live administration.

## Source and authorization

Read-only main catalogue verified:

- auth.users.created_at is timestamp with time zone, nullable; row ID is non-null.
- ravdic_products includes product_key, name, status; archived is a defined product status.
- ravdic_user_products has unique (user_id, product_key), access_status (active, early_access, suspended, revoked), granted_at and optional expires_at.
- ravdic_has_product_access checks authenticated identity, products.use, active/early_access explicit assignment, unexpired status, non-archived product.
- Existing permissions: users.read (2 configured roles), products.access_manage (2), products.use (5), finance.reports_read (1). These are configuration counts, not user memberships. No user/financial records were fetched for this draft.

Use the current role-based public.ravdic_has_permission function, never an editable JWT metadata role. Each endpoint independently demands a verified Auth identity and top-level AAL2, then the specific existing permission. Never send both metrics as a common response to a caller with only one permission. Do not broaden direct table grants. Both routines are STABLE SECURITY DEFINER with fixed empty search_path, explicit EXECUTE to authenticated only, no anonymous/service_role direct grants. Caller data access is restricted to the returned aggregate columns; no account identifiers, emails, profiles, UUIDs, chat data, balances, or individual dates are returned.

## Metrics that can be implemented

Proposed local draft: supabase/drafts/20261226_admin_overview_candidate.sql.

| Metric/API | Definition | Permission |
|---|---|---|
| ravdic_admin_user_overview(days=30) | count all currently stored Auth account rows; count registration timestamps in [window_start,window_end] for a 1–90 rolling-day range | users.read + AAL2 |
| ravdic_admin_product_access_overview(limit=50,offset=0) | stable product key/name/status and count of qualifying assigned accounts as of transaction time; 1–100 products per page and bounded offset | products.access_manage + AAL2 |

Total accounts means rows currently present in Auth, not unique humans, verified accounts, active sessions, or historical users ever registered. New registrations are derived from created_at, excluding missing/future timestamps and dates outside the bounded rolling period (each day is exactly 24h). Display the returned window/date. Do not manufacture a daily trend or extrapolate to projected users.

Product counts use the same effective access predicate as the current helper: explicit assignments active or early_access, expiry absent or strictly later than evaluation time, non-archived product, and products.use through a role-permission mapping. The table's (user_id, product_key) uniqueness and EXISTS role membership predicate prevent duplicates. A real catalogue entry with zero qualifying assignments returns zero; archived catalogue rows return zero; both statuses are clearly identified. This does not measure active usage, downloads, subscriptions, purchases or revenue. The page returns only product catalogue metadata and integer aggregate counts.

## UI integration contract and truthfulness

- Keep current overview design. Call each authorized endpoint only after the actual backend is deployed and verified. Always use trusted server response; distinguish denied or missing API, loading, error and empty data from a genuine zero.
- Labels: "Accounts in Auth", "Registered in last [N] days", "Accounts with effective product access". Show the rolling window and snapshot time. Do not label them "active users", "live traffic" or "subscribers".
- The product page is limited/paginated. Do not add a visible dashboard total by summing only the current page; the same account may access multiple products.
- Financial metrics remain **not connected**. finance.reports_read exists, but approved revenue/credit/currency/settlement definitions and safe reporting sources are not established. No new finance RPC, balance read, currency conversion, aggregation of different currencies, fabricated zero/revenue graph, or real transaction. Payment activation and financial reporting audit remain independent.
- Activity, events, infrastructure health, CPU/RAM, subscriptions and traffic are unavailable unless an actual authorized source is later connected. No simulated/random counters. No external provider calls.
- User input errors (window/pagination) should not be mistaken for access denied. Clear old counts on sign-out, permission loss, AAL1 or account switch; do not retain another user's aggregate in client cache. Never trust a visible button as access control.

## Local verification and limitations

PGlite 0.3.15 (PostgreSQL 17.5, in-memory), synthetic users/auth claims and synthetic catalogue tables, role-permission predicate equivalent to current implementation. **38 cases passed, 0 failed.** Exact draft SHA256 207bce56f1a1438fbdcc966e168076a42a5b87ca1e285078b9180a680fce8e11.

Tests: independent permission separation, anonymous/ordinary/AAL1/missing/null/unknown AAL and forged metadata denials, bounded time and pagination validation, accurate registration windows including unknown/future timestamps, valid product counts including role duplication and expired/archived/suspended/revoked exclusions, direct table access denied in fixture, fixed search_path/volatility/ACL, and unchanged synthetic account/assignment row counts. This does not prove real PostgREST/Auth, current session revocation or actual distributed concurrent behavior. No live aggregate RPC was called.

## Deployment prerequisites / bounded rollback

- Review existing main catalogue, permission policy and schema drift again before any approved release. Confirm new function names are absent and exact function owner/search_path/grants; do not recreate or grant existing broad tables. Security advisor and direct API cross-account/role/AAL tests in real disposable Supabase stack are mandatory.
- Owner/staff AAL2 enrollment and recovery, backup/export + isolated restore proof, and explicit production deployment approval remain prerequisites. Keep the two current hosted projects untouched during local testing.
- Exact count(*) currently suits the small initial dataset. Re-evaluate cost, indexing and caching at scale; if later caching is needed, never cache a cross-role result under another identity or bypass permission checks. Avoid unbounded historical aggregation.
- Rollback after approved deployment: disable both optional UI paths first, then revoke EXECUTE on these exact new signatures if required. Because functions create no persisted data, dropping only these two exact new functions is reversible after dependency checks and explicit approval. Do not change any table, existing permission, role or user account. Do not apply a rollback to a project where these endpoints are not deployed.

Reference: https://supabase.com/docs/guides/auth/auth-mfa ; https://supabase.com/docs/guides/database/postgres/row-level-security . Design based on actual main catalogue, not fictitious users or financial data.
