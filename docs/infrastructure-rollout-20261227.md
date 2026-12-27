# Real infrastructure metrics

- Main RAVDIC only: database timestamp, PostgreSQL process start time, actual database size, active/total client connections, public table RLS coverage, Storage catalog counts. Client request/authorization elapsed time includes permission checks. No CPU/RAM, server disk usage, AI or payment uptime or backup metrics are fabricated.
- AAL2 and diagnostics.read required, exact private SECURITY DEFINER and public invoker; no direct table access, no private connection details, no writes. Manual refresh and load on opening.
- Native PostgreSQL 17.11 tested 7 metric assertions and 3 access denials; browser fixture authorized and missing-permission screens, 116 frontend regressions. Hosted read-only owner verified actual 59/59 public RLS, 3 buckets and 11 objects; ordinary, AAL1, anon denied.
- Rollback diagnosticsEnabled=false restores unknown-source view without changing any data.
