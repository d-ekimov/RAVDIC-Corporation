# Public GenAPI price observation delta review (offline candidate)
TЗ rev 3.0 §16.3: detect changed public prices without confusing them with verified account tariffs. This narrowly extends the 198 anonymous text catalog probe and 199/202 public observation review UI, not the existing independently verified price proposal or publication path.

**No network, no paid requests, no database writes, no scheduling, no admin/user notifications.** It is an offline evidence report for an authorized admin review. It does not activate pricing, change the normal user app, show prices to users, assign permissions, create/wire SQL proposals, or publish a tariff. Existing default-off UI flags are unchanged.

Run only on the exact anonymous **text** observation JSON from the existing 198 probe, not the parameters/media probe or any account API:
```sh
node docs/billing-evidence/compare-genapi-public-catalog.cjs current-observation.json > public-review.json
# Later compare a freshly reviewed newer observation to the previous anonymous text artifact:
node docs/billing-evidence/compare-genapi-public-catalog.cjs newer-observation.json previous-observation.json > public-review.json
```
If no previous file is supplied the frozen 199/202 public observation baseline is used. Retain the original observations outside the runtime price registry. Source/endpoint/tag/timestamp must match; only the 15 pinned exact provider slugs are considered, 14 anonymous price-field comparisons and one deliberately manual GPT-4.1 mini card. A parent card/other model/version is never substituted. Missing/duplicate/ambiguous/new fields, slug mismatch, zero or unreviewable precision are **unknown**, never free/no change. A known rate after a missing old rate is newly observed, not a price delta. Rates use exact decimal/BigInt arithmetic; no float-based price computation. 

Each comparable result shows old/new values of the same anonymous model.cost_input_tokens/model.cost_output_tokens fields. Illustrative micro-RUB per 1000 and delta rely on the *previously corroborated public card conversion*, not a verified unit/tier/account tariff. Current exact card unit and literal variant, account rates, receipts, and actual quantities must still be checked. The public result is not publication-ready, and no provider-reported maximum token value overrides dispatch limits. Untrusted provider errors/text are not included in the review output. Media, research, search and uncertain tariff units stay in the existing manual evidence/variant workflow; no made-up conversion.

The bundled JSON is **synthetic replay** of the sanitized historical 198 public price-field shape and known 199/202 values, with a synthetic later timestamp; it is not a new provider check. CI exercises exact deltas, no-change, missing/variant/precision/source/time drift, previous observation comparison and actual offline CLI. No current public or account rate is inferred from fixture tests.

Future owner-approved integration: invoke the existing anonymous read-only collector in a separately authorized schedule; compare each successful observation against the last reviewed valid artifact, preserve unknowns, give only the authorized admin the evidence for manual review. Route any actual tariff proposal/approval/publication through the already separate current-session AAL2, independent account proof, CAS and owner-approval workflow. Do not schedule notifications or activate commercial prices from this candidate.
