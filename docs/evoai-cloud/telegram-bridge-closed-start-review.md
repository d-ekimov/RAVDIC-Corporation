# 072 closed runtime-only Telegram bridge start/stop review

Not deployment authority. Existing 070 release and two isolated Linux users/groups may be installed by owner, but this branch does not start anything. Exact owner metadata for this installation: Evo UID992/GID985, Vexa UID991/GID984, each only its primary group. Both installed template instances were independently confirmed disabled, inactive (PID0), no drop-ins, exact fragment and RuntimeDirectory, no supplementary groups. No production secrets or user rows accessed by this review.

## Separate owner-reviewed closed startup

Only after a successful separate credential bootstrap, verified current backup/metadata, and explicit owner approval, stage these two reviewed files outside the immutable installed release: `deploy/start-telegram-bridge-closed-review.py` and `deploy/telegram-bridge-closed-metadata-review.mjs`. Verify exact checksums. As root, invoke:

```
python3 start-telegram-bridge-closed-review.py --start-closed-reviewed /review/path/telegram-bridge-closed-metadata-review.mjs EXACT_HELPER_SHA256
```

The operator personally enters the existing MAIN RAVDIC Cloud **database administrator password** at a hidden terminal prompt, not sudo password. It goes only to the checksum-verified root metadata helper via a private pipe, never chat, argv, environment or logs. The helper connects only to exact MAIN session pooler on port5432 with existing root-owned CA, verifies TLS chain/hostname, actor postgres, exact six RLS Telegram tables and dedicated role scopes. It checks control disabled and existence-only emptiness of other five tables; no user/account content queried. Holds metadata/advisory transaction plus SHARE locks on only these six new Telegram tables throughout startup; concurrent gate writes blocked. No SQL row mutations. Role scope revalidated after both starts, then ROLLBACK and release. A 50-second startup cap is strictly below 75-second idle transaction cap. If DB unavailable, scope/gate differs, or lock cannot be acquired, stop closed without launching. No weakening dedicated role or new DB function.

Preflight also verifies installed exact 070 source SHA256s, package lock, root immutable files, unit hash, root-only credential source metadata/ACL (not credential values), exact primary UID/GID and no supplementary groups, original poller not in bridge groups. Must have no existing runtime sockets, persistent approval markers, drop-ins or enabled instances. No old poller credentials read; no model/Telegram API calls, no group changes, no poller start/stop/restart.

The root wrapper creates only its runtime objects: root-owned review directory `/run/evoai-telegram-bridge-approval`, two root-only markers, two exact instance drop-ins beneath `/run/systemd/system`, checksum-verified metadata helper copy and inode-bound state manifest. Drop-ins reset the original persistent ConditionPathExists and require only the exact runtime marker; explicit process approval+enable env flags apply only for this boot, project ref fixed. Original unit is unchanged, source credential directory contains only db-url, db-ca.pem and proof-key, no persistent approval marker. No systemctl enable or permanent override. It daemon-reloads systemd then starts only the exact two bridge instances; no second poller.

Ready means both instances still UnitFileState disabled, active/running, exact user/group and root-owned fragment/drop-in, service process UID/GID/groups exact, runtime dir0750/socket0660 owner/group exact, no extra runtime entries, actual process-owned Linux Unix LISTEN exactly its private socket and **no TCP LISTEN**, actual service-manager credential copies inspected via process-root metadata: readonly tmpfs/ramfs nosuid/nodev/noexec; exact service-owner 0500/0400 or root-owned 0550/0440 with one named service UID ACL and no group/other access. No socket request or actual Telegram event is sent. Poller account/group metadata unchanged. Only then release closed gate metadata lock and print `BRIDGE_CLOSED_RUNTIME_READY_TWO_UNIX_LISTENERS_NO_POLLER_OR_BOOT_ENABLE`. These listeners can be accessed by their own service/group only; existing poller is not yet a member and no real link pilot is enabled.

## Stop / rollback

While this closed runtime review is active and Telegram DB gate remains disabled, a separately authorized stop can execute:

```
python3 start-telegram-bridge-closed-review.py --stop-closed-reviewed
```

It validates the root-only state manifest, exact path identities, marker/drop-in content and unchanged unit scope; only units recorded attempted by this invocation are stopped, then verify inactive and removed runtime sockets. Remove only exact own runtime files/directories, daemon-reload, verify both disabled/inactive without drop-ins. Failures during start use the same path-bound cleanup. If identity/content/unit state changed or cleanup cannot be verified, emit `BRIDGE_CLOSED_START_RECONCILIATION_REQUIRED`, preserve unexpected state for operator review; no blind deletion or restart. Reboot removes runtime drop-ins/markers, installed instances remain disabled. Do not use this as a substitute for closing a later *active* Telegram data pilot: that later phase has its own owner-approved rollback (DB gate closed first).

## Existing single poller later integration (not part of this review)

Use the existing single evoai-telegram.service, not a second poller/getUpdates consumer. Exact current Evo/Vexa getMe identities must be verified against configured actual handles/IDs, never historical fixture handles. Offline adapter integration must be anchored to authorized exact deployed source, preserve existing durable cursor and update types, group/voice/ordinary dialogue behavior, intercept only private linking enrollment/proof and avoid model/provider fallback or logging. Runtime-only supplementary groups for the existing combined poller and its one restart need separate approval, preserving prior configuration and work state. No user link attempt until separate allowlist/gate activation and owner pilot approval.

CI tests actual disposable Auth/Postgres role and metadata lock, concurrent gate write blocked, pre/post role drift denied, rollback no user data; synthetic runtime-only lifecycle rollback/tamper with exact paths; actual Linux Unix-versus-TCP process listener metadata and root-owned readonly credential ACL metadata. Actual Bethany service-manager startup, production TLS/password handshake, bot events and pilot remain unexecuted by CI.
