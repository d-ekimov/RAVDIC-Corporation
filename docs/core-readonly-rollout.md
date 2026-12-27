# First release: read-only RAVDIC core

Status: maintainer approved the first read-only release with Google and the existing shared signup policy left open. This branch activates the bounded core configuration; the public deployment must still be verified.

## Scope

- Existing-account login and PKCE callback, verified MFA challenge, local logout.
- Own profile, wallet and product access reads, administrator user list and audit reads.
- The administration menu is absent before verified access. An ordinary account is denied at the server even with MFA.
- Registration, recovery, profile edits, avatar upload, MFA enrollment/removal, account changes, support, CMS, roles, product assignment, financial actions and aggregate admin modules remain unavailable.
- The browser policy is defense-in-depth; server-side Auth, RLS and RPC permissions remain authoritative.

## Shared Auth decision (required before enabling Google)

The RAVDIC and AI Studio applications share an Auth project. Hiding the RAVDIC registration form is **not** a server-side restriction on new accounts. Google OAuth may create a new account if the shared Auth policy allows it. A global signup restriction can affect AI Studio, including its mobile application. Do not silently change shared signup settings or claim this is an existing-account-only release until the policy is checked and the owner chooses the intended behavior. The maintainer selected keeping the existing signup setting enabled. New Google users may join as ordinary accounts; the server signup trigger assigns the ordinary user role. No shared Auth setting is changed.

## Release sequence

1. Confirm the approved scope, existing Pages repository/base revision, allowed callback, production CAPTCHA hostname, and Google/signup decision. Confirm separately that no working AI Studio login or mobile work is changed.
2. Check the current server authorization and all disabled module grants. Do not enable mutation grants, change account roles, or touch Staging.
3. On the draft branch, enable only the approved core live and UI configuration. Run the existing suite and tests for blocked auth and edit routes; verify exact branch diff contains no private owner identifier, token, or backup.
4. Review the release/rollback with the maintainer; merge only the reviewed revision. Verify the Pages deployment and actual public URLs in a fresh browser.
5. Existing owner manually verifies CAPTCHA, sign-in, MFA, own profile, admin list and audit. Confirm the direct URL without a session exposes no navigation/data, and ordinary server claims are denied. Confirm existing AI Studio login remains available. Do not create real test users or alter any user's records.
6. If a criterion fails, disable/revert the release-only frontend activation in a new reviewed commit; validate the restored Pages build. Preserve all working accounts and database protections. Do not reset the shared Auth project or roll back MFA protection simply to address a UI issue.

## Evidence

The closed owner preview passed real sign-in/MFA and the user-list UI; server read denial was independently verified for an ordinary AAL2 account. The revised guest and synthetic authenticated views show the expected menu, journal, profile, and security states. The synthetic network test exercises the narrow core allowlist with activation simulated in memory. Preview permissions and listeners were removed. The signup switch was verified enabled and the incoming-account trigger verified to assign the ordinary user role. Public deployment and fresh browser acceptance remain to be verified.

