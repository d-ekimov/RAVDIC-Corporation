// Actual disposable Supabase Auth + Mailpit. No production, external email or Google call.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash,createHmac} from 'node:crypto';
import pg from 'pg';
import {createProviderBff} from './provider-bff-runtime.mjs';
import {createBffBrowserBoundary} from './provider-bff-http.mjs';
import {createPgGatewayRuntime} from './gateway-pg-runtime.mjs';
import {createUpstreamFirstParty} from './upstream-first-party.mjs';
const base=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(base.protocol!=='http:'||!['127.0.0.1','localhost'].includes(base.hostname)||base.port!=='54321'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const auth=base.origin+'/auth/v1',callback='http://127.0.0.1:3000/evoai/auth/callback',mail='http://127.0.0.1:54324';
const transport=createUpstreamFirstParty({authBase:auth,publicKey:anon,callbackUrl:callback,localFixture:true});
async function post(path,body,key=anon,bearer=key){
 const r=await fetch(auth+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'});
 assert.ok(r.ok,'local Auth request failed status='+r.status+' path='+path.split('?')[0]);return r.json();
}
function b32(s){let value=0,bits=0;const out=[];for(const c of s.toUpperCase().replace(/=+$/,'')){const n='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);if(n<0)throw Error('fixture TOTP');value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}return Buffer.from(out);}
function totp(s){const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const mac=createHmac('sha1',b32(s)).update(msg).digest(),off=mac[mac.length-1]&15;return String((mac.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
const email='pkce-'+randomBytes(8).toString('hex')+'@example.test',password='Fixture-'+randomBytes(32).toString('base64url');
const user=await post('/admin/users',{email,password,email_confirm:true},service);
const old=await post('/token?grant_type=password',{email,password});
const enroll=await post('/factors',{factor_type:'totp',friendly_name:'Synthetic MFA'},anon,old.access_token);
const first=await post('/factors/'+enroll.id+'/challenge',{},anon,old.access_token);
await post('/factors/'+enroll.id+'/verify',{challenge_id:first.id,code:totp(enroll.totp.secret)},anon,old.access_token);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const seenMail=new Set();
async function getCode(flow){
 const u=new URL(flow.authorizationUrl),challenge=u.searchParams.get('code_challenge');assert.equal(u.origin,base.origin);assert.equal(u.searchParams.get('redirect_to'),callback);assert.match(challenge,/^[A-Za-z0-9_-]{43}$/);assert.equal(u.searchParams.get('code_challenge_method'),'s256');assert.equal(u.searchParams.get('prompt'),'select_account');assert.deepEqual(Object.keys(flow),['authorizationUrl']);
 await post('/otp?redirect_to='+encodeURIComponent(callback),{email,create_user:false,code_challenge:challenge,code_challenge_method:'s256'});
 let msg;
 for(let i=0;i<30;i++){
  const res=await fetch(mail+'/api/v1/messages');assert.ok(res.ok,'local Mailpit listing');
  const list=await res.json();msg=(list.messages??[]).find(m=>m.To?.some(t=>t.Address===email)&&!seenMail.has(m.ID));if(msg)break;await sleep(300);
 }
 assert.ok(msg,'local magiclink missing');seenMail.add(msg.ID);const res=await fetch(mail+'/api/v1/message/'+encodeURIComponent(msg.ID));assert.ok(res.ok);const message=await res.json();
 const content=String(message.HTML||message.Text||''),match=content.match(/https?:\/\/[^\s"<>]+\/auth\/v1\/verify\?[^\s"<>]+/);
 assert.ok(match,'local Auth link missing');
 const link=new URL(match[0].replaceAll('&amp;','&'));assert.equal(link.origin,base.origin);assert.equal(link.pathname,'/auth/v1/verify');
 const response=await fetch(link,{redirect:'manual'});assert.ok(response.status>=300&&response.status<400,'local verify redirect');const target=new URL(response.headers.get('location'));
 assert.equal(target.origin,new URL(callback).origin);assert.equal(target.pathname,new URL(callback).pathname);assert.equal(target.hash,'');assert.ok(target.searchParams.get('code'),'PKCE authorization code missing');
 return target.searchParams.get('code');
}
const admin=new pg.Pool({connectionString:db.toString(),max:3}),gen=()=>randomBytes(32).toString('base64url'),authorityKey=randomUUID(),ns='ravdic_desktop_grant_private';let gateway;
try{
 await admin.query("UPDATE "+ns+".control SET mode='pilot',authority_key=$1",[authorityKey]);
 await admin.query("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES($1,'evoai',true)",[user.id]);
 await admin.query("INSERT INTO "+ns+".pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[user.id]);
 const pwd=gen();await admin.query("CREATE ROLE gateway_bff_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT ravdic_evoai_gateway TO gateway_bff_login");
 const gwUrl=new URL(db.toString());gwUrl.username='gateway_bff_login';gwUrl.password=pwd;gateway=new pg.Pool({connectionString:gwUrl.toString(),max:4});
 const keyring=new Map([['local',randomBytes(32)]]),runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring,accessTtlMs:600000,refreshTtlMs:86400000,upstreamTransport:transport});
 const bff=createProviderBff({pool:gateway,authorityKey,activeKeyVersion:'local',keyring,transport,enabled:true});
 const v=gen(),uri='http://127.0.0.1:49157/callback',state=gen(),flow=await runtime.beginBrowser({redirectUri:uri,state,challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});assert.ok(flow);
 const origin=new URL(callback).origin,handler=createBffBrowserBoundary({enabled:true,origin,authBase:auth,bff,localFixture:true});
 const cookie='__Host-ravdic-flow='+flow.nonce+'; __Host-ravdic-csrf='+flow.csrf;
 async function call(path,method='GET',data=null,options={}){const headers={cookie:options.cookie??cookie,...(method==='POST'?{origin:options.origin??origin,'content-type':'application/json'}:{})};const response=await handler(new Request(origin+path,{method,headers,...(data===null?{}:{body:JSON.stringify(data)})}));let json=null;try{json=await response.json();}catch{}if(json)assert.equal(json.version,1);return{status:response.status,data:json?.data,location:response.headers.get('location'),cookies:response.headers.getSetCookie()};}
 assert.equal((await call('/evoai/auth/start','POST',{csrf:flow.csrf},{origin:'https://wrong.invalid'})).status,403);
 assert.equal((await call('/evoai/auth/start','POST',{csrf:gen()})).status,403);
 const start=await call('/evoai/auth/start','POST',{csrf:flow.csrf});assert.equal(start.status,200);assert.ok(start.data.authorizationUrl);assert.equal((await call('/evoai/auth/start','POST',{csrf:flow.csrf})).status,403);
 const code=await getCode(start.data);assert.equal((await call('/evoai/auth/callback?code='+code,'GET',null,{cookie:'__Host-ravdic-flow='+flow.nonce+'; __Host-ravdic-csrf='+gen()})).status,303);
 const back=await call('/evoai/auth/callback?code='+code);assert.equal(back.status,303);assert.equal(back.location,'/evoai/login');assert.equal(back.cookies.length,0);const repeated=await call('/evoai/auth/callback?code='+code);assert.equal(repeated.status,303);assert.equal(repeated.cookies.length,0);
 const mfaStatus=await call('/evoai/auth/status');assert.equal(mfaStatus.status,200);assert.equal(mfaStatus.data.state,'mfa');assert.ok(mfaStatus.data.factors.some(f=>f.id===enroll.id));assert.ok(!JSON.stringify(mfaStatus).includes(old.access_token));assert.deepEqual(Object.keys(mfaStatus.data).sort(),['accountHint','factors','state']);
 assert.equal((await call('/evoai/auth/mfa/challenge','POST',{csrf:flow.csrf,factorId:enroll.id})).status,200);assert.equal((await call('/evoai/auth/status')).data.state,'challenge');
 await sleep(31000);assert.equal((await call('/evoai/auth/mfa/verify','POST',{csrf:flow.csrf,code:totp(enroll.totp.secret)})).status,200);assert.equal((await call('/evoai/auth/status')).data.state,'ready');
 const approved=await call('/evoai/auth/consent','POST',{csrf:flow.csrf,decision:'approve'});assert.equal(approved.status,200);assert.equal(approved.cookies.length,2);const redirect=new URL(approved.data.redirectUri);assert.equal(redirect.origin+redirect.pathname,uri);assert.equal(redirect.searchParams.get('state'),state);assert.deepEqual([...redirect.searchParams.keys()],['code','state']);assert.ok(redirect.searchParams.get('code'));
 assert.equal((await call('/evoai/auth/consent','POST',{csrf:flow.csrf,decision:'approve'})).status,403);assert.equal((await call('/evoai/auth/status')).status,403);
 const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:redirect.searchParams.get('code'),verifier:v,redirectUri:uri},idempotencyKey:gen()});assert.equal(ex.status,200);assert.equal(ex.data.userId,user.id);
 const row=await admin.query("SELECT a.upstream_session_id,v.state,v.ciphertext IS NOT NULL AS encrypted,a.issued_aal FROM "+ns+".app_sessions a JOIN "+ns+".upstream_vault v ON v.upstream_session_id=a.upstream_session_id WHERE a.id=$1",[ex.data.sessionId]);assert.equal(row.rowCount,1);assert.equal(row.rows[0].issued_aal,'aal2');assert.equal(row.rows[0].encrypted,true);
 await admin.query("UPDATE "+ns+".app_sessions SET access_until=statement_timestamp()+interval '45 seconds',refresh_until=statement_timestamp()+interval '60 seconds',authority_until=statement_timestamp()+interval '60 seconds' WHERE id=$1",[ex.data.sessionId]);
 await admin.query("UPDATE "+ns+".upstream_vault SET authority_until=statement_timestamp()+interval '60 seconds' WHERE upstream_session_id=$1",[row.rows[0].upstream_session_id]);
 const renewed=await runtime.backend.refresh({body:{sessionId:ex.data.sessionId,refresh:ex.data.refresh},idempotencyKey:gen()});assert.equal(renewed.status,200);assert.ok(renewed.data.refreshExpires>Date.now()+60000);
 // Abandoned provider exchange is removed, never re-opened.
 const d=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(gen()).digest('base64url'),method:'site'});assert.ok(await bff.start(d));
 await admin.query("UPDATE "+ns+".provider_pending SET stage='exchanging',lease_hash=sha256(convert_to('fixture','UTF8')),lease_until=statement_timestamp()-interval '1 second' WHERE nonce_hash=sha256(convert_to($1,'UTF8'))",[d.nonce]);assert.equal(await bff.reap(),1);assert.ok(await bff.status(d)===null);

 // Actual local Auth password path; captcha marker is deliberately fixture-only,
 // actual production Supabase enforces Turnstile and receives the browser token.
 const passwordHandler=createBffBrowserBoundary({enabled:true,origin,authBase:auth,bff,localFixture:true,passwordEnabled:true});
 async function fresh(){const verifier=gen(),st=gen(),f=await runtime.beginBrowser({redirectUri:uri,state:st,challenge:createHash('sha256').update(verifier).digest('base64url'),method:'site'});assert.ok(f);return {...f,verifier,st};}
 async function pc(f,path,method='GET',data=null,options={}){const headers={cookie:'__Host-ravdic-flow='+f.nonce+'; __Host-ravdic-csrf='+f.csrf,...(method==='POST'?{origin:options.origin??origin,'content-type':'application/json'}:{})};const response=await (options.disabled?handler:passwordHandler)(new Request(origin+path,{method,headers,...(data===null?{}:{body:JSON.stringify(data)})}));const raw=await response.text();assert.ok(!raw.includes(password));assert.ok(!raw.includes('access_token'));assert.ok(!raw.includes('refresh_token'));return {status:response.status,data:raw?JSON.parse(raw).data:null};}
 const invalid=await fresh(),credentials=f=>({csrf:f.csrf,email,password,captchaToken:'LOCAL-FIXTURE-ONLY'});
 assert.equal((await pc(invalid,'/evoai/auth/password','POST',credentials(invalid),{disabled:true})).status,404);
 assert.equal((await pc(invalid,'/evoai/auth/password','POST',{...credentials(invalid),captchaToken:''})).status,400);
 assert.equal((await pc(invalid,'/evoai/auth/password','POST',{...credentials(invalid),csrf:gen()})).status,403);
 assert.equal((await pc(invalid,'/evoai/auth/password','POST',credentials(invalid),{origin:'https://outside.invalid'})).status,403);
 assert.equal((await pc(invalid,'/evoai/auth/password','POST',{...credentials(invalid),password:'Wrong-'+gen()})).status,403);
 assert.equal((await pc(invalid,'/evoai/auth/status')).status,403);
 const pf=await fresh(),attempts=await Promise.all([pc(pf,'/evoai/auth/password','POST',credentials(pf)),pc(pf,'/evoai/auth/password','POST',credentials(pf))]);
 assert.deepEqual(attempts.map(x=>x.status).sort(),[200,403]);
 assert.equal((await pc(pf,'/evoai/auth/status')).data.state,'mfa');
 assert.equal((await pc(pf,'/evoai/auth/mfa/challenge','POST',{csrf:pf.csrf,factorId:enroll.id})).status,200);
 await sleep(31000);
 assert.equal((await pc(pf,'/evoai/auth/mfa/verify','POST',{csrf:pf.csrf,code:totp(enroll.totp.secret)})).status,200);
 const pa=await pc(pf,'/evoai/auth/consent','POST',{csrf:pf.csrf,decision:'approve'});assert.equal(pa.status,200);const pr=new URL(pa.data.redirectUri);assert.equal(pr.searchParams.get('state'),pf.st);
 const px=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:pr.searchParams.get('code'),verifier:pf.verifier,redirectUri:uri},idempotencyKey:gen()});assert.equal(px.status,200);assert.equal(px.data.userId,user.id);
 const outsiderEmail='outside-'+gen()+'@example.test',outsiderPassword='Outside-'+gen();await post('/admin/users',{email:outsiderEmail,password:outsiderPassword,email_confirm:true},service);
 const of=await fresh();assert.equal((await pc(of,'/evoai/auth/password','POST',{csrf:of.csrf,email:outsiderEmail,password:outsiderPassword,captchaToken:'LOCAL-FIXTURE-ONLY'})).status,200);
 assert.equal((await pc(of,'/evoai/auth/consent','POST',{csrf:of.csrf,decision:'approve'})).status,403);
 console.log('ACTUAL_LOCAL_PASSWORD_BFF=PASS;CAPTCHA_INPUT_REQUIRED;CSRF;ONE_USE;MFA_AAL2;PKCE;OUTSIDER_DENIED');
 console.log('ACTUAL_BROWSER_BFF_HTTP_PKCE_MAILPIT=PASS;ONE_USE;MFA_AAL2;OPAQUE_CONSENT;RENEWAL;ABANDONED_FLOW_WIPED');
}finally{if(gateway)await gateway.end();await admin.end();}
