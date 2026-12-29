# EvoAI Cloud — independent server preflight (development review)

Observed 30 December 2026. This is the independent server-side preparation of the promised EvoAI Account & Cloud Ready integration. It is not the client handoff, client integration, or a release. The published account and AI Studio remain unchanged.

## Current evidence
- The main RAVDIC project has the existing Supabase Auth identity, stable `ravdic_profiles.user_id`, roles, permissions, a product registry and an existing `evoai` product key (development). Do not create another identity or another EvoAI product key.
- Existing profile columns have username, display name, avatar references, bio, language, timezone and timestamps. The existing product-access function combines user permissions, granted product access, expiry and product status. Extend its existing entitlement architecture, not a second account store.
- Existing account/session read APIs are present. A dedicated EvoAI device registry, Telegram account-linking schema, subscription and entitlement module were not observed in the inspected application namespaces. Presence of an Auth session is not proof of device enrollment.
- Shared billing schema has currencies, service/versioned pricing, ledger, requests, reservations, settlements, payments and reconciliation. The working commercial flags remain disabled, with no enabled providers or active price records. No separate EvoAI wallet is proposed. An existing table or function is not evidence that production billing is enabled.
- Deployed Edge functions observed are AI Studio GenAPI/research, diagnostics and the narrow gallery pilot. They are not a verified general EvoAI AI proxy. The Selectel character runtime and actual Telegram transport require their own authorized evidence; current status is not established by Supabase metadata.
- No EvoAI Desktop repository or integration handoff was available from accessible repository/library inventory. The client-ready release, versioned OpenAPI and file-level client contract must be checked before modifying the client or finalizing endpoints. The legacy application and existing bots must not be changed based on guesses.

## Independent preparation in this branch
A provisional, rollback-only account snapshot review reuses the authenticated Supabase subject, live session and existing EvoAI product access. It does not create identities, grant products, link Telegram, create wallets, or activate a new login. It requires an explicit expected subject, rejects revoked/expired sessions, enforces MFA when enrolled, and returns a bounded own-profile snapshot only behind an empty disabled pilot gate. Public RPC remains ungranted in the review. The name/shape is provisional until the client integration handoff is available.

## Release boundaries
One common account/permission/financial kernel, isolated product namespaces and separate per-user/per-character memory; no automatic upload of local files, workspace content, recordings, keys or system logs. Local actions stay on the authorized device. Cloud runtime is event-driven with opt-in, permission and budget checks before every paid action. All production writes, paid calls, migration/backup and deployment remain separate approval gates. No live changes were performed for this branch.

## Evidence classification
PASS only for the exact synthetic/local tests when reported. Existing reusable schema is an audit observation, not EvoAI integration readiness. Actual client, device enrollment, Telegram linking, real provider receipts, payment and subscription flows, cross-device migration, load and 72-hour tests remain blocked/not tested until their dependencies and explicit permissions are available.
