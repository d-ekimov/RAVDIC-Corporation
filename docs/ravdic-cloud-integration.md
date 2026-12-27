# RAVDIC Cloud integration — candidate (2026-12-26)

> **Актуальный статус 27.12.2026:** [итог опубликованной интеграции и проверок](production-review-20261227-ru.md). Дальнейший текст — исходный исторический план, а не текущий статус.

**Review branch only. Not a production release.** The current user instruction is to use the main RAVDIC Cloud project for the eventual integration and reserve Staging for future use. The candidate must not contact the main project until a reviewed build activation. Existing site versions, existing account UUIDs and data, and payment settings remain unchanged.

## Current structure
- `shared/ravdic-cloud.js`: one client boundary, official pinned Supabase JS, PKCE, verified user, profile, permission and MFA checks, explicit session persistence and strict same-origin return destinations. Sensitive mutations use short-lived verified-session bindings, outgoing token checks and immutable per-client storage mode. Non-persistent tabs use isolated SDK channels and navigation does not change the selected persistence mode. The planned production target is hard-coded and live use is disabled for this candidate.
- `ravdic-auth.js`: shared public header, safe display of current profile, available links, sign-out, RU/EN and responsive menu. A link is not an authorization boundary.
- `auth/assets/ui.js`: existing Auth and Account pages, forms and translations; auth flows are wired but provider access stays unavailable until configuration is verified. Recovery-only password flow, separate email OTP/TOTP, safe return destinations.
- Account profile changes use an exact allowed field list, owner ID and version check. Product access, wallet and ledger candidate reads use owner filters and honest unavailable states; no financial writing. Signed-in password reauthentication and secure email-change UI are gated off until reviewed mail configuration. Linked OAuth identities are rendered from the current verified user only; manual linking remains unavailable. Avatar upload is implemented as a reviewed, disabled candidate against the existing avatar bucket: explicit public-image notice, validated new own object path, no overwrite or arbitrary deletion. Subscriptions, devices, notifications, and unverified settings remain disabled.
- `admin/access.js`, `admin/app.js`: verified identity, permission and AAL2 checks. User/audit read adapters remain disabled in the live candidate until backend checks are verified. No live administrative writes or financial operations enabled. CMS editor, published public adapter, support, role/product controls and overview use separate reviewed activation gates. Existing product-grant behavior changing terms remains disabled pending explicit review. All 14 sections' existing layout remains.
- `docs/auth-email-templates/`: draft bilingual inline-style email templates. Not installed or sent.
- `tests/`: node synthetic tests and loopback preview. Test fixture is expressly not real authorization. Never publish or expose its local server.

## Audit and release gates
1. The production portal currently renders interface-only Auth/Account/Admin; observed on the existing published website. RAVDIC cloud database, existing account registration trigger, profiles, roles, permissions and read-only access patterns already exist. Reuse these, do not introduce a parallel identity or financial system.
2. Before any risk-bearing change, securely capture the existing database schema, data and custom Auth/Storage policies, Auth/provider configuration and separately Storage object bytes. Verify recovery into a disposable isolated environment, including two owner UUIDs and hashes of fixture files. Production and Staging have different schemas; do not treat Staging as a backup. Never put backups, credentials, private records, access tokens or secrets into Git. Existing free project plan does not include scheduled backups.
3. Enforce server-side MFA and authorization for administrative routes, test with actual signed synthetic Auth sessions and exact role grants, then verify both owners can access and recover their account before activation. Never rely on a frontend check.
4. Production email and Google providers are enabled; custom SMTP is not configured. Do not send live registration emails until a transactional SMTP sender is verified. Preserve the existing Site URL and redirects until migration; add only reviewed exact targets. Do not put an OAuth Client Secret or SMTP password in public code. Turnstile must remain enabled in production. Provider settings differ across projects.
5. The AI Studio checkout already uses RAVDIC Cloud. Do not replace its session/history or transfer test credits to real money. Its callback currently assumes a GitHub Pages path; the custom domain requires separate route testing. Supabase OAuth Server is presently disabled; no cross-domain SSO or experimental production setup has been activated.

## Testing
From repository root, run `node --test tests/*.test.cjs` (on Windows PowerShell, expand file names explicitly if the shell does not expand globs). 74 local synthetic/static tests passed at the current checkpoint. Additional isolation and restoration checks are tracked separately. Tests use stubs and do not send mail, authenticate real users or generate costs.
Run `node tests/serve-synthetic-preview.cjs` for signed-out browser preview at 127.0.0.1:18765/RAVDIC-Corporation/. Run with `--signed-in` in a fresh loopback instance for a clearly synthetic confirmed account. The server serves the exact interface files but replaces the shared transport and prevents external network requests using CSP.
Browser checks: public entry to login, Account access refused without session, signed-in sample menu, profile RU and EN, wallet unavailable without verified data, AAL1 refusal for Administration. Mobile check at 360×800 found topbar overflow; after fix page client width and scroll width both 345px; public account menu also fits.
Isolated PostgreSQL 17.5 rehearsals: 62 server-MFA checks (including exact guarded rollback) 13 CMS checks, 42 private-support checks and 38 administrative overview checks with synthetic identities, not signed Supabase sessions. Not verified: real email, confirmation, OAuth, reset, TOTP enrollment and recovery; end-to-end account writes and cross-user RLS with genuine tokens; production database restore; complete cross-domain SSO; all admin and CMS routes; no actual deployment.

## Safe backup/rollback
Use the official CLI backup/restore procedure and the installed version's help, with owner-authorized secure credential entry on the backup host. Capture roles, schema, data, custom Auth/Storage changes, function definitions and ACLs, migration metadata, and separately object bytes. Record encrypted off-repo artifact hashes and verify in a disposable restore. Do not copy production keys or secrets into Git or chat.
Rollback of the frontend means returning the previously known commit only after compatibility has been verified; rollback of SQL means reviewed inverse migrations or tested recovery, not an automatic destructive down migration. Keep the existing AI Studio Auth route and financial operations unaffected. No deployment until owner reviews the test results and rollback.

## References
- https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore
- https://supabase.com/docs/guides/auth/auth-mfa
- https://supabase.com/docs/guides/auth/auth-email-templates
- https://supabase.com/docs/guides/auth/auth-smtp
- https://supabase.com/docs/guides/auth/concepts/redirect-urls
