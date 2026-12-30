import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {request as httpRequest} from 'node:http';
import {makeService} from './server.mjs';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
import {createSyncPgRuntime} from './sync-pg-runtime.mjs';
import {createPrivacySyncRuntime} from './privacy-sync-runtime.mjs';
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
 const pwd=gen();await admin.query("CREATE ROLE gateway_export_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT ravdic_evoai_gateway TO gateway_export_login");
 const url=new URL(db.toString());url.username='gateway_export_login';url.password=pwd;gateway=new pg.Pool({connectionString:url.toString(),max:5});
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000}),sync=createSyncPgRuntime({pool:gateway,cursorKey:randomBytes(32),enabled:true}),privacy=createPrivacySyncRuntime({pool:gateway,enabled:true,exportEnabled:true,exportCursorKey:randomBytes(32)});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return {userId:a.id,deviceId:id,bearer};}
 const a=await account(),b=await account(),d1=await device(a,'sync-a1'),d2=await device(a,'sync-a2'),d3=await device(b,'sync-b1');
 await admin.query("UPDATE "+ns+".control SET mode='disabled'");assert.equal((await sync.getConsent(d1)).status,503);
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 await admin.query("UPDATE ravdic_evoai_privacy_sync_v1.control SET mode='pilot'");
 const origin='https://gateway.fixture.invalid',config={enabled:true,origin,loginPath:'/evoai/login',methods:['site'],proxyToken:gen(),rateKey:randomBytes(32),syncEnabled:true,privacySyncEnabled:true,privacyExportEnabled:true,serveLoginAssets:false};
 server=makeService(config,{runtime,verifyBrowserBearer:verify,syncRuntime:sync,privacySyncRuntime:privacy});
 disabledServer=makeService({...config,syncEnabled:false,privacySyncEnabled:false,privacyExportEnabled:false},{runtime,verifyBrowserBearer:verify});
 const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});await listen(server);await listen(disabledServer);
 let callNumber=0;
 function http(s,method,path,{bearer,body,idempotencyKey,version='1'}={}){
  return new Promise((resolve,reject)=>{const bytes=body===undefined?null:Buffer.from(JSON.stringify(body));const headers={host:new URL(origin).host,'x-ravdic-proxy-token':config.proxyToken,'x-ravdic-client-ip':'127.0.0.'+(2+(callNumber++%16)),'x-ravdic-version':version,...(bearer?{authorization:'Bearer '+bearer}:{}),...(idempotencyKey?{'idempotency-key':idempotencyKey}:{}),...(bytes?{'content-type':'application/json','content-length':bytes.length}:{})};
   const req=httpRequest({hostname:'127.0.0.1',port:s.address().port,path,method,headers},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>{let value=null;try{value=JSON.parse(Buffer.concat(parts).toString());}catch{}if(res.statusCode===200){assert.equal(value?.version,1);resolve({status:200,data:value.data});}else resolve({status:res.statusCode});});});req.setTimeout(15000,()=>req.destroy(Error('fixture HTTP timeout')));req.on('error',reject);req.end(bytes??undefined);
  });
 }


 const set=async(d,categories,sharedCategories=[])=>http(server,'POST','/v1/sync/consent',{...d,body:{expectedRevision:null,categories,sharedCategories},idempotencyKey:randomUUID()});
 const c1=await set(d1,['conversations','history','knowledge'],['knowledge']),c2=await set(d2,['conversations']),c3=await set(d3,['conversations']);for(const c of [c1,c2,c3])assert.equal(c.status,200);
 const newChange=(d,c,category,owner,id,value,patch={})=>{const r={version:1,product:'evoai',userId:d.userId,eventId:randomUUID(),owner,category,recordId:id,deleted:false,value,deviceId:d.deviceId,baseRevision:0,consentEpoch:c.data.epochs[category],...patch};r.digest=eventDigest(r);return r;};
 const push=(d,items)=>http(server,'POST','/v1/sync/push',{...d,body:{product:'evoai',items},idempotencyKey:batchKey(items)});
 const conv=newChange(d1,c1,'conversations','robot','chat-fixture',{id:'chat-fixture',messages:[{role:'user',content:'Synthetic export 🌌'}]}),knowledge=newChange(d1,c1,'knowledge','shared','shared-fixture',{id:'shared-fixture',owner:'waifu',access:'shared',category:'semantic',key:'fixture',value:'Synthetic shared fact',confirmed:true,links:[],importance:3}),hist=newChange(d1,c1,'history','robot','history-fixture',{id:'history-fixture',characterId:'robot',type:'event',title:'Fixture',description:'Synthetic deleted record',createdAt:100});
 const written=await push(d1,[conv,knowledge,hist]);assert.equal(written.status,200);
 const deleted=newChange(d1,c1,'history','robot','history-fixture',null,{deleted:true,baseRevision:written.data.items.find(x=>x.eventId===hist.eventId).revision});assert.equal((await push(d1,[deleted])).status,200);
 const other=newChange(d3,c3,'conversations','robot','chat-fixture',{id:'chat-fixture',messages:[{role:'user',content:'Synthetic unrelated owner'}]});assert.equal((await push(d3,[other])).status,200);
 const prepare=(d,key=randomUUID())=>http(server,'POST','/v1/privacy/export',{...d,body:{product:'evoai'},idempotencyKey:key});
 const status=(d,receipt)=>http(server,'POST','/v1/privacy/export/status',{...d,body:{product:'evoai',receipt},idempotencyKey:randomUUID()});
 const page=(d,receipt,cursor=null,limit=1)=>http(server,'POST','/v1/privacy/export/page',{...d,body:{product:'evoai',receipt,cursor,limit},idempotencyKey:randomUUID()});
 const cancel=(d,receipt)=>http(server,'POST','/v1/privacy/export/cancel',{...d,body:{product:'evoai',receipt},idempotencyKey:randomUUID()});
 assert.equal((await http(disabledServer,'POST','/v1/privacy/export',{...d2,body:{product:'evoai'},idempotencyKey:randomUUID()})).status,503);
 const key=randomUUID(),draft=await prepare(d2,key);assert.equal(draft.status,200);assert.deepEqual(await prepare(d2,key),draft);const rid=draft.data.receipt;
 const initial=await status(d2,rid);assert.equal(initial.status,200);assert.equal(initial.data.records,2);assert.equal(initial.data.scope,'evoai-sync');assert.equal(initial.data.requiresReauth,true);assert.ok(initial.data.bytes>0);
 assert.equal((await page(d2,rid)).status,403);assert.equal((await page(d3,rid)).status,403);assert.equal((await status(d1,rid)).status,403);
 assert.equal((await push(d1,[newChange(d1,c1,'conversations','robot','chat-new',{id:'chat-new',messages:[{role:'assistant',content:'Synthetic newer record'}]})])).status,200);
 const fresh=await device(a,d2.deviceId);assert.equal((await page(fresh,rid)).status,409);assert.equal((await status(fresh,rid)).data.state,'stale');
 const draft2=await prepare(fresh);assert.equal(draft2.status,200);const rid2=draft2.data.receipt;assert.equal((await status(fresh,rid2)).data.records,3);
 const again=await device(a,d2.deviceId),before=await admin.query("SELECT category,record_id,wire,revision FROM "+ns+".records WHERE subject_id=$1 ORDER BY revision",[a.id]);
 const p1=await page(again,rid2);assert.equal(p1.status,200);assert.equal(p1.data.items.length,1);assert.equal(p1.data.more,true);assert.deepEqual(await page(again,rid2),p1);
 assert.equal((await page(again,rid2,p1.data.cursor.slice(0,-1)+(p1.data.cursor.endsWith('a')?'b':'a'))).status,400);
 const p2=await page(again,rid2,p1.data.cursor),p3=await page(again,rid2,p2.data.cursor);
 assert.equal(p2.status,200);assert.equal(p3.status,200);assert.equal(p3.data.more,false);assert.equal(p1.data.snapshotRevision,p3.data.snapshotRevision);
 const rows=[...p1.data.items,...p2.data.items,...p3.data.items];assert.equal(rows.length,3);assert.ok(rows.some(x=>x.owner==='shared'&&x.recordId==='shared-fixture'));assert.ok(!rows.some(x=>x.deleted||x.category==='history'||x.userId!==a.id));for(const x of rows)assert.equal(eventDigest(x),x.digest);
 const after=await admin.query("SELECT category,record_id,wire,revision FROM "+ns+".records WHERE subject_id=$1 ORDER BY revision",[a.id]);assert.deepEqual(after.rows,before.rows);
 const canceled=await prepare(again);assert.equal(canceled.status,200);assert.equal((await cancel(again,canceled.data.receipt)).data.state,'cancelled');assert.equal((await page(again,canceled.data.receipt)).status,409);
 console.log('ACTUAL_HTTP_PRODUCT_EXPORT_PREVIEW_REAUTH=PASS;OWNER_DEVICE_SCOPE;STALE_SNAPSHOT_DENIED;SIGNED_PAGES;DELETED_EXCLUDED;OWN_SHARED_INCLUDED;NO_DATA_MUTATION');
}finally{for(const s of [server,disabledServer])if(s?.listening)await new Promise(resolve=>s.close(resolve));if(gateway)await gateway.end();await admin.end();}
