const test=require('node:test'),assert=require('node:assert/strict');
const {controller}=require('../admin/access.js');
const route='grok-4-3.genapi-v1',unit='input_token',actor='A';
const choice={routeKey:route,id:'grok-4-3',product:'ai_studio',family:'grok',category:'text'};
const row={...choice,name:'Grok 4.3',descriptionRu:'',descriptionEn:'',sortOrder:15,state:'disabled',mobileEnabled:false,webEnabled:false,billingServiceId:null,revision:7,contextTokens:1000000,maxOutputTokens:500000,billingBindingValid:false};
const opts={verifiedAiCatalogBackend:true,verifiedAiPricingEvidenceBackend:true};
const record={route,unit,observation:'12345678-1234-4234-8234-123456789abc',kind:'public_index',url:'https://gen-api.ru/pricing',variant:'grok-4-3',cost:'0.3125'};
const empty=()=>({status:'needs_sources',publishable:false,runtimeEnabled:false,routeKey:route,unit,currency:'RUB',quantityPerRate:1000,publicIndex:null,modelCard:null});
function fixture(){const f={keys:['ai_catalog.read','finance.pricing_manage'],user:actor,aal:'aal2',summary:empty(),calls:[],error:null,mutate:null};
 f.getVerifiedUser=async()=>f.user?{id:f.user}:null;f.getAssuranceLevel=async()=>({currentLevel:f.aal});f.getPermissions=async()=>f.keys.map(permission_key=>({permission_key}));
 f.captureSessionBinding=async()=>({actor:f.user});f.assertSessionBinding=async b=>b.actor===f.user?{id:f.user}:null;
 f.withVerifiedSession=async(b,fn)=>{if(b.actor!==f.user)throw Error('session');return fn();};
 f.getClient=async()=>({rpc:async(name,params)=>{f.calls.push([name,params]);if(name==='ravdic_ai_catalog_admin_read')return{data:{catalogVersion:1,runtimeEnabled:false,models:[row],routeChoices:[choice]}};if(name==='ravdic_ai_price_evidence_summary')return{data:f.summary};if(f.mutate)f.mutate();return f.error?{error:f.error}:{data:true};}});
 return f;}
async function setup(f=fixture(),options=opts){const c=controller(f,options);await c.aiCatalogRead(actor);return {f,c};}
const read=c=>c.aiPriceEvidenceRead(route,unit,actor);
test('price flags, two permissions, fresh catalog and AAL2 required',async()=>{
 for(const flag of [false,true]){const f=fixture();if(flag)f.keys=['ai_catalog.read'];const {c}=await setup(f,{...opts,verifiedAiPricingEvidenceBackend:flag});assert.notEqual((await read(c)).state,'ok');assert.equal(c.prepareAiPriceEvidence(record,actor),null);assert.equal(f.calls.length,1);}
 const f=fixture(),c=controller(f,opts);assert.equal((await read(c)).state,'invalid');await c.aiCatalogRead(actor);f.aal='aal1';assert.notEqual((await read(c)).state,'ok');assert.equal(f.calls.length,1);
});
test('validated summary, exact source and unit, price publication impossible',async()=>{
 const {f,c}=await setup();const source={source:record.url,variant:record.variant,recordedAt:'2026-12-28T15:00:00Z',costCalculation:'312500',proposedSaleCalculation:'317500',previousCostCalculation:'300000',deltaCalculation:'12500'};
 for(const bad of [{...empty(),publishable:true},{...empty(),runtimeEnabled:true},{...empty(),routeKey:'other'},{...empty(),quantityPerRate:1},{...empty(),publicIndex:{...source,proposedSaleCalculation:'0'}},{...empty(),publicIndex:{...source,deltaCalculation:'1'}},{...empty(),publicIndex:{...source,source:'https://evil.example'}},{...empty(),publicIndex:{...source,secret:'not allowed'}},{...empty(),status:'conflict'}]){
  f.summary=bad;assert.notEqual((await read(c)).state,'ok');assert.equal(c.prepareAiPriceEvidence(record,actor),null);
 }
 f.summary={...empty(),publicIndex:source,modelCard:{...source,source:'https://gen-api.ru/model/grok-4-3'},status:'matching_public_unverified'};assert.equal((await read(c)).state,'ok');
 assert.equal((await c.aiPriceEvidenceRead(route,'image',actor)).state,'invalid');assert.equal((await c.aiPriceEvidenceRead('unknown.genapi-v1',unit,actor)).state,'invalid');
});
test('manual evidence exact decimal, route and source; immutable reviewed one-shot RPC',async()=>{
 const {f,c}=await setup();assert.equal((await read(c)).state,'ok');
 for(const bad of [{...record,cost:0.3125},{...record,cost:'1e2'},{...record,cost:'-0.1'},{...record,cost:'0.0000001'},{...record,unit:'output_token'},{...record,variant:'<script>'},{...record,url:'https://evil.example'},{...record,observation:'bad'}])assert.equal(c.prepareAiPriceEvidence(bad,actor),null);
 const input={...record},h=c.prepareAiPriceEvidence(input,actor);assert.ok(h);input.cost='999';
 assert.deepEqual(await c.confirmAiPriceEvidence(h,actor),{state:'ok',changed:true});assert.equal((await c.confirmAiPriceEvidence(h,actor)).state,'invalid');assert.equal(c.prepareAiPriceEvidence(record,actor),null);
 assert.deepEqual(f.calls.at(-1),['ravdic_ai_record_price_evidence',{p_observation:record.observation,p_route:route,p_unit:unit,p_kind:record.kind,p_url:record.url,p_variant:record.variant,p_cost:record.cost}]);
});
test('permission removal before dispatch, stale catalog, changed user, uncertain no retry',async()=>{
 const {f,c}=await setup();await read(c);let h=c.prepareAiPriceEvidence(record,actor);f.keys=['finance.pricing_manage'];assert.equal((await c.confirmAiPriceEvidence(h,actor)).state,'forbidden');assert.equal(f.calls.length,2);
 f.keys.push('ai_catalog.read');await read(c);h=c.prepareAiPriceEvidence(record,actor);await c.aiCatalogRead(actor);assert.equal((await c.confirmAiPriceEvidence(h,actor)).state,'stale');
 await read(c);h=c.prepareAiPriceEvidence(record,actor);f.user='B';assert.equal((await c.confirmAiPriceEvidence(h,actor)).state,'forbidden');f.user=actor;
 await read(c);h=c.prepareAiPriceEvidence(record,actor);f.error={code:'XX000'};assert.equal((await c.confirmAiPriceEvidence(h,actor)).state,'uncertain');assert.equal((await c.confirmAiPriceEvidence(h,actor)).state,'invalid');assert.equal(c.prepareAiPriceEvidence(record,actor),null);
});
test('both permissions also checked after RPC and stale response hidden',async()=>{
 const {f,c}=await setup();await read(c);const h=c.prepareAiPriceEvidence(record,actor);f.mutate=()=>{f.keys=['finance.pricing_manage'];};assert.equal((await c.confirmAiPriceEvidence(h,actor)).state,'stale');assert.equal(c.prepareAiPriceEvidence(record,actor),null);
});
test('UI remains disabled and exposes only record and summary with reviewed safe text',()=>{
 const fs=require('node:fs'),shared=fs.readFileSync(require.resolve('../shared/ravdic-cloud.js'),'utf8'),app=fs.readFileSync(require.resolve('../admin/app.js'),'utf8'),pages=fs.readFileSync(require.resolve('../admin/pages.js'),'utf8');
 assert.match(shared,/aiPricingEvidenceEnabled:false/);assert.ok(shared.includes("'/rest/v1/rpc/ravdic_ai_price_evidence_summary'"));assert.ok(shared.includes("'ravdic_ai_record_price_evidence','ravdic_dialogue_send'"));assert.ok(pages.includes('aiPricingCanUse()?aiPricingPanel()'));assert.ok(app.includes("textContent=aiPrice.review"));assert.ok(app.includes("textContent=priceSummaryText(aiPrice.summary)"));assert.ok(app.includes("authController.confirmAiPriceEvidence"));
});
