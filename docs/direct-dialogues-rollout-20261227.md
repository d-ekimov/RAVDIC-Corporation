# Direct administration dialogues

- Main RAVDIC only. Actual owner/admin and AAL2 with users.read required to initiate; owner can oversee all; administrator can read only threads they initiated. Recipients can read and reply only to their own thread, no AAL2 required unless account itself requires it. Support-only role denied.
- Immutable messages, nonce idempotency, 20/min actor limit, no bulk send. Generic in-app notifications, admin send audit includes identifiers only; no external mail or Telegram.
- Tested isolated SQL 43 checks, owner to user and user response, administrator to different user, owner review, foreign dialogue isolation. No real messages sent.
- Rollback client flag dialoguesEnabled=false and revoke the three public/private RPC grants if necessary; preserve messages and audit.
