# Administration overview rollout

The independent frozen overviewEnabled switch is off on this branch. Activating it requires explicit rollout approval; no financial operation, role assignment, product grant or other mutation is in scope.

Only two verified read-only functions: account row count, new account registrations in rolling 30 days, and effective explicitly assigned product access counts. These are not unique people, actual product usage, revenue, activity, subscriptions, or server health. Unmeasured metrics stay marked as unavailable; no fabricated graph data. Each function enforces its existing permission and AAL2, no direct data grants.

The main dashboard shows confirmed account and registration counts in the first two cards, and product counts in a scrollable table immediately below. No account IDs or personal information in results. Permission-gated partial results are supported. Rollback: disable overviewEnabled, revoke the two exact EXECUTE grants. No data migration needed.

Verification: 85 automated tests pass; real local browser against isolated PGlite using three synthetic accounts (two within 30 days), three product rows (valid assigned counts 2/0/0). User-read-only role sees account counts but no product rows; AAL1 account sees no dashboard. Refresh confirmed and 360px viewport has no page overflow. No production query through the closed endpoints; no real records changed.
