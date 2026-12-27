# User search and owner detail

- Main RAVDIC database only; migration ravdic_admin_user_search_20261227.
- Search literal name, username, email or UUID; 50 records per page, authenticated AAL2 with users.read.
- Selected detail requires actual owner on server and appropriate permissions; no mutation.
- 28 isolated SQL checks and synthetic browser search, profile, access, empty, admin and ordinary gates. Hosted checks returned 2 accounts, 2 profiles, zero assignments; no data changes; four authenticated function grants, zero anonymous grants.
- Rollback UI flag userSearchEnabled=false, previous list remains available.
