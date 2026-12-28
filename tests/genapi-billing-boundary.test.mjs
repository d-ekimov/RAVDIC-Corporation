import test from 'node:test';
import assert from 'node:assert/strict';
import {createTextBillingBoundary} from '../supabase/drafts/genapi-billing-boundary.mjs';
const owner='10000000-0000-4000-8000-000000000001',service='20000000-0000-4000-8000-000000000001',id='30000000-0000-4000-8000-000000000001';
const body={modelId:'fixture',requestKey:'fixture-key-12345',messages:[{role:'user',content:'synthetic'}],maxOutput:100};
function fixture(overrides={}){
 const calls=[];let claimed=false;const route={serviceId:service,modelId:'fixture',route:'fixture-route',accountTariffVerified:true,usageContractVerified:true,outputBoundVerified:true,inputUpper:'1000',outputUpper:'100',contractVersion:'fixture-v1',enabled:true};
 const receipt={requestId:id,externalReportId:'fixture-unique',route:'fixture-route',contractVersion:'fixture-v1',usage:{inputTokens:'10',outputTokens:'20',totalTokens:'30',cachedInputTokens:'0',reasoningOutputTokens:'0'},providerCostAtoms:'1000',finalEvidenceVerified:true};
 const f={authenticate:async()=>{calls.push('auth');return {owner,sessionVerified:true,mfaSatisfied:true};},resolveTrustedRoute:async()=>{calls.push('route');return route;},
 stillCurrent:async()=>true,prepareText:async x=>{calls.push(['prepare',x]);if(claimed)return {requestId:id,dispatch:false,holdMinor:'100'};claimed=true;return {requestId:id,dispatch:true,holdMinor:'100'};},
 dispatchOnce:async x=>{calls.push(['dispatch',x]);return {internal:'synthetic'};},verifyFinalReceipt:async()=>{calls.push('receipt');return receipt;},
 finishText:async e=>{calls.push(['finish',e]);return {status:'settled',chargedMinor:'1'};},markReview:async x=>{calls.push(['review',x]);},...overrides};
 return {calls,route,receipt,run:createTextBillingBoundary({enabled:true,...f}),off:createTextBillingBoundary(f)};
}
const count=(f,name)=>f.calls.filter(x=>Array.isArray(x)&&x[0]===name).length;
test('default disabled; rejects untrusted owner, price, attachment, usage fields and unknown route',async()=>{
 const f=fixture();assert.equal((await f.off(body)).state,'not_enabled');assert.equal(f.calls.length,0);
 for(const extra of [{owner},{cost:1},{usage:{}},{attachments:[]}])assert.equal((await f.run({...body,...extra})).state,'invalid_request');
 assert.equal(f.calls.length,0);f.route.accountTariffVerified=false;assert.equal((await f.run(body)).state,'contract_unverified');assert.equal(count(f,'prepare'),0);assert.equal(count(f,'dispatch'),0);
});
test('reserve/claim is the only dispatch authority and unknown reservation refuses provider',async()=>{
 const f=fixture({prepareText:async()=>{throw Error('insufficient');}});assert.equal((await f.run(body)).state,'reservation_denied_or_unknown');assert.equal(count(f,'dispatch'),0);
 const x=fixture({prepareText:async()=>({requestId:id,dispatch:false,holdMinor:'100'})});assert.equal((await x.run(body)).state,'already_claimed');assert.equal(count(x,'dispatch'),0);
});
test('timeout after committed claim opens review, one upstream dispatch, no retry or capture',async()=>{
 let dispatch=0;const f=fixture({dispatchOnce:async()=>{dispatch++;throw Error('timeout');}});
 assert.equal((await f.run(body)).state,'review_required');assert.equal((await f.run(body)).state,'already_claimed');assert.equal(dispatch,1);assert.equal(count(f,'finish'),0);assert.equal(count(f,'review'),1);
});
test('mismatched or unbounded final receipt cannot settle',async()=>{
 for(const mutate of [x=>x.route='wrong',x=>x.usage.outputTokens='101',x=>x.finalEvidenceVerified=false,x=>x.requestId=service]){
  const f=fixture();mutate(f.receipt);assert.equal((await f.run(body)).state,'review_required');assert.equal(count(f,'dispatch'),1);assert.equal(count(f,'finish'),0);assert.equal(count(f,'review'),1);
 }
});
test('verified synthetic allowance, single dispatch, exact final evidence and no rerun',async()=>{
 const f=fixture();const r=await f.run(body);assert.deepEqual(r,{state:'settled',requestId:id,chargedMinor:'1'});assert.equal((await f.run(body)).state,'already_claimed');assert.equal(count(f,'dispatch'),1);assert.equal(count(f,'finish'),1);
 const p=f.calls.find(x=>Array.isArray(x)&&x[0]==='prepare')[1];assert.equal(p.owner,owner);assert.equal(p.serviceId,service);assert.equal(p.route,'fixture-route');assert.equal(p.inputUpper,'1000');assert.match(p.digest,/^[a-f0-9]{64}$/);assert.ok(!JSON.stringify(p).includes('synthetic"'));
});
test('session changes after claim cannot dispatch, projection after settlement suppresses data',async()=>{
 let checks=0;const f=fixture({stillCurrent:async()=>++checks===1});assert.equal((await f.run(body)).state,'review_required');assert.equal(count(f,'dispatch'),0);assert.equal(count(f,'finish'),0);
 let n=0;const x=fixture({stillCurrent:async()=>++n<=2});assert.equal((await x.run(body)).state,'settled_account_changed');assert.equal(count(x,'finish'),1);
});
