# EvoAI account gateway (deployment candidate, disabled by default)

This package contains only the account runtime (11 verified API operations and browser consent boundary). The other cloud modules remain unavailable. This is not a public endpoint, and no secret or production host is committed.

Prerequisites for enabling: restore-verified backup and exact approved account-only SQL installation, provisioned restricted database login with membership only in the gateway role, TLS database connection, versioned KMS-injected keys, approved same-origin login UI using existing first-party Auth and MFA, HTTPS reverse proxy configured to overwrite the forwarded identity and marker headers, configured rate buckets. Do not expose the HTTP listener directly; it binds loopback.

Secret files: EVOAI_DB_URL_FILE (dedicated login, TLS enforced), EVOAI_PUBLISHABLE_KEY_FILE (publishable Auth key), EVOAI_KEYRING_FILE (JSON version to base64 32-byte key), EVOAI_PROXY_TOKEN_FILE (at least 32 characters), EVOAI_RATE_HMAC_FILE (base64 32 bytes). Optional EVOAI_DB_CA_FILE. Non-secret configuration: EVOAI_PUBLIC_ORIGIN, EVOAI_AUTH_BASE, EVOAI_AUTHORITY_ID, EVOAI_ACTIVE_KEY_VERSION, EVOAI_LOGIN_PATH, EVOAI_LOGIN_METHODS (site,email only), EVOAI_ACCESS_TTL_MS, EVOAI_REFRESH_TTL_MS, EVOAI_GATEWAY_PORT. EVOAI_GATEWAY_ENABLED and EVOAI_LOGIN_READY must not be true until authorized and UI verified. No logging of query strings, credentials, personal content or provider secrets.

 /healthz is liveness; /v1/health is readiness. The service expects the trusted loopback reverse proxy to supply X-Ravdic-Proxy-Token and X-Ravdic-Client-IP after stripping incoming versions; nothing trusts a browser-supplied forwarding header. The database rate bucket uses a keyed IP digest, no raw IP persisted.

The dedicated first-party browser session must not share ordinary website session state; no upstream bearer to desktop. Current pilot refresh is capped by the verified authority token expiry. Longer-lived renewal awaits approved server-only encrypted upstream refresh implementation.
