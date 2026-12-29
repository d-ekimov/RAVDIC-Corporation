# EvoAI server review package — 30 December 2026

This branch is an isolated, default-disabled integration rehearsal, not a production migration or deployed service. All data and credentials in fixtures are synthetic and local. The SQL files end in ROLLBACK and the disposable CI installs copies only; never use fixture install files against a hosted project.

- Stable core account candidate has already passed individual real Auth, MFA, HTTP, scoped database-role and lifecycle tests on a disposable Supabase stack.
- Eight additional modules are review-only. Their test conditions and projection rules are deliberately synthetic, not an actual client data contract.
- Shared RAVDIC identity remains in existing Auth. No replacement user table or invented wallet balance.
- The fixture gateway role has only the account functions; all unfinished modules are private, disabled, and not granted to the gateway.
- Account service public hosting, existing first-party login UI, rate-limit and versioned secret configuration, approved database restore point, and separately authorized pilot are outstanding.
- Actual projection and digest formats, consent epoch semantics, verified Telegram ingress, real provider catalogs/prices, production workers and privacy fulfilment are outstanding. No paid provider request, payment, real bot message or hidden remote/device task is executed.
- Passing this integrated smoke does not substitute for the per-module tests or actual deployed-client acceptance.
