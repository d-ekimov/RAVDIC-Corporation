import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {request as httpRequest} from 'node:http';
import {makeService} from './server.mjs';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
import {createSyncPgRuntime} from './sync-pg-runtime.mjs';
import {eventDigest,batchKey,categories as allCategories} from './sync-wire-v1.mjs';
import {fixture} from './sync-projection-fixtures.mjs';
const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(api.protocol!=='http:'||!['127.0.0.1','localhost'].includes(api.hostname)||api.port!=='54321'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const auth=api.origin+'/auth/v1',verify=createBrowserBearerVerifier({authBase:auth,publicKey:anon,localFixture:true});
const admin=new pg.Pool({connectionString:db.toString(),max:3});let gateway,server,disabledServer;
const gen=()=>randomBytes(32).toString('base64url'),authorityKey=randomUUID(),ns='ravdic_evoai_sync_v1';
async function post(path,body,key=anon){const r=await fetch(auth+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'});assert.ok(r.ok,'local Auth status='+r.status);return r.json();}
async function account(){const email='sync-'+randomUUID()+'@example.test',password='Fixture-'+gen(),u=await post('/admin/users',{email,password,email_confirm:true},service);await admin.query("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES($1,'evoai',true)",[u.id]);await admin.query("INSERT INTO ravdic_desktop_grant_private.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[u.id]);await admin.query("INSERT INTO ravdic_evoai_sync_v1.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[u.id]);return {id:u.id,email,password};}
try{
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='pilot',authority_key=$1",[authorityKey]);
 const pwd=gen();await admin.query("CREATE ROLE gateway_sync_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT ravdic_evoai_gateway TO gateway_sync_login");
 const url=new URL(db.toString());url.username='gateway_sync_login';url.password=pwd;gateway=new pg.Pool({connectionString:url.toString(),max:5});
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000}),sync=createSyncPgRuntime({pool:gateway,cursorKey:randomBytes(32),enabled:true});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return {userId:a.id,deviceId:id,bearer};}
 const a=await account(),b=await account(),d1=await device(a,'sync-a1'),d2=await device(a,'sync-a2'),d3=await device(b,'sync-b1');
 assert.equal((await sync.getConsent(d1)).status,503);
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 const origin='https://gateway.fixture.invalid',config={enabled:true,origin,loginPath:'/evoai/login',methods:['site'],proxyToken:gen(),rateKey:randomBytes(32),syncEnabled:true,serveLoginAssets:false};
 server=makeService(config,{runtime,verifyBrowserBearer:verify,syncRuntime:sync});
 disabledServer=makeService({...config,syncEnabled:false},{runtime,verifyBrowserBearer:verify});
 const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});await listen(server);await listen(disabledServer);
 let callNumber=0;
 function http(s,method,path,{bearer,body,idempotencyKey,version='1'}={}){
  return new Promise((resolve,reject)=>{const bytes=body===undefined?null:Buffer.from(JSON.stringify(body));const headers={host:new URL(origin).host,'x-ravdic-proxy-token':config.proxyToken,'x-ravdic-client-ip':'127.0.0.'+(2+(callNumber++%16)),'x-ravdic-version':version,...(bearer?{authorization:'Bearer '+bearer}:{}),...(idempotencyKey?{'idempotency-key':idempotencyKey}:{}),...(bytes?{'content-type':'application/json','content-length':bytes.length}:{})};
   const req=httpRequest({hostname:'127.0.0.1',port:s.address().port,path,method,headers},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>{let value=null;try{value=JSON.parse(Buffer.concat(parts).toString());}catch{}if(res.statusCode===200){assert.equal(value?.version,1);resolve({status:200,data:value.data});}else resolve({status:res.statusCode});});});req.setTimeout(15000,()=>req.destroy(Error('fixture HTTP timeout')));req.on('error',reject);req.end(bytes??undefined);
  });
 }
 assert.equal((await http(disabledServer,'GET','/v1/sync/consent',d1)).status,503);
 assert.equal((await http(server,'GET','/v1/sync/consent')).status,401);
 assert.equal((await http(server,'GET','/v1/sync/consent',{...d1,version:'2'})).status,400);
 // A fully authenticated account with no independent sync grant is denied.
 const outside=await account(),d4=await device(outside,'sync-outside');
 await admin.query("UPDATE "+ns+".pilot_subjects SET enabled=false WHERE subject_id=$1",[outside.id]);
 assert.equal((await http(server,'GET','/v1/sync/consent',d4)).status,403);
 await admin.query("UPDATE "+ns+".pilot_subjects SET enabled=true,allowed_until=statement_timestamp()-interval '1 second' WHERE subject_id=$1",[outside.id]);
 assert.equal((await http(server,'GET','/v1/sync/consent',d4)).status,403);
 console.log('SYNC_INDEPENDENT_PILOT_SUBJECT_GATE=PASS');
 const initial=await http(server,'GET','/v1/sync/consent',d1);assert.equal(initial.status,200);assert.deepEqual(initial.data.epochs,{});assert.equal(initial.data.revision,null);
 const set=async(d,expectedRevision,categories,key=randomUUID(),sharedCategories)=>http(server,'POST','/v1/sync/consent',{...d,body:{expectedRevision,categories,...(sharedCategories===undefined?{}:{sharedCategories})},idempotencyKey:key});
 const setKey=randomUUID(),c1=await set(d1,null,['emotion'],setKey);assert.equal(c1.status,200);assert.deepEqual(await set(d1,null,['emotion'],setKey),c1);assert.equal((await set(d1,null,[])).status,409);
 const c2=await set(d2,null,['emotion']),c3=await set(d3,null,['emotion']);assert.equal(c2.status,200);assert.equal(c3.status,200);
 const change=(d,c,patch={})=>{const r={version:1,product:'evoai',userId:d.userId,eventId:randomUUID(),owner:'robot',category:'emotion',recordId:'main',deleted:false,value:{name:'interest',level:0.5,at:1700000000000},deviceId:d.deviceId,baseRevision:0,consentEpoch:c.data.epochs.emotion,...patch};r.digest=eventDigest(r);return r;};
 const push=(d,items)=>http(server,'POST','/v1/sync/push',{...d,body:{product:'evoai',items},idempotencyKey:batchKey(items)});
 const pull=(d,cursor=null)=>http(server,'POST','/v1/sync/pull',{...d,body:{product:'evoai',cursor,categories:['emotion'],limit:50},idempotencyKey:randomUUID()});
 const r=change(d1,c1);const legacy={...r};delete legacy.consentEpoch;assert.equal((await push(d1,[legacy])).status,400);const invalidEmotion=change(d1,c1,{value:{name:'not-client-emotion',level:0.5,at:1}});assert.equal((await push(d1,[invalidEmotion])).status,400);const p=await push(d1,[r]);assert.equal(p.status,200);assert.deepEqual(await push(d1,[r]),p);
 const page=await pull(d2);assert.equal(page.status,200);assert.equal(page.data.items.length,1);assert.equal(eventDigest(page.data.items[0]),r.digest);assert.deepEqual(Object.keys(page.data.items[0].value),['name','level','at']);assert.equal((await pull(d2,page.data.cursor)).data.items.length,0);
 assert.equal((await pull(d3)).data.items.length,0);assert.equal((await pull(d3,page.data.cursor)).status,409);
 assert.equal((await push(d3,[{...r}])).status,400);
 const first=change(d2,c2,{owner:'waifu'}),stale=change(d2,c2,{value:{name:'joy',level:0.1,at:1}});assert.equal((await push(d2,[first,stale])).status,409);assert.equal((await pull(d2)).data.items.length,1);
 const off=await set(d1,c1.data.revision,[]),on=await set(d1,off.data.revision,['emotion']);assert.equal(on.status,200);assert.notEqual(on.data.epochs.emotion,c1.data.epochs.emotion);assert.equal((await push(d1,[change(d1,c1,{baseRevision:p.data.items[0].revision})])).status,403);
 const tomb=change(d2,c2,{deleted:true,value:null,baseRevision:p.data.items[0].revision}),gone=await push(d2,[tomb]);assert.equal(gone.status,200);assert.equal((await pull(d1)).data.items[0].value,null);assert.equal((await push(d1,[change(d1,on,{baseRevision:gone.data.items[0].revision})])).status,409);
 const dbRows=await admin.query("SELECT wire FROM "+ns+".records");assert.equal(dbRows.rowCount,1);assert.ok(!dbRows.rows[0].wire.includes('interest'));assert.equal(JSON.parse(dbRows.rows[0].wire)[6],null);
 // Reviewed local profile/preferences and settings stay product-scoped, not shared RAVDIC profile or wallet.
 const beforeProfile=await admin.query("SELECT user_id,display_name FROM public.ravdic_profiles WHERE user_id=$1",[a.id]);
 const profileCats=['profile','settings','emotion'],a1=await set(d1,on.data.revision,profileCats),a2=await set(d2,c2.data.revision,profileCats);assert.equal(a1.status,200);assert.equal(a2.status,200);assert.deepEqual(a1.data.availableCategories,allCategories);assert.equal(a1.data.epochs.emotion,on.data.epochs.emotion);
 const pv={version:1,revision:7,values:{displayName:'Fixture',currency:'EUR'}},sv={uiTheme:'dark',uiLanguage:'ru',uiAccent:'purple',uiScale:110,reduceMotion:false,showInterfacePortraits:true,responseLength:'adaptive',allowQuestions:true,allowTopics:false,autoScroll:true,ttsPlaybackRate:1.25};
 const pChange=change(d1,a1,{category:'profile',owner:'shared',value:pv,consentEpoch:a1.data.epochs.profile}),sChange=change(d1,a1,{category:'settings',owner:'shared',value:sv,consentEpoch:a1.data.epochs.settings});
 assert.equal((await push(d1,[pChange,sChange])).status,200);
 const multiPull=await http(server,'POST','/v1/sync/pull',{...d2,body:{product:'evoai',cursor:null,categories:profileCats,limit:50},idempotencyKey:randomUUID()});assert.equal(multiPull.status,200);
 assert.equal(multiPull.data.items.length,3);const returned=multiPull.data.items.find(x=>x.category==='profile');assert.deepEqual(returned.value,pv);assert.equal(eventDigest(returned),pChange.digest);assert.deepEqual(Object.keys(returned.value.values),['displayName','currency']);
 const afterProfile=await admin.query("SELECT user_id,display_name FROM public.ravdic_profiles WHERE user_id=$1",[a.id]);assert.deepEqual(afterProfile.rows,beforeProfile.rows);
 const secret=change(d1,a1,{category:'profile',owner:'shared',value:{...pv,values:{displayName:'password: fixture-secret-not-real',currency:'EUR'}},consentEpoch:a1.data.epochs.profile});assert.equal((await push(d1,[secret])).status,400);
 const remoteControl=change(d1,a1,{category:'settings',owner:'shared',value:{...sv,screenCaptureAllowed:true},consentEpoch:a1.data.epochs.settings});assert.equal((await push(d1,[remoteControl])).status,400);
 const badCurrency=change(d1,a1,{category:'profile',owner:'shared',value:{...pv,values:{displayName:'Fixture',currency:'RUB'}},consentEpoch:a1.data.epochs.profile});assert.equal((await push(d1,[badCurrency])).status,400);
 const forbidden=await http(server,'POST','/v1/sync/pull',{...d3,body:{product:'evoai',cursor:null,categories:['profile'],limit:50},idempotencyKey:randomUUID()});assert.equal(forbidden.status,403);
 console.log('REVIEWED_PROFILE_SETTINGS_EMOTION_HTTP=PASS;SECRET_SCAN;NO_CAPTURE_PERMISSIONS;PRODUCT_LOCAL_PROFILE_ONLY');
 // All canonical categories through actual restricted HTTP/PG and explicit shared scopes.
 const both=await set(d1,a1.data.revision,allCategories,randomUUID(),['memory','knowledge']),privateOnly=await set(d2,a2.data.revision,allCategories,randomUUID(),[]);
 assert.equal(both.status,200);assert.equal(privateOnly.status,200);assert.deepEqual(both.data.sharedCategories,['knowledge','memory']);assert.deepEqual(privateOnly.data.sharedCategories,[]);
 const newChange=(d,c,category,patch={})=>{const f=fixture(category);const r={version:1,product:'evoai',userId:d.userId,eventId:randomUUID(),owner:f.owner,category,recordId:f.recordId,deleted:false,value:f.value,deviceId:d.deviceId,baseRevision:0,consentEpoch:c.data.epochs[category],...patch};r.digest=eventDigest(r);return r;};
 const extra=allCategories.filter(x=>!['profile','settings','emotion'].includes(x)).map(c=>newChange(d1,both,c));
 const mem=fixture('memory').value,know=fixture('knowledge').value;
 const sharedMemory=newChange(d1,both,'memory',{recordId:'memory-shared',value:{...mem,id:'memory-shared',scope:'shared'}});
 const sharedKnowledge=newChange(d1,both,'knowledge',{recordId:'knowledge-shared',owner:'shared',value:{...know,id:'knowledge-shared',access:'shared'}});
 const batch=[...extra,sharedMemory,sharedKnowledge],written=await push(d1,batch);assert.equal(written.status,200);assert.equal(written.data.items.length,11);
 assert.deepEqual(await push(d1,batch),written);
 const revisionOf=r=>written.data.items.find(x=>x.eventId===r.eventId).revision;
 const allPull=(d,cursor=null)=>http(server,'POST','/v1/sync/pull',{...d,body:{product:'evoai',cursor,categories:allCategories,limit:50},idempotencyKey:randomUUID()});
 const ownPage=await allPull(d1),privatePage=await allPull(d2);assert.equal(ownPage.status,200);assert.equal(ownPage.data.items.length,14);assert.deepEqual([...new Set(ownPage.data.items.map(x=>x.category))].sort(),[...allCategories].sort());
 assert.equal(privatePage.status,200);assert.equal(privatePage.data.items.length,12);assert.ok(!privatePage.data.items.some(x=>['memory-shared','knowledge-shared'].includes(x.recordId)));
 const conv=extra.find(x=>x.category==='conversations'),convOut=privatePage.data.items.find(x=>x.recordId===conv.recordId);assert.deepEqual(convOut.value,conv.value);assert.equal(eventDigest(convOut),conv.digest);
 const noShared=newChange(d2,privateOnly,'memory',{recordId:'shared-denied',value:{...mem,id:'shared-denied',scope:'shared'}});assert.equal((await push(d2,[noShared])).status,403);
 const shared2=await set(d2,privateOnly.data.revision,allCategories,randomUUID(),['memory','knowledge']);assert.equal(shared2.status,200);assert.notEqual(shared2.data.epochs.memory,privateOnly.data.epochs.memory);assert.notEqual(shared2.data.epochs.knowledge,privateOnly.data.epochs.knowledge);assert.equal((await allPull(d2,privatePage.data.cursor)).status,409);assert.equal((await allPull(d2)).data.items.length,14);assert.equal((await push(d2,[noShared])).status,403);
 const privateRecord=extra.find(x=>x.category==='memory'),changedScope=newChange(d2,shared2,'memory',{recordId:privateRecord.recordId,baseRevision:revisionOf(privateRecord),value:{...privateRecord.value,scope:'shared'}});assert.equal((await push(d2,[changedScope])).status,409);
 const goal=extra.find(x=>x.category==='goals'),switched=newChange(d2,shared2,'reminders',{recordId:goal.recordId,value:{...goal.value,kind:'reminder'}});assert.equal((await push(d2,[switched])).status,409);
 const goneConv=newChange(d2,shared2,'conversations',{recordId:conv.recordId,baseRevision:revisionOf(conv),deleted:true,value:null});assert.equal((await push(d2,[goneConv])).status,200);
 const postDelete=await allPull(d1);assert.equal(postDelete.status,200);assert.equal(postDelete.data.items.find(x=>x.recordId===conv.recordId).value,null);
 const storedConv=await admin.query("SELECT wire FROM "+ns+".records WHERE subject_id=$1 AND category='conversations' AND record_id=$2",[d1.userId,conv.recordId]);assert.equal(JSON.parse(storedConv.rows[0].wire)[6],null);assert.ok(!storedConv.rows[0].wire.includes('Synthetic message'));
 const bad=fixture('conversations').value;bad.messages[0].attachmentManifest.originalsAvailable=true;assert.equal((await push(d1,[newChange(d1,both,'conversations',{value:bad})])).status,400);
 // Two large but individually bounded synthetic records exercise the response byte cap.
 for(const n of [1,2]){const nId='bulk-'+n,large=newChange(d1,both,'conversations',{recordId:nId,value:{id:nId,messages:[{role:'user',content:'z'.repeat(6500000)}]}});assert.equal((await push(d1,[large])).status,200);}
 const largePage=await allPull(d1,postDelete.data.cursor);assert.equal(largePage.status,200);assert.equal(largePage.data.items.length,1);assert.equal(largePage.data.more,true);assert.ok(Buffer.byteLength(JSON.stringify({version:1,data:largePage.data}))<=12*1024*1024);
 const largeNext=await allPull(d1,largePage.data.cursor);assert.equal(largeNext.status,200);assert.equal(largeNext.data.items.length,1);assert.equal(largeNext.data.more,false);
 console.log('ALL_12_ACTUAL_HTTP_PROJECTIONS=PASS;SHARED_SEPARATE_OPTIN_EPOCH;SCOPE_TRANSITION_DENIED;GOAL_IDENTITY;MEDIA_METADATA;PULL_BYTE_CAP');
 console.log('ACTUAL_HTTP_AUTH_SYNC_TWO_DEVICES=PASS;OWNER_ISOLATION;WIRE_ORDER;ATOMIC_CAS;CONSENT_EPOCH;PERMANENT_TOMBSTONE;SIGNED_CURSOR');
}finally{for(const s of [server,disabledServer])if(s?.listening)await new Promise(resolve=>s.close(resolve));if(gateway)await gateway.end();await admin.end();}
