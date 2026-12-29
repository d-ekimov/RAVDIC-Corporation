// Disposable integration rehearsal. No production host, no real account, no network callback is followed.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash,createHmac} from 'node:crypto';
import {execFileSync} from 'node:child_process';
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
const A=await account('a',true),B=await account('b',false);
const fixed='https://gateway.fixture.invalid/oauth/callback';
const registration=await request('/admin/oauth/clients',{method:'POST',token:service,body:{client_name:'Synthetic confidential gateway',redirect_uris:[fixed],client_type:'confidential',token_endpoint_auth_method:'client_secret_post'}});
status(registration,[200,201],'confidential registration');const client=registration.body.client_id??registration.body.id,secret=registration.body.client_secret;assert.ok(uidRe.test(client));assert.ok(typeof secret==='string'&&secret.length>=16);
sql("UPDATE "+ns+".control SET mode='pilot',upstream_client_id="+quote(client));
async function authorize(browser){const verifier=gen(),state=gen();
 const params=new URLSearchParams({client_id:client,redirect_uri:fixed,response_type:'code',scope:'profile email',state,code_challenge:challenge(verifier),code_challenge_method:'S256'});
 const start=await request('/oauth/authorize?'+params);status(start,[302,303],'authorization start');const consent=new URL(start.location),aid=consent.searchParams.get('authorization_id');assert.ok(aid&&aidRe.test(aid),'authorization request id');assert.ok(['127.0.0.1','localhost'].includes(consent.hostname));const origin=consent.origin;
 const details=await request('/oauth/authorizations/'+aid,{token:browser,origin});status(details,[200],'consent details');let target=details.body.redirect_url;
 if(!target){assert.equal(details.body.client.id,client);assert.equal(details.body.user.id,claims(browser).sub);const accepted=await request('/oauth/authorizations/'+aid+'/consent',{method:'POST',token:browser,origin,body:{action:'approve'}});status(accepted,[200],'consent');target=accepted.body.redirect_url;}
 const back=new URL(target);assert.equal(back.origin+back.pathname,fixed);assert.equal(back.searchParams.get('state'),state);assert.equal(back.searchParams.has('access_token'),false);assert.equal(back.searchParams.has('refresh_token'),false);const code=back.searchParams.get('code');assert.ok(code);
 const token=await request('/oauth/token',{method:'POST',form:true,body:{client_id:client,client_secret:secret,grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:fixed}});status(token,[200],'confidential exchange');const bearer=token.body.access_token,refresh=token.body.refresh_token;assert.ok(bearer&&refresh);const c=claims(bearer);assert.equal(c.sub,claims(browser).sub);assert.equal(c.client_id,client);assert.ok(uidRe.test(c.session_id));
 const current=await request('/user',{token:bearer});status(current,[200],'upstream verifies bearer');assert.equal(current.body.id,c.sub);
 return {bearer,refresh,session:c.session_id,subject:c.sub,aal:c.aal};
}
const upstreamA=await authorize(A.browser),upstreamB=await authorize(B.browser);
function grant(upstream,code,v,uri){return sql("SELECT "+ns+".issue_grant("+h(code)+","+[upstream.subject,upstream.session,client,uri,challenge(v)].map(quote).join(',')+",statement_timestamp()+interval '60 seconds')");}
const code=gen(),verifier=gen(),state=gen(),uri='http://127.0.0.1:49157/callback',appId=randomUUID(),access=gen(),refresh=gen();
assert.equal(grant(upstreamB,gen(),gen(),uri),'f');assert.equal(grant(upstreamA,code,verifier,uri),'t');
const redirect=new URL(uri);redirect.searchParams.set('code',code);redirect.searchParams.set('state',state);assert.deepEqual([...redirect.searchParams.keys()],['code','state']);assert.ok(!redirect.toString().includes(upstreamA.bearer));assert.ok(!redirect.toString().includes(upstreamA.refresh));assert.ok(!redirect.toString().includes(secret));
function exchange(c,v,redirect,id,a,r){return sql("SELECT subject_id||':'||session_id FROM "+ns+".exchange_for_session("+[c,v,redirect,client,id].map(quote).join(',')+","+h(a)+","+h(r)+",statement_timestamp()+interval '10 minutes',statement_timestamp()+interval '1 day')");}
function authenticate(a){return sql("SELECT subject_id||':'||session_id FROM "+ns+".authenticate_access("+quote(a)+")");}
assert.equal(exchange(code,gen(),uri,appId,access,refresh),'');assert.equal(exchange(code,verifier,uri,appId,access,refresh),A.id+':'+appId);assert.equal(exchange(code,verifier,uri,randomUUID(),gen(),gen()),'');
assert.equal(authenticate(access),A.id+':'+appId);assert.equal(authenticate(upstreamA.bearer),'');assert.equal(authenticate(refresh),'');
const rejected=await request('/user',{token:access});assert.ok(rejected.status>=400,'opaque desktop token accepted as auth bearer');
const access2=gen(),refresh2=gen();
assert.equal(sql("SELECT subject_id||':'||session_id FROM "+ns+".rotate_session("+[appId,refresh].map(quote).join(',')+","+h(access2)+","+h(refresh2)+",statement_timestamp()+interval '10 minutes')"),A.id+':'+appId);
assert.equal(authenticate(access),'');assert.equal(authenticate(access2),A.id+':'+appId);
const revoked=await request('/user/oauth/grants?client_id='+encodeURIComponent(client),{token:A.browser,method:'DELETE'});status(revoked,[200,204],'upstream grant revocation');
assert.equal(authenticate(access2),'','upstream revocation must immediately block app session');
console.log('CONFIDENTIAL_IDP_DESKTOP_OPAQUE_ROUNDTRIP_PASS');
// MFA feasibility: official upstream may not preserve AAL2 on OAuth client sessions.
// Do not downgrade. An aal1 OAuth session for a verified-factor user must be denied.
function b32(s){let value=0,bits=0;const out=[];for(const c of s.toUpperCase().replace(/=+$/,'')){const n='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);if(n<0)throw Error('fixture TOTP');value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}return Buffer.from(out);}
function totp(s){const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const mac=createHmac('sha1',b32(s)).update(msg).digest(),off=mac[mac.length-1]&15;return String((mac.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
const M=await account('mfa',true);const en=await request('/factors',{method:'POST',token:M.browser,body:{factor_type:'totp',friendly_name:'Synthetic factor'}});status(en,[200,201],'MFA enrollment');const fid=en.body.id;assert.ok(uidRe.test(fid));
const ch=await request('/factors/'+fid+'/challenge',{method:'POST',token:M.browser,body:{}});status(ch,[200],'MFA challenge');
const ve=await request('/factors/'+fid+'/verify',{method:'POST',token:M.browser,body:{challenge_id:ch.body.id,code:totp(en.body.totp.secret)}});status(ve,[200],'MFA verify');const mBrowser=ve.body.access_token;assert.equal(claims(mBrowser).aal,'aal2');
const mUp=await authorize(mBrowser);const mGrant=grant(mUp,gen(),gen(),uri);
assert.equal(mGrant,mUp.aal==='aal2'?'t':'f','MFA gateway must follow upstream assurance');
console.log('CONFIDENTIAL_PROVIDER_MFA_AAL='+mUp.aal+';GATE='+mGrant);
