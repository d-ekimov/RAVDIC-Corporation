// Disposable integration rehearsal. No production host, no real account, no network callback is followed.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash,createHmac,createCipheriv,createDecipheriv} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createServer,request as httpRequest} from 'node:http';
import {Readable} from 'node:stream';
import {makeService} from '../../services/evoai-gateway/src/server.mjs';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from '../../services/evoai-gateway/src/gateway-pg-runtime.mjs';
import pg from '../../services/evoai-gateway/node_modules/pg/lib/index.js';
const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(!['127.0.0.1','localhost'].includes(api.hostname)||!['127.0.0.1','localhost'].includes(db.hostname)||api.protocol!=='http:'||db.protocol!=='postgresql:'||api.port!=='54321'||db.port!=='54322')throw Error('LOCAL_FIXTURE_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const uidRe=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const aidRe=/^[A-Za-z0-9_-]{16,512}$/;
const gen=()=>randomBytes(32).toString('base64url'),hash=x=>createHash('sha256').update(x).digest('hex'),challenge=x=>createHash('sha256').update(x).digest('base64url');
const claims=t=>JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString('utf8'));
const quote=x=>"'"+x.replaceAll("'","''")+"'",h=x=>"decode("+quote(hash(x))+",'hex')",ns='ravdic_desktop_grant_private';
function sql(s){return execFileSync('psql',[db.toString(),'-v','ON_ERROR_STOP=1','-At','-c',s],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}
async function request(path,{method='GET',token=anon,body,form=false,auth=true,origin}={}){const base=auth?'/auth/v1':'/rest/v1';const r=await fetch(api.origin+base+path,{method,headers:{apikey:token===service?service:anon,authorization:'Bearer '+token,'content-type':form?'application/x-www-form-urlencoded':'application/json',...(origin?{origin,referer:origin+'/oauth/consent'}:{})},redirect:'manual',...(body===undefined?{}:{body:form?new URLSearchParams(body):JSON.stringify(body)})});return{status:r.status,location:r.headers.get('location'),body:await r.json().catch(()=>({}))};}
function status(x,want,label){assert.ok(want.includes(x.status),label+' status='+x.status);}
async function account(label,allowed){const email='confidential-'+label+'@example.test',password='Fixture-'+gen();const created=await request('/admin/users',{method:'POST',token:service,body:{email,password,email_confirm:true}});status(created,[200,201],'synthetic user');const id=created.body.id;assert.ok(uidRe.test(id));sql("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES("+quote(id)+",'evoai',"+allowed+")");const logged=await request('/token?grant_type=password',{method:'POST',body:{email,password}});status(logged,[200],'ordinary login');assert.equal(claims(logged.body.access_token).sub,id);return{id,browser:logged.body.access_token};}
function b32(s){let value=0,bits=0;const out=[];for(const c of s.toUpperCase().replace(/=+$/,'')){const n='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);if(n<0)throw Error('fixture TOTP');value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}return Buffer.from(out);}
function totp(s){const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const mac=createHmac('sha1',b32(s)).update(msg).digest(),off=mac[mac.length-1]&15;return String((mac.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
const A=await account('a',true),B=await account('b',false);
const client=randomUUID();
sql("UPDATE "+ns+".control SET mode='pilot',authority_key="+quote(client));
sql("INSERT INTO "+ns+".pilot_subjects(subject_id,enabled,allowed_until) VALUES("+quote(A.id)+",true,statement_timestamp()+interval '1 hour'),("+quote(B.id)+",true,statement_timestamp()+interval '1 hour')");
sql("INSERT INTO public.ravdic_profiles(user_id,display_name) VALUES("+quote(A.id)+",'Fixture A'),("+quote(B.id)+",'Fixture B')");
sql("INSERT INTO "+ns+".profile_plan_assignments(subject_id,plan_key,enabled,active_from) VALUES("+quote(A.id)+",'free',true,statement_timestamp()-interval '1 second')");
async function authority(browser){const verified=await request('/user',{token:browser});status(verified,[200],'actual browser bearer verification');const c=claims(browser);
 assert.equal(verified.body.id,c.sub);assert.ok(uidRe.test(c.sub)&&uidRe.test(c.session_id));assert.equal(c.role,'authenticated');assert.equal(c.client_id,undefined);assert.ok(Number.isSafeInteger(c.exp)&&c.exp>Date.now()/1000);
 return {bearer:browser,session:c.session_id,subject:c.sub,aal:c.aal,exp:c.exp};}
const oldA=await authority(A.browser);
const en=await request('/factors',{method:'POST',token:A.browser,body:{factor_type:'totp',friendly_name:'Synthetic factor'}});status(en,[200,201],'MFA enrollment');const fid=en.body.id;assert.ok(uidRe.test(fid));
const ch=await request('/factors/'+fid+'/challenge',{method:'POST',token:A.browser,body:{}});status(ch,[200],'MFA challenge');
const ve=await request('/factors/'+fid+'/verify',{method:'POST',token:A.browser,body:{challenge_id:ch.body.id,code:totp(en.body.totp.secret)}});status(ve,[200],'MFA verify');const upgraded=ve.body.access_token;assert.equal(claims(upgraded).aal,'aal2');
const upstreamA=await authority(upgraded),upstreamB=await authority(B.browser);
// Actual isolated runtime role connection; password generated for disposable local stack only.
const pwd=gen(),gatewayUrl=new URL(db.toString());
sql("CREATE ROLE gateway_runtime_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD "+quote(pwd)+"; GRANT ravdic_evoai_gateway TO gateway_runtime_login");
gatewayUrl.username='gateway_runtime_login';gatewayUrl.password=pwd;
const pool=new pg.Pool({connectionString:gatewayUrl.toString(),max:3,connectionTimeoutMillis:5000,idleTimeoutMillis:2000});
pool.on('error',()=>{});
const runtime=createPgGatewayRuntime({pool,authorityKey:client,activeKeyVersion:'fixture-v1',keyring:new Map([['fixture-v1',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000});
const verifyBrowser=createBrowserBearerVerifier({authBase:api.origin+'/auth/v1',publicKey:anon,localFixture:true});
const backend=runtime.backend;
const raceKey=randomBytes(32);const rateResults=await Promise.all(Array.from({length:20},()=>runtime.takeRate(raceKey,5,60)));assert.equal(rateResults.filter(Boolean).length,5,'database rate bucket must allow exactly configured burst across pool');
const publicOrigin='https://gateway.fixture.invalid',host='gateway.fixture.invalid',proxyToken=gen(),rateKey=randomBytes(32);
const srv=makeService({enabled:true,origin:publicOrigin,loginPath:'/evoai/login',methods:['site','email'],proxyToken,rateKey,serveLoginAssets:true,publicKey:anon,authBase:'https://auth.fixture.invalid/auth/v1'},{runtime,verifyBrowserBearer:verifyBrowser});
await new Promise((resolve,reject)=>{srv.once('error',reject);srv.listen(0,'127.0.0.1',resolve);});const base='http://127.0.0.1:'+srv.address().port;
const requestKey=()=> 'k'+gen();
// Local-only network transport with explicit Host assigned by our trusted test proxy.
const names=['__Host-ravdic-flow','__Host-ravdic-csrf'];
const local=(method,path,body,headers={})=>new Promise((resolve,reject)=>{
 const payload=body===undefined?null:Buffer.from(JSON.stringify(body));
 const req=httpRequest(new URL(base+path),{method,headers:{host,'x-ravdic-proxy-token':proxyToken,'x-ravdic-client-ip':'127.0.0.1','x-ravdic-version':'1',...(payload?{'content-type':'application/json','content-length':String(payload.length),'idempotency-key':requestKey()}:{}),...headers}},res=>{const parts=[];res.on('data',c=>parts.push(c));res.on('end',()=>{let data={};try{data=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{}resolve({status:res.statusCode,location:res.headers.location,headers:{getSetCookie:()=>res.headers['set-cookie']??[]},data});});});
 req.on('error',reject);req.setTimeout(10000,()=>req.destroy(Error('fixture HTTP timeout')));req.end(payload??undefined);
});
const uri='http://127.0.0.1:49157/callback';
async function start(v,s,redirect=uri){return local('GET','/authorize?'+new URLSearchParams({client_id:'evoai-desktop',response_type:'code',redirect_uri:redirect,state:s,method:'site',code_challenge_method:'S256',code_challenge:challenge(v)}));}
function browserCookies(r){const arr=r.headers.getSetCookie();assert.equal(arr.length,2);for(const h of arr){assert.match(h,/Secure; HttpOnly; SameSite=Lax/);}const cookie=arr.map(h=>h.split(';')[0]).join('; ');const csrf=arr.find(x=>x.startsWith(names[1]+'=')).split(';')[0].split('=')[1];return{cookie,csrf};}
async function consent(flow,browser,origin=publicOrigin,csrf=flow.csrf){return local('POST','/evoai/consent',{decision:'approve',csrf},{cookie:flow.cookie,authorization:'Bearer '+browser,origin});}
const authHeader=a=>({authorization:'Bearer '+a});
try{
 assert.equal((await local('GET','/v1/health',undefined,{'x-ravdic-proxy-token':'invalid'})).status,403);
 assert.equal((await local('GET','/v1/health',undefined,{'x-ravdic-client-ip':'not-an-ip'})).status,403);
 assert.equal((await local('GET','/v1/health')).status,200);
 const publicConfig=await local('GET','/evoai/login/config');assert.equal(publicConfig.status,200);assert.equal(publicConfig.data.data.publicKey,anon);assert.equal((await local('GET','/evoai/login')).status,200);assert.equal((await local('GET','/evoai/login/app.js')).status,200);
 assert.equal((await start(gen(),gen(),'https://not-approved.invalid/callback')).status,400);
 let v=gen(),state=gen(),startR=await start(v,state);assert.equal(startR.status,302);assert.equal(startR.location,'/evoai/login');let flow=browserCookies(startR);
 assert.equal((await consent(flow,upgraded,'https://not-approved.invalid')).status,403);assert.equal((await consent(flow,upgraded,publicOrigin,gen())).status,403);
 const context=await local('GET','/evoai/consent/context',undefined,{cookie:flow.cookie,'sec-fetch-site':'same-origin'});assert.equal(context.status,200);assert.equal(context.data.data.csrf,flow.csrf);assert.equal(context.data.data.method,'site');assert.equal((await local('GET','/evoai/consent/context',undefined,{cookie:flow.cookie,'sec-fetch-site':'cross-site'})).status,403);
 let accepted=await consent(flow,upgraded);assert.equal(accepted.status,200);let cb=new URL(accepted.data.data.redirectUri);assert.equal(cb.origin+cb.pathname,uri);assert.equal(cb.searchParams.get('state'),state);assert.deepEqual([...cb.searchParams.keys()],['code','state']);assert.ok(!accepted.data.data.redirectUri.includes(upgraded));assert.equal((await consent(flow,upgraded)).status,403);
 const code=cb.searchParams.get('code'),ik=requestKey(),exchangeBody={clientId:'evoai-desktop',code,verifier:v,redirectUri:uri};
 assert.equal((await local('POST','/v1/auth/exchange',{...exchangeBody,verifier:gen()})).status,401);
 let result=await local('POST','/v1/auth/exchange',exchangeBody,{'idempotency-key':ik});assert.equal(result.status,200);assert.equal(result.data.version,1);const creds=result.data.data;assert.equal(creds.userId,A.id);assert.ok(creds.refreshExpires<=claims(upgraded).exp*1000,'desktop session must not outlive verified authority');
 assert.deepEqual((await local('POST','/v1/auth/exchange',exchangeBody,{'idempotency-key':ik})).data,result.data);
 assert.equal((await local('POST','/v1/auth/exchange',{...exchangeBody,verifier:gen()},{'idempotency-key':ik})).status,409);
 assert.equal((await local('GET','/v1/profile',undefined,authHeader(creds.access))).status,503,'profile before device registration fails closed');
 const reg=await local('POST','/v1/devices',{deviceId:'http-fixture',name:'Fixture',platform:'windows',version:'1.2.0'},authHeader(creds.access));assert.equal(reg.status,200);assert.equal(reg.data.data.deviceId,'http-fixture');
 const profile=await local('GET','/v1/profile',undefined,authHeader(creds.access));assert.equal(profile.status,200);assert.equal(profile.data.data.userId,A.id);
 const editBody={displayName:'Fixture HTTP',revision:profile.data.data.revision},editKey=requestKey();const edit=await local('PATCH','/v1/profile',editBody,{...authHeader(creds.access),'idempotency-key':editKey});assert.equal(edit.status,200);assert.equal(edit.data.data.displayName,'Fixture HTTP');assert.deepEqual((await local('PATCH','/v1/profile',editBody,{...authHeader(creds.access),'idempotency-key':editKey})).data,edit.data);assert.equal((await local('PATCH','/v1/profile',{...editBody,displayName:'changed proof'},{...authHeader(creds.access),'idempotency-key':editKey})).status,409);
 assert.equal((await local('PATCH','/v1/profile',{displayName:'Stale',revision:profile.data.data.revision},authHeader(creds.access))).status,409);
 const list=await local('GET','/v1/devices',undefined,authHeader(creds.access));assert.equal(list.status,200);assert.equal(list.data.data.items.length,1);
 const name=await local('PATCH','/v1/devices',{deviceId:'http-fixture',name:'New name'},authHeader(creds.access));assert.equal(name.status,200);assert.equal(name.data.data.name,'New name');
 const rk=requestKey(),refreshBody={sessionId:creds.sessionId,refresh:creds.refresh};const rotated=await local('POST','/v1/auth/refresh',refreshBody,{'idempotency-key':rk});assert.equal(rotated.status,200);const next=rotated.data.data;assert.equal(next.refreshExpires,creds.refreshExpires);assert.deepEqual((await local('POST','/v1/auth/refresh',refreshBody,{'idempotency-key':rk})).data,rotated.data);
 assert.equal((await local('GET','/v1/profile',undefined,authHeader(creds.access))).status,401);assert.equal((await local('GET','/v1/profile',undefined,authHeader(next.access))).status,200);
 assert.equal((await local('POST','/v1/devices/revoke',{deviceId:'foreign'},authHeader(next.access))).status,403);
 // Product denied user cannot reach desktop grant; upstream private account remains untouched.
 const bflow=browserCookies(await start(gen(),gen()));assert.equal((await consent(bflow,B.browser)).status,403);
 assert.deepEqual((await local('PATCH','/v1/profile',editBody,{...authHeader(next.access),'idempotency-key':editKey})).data,edit.data,'receipt survives rotation on same active session');
 const revKey=requestKey(),revBody={deviceId:'http-fixture'},rev=await local('POST','/v1/sessions/revoke',revBody,{...authHeader(next.access),'idempotency-key':revKey});assert.equal(rev.status,200);assert.deepEqual((await local('POST','/v1/sessions/revoke',revBody,{...authHeader(next.access),'idempotency-key':revKey})).data,rev.data);
 assert.equal((await local('GET','/v1/profile',undefined,authHeader(next.access))).status,401);
 const P=await account('pilot-p',true);sql("INSERT INTO public.ravdic_profiles(user_id,display_name) VALUES("+quote(P.id)+",'Pilot fixture')");
 sql("INSERT INTO "+ns+".profile_plan_assignments(subject_id,plan_key,enabled,active_from) VALUES("+quote(P.id)+",'free',true,statement_timestamp()-interval '1 second')");
 const notPilot=browserCookies(await start(gen(),gen()));assert.equal((await consent(notPilot,P.browser)).status,403,'product access alone must not grant an unapproved pilot');
 sql("INSERT INTO "+ns+".pilot_subjects(subject_id,enabled,allowed_until) VALUES("+quote(P.id)+",true,statement_timestamp()+interval '1 hour')");
 const pv=gen(),ps=gen(),pf=browserCookies(await start(pv,ps)),pa=await consent(pf,P.browser);assert.equal(pa.status,200);const pcb=new URL(pa.data.data.redirectUri);
 const px=await local('POST','/v1/auth/exchange',{clientId:'evoai-desktop',code:pcb.searchParams.get('code'),verifier:pv,redirectUri:uri});assert.equal(px.status,200);const pc=px.data.data;
 assert.equal((await local('POST','/v1/devices',{deviceId:'pilot-device',name:'Pilot fixture',platform:'windows',version:'1'},authHeader(pc.access))).status,200);
 assert.equal((await local('GET','/v1/profile',undefined,authHeader(pc.access))).status,200);
 sql("UPDATE "+ns+".pilot_subjects SET enabled=false WHERE subject_id="+quote(P.id));
 assert.equal((await local('GET','/v1/profile',undefined,authHeader(pc.access))).status,401);
 sql("UPDATE "+ns+".pilot_subjects SET enabled=true WHERE subject_id="+quote(P.id));
 assert.equal((await local('GET','/v1/profile',undefined,authHeader(pc.access))).status,401,'regrant must not revive old session');
 console.log('PILOT_WITH_LOCAL_LOGIN_ASSETS_PASS');
 console.log('DEPLOYABLE_ACCOUNT_SERVICE_REAL_AUTH_PROXY_RATE_PASS');
}finally{await new Promise(resolve=>srv.close(resolve));await pool.end();}
