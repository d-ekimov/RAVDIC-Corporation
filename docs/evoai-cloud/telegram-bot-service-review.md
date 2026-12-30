# Telegram bot bridge service candidate (067, isolated, not deployment authority)

This builds on the installed-by-owner disabled SQL contract from 066. No production service, existing poller, database roles, account/key storage or Caddy is modified by this review. The SQL identity draft explicitly rolls back. The two processes are independent; only each bot's own socket/DB role is reachable by its process.

| Scope | Evo | Vexa |
|---|---|---|
| Linux user and primary group | evoai-tg-evo | evoai-tg-vexa |
| RuntimeDirectory | /run/evoai-telegram-bridge-evo | /run/evoai-telegram-bridge-vexa |
| Unix socket | ingress.sock | ingress.sock |
| DB login | ravdic_evoai_telegram_evo_login | ravdic_evoai_telegram_vexa_login |
| DB SET LOCAL ROLE | ravdic_evoai_telegram_evo | ravdic_evoai_telegram_vexa |

Every runtime directory is exactly service UID:GID, mode 0750; the socket exactly service UID:GID, mode 0660; neither group can modify its directory. No TCP listener or Caddy exposure. Root-controlled future drop-ins may add **both** bridge groups to the existing single getMe-verified poller (because that one existing process serves both configured bot identities), but never give either bridge user membership in the other group, poller group, gateway group or access to the poller data. Poller changes and restart are explicitly **not part of this candidate**. Existing bot identity verification must use the current actual getMe identities; historical fixture usernames are not a substitute.

The sample systemd template is default disabled and condition-gated. It is not installed. Before future deployment, a separate reviewed root-owned drop-in would set the correct project ref and both process flags `EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED=true` AND `EVOAI_TELEGRAM_BOT_BRIDGE_APPROVED=true`. No raw secrets in the environment. The exact fixed credentials inside systemd's private `CREDENTIALS_DIRECTORY` are:

- `telegram-db-url`: one dedicated role's PostgreSQL URI only, port 5432, database postgres, direct or verified Supabase session pooler hostname. No options in URI; TLS always rejects invalid chain/hostname. Pooler role includes the matching nonsecret project ref.
- `telegram-db-ca.pem`: project DB root CA certificate from the authorized dashboard.
- `telegram-proof-key`: canonical Base64 of the separate shared 32-byte V2 proof key (same key used by gateway proof generation; nothing to do with bot token or provider keys).

Credential directory is canonical, owner root or service UID, denies group/other, contains exactly those three basenames; files are canonical regular protected files, no symlinks, bounded read, owner root/service UID. No issue keyring, request-digest key, account/rate/sync keys, token, admin DB password or service-role key may be copied into bridge. Each bridge DB credential is distinct. Credential bootstrap is **not included**, no actual keys generated. The protected credential source directory for each systemd unit is root controlled (0600 files, root-owned 0700 directories). A future review must verify actual systemd credential copy ownership/mode against target OS.

The SQL review creates only NOLOGIN role identities then checks each sole membership (ADMIN false, INHERIT false, SET true); no direct namespace access and no other/Gateway role. It rolls back. Future exact owner-authorized bootstrap must independently create each login credential securely (random unique, hidden input, SCRAM) and activate LOGIN only after review, never logging a password or URI. PostgreSQL 17 creator admin-only bookkeeping is allowed only for the role creator, without SET or INHERIT. The service validates actual connected role, scope and membership before binding and before every acquired DB connection, then uses the existing runtime's fixed SET LOCAL ROLE on each transaction before any bot function. Role drift fails closed; no cross-role operation. Startup readiness is a metadata/SET+ROLLBACK check, not a Telegram event or actual user query. The database pilot remains a separate independent gate.

No live TLS, systemd launch, poller integration, owner-approved credential bootstrap or real Telegram test is verified by local CI. The test launches separate Node child processes against disposable PostgreSQL via explicitly injected fixture-only loopback config (not available via CLI/env), tests actual protected file and socket metadata, scoped DB membership/revalidation and Unix protocol, and checks no TCP listen by those processes. Existing Auth/Account/Sync/BFF and Telegram proof regressions are included. Before enabling actual pilot: verified fresh backup + exact owner authorization, independently inspect service UIDs/groups, fixed paths + service manager credential handling, secure root files + exact current DB role metadata, CA verification, no public listener, both bots and gateway closed, existing service unaffected, then exact bounded single-subject pilot with a rollback plan.
