# Deployment review — no executable production authorization

Service is disabled by default, listens only on 127.0.0.1. Use a reviewed existing HTTPS reverse proxy on the exact approved first-party RAVDIC origin. Linux systemd template or host-network container: non-root, read-only filesystem, no added capabilities, dedicated credential files. Image digest and npm locks pinned; run actual OS image security review before public release.

Reverse proxy requirements:
- Exact approved hostname, preserve Host, overwrite external forwarding and hop-marker headers with verified local proxy values. If behind Cloudflare, trust client IP only from current official Cloudflare IP ranges; restrict origin ingress, do not trust arbitrary forward headers.
- Route exactly /authorize, /v1/…, /evoai/login and its static assets, /evoai/consent/context, /evoai/consent (legacy only), /evoai/auth/… (BFF only). BFF callback is /evoai/auth/callback; use exact allowlist with provider and first-party Auth, not wildcard. Never publish direct loopback /healthz.
- No caching on gateway/login/callback, no logging Authorization/Cookie/Set-Cookie/hop marker, request/response body, full query or callback code. Review edge/CDN/WAF log retention and redaction, error-log settings and access logs, not just application logs.
- Max request body 12 MiB only for sync push; ordinary account/privacy requests 16 KiB, browser auth requests 4 KiB; timeouts/rate/concurrency caps; no direct listener exposure. Validated TLS to database. Keep content transfers and provider traffic unavailable unless explicitly enabled.
- All optional modules independently default false. Never enable fixture events in production. Require approved BFF, sync, privacy erase/export configuration and compatible client before enabling those routes.

Dedicated login role obtains only membership in the reviewed NOLOGIN role. No database superuser or Supabase service-role token for the gateway. Use separate 32-byte cursor/rate keys, versioned encryption keyring and protected proxy marker. Keep credentials outside repository, image, workflow, command line and browser.

The review SQL files end ROLLBACK and must not be changed/executed against production without owner-approved scope, fresh protected recovery backup, exact read-only preflight and full recovery rehearsal. See ordered-install-plan.md.
