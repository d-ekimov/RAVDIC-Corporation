# Account extensions: private support, settings and future device registry

> **Актуальный статус 27.12.2026:** [итог опубликованной интеграции и проверок](production-review-20261227-ru.md). Дальнейший текст — исходный исторический план, а не текущий статус.

**Status: local candidate/design only.** No deployment, no production or staging writes. Main is the intended future target (RAVDIC Cloud). Existing Staging remains unused. The current schema has no dedicated RAVDIC support, notification delivery or device registration tables. This document distinguishes implemented local rehearsal from future proposed designs. Do not show demo data as actual account state.

## 1. Minimal support ticket candidate

File: supabase/drafts/20261226_support_candidate.sql (intentionally outside an automatic migration folder). Uses existing permissions, no new roles or payment logic. On 2026-12-26 the main catalogue provided support.create for five configured roles and support.manage for three. No actual user assignments were fetched or changed. The new draft uses the existing permission helper and existing audit writer; no separate role or audit system.

### Data and access

- One private ticket record belongs to the authenticated user. Request ID scoped to user makes repeated identical submission idempotent; same ID with different content fails. The account ID is derived only from auth.uid(), not a client input or editable metadata.
- Subject and message are bounded (160 and 4000 characters respectively), nonblank, plain text. Suggested initial abuse limits: 5 active tickets and 10 new tickets per rolling day, enforced per account under a transaction advisory lock; review limits before release. The limit is a product choice in this draft, not a confirmed current owner-wide rule.
- Owner can read own ticket and its most recent staff reply. Direct SELECT has owner-and-permission RLS; direct insert/update/delete for ordinary and staff clients are denied. Staff reads across accounts only via the guarded administrative RPC; no public access. No email, webhook, Telegram delivery, model call, or external notice occurs. Staff response is plain text in the account only; there is not a full conversation/thread or attachment feature.
- Staff must hold support.manage and AAL2 for administrative reads and updates. Ordinary support.create works at AAL1, consistent with voluntary MFA for regular users. Neither user nor staff can change roles or financial data through these RPCs.
- Staff can move open tickets into in-progress or resolved, or resolve an in-progress ticket. A resolved ticket requires a reply and is immutable in this draft. Status and timestamp expectation protect against stale updates (including concurrent same-status responses). Preserve updated_at as the raw server timestamp string at full precision; do not reconstruct it from a rounded JavaScript Date. An unchanged update returns false, not a second audit event.
- Only successful staff mutations are audited using the existing writer; audit details contain status transition, no ticket subject/body/reply, passwords or tokens. The staff read endpoint is not a separate read-activity audit. If broader read auditing is required, review it explicitly before rollout.
- Account erasure removes owned tickets via auth.users ON DELETE CASCADE; decide any required legally retained support record policy before commercial launch. Do not silently add an indefinite retention scheme.

### RPC interface

| RPC | Purpose | Authorization |
|---|---|---|
| ravdic_create_support_ticket(request_uuid, subject, body) | Create private ticket, returns ticket UUID | authenticated + support.create |
| ravdic_get_my_support_tickets(limit=25, offset=0) | Paginated private account tickets | authenticated + support.create + own row |
| ravdic_get_support_tickets(status=NULL, limit=25, offset=0) | Staff queue | authenticated + support.manage + AAL2 |
| ravdic_update_support_ticket(ticket_uuid, expected_status, expected_updated_at, new_status, staff_reply=NULL) | Bounded staff response and state transition; false for no-op | authenticated + support.manage + AAL2 |

UI must use textContent (or equivalent escaping), never insert subject, body, or replies into raw HTML. Preserve the existing design/language toggle. Use server-confirmed result, not optimistic fake ticket status. On stale revision, refresh before retry. A support ticket is a private internal account record; submitting it does not mean someone has received, read or answered it. Until deployed and a real end-to-end account test passes, keep the current support control truthfully inactive/unavailable.

### Verified local rehearsal

PGlite 0.3.15 (PostgreSQL 17.5, in-memory), synthetic users and auth claims, stub existing permission/audit API. Exact candidate executed successfully, SHA256 c14f72308b72c4ca808f981056a3737017cff1c2b8cb381ac1a311061f3d812d. **42 checks passed, 0 failed**.

Coverage includes migration execution, RLS/grants, no anonymous/direct mutations, no-permission denial, own and foreign-record isolation, idempotency, text validation, permission+AAL2 enforcement, unauthorized metadata claims, stale status and stale same-status timestamp rejection, staff responses and resolved state, audit without content, active/daily request cap, and exact RPC grants/search_path. This is not a live Auth/PostgREST/Supabase check. The single in-memory DB did not reproduce true concurrent requests. Before deployment, run two-session races, genuinely signed Auth tokens, real existing helper/audit implementation with synthetic users in an isolated compatible Supabase stack, full direct REST and admin UI test, and confirm owner/staff TOTP readiness and recovery.

### Deployment and rollback gate

- Backup and isolated recovery must be verified; review schema/permissions/migration catalogue again. No production change without approved deployment. The draft deliberately fails if name collisions or missing permissions/helpers occur; do not create duplicate objects. Do not activate admin controls before verified staff MFA.
- Verify owner of new routines and table, RLS policies and absence of unexpected execute/table grants in actual target. Confirm service_role has no direct application table privilege and no public endpoints expose support data. Inspect other paths, especially new Edge functions, for bypass.
- Recheck authorization and support behavior in real isolated Auth/REST; secure UI before release, verify text displayed safely and no external action.
- Emergency response: disable support UI/entry point and revoke support RPC execution if necessary under approved change; preserve existing ticket records and review data retention. No automatic drop/truncate. A fresh no-data install may be reversible after dependency checks and explicit approval; once tickets exist, destructive rollback requires approved data preservation plan. No other tables or roles changed by this candidate.

## 2. Notifications — proposal only

Current UI must not imply real notifications or unread counts if there is no approved producer/source. The minimal next stage could be an immutable server-generated private notification table with notification_id, user_id, type from an allowlist, short plain text, timestamp and optional read_at. No arbitrary HTML or user-controlled external link. Avoid storing secrets, OTPs, provider responses, support message bodies or private details in notification previews. Link only to a validated same-origin route/opaque resource reference already accessible to the owner.

- Each user reads only own notifications via RLS and bounded list/pagination. No anonymous or browser create/send permission. Server-created entries only after the actual source event is validated and deduplicated (unique event key scoped by account). No synthetic events masquerading as active notifications. A future mark-read RPC may modify only own read_at, idempotently; keep first version read-only until this capability is implemented and reviewed. No broad UPDATE of payloads or ownership.
- User settings should first reuse existing profile language/timezone; do not create duplicates. Proposed preferences for optional in-app notifications can be stored in a per-account table, with a small explicit key/boolean allowlist and own-row RLS, if the product actually introduces notification sources. Defaults must be specified by the owner/product before launch; preference changes are private and separate from account security/authentication mail that is necessary to sign in or recover.
- No outgoing email, mobile push or Telegram messages from this design. External channels need separately scoped consent/rate limits and operational integration. Display a truthful unavailable state until tested. No hidden or inferred notification defaults.
- Future tests: cross-account SELECT denied including direct API; unauthenticated and client insert denied; duplicate source event creates one entry; no forged recipient; preferences read/write only by owner; optional in-app suppression consistent with settings; no network sends. A real, approved notification event source is prerequisite.

## 3. Future device registration — design only, no QR

The owner canceled EvoAI QR for now. This design does not implement QR, pair a device, start a background detector or activate remote PC access. There is no existing device telemetry evidence, so UI cannot invent devices, last seen, IP/location, battery status, or online/offline state.

- Any future device registration begins with a deliberate signed-in user action and a verified standard authentication mechanism. Use a randomly generated installation identifier scoped to the particular account; record a short user-selected label, created_at, revocation status, and only an authenticated registration/last-confirmed-use time when real evidence exists. No persistent hardware fingerprint, serial number, MAC/IP logging, microphone/camera data or continuously tracked presence.
- A credential, if needed by future Desktop architecture, must be server-generated, random, scoped, expiring, revocable and stored only as a verifier/hash on backend; no raw credentials in app tables, logs or Git, no arbitrary-token URLs. Device operations must verify account scope server-side, including list/revoke; sensitive changes require appropriate reauthentication and never bypass account MFA policy. This is an architectural decision to review before schema/implementation.
- Account device list must use own-row RLS or narrow trusted RPC and return no other user's data. Revocation must invalidate future device actions and check live authorization rather than only hiding a row. Do not promise existing sessions are instantly killed without testing server controls. Revocation/re-registration needs an explicit workflow, no silent background relink. No cross-account access and no capability to control anyone's PC.
- Future tests: two synthetic accounts and two installations, registration consent and scope, duplicate identifier, credential expiry/rotation, revoke and replay after reconnect, wrong-account access, no private reads/writes before connection. QR remains out of scope unless the owner explicitly resumes it.

## 4. Subscriptions and financial controls

No fictional subscriptions, live wallet topups or financial modifications. Preserve existing Account sections and truthful states; existing read-only wallet/product capabilities remain separate. This support draft introduces no payment, subscription, device telemetry, notification delivery, or role management logic.

## Sources

Current main read-only catalogue; Supabase MFA https://supabase.com/docs/guides/auth/auth-mfa ; RLS https://supabase.com/docs/guides/database/postgres/row-level-security ; Auth user data lifecycle https://supabase.com/docs/guides/auth/managing-user-data . This is a proposed design, not an assertion that the hosted functions exist.
