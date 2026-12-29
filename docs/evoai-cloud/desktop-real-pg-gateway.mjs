// Disposable integration rehearsal. No production host, no real account, no network callback is followed.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash,createHmac,createCipheriv,createDecipheriv} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {createAccountBoundary} from './account-http-boundary.mjs';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
import pg from 'pg';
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
const route=createAccountBoundary({enabled:true,backend});
const tokenRe=/^[A-Za-z0-9_-]{43}$/,fields=['client_id','response_type','redirect_uri','state','method','code_challenge_method','code_challenge'];
const callback=v=>typeof v==='string'&&/^http:\/\/127[.]0[.]0[.]1:[1-9][0-9]{0,4}\/callback$/.test(v)&&Number(v.split(':')[2].split('/')[0])>=1024&&Number(v.split(':')[2].split('/')[0])<=65535;
const expiredCookie='; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax';
const cookieSuffix='; Max-Age=480; Path=/; Secure; HttpOnly; SameSite=Lax';
const names=['__Host-ravdic-flow','__Host-ravdic-csrf'];
function cookies(req){const values={};for(const part of(req.headers.cookie??'').split(';')){const [key,val]=part.trim().split('=');if(names.includes(key)){if(Object.hasOwn(values,key))return null;values[key]=val;}}return names.every(k=>tokenRe.test(values[k]??''))?values:null;}
function send(res,status,headers={},body=''){res.writeHead(status,{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff',...headers});res.end(body);}
let base;
const srv=createServer(async(req,res)=>{try{
 const u=new URL(req.url,base);if(u.origin!==base||req.headers.host!==new URL(base).host)return send(res,400);
 if(req.method==='GET'&&u.pathname==='/authorize'){
  if([...u.searchParams.keys()].length!==fields.length||!fields.every(k=>u.searchParams.getAll(k).length===1))return send(res,400);
  const x=Object.fromEntries(u.searchParams);
  if(x.client_id!=='evoai-desktop'||x.response_type!=='code'||!callback(x.redirect_uri)||!tokenRe.test(x.state)||!tokenRe.test(x.code_challenge)||x.code_challenge_method!=='S256'||!['site','register','email','recover','telegram'].includes(x.method))return send(res,400);
  const pending=await runtime.beginBrowser({redirectUri:x.redirect_uri,state:x.state,challenge:x.code_challenge,method:x.method});if(!pending)return send(res,503);const {nonce,csrf}=pending;
  return send(res,302,{location:'/consent','set-cookie':[names[0]+'='+nonce+cookieSuffix,names[1]+'='+csrf+cookieSuffix]});
 }
 if(req.method==='POST'&&u.pathname==='/consent'){
  if(u.search||req.headers.origin!==base||req.headers['content-type']!=='application/json')return send(res,403);
  const c=cookies(req),m=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(req.headers.authorization??'');if(!c||!m||m[1].length>8192)return send(res,401);
  let length=0,parts=[];for await(const chunk of req){length+=chunk.length;if(length>4096)return send(res,400);parts.push(chunk);}let b;try{b=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{return send(res,400);}
  if(!b||Object.getPrototypeOf(b)!==Object.prototype||Object.keys(b).length!==2||!['approve','deny'].includes(b.decision)||!tokenRe.test(b.csrf)||b.csrf!==c[names[1]])return send(res,403);
  const proof=await verifyBrowser(m[1]);if(!proof)return send(res,401);const x=await runtime.finishBrowser({nonce:c[names[0]],csrf:b.csrf,proof,approve:b.decision==='approve'});
  if(!x||x.state!=='authorized')return send(res,403);
  const cb=new URL(x.redirectUri);cb.searchParams.set('code',x.code);cb.searchParams.set('state',x.callbackState);
  return send(res,302,{location:cb.toString(),'set-cookie':names.map(k=>k+'='+expiredCookie)});
 }
 const init={method:req.method,headers:req.headers};if(!['GET','HEAD'].includes(req.method)){init.body=Readable.toWeb(req);init.duplex='half';}
 const response=await route(new Request(u,init));const bytes=Buffer.from(await response.arrayBuffer());return send(res,response.status,Object.fromEntries(response.headers),bytes);
}catch{return send(res,503);}});
await new Promise((resolve,reject)=>{srv.once('error',reject);srv.listen(0,'127.0.0.1',resolve);});base='http://127.0.0.1:'+srv.address().port;
const requestKey=()=> 'k'+gen();
const local=async(method,path,body,headers={})=>{const r=await fetch(base+path,{method,headers:{'x-ravdic-version':'1',...(body===undefined?{}:{'content-type':'application/json','idempotency-key':requestKey()}),...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:r.status,location:r.headers.get('location'),headers:r.headers,data:await r.json().catch(()=>({}))};};
const uri='http://127.0.0.1:49157/callback';
async function start(v,s,redirect=uri){return local('GET','/authorize?'+new URLSearchParams({client_id:'evoai-desktop',response_type:'code',redirect_uri:redirect,state:s,method:'site',code_challenge_method:'S256',code_challenge:challenge(v)}));}
function browserCookies(r){const arr=r.headers.getSetCookie();assert.equal(arr.length,2);for(const h of arr){assert.match(h,/Secure; HttpOnly; SameSite=Lax/);}const cookie=arr.map(h=>h.split(';')[0]).join('; ');const csrf=arr.find(x=>x.startsWith(names[1]+'=')).split(';')[0].split('=')[1];return{cookie,csrf};}
async function consent(flow,browser,origin=base,csrf=flow.csrf){return local('POST','/consent',{decision:'approve',csrf},{cookie:flow.cookie,authorization:'Bearer '+browser,origin});}
const authHeader=a=>({authorization:'Bearer '+a});
try{
 assert.equal((await local('GET','/v1/health')).status,200);
 assert.equal((await start(gen(),gen(),'https://not-approved.invalid/callback')).status,400);
 let v=gen(),state=gen(),startR=await start(v,state);assert.equal(startR.status,302);assert.equal(startR.location,'/consent');let flow=browserCookies(startR);
 assert.equal((await consent(flow,upgraded,'https://not-approved.invalid')).status,403);assert.equal((await consent(flow,upgraded,base,gen())).status,403);
 let accepted=await consent(flow,upgraded);assert.equal(accepted.status,302);let cb=new URL(accepted.location);assert.equal(cb.origin+cb.pathname,uri);assert.equal(cb.searchParams.get('state'),state);assert.deepEqual([...cb.searchParams.keys()],['code','state']);assert.ok(!accepted.location.includes(upgraded));assert.equal((await consent(flow,upgraded)).status,403);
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
 const enp='ravdic_evoai_entitlement_private',readE=a=>JSON.parse(sql("SELECT "+enp+".read_entitlements("+quote(a)+")")),readS=a=>JSON.parse(sql("SELECT "+enp+".read_subscription("+quote(a)+")")),has=(a,k)=>sql("SELECT "+enp+".has_feature("+[a,k].map(quote).join(',')+")");
 assert.equal(readE(next.access).status,503);assert.equal(has(next.access,'fixture-chat'),'f');
 const free=randomUUID(),plus=randomUUID(),grant1=randomUUID(),grant2=randomUUID(),grant3=randomUUID();
 sql("UPDATE "+enp+".control SET mode='fixture'");
 assert.deepEqual(readS(next.access).data,{plan:'none',status:'none',until:null});assert.deepEqual(readE(next.access).data.features,[]);
 sql("INSERT INTO "+enp+".plan_policies(policy_id,plan_key,effective_from) VALUES("+quote(free)+",'free',statement_timestamp()-interval '1 second'),("+quote(plus)+",'plus',statement_timestamp()-interval '1 second')");
 sql("INSERT INTO "+enp+".plan_features(policy_id,feature_key) VALUES("+quote(free)+",'fixture-chat'),("+quote(plus)+",'fixture-memory')");
 sql("UPDATE "+enp+".plan_policies SET published=true");
 sql("UPDATE "+ns+".profile_plan_assignments SET policy_id="+quote(free)+",plan_key='free' WHERE subject_id="+quote(A.id));
 const grant=(id,feature,source,policy)=>sql("INSERT INTO "+enp+".grants(entitlement_id,subject_id,feature_key,source,source_ref,policy_id,active_from) VALUES("+[id,A.id,feature,source,'synthetic'].map(quote).join(',')+","+(policy?quote(policy):'NULL')+",statement_timestamp()-interval '1 second')");
 grant(grant1,'fixture-chat','subscription',free);grant(grant2,'fixture-special','individual',null);grant(grant3,'fixture-memory','subscription',plus);
 const ss=readS(next.access);assert.equal(ss.data.status,'active');assert.equal(ss.data.plan,'free');
 const before=readE(next.access).data;assert.deepEqual(before.features,['fixture-chat','fixture-special']);assert.equal(has(next.access,'fixture-memory'),'f');assert.equal(has(next.access,'fixture-chat'),'t');assert.ok(Number.isSafeInteger(before.until));assert.equal(before.plans.length,2);
 sql("UPDATE "+enp+".grants SET revoked_at=statement_timestamp() WHERE entitlement_id="+quote(grant2));
 const after=readE(next.access).data;assert.deepEqual(after.features,['fixture-chat']);assert.ok(after.revision>before.revision);
 sql("UPDATE "+ns+".profile_plan_assignments SET policy_id="+quote(plus)+",plan_key='plus' WHERE subject_id="+quote(A.id));
 assert.deepEqual(readE(next.access).data.features,['fixture-memory']);assert.equal(has(next.access,'fixture-chat'),'f');assert.equal(readS(next.access).data.plan,'plus');
 sql("UPDATE "+ns+".profile_plan_assignments SET cancelled_at=statement_timestamp() WHERE subject_id="+quote(A.id));
 assert.equal(readS(next.access).data.status,'cancelled');assert.deepEqual(readE(next.access).data.features,[]);
 assert.equal(sql("SELECT has_function_privilege('ravdic_evoai_gateway','"+enp+".read_entitlements(text)','EXECUTE')"),'f');
 // Re-enable explicit synthetic fixture policy for the catalog. No actual provider model or pricing.
 sql("UPDATE "+ns+".profile_plan_assignments SET cancelled_at=NULL WHERE subject_id="+quote(A.id));
 const proxy='ravdic_evoai_proxy_private',models=()=>JSON.parse(sql("SELECT "+proxy+".read_models("+quote(next.access)+")"));
 const prep=(k,b)=>JSON.parse(sql("SELECT "+proxy+".prepare_fixture("+[next.access,k].map(quote).join(',')+","+quote(JSON.stringify(b))+"::jsonb)"));
 assert.equal(models().status,503);
 sql("UPDATE "+proxy+".control SET mode='fixture'");
 assert.deepEqual(models().data.items,[]);
 const serviceId=randomUUID();sql("INSERT INTO public.ravdic_billing_services(service_id,product_key,service_key,provider_key,model_key,is_enabled) VALUES("+[serviceId,'evoai','fixture-model','fixture-only','fixture/model'].map(quote).join(',')+",true)");
 sql("INSERT INTO "+proxy+".bindings VALUES('fixture/model',"+quote(serviceId)+",'fixture-memory',true,50)");
 assert.deepEqual(models().data.items,[]);
 sql("UPDATE public.ravdic_currencies SET is_enabled=true,spending_enabled=true WHERE currency_code='RUB'");
 sql("INSERT INTO public.ravdic_service_prices VALUES("+quote(serviceId)+",'RUB','synthetic',statement_timestamp()-interval '1 second')");
 assert.deepEqual(models().data.items,[{model:'fixture/model',feature:'fixture-memory',kinds:['text']}]);
 const msg={model:'fixture/model',kind:'text',owner:'robot',product:'evoai',messages:[{role:'user',content:'synthetic-message'}],attachments:[]},pk=requestKey();
 assert.equal(prep(pk,msg).status,403,'missing wallet');sql("INSERT INTO public.ravdic_wallets(user_id,currency_code,balance_minor,reserved_minor) VALUES("+quote(A.id)+",'RUB',49,0)");
 assert.equal(prep(pk,msg).status,403,'insufficient wallet');sql("UPDATE public.ravdic_wallets SET balance_minor=100 WHERE user_id="+quote(A.id));
 const prepared=prep(pk,msg);assert.equal(prepared.status,200);assert.equal(prepared.state,'prepared');assert.deepEqual(prep(pk,msg),prepared);assert.equal(prep(pk,{...msg,owner:'waifu'}).status,409);
 assert.equal(prep(requestKey(),{...msg,messages:[{role:'user',content:'real data not allowed'}]}).status,400);
 const pid=prepared.requestId,finance=randomUUID(),hold=randomUUID();
 const bind=(a,b)=>sql("SELECT "+proxy+".bind_reserved_fixture("+[a,b].map(quote).join(',')+")"),claim=a=>sql("SELECT "+proxy+".claim_dispatch_fixture("+quote(a)+")");
 assert.equal(bind(pid,finance),'f');assert.equal(claim(pid),'f');
 sql("INSERT INTO public.ravdic_usage_requests VALUES("+[finance,A.id,serviceId,'RUB'].map(quote).join(',')+")");
 sql("INSERT INTO public.ravdic_wallet_holds VALUES("+[hold,A.id,'RUB','evoai','active'].map(quote).join(',')+",statement_timestamp()+interval '10 minutes',50)");
 sql("INSERT INTO public.ravdic_usage_reservations VALUES("+[finance,hold].map(quote).join(',')+")");
 assert.equal(bind(pid,finance),'t');assert.equal(claim(pid),'f');sql("INSERT INTO public.ravdic_usage_executions(request_id) VALUES("+quote(finance)+")");
 assert.equal(claim(pid),'t');assert.equal(claim(pid),'f');assert.equal(sql("SELECT "+proxy+".mark_ambiguous_fixture("+quote(pid)+")"),'t');assert.equal(claim(pid),'f');
 assert.equal(prep(pk,msg).state,'ambiguous');assert.equal(sql("SELECT balance_minor FROM public.ravdic_wallets WHERE user_id="+quote(A.id)),'100');
 assert.equal(sql("SELECT has_function_privilege('ravdic_evoai_gateway','"+proxy+".claim_dispatch_fixture(uuid)','EXECUTE')"),'f');
 console.log('MODEL_CATALOG_AND_NO_PROVIDER_PROXY_DISPATCH_GATE_FIXTURE_PASS');
 console.log('EXPLICIT_PLAN_POLICY_ENTITLEMENT_REVOCATION_NO_CHARGES_PASS');
 const revKey=requestKey(),revBody={deviceId:'http-fixture'},rev=await local('POST','/v1/sessions/revoke',revBody,{...authHeader(next.access),'idempotency-key':revKey});assert.equal(rev.status,200);assert.deepEqual((await local('POST','/v1/sessions/revoke',revBody,{...authHeader(next.access),'idempotency-key':revKey})).data,rev.data);
 assert.equal((await local('GET','/v1/profile',undefined,authHeader(next.access))).status,401);
 console.log('REAL_HTTP_PARAMETERIZED_PRIVATE_GATEWAY_ROLE_PASS');
}finally{await new Promise(resolve=>srv.close(resolve));await pool.end();}
