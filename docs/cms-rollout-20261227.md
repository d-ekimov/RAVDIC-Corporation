# CMS incremental rollout checklist

Status: candidate only. Current main remains the accepted read-only account/admin release; `cmsEnabled:false` until the maintainer approves opening this additional capability. All other feature gates stay closed.

## Acceptance evidence (local, no real records)
- Two independent loopback browser rehearsals used the actual CMS interface and PGlite/PostgreSQL in memory with synthetic Auth claims and audit writer. The exact previously installed closed CMS SQL and client-enable SQL were applied only in the isolated database.
- Draft creation, local preview, publish to selected Corporation and Web pages, non-selected Games page empty, English/Russian rendering, editing a published draft without changing its published snapshot, unpublish and history were observed. First run: 1 draft, 4 history entries, 0 remaining published rows, 4 audit entries.
- Second run with the independent CMS feature flag: draft, publish, no misleading empty placeholder, unpublish and one genuine empty-state message. Counts: 1 draft, 3 history entries, 0 remaining publications, 3 audit entries. Both temporary servers stopped.
- 82 automated synthetic/static checks pass, including the existing core activation path and the optional CMS network policy. This is not a real hosted write or independently verified live SMTP/Storage integration.

## Approved scope for a later activation
- Public visitors read only published snapshots selected by site and time. No public draft/history reads, admin data, raw HTML, external media, schedules replacing a visible article, or broad Storage permissions.
- Only a verified AAL2 session with `news.publish` may read admin drafts/history or save, publish, and unpublish. Existing ordinary users cannot gain permission from user-editable metadata. Each success writes revision history and an audit event atomically.
- Candidate network and UI gate `cmsEnabled` is separate from all support, roles, product assignment, financial, profile, security, and aggregate gates. No changes to the shared signup policy, AI Studio, Staging, accounts, or existing balances.
- Do not publish a test announcement on the real sites. The initial public listing should be empty. Owner can inspect the editor after activation; any real content publication is the owner's explicit action.

## Sequence after specific maintainer approval
1. Confirm production exact project and current catalogue; verify zero CMS public/draft/history rows and browser grants closed, no authorization drift, prior backup/rollback available. Reconfirm exact client-enable SQL and compare to private validated artifact; use migration for the isolated grants only.
2. Activate only CMS grants and verify public read-only RLS, ordinary/AAL1 denial, owner AAL2 permission and no direct table writes. Use only read-only tests or a transaction rolled back; never create a real test publication.
3. Enable only frozen `cmsEnabled:true` in reviewed branch, update all versioned assets, run test suite and verify exact diff. Publish through the reviewed PR; check Pages deployment and all public empty states.
4. Verify actual owner session can view CMS; other actions stay locked. Retain the rollback instruction: promptly disable CMS client flag and revoke only CMS client grants using reviewed disable SQL, preserving all drafts/history/publications and existing authentication/data. No global rollback or destruction of records.
