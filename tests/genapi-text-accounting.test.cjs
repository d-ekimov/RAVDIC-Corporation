const test=require("node:test");
const assert=require("node:assert/strict");
const helper=import("../supabase/drafts/genapi-text-accounting.mjs");
const semantics={independentInputOutput:true,allBillableTokensAccounted:true,reasoning:"included_in_output",cache:"none_or_same_as_input"};
const usage=(input,output,cached=0n,reasoning=0n)=>({inputTokens:input,outputTokens:output,totalTokens:input+output,cachedInputTokens:cached,reasoningOutputTokens:reasoning});
const snapshot=(h,id,version=1)=>h.candidatePriceRows(id).map((r,index)=>({...r,priceId:"fixture-price-"+version+"-"+index,versionNo:version}));
test("15 explicit disabled GenAPI candidates reproduce audited unit costs without floating point",async()=>{
 const h=await helper;
 assert.equal(h.CANDIDATES.length,15);assert.equal(new Set(h.CANDIDATES.map(m=>m.id)).size,15);
 const exact=[["gpt-6-sol",500000n,2500000n],["gpt-5-6-sol",1250000n,7500000n],["gpt-5-6-luna",250000n,1500000n],["gpt-5-6-terra",625000n,3750000n],["gpt-4-1-mini",100000n,400000n],["deepseek-v4-1-flash",37500n,150000n],["deepseek-v3-2",65000n,95000n],["deepseek-v3",200000n,1000000n],["gemini-3-7-flash",93750n,468750n],["gemini-3-8-flash",187500n,937500n],["gemini-2-5-flash",75000n,625000n],["grok-4-7",400000n,1200000n],["grok-4-1",312500n,625000n],["grok-4",312500n,625000n],["grok-3",312500n,625000n]];
 for(const [id,input,output] of exact) {
  const model=h.CANDIDATES.find(m=>m.id===id);
  assert.equal(model.enabled,false);assert.equal(model.status,"unverified_provider_billing");
  const rows=h.candidatePriceRows(id);
  assert.deepEqual(rows.map(r=>r.costCalculation),[input,output]);
  assert.ok(rows.every(r=>r.productKey==="ai_studio"&&r.currencyCode==="RUB"&&r.quantityPerRate===1000n&&r.markupCalculation===5000n&&r.enabled===false));
 }
 assert.throws(()=>h.candidatePriceRows("gpt-6-sol-pro"),/unknown_model/);
 for(const bad of [0.1,"1e-2","0.0000001","-1","1.0000000","01.2","NaN","Infinity","9999999999999999"])assert.throws(()=>h.decimalToCalculation(bad));
});
test("1000 input plus 1000 output, distinct-token markup exactly .010 RUB",async()=>{
 const h=await helper,id="gpt-4-1-mini";
 const q=h.quoteFromSnapshot(id,snapshot(h,id),usage(1000n,1000n),semantics);
 assert.equal(q.costAtoms,500000000000000n);
 assert.equal(q.markupAtoms,10000000000000n);
 assert.equal(q.totalAtoms,510000000000000n);
 assert.equal(h.reserveBoundMinor(q.totalAtoms),51n);
 assert.deepEqual(h.expectedSettlement(q.totalAtoms,0n,51n),{status:"settlement_candidate",amountMinor:51n,remainderAfterAtoms:0n});
});
test("one token with fractional micro-ruble price carries exact atoms and not artificial kopeck charge",async()=>{
 const h=await helper,id="gemini-3-7-flash";
 const q=h.quoteFromSnapshot(id,snapshot(h,id),usage(1n,0n),semantics);
 assert.equal(q.costAtoms,93750000000n);
 assert.equal(q.markupAtoms,5000000000n);
 assert.equal(q.totalAtoms,98750000000n);
 assert.equal(q.items[1].quantity,0n); // required priced zero unit, not unknown unit
 assert.equal(h.reserveBoundMinor(q.totalAtoms),1n);
 assert.deepEqual(h.expectedSettlement(q.totalAtoms,0n,1n),{status:"settlement_candidate",amountMinor:0n,remainderAfterAtoms:98750000000n});
 const a=h.expectedSettlement(q.totalAtoms,9901250000000n,1n);
 assert.equal(a.amountMinor,1n);assert.equal(a.remainderAfterAtoms,0n);
});
test("cache and reasoning overlap is charged exactly once only when rate and semantics verified (synthetic)",async()=>{
 const h=await helper,id="gpt-4-1-mini",base=snapshot(h,id);
 const split=[...base,{...base[0],unitKey:"cached_token",priceId:"fixture-cache",costCalculation:25000n}];
 const u=usage(1000n,500n,400n,200n);
 const q=h.quoteFromSnapshot(id,split,u,{...semantics,cache:"separate_subset"});
 assert.deepEqual(q.items.map(i=>[i.unitKey,i.quantity]),[["input_token",600n],["output_token",500n],["cached_token",400n]]);
 assert.equal(q.costAtoms,270000000000000n);
 assert.equal(q.markupAtoms,7500000000000n);
 assert.equal(q.totalAtoms,277500000000000n);
 const inclusive=h.quoteFromSnapshot(id,base,u,semantics);
 assert.equal(inclusive.markupAtoms,q.markupAtoms);
 assert.equal(inclusive.costAtoms,300000000000000n);
 assert.throws(()=>h.quoteFromSnapshot(id,base,u,{...semantics,cache:"separate_subset"}),/cache_price_unavailable/);
 assert.throws(()=>h.quoteFromSnapshot(id,split,u,semantics),/snapshot_cache_mismatch/);
});
test("unknown billing details, overlap inconsistencies, unverified zero, wrong snapshot, mismatched model fail closed",async()=>{
 const h=await helper,id="gpt-4-1-mini",p=snapshot(h,id);
 for(const s of [{},{...semantics,cache:"unknown"},{...semantics,reasoning:"unknown"},{...semantics,allBillableTokensAccounted:false}])
  assert.throws(()=>h.quoteFromSnapshot(id,p,usage(0n,0n),s));
 for(const u of [usage(100n,0n,101n),usage(100n,0n,0n,1n),{...usage(1n,2n),totalTokens:4n},{...usage(1n,2n),unknownTokens:5n},{inputTokens:100n,outputTokens:0n,totalTokens:100n},usage(1,2)])
  assert.throws(()=>h.quoteFromSnapshot(id,p,u,semantics));
 for(const bad of [[p[0]], [...p,p[0]], [{...p[0],currencyCode:"USD"},p[1]],[{...p[0],modelKey:"different"},p[1]],[{...p[0],markupCalculation:10000n},p[1]],[{...p[0],quantityPerRate:1n},p[1]],[{...p[0],versionNo:0},p[1]]])
  assert.throws(()=>h.quoteFromSnapshot(id,bad,usage(1n,1n),semantics));
});
test("price snapshot does not use a later tariff, and overrun requires review",async()=>{
 const h=await helper,id="gpt-4-1-mini",v1=snapshot(h,id),v2=snapshot(h,id,2).map(p=>({...p,costCalculation:2n*p.costCalculation}));
 const original=h.quoteFromSnapshot(id,v1,usage(1000n,1000n),semantics);
 const next=h.quoteFromSnapshot(id,v2,usage(1000n,1000n),semantics);
 assert.deepEqual(original.items.map(x=>x.versionNo),[1,1]);
 assert.equal(next.costAtoms,2n*original.costAtoms);
 assert.equal(next.markupAtoms,original.markupAtoms);
 assert.equal(h.quoteFromSnapshot(id,v1,usage(1000n,1000n),semantics).totalAtoms,original.totalAtoms);
 assert.deepEqual(h.expectedSettlement(original.totalAtoms,0n,50n),{status:"reconciliation",reason:"reservation_exceeded"});
 assert.throws(()=>h.expectedSettlement(original.totalAtoms,h.ATOMS_PER_MINOR,100n),/invalid_remainder/);
 const large=h.quoteFromSnapshot(id,v1,usage(9007199254740993n,0n),semantics);
 assert.equal(large.items[0].costNumerator,9007199254740993n*100000n);
});
test("receipt digest is canonical, exact route and request binding; identical replay cannot authorize another charge", async()=>{
 const h=await helper;
 const expected={requestId:"req-a",providerKey:"genapi",externalReportId:"upstream-123",route:"gpt-4.1-mini",contractVersion:"synthetic-v1",dispatchStarted:true};
 const receipt={...expected,usage:usage(1000n,250n,50n,30n)};
 const decision=h.classifyReceipt(expected,receipt,[]);
 assert.equal(decision.status,"candidate_for_review");assert.match(decision.digest,/^[a-f0-9]{64}$/);
 const stored={requestId:receipt.requestId,providerKey:receipt.providerKey,externalReportId:receipt.externalReportId,digest:decision.digest};
 assert.deepEqual(h.classifyReceipt(expected,{...receipt,usage:{...receipt.usage}},[stored]),{status:"identical_replay",digest:decision.digest});
 const conflict=h.classifyReceipt(expected,{...receipt,usage:usage(1001n,250n,50n,30n)},[stored]);
 assert.equal(conflict.reason,"conflicting_receipt");
 assert.equal(h.classifyReceipt(expected,receipt,[{...stored,requestId:"req-b"}]).reason,"duplicate_receipt_across_requests");
 assert.equal(h.classifyReceipt(expected,receipt,[{...stored,externalReportId:"other"}]).reason,"multiple_receipts_for_request");
 for(const bad of [{...receipt,requestId:"req-b"},{...receipt,externalReportId:"other"},{...receipt,route:"gpt-6-sol"},{...receipt,contractVersion:"other"}])
  assert.equal(h.classifyReceipt(expected,bad,[]).status,"reconciliation");
 assert.equal(h.classifyReceipt({...expected,dispatchStarted:false},receipt,[]).status,"reconciliation");
 assert.equal(h.classifyReceipt(expected,receipt,null).status,"reconciliation");
});
