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
test('published entry wires shared access before app and live gate false',()=>{const fs=require('node:fs'),path=require('node:path'),base=path.join(__dirname,'..','admin');const html=fs.readFileSync(path.join(base,'index.html'),'utf8'),js=fs.readFileSync(path.join(base,'app.js'),'utf8');assert.ok(html.indexOf('ravdic-cloud.js')<html.indexOf('app.js'));assert.ok(html.indexOf('access.js')<html.indexOf('app.js'));assert.match(js,/VERIFIED_BACKEND=false/);assert.match(js,/td\.textContent/);});

test('real administration entry with synthetic session never invokes live admin reads',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin');
 const m=fake(),dom=new Map(),event={};
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',setAttribute(){},querySelector(){return null}});return dom.get(id)};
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
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',setAttribute(){},querySelector(){return null}});return dom.get(id)};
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
 for(const file of ['translations.js','pages.js','charts.js','app.js']){let js=fs.readFileSync(path.join(base,file),'utf8');if(file==='app.js'){assert.match(js,/CMS_BACKEND_VERIFIED=false/);js=js.replace('CMS_BACKEND_VERIFIED=false','CMS_BACKEND_VERIFIED=true')}vm.runInContext(js,ctx,{filename:file})}
 await new Promise(resolve=>setImmediate(resolve));for(const [id,v] of [['cms-title-ru','RU'],['cms-title-en','EN'],['cms-body-ru','A'],['cms-body-en','B']]){elem(id).value=v;elem(id).oninput()}
 elem('cms-site-web').checked=true;elem('cms-site-web').onchange();assert.equal(elem('cms-save').disabled,false);await elem('cms-save').onclick();
 assert.ok(row, 'save failed: '+elem('cms-status').textContent+' calls '+JSON.stringify(m.calls));assert.equal(row.revision,1);assert.equal(elem('cms-publish').disabled,false);await elem('cms-publish').onclick();assert.equal(row.revision,2);assert.equal(elem('cms-unpublish').disabled,false);
 await elem('cms-history').onclick();assert.equal(history.length,2);await elem('cms-unpublish').onclick();assert.equal(row.revision,3);assert.equal(published,null);assert.equal(elem('cms-unpublish').disabled,true);
 assert.deepEqual(m.calls.filter(a=>a[0]==='ravdic_cms_change').map(a=>a[1].p_action),['save_draft','publish','unpublish']);
});
