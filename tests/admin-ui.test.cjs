const test=require('node:test'), assert=require('node:assert/strict');
const {controller}=require('../admin/access.js');
function fake({user='A',aal='aal2',keys=['users.read'],data=[{display_name:'<img onerror=alert(1)>',email:'synthetic@example.test',details:'hidden'}]}={}){
 let calls=[]; let currentUser=user;
 return {calls,setUser:u=>currentUser=u,getVerifiedUser:async()=>currentUser?{id:currentUser}:null,getAssuranceLevel:async()=>({currentLevel:aal}),getPermissions:async()=>keys.map(permission_key=>({permission_key})),getClient:async()=>({rpc:async(...a)=>{calls.push(a);return{data,error:null}}})};
}
test('signed out, AAL1, ordinary permission fail closed',async()=>{
 for(const [args,state] of [[{user:null},'signed-out'],[{aal:'aal1'},'mfa'],[{keys:['products.use','profile.manage_own']},'forbidden']]){
  const m=fake(args), c=controller(m,{verifiedBackend:true});assert.equal((await c.check()).state,state);assert.notEqual((await c.read('users',0,'A')).state,'ok');assert.equal(m.calls.length,0);
 }
});
test('unverified backend never calls admin RPC',async()=>{const m=fake(),c=controller(m);assert.equal((await c.check()).state,'authorized');assert.equal((await c.read('users',0,'A')).state,'unavailable');assert.equal(m.calls.length,0)});
test('permission specific, bounded and exact reads; no unexpected sensitive details',async()=>{const m=fake(),c=controller(m,{verifiedBackend:true});assert.equal((await c.read('audit',0,'A')).state,'forbidden');assert.equal((await c.read('users',200,'A')).state,'unavailable');const r=await c.read('users',1,'A');assert.equal(r.state,'ok');assert.equal(r.rows[0].details,undefined);assert.deepEqual(m.calls,[['ravdic_get_users',{p_limit:50,p_offset:50}]]);});
test('stale result after signout or account changes is discarded',async()=>{const m=fake();m.getClient=async()=>({rpc:async()=>{m.setUser('B');return {data:[{email:'old@example.test'}]}}}); const c=controller(m,{verifiedBackend:true});assert.equal((await c.read('users',0,'A')).state,'stale')});
test('malformed response and unknown RPC fail closed',async()=>{const m=fake({data:{email:'bad'}}),c=controller(m,{verifiedBackend:true});assert.equal((await c.read('users',0,'A')).state,'unavailable');assert.equal((await c.read('constructor',0,'A')).state,'unavailable')});
test('session change while permission query pending invalidates access',async()=>{const m=fake();m.getPermissions=async()=>{m.setUser('B');return [{permission_key:'users.read'}]};assert.notEqual((await controller(m).check()).state,'authorized')});
test('release wires protected reads but preserves separate write gates',()=>{const fs=require('node:fs'),path=require('node:path'),base=path.join(__dirname,'..','admin');const html=fs.readFileSync(path.join(base,'index.html'),'utf8'),js=fs.readFileSync(path.join(base,'app.js'),'utf8');assert.ok(html.indexOf('ravdic-cloud.js')<html.indexOf('app.js'));assert.ok(html.indexOf('access.js')<html.indexOf('app.js'));assert.match(js,/VERIFIED_BACKEND=true/);assert.match(js,/CMS_BACKEND_VERIFIED=window\.RAVDICCloud\?\.config\?\.cmsEnabled===true/);assert.match(js,/SUPPORT_BACKEND_VERIFIED=window\.RAVDICCloud\?\.config\?\.supportEnabled===true/);assert.match(js,/ROLE_BACKEND_VERIFIED=window\.RAVDICCloud\?\.config\?\.rolesEnabled===true/);assert.match(js,/OVERVIEW_BACKEND_VERIFIED=window\.RAVDICCloud\?\.config\?\.overviewEnabled===true/);const shared=fs.readFileSync(path.join(base,'..','shared','ravdic-cloud.js'),'utf8');assert.match(shared,/releaseMode:'core-readonly',liveEnabled:true,cmsEnabled:true,supportEnabled:true/);assert.match(js,/td\.textContent/);});

test('real administration entry with synthetic session never invokes live admin reads',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin');
 const m=fake(),dom=new Map(),event={};
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',setAttribute(){},querySelector(){return null},replaceChildren(){},append(){}});return dom.get(id)};
 const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){}},setTimeout,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:{controller},addEventListener(){},scrollTo(){}}};
 vm.createContext(ctx);
 for(const file of ['translations.js','pages.js','charts.js','app.js'])vm.runInContext(fs.readFileSync(path.join(base,file),'utf8'),ctx,{filename:file});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(elem('view').innerHTML,/Access verified/);assert.equal(m.calls.length,0);
 m.setUser(null);event.auth('SIGNED_OUT');assert.match(elem('view').innerHTML,/Checking session/);
 await new Promise(resolve=>setTimeout(resolve,10));
 assert.match(elem('view').innerHTML,/Sign in to your RAVDIC account/);assert.equal(m.calls.length,0);
});

test('pagehide clears BFCache DOM immediately; persisted pageshow requires fresh verification',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin');
 const m=fake(),dom=new Map(),event={};let heldResolve,hold=false;let checks=0;
 m.getPermissions=async()=>{checks++;if(hold)return new Promise(r=>heldResolve=r);return [{permission_key:'users.read'}]};
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',setAttribute(){},querySelector(){return null},replaceChildren(){},append(){}});return dom.get(id)};
 const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){}},setTimeout,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:{controller},addEventListener(name,cb){event[name]=cb},scrollTo(){}}};
 vm.createContext(ctx);
 for(const file of ['translations.js','pages.js','charts.js','app.js'])vm.runInContext(fs.readFileSync(path.join(base,file),'utf8'),ctx,{filename:file});
 await new Promise(resolve=>setImmediate(resolve));assert.match(elem('view').innerHTML,/Access verified/);
 elem('view').innerHTML='PRIVATE OLD DATA';elem('header').innerHTML='PRIVATE OLD SESSION';
 event.pagehide({persisted:true});
 assert.match(elem('view').innerHTML,/Checking session/);assert.doesNotMatch(elem('view').innerHTML,/PRIVATE OLD/);assert.doesNotMatch(elem('header').innerHTML,/AAL2|PRIVATE OLD/);
 const n=checks;await new Promise(resolve=>setTimeout(resolve,5));assert.equal(checks,n);
 hold=true;event.pageshow({persisted:true});await new Promise(resolve=>setImmediate(resolve));assert.equal(typeof heldResolve,'function');assert.match(elem('view').innerHTML,/Checking session/);
 event.pagehide({persisted:true});hold=false;m.setUser(null);event.pageshow({persisted:true});await new Promise(resolve=>setImmediate(resolve));assert.match(elem('view').innerHTML,/Sign in to your RAVDIC account/);
 heldResolve([{permission_key:'users.read'}]);await new Promise(resolve=>setImmediate(resolve));
 assert.match(elem('view').innerHTML,/Sign in to your RAVDIC account/);assert.equal(m.calls.length,0);
});

const cmsId='11111111-1111-4111-8111-111111111111';
const cmsInput={article_id:null,revision:0,action:'save_draft',title_ru:'RU',title_en:'EN',body_ru:'Text RU',body_en:'Text EN',sites:['web','apps']};
function cmsFixture(options={}){
 const m=fake({keys:['news.publish'],...options});
 const calls=[],bindings=new WeakSet();let used=0;let current='A';
 return Object.assign(m,{calls,used:()=>used,setUser:id=>{current=id},getVerifiedUser:async()=>current?{id:current}:null,
   captureSessionBinding:async()=>{const b={owner:current};bindings.add(b);return b},
   assertSessionBinding:async b=>{if(!bindings.has(b)||b.owner!==current)throw Error('expired');return{id:current}},
   withVerifiedSession:async(b,operation)=>{await m.assertSessionBinding(b);bindings.delete(b);used++;return operation()},
   getClient:async()=>({rpc:async(name,params)=>{calls.push([name,params]);return {data:name==='ravdic_cms_change'?{article_id:cmsId,revision:1,publish_at:null}:[{article_id:cmsId,revision:1,title_ru:'RU',title_en:'EN',sites:['web'],untrusted:'do not expose'}]}}})
 });
}
test('CMS validation rejects unsafe content, raw media, arbitrary sites and revision',()=>{
 const {cmsParams}=require('../admin/access.js');assert.ok(cmsParams(cmsInput));
 for(const invalid of [{...cmsInput,title_ru:'<img onerror=alert(1)>'},{...cmsInput,sites:['admin']},{...cmsInput,sites:['web','web']},{...cmsInput,media_key:'url'},{...cmsInput,revision:1},{...cmsInput,action:'publish'}])assert.equal(cmsParams(invalid),null);
 assert.equal(cmsParams({...cmsInput,article_id:cmsId,revision:5,action:'publish',publish_at:'2026-12-27T12:00:00Z'}).p_publish_at,'2026-12-27T12:00:00.000Z');
});
test('CMS live gate stays closed, no permission or MFA no RPC',async()=>{
 for(const [fixture,opt,expected] of [[cmsFixture(),{},'unavailable'],[cmsFixture({keys:['users.read']}),{verifiedCmsBackend:true},'forbidden'],[cmsFixture({aal:'aal1'}),{verifiedCmsBackend:true},'forbidden']]){
  const c=controller(fixture,opt);assert.equal((await c.cmsChange(cmsInput,'A')).state,expected);assert.equal((await c.cmsRead(null,false,0,'A')).state,expected);assert.equal(fixture.calls.length,0);
 }
});
test('CMS synthetic exact RPC with one-use verified session, sanitizes read projection',async()=>{
 const m=cmsFixture(),c=controller(m,{verifiedCmsBackend:true});
 const saved=await c.cmsChange(cmsInput,'A');assert.equal(saved.state,'ok');assert.equal(saved.article_id,cmsId);
 const list=await c.cmsRead(null,false,1,'A');assert.equal(list.state,'ok');assert.equal(list.rows[0].untrusted,undefined);
 assert.equal(m.used(),2);
 assert.deepEqual(m.calls[0],['ravdic_cms_change',{p_action:'save_draft',p_article_id:null,p_expected_revision:0,p_title_ru:'RU',p_title_en:'EN',p_body_ru:'Text RU',p_body_en:'Text EN',p_sites:['web','apps'],p_media_key:null,p_publish_at:null}]);
 assert.deepEqual(m.calls[1],['ravdic_cms_admin_read',{p_article_id:null,p_history:false,p_limit:50,p_offset:50}]);
});
test('CMS in-flight session drift cancels request and unexpected result does not retry',async()=>{
 const m=cmsFixture(),c=controller(m,{verifiedCmsBackend:true});m.captureSessionBinding=async()=>{m.setUser('B');return {owner:'B'}};
 assert.notEqual((await c.cmsChange(cmsInput,'A')).state,'ok');assert.equal(m.calls.length,0);
 const x=cmsFixture(),d=controller(x,{verifiedCmsBackend:true});let n=0;x.getClient=async()=>({rpc:async()=>{n++;throw Error('network')}});
 assert.equal((await d.cmsChange(cmsInput,'A')).state,'uncertain');assert.equal(n,1);
});
test('CMS UI retains local preview only and clears old data on BFCache restore',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin'),api=require('../admin/access.js');
 const m=cmsFixture(),dom=new Map(),event={};
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',value:'',checked:false,disabled:false,setAttribute(){},querySelector(){return null},replaceChildren(){},append(){}});return dom.get(id)};
 const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/#news'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){},createElement(){return {textContent:'',append(){}}}},setTimeout,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:api,addEventListener(name,cb){event[name]=cb},scrollTo(){}}};
 vm.createContext(ctx);for(const file of ['translations.js','pages.js','charts.js','app.js'])vm.runInContext(fs.readFileSync(path.join(base,file),'utf8'),ctx,{filename:file});
 await new Promise(resolve=>setImmediate(resolve));assert.match(elem('view').innerHTML,/Access verified/);
 assert.equal(elem('cms-save').disabled,true);assert.match(elem('cms-status').textContent,/Local preview only/);
 for(const [id,v] of [['cms-title-ru','RU'],['cms-title-en','EN'],['cms-body-ru','A'],['cms-body-en','javascript:alert(1)']]){elem(id).value=v;elem(id).oninput()}
 elem('cms-site-web').checked=true;elem('cms-site-web').onchange();elem('cms-preview').onclick();
 assert.equal(elem('cms-preview-body').textContent,'javascript:alert(1)');assert.equal(elem('cms-preview-panel').hidden,false);assert.equal(m.calls.length,0);
 event.pagehide({persisted:true});assert.match(elem('view').innerHTML,/Checking session/);m.setUser(null);event.pageshow({persisted:true});await new Promise(resolve=>setImmediate(resolve));assert.match(elem('view').innerHTML,/Sign in to your RAVDIC account/);assert.equal(m.calls.length,0);
});

test('synthetic CMS enabled only inside VM exercises save, publish, history, unpublish',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin'),api=require('../admin/access.js');
 const m=cmsFixture(),dom=new Map(),event={};let row=null,published=null,history=[];
 m.getClient=async()=>({rpc:async(name,p)=>{
   m.calls.push([name,p]);
   if(name==='ravdic_cms_admin_read')return {data:p.p_history?history:row?[{...row,publish_at:published}]:[]};
   if(p.p_action==='save_draft')row={article_id:cmsId,revision:1,title_ru:p.p_title_ru,title_en:p.p_title_en,body_ru:p.p_body_ru,body_en:p.p_body_en,sites:p.p_sites};
   else {assert.equal(row.revision,p.p_expected_revision);row.revision++;published=p.p_action==='publish'?'2026-12-27T12:00:00Z':null;}
   history.unshift({article_id:cmsId,revision:row.revision,action:p.p_action,snapshot:{title_ru:row.title_ru,title_en:row.title_en}});
   return {data:{article_id:cmsId,revision:row.revision,publish_at:published}};
 }});
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',value:'',checked:false,disabled:false,setAttribute(){},querySelector(){return null},replaceChildren(){},append(){}});return dom.get(id)};
 const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/#news'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){},createElement(){return {textContent:'',append(){}}}},setTimeout,Date,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:api,addEventListener(name,cb){event[name]=cb},scrollTo(){}}};
 vm.createContext(ctx);
 for(const file of ['translations.js','pages.js','charts.js','app.js']){let js=fs.readFileSync(path.join(base,file),'utf8');if(file==='app.js'){ctx.window.RAVDICCloud.config={cmsEnabled:true}}vm.runInContext(js,ctx,{filename:file})}
 await new Promise(resolve=>setImmediate(resolve));for(const [id,v] of [['cms-title-ru','RU'],['cms-title-en','EN'],['cms-body-ru','A'],['cms-body-en','B']]){elem(id).value=v;elem(id).oninput()}
 elem('cms-site-web').checked=true;elem('cms-site-web').onchange();assert.equal(elem('cms-save').disabled,false);await elem('cms-save').onclick();
 assert.ok(row, 'save failed: '+elem('cms-status').textContent+' calls '+JSON.stringify(m.calls));assert.equal(row.revision,1);assert.equal(elem('cms-publish').disabled,false);await elem('cms-publish').onclick();assert.equal(row.revision,2);assert.equal(elem('cms-unpublish').disabled,false);
 await elem('cms-history').onclick();assert.equal(history.length,2);await elem('cms-unpublish').onclick();assert.equal(row.revision,3);assert.equal(published,null);assert.equal(elem('cms-unpublish').disabled,true);
 assert.deepEqual(m.calls.filter(a=>a[0]==='ravdic_cms_change').map(a=>a[1].p_action),['save_draft','publish','unpublish']);
});

const supportId='33333333-3333-4333-8333-333333333333',supportTime='2026-12-26T19:49:43.123456+00:00';
const supportRequest={ticket_id:supportId,expected_status:'open',expected_updated_at:supportTime,new_status:'in_progress',staff_reply:'<b>literal reply</b>'};
function supportFixture(options={}){
 const m=cmsFixture({keys:['support.manage'],...options});
 const ticket={ticket_id:supportId,user_id:cmsId,subject:'<img onerror=alert(1)>',body:'<script>literal body</script>',status:'open',updated_at:supportTime,staff_reply:null,created_at:supportTime};
 m.getClient=async()=>({rpc:async(name,params)=>{
  m.calls.push([name,params]);
  if(name==='ravdic_get_support_tickets')return {data:[{...ticket,extra:'private'}]};
  if(params.p_expected_updated_at!==ticket.updated_at||params.p_expected_status!==ticket.status)return {error:{code:'22023'}};
  ticket.status=params.p_new_status;ticket.staff_reply=params.p_staff_reply??ticket.staff_reply;ticket.updated_at='2026-12-26T19:49:43.123457+00:00';return {data:true};
 }});
 return m;
}
test('support gate, permission, MFA, pagination and closed tickets fail closed',async()=>{
 for(const [fixture,opt,expected] of [[supportFixture(),{},'unavailable'],[supportFixture({keys:['users.read']}),{verifiedSupportBackend:true},'forbidden'],[supportFixture({aal:'aal1'}),{verifiedSupportBackend:true},'forbidden']]){
  const c=controller(fixture,opt);assert.equal((await c.supportUpdate(supportRequest,'A')).state,expected);assert.equal((await c.supportRead(null,0,'A')).state,expected);assert.equal(fixture.calls.length,0);
 }
 const m=supportFixture(),c=controller(m,{verifiedSupportBackend:true});
 for(const bad of [{...supportRequest,expected_status:'resolved'},{...supportRequest,new_status:'open'},{...supportRequest,expected_updated_at:'yesterday'},{...supportRequest,staff_reply:' '.repeat(3)}])assert.equal((await c.supportUpdate(bad,'A')).state,'invalid');
 assert.equal((await c.supportRead('invalid',0,'A')).state,'invalid');assert.equal((await c.supportRead(null,401,'A')).state,'invalid');assert.equal(m.calls.length,0);
});
test('support exact CAS timestamp and bounded list, one-use bindings, stale error',async()=>{
 const m=supportFixture(),c=controller(m,{verifiedSupportBackend:true});
 const list=await c.supportRead('open',2,'A');assert.equal(list.state,'ok');assert.equal(list.rows[0].updated_at,supportTime);assert.equal(list.rows[0].extra,undefined);
 const changed=await c.supportUpdate(supportRequest,'A');assert.deepEqual(changed,{state:'ok',changed:true});
 assert.equal((await c.supportUpdate(supportRequest,'A')).state,'conflict');assert.equal(m.used(),3);
 assert.deepEqual(m.calls[0],['ravdic_get_support_tickets',{p_status:'open',p_limit:25,p_offset:50}]);
 assert.deepEqual(m.calls[1],['ravdic_update_support_ticket',{p_ticket_id:supportId,p_expected_status:'open',p_expected_updated_at:supportTime,p_new_status:'in_progress',p_staff_reply:'<b>literal reply</b>'}]);
});
test('support session drift and uncertain network never retry',async()=>{
 const m=supportFixture(),c=controller(m,{verifiedSupportBackend:true});m.captureSessionBinding=async()=>{m.setUser('B');return {owner:'B'}};
 assert.notEqual((await c.supportUpdate(supportRequest,'A')).state,'ok');assert.equal(m.calls.length,0);
 const x=supportFixture(),d=controller(x,{verifiedSupportBackend:true});let n=0;x.getClient=async()=>({rpc:async()=>{n++;throw Error('network')}});
 assert.equal((await d.supportUpdate(supportRequest,'A')).state,'uncertain');assert.equal(n,1);
});
test('support real UI gate disabled; synthetic enabled VM renders plaintext, updates, closes and clears BFCache',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin'),api=require('../admin/access.js');
 for(const enabled of [false,true]){
  const m=supportFixture(),dom=new Map(),event={};
  const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',value:'',checked:false,disabled:false,setAttribute(){},querySelector(){return null},replaceChildren(){},append(){}});return dom.get(id)};
  const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/#support'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){},createElement(){return {textContent:'',append(){}}}},setTimeout,Date,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:api,addEventListener(name,cb){event[name]=cb},scrollTo(){}}};
  vm.createContext(ctx);for(const file of ['translations.js','pages.js','charts.js','app.js']){let js=fs.readFileSync(path.join(base,file),'utf8');if(file==='app.js'){assert.match(js,/SUPPORT_BACKEND_VERIFIED=window\.RAVDICCloud\?\.config\?\.supportEnabled===true/);ctx.window.RAVDICCloud.config={supportEnabled:enabled}}vm.runInContext(js,ctx,{filename:file})}
  await new Promise(resolve=>setImmediate(resolve));assert.match(elem('view').innerHTML,/Access verified/);
  if(!enabled){assert.equal(elem('support-save').disabled,true);assert.match(elem('support-status').textContent,/not verified/);assert.equal(m.calls.length,0);continue}
  elem('support-tickets').value=supportId;elem('support-tickets').onchange();assert.equal(elem('support-body').textContent,'<script>literal body</script>');
  elem('support-reply').oninput({target:{value:'RU reply'}});await elem('support-save').onclick();
  assert.equal(elem('support-existing').textContent,'RU reply');elem('support-new-status').onchange({target:{value:'resolved'}});await elem('support-save').onclick();assert.equal(elem('support-save').disabled,true);
  assert.deepEqual(m.calls.filter(a=>a[0]==='ravdic_update_support_ticket').map(a=>a[1].p_new_status),['in_progress','resolved']);
  assert.equal(m.calls.filter(a=>a[0]==='ravdic_update_support_ticket')[1][1].p_expected_updated_at,'2026-12-26T19:49:43.123457+00:00');
  event.pagehide({persisted:true});assert.match(elem('view').innerHTML,/Checking session/);m.setUser(null);event.pageshow({persisted:true});await new Promise(resolve=>setImmediate(resolve));assert.match(elem('view').innerHTML,/Sign in to your RAVDIC account/);
 }
});

const roleTarget='44444444-4444-4444-8444-444444444444',roleOwner='55555555-5555-4555-8555-555555555555';
const roleOptions={verifiedRoleBackend:true,verifiedProductBackend:true,roleKeys:['admin','developer','support','user','owner'],productKeys:['ai_studio','evoai']};
function roleFixture(opts={}){
 const m=cmsFixture({keys:['users.read','roles.manage','products.access_manage'],...opts});
 const rows=[{user_id:roleTarget,display_name:'<img attack>',assigned_roles:['user','support']},{user_id:roleOwner,display_name:'owner',assigned_roles:['owner']},{user_id:'A',display_name:'self',assigned_roles:['admin']}];
 m.rows=rows;m.getClient=async()=>({rpc:async(name,params)=>{
  m.calls.push([name,params]);
  if(name==='ravdic_get_users')return {data:rows};
  if(name==='ravdic_assign_role')rows[0].assigned_roles.push(params.p_role_key);
  if(name==='ravdic_revoke_role')rows[0].assigned_roles=rows[0].assigned_roles.filter(k=>k!==params.p_role_key);
  return {data:true};
 }});return m;
}
test('roles backend disabled, permission and bounded verified targets only',async()=>{
 const off=roleFixture(),c=controller(off);assert.equal((await c.roleRead(0,'roles','A')).state,'unavailable');assert.equal(c.prepareRoleAction({action:'assign',user_id:roleTarget,role_key:'developer'},'A'),null);assert.equal(off.calls.length,0);
 for(const args of [{keys:['roles.manage']},{aal:'aal1'},{keys:['users.read','products.access_manage']}])assert.equal((await controller(roleFixture(args),roleOptions).roleRead(0,'roles','A')).state,'forbidden');
 const m=roleFixture(),r=controller(m,roleOptions);assert.deepEqual((await r.roleRead(0,'roles','A')).rows.map(x=>x.user_id),[roleTarget]);
 for(const input of [{action:'assign',user_id:roleOwner,role_key:'admin'},{action:'assign',user_id:cmsId,role_key:'admin'},{action:'assign',user_id:roleTarget,role_key:'owner'},{action:'revoke',user_id:roleTarget,role_key:'user'},{action:'assign',user_id:roleTarget,role_key:'fake'}])assert.equal(r.prepareRoleAction(input,'A'),null);
});
test('role confirmation one-use, exact assign/revoke, fresh reviewed target and no optimistic success',async()=>{
 const m=roleFixture(),c=controller(m,roleOptions);await c.roleRead(0,'roles','A');
 let grant=c.prepareRoleAction({action:'assign',user_id:roleTarget,role_key:'developer'},'A');assert.ok(grant);assert.equal(m.calls.length,1);assert.deepEqual(await c.confirmRoleAction(grant,'A'),{state:'ok',changed:true});assert.equal((await c.confirmRoleAction(grant,'A')).state,'invalid');
 await c.roleRead(0,'roles','A');let revoke=c.prepareRoleAction({action:'revoke',user_id:roleTarget,role_key:'support'},'A');assert.deepEqual(await c.confirmRoleAction(revoke,'A'),{state:'ok',changed:true});
 assert.deepEqual(m.calls.filter(a=>a[0]!=='ravdic_get_users'),[['ravdic_assign_role',{p_user_id:roleTarget,p_role_key:'developer'}],['ravdic_revoke_role',{p_user_id:roleTarget,p_role_key:'support'}]]);
});
test('product restriction exact status, grant term protection and stale target rejection',async()=>{
 const m=roleFixture(),c=controller(m,roleOptions);await c.roleRead(0,'products','A');
 const grantInput={action:'grant',user_id:roleTarget,product_key:'evoai',access_status:'active'};assert.equal(c.prepareRoleAction(grantInput,'A'),null);
 const restrict=c.prepareRoleAction({action:'restrict',user_id:roleTarget,product_key:'evoai',access_status:'suspended'},'A');assert.ok(restrict);assert.equal((await c.confirmRoleAction(restrict,'A')).state,'ok');
 await c.roleRead(0,'roles','A');const action=c.prepareRoleAction({action:'assign',user_id:roleTarget,role_key:'developer'},'A');m.rows[0].assigned_roles.push('owner');assert.equal((await c.confirmRoleAction(action,'A')).state,'conflict');assert.equal(m.calls.filter(a=>a[0]==='ravdic_assign_role').length,0);
 const synthetic=roleFixture(),d=controller(synthetic,{...roleOptions,verifiedGrantTermSafety:true});await d.roleRead(0,'products','A');assert.equal((await d.confirmRoleAction(d.prepareRoleAction(grantInput,'A'),'A')).state,'ok');assert.deepEqual(synthetic.calls.at(-1),['ravdic_grant_product_access',{p_user_id:roleTarget,p_product_key:'evoai',p_access_status:'active',p_expires_at:null}]);
});
test('confirmation invalidation on auth, pages and lost verified binding',async()=>{
 const m=roleFixture(),c=controller(m,roleOptions);await c.roleRead(0,'roles','A');const input={action:'assign',user_id:roleTarget,role_key:'developer'};const a=c.prepareRoleAction(input,'A');c.invalidate();assert.equal((await c.confirmRoleAction(a,'A')).state,'stale');assert.equal(c.prepareRoleAction(input,'A'),null);assert.equal(m.calls.filter(a=>a[0]!=='ravdic_get_users').length,0);
});

test('overview exact independent permission and bigint text preserves precision',async()=>{
 const m=cmsFixture({keys:['users.read']});m.getClient=async()=>({rpc:async(name,params)=>{m.calls.push([name,params]);return {data:[{total_accounts:'9007199254740993123',new_registrations:4,window_start:'start',window_end:'end'}]}}});
 const off=controller(m);assert.equal((await off.overviewRead('users',0,'A')).state,'unavailable');
 const c=controller(m,{verifiedOverviewBackend:true});assert.equal((await c.overviewRead('products',0,'A')).state,'forbidden');const good=await c.overviewRead('users',0,'A');assert.equal(good.rows[0].total_accounts,'9007199254740993123');assert.equal(good.rows[0].new_registrations,'4');assert.deepEqual(m.calls,[['ravdic_admin_user_overview',{p_days:30}]]);
 const b=cmsFixture({keys:['products.access_manage']});b.getClient=async()=>({rpc:async(name,params)=>{b.calls.push([name,params]);return {data:[{product_key:'evoai',product_name:'Evo',product_status:'active',eligible_assigned_accounts:9007199254740992,as_of:'now'}]}}});const x=controller(b,{verifiedOverviewBackend:true});assert.equal((await x.overviewRead('users',0,'A')).state,'forbidden');assert.equal((await x.overviewRead('products',1,'A')).state,'unavailable');assert.deepEqual(b.calls,[['ravdic_admin_product_access_overview',{p_limit:50,p_offset:50}]]);
});
test('role UI requires a distinct explicit confirmation and clears pending choice at pagehide',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin'),api=require('../admin/access.js');
 for(const enabled of [false,true]){
 const m=roleFixture(),dom=new Map(),event={};
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',value:'',checked:false,disabled:false,setAttribute(){},querySelector(){return null},replaceChildren(){},append(){}});return dom.get(id)};
 const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/#roles'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){},createElement(){return {textContent:'',append(){}}}},setTimeout,Date,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:api,addEventListener(name,cb){event[name]=cb},scrollTo(){}}};
 vm.createContext(ctx);for(const file of ['translations.js','pages.js','charts.js','app.js']){let js=fs.readFileSync(path.join(base,file),'utf8');if(file==='app.js'){assert.match(js,/ROLE_BACKEND_VERIFIED=window\.RAVDICCloud\?\.config\?\.rolesEnabled===true/);assert.match(js,/OVERVIEW_BACKEND_VERIFIED=window\.RAVDICCloud\?\.config\?\.overviewEnabled===true/);ctx.window.RAVDICCloud.config={rolesEnabled:enabled}}vm.runInContext(js,ctx,{filename:file})}
 await new Promise(resolve=>setImmediate(resolve));assert.match(elem('view').innerHTML,/Access verified/);
 if(!enabled){assert.equal(elem('role-prepare').disabled,true);assert.equal(m.calls.length,0);continue}
 elem('role-target').value=roleTarget;elem('role-target').onchange();elem('role-key').value='developer';elem('role-key').onchange();elem('role-prepare').onclick();
 assert.equal(elem('role-confirm-panel').hidden,false);assert.equal(m.calls.filter(a=>a[0]!=='ravdic_get_users').length,0);
 await elem('role-confirm').onclick();assert.equal(m.calls.filter(a=>a[0]==='ravdic_assign_role').length,1);assert.match(elem('role-current').textContent,/Developer/);
 elem('role-key').value='admin';elem('role-key').onchange();elem('role-prepare').onclick();event.pagehide({persisted:true});assert.match(elem('view').innerHTML,/Checking session/);m.setUser(null);event.pageshow({persisted:true});await new Promise(resolve=>setImmediate(resolve));assert.match(elem('view').innerHTML,/Sign in to your RAVDIC account/);assert.equal(m.calls.filter(a=>a[0]==='ravdic_assign_role').length,1);
 }
});

test('direct administration URLs hide the entire navigation until role and MFA are verified',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin');
 const html=fs.readFileSync(path.join(base,'index.html'),'utf8'),css=fs.readFileSync(path.join(base,'style.css'),'utf8');
 assert.match(html,/<aside id="sidebar" hidden>/);assert.match(html,/<button id="menu"[^>]+ hidden>/);assert.match(css,/#sidebar\[hidden\],#menu\[hidden\]\{display:none!important\}/);
 for(const [args,expected,authorized] of [
   [{user:null},/Sign in to your RAVDIC account/,false],
   [{aal:'aal1'},/requires verified two-factor authentication/,false],
   [{keys:['products.use']},/Administrative permissions required/,false],
   [{keys:['users.read']},/Access verified/,true]
 ]){
  const m=fake(args),dom=new Map(),event={},classes=new Set();
  const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',hidden:false,setAttribute(){},querySelector(){return null},replaceChildren(){},append(){}});return dom.get(id)};
  const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/#users'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(k){classes.delete(k)},toggle(k,on){if(on===undefined)on=!classes.has(k);if(on)classes.add(k);else classes.delete(k);return on}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){}},setTimeout,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:{controller},addEventListener(name,cb){event[name]=cb},scrollTo(){}}};
  vm.createContext(ctx);
  for(const file of ['translations.js','pages.js','charts.js','app.js'])vm.runInContext(fs.readFileSync(path.join(base,file),'utf8'),ctx,{filename:file});
  assert.equal(elem('sidebar').hidden,true);assert.equal(elem('menu').hidden,true);assert.equal(elem('sidebar').innerHTML,'');assert.equal(classes.has('admin-authorized'),false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(elem('view').innerHTML,expected);assert.equal(elem('sidebar').hidden,!authorized);assert.equal(elem('menu').hidden,!authorized);assert.equal(classes.has('admin-authorized'),authorized);
  if(!authorized){
    assert.equal(elem('sidebar').innerHTML,'');assert.doesNotMatch(elem('header').innerHTML,/#notifications|#support/);assert.equal(m.calls.length,0);
    elem('menu').onclick();assert.equal(classes.has('menu-open'),false);
   }else{
    assert.match(elem('sidebar').innerHTML,/#users/);assert.match(elem('sidebar').innerHTML,/#audit/);
    m.setUser(null);event.auth('SIGNED_OUT');assert.equal(elem('sidebar').hidden,true);assert.equal(elem('sidebar').innerHTML,'');assert.equal(classes.has('admin-authorized'),false);
   }
 }
});

test('owner sees direct journal shortcut, empty audit result, and truthful reload failures',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin');
 const m=fake({keys:['users.read','audit.read'],data:[]}),dom=new Map(),event={};let fail=false;
 m.getClient=async()=>({rpc:async(name,params)=>{m.calls.push([name,params]);return fail?{error:{message:'untrusted failure'} }:{data:[],error:null}}});
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',disabled:false,hidden:false,setAttribute(){},querySelector(){return null},replaceChildren(){},append(){}});return dom.get(id)};
 const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/#home'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){}},setTimeout,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async()=>{}},RAVDICAdmin:{controller},addEventListener(name,cb){event[name]=cb},scrollTo(){}}};
 vm.createContext(ctx);
 for(const file of ['translations.js','pages.js','charts.js','app.js'])vm.runInContext(fs.readFileSync(path.join(base,file),'utf8'),ctx,{filename:file});
 await new Promise(resolve=>setImmediate(resolve));const shortcuts=vm.runInContext('actions()',ctx);assert.match(shortcuts,/href="#audit"[^>]*><span>[^<]+<\/span>Audit log/);assert.doesNotMatch(shortcuts,/Add user|Send notifications/);
 ctx.location.hash='#audit';event.hashchange();await new Promise(resolve=>setImmediate(resolve));assert.equal(elem('read-status').textContent,'Data loaded.');assert.equal(elem('read-reload').disabled,false);assert.equal(m.calls[0][0],'ravdic_get_audit_log');
 fail=true;await elem('read-reload').onclick();assert.match(elem('read-status').textContent,/Unable to load data/);assert.doesNotMatch(elem('read-status').textContent,/untrusted failure/);assert.equal(m.calls.length,2);
});

test('role flag alone never enables product access mutations',async()=>{const m=roleFixture(),c=controller(m,{...roleOptions,verifiedProductBackend:false});assert.equal((await c.roleRead(0,'products','A')).state,'unavailable');await c.roleRead(0,'roles','A');assert.equal(c.prepareRoleAction({action:'restrict',user_id:roleTarget,product_key:'evoai',access_status:'suspended'},'A'),null);assert.ok(c.prepareRoleAction({action:'assign',user_id:roleTarget,role_key:'developer'},'A'));assert.equal(m.calls.length,1)});

test('explicit product term and stale version are bound to a single confirmation, legacy routes unavailable',async()=>{const m=roleFixture(),stamp='2026-12-27T01:00:00.123456+00:00';m.getClient=async()=>({rpc:async(name,params)=>{m.calls.push([name,params]);if(name==='ravdic_get_users')return {data:m.rows};if(name==='ravdic_admin_product_access_details')return {data:[{product_key:'evoai',product_name:'EvoAI',product_status:'development',access_status:'active',expires_at:'2027-01-01T01:00:00+00:00',updated_at:stamp}]};if(name==='ravdic_admin_product_access_change')return {data:true};return {error:{code:'42501'}}}});const c=controller(m,{...roleOptions,verifiedProductAccessBackend:true});await c.roleRead(0,'products','A');assert.equal(c.prepareRoleAction({action:'grant',user_id:roleTarget,product_key:'evoai',access_status:'active'},'A'),null);assert.equal((await c.productDetails(roleTarget,'A')).state,'ok');const base={user_id:roleTarget,product_key:'evoai',access_status:'active'};assert.equal(c.prepareProductAction({...base,action:'grant_until',expires_at:null},'A'),null);assert.equal(c.prepareProductAction({...base,action:'grant_permanent',expires_at:'2027-01-01T00:00:00Z'},'A'),null);let future=new Date(Date.now()+86400000).toISOString();const h=c.prepareProductAction({...base,action:'grant_until',expires_at:future},'A');assert.ok(h);assert.deepEqual(await c.confirmProductAction(h,'A'),{state:'ok',changed:true});assert.equal((await c.confirmProductAction(h,'A')).state,'invalid');assert.deepEqual(m.calls.at(-1),['ravdic_admin_product_access_change',{p_user_id:roleTarget,p_product_key:'evoai',p_action:'grant_until',p_expected_updated_at:stamp,p_access_status:'active',p_expires_at:future}]);assert.equal(c.prepareProductAction({...base,action:'grant_permanent',expires_at:null},'A'),null);await c.productDetails(roleTarget,'A');const h2=c.prepareProductAction({...base,action:'grant_permanent',expires_at:null},'A');assert.ok(h2);c.invalidate();assert.equal((await c.confirmProductAction(h2,'A')).state,'stale')});

test('closed ticket quality reviews require owner capability, verified selection, and one save',async()=>{
 const ticket='11111111-1111-4111-8111-111111111111',stamp='2026-12-27T01:00:00.123456+00:00';
 const result={ticket_id:ticket,resolved_at:stamp,resolver_id:ticket,resolver_name:'Synthetic staff',history:[],total:0,evaluation:null};
 const owner=cmsFixture({keys:['roles.manage','support.manage']});owner.getClient=async()=>({rpc:async(name,params)=>{owner.calls.push([name,params]);return {data:name.endsWith('_read')?result:true}}});
 const off=controller(owner);assert.equal((await off.supportQualityRead(ticket,0,'A')).state,'unavailable');
 const c=controller(owner,{verifiedSupportQualityBackend:true});assert.equal((await c.supportQualityRate(ticket,5,'note','A')).state,'invalid');
 assert.equal((await c.supportQualityRead(ticket,0,'A')).state,'ok');assert.equal((await c.supportQualityRate(ticket,6,'note','A')).state,'invalid');assert.deepEqual(await c.supportQualityRate(ticket,4,'note','A'),{state:'ok'});
 assert.equal((await c.supportQualityRate(ticket,4,'note','A')).state,'invalid');assert.deepEqual(owner.calls.at(-1),['ravdic_admin_support_quality_rate',{p_ticket_id:ticket,p_score:4,p_note:'note'}]);
 await c.supportQualityRead(ticket,0,'A');c.invalidate();assert.equal((await c.supportQualityRate(ticket,4,'note','A')).state,'invalid');
 const staff=cmsFixture({keys:['support.manage']});const d=controller(staff,{verifiedSupportQualityBackend:true});assert.equal((await d.supportQualityRead(ticket,0,'A')).state,'forbidden');assert.equal(staff.calls.length,0);
});

test('bonus grant must bind one selected target, reviewed currency, positive exact amount and one confirmation',async()=>{
 const target='11111111-1111-4111-8111-111111111111',nonce='22222222-2222-4222-8222-222222222222',receipt='33333333-3333-4333-8333-333333333333';
 const m=cmsFixture({keys:['users.read','roles.manage','finance.adjustments_manage','finance.wallets_read']});
 m.getClient=async()=>({rpc:async(name,params)=>{m.calls.push([name,params]);if(name==='ravdic_get_users')return {data:[{user_id:target,display_name:'Test',assigned_roles:['user']}]};if(name==='ravdic_admin_bonus_read')return {data:[{currency_code:'RUB',minor_units:2,bonus_minor:'0',bonus_reserved_minor:'0',cash_minor:'0',cash_reserved_minor:'0'}]};if(name==='ravdic_admin_bonus_grant')return {data:{adjustment_id:receipt,currency_code:'RUB',amount_minor:'1250',bonus_after_minor:'1250',already_applied:false}};return {error:{code:'42501'}}}});
 const c=controller(m,{verifiedBonusBackend:true});const base={user_id:target,currency_code:'RUB',amount_minor:'1250',reason:'Synthetic',request_id:nonce};
 assert.equal(c.prepareBonus(base,'A'),null);assert.equal((await c.bonusTargets(0,'A')).state,'ok');assert.equal((await c.bonusDetails(target,'A')).state,'ok');
 for(const altered of [{amount_minor:'-1'},{amount_minor:'0'},{amount_minor:'1.01'},{amount_minor:'9223372036854775808'},{currency_code:'JPY'},{reason:''},{request_id:'invalid'}])assert.equal(c.prepareBonus({...base,...altered},'A'),null);
 const h=c.prepareBonus(base,'A');assert.ok(h);assert.equal((await c.confirmBonus(h,'A')).state,'ok');assert.equal((await c.confirmBonus(h,'A')).state,'invalid');
 assert.deepEqual(m.calls.at(-1),['ravdic_admin_bonus_grant',{p_user:target,p_currency:'RUB',p_amount_minor:'1250',p_request:nonce,p_reason:'Synthetic'}]);
 await c.bonusDetails(target,'A');const h2=c.prepareBonus(base,'A');c.invalidate();assert.equal((await c.confirmBonus(h2,'A')).state,'stale');
 const off=controller(m);assert.equal((await off.bonusTargets(0,'A')).state,'unavailable');
});

test('staff classification only includes support-only admin permission; owner and mixed roles stay general',()=>{const {supportOnly}=require('../admin/access.js');assert.equal(supportOnly(new Set(['support.manage','support.create','profile.manage_own'])),true);assert.equal(supportOnly(new Set(['support.manage','roles.manage'])),false);assert.equal(supportOnly(new Set(['products.use'])),false);});

test('catalog editing binds reviewed existing row, rejects protected core, and confirms only once',async()=>{const m=cmsFixture({keys:['products.manage','roles.manage']});const row={product_key:'evoai',name:'EvoAI',description_ru:'',description_en:'',status:'development',is_public:true,editable:true};m.getClient=async()=>({rpc:async(name,params)=>{m.calls.push([name,params]);return {data:name==='ravdic_admin_catalog_read'?[row,{...row,product_key:'ravdic_account',editable:false}]:true}}});const c=controller(m,{verifiedCatalogBackend:true});assert.equal((await c.catalogRead('A')).state,'ok');const input={...row,description_ru:'Test',description_en:'Test',status:'beta'};assert.equal(c.prepareCatalog({...input,product_key:'ravdic_account'},'A'),null);assert.equal(c.prepareCatalog({...input,status:'invalid'},'A'),null);assert.equal(c.prepareCatalog({...input,description_ru:'<script>'},'A'),null);const h=c.prepareCatalog(input,'A');assert.ok(h);assert.deepEqual(await c.confirmCatalog(h,'A'),{state:'ok',changed:true});assert.equal((await c.confirmCatalog(h,'A')).state,'invalid');assert.deepEqual(m.calls.at(-1),['ravdic_admin_catalog_change',{p_key:'evoai',p_expected:{name:'EvoAI',description_ru:'',description_en:'',status:'development',is_public:true},p_name:'EvoAI',p_description_ru:'Test',p_description_en:'Test',p_status:'beta',p_is_public:true}]);});

test('user search binds selected row to the owner capability and current session',async()=>{const target='11111111-1111-4111-8111-111111111111',row={user_id:target,email:'alpha@fixture.invalid',username:'alpha',display_name:'Alpha',email_verified:true,registered_at:'2026-12-27T01:00:00Z',assigned_roles:['user']};const m=cmsFixture({keys:['users.read','roles.manage','products.access_manage']});m.getClient=async()=>({rpc:async(name,params)=>{m.calls.push([name,params]);return {data:name==='ravdic_admin_user_search'?[row]:{...row,profile:null,products:[]}}}});const c=controller(m,{verifiedUserSearchBackend:true});assert.equal((await c.userDetail(target,'A')).state,'invalid');assert.equal((await c.searchUsers('x',0,'A')).state,'invalid');assert.equal((await c.searchUsers('alpha',0,'A')).state,'ok');assert.equal((await c.userDetail(target,'A')).state,'ok');assert.deepEqual(m.calls.at(-1),['ravdic_admin_user_detail',{p_user_id:target}]);c.invalidate();assert.equal((await c.userDetail(target,'A')).state,'invalid');const admin=cmsFixture({keys:['users.read','products.access_manage']});admin.getClient=m.getClient;const d=controller(admin,{verifiedUserSearchBackend:true});assert.equal((await d.searchUsers('alpha',0,'A')).state,'ok');assert.equal((await d.userDetail(target,'A')).state,'forbidden')});

test('CMS media is gated, validates magic bytes and binds a single immutable upload',async()=>{const {cmsImage,cmsParams,mediaKey}=require('../admin/access.js'),actor='11111111-1111-4111-8111-111111111111',key=actor+'/22222222-2222-4222-8222-222222222222.png';const image=new Blob([Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0])],{type:'image/png'}),bad=new Blob(['<svg>malicious</svg>'],{type:'image/png'});assert.equal(await cmsImage(image),'png');assert.equal(await cmsImage(bad),null);assert.equal(mediaKey(key),true);assert.equal(mediaKey('https://other.invalid/image.png'),false);const base={action:'save_draft',article_id:null,revision:0,title_ru:'RU',title_en:'EN',body_ru:'Body',body_en:'Body',sites:['web']};assert.equal(cmsParams({...base,media_key:key}),null);assert.equal(cmsParams({...base,media_key:key},true).p_media_key,key);assert.equal(cmsParams({...base,remove_media:true},true).p_media_key,'remove');const m=cmsFixture();m.setUser(actor);let sent=[];m.getClient=async()=>({storage:{from(bucket){assert.equal(bucket,'ravdic-cms-media');return{upload:async(path,file,opts)=>{sent.push({path,opts});return{data:{path}}},download:async()=>({data:image})}}}});const c=controller(m,{verifiedCmsBackend:true,verifiedCmsMediaBackend:true});assert.equal((await c.cmsMediaUpload(bad,actor)).state,'invalid');const r=await c.cmsMediaUpload(image,actor);assert.equal(r.state,'ok');assert.equal(mediaKey(r.key),true);assert.ok(r.key.startsWith(actor+'/'));assert.deepEqual(sent[0].opts,{contentType:'image/png',cacheControl:'0',upsert:false});assert.equal((await c.cmsMediaDownload(r.key,actor)).state,'ok');assert.equal(sent.length,1);const closed=controller(m,{verifiedCmsBackend:true});assert.notEqual((await closed.cmsMediaUpload(image,actor)).state,'ok')});

test('diagnostics only accepts verified scoped metrics and rejects malformed or contradictory data',async()=>{const row={checked_at:'2026-12-27T04:50:00Z',db_started_at:'2026-12-26T04:50:00Z',db_bytes:'1048576',client_connections:'5',active_connections:'2',public_tables:'10',rls_tables:'10',storage_buckets:'3',storage_objects:'11',secret:'must not expose'};const m=cmsFixture({keys:['diagnostics.read']});let response=row;m.getClient=async()=>({rpc:async(name,params)=>{m.calls.push([name,params]);return {data:response}}});const c=controller(m,{verifiedDiagnosticsBackend:true});let x=await c.diagnosticsRead('A');assert.equal(x.state,'ok');assert.equal(x.data.secret,undefined);assert.deepEqual(m.calls[0],['ravdic_admin_diagnostics',{}]);response={...row,active_connections:'6'};assert.equal((await c.diagnosticsRead('A')).state,'unavailable');response={...row,db_started_at:'2099-01-01T00:00:00Z'};assert.equal((await c.diagnosticsRead('A')).state,'unavailable');const off=controller(m);assert.equal((await off.diagnosticsRead('A')).state,'unavailable');const other=controller(cmsFixture({keys:['users.read']}),{verifiedDiagnosticsBackend:true});assert.equal((await other.diagnosticsRead('A')).state,'forbidden')});


test('product target read removes one redundant authorization round but checks all permissions at every checkpoint',async()=>{
 const options={...roleOptions,verifiedProductAccessBackend:true},keys=['users.read','roles.manage','products.access_manage'];
 const m=roleFixture();let rounds=0,levels=0,identities=0;
 m.getPermissions=async()=>{rounds++;return keys.map(permission_key=>({permission_key}))};
 m.getAssuranceLevel=async()=>{levels++;return {currentLevel:'aal2'}};
 m.getVerifiedUser=async()=>{identities++;return {id:'A'}};
 const c=controller(m,options);assert.equal((await c.roleRead(0,'products','A')).state,'ok');
 assert.deepEqual([rounds,levels,identities,m.calls.length],[3,3,6,1]);
 assert.deepEqual(m.calls[0],['ravdic_get_users',{p_limit:50,p_offset:0}]);
 for(const missing of keys){
  const n=roleFixture({keys:keys.filter(k=>k!==missing)}),d=controller(n,options);
  assert.equal((await d.roleRead(0,'products','A')).state,'forbidden');assert.equal(n.calls.length,0);
 }
 for(const revokeAt of [2,3]){
  const n=roleFixture();let assertions=0;n.getPermissions=async()=> (++assertions>=revokeAt?keys.filter(x=>x!=='roles.manage'):keys).map(permission_key=>({permission_key}));
  const d=controller(n,options),r=await d.roleRead(0,'products','A');
  assert.equal(r.state,revokeAt===2?'forbidden':'stale');assert.equal(n.calls.length,revokeAt===2?0:1);
  assert.equal(d.prepareProductAction({user_id:roleTarget,product_key:'evoai',action:'grant_permanent',access_status:'active'},'A'),null);
 }
 const n=roleFixture({aal:'aal1'}),d=controller(n,options);assert.equal((await d.roleRead(0,'products','A')).state,'forbidden');assert.equal(n.calls.length,0);
});

function productLatencyFixture(){
 const m=roleFixture();const other='66666666-6666-4666-8666-666666666666';m.rows.push({user_id:other,display_name:'Fixture B',assigned_roles:['user']});
 const actual=['users.read','roles.manage','products.access_manage','products.manage'];let actor='A',epoch=0,aal='aal2',keys=actual.slice(),active=false;
 m.setUser=id=>{actor=id;epoch++};m.rotate=()=>{epoch++};m.setKeys=v=>{keys=v.slice()};m.setAal=v=>{aal=v};
 m.getVerifiedUser=async()=>actor?{id:actor}:null;m.getPermissions=async()=>keys.map(permission_key=>({permission_key}));m.getAssuranceLevel=async()=>({currentLevel:aal});
 m.captureSessionBinding=async()=>({actor,epoch});m.assertSessionBinding=async b=>{if(b.epoch!==epoch||b.actor!==actor)throw Error('session');return{id:actor}};
 m.withVerifiedSession=async(b,run)=>{await m.assertSessionBinding(b);if(active)throw Error('session mutation collision');active=true;try{return await run()}finally{active=false}};
 const pending=[],makeRow=(id)=>({product_key:'evoai',product_name:id===roleTarget?'Fixture A verified':'Fixture B verified',product_status:'development',access_status:null,expires_at:null,updated_at:null});
 m.getClient=async()=>({rpc:async(name,params)=>{
  m.calls.push([name,params]);
  if(name==='ravdic_get_users')return{data:m.rows};
  if(name==='ravdic_admin_product_access_details')return await new Promise(resolve=>pending.push({target:params.p_user_id,finish:(ok=true)=>resolve(ok?{data:[makeRow(params.p_user_id)]}:{error:{code:'TEST_FAILURE'}})}));
  if(name==='ravdic_admin_catalog_read')return{data:[]};
  if(name==='ravdic_admin_product_access_change')return{data:true};
  throw Error('unexpected RPC '+name);
 }});
 return{m,other,pending,actual,makeRow};
}
const adminTick=()=>new Promise(resolve=>setImmediate(resolve));

test('selected product read rejects invalidation, same-subject session replacement and revoked owner capability',async()=>{
 for(const mode of ['invalidated','replaced','revoked','role-reloaded']){
  const {m,pending,actual}=productLatencyFixture(),c=controller(m,{...roleOptions,verifiedProductAccessBackend:true});await c.roleRead(0,'products','A');
  const p=c.productDetails(roleTarget,'A');await adminTick();assert.equal(pending.length,1);
  if(mode==='invalidated')c.invalidate();
  if(mode==='replaced'){m.rotate();c.invalidate()} // Real SDK auth callback immediately invalidates the controller.
  if(mode==='revoked')m.setKeys(actual.filter(x=>x!=='roles.manage'));
  if(mode==='role-reloaded'){const reload=c.roleRead(0,'products','A');await adminTick();pending[0].finish();await reload;}
  else pending[0].finish();
  assert.notEqual((await p).state,'ok');
  assert.equal(c.prepareProductAction({user_id:roleTarget,product_key:'evoai',action:'grant_permanent',access_status:'active'},'A'),null);
  assert.equal(m.calls.filter(a=>a[0]==='ravdic_admin_product_access_change').length,0);
 }
});

test('actual Products editor keeps choices responsive, serializes latest target, fails closed, and avoids hidden reads',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin'),api=require('../admin/access.js');
 const {m,other,pending}=productLatencyFixture(),dom=new Map(),event={};let storage=[];
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',textContent:'',value:'',checked:false,disabled:false,children:[],setAttribute(){},querySelector(){return null},replaceChildren(){this.children=[]},append(x){this.children.push(x)},insertBefore(x,before){const prior=this.children.indexOf(x);if(prior>=0)this.children.splice(prior,1);const index=before?this.children.indexOf(before):this.children.length;this.children.splice(index<0?this.children.length:index,0,x)},removeChild(x){const i=this.children.indexOf(x);if(i>=0)this.children.splice(i,1)}});return dom.get(id)};
 const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/#products'),localStorage:{getItem(){return 'en'},setItem(k,v){storage.push([k,v])}},sessionStorage:{setItem(k,v){storage.push([k,v])}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){},createElement(){return {textContent:'',append(){}}}},setTimeout,Date,window:{RAVDICCloud:{...m,config:{productAccessEnabled:true,overviewEnabled:true,catalogEnabled:true},init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:api,addEventListener(name,cb){event[name]=cb},scrollTo(){}}};
 vm.createContext(ctx);for(const file of ['translations.js','pages.js','charts.js','app.js'])vm.runInContext(fs.readFileSync(path.join(base,file),'utf8'),ctx,{filename:file});
 await adminTick();
 assert.deepEqual(m.calls.map(a=>a[0]),['ravdic_get_users']);assert.equal(elem('product-target').disabled,false);
 assert.match(elem('catalog-status').textContent,/select Reload/);
 const choose=id=>{elem('product-target').value=id;elem('product-target').onchange()};
 choose(roleTarget);await adminTick();assert.equal(pending.length,1);assert.equal(elem('product-key').disabled,false);
 assert.ok(elem('product-key').children.some(x=>x.value==='evoai'&&/checking/.test(x.textContent)));
 assert.equal(elem('product-review').disabled,true);assert.equal(elem('product-confirm').disabled,true);assert.match(elem('product-current').textContent,/not yet verified/);
 elem('product-key').value='evoai';elem('product-key').onchange();assert.equal(elem('product-action').disabled,true);elem('product-review').onclick();
 choose(other);await adminTick();assert.equal(pending.length,1);assert.equal(elem('product-target').value,other);
 pending[0].finish();await adminTick();assert.equal(pending.length,2);assert.equal(pending[1].target,other);assert.match(elem('product-current').textContent,/not yet verified/);
 elem('product-key').value='evoai';elem('product-key').onchange();pending[1].finish();await adminTick();
 assert.equal(elem('product-key').value,'evoai');assert.equal(elem('product-action').disabled,false);
 assert.ok(elem('product-key').children.some(x=>/Fixture B verified/.test(x.textContent)));assert.ok(!elem('product-key').children.some(x=>/Fixture A verified/.test(x.textContent)));
 choose(roleTarget);await adminTick();assert.equal(pending.length,3);elem('product-key').value='evoai';elem('product-key').onchange();pending[2].finish(false);await adminTick();
 assert.equal(elem('product-review').disabled,true);assert.equal(elem('product-key').disabled,true);assert.equal(elem('product-key').value,'');assert.match(elem('product-access-status').textContent,/Data unavailable/);
 choose(other);await adminTick();assert.equal(pending.length,4);elem('product-key').value='ai_studio';elem('product-key').onchange();pending[3].finish();await adminTick();
 assert.equal(elem('product-key').value,'');assert.equal(elem('product-action').disabled,true);assert.equal(elem('product-review').disabled,true);assert.equal(elem('product-confirm').disabled,true);
 assert.ok(!elem('product-key').children.some(x=>x.value==='ai_studio'));
 choose(roleTarget);await adminTick();assert.equal(pending.length,5);m.setUser(null);event.auth('SIGNED_OUT');pending[4].finish();await new Promise(r=>setTimeout(r,10));
 assert.match(elem('view').innerHTML,/Sign in to your RAVDIC account/);
 assert.equal(vm.runInContext('roles.rows.length',ctx),0);assert.equal(vm.runInContext('roles.productRows.length',ctx),0);
 assert.equal(m.calls.filter(a=>a[0]==='ravdic_admin_product_access_change').length,0);
 assert.equal(m.calls.filter(a=>/overview|catalog/.test(a[0])).length,0);
 assert.deepEqual(storage,[]);
});


test('product confirmation never survives refreshed details or a revoked owner capability',async()=>{
 const options={...roleOptions,verifiedProductAccessBackend:true};
 const input={user_id:roleTarget,product_key:'evoai',action:'grant_permanent',access_status:'active',expires_at:null};
 const {m,pending,actual}=productLatencyFixture(),ctl=controller(m,options);
 assert.equal((await ctl.roleRead(0,'products','A')).state,'ok');
 let p=ctl.productDetails(roleTarget,'A');await adminTick();pending[0].finish();assert.equal((await p).state,'ok');
 const old=ctl.prepareProductAction(input,'A');assert.ok(old);
 p=ctl.productDetails(roleTarget,'A');await adminTick();pending[1].finish();assert.equal((await p).state,'ok');
 assert.equal((await ctl.confirmProductAction(old,'A')).state,'stale');
 const current=ctl.prepareProductAction(input,'A');assert.ok(current);
 m.setKeys(actual.filter(x=>x!=='roles.manage'));
 assert.equal((await ctl.confirmProductAction(current,'A')).state,'forbidden');
 assert.equal(m.calls.filter(a=>a[0]==='ravdic_admin_product_access_change').length,0);
 ctl.invalidate();assert.equal(ctl.prepareProductAction(input,'A'),null);
});
