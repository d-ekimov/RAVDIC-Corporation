# Telegram gateway wiring (isolated review, default disabled)

This branch is **not deployment authorization**. It includes a real gateway-side deterministic issuance codec and existing account HTTP route wiring, but no working bot configuration, production database installation, Caddy route changes or actual secret provisioning. The prior independent DB pilot and begin/idempotency schema remain rollback-default review files.

## Explicit service configuration

Existing account gateway configuration is unchanged. With gateway enabled, Telegram remains off unless both `EVOAI_TELEGRAM_ENABLED=true` and `EVOAI_TELEGRAM_APPROVED=true`. With Telegram off, no Telegram keys are read and all `/v1/telegram/` listener routes return 404. The production reverse proxy must continue denying those paths until separately authorized. Even after listener wiring, the independent DB control/subject expiry gate is required.

The service manager supplies a private `CREDENTIALS_DIRECTORY` and exactly these file paths; file mode must deny group/other access, owner root or service uid, no symlinks, fixed basenames. Only the gateway process sees issue/digest keys. The proof key needs a separate restricted service credential in the verified bot bridge; it must never be embedded in the app, SQL, logs or environment raw value.

| Configuration | Credential basename |
|---|---|
| `EVOAI_TELEGRAM_ISSUE_KEYRING_FILE` | `telegram-issue-keyring.json` |
| `EVOAI_TELEGRAM_REQUEST_DIGEST_KEY_FILE` | `telegram-request-digest-key` |
| `EVOAI_TELEGRAM_PROOF_KEY_FILE` | `telegram-proof-key` |
| `EVOAI_TELEGRAM_ACTIVE_ISSUE_KEY_VERSION` | Active version name in canonical issue keyring (not a file) |

The issue keyring is a canonical compact JSON object version -> canonical Base64 32 random bytes, up to 8 retained versions. Digest and proof credentials each contain canonical Base64 32 random bytes. All materials must be distinct from one another and the existing account/rate/sync/privacy keys. These are configuration names, not real secrets. Use separate privileged provisioning and `LoadCredential` for actual files; do not broaden filesystem permissions.

## Deterministic issuance / replay

Request digest is HMAC-SHA256 with the independent stable digest key over ASCII domain `ravdic-evoai-telegram-begin-request-v1\0` and ASCII bounded Idempotency-Key. It stays fixed across active issue-key rotation. The reservation binds request digest, exact authenticated app session UUID, attempt UUID, expiry and issue key version. Same-session retries retain the original version; another session reusing the digest receives 409. Do not remove an issue key version while a valid retained reservation needs it. Rotation of the stable digest or shared proof key needs a separate reviewed migration or closure of all outstanding attempts.

The versioned issue key derives token and code via separate domains `ravdic-evoai-telegram-link-issue-v1\0` and `ravdic-evoai-telegram-code-issue-v1\0`, input attempt UUID bytes + NUL + session UUID bytes + NUL + request digest, with NUL + uint32 big-endian counter appended for rejection-sampled unbiased code. Token is 32 digest bytes in unpadded Base64url; code is six ASCII digits. Proof MAC is HMAC-SHA256(shared proof key, ASCII `ravdic-evoai-telegram-link-v2\0` + attempt UUID bytes + NUL + SHA256(token ASCII) + NUL + code ASCII). The tested synthetic proof vector matches the separate Python bridge contract. Neither raw token, raw six-digit code nor raw Idempotency-Key persists in DB or is logged. Only authenticated gateway begin returns the raw values in the existing client envelope, never sessionId, request digest or key version.

## Acceptance and remaining work

The isolated workflow runs prior account/BFF/sync regression, protected configuration and real non-network launch using fictional keys, plus real disposable Auth/Postgres and loopback HTTP for begin, status, confirm, cancel and unlink. It checks default absence of route, no fixture proof endpoint, exact wire body, proxy token, concurrent replay, access refresh, cross-session conflict, key rotation replay, expiry, collision rollback and grants.

Production still requires reviewed bot bridge and separate NOLOGIN ingress role membership/login setup, guarded installer, fresh verified backup, explicit account/time-limited pilot scope and DNS/TLS/Caddy checks. Do not apply these SQL review files or enable the route on a live service from this branch alone.
