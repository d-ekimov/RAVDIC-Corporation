# AI Studio identity integration — staged architecture decision draft

Status: not deployed; production Auth settings and AI Studio source remain unchanged.

## Current boundary

The existing AI Studio project already uses RAVDIC Cloud for its account data. RAVDIC's new user interface is on a different application path on GitHub Pages; AI Studio also has a separately hosted domain. Same Supabase project does not mean same browser session across origins. Existing AI Studio sessions, exact Auth UUIDs, chats, messages, projects, tasks, private attachments, avatar objects, settings and its existing internal test-credit accounting must survive. Do not copy tokens in links or migrate test credits into money.

## Phase A: compatibility first

1. Preserve all existing AI Studio callbacks and the current Site URL. Review callback generation in the project against both the existing GitHub Pages path and custom root domain. A callback must be derived from an explicit approved origin/path map, not blindly from user-supplied return URLs.
2. Keep the existing AI Studio session storage untouched while the new RAVDIC client is being tested. Test two distinct synthetic accounts, including a stale response after sign-out and a different account signing in. Test email/password, Google, recovery, confirmation and MFA independently. No real model requests or paid generation.
3. Prove that the same synthetic Auth UUID sees its original profile and data. A login through Google must use the existing trusted Auth identity-linking behavior rather than creating duplicate application profiles. Do not enable manual linking. Verify no cross-account data or attachments leak and no new grants broaden data access.

## Phase B: true cross-origin SSO decision

Supabase documents an OAuth 2.1 / OpenID Connect server capable of authorization code + PKCE, with RLS and client_id claims. The current dashboard labels the OAuth Server feature BETA. Treat it as a candidate, not as approved production functionality. For this use case, compare a reviewed Supabase OAuth server integration with a separately reviewed standards-compliant identity broker. Do not roll out either until acceptance and rollback are approved.

Design constraints:
- Register explicit first-party clients and exact redirect URIs, with PKCE S256, state binding, single-use authorization code and nonce validation where appropriate. Public browser clients have no embedded client secret.
- The identity provider authorizes consent at a trusted page; client receives a short-lived authorization code and exchanges it through the documented flow. Never place access/refresh tokens in arbitrary query parameters, shared public tables or unsafe window messages.
- Use short-lived tokens, verified issuer/audience/client identity, and scoped access. Review RLS for OAuth tokens and any client-specific permissions; existing ownership checks must not silently give every client unnecessary access. Admin routes require server-verified AAL2 and current permission.
- Credential reset, revocation and log-out semantics must be defined across clients. Avoid copying browser storage or inventing your own token format.
- Validate error handling: missing/verifier mismatch, replay, callback mismatch, different account in a separate tab, logout during request, token expiry, revoked access, and no new profile on retry. Do not expose private contents before verified session resolution.
- Only after functional isolation and backup/restore review, introduce approved new redirect URIs without removing legacy addresses. Compare headers, account and private file visibility on both origins, then document cutover and rollback. Revert frontend independently only if upgraded schema remains compatible.

## Documentation references

- [Supabase OAuth Server](https://supabase.com/docs/guides/auth/oauth-server)
- [OAuth flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)
- [Auth redirect URLs](https://supabase.com/docs/guides/auth/concepts/redirect-urls)
- [Supabase MFA](https://supabase.com/docs/guides/auth/auth-mfa)

This draft deliberately enables no OAuth Server, provider, session or payment change. Live validation and architecture decision remain pending.

## 2026-12-27 security review
The published OAuth 2.1 docs confirm that OIDC scopes do not restrict Data API/Storage rights. The OAuth access token carries the normal authenticated role plus a client_id claim, so before enabling an OAuth client it is mandatory to review existing RLS, Storage policies and every sensitive RPC for client-specific authorization. In particular administrator, financial, session-management and support staff operations should be direct first-party sessions unless explicitly reviewed for a specific client. Test a valid AAL2 owner token with an unrelated client_id and prove denial, as well as approved-client scoped data access and unchanged direct user sessions. OpenID ID tokens need asymmetric signing; do not rotate shared signing keys or modify legacy URLs without separate rollout and recovery review. See https://supabase.com/docs/guides/auth/oauth-server/token-security .
No OAuth Server/client, Auth settings or AI Studio mobile changes were made. The previous ordinary Edge login after the standalone AI Studio fix was manually confirmed; the custom domain was not reachable from this browser during the final audit, so cross-domain sign-in is not verified.
