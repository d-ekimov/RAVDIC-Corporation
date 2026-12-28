const test=require('node:test'),assert=require('node:assert/strict');
const {controller}=require('../admin/access.js');
const keys=['finance.reports_read','ai_catalog.read'],opts={verifiedAiAnalyticsBackend:true};
const input={from:'2026-12-01',until:'2026-12-29',product:'ai_studio',provider:null,model:null,family:null,category:null};
const metrics=()=>({requests:'1',uniqueUsers:'1',startedRequests:'1',verifiedSettled:'1',legacySettled:'0',reviewRequired:'0',cancelled:'0',pending:'0',notStarted:'0',settledRequests:'1',settledLedgerDiscrepancies:'0',settledProofDiscrepancies:'0',reviewedSettlements:'0',unknownCostRequests:'0',verifiedInputTokens:'1000',verifiedOutputTokens:'1000',verifiedImages:null,verifiedVideoOperations:'0',verifiedVideoSeconds:null,verifiedAudioOperations:'0',verifiedAudioCharacters:null,verifiedResearchOperations:'0',verifiedSearchOperations:'0',verifiedCostAtoms:'500000000000000',verifiedMarkupAtoms:'10000000000000',recordedWalletChargeMinor:'51',recordedCompensationAtoms:'0',recordedFailedTasks:'0',averageSettlementMillis:'12.325',averageProviderResponseMillis:null,providerErrorCount:null,cashRevenueMinor:null,netProfitMinor:null});
const summary=()=>({currency:'RUB',atomsPerRub:'1000000000000000',minorPerRub:'100',cohort:'request_created_at_half_open',verification:'synthetic_receipts_only',runtimeEnabled:false,total:metrics(),groups:[{product:'ai_studio',provider:'synthetic',model:'test-model',family:'other',category:'text',service:'fixture.text',metrics:metrics()}]});
function fixture(){const f={user:'A',keys:[...keys],aal:'aal2',calls:[],data:summary(),mutate:null};f.getVerifiedUser=async()=>f.user?{id:f.user}:null;f.getAssuranceLevel=async()=>({currentLevel:f.aal});f.getPermissions=async()=>f.keys.map(permission_key=>({permission_key}));f.captureSessionBinding=async()=>({actor:f.user});f.assertSessionBinding=async b=>b.actor===f.user?{id:f.user}:null;f.withVerifiedSession=async(b,fn)=>{if(b.actor!==f.user)throw Error('session');return fn();};f.getClient=async()=>({rpc:async(name,args)=>{f.calls.push([name,args]);if(f.mutate)f.mutate();return {data:f.data};}});return f;}
test('flag off and either missing permission or low assurance dispatch nothing',async()=>{
 for(const [enabled,permissions,aal] of [[false,keys,'aal2'],[true,['finance.reports_read'],'aal2'],[true,['ai_catalog.read'],'aal2'],[true,keys,'aal1']]){const f=fixture();f.keys=permissions;f.aal=aal;const c=controller(f,{verifiedAiAnalyticsBackend:enabled});assert.notEqual((await c.aiAnalyticsRead(input,'A')).state,'ok');assert.equal(f.calls.length,0);}
});
test('half-open period and exact filters, one read-only RPC',async()=>{
 const f=fixture(),c=controller(f,opts);for(const bad of [{...input,from:'2026-02-30'},{...input,until:'2027-04-01'},{...input,until:input.from},{...input,provider:'https://evil.example'},{...input,category:'invalid'}])assert.equal((await c.aiAnalyticsRead(bad,'A')).state,'invalid');
 assert.equal(f.calls.length,0);assert.equal((await c.aiAnalyticsRead(input,'A')).state,'ok');assert.deepEqual(f.calls,[['ravdic_ai_admin_usage_summary_v1',{p_from:'2026-12-01T00:00:00.000Z',p_until:'2026-12-29T00:00:00.000Z',p_product:'ai_studio',p_provider:null,p_model:null,p_family:null,p_category:null}]]);
});
test('exact aggregate DTO rejects malformed counts, private fields, runtime, invented profit and totals',async()=>{
 const f=fixture(),c=controller(f,opts);
 const changes=[x=>{x.runtimeEnabled=true;},x=>{x.total.requests=1;},x=>{x.total.userId='private';},x=>{x.groups[0].metrics.cashRevenueMinor='51';},x=>{x.total.verifiedCostAtoms='1';},x=>{x.total.verifiedCostAtoms='1e15';},x=>{x.groups[0].metrics.verifiedSettled='2';},x=>{x.groups[0].product='foreign';},x=>{x.groups[0].model='<img>';},x=>{x.groups.push(x.groups[0]);},x=>{x.total.providerErrorCount='0';},x=>{x.total.averageProviderResponseMillis='5';}];
 for(const mut of changes){f.data=summary();mut(f.data);assert.equal((await c.aiAnalyticsRead(input,'A')).state,'unavailable');}
 f.data=summary();f.data.total.verifiedCostAtoms=f.data.groups[0].metrics.verifiedCostAtoms='999999999999999999999999';assert.equal((await c.aiAnalyticsRead(input,'A')).state,'ok');
});
test('empty cohort and missing costs remain distinguishable from zero',async()=>{
 const f=fixture(),c=controller(f,opts);const x=summary();x.groups=[];for(const k of Object.keys(x.total))x.total[k]=x.total[k]===null?null:'0';
 for(const k of ['verifiedInputTokens','verifiedOutputTokens','verifiedCostAtoms','verifiedMarkupAtoms','recordedWalletChargeMinor','recordedCompensationAtoms','averageSettlementMillis'])x.total[k]=null;
 f.data=x;assert.equal((await c.aiAnalyticsRead(input,'A')).state,'ok');x.total.verifiedCostAtoms='0';assert.equal((await c.aiAnalyticsRead(input,'A')).state,'unavailable');
});
test('revoked permissions and account change after aggregate read hide response',async()=>{
 const f=fixture(),c=controller(f,opts);f.mutate=()=>{f.keys=['finance.reports_read'];};assert.equal((await c.aiAnalyticsRead(input,'A')).state,'stale');f.keys=[...keys];f.mutate=()=>{f.user='B';};assert.equal((await c.aiAnalyticsRead(input,'A')).state,'stale');
});
test('UI is off and report values render as text only; real revenue unavailable',()=>{
 const fs=require('node:fs'),shared=fs.readFileSync(require.resolve('../shared/ravdic-cloud.js'),'utf8'),app=fs.readFileSync(require.resolve('../admin/app.js'),'utf8'),pages=fs.readFileSync(require.resolve('../admin/pages.js'),'utf8');
 assert.match(shared,/aiAnalyticsEnabled:false/);assert.ok(shared.includes("config.aiAnalyticsEnabled===true&&route==='/rest/v1/rpc/ravdic_ai_admin_usage_summary_v1'"));assert.ok(app.includes("value.textContent=v===null"));assert.ok(app.includes("authController.aiAnalyticsRead"));assert.ok(pages.includes("aiAnalyticsCanUse()?aiAnalyticsPanel()"));assert.ok(app.includes("aiAnalyticsGeneration++"));
});
