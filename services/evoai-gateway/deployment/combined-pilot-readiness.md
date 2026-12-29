# Closed account + sync package (review only)

The account gateway, server-only browser authorization, and sync module are separate opt-in gates. Default configuration starts a disabled local listener. Nothing in this branch installs or enables production.

- The closed account allowlist and current product access are both required; ordinary upstream credentials never go to the desktop.
- BFF mode requires a dedicated HTTPS callback and explicitly approved server-only login. The prior short-lived flow remains disabled or separate; provider refresh credentials are encrypted and retained only after explicit consent.
- Sync requires a separate cursor key, server consent per authenticated registered device, and a fresh per-category epoch. Unknown projections are rejected. Current reviewed categories are local profile preferences, selected UI settings, and emotion only. No account-wide profile or financial mutation occurs through product-local preferences.
- Do not use database superuser or service-role credentials in the gateway process. Provision a dedicated TLS login with only the reviewed gateway role. Keep keys outside files committed to Git. The reverse proxy must overwrite trusted proxy headers, enforce TLS, suppress authorization/query logs, and reject oversized requests.

Preconditions for any real installation: fresh protected database and private object backup, successful recovery rehearsal, exact schema/ACL preflight, approved host/callback/Cloudflare configuration, verified key management and dedicated login, explicit time-bounded pilot subject approval, and a compatible client. Rollback reviews keep the modules disabled and preserve existing shared account data. Never copy production user data into fixture CI. Test actual Google login and device consent with the explicitly approved pilot before general availability.
