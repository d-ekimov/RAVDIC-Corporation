import test from 'node:test';
import assert from 'node:assert/strict';
import {createGenApiReceiptReader} from '../supabase/drafts/genapi-receipt-reader.mjs';
const expected={externalId:'12345678901234567890',route:'fixture-route'};
const raw='{"id":12345678901234567890,"model":"fixture-route","status":"success","cost":0.019800000000001,"full_response":[{"text":"private fixture"}],"parameters":{"prompt":"private fixture"},"result":["https://provider.invalid/private"]}';
function setup(body=raw,opts={}){
 const calls=[];const read=createGenApiReceiptReader({enabled:true,serverToken:'fixture-key',fetcher:async(url,init)=>{calls.push([url,init]);return new Response(body,{status:200,headers:{'content-type':'application/json'}});},...opts});return {read,calls};
}
test('disabled/invalid binding never sends a request',async()=>{
 const f=setup(raw,{enabled:false});assert.equal((await f.read(expected)).state,'not_enabled');assert.equal(f.calls.length,0);
 const g=setup();assert.equal((await g.read({externalId:'1/evil',route:'x'})).state,'review_required');assert.equal(g.calls.length,0);
});
test('fixed GET and raw numeric id/cost preserved without IEEE loss; no private result or token exposed',async()=>{
 const f=setup();const r=await f.read(expected);assert.deepEqual(r,{state:'cost_unit_unverified',requestId:expected.externalId,route:expected.route,rawCost:'0.019800000000001',billingEligible:false});
 assert.equal(f.calls.length,1);assert.equal(f.calls[0][0],'https://api.gen-api.ru/api/v1/request/get/'+expected.externalId);assert.equal(f.calls[0][1].method,'GET');assert.equal(f.calls[0][1].redirect,'error');
 assert.ok(!JSON.stringify(r).includes('private'));assert.ok(!JSON.stringify(r).includes('fixture-key'));
});
test('verified explicit unit projects exact atoms but not settlement permission',async()=>{
 const f=setup();const r=await f.read(expected,{verifiedCostUnit:'RUB'});assert.equal(r.state,'cost_evidence_only');assert.equal(r.costAtoms,'19800000000001');assert.equal(r.billingEligible,false);
});
test('duplicates, mismatches, nonfinal errors, scientific numeric representation or missing route fail closed',async()=>{
 for(const changed of [raw.replace('"cost":','"cost":1,"cost":'),raw.replace('"model":"fixture-route"','"model":"wrong"'),raw.replace('"id":12345678901234567890','"id":1'),raw.replace('"status":"success"','"status":"error"'),raw.replace('0.019800000000001','1e-3'),raw.replace('"model":"fixture-route",','')]){
  const f=setup(changed);assert.equal((await f.read(expected,{verifiedCostUnit:'RUB'})).state,'review_required');assert.equal(f.calls.length,1);
 }
});
test('pending receipt and transport loss do not dispatch or retry',async()=>{
 const f=setup(raw.replace('"success"','"processing"'));assert.deepEqual(await f.read(expected),{state:'pending',requestId:expected.externalId});assert.equal(f.calls.length,1);
 let calls=0;const g=setup(raw,{fetcher:async()=>{calls++;throw Error('offline');}});assert.equal((await g.read(expected)).state,'review_required');assert.equal(calls,1);
});
