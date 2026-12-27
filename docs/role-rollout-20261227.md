# Role management rollout
Independent rolesEnabled remains false until the owner explicitly approves release. Only assignment/revocation of existing non-owner roles is in scope. Two server functions have a privately rehearsed stronger guard: owner + AAL2 + roles.manage, protected owner/self, assign allowlist, baseline user non-revocable, successful changes require audit. No ACL, actual user role, product assignment, financial or account credential change in this draft.

Product grant/restriction remains disabled independently. Product grant can currently replace a finite term with an unlimited term; it is not safe to activate without a separately reviewed term policy. Support employee panel and resolution attribution are future work; no employee gets rights by preparing this release.

Verification: 87 automated tests, 18 synthetic PostgreSQL guard/rollback checks, real browser to isolated PGlite: owner is excluded from selection, synthetic target receives and loses developer role only after explicit confirmation; staff without roles.manage blocked; product management disabled. Final fixture: one owner, zero developer assignments, two audit events. No production changes. 
Rollback: freeze rolesEnabled false; if needed restore exact previously approved role function definitions using guarded private migration. Do not remove live role assignments by rollback; review separately.
