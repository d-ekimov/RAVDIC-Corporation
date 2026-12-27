// DRAFT: deterministic accounting reference only. No DB, wallet, provider or payment access.
import { createHash } from "node:crypto";
export const CALCULATION_SCALE = 1000000n; // 6 RUB decimals observed in RAVDIC
export const ATOMS_PER_CALCULATION = 1000000000n; // ravdic_get_usage_totals
export const ATOMS_PER_MINOR = 10000000000000n; // 2 RUB minor decimals, 6 calc decimals
export const RATE_QUANTITY = 1000n;
export const MARKUP_CALCULATION = 5000n; // 0.005 RUB per 1000 distinct billable tokens
const BIGINT_MAX = 9223372036854775807n;
const rows = [
 ["gpt-6-sol","gpt-6-sol","0.5","2.5","legacy_slug"],
 ["gpt-5-6-sol","gpt-5-6-sol","1.25","7.5"],
 ["gpt-5-6-luna","gpt-5-6-luna","0.25","1.5"],
 ["gpt-5-6-terra","gpt-5-6-terra","0.625","3.75"],
 ["gpt-4-1-mini","gpt-4.1-mini","0.1","0.4"],
 ["deepseek-v4-1-flash","deepseek-v4-1-flash","0.0375","0.15","legacy_slug_variant_unverified"],
 ["deepseek-v3-2","deepseek-chat","0.065","0.095"],
 ["deepseek-v3","deepseek-v3","0.2","1"],
 ["gemini-3-7-flash","gemini-3-7-flash","0.09375","0.46875","legacy_slug"],
 ["gemini-3-8-flash","gemini-3-8-flash","0.1875","0.9375"],
 ["gemini-2-5-flash-lite","gemini-2-5-flash-lite",null,null,"conflicting_public_price"],
 ["grok-4-7","grok-4-7","0.4","1.2"],
 ["grok-4-6","grok-4-6","0.5","1.5","observed_cost_and_token_limit_not_reconciled"],
 ["grok-4","grok-4","0.3125","0.625","base_rate_premium_possible"],
 ["grok-4-3","grok-4-3","0.3125","0.625","exact_public_card"],
];
export const CANDIDATES = Object.freeze(rows.map(([id,route,inputRub,outputRub,caveat])=>Object.freeze({
 id, route, inputRub, outputRub, caveat:caveat||null,
 providerKey:"genapi",productKey:"ai_studio",serviceKey:"text."+id,
 currencyCode:"RUB",enabled:false,publishedOn:["grok-4-6","grok-4-3","gemini-2-5-flash-lite"].includes(id)?"2026-12-28":"2026-12-27",status:caveat==="conflicting_public_price"?"conflicting_public_price":"unverified_provider_billing"
})));
const requireCondition = (ok,reason) => { if(!ok) throw new Error(reason); };
export function decimalToCalculation(value) {
 requireCondition(typeof value==="string" && /^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/.test(value),"invalid_decimal");
 const [whole,fraction=""]=value.split(".");
 const n=BigInt(whole)*CALCULATION_SCALE+BigInt(fraction.padEnd(6,"0"));
 requireCondition(n<=BIGINT_MAX,"price_out_of_range");
 return n;
}
function natural(value) {
 requireCondition(typeof value==="bigint" && value>=0n && value<=BIGINT_MAX,"invalid_quantity");
 return value;
}
// Draft price versions are NOT live snapshots; all are disabled and require owner review.
export function candidatePriceRows(modelId) {
 const model=CANDIDATES.find(m=>m.id===modelId);
 requireCondition(model,"unknown_model");
 requireCondition(model.inputRub!==null&&model.outputRub!==null,"unverified_public_price");
 return ["input_token","output_token"].map((unitKey,index)=>Object.freeze({
  productKey:model.productKey,serviceKey:model.serviceKey,providerKey:model.providerKey,modelId:model.id,modelKey:model.route,
  currencyCode:"RUB",unitKey,quantityPerRate:RATE_QUANTITY,
  costCalculation:decimalToCalculation(index?model.outputRub:model.inputRub),
  markupCalculation:MARKUP_CALCULATION,enabled:false,sourceDate:model.publishedOn,sourceStatus:model.status
 }));
}
// An exact request snapshot must come from the trusted kernel ravdic_usage_request_prices.
// The caller supplies verified version IDs; never accept price or usage from app/UI.
function validateSnapshot(snapshot, modelKey) {
 requireCondition(Array.isArray(snapshot)&&snapshot.length>=2&&snapshot.length<=3,"invalid_snapshot");
 const expected=CANDIDATES.find(m=>m.id===modelKey);
 requireCondition(expected&&expected.status!=="conflicting_public_price","unverified_model_or_price");
 const found=new Map(),priceIDs=new Set();
 for(const row of snapshot) {
  requireCondition(row && row.currencyCode==="RUB" && row.modelId===modelKey && row.modelKey===expected.route &&
    ["input_token","output_token","cached_token"].includes(row.unitKey) &&
    typeof row.priceId==="string" && row.priceId.length>0 && !priceIDs.has(row.priceId) &&
    Number.isSafeInteger(row.versionNo)&&row.versionNo>0 &&
    !found.has(row.unitKey),"invalid_snapshot");
  requireCondition(row.quantityPerRate===RATE_QUANTITY && row.markupCalculation===MARKUP_CALCULATION,"invalid_markup_or_denominator");
  natural(row.costCalculation);
  found.set(row.unitKey,row);priceIDs.add(row.priceId);
 }
 requireCondition(found.has("input_token")&&found.has("output_token"),"invalid_snapshot");
 return found;
}
// Explicit normalization contract. This is NOT a GenAPI parser. Provider actual fields are unverified.
// Quantities are bigint, all overlap details required even if zero. Unknown extras or billing semantics: review.
export function normalizeUsage(usage, semantics, hasCachePrice) {
 requireCondition(usage&&Object.keys(usage).length===5&&
   ["inputTokens","outputTokens","totalTokens","cachedInputTokens","reasoningOutputTokens"].every(key=>Object.hasOwn(usage,key)),
   "unknown_usage_shape");
 const input=natural(usage.inputTokens),output=natural(usage.outputTokens),total=natural(usage.totalTokens),
  cached=natural(usage.cachedInputTokens),reasoning=natural(usage.reasoningOutputTokens);
 requireCondition(input+output===total&&cached<=input&&reasoning<=output,"overlapping_or_inconsistent_usage");
 requireCondition(semantics?.independentInputOutput===true&&semantics?.allBillableTokensAccounted===true,
   "unverified_usage_semantics");
 // Reasoning is a subset of output only when explicitly verified, never an added quantity.
 requireCondition(semantics.reasoning==="included_in_output","unverified_reasoning_billing");
 // Unknown cache billing is never guessed, even if a cache count happens to be zero.
 requireCondition(["none_or_same_as_input","separate_subset"].includes(semantics.cache),"unverified_cache_billing");
 if(semantics.cache==="separate_subset") {
  requireCondition(hasCachePrice,"cache_price_unavailable");
  return {input_token:input-cached,output_token:output,cached_token:cached};
 }
 requireCondition(!hasCachePrice,"snapshot_cache_mismatch");
 return {input_token:input,output_token:output};
}
// Compare with ravdic_calculate_service_price and ravdic_get_usage_totals; no rounding per row.
export function quoteFromSnapshot(modelKey,snapshot,usage,semantics) {
 const versions=validateSnapshot(snapshot,modelKey);
 const quantities=normalizeUsage(usage,semantics,versions.has("cached_token"));
 const items=[];let costAtoms=0n,markupAtoms=0n;
 for(const [unitKey,price] of versions) {
  const quantity=natural(quantities[unitKey]);
  const costNumerator=quantity*price.costCalculation,markupNumerator=quantity*price.markupCalculation;
  const multiplier=ATOMS_PER_CALCULATION/price.quantityPerRate;
  items.push({unitKey,priceId:price.priceId,versionNo:price.versionNo,quantity,denominator:price.quantityPerRate,costNumerator,markupNumerator});
  costAtoms+=costNumerator*multiplier;markupAtoms+=markupNumerator*multiplier;
 }
 const totalAtoms=costAtoms+markupAtoms;
 requireCondition(markupAtoms===usage.totalTokens*MARKUP_CALCULATION*(ATOMS_PER_CALCULATION/RATE_QUANTITY),"duplicate_markup");
 return {items,costAtoms,markupAtoms,totalAtoms};
}
// A conservative mathematical bound only; verified max billable usage and tariff tier are prerequisites.
// Ceiling(total / factor) covers a carry of any value in [0,factor); no assumption of a zero remainder.
export function reserveBoundMinor(verifiedUpperAtoms) {
 requireCondition(typeof verifiedUpperAtoms==="bigint"&&verifiedUpperAtoms>=0n,"invalid_upper_bound");
 const amount=(verifiedUpperAtoms+ATOMS_PER_MINOR-1n)/ATOMS_PER_MINOR;
 requireCondition(amount<=BIGINT_MAX,"reserve_out_of_range");
 return amount>0n?amount:1n; // existing reserve API requires positive hold; only for verified zero-priced requests
}
// Reference only, never update an accumulator. Actual settlement must stay in the database transaction.
export function expectedSettlement(totalAtoms,remainderBeforeAtoms,holdMinor) {
 requireCondition(typeof totalAtoms==="bigint"&&totalAtoms>=0n&&typeof remainderBeforeAtoms==="bigint"&&
  remainderBeforeAtoms>=0n&&remainderBeforeAtoms<ATOMS_PER_MINOR,"invalid_remainder_or_total");
 natural(holdMinor);
 const combined=totalAtoms+remainderBeforeAtoms,minor=combined/ATOMS_PER_MINOR;
 if(minor>holdMinor) return {status:"reconciliation",reason:"reservation_exceeded"};
 return {status:"settlement_candidate",amountMinor:minor,remainderAfterAtoms:combined%ATOMS_PER_MINOR};
}
// Only a minimized immutable billing envelope is digested; no prompts, answer text or secrets.
export function receiptDigest(receipt) {
 requireCondition(receipt&&receipt.providerKey==="genapi"&&
  typeof receipt.externalReportId==="string"&&receipt.externalReportId.trim()===receipt.externalReportId&&receipt.externalReportId.length>0&&receipt.externalReportId.length<=255&&
  typeof receipt.route==="string"&&receipt.route.length>0&&
  typeof receipt.contractVersion==="string"&&receipt.contractVersion.length>0,"invalid_receipt_identity");
 const u=receipt.usage;
 requireCondition(u&&Object.keys(u).length===5,"unknown_usage_shape");
 const canonical=[receipt.providerKey,receipt.externalReportId,receipt.route,receipt.contractVersion,
  ...["inputTokens","outputTokens","totalTokens","cachedInputTokens","reasoningOutputTokens"].map(key=>natural(u[key]).toString())];
 return createHash("sha256").update(JSON.stringify(canonical),"utf8").digest("hex");
}
// Read-only classification of trusted receipt evidence, no database writes.
// Existing DB record_provider_report already deduplicates identical JSONB within request; conflicts are preserved.
export function classifyReceipt(expected,receipt,existing) {
 const review=reason=>({status:"reconciliation",reason});
 try {
  if(!expected||expected.dispatchStarted!==true||typeof expected.requestId!=="string"||!expected.requestId||
   expected.providerKey!=="genapi"||!expected.externalReportId||!receipt||
   receipt.requestId!==expected.requestId||receipt.providerKey!==expected.providerKey||
   receipt.externalReportId!==expected.externalReportId||receipt.route!==expected.route||
   receipt.contractVersion!==expected.contractVersion) return review("receipt_binding_mismatch");
  const digest=receiptDigest(receipt);
  if(!Array.isArray(existing)||existing.some(row=>!row||typeof row.requestId!=="string"||
   typeof row.externalReportId!=="string"||!/^[a-f0-9]{64}$/.test(row.digest||""))) return review("receipt_history_unverified");
  const sameProviderID=existing.filter(r=>r.providerKey===receipt.providerKey&&r.externalReportId===receipt.externalReportId);
  if(sameProviderID.some(r=>r.requestId!==expected.requestId)) return review("duplicate_receipt_across_requests");
  if(sameProviderID.some(r=>r.digest!==digest)) return review("conflicting_receipt");
  if(existing.some(r=>r.providerKey===receipt.providerKey&&r.requestId===expected.requestId&&r.externalReportId!==receipt.externalReportId)) return review("multiple_receipts_for_request");
  if(sameProviderID.length) return {status:"identical_replay",digest}; // do not dispatch or settle again
  return {status:"candidate_for_review",digest}; // not authorization to charge; validate all usage & reconcile first
 } catch { return review("invalid_receipt"); }
}


/** Synthetic reference helper: exact 5% markup on a verified non-token cost rate.
 * Price rate must be expressible in existing micro-RUB kernel precision. Never
 * approximate an unknown provider unit, round prematurely, or create a new wallet.
 */
export function nonTokenRate({providerCostRub,unitKey,quantityPerRate,verified}) {
 requireCondition(verified===true,"unverified_non_token_cost");
 requireCondition(typeof unitKey==="string"&&/^[a-z][a-z0-9_]{1,39}$/.test(unitKey),"invalid_unit");
 requireCondition(!["input_token","output_token","cached_token","reasoning_token"].includes(unitKey),"token_unit_not_non_token");
 const costCalculation=decimalToCalculation(providerCostRub);
 requireCondition(typeof quantityPerRate==="bigint"&&quantityPerRate>0n&&ATOMS_PER_CALCULATION%quantityPerRate===0n,"invalid_denominator");
 // 5% = 1/20. If that is not an integer micro-RUB rate, stop for a reviewed exact alternative.
 requireCondition(costCalculation%20n===0n,"markup_precision_unavailable");
 return Object.freeze({unitKey,quantityPerRate,costCalculation,markupCalculation:costCalculation/20n,currencyCode:"RUB",enabled:false});
}
export function quoteNonToken(rate,quantity) {
 requireCondition(rate&&rate.currencyCode==="RUB"&&typeof rate.quantityPerRate==="bigint"&&rate.quantityPerRate>0n&&ATOMS_PER_CALCULATION%rate.quantityPerRate===0n,"invalid_non_token_rate");
 const cost=natural(rate.costCalculation),mark=natural(rate.markupCalculation),q=natural(quantity);
 requireCondition(cost===mark*20n,"invalid_non_token_markup");
 const scale=ATOMS_PER_CALCULATION/rate.quantityPerRate;
 const costAtoms=cost*q*scale,markupAtoms=mark*q*scale;
 return {costAtoms,markupAtoms,totalAtoms:costAtoms+markupAtoms};
}
