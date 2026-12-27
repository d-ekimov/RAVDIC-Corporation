const test=require('node:test'),assert=require('node:assert/strict');
const {controller}=require('../admin/access.js');
const route={routeKey:'grok-4-3.genapi-v1',id:'grok-4-3',product:'ai_studio',family:'grok',category:'text'};
const other={routeKey:'other-model.genapi-v1',id:'other-model',product:'ai_studio',family:'other',category:'text'};
const row={...route,name:'Grok 4.3',descriptionRu:'',descriptionEn:'',sortOrder:15,state:'disabled',mobileEnabled:false,webEnabled:false,billingServiceId:null,revision:7,contextTokens:1000000,maxOutputTokens:500000,billingBindingValid:false};
const snapshot=()=>({catalogVersion:1,runtimeEnabled:false,models:[{...row}],routeChoices:[{...route},{...other}]});
function fixture({keys=['ai_catalog.read','ai_catalog.manage'],aal='aal2',data=snapshot(),user='A'}={}){
 const f={calls:[],keys,aal,user,data,error:null};
 f.getVerifiedUser=async()=>f.user?{id:f.user}:null;f.getAssuranceLevel=async()=>({currentLevel:f.aal});f.getPermissions=async()=>f.keys.map(permission_key=>({permission_key}));
 f.captureSessionBinding=async()=>({actor:f.user});f.assertSessionBinding=async b=>b.actor===f.user?{id:f.user}:null;
 f.withVerifiedSession=async(b,fn)=>{if(b.actor!==f.user)throw Error('session');return fn();};
 f.getClient=async()=>({rpc:async(name,params)=>{f.calls.push([name,params]);if(name==='ravdic_ai_catalog_admin_read')return{data:f.data};if(f.error)return {error:f.error};return{data:name==='ravdic_ai_catalog_admin_create'?'other-model':true};}});
 return f;
}
const edit={action:'update',product:'ai_studio',id:row.id,routeKey:row.routeKey,name:'New display name',descriptionRu:'Описание',descriptionEn:'Description',sortOrder:1,state:'disabled',mobileEnabled:false,webEnabled:false};
test('AI catalog flag false and missing/AAL1 permissions dispatch no RPC',async()=>{
 for(const [args,enabled] of [[{},false],[{keys:['products.manage']},true],[{aal:'aal1'},true],[{user:null},true]]){
  const f=fixture(args),c=controller(f,{verifiedAiCatalogBackend:enabled});
  assert.notEqual((await c.aiCatalogRead('A')).state,'ok');assert.equal(c.prepareAiCatalog(edit,'A'),null);assert.equal(f.calls.length,0);
 }
});
test('AI catalog exact DTO and trusted registered routes, reject malformed or extra data',async()=>{
 for(const data of [{...snapshot(),runtimeEnabled:true},{...snapshot(),models:[{...row,provider_model_key:'private'}]},{...snapshot(),models:[{...row,revision:0}]},{...snapshot(),models:[{...row,name:'<script>'}]},{...snapshot(),models:[{...row,routeKey:other.routeKey}]},{...snapshot(),models:[row,row]},{...snapshot(),routeChoices:[]} ]){
  const f=fixture({data}),c=controller(f,{verifiedAiCatalogBackend:true});
  assert.notEqual((await c.aiCatalogRead('A')).state,'ok');assert.equal(c.prepareAiCatalog(edit,'A'),null);
 }
 const f=fixture(),c=controller(f,{verifiedAiCatalogBackend:true}),r=await c.aiCatalogRead('A');assert.equal(r.state,'ok');assert.equal(r.data.runtimeEnabled,false);assert.equal(Object.isFrozen(r.data.models[0]),true);
});
test('AI catalog explicit revision CAS and one-shot confirmation; no cross-model or arbitrary provider route',async()=>{
 const f=fixture(),c=controller(f,{verifiedAiCatalogBackend:true});await c.aiCatalogRead('A');
 for(const bad of [{...edit,routeKey:'https://example.invalid'},{...edit,routeKey:other.routeKey},{...edit,name:'<script>'},{...edit,sortOrder:NaN},{...edit,state:'configured',mobileEnabled:true},{...edit,mobileEnabled:true}])assert.equal(c.prepareAiCatalog(bad,'A'),null);
 const h=c.prepareAiCatalog({...edit,revision:999,p_expected_revision:999},'A');assert.ok(h);
 assert.deepEqual(await c.confirmAiCatalog(h,'A'),{state:'ok',changed:true});
 assert.equal((await c.confirmAiCatalog(h,'A')).state,'invalid');
 assert.deepEqual(f.calls.at(-1),['ravdic_ai_catalog_admin_update',{p_product:'ai_studio',p_model:row.id,p_expected_revision:7,p_route:row.routeKey,p_name:'New display name',p_description_ru:'Описание',p_description_en:'Description',p_order:1,p_state:'disabled',p_mobile:false,p_web:false}]);
 assert.equal(c.prepareAiCatalog(edit,'A'),null);
});
test('AI catalog create from pre-admitted route only, must read fresh and reverify role',async()=>{
 const f=fixture(),c=controller(f,{verifiedAiCatalogBackend:true});await c.aiCatalogRead('A');
 assert.equal(c.prepareAiCatalog({action:'create',routeKey:route.routeKey},'A'),null);
 let h=c.prepareAiCatalog({action:'create',routeKey:other.routeKey},'A');assert.ok(h);f.keys=['ai_catalog.read'];assert.equal((await c.confirmAiCatalog(h,'A')).state,'forbidden');assert.equal(f.calls.length,1);
 f.keys.push('ai_catalog.manage');await c.aiCatalogRead('A');h=c.prepareAiCatalog({action:'create',routeKey:other.routeKey},'A');assert.equal((await c.confirmAiCatalog(h,'A')).state,'ok');assert.deepEqual(f.calls.at(-1),['ravdic_ai_catalog_admin_create',{p_route:other.routeKey}]);
});
test('AI catalog stale confirmation after account switch, reload, invalidation; conflict and uncertain not retried',async()=>{
 const f=fixture(),c=controller(f,{verifiedAiCatalogBackend:true});
 await c.aiCatalogRead('A');let h=c.prepareAiCatalog(edit,'A');await c.aiCatalogRead('A');assert.equal((await c.confirmAiCatalog(h,'A')).state,'stale');
 h=c.prepareAiCatalog(edit,'A');c.invalidate();assert.equal((await c.confirmAiCatalog(h,'A')).state,'stale');
 await c.aiCatalogRead('A');h=c.prepareAiCatalog(edit,'A');f.user='B';assert.equal((await c.confirmAiCatalog(h,'A')).state,'forbidden');
 f.user='A';await c.aiCatalogRead('A');h=c.prepareAiCatalog(edit,'A');f.error={code:'40001'};assert.equal((await c.confirmAiCatalog(h,'A')).state,'conflict');assert.equal((await c.confirmAiCatalog(h,'A')).state,'invalid');assert.equal(c.prepareAiCatalog(edit,'A'),null);
 f.error={code:'XX000'};await c.aiCatalogRead('A');h=c.prepareAiCatalog(edit,'A');assert.equal((await c.confirmAiCatalog(h,'A')).state,'uncertain');assert.equal((await c.confirmAiCatalog(h,'A')).state,'invalid');
});
test('AI catalog UI is production-disabled and uses textContent, explicit review and exact scoped controller',()=>{
 const fs=require('node:fs');const shared=fs.readFileSync(require.resolve('../shared/ravdic-cloud.js'),'utf8'),app=fs.readFileSync(require.resolve('../admin/app.js'),'utf8'),pages=fs.readFileSync(require.resolve('../admin/pages.js'),'utf8');
 assert.match(shared,/aiCatalogEnabled:false/);assert.match(app,/verifiedAiCatalogBackend:AI_CATALOG_BACKEND_VERIFIED/);assert.ok(app.includes("textContent=aiCatalog.review"));assert.ok(pages.includes("AI_CATALOG_BACKEND_VERIFIED&&aiCatalogCanUse()?aiCatalogPanel()"));assert.ok(app.includes("authController.prepareAiCatalog"));assert.ok(app.includes("authController.confirmAiCatalog"));
});
