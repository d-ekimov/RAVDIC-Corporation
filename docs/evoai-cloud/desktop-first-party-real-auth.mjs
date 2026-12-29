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
function b32(s){let value=0,bits=0;const out=[];for(const c of s.toUpperCase().replace(/=+$/,'')){const n='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);if(n<0)throw Error('fixture TOTP');value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}return Buffer.from(out);}
function totp(s){const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const mac=createHmac('sha1',b32(s)).update(msg).digest(),off=mac[mac.length-1]&15;return String((mac.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
const A=await account('a',true),B=await account('b',false);
const client=randomUUID();
sql("UPDATE "+ns+".control SET mode='pilot',authority_key="+quote(client));
sql("INSERT INTO public.ravdic_profiles(user_id,display_name) VALUES("+quote(A.id)+",'Fixture A'),("+quote(B.id)+",'Fixture B')");
sql("INSERT INTO "+ns+".profile_plan_assignments(subject_id,plan_key,enabled,active_from) VALUES("+quote(A.id)+",'free',true,statement_timestamp()-interval '1 second')");
async function authority(browser){const verified=await request('/user',{token:browser});status(verified,[200],'actual browser bearer verification');const c=claims(browser);
 assert.equal(verified.body.id,c.sub);assert.ok(uidRe.test(c.sub)&&uidRe.test(c.session_id));assert.equal(c.role,'authenticated');assert.equal(c.client_id,undefined);
 return {bearer:browser,session:c.session_id,subject:c.sub,aal:c.aal};}
const oldA=await authority(A.browser);
const en=await request('/factors',{method:'POST',token:A.browser,body:{factor_type:'totp',friendly_name:'Synthetic factor'}});status(en,[200,201],'MFA enrollment');const fid=en.body.id;assert.ok(uidRe.test(fid));
const ch=await request('/factors/'+fid+'/challenge',{method:'POST',token:A.browser,body:{}});status(ch,[200],'MFA challenge');
const ve=await request('/factors/'+fid+'/verify',{method:'POST',token:A.browser,body:{challenge_id:ch.body.id,code:totp(en.body.totp.secret)}});status(ve,[200],'MFA verify');const upgraded=ve.body.access_token;assert.equal(claims(upgraded).aal,'aal2');
const upstreamA=await authority(upgraded),upstreamB=await authority(B.browser);
function begin(v,uri,state){const nonce=gen(),csrf=gen();const created=sql("SELECT "+ns+".begin_browser("+h(nonce)+","+h(csrf)+","+[client,uri,state,challenge(v),'site'].map(quote).join(',')+",statement_timestamp()+interval '8 minutes')");return {nonce,csrf,created};}
function finish(flow,upstream,code,csrf=flow.csrf){const result=sql("SELECT "+ns+".finish_browser("+[flow.nonce,csrf,client,upstream.subject,upstream.session,upstream.aal].map(quote).join(',')+","+h(code)+",true)");return result?JSON.parse(result):null;}
function grant(upstream,code,v,uri){const f=begin(v,uri,gen());assert.equal(f.created,'t');const r=finish(f,upstream,code);assert.equal(finish(f,upstream,code),null);return r?.state==='authorized'?'t':'f';}
const code=gen(),verifier=gen(),state=gen(),uri='http://127.0.0.1:49157/callback',appId=randomUUID(),access=gen(),refresh=gen();
assert.equal(grant(oldA,gen(),gen(),uri),'f','AAL1 browser must be denied after verified MFA');assert.equal(grant(upstreamB,gen(),gen(),uri),'f');const pending=begin(verifier,uri,state);assert.equal(pending.created,'t');assert.equal(finish(pending,upstreamA,code,gen()),null,'wrong CSRF must not authorize');
const consentResult=finish(pending,upstreamA,code);assert.deepEqual(consentResult,{state:'authorized',redirectUri:uri,callbackState:state});assert.equal(finish(pending,upstreamA,code),null,'browser transaction replay');
const invalid=begin(gen(),'https://not-approved.invalid/callback',gen());assert.equal(invalid.created,'f');
const redirect=new URL(consentResult.redirectUri);redirect.searchParams.set('code',code);redirect.searchParams.set('state',consentResult.callbackState);assert.deepEqual([...redirect.searchParams.keys()],['code','state']);assert.ok(!redirect.toString().includes(upstreamA.bearer));
function exchange(c,v,redirect,id,a,r){return sql("SELECT subject_id||':'||session_id FROM "+ns+".exchange_for_session("+[c,v,redirect,client,id].map(quote).join(',')+","+h(a)+","+h(r)+",statement_timestamp()+interval '10 minutes',statement_timestamp()+interval '1 day')");}
function authenticate(a){return sql("SELECT subject_id||':'||session_id FROM "+ns+".authenticate_access("+quote(a)+")");}
assert.equal(exchange(code,gen(),uri,appId,access,refresh),'');assert.equal(exchange(code,verifier,uri,appId,access,refresh),A.id+':'+appId);assert.equal(exchange(code,verifier,uri,randomUUID(),gen(),gen()),'');
assert.equal(authenticate(access),A.id+':'+appId);assert.equal(authenticate(upstreamA.bearer),'');assert.equal(authenticate(refresh),'');
const rejected=await request('/user',{token:access});assert.ok(rejected.status>=400,'opaque desktop token accepted as auth bearer');
const device=JSON.parse(sql("SELECT "+ns+".register_device("+[access,'first-party-test','Fixture','windows','fixture'].map(quote).join(',')+")"));assert.equal(device.deviceId,'first-party-test');assert.equal(device.trusted,false);
const profile=JSON.parse(sql("SELECT "+ns+".read_profile("+quote(access)+")"));assert.equal(profile.userId,A.id);assert.equal(profile.displayName,'Fixture A');assert.equal(profile.plan,'free');assert.equal(profile.verified,true);
const access2=gen(),refresh2=gen();
assert.equal(sql("SELECT subject_id||':'||session_id FROM "+ns+".rotate_session("+[appId,refresh].map(quote).join(',')+","+h(access2)+","+h(refresh2)+",statement_timestamp()+interval '10 minutes')"),A.id+':'+appId);
assert.equal(authenticate(access),'');assert.equal(authenticate(access2),A.id+':'+appId);
const revoked=await request('/logout?scope=local',{token:upgraded,method:'POST'});status(revoked,[200,204],'dedicated browser authority revocation');
assert.equal(authenticate(access2),'','upstream revocation must immediately block app session');
console.log('FIRST_PARTY_AAL2_BROWSER_CONSENT_DESKTOP_PROFILE_REAL_AUTH_PASS');
