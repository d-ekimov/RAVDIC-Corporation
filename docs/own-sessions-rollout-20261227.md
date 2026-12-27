# Own Auth session management

- Account Security lists current and other Auth sessions, created/updated, optional not-after, total; no physical device claims, IP/user agent, session IDs or refresh-token data. Private snapshot validates own JWT session_id exists and denies OAuth client_id, anonymous and revoked-session claims.
- End other sessions requires explicit user confirmation, uses only Auth scope=others and verified current binding; no scope=global, no real session revoked by assistant. Current session remains, already issued access JWTs can survive until expiry. Other products on same project may be signed out on refresh.
- 19 genuine isolated GoTrue v2.197.0 checks, two synthetic users, revoked other tokens cannot refresh, current and different account can refresh. Browser synthetic cancel/end confirmed, hosted own read gate verified without real revocation.
- Rollback sessionManagementEnabled=false; no schema/record deletion. Reference: https://supabase.com/docs/guides/auth/signout .
