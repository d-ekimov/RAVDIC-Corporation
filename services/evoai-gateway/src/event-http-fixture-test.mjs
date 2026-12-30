import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {request as httpRequest} from 'node:http';
import {makeService} from './server.mjs';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
import {createEventFixtureRuntime} from './event-fixture-runtime.mjs';

const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(api.protocol!=='http:'||!['127.0.0.1','localhost'].includes(api.hostname)||api.port!=='54321'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const auth=api.origin+'/auth/v1',verify=createBrowserBearerVerifier({authBase:auth,publicKey:anon,localFixture:true});
const admin=new pg.Pool({connectionString:db.toString(),max:3});let gateway,server,disabledServer;
const gen=()=>randomBytes(32).toString('base64url'),authorityKey=randomUUID(),ns='ravdic_evoai_events_private';
async function post(path,body,key=anon){const r=await fetch(auth+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'});assert.ok(r.ok,'local Auth status='+r.status);return r.json();}
async function account(){const email='sync-'+randomUUID()+'@example.test',password='Fixture-'+gen(),u=await post('/admin/users',{email,password,email_confirm:true},service);await admin.query("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES($1,'evoai',true)",[u.id]);await admin.query("INSERT INTO ravdic_desktop_grant_private.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[u.id]);return {id:u.id,email,password};}
try{
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='pilot',authority_key=$1",[authorityKey]);
 const pwd=gen();await admin.query("CREATE ROLE gateway_event_fixture_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT ravdic_evoai_gateway TO gateway_event_fixture_login");
 const url=new URL(db.toString());url.username='gateway_event_fixture_login';url.password=pwd;gateway=new pg.Pool({connectionString:url.toString(),max:5});
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000}),events=createEventFixtureRuntime({pool:gateway,cursorKey:randomBytes(32),enabled:true});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return {userId:a.id,deviceId:id,bearer};}
 const a=await account(),b=await account(),d1=await device(a,'sync-a1'),d2=await device(a,'sync-a2'),d3=await device(b,'sync-b1');
 assert.equal((await events.getConsent(d1)).status,503);
 await admin.query("UPDATE "+ns+".control SET mode='fixture'");
 const origin='https://gateway.fixture.invalid',config={enabled:true,origin,loginPath:'/evoai/login',methods:['site'],proxyToken:gen(),rateKey:randomBytes(32),eventFixtureEnabled:true,serveLoginAssets:false};
 server=makeService(config,{runtime,verifyBrowserBearer:verify,eventFixtureRuntime:events});
 disabledServer=makeService({...config,eventFixtureEnabled:false},{runtime,verifyBrowserBearer:verify});
 const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});await listen(server);await listen(disabledServer);
 let callNumber=0;
 function http(s,method,path,{bearer,body,idempotencyKey,version='1'}={}){
  return new Promise((resolve,reject)=>{const bytes=body===undefined?null:Buffer.from(JSON.stringify(body));const headers={host:new URL(origin).host,'x-ravdic-proxy-token':config.proxyToken,'x-ravdic-client-ip':'127.0.0.'+(2+(callNumber++%16)),'x-ravdic-version':version,...(bearer?{authorization:'Bearer '+bearer}:{}),...(idempotencyKey?{'idempotency-key':idempotencyKey}:{}),...(bytes?{'content-type':'application/json','content-length':bytes.length}:{})};
   const req=httpRequest({hostname:'127.0.0.1',port:s.address().port,path,method,headers},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>{let value=null;try{value=JSON.parse(Buffer.concat(parts).toString());}catch{}if(res.statusCode===200){assert.equal(value?.version,1);resolve({status:200,data:value.data});}else resolve({status:res.statusCode});});});req.on('error',reject);req.end(bytes??undefined);
  });
 }

 const get=d=>http(server,'GET','/v1/events/consent',d);
 const set=(d,expectedRevision,enabled,key=randomUUID())=>http(server,'POST','/v1/events/consent',{...d,body:{expectedRevision,enabled},idempotencyKey:key});
 const pull=(d,cursor=null)=>http(server,'POST','/v1/events/pull',{...d,body:{product:'evoai',cursor},idempotencyKey:randomUUID()});
 const ack=(d,eventId,key=eventId)=>http(server,'POST','/v1/events/ack',{...d,body:{eventId},idempotencyKey:key});
 assert.equal((await http(disabledServer,'GET','/v1/events/consent',d1)).status,503);
 assert.deepEqual((await get(d1)).data,{revision:null,enabled:false});
 assert.equal((await pull(d1)).status,403);
 const key=randomUUID(),c1=await set(d1,null,true,key),c2=await set(d2,null,true),c3=await set(d3,null,true);assert.equal(c1.status,200);assert.equal(c2.status,200);assert.equal(c3.status,200);assert.deepEqual(await set(d1,null,true,key),c1);
 const event1=randomUUID(),event2=randomUUID(),expiry=new Date(Date.now()+3600000);
 async function publish(id,expires=expiry){const r=await admin.query("SELECT "+ns+".publish_fixture($1,$2,'robot','message',$3::jsonb,$4::timestamptz) AS value",[a.id,id,JSON.stringify({fixture:'synthetic-message'}),expires]);return r.rows[0].value;}
 assert.equal(await publish(event1),true);assert.equal(await publish(event1),true);assert.equal(await publish(event1,new Date(expiry.getTime()+1000)),false);
 const rights=await admin.query("SELECT has_function_privilege('ravdic_evoai_gateway','"+ns+".publish_fixture(uuid,text,text,text,jsonb,timestamptz)','EXECUTE') AS mint,has_table_privilege('ravdic_evoai_gateway','"+ns+".events','SELECT') AS read");assert.deepEqual(rights.rows,[{mint:false,read:false}]);
 assert.equal((await ack(d1,event1)).status,403);
 const page1=await pull(d1),page2=await pull(d2),other=await pull(d3);assert.equal(page1.status,200);assert.equal(page2.status,200);assert.equal(page1.data.items.length,1);assert.equal(page2.data.items[0].eventId,event1);assert.equal(other.data.items.length,0);
 assert.deepEqual((await pull(d1,page1.data.cursor)).data.items,page1.data.items);
 assert.equal((await pull(d3,page1.data.cursor)).status,409);
 assert.equal((await ack(d1,event1,randomUUID())).status,400);
 assert.equal((await ack(d1,event1)).status,200);assert.equal((await ack(d1,event1)).status,200);
 assert.equal((await pull(d1,page1.data.cursor)).data.items.length,0);
 assert.equal((await pull(d2,page2.data.cursor)).data.items.length,1);
 const off=await set(d2,c2.data.revision,false),on=await set(d2,off.data.revision,true);assert.equal(on.status,200);assert.notEqual(on.data.revision,c2.data.revision);assert.equal((await pull(d2,page2.data.cursor)).status,409);assert.equal((await pull(d2)).data.items.length,0);assert.equal((await ack(d2,event1)).status,403);
 assert.equal(await publish(event2),true);assert.equal((await pull(d2)).data.items[0].eventId,event2);
 console.log('ACTUAL_HTTP_EVENT_FIXTURE=PASS;PER_DEVICE_CONSENT;INDEPENDENT_ACK;RECONNECT;NO_OLD_BACKLOG;MINT_DENIED');
}finally{if(gateway)await gateway.end();await admin.end();for(const s of [server,disabledServer])if(s)await new Promise(resolve=>s.close(resolve));}
