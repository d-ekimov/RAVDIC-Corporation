const test=require('node:test');
const assert=require('node:assert/strict');
const actualCreate=require('../shared/ravdic-cloud.js');
// Legacy full-feature adapter tests use an explicitly disabled, in-memory copy; no real network is invoked.
const fsFixture=require('node:fs'),ModuleFixture=require('node:module'),fixtureFile=require.resolve('../shared/ravdic-cloud.js');
const fixtureSource=fsFixture.readFileSync(fixtureFile,'utf8');
const closedRolesSource=fixtureSource.replace('rolesEnabled:true','rolesEnabled:false');
assert.notEqual(closedRolesSource,fixtureSource);const closedRolesModule=new ModuleFixture(fixtureFile,module);closedRolesModule.filename=fixtureFile;closedRolesModule.paths=module.paths;closedRolesModule._compile(closedRolesSource,fixtureFile);const closedRolesCreate=closedRolesModule.exports;
const closedOverviewSource=closedRolesSource.replace('overviewEnabled:true','overviewEnabled:false');
assert.notEqual(closedOverviewSource,fixtureSource);const closedOverviewModule=new ModuleFixture(fixtureFile,module);closedOverviewModule.filename=fixtureFile;closedOverviewModule.paths=module.paths;closedOverviewModule._compile(closedOverviewSource,fixtureFile);const closedOverviewCreate=closedOverviewModule.exports;
const closedSupportSource=closedOverviewSource.replace('supportEnabled:true','supportEnabled:false');
assert.notEqual(closedSupportSource,fixtureSource);const closedSupportModule=new ModuleFixture(fixtureFile,module);closedSupportModule.filename=fixtureFile;closedSupportModule.paths=module.paths;closedSupportModule._compile(closedSupportSource,fixtureFile);const closedSupportCreate=closedSupportModule.exports;
const closedCmsSource=closedSupportSource.replace('cmsEnabled:true','cmsEnabled:false');
assert.notEqual(closedCmsSource,fixtureSource);
const closedCmsModule=new ModuleFixture(fixtureFile,module);closedCmsModule.filename=fixtureFile;closedCmsModule.paths=module.paths;closedCmsModule._compile(closedCmsSource,fixtureFile);
const closedCmsCreate=closedCmsModule.exports;
const disabledSource=closedCmsSource.replace("releaseMode:'core-readonly',liveEnabled:true","releaseMode:'core-readonly',liveEnabled:false");
assert.notEqual(disabledSource,fixtureSource);
const disabledModule=new ModuleFixture(fixtureFile,module);disabledModule.filename=fixtureFile;disabledModule.paths=module.paths;disabledModule._compile(disabledSource,fixtureFile);
const create=disabledModule.exports;
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222';
function store(){const entries=new Map();return {getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,String(v)),removeItem:k=>entries.delete(k)};}
function fixture(env,createApi=create){
 env=env||{location:{origin:'https://d-ekimov.github.io'},localStorage:store(),sessionStorage:store()};
 env.crypto=env.crypto||require('node:crypto').webcrypto;const sent=[];env.fetch=async(input,init)=>{sent.push({input,init});return new Response('{}');};const api=createApi(env);let owner=A,fail=false,wrongProfile=false,profileGate=null,subscribers=new Set(),initCount=0,opts;
 const user=()=>owner===null?null:{id:owner};
 const session=()=>owner===null?null:{user:user(),access_token:'synthetic'};
 const emit=(event)=>{for(const cb of subscribers)cb(event,session());};
 const c={auth:{onAuthStateChange(cb){subscribers.add(cb);return {data:{subscription:{unsubscribe(){subscribers.delete(cb)}}}}},getSession:async()=>({data:{session:session()},error:null}),getUser:async()=>fail?{data:null,error:new Error('private token')}:{data:{user:user()},error:null},mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:'aal2',nextLevel:'aal2'},error:null})},signOut:async({scope})=>{assert.equal(scope,'local');owner=null;emit('SIGNED_OUT');return {error:null};}},from(name){assert.equal(name,'ravdic_profiles');return {select(columns){assert.match(columns,/user_id/);return {eq(field,id){assert.equal(field,'user_id');assert.equal(id,owner);return {maybeSingle:async()=>{if(profileGate)await profileGate;return {data:{user_id:wrongProfile?B:id,display_name:'synthetic'},error:null}}}}}}};},rpc:async(name)=>{assert.equal(name,'ravdic_get_my_permissions');return {data:[{permission_key:'synthetic.read'}],error:null}}};
 const make=(url,key,options)=>{initCount++;assert.equal(url,'https://zzjfceazpjpavnyyigek.supabase.co');assert.match(key,/^sb_publishable_/);opts=options;return c};
 return {api,c,env,make,emit,sent,setOwner(value){owner=value;emit(value?'SIGNED_IN':'SIGNED_OUT')},fail(){fail=true},wrong(){wrongProfile=true},delay(p){profileGate=p},get count(){return initCount},get opts(){return opts}};
}
test('singleton and production-planned pinned PKCE',async()=>{const f=fixture();assert.equal(f.api.config.sdkVersion,'2.121.0');assert.match(f.api.config.sdkUrl,/@2\.121\.0/);assert.equal(f.api.config.environment,'production-planned');assert.equal(f.api.config.liveEnabled,false);await assert.rejects(f.api.init(),e=>e.code==='RAVDIC_LIVE_DISABLED');await assert.rejects(f.api.init({url:'https://mznkyfqxeroohoauxshe.supabase.co',createClient:f.make}));const results=await Promise.all([f.api.init({createClient:f.make}),f.api.init({createClient:f.make})]);assert.equal(results[0],results[1]);assert.equal(f.count,1);assert.equal(f.opts.auth.flowType,'pkce');assert.equal(f.opts.auth.detectSessionInUrl,false);assert.equal(f.opts.auth.autoRefreshToken,true);});
test('remember selects fixed local vs tab stores and denies switching with session',async()=>{const f=fixture();await f.api.init({createClient:f.make});let a=f.opts.auth;assert.match(a.storageKey,/ravdic-production-auth-v1-tab-/);a.storage.setItem(a.storageKey,'synthetic-tab');assert.equal(f.env.localStorage.getItem('ravdic-production-auth-v1'),null);assert.equal(f.env.sessionStorage.getItem('ravdic-production-auth-v1-tab'),'synthetic-tab');await assert.rejects(f.api.setRememberMe(true));a.storage.removeItem(a.storageKey);await f.api.setRememberMe(true);assert.throws(()=>a.storage.setItem(a.storageKey,'stale'));a=f.opts.auth;assert.equal(a.storageKey,'ravdic-production-auth-v1');a.storage.setItem(a.storageKey,'synthetic-remember');let f2=fixture(f.env);await f2.api.init({createClient:f2.make});assert.equal(f2.opts.auth.storage.getItem(a.storageKey),'synthetic-remember');assert.equal(f.env.sessionStorage.getItem('ravdic-production-auth-v1-tab'),null);});
test('session-only SDK channel unique across tabs and navigation, physical store stays exact',async()=>{const f=fixture(),g=fixture();await f.api.init({createClient:f.make});await g.api.init({createClient:g.make});const a=f.opts.auth,b=g.opts.auth;assert.notEqual(a.storageKey,b.storageKey);a.storage.setItem(a.storageKey+'-code-verifier','tab-a');assert.equal(b.storage.getItem(b.storageKey+'-code-verifier'),null);const reload=fixture(f.env);await reload.api.init({createClient:reload.make});assert.notEqual(reload.opts.auth.storageKey,a.storageKey);assert.equal(reload.opts.auth.storage.getItem(reload.opts.auth.storageKey+'-code-verifier'),'tab-a');});
test('callback removing persisted verifier cannot switch physical session store',async()=>{const f=fixture();f.env.localStorage.setItem('ravdic-production-auth-v1-code-verifier','persisted-verifier');await f.api.init({createClient:f.make});const a=f.opts.auth;assert.equal(a.storageKey,'ravdic-production-auth-v1');a.storage.removeItem(a.storageKey+'-code-verifier');a.storage.setItem(a.storageKey,'new-session');assert.equal(f.env.localStorage.getItem(a.storageKey),'new-session');assert.equal(f.env.sessionStorage.getItem('ravdic-production-auth-v1-tab'),null);});
test('return allowlist excludes foreign hosts, scripts and injected tokens',()=>{const f=fixture(),base=f.env.location.origin,home=base+'/RAVDIC-Corporation/account/';assert.equal(f.api.safeReturnUrl('/RAVDIC-Corporation/games/'),base+'/RAVDIC-Corporation/games/');for(const s of ['https://evil.invalid','//evil.invalid','javascript:alert(1)','/RAVDIC-Corporation/admin/?access_token=x','/RAVDIC-Corporation/auth/login/','/AI_Studio3.0/','/RAVDIC-Corporation/games/#token=x','/RAVDIC-Corporation/%67ames/','/RAVDIC-Corporation/games/../unknown/'])assert.equal(f.api.safeReturnUrl(s),home,s);});
test('server verified subject and scoped profile permissions MFA',async()=>{const f=fixture();await f.api.init({createClient:f.make});assert.equal((await f.api.getVerifiedUser()).id,A);assert.equal((await f.api.getProfile()).user_id,A);assert.equal((await f.api.getPermissions())[0].permission_key,'synthetic.read');assert.equal((await f.api.getAssuranceLevel()).currentLevel,'aal2');f.wrong();await assert.rejects(f.api.getProfile());});
test('network failures do not expose raw error or infer session success',async()=>{const f=fixture();await f.api.init({createClient:f.make});f.fail();await assert.rejects(f.api.getVerifiedUser(),e=>e.code==='RAVDIC_REQUEST_FAILED'&&!e.message.includes('private token'));});
test('pending profile read is invalidated on subject replacement',async()=>{const f=fixture();await f.api.init({createClient:f.make});let resolve;f.delay(new Promise(done=>resolve=done));const pending=f.api.getProfile();await new Promise(r=>setImmediate(r));f.setOwner(B);resolve();await assert.rejects(pending);});
test('auth event is deferred and does not provide raw tokens, local logout clears owner',async()=>{const f=fixture();await f.api.init({createClient:f.make});const ev=[];const subscription=await f.api.onAuthStateChange((...args)=>ev.push(args));f.emit('TOKEN_REFRESHED');assert.deepEqual(ev,[]);await new Promise(r=>setTimeout(r,10));assert.deepEqual(ev,[['TOKEN_REFRESHED',A]]);assert.equal(await f.api.signOut(),true);assert.equal(await f.api.getVerifiedUser(),null);subscription.unsubscribe();await new Promise(r=>setTimeout(r,10));});

test('browser runtime cannot inject a factory in the active release; disabled rollback still refuses network',async()=>{const vm=require('node:vm');const context=vm.createContext({location:{origin:'https://d-ekimov.github.io'}});vm.runInContext(fixtureSource,context);let invoked=false;await assert.rejects(context.RAVDICCloud.init({createClient:()=>{invoked=true}}),/outside tests/);assert.equal(context.RAVDICCloud.config.liveEnabled,true);assert.equal(invoked,false);const rollback=vm.createContext({location:{origin:'https://d-ekimov.github.io'}});vm.runInContext(disabledSource,rollback);await assert.rejects(rollback.RAVDICCloud.init(),e=>e.code==='RAVDIC_LIVE_DISABLED');});

test('opaque one-use binding, exact token expectation, fetch guard and replacement',async()=>{const f=fixture();await f.api.init({createClient:f.make});const a=f.opts.auth,fetch=f.opts.global.fetch;const path='https://zzjfceazpjpavnyyigek.supabase.co/auth/v1/user';const req={method:'PUT',headers:{Authorization:'Bearer synthetic'}};
 a.storage.setItem(a.storageKey,JSON.stringify({access_token:'synthetic',user:{id:A}}));
 await assert.rejects(fetch(path,req));await assert.rejects(f.api.captureSessionBinding('wrong'));
 const binding=await f.api.captureSessionBinding('synthetic');assert.deepEqual(Object.keys(binding),[]);assert.equal((await f.api.assertSessionBinding(binding)).id,A);
 await f.api.withVerifiedSession(binding,async()=>{await assert.rejects(fetch(path,{...req,headers:{Authorization:'Bearer replacement'}}));await fetch(path,req);});assert.equal(f.sent.length,1);await assert.rejects(f.api.withVerifiedSession(binding,()=>fetch(path,req)));
 const next=await f.api.captureSessionBinding();await f.api.withVerifiedSession(next,async()=>{f.setOwner(B);a.storage.setItem(a.storageKey,JSON.stringify({access_token:'replacement',user:{id:B}}));await assert.rejects(fetch(path,req));await assert.rejects(fetch(path,{...req,headers:{Authorization:'Bearer replacement'}}));});assert.equal(f.sent.length,1);
});

test('supplied signout binding cannot sign out a replacement account or an absent session',async()=>{const f=fixture();await f.api.init({createClient:f.make});const a=await f.api.captureSessionBinding();f.setOwner(B);await assert.rejects(f.api.signOut(a));assert.equal((await f.api.getVerifiedUser()).id,B);const b=await f.api.captureSessionBinding();f.setOwner(null);await assert.rejects(f.api.signOut(b));f.setOwner(A);const good=await f.api.captureSessionBinding();assert.equal(await f.api.signOut(good),true);await assert.rejects(f.api.signOut(good));});

test('only own canonical non-upsert avatar and exact owner CAS profile writes pass bound fetch',async()=>{const f=fixture();await f.api.init({createClient:f.make});const a=f.opts.auth,fetch=f.opts.global.fetch;const origin='https://zzjfceazpjpavnyyigek.supabase.co', file='12345678-1234-4234-8234-123456789abc.png', upload=origin+'/storage/v1/object/avatars/'+A+'/'+file;
 const p=new URL(origin+'/rest/v1/ravdic_profiles');p.searchParams.set('user_id','eq.'+A);p.searchParams.set('updated_at','eq.2026-12-26T23:00:00.123456+00:00');p.searchParams.set('select','user_id,updated_at,avatar_url');
 const up={method:'POST',headers:{Authorization:'Bearer synthetic','x-upsert':'false'}},patch={method:'PATCH',headers:{Authorization:'Bearer synthetic'}};
 a.storage.setItem(a.storageKey,JSON.stringify({access_token:'synthetic',user:{id:A}}));
 await assert.rejects(fetch(upload,up));await assert.rejects(fetch(p.href,patch));
 const grant=await f.api.captureSessionBinding();await f.api.withVerifiedSession(grant,async()=>{await fetch(upload,up);await fetch(p.href,patch);
   for(const path of [origin+'/storage/v1/object/avatars/'+B+'/'+file,origin+'/storage/v1/object/avatars/'+A+'/../'+A+'/'+file,origin+'/storage/v1/object/avatars/'+A+'/%2e%2e/'+A+'/'+file,origin+'/storage/v1/object/avatars/'+A+'/unsafe.txt',upload+'?upsert=true',origin+'/storage/v1/object/other/'+A+'/'+file,origin+'/storage/v1/object/move',origin+'/st%6frage/v1/object/avatars/'+A+'/'+file])await assert.rejects(fetch(path,up));
   await assert.rejects(fetch(upload,{...up,headers:{Authorization:'Bearer synthetic','x-upsert':'true'}}));await assert.rejects(fetch(upload,{...up,method:'DELETE'}));
   for(const path of [p.href.replace(A,B),origin+'/rest/v1/ravdic_profiles?user_id=eq.'+A,p.href+'&user_id=eq.'+B,p.href+'&or=(true)',p.href.replace('eq.2026','gt.2026'),p.href.replace('ravdic_profiles','ravdic%5fprofiles')])await assert.rejects(fetch(path,patch));
   await assert.rejects(fetch(p.href,{...patch,method:'POST'}));
   await assert.rejects(fetch(upload,{...up,headers:{Authorization:'Bearer wrong'}}));f.setOwner(B);await assert.rejects(fetch(upload,up));await assert.rejects(fetch(p.href,patch));
 });assert.equal(f.sent.length,2);
});

test('CMS exact POST requires live one-use owner binding and rejects stale or alternate paths',async()=>{const f=fixture();await f.api.init({createClient:f.make});const a=f.opts.auth,fetch=f.opts.global.fetch;const origin='https://zzjfceazpjpavnyyigek.supabase.co', path=origin+'/rest/v1/rpc/ravdic_cms_change',req={method:'POST',headers:{Authorization:'Bearer synthetic'}};
 a.storage.setItem(a.storageKey,JSON.stringify({access_token:'synthetic',user:{id:A}}));
 await assert.rejects(fetch(path,req));const granted=await f.api.captureSessionBinding();await f.api.withVerifiedSession(granted,async()=>{
  for(const url of [path+'?anything=1',path.replace('ravdic_cms_change','ravdic%5fcms_change'),origin+'/rest/v1/rpc/ravdic_assign_role',origin+'/rest/v1/rpc/ravdic_revoke_role',origin+'/rest/v1/rpc/ravdic_grant_product_access',origin+'/rest/v1/rpc/ravdic_restrict_product_access'])await assert.rejects(fetch(url,req));
  await assert.rejects(fetch(path,{method:'GET',headers:req.headers}));await assert.rejects(fetch(path,{...req,headers:{Authorization:'Bearer stale'}}));await fetch(path,req);
 });await assert.rejects(f.api.withVerifiedSession(granted,()=>fetch(path,req)));
 const stale=await f.api.captureSessionBinding();f.setOwner(B);await assert.rejects(f.api.withVerifiedSession(stale,()=>fetch(path,req)));assert.equal(f.sent.length,1);
});

test('support create and staff update exact POST require bound owner, staff authority remains server-side',async()=>{const f=fixture();await f.api.init({createClient:f.make});const a=f.opts.auth,fetch=f.opts.global.fetch;const origin='https://zzjfceazpjpavnyyigek.supabase.co', prefix=origin+'/rest/v1/rpc/', paths=['ravdic_create_support_ticket','ravdic_update_support_ticket'].map(name=>prefix+name),req={method:'POST',headers:{Authorization:'Bearer synthetic'}};
 a.storage.setItem(a.storageKey,JSON.stringify({access_token:'synthetic',user:{id:A}}));
 for(const path of paths){
  await assert.rejects(fetch(path,req));const granted=await f.api.captureSessionBinding();await f.api.withVerifiedSession(granted,async()=>{await assert.rejects(fetch(path+'?x=1',req));await assert.rejects(fetch(path.replace('ravdic_','ravdic%5f'),req));await assert.rejects(fetch(path,{...req,method:'GET'}));await assert.rejects(fetch(path,{...req,headers:{Authorization:'Bearer mismatch'}}));await fetch(path,req);});await assert.rejects(f.api.withVerifiedSession(granted,()=>fetch(path,req)));
 }
 const stale=await f.api.captureSessionBinding();f.setOwner(B);for(const path of paths)await assert.rejects(f.api.withVerifiedSession(stale,()=>fetch(path,req)));assert.equal(f.sent.length,2);
});

test('core release activation allows only existing-account auth and exact read routes',async()=>{
 assert.match(fixtureSource,/releaseMode:'core-readonly',liveEnabled:true/);
 const f=fixture(undefined,closedCmsCreate);await f.api.init({createClient:f.make});
 assert.equal(f.api.config.liveEnabled,true);assert.equal(f.api.config.releaseMode,'core-readonly');assert.equal(f.api.config.authUi.googleEnabled,true);assert.equal(Object.isFrozen(f.api.config.authUi),true);
 const api='https://zzjfceazpjpavnyyigek.supabase.co',send=f.opts.global.fetch;
 for(const [method,path] of [['GET','/auth/v1/user'],['GET','/auth/v1/factors'],['GET','/rest/v1/ravdic_profiles?user_id=eq.'+A],['GET','/rest/v1/ravdic_user_products'],['GET','/rest/v1/ravdic_wallets'],['GET','/rest/v1/ravdic_wallet_ledger'],['POST','/auth/v1/token?grant_type=password'],['POST','/auth/v1/token?grant_type=pkce'],['POST','/auth/v1/token?grant_type=refresh_token'],['POST','/rest/v1/rpc/ravdic_get_my_permissions'],['POST','/rest/v1/rpc/ravdic_get_users'],['POST','/rest/v1/rpc/ravdic_get_audit_log']])await send(api+path,{method});
 assert.equal(f.sent.length,12);
 const a=f.opts.auth;a.storage.setItem(a.storageKey,JSON.stringify({access_token:'synthetic',user:{id:A}}));
 const auth={method:'POST',headers:{Authorization:'Bearer synthetic'}};
 await assert.rejects(send(api+'/auth/v1/factors/'+A+'/challenge',auth));
 const bind=await f.api.captureSessionBinding('synthetic');
 await f.api.withVerifiedSession(bind,async()=>{
  for(const path of ['/auth/v1/factors/'+A+'/challenge','/auth/v1/factors/'+A+'/verify','/auth/v1/logout?scope=local'])await send(api+path,auth);
  for(const [method,path] of [['POST','/auth/v1/signup'],['POST','/auth/v1/recover'],['POST','/auth/v1/verify'],['POST','/auth/v1/resend'],['PUT','/auth/v1/user'],['POST','/auth/v1/factors'],['DELETE','/auth/v1/factors/'+A],['POST','/auth/v1/logout?scope=global'],['PATCH','/rest/v1/ravdic_profiles?user_id=eq.'+A],['POST','/storage/v1/object/avatars/'+A+'/file.png'],['POST','/rest/v1/rpc/ravdic_cms_change'],['POST','/rest/v1/rpc/ravdic_create_support_ticket'],['POST','/rest/v1/rpc/ravdic_assign_role'],['POST','/rest/v1/rpc/ravdic_adjust_wallet'],['POST','/rest/v1/rpc/ravdic_admin_user_overview'],['GET','/rest/v1/ravdic_audit_log'],['GET','/rest/v1/ravdic_user_roles'],['POST','/auth/v1/token?grant_type=pkce&grant_type=password'],['POST','/rest/v1/rpc/ravdic_get_users?unexpected=true'],['GET','/rest/v1/%72avdic_profiles']])await assert.rejects(send(api+path,{...auth,method}),path);
 });
 assert.equal(f.sent.length,15);
});

test('CMS release gate allows only published reads and the two CMS RPCs; writes stay session-bound',async()=>{
 const src=fixtureSource;
 assert.match(src,/cmsEnabled:true/);
 const f=fixture(undefined,closedSupportCreate);await f.api.init({createClient:f.make});
 assert.equal(f.api.config.cmsEnabled,true);
 const base='https://zzjfceazpjpavnyyigek.supabase.co',send=f.opts.global.fetch,a=f.opts.auth;
 a.storage.setItem(a.storageKey,JSON.stringify({access_token:'synthetic',user:{id:A}}));
 await send(base+'/rest/v1/ravdic_cms_publications?sites=cs.%7Bweb%7D',{method:'GET'});
 await send(base+'/rest/v1/rpc/ravdic_cms_admin_read',{method:'POST'});
 const auth={method:'POST',headers:{Authorization:'Bearer synthetic'}};
 await assert.rejects(send(base+'/rest/v1/rpc/ravdic_cms_change',auth));
 const bind=await f.api.captureSessionBinding('synthetic');
 await f.api.withVerifiedSession(bind,async()=>{
  await send(base+'/rest/v1/rpc/ravdic_cms_change',auth);
  for(const [method,p] of [['POST','/rest/v1/ravdic_cms_publications'],['GET','/rest/v1/ravdic_cms_drafts'],['POST','/rest/v1/rpc/ravdic_create_support_ticket'],['POST','/rest/v1/rpc/ravdic_assign_role'],['PATCH','/rest/v1/ravdic_profiles'],['POST','/rest/v1/rpc/ravdic_adjust_wallet'],['POST','/rest/v1/rpc/ravdic_cms_change?bad=1']])await assert.rejects(send(base+p,{...auth,method}));
 });
 assert.equal(f.sent.length,3);
});

test('support release exact four RPCs only, explicit rollback closed',async()=>{assert.match(fixtureSource,/supportEnabled:true/);const f=fixture(undefined,actualCreate),closed=fixture(undefined,closedSupportCreate);await f.api.init({createClient:f.make});await closed.api.init({createClient:closed.make});assert.equal(closed.api.config.supportEnabled,false);assert.equal(f.api.config.supportEnabled,true);assert.ok(Object.isFrozen(f.api.config));const base='https://zzjfceazpjpavnyyigek.supabase.co/rest/v1/',post={method:'POST',headers:{Authorization:'Bearer synthetic'}},send=f.opts.global.fetch,a=f.opts.auth;a.storage.setItem(a.storageKey,JSON.stringify({access_token:'synthetic',user:{id:A}}));for(const name of ['ravdic_get_my_support_tickets','ravdic_get_support_tickets']){await assert.rejects(closed.opts.global.fetch(base+'rpc/'+name,post));await send(base+'rpc/'+name,post)}for(const name of ['ravdic_create_support_ticket','ravdic_update_support_ticket']){const path=base+'rpc/'+name;await assert.rejects(send(path,post));await f.api.withVerifiedSession(await f.api.captureSessionBinding(),async()=>{await assert.rejects(send(path+'?x=1',post));await send(path,post)})}await assert.rejects(send(base+'ravdic_support_tickets',{method:'GET'}));await assert.rejects(send(base+'rpc/ravdic_adjust_wallet',post));assert.equal(f.sent.length,4)});

test('overview release enables only two exact read RPCs, rollback closes both',async()=>{assert.match(fixtureSource,/overviewEnabled:true/);const f=fixture(undefined,closedRolesCreate),closed=fixture(undefined,closedOverviewCreate);await f.api.init({createClient:f.make});await closed.api.init({createClient:closed.make});assert.equal(closed.api.config.overviewEnabled,false);assert.equal(f.api.config.overviewEnabled,true);assert.ok(Object.isFrozen(f.api.config));const base='https://zzjfceazpjpavnyyigek.supabase.co/rest/v1/',post={method:'POST'},send=f.opts.global.fetch;for(const name of ['ravdic_admin_user_overview','ravdic_admin_product_access_overview']){await assert.rejects(closed.opts.global.fetch(base+'rpc/'+name,post));await send(base+'rpc/'+name,post);await assert.rejects(send(base+'rpc/'+name+'?x=1',post));await assert.rejects(send(base+'rpc/'+name,{method:'GET'}))}for(const name of ['ravdic_grant_product_access','ravdic_assign_role','ravdic_adjust_wallet'])await assert.rejects(send(base+'rpc/'+name,post));assert.equal(f.sent.length,2)});

test('role release isolated exact bound role mutations, rollback closed',async()=>{assert.match(fixtureSource,/rolesEnabled:true/);const f=fixture(undefined,actualCreate),closed=fixture(undefined,closedRolesCreate);await f.api.init({createClient:f.make});await closed.api.init({createClient:closed.make});assert.equal(closed.api.config.rolesEnabled,false);assert.equal(f.api.config.rolesEnabled,true);assert.ok(Object.isFrozen(f.api.config));const base='https://zzjfceazpjpavnyyigek.supabase.co/rest/v1/rpc/',post={method:'POST',headers:{Authorization:'Bearer synthetic'}},send=f.opts.global.fetch,a=f.opts.auth;a.storage.setItem(a.storageKey,JSON.stringify({access_token:'synthetic',user:{id:A}}));for(const name of ['ravdic_assign_role','ravdic_revoke_role']){const path=base+name;await assert.rejects(closed.opts.global.fetch(path,post));await assert.rejects(send(path,post));const b=await f.api.captureSessionBinding();await f.api.withVerifiedSession(b,async()=>{await assert.rejects(send(path+'?x=1',post));await assert.rejects(send(path,{...post,method:'GET'}));await assert.rejects(send(base+'ravdic_grant_product_access',post));await assert.rejects(send(base+'ravdic_restrict_product_access',post));await send(path,post)});await assert.rejects(f.api.withVerifiedSession(b,()=>send(path,post)))}assert.equal(f.sent.length,2)});
