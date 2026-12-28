import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {gzipSync} from 'node:zlib';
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

test('actual localhost gzip fetch preserves exact receipt numeric lexemes despite wire/decoded lengths',async()=>{
 const payload=Buffer.from(raw),wire=gzipSync(payload);assert.notEqual(wire.length,payload.length);let seen=0;
 const server=createServer((req,res)=>{seen++;assert.equal(req.method,'GET');assert.equal(req.headers['accept-encoding'],'identity');res.writeHead(200,{'content-type':'application/json','content-encoding':'gzip','content-length':wire.length});res.end(wire);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));try{const addr=server.address();const read=createGenApiReceiptReader({enabled:true,serverToken:'fixture-key',fetcher:(url,init)=>{assert.equal(url,'https://api.gen-api.ru/api/v1/request/get/'+expected.externalId);return fetch('http://127.0.0.1:'+addr.port+'/fixture',init);}});const result=await read(expected,{verifiedCostUnit:'RUB'});assert.equal(result.costAtoms,'19800000000001');assert.equal(result.billingEligible,false);assert.equal(seen,1);}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('identity length mismatch, unsupported encoding and bounded decoded payload refuse',async()=>{for(const headers of [{'content-length':'1'},{'content-encoding':'unknown'},{'content-encoding':'gzip','content-length':'2000000'}]){const f=setup(raw,{fetcher:async()=>new Response(raw,{headers:{'content-type':'application/json',...headers}})});assert.equal((await f.read(expected)).state,'review_required');}const f=setup(raw,{fetcher:async()=>new Response('x'.repeat(1048577),{headers:{'content-type':'application/json','content-encoding':'gzip'}})});assert.equal((await f.read(expected)).state,'review_required');});
