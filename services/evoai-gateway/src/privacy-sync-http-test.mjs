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
 const pwd=gen();await admin.query("CREATE ROLE gateway_privacy_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT ravdic_evoai_gateway TO gateway_privacy_login");
 const url=new URL(db.toString());url.username='gateway_privacy_login';url.password=pwd;gateway=new pg.Pool({connectionString:url.toString(),max:5});
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000}),sync=createSyncPgRuntime({pool:gateway,cursorKey:randomBytes(32),enabled:true}),privacy=createPrivacySyncRuntime({pool:gateway,enabled:true});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return {userId:a.id,deviceId:id,bearer};}
 const a=await account(),b=await account(),d1=await device(a,'sync-a1'),d2=await device(a,'sync-a2'),d3=await device(b,'sync-b1');
 await admin.query("UPDATE "+ns+".control SET mode='disabled'");assert.equal((await sync.getConsent(d1)).status,503);
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 await admin.query("UPDATE ravdic_evoai_privacy_sync_v1.control SET mode='pilot'");
 const origin='https://gateway.fixture.invalid',config={enabled:true,origin,loginPath:'/evoai/login',methods:['site'],proxyToken:gen(),rateKey:randomBytes(32),syncEnabled:true,privacySyncEnabled:true,serveLoginAssets:false};
 server=makeService(config,{runtime,verifyBrowserBearer:verify,syncRuntime:sync,privacySyncRuntime:privacy});
 disabledServer=makeService({...config,syncEnabled:false,privacySyncEnabled:false},{runtime,verifyBrowserBearer:verify});
 const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});await listen(server);await listen(disabledServer);
 let callNumber=0;
 function http(s,method,path,{bearer,body,idempotencyKey,version='1'}={}){
  return new Promise((resolve,reject)=>{const bytes=body===undefined?null:Buffer.from(JSON.stringify(body));const headers={host:new URL(origin).host,'x-ravdic-proxy-token':config.proxyToken,'x-ravdic-client-ip':'127.0.0.'+(2+(callNumber++%16)),'x-ravdic-version':version,...(bearer?{authorization:'Bearer '+bearer}:{}),...(idempotencyKey?{'idempotency-key':idempotencyKey}:{}),...(bytes?{'content-type':'application/json','content-length':bytes.length}:{})};
   const req=httpRequest({hostname:'127.0.0.1',port:s.address().port,path,method,headers},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>{let value=null;try{value=JSON.parse(Buffer.concat(parts).toString());}catch{}if(res.statusCode===200){assert.equal(value?.version,1);resolve({status:200,data:value.data});}else resolve({status:res.statusCode});});});req.setTimeout(15000,()=>req.destroy(Error('fixture HTTP timeout')));req.on('error',reject);req.end(bytes??undefined);
  });
 }

 const set=async(d,expectedRevision,categories,key=randomUUID())=>http(server,'POST','/v1/sync/consent',{...d,body:{expectedRevision,categories},idempotencyKey:key});
 const cats=['conversations','history'],c1=await set(d1,null,cats),c2=await set(d2,null,cats),c3=await set(d3,null,cats);for(const c of [c1,c2,c3])assert.equal(c.status,200);
 const change=(d,c,category,id,content)=>{const value=category==='conversations'?{id,messages:[{role:'user',content}]}:{id,characterId:'robot',type:'conversation',title:'Fixture',description:content,createdAt:100};const r={version:1,product:'evoai',userId:d.userId,eventId:randomUUID(),owner:'robot',category,recordId:id,deleted:false,value,deviceId:d.deviceId,baseRevision:0,consentEpoch:c.data.epochs[category]};r.digest=eventDigest(r);return r;};
 const push=(d,items)=>http(server,'POST','/v1/sync/push',{...d,body:{product:'evoai',items},idempotencyKey:batchKey(items)});
 const pull=(d,cursor=null)=>http(server,'POST','/v1/sync/pull',{...d,body:{product:'evoai',cursor,categories:cats,limit:50},idempotencyKey:randomUUID()});
 const id='chat-fixture-🌌-"\\',aChat=change(d1,c1,'conversations',id,'Synthetic private content'),aChat2=change(d1,c1,'conversations','chat-second','Synthetic second'),hist=change(d1,c1,'history','history-fixture','Keep this synthetic history'),bChat=change(d3,c3,'conversations',id,'Synthetic other account');
 assert.equal((await push(d1,[aChat,aChat2,hist])).status,200);assert.equal((await push(d3,[bChat])).status,200);
 const preview=(d,categories,key=randomUUID())=>http(server,'POST','/v1/privacy/erase',{...d,body:{product:'evoai',categories},idempotencyKey:key});
 const status=(d,receipt)=>http(server,'POST','/v1/privacy/erase/status',{...d,body:{product:'evoai',receipt},idempotencyKey:randomUUID()});
 const confirm=(d,receipt,key=randomUUID())=>http(server,'POST','/v1/privacy/erase/confirm',{...d,body:{product:'evoai',receipt,confirm:true},idempotencyKey:key});
 const cancel=(d,receipt)=>http(server,'POST','/v1/privacy/erase/cancel',{...d,body:{product:'evoai',receipt},idempotencyKey:randomUUID()});
 assert.equal((await http(disabledServer,'POST','/v1/privacy/erase',{...d1,body:{product:'evoai',categories:['conversations']},idempotencyKey:randomUUID()})).status,503);
 const key=randomUUID(),draft=await preview(d1,['conversations'],key);assert.equal(draft.status,200);assert.deepEqual(await preview(d1,['conversations'],key),draft);const rid=draft.data.receipt;
 const initial=await status(d1,rid);assert.equal(initial.status,200);assert.equal(initial.data.state,'pending');assert.equal(initial.data.affectedRecords,2);assert.equal(initial.data.scope,'evoai-sync');assert.equal(initial.data.requiresReauth,true);assert.equal(initial.data.deletedCount,null);
 assert.equal((await pull(d1)).data.items.filter(x=>x.deleted).length,0);
 assert.equal((await status(d2,rid)).status,403);assert.equal((await status(d3,rid)).status,403);assert.equal((await confirm(d1,rid)).status,403);assert.equal((await confirm(d3,rid)).status,403);
 assert.equal((await push(d1,[change(d1,c1,'conversations','chat-after-preview','Fixture changed after preview')])).status,200);
 const fresh=await device(a,d1.deviceId);assert.equal((await confirm(fresh,rid)).status,409);assert.equal((await status(fresh,rid)).data.state,'stale');assert.equal((await pull(fresh)).data.items.filter(x=>x.deleted).length,0);
 const draft2=await preview(fresh,['conversations']);assert.equal(draft2.status,200);const rid2=draft2.data.receipt;assert.equal((await status(fresh,rid2)).data.affectedRecords,3);
 const oldCursor=(await pull(d2)).data.cursor;
 const again=await device(a,d1.deviceId),confirmKey=randomUUID(),done=await confirm(again,rid2,confirmKey);assert.equal(done.status,200);assert.equal(done.data.state,'completed');assert.equal(done.data.deletedCount,3);assert.deepEqual(await confirm(again,rid2,confirmKey),done);assert.equal((await confirm(again,rid2)).status,409);
 const page=await pull(again);assert.equal(page.status,200);assert.equal(page.data.items.filter(x=>x.deleted).length,3);assert.equal(page.data.items.find(x=>x.recordId==='history-fixture').value.description,hist.value.description);
 const tomb=page.data.items.find(x=>x.recordId===id);assert.equal(tomb.value,null);assert.equal(eventDigest(tomb),tomb.digest);
 const staleCursor=await pull(d2,oldCursor);assert.equal(staleCursor.status,409);
 const cfg2=await http(server,'GET','/v1/sync/consent',d2);assert.notEqual(cfg2.data.epochs.conversations,c2.data.epochs.conversations);assert.equal(cfg2.data.epochs.history,c2.data.epochs.history);
 assert.equal((await push(d2,[change(d2,c2,'conversations','stale-unseen','Should not reappear')])).status,403);
 assert.equal((await pull(d2)).data.items.filter(x=>x.deleted).length,3);const bPage=await pull(d3);assert.equal(bPage.data.items.length,1);assert.equal(bPage.data.items[0].value.messages[0].content,'Synthetic other account');
 const rows=await admin.query("SELECT wire,tombstone_wire FROM "+ns+".records WHERE subject_id=$1 AND category='conversations'",[a.id]);assert.equal(rows.rowCount,3);for(const row of rows.rows){assert.equal(row.wire,row.tombstone_wire);assert.equal(JSON.parse(row.wire)[6],null);assert.ok(!row.wire.includes('Synthetic private content'));}
 const cancelDraft=await preview(again,['history']);assert.equal(cancelDraft.status,200);const canceled=await cancel(again,cancelDraft.data.receipt);assert.equal(canceled.status,200);assert.equal(canceled.data.state,'cancelled');assert.equal((await confirm(again,cancelDraft.data.receipt)).status,409);
 assert.equal((await http(server,'POST','/v1/privacy/account',{...again,body:{product:'evoai'},idempotencyKey:randomUUID()})).status,503);assert.equal((await http(server,'POST','/v1/privacy/export',{...again,body:{product:'evoai'},idempotencyKey:randomUUID()})).status,503);
 console.log('ACTUAL_HTTP_PRODUCT_ERASE_PREVIEW_REAUTH=PASS;OWNER_DEVICE_SCOPE;STALE_SNAPSHOT_DENIED;EXACT_TOMBSTONES;EPOCH_ROTATION;OTHER_ACCOUNT_UNCHANGED;NO_GLOBAL_DELETE');
}finally{for(const s of [server,disabledServer])if(s?.listening)await new Promise(resolve=>s.close(resolve));if(gateway)await gateway.end();await admin.end();}
