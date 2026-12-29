// Disposable integration rehearsal. No production host, no real account, no network callback is followed.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash,createHmac,createCipheriv,createDecipheriv} from 'node:crypto';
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
async function account(label,allowed){const email='confidential-'+label+'@example.test',password='Fixture-'+gen();const created=await request('/admin/users',{method:'POST',token:service,body:{email,password,email_confirm:true}});status(created,[200,201],'synthetic user');const id=created.body.id;assert.ok(uidRe.test(id));sql("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES("+quote(id)+",'evoai',"+allowed+")");const logged=await request('/token?grant_type=password',{method:'POST',body:{email,password}});status(logged,[200],'ordinary login');assert.equal(claims(logged.body.access_token).sub,id);return{id,browser:logged.body.access_token,refresh:logged.body.refresh_token};}
function b32(s){let value=0,bits=0;const out=[];for(const c of s.toUpperCase().replace(/=+$/,'')){const n='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);if(n<0)throw Error('fixture TOTP');value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}return Buffer.from(out);}
function totp(s){const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const mac=createHmac('sha1',b32(s)).update(msg).digest(),off=mac[mac.length-1]&15;return String((mac.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
const A=await account('a',true),B=await account('b',false),C=await account('c',true);
const client=randomUUID();
sql("INSERT INTO "+ns+".pilot_subjects(subject_id,enabled,allowed_until) VALUES("+quote(A.id)+",true,statement_timestamp()+interval '1 day'),("+quote(C.id)+",true,statement_timestamp()+interval '1 day')");
sql("UPDATE "+ns+".control SET mode='pilot',authority_key="+quote(client));
sql("INSERT INTO public.ravdic_profiles(user_id,display_name) VALUES("+quote(A.id)+",'Fixture A'),("+quote(B.id)+",'Fixture B')");
sql("INSERT INTO "+ns+".profile_plan_assignments(subject_id,plan_key,enabled,active_from) VALUES("+quote(A.id)+",'free',true,statement_timestamp()-interval '1 second')");
async function authority(browser){const verified=await request('/user',{token:browser});status(verified,[200],'actual browser bearer verification');const c=claims(browser);
 assert.equal(verified.body.id,c.sub);assert.ok(uidRe.test(c.sub)&&uidRe.test(c.session_id));assert.equal(c.role,'authenticated');assert.equal(c.client_id,undefined);
 return {bearer:browser,session:c.session_id,subject:c.sub,aal:c.aal,exp:c.exp};}
const oldA=await authority(A.browser);
const en=await request('/factors',{method:'POST',token:A.browser,body:{factor_type:'totp',friendly_name:'Synthetic factor'}});status(en,[200,201],'MFA enrollment');const fid=en.body.id;assert.ok(uidRe.test(fid));
const ch=await request('/factors/'+fid+'/challenge',{method:'POST',token:A.browser,body:{}});status(ch,[200],'MFA challenge');
const ve=await request('/factors/'+fid+'/verify',{method:'POST',token:A.browser,body:{challenge_id:ch.body.id,code:totp(en.body.totp.secret)}});status(ve,[200],'MFA verify');const upgraded=ve.body.access_token;assert.equal(claims(upgraded).aal,'aal2');
const upstreamA=await authority(upgraded),upstreamB=await authority(B.browser);
const renewalKey=randomBytes(32),renewalVersion='fixture-renewal',shortExp=Math.min(upstreamA.exp,Math.floor(Date.now()/1000)+60);
function sealUpstream(token,session){const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',renewalKey,nonce);c.setAAD(Buffer.from('upstream:'+session));const body=Buffer.concat([c.update(token,'utf8'),c.final()]);return Buffer.concat([nonce,c.getAuthTag(),body]).toString('hex');}
function openUpstream(enc,session){const b=Buffer.from(enc,'hex'),c=createDecipheriv('aes-256-gcm',renewalKey,b.subarray(0,12));c.setAAD(Buffer.from('upstream:'+session));c.setAuthTag(b.subarray(12,28));return Buffer.concat([c.update(b.subarray(28)),c.final()]).toString('utf8');}
const hhex=x=>"decode("+quote(x)+",'hex')";
assert.ok(ve.body.refresh_token);
function begin(v,uri,state){const nonce=gen(),csrf=gen();const created=sql("SELECT "+ns+".begin_browser("+h(nonce)+","+h(csrf)+","+[client,uri,state,challenge(v),'site'].map(quote).join(',')+",statement_timestamp()+interval '8 minutes')");return {nonce,csrf,created};}
function finish(flow,upstream,code,csrf=flow.csrf){const result=sql("SELECT "+ns+".finish_browser("+[flow.nonce,csrf,client,upstream.subject,upstream.session,upstream.aal].map(quote).join(',')+",to_timestamp("+(upstream.subject===A.id?shortExp:upstream.exp)+"),"+h(code)+",true)");return result?JSON.parse(result):null;}
function grant(upstream,code,v,uri){const f=begin(v,uri,gen());assert.equal(f.created,'t');const r=finish(f,upstream,code);assert.equal(finish(f,upstream,code),null);return r?.state==='authorized'?'t':'f';}
const code=gen(),verifier=gen(),state=gen(),uri='http://127.0.0.1:49157/callback',appId=randomUUID(),access=gen(),refresh=gen();
assert.equal(grant(oldA,gen(),gen(),uri),'f','AAL1 browser must be denied after verified MFA');assert.equal(grant(upstreamB,gen(),gen(),uri),'f');const pending=begin(verifier,uri,state);assert.equal(pending.created,'t');assert.equal(finish(pending,upstreamA,code,gen()),null,'wrong CSRF must not authorize');
const consentResult=JSON.parse(sql("SELECT "+ns+".finish_browser_upstream_review("+[pending.nonce,pending.csrf,client,upstreamA.subject,upstreamA.session,upstreamA.aal].map(quote).join(',')+",to_timestamp("+shortExp+"),"+h(code)+","+quote(renewalVersion)+","+hhex(sealUpstream(ve.body.refresh_token,upstreamA.session))+")"));assert.deepEqual(consentResult,{state:'authorized',redirectUri:uri,callbackState:state});assert.equal(finish(pending,upstreamA,code),null,'browser transaction replay');
const invalid=begin(gen(),'https://not-approved.invalid/callback',gen());assert.equal(invalid.created,'f');
const redirect=new URL(consentResult.redirectUri);redirect.searchParams.set('code',code);redirect.searchParams.set('state',consentResult.callbackState);assert.deepEqual([...redirect.searchParams.keys()],['code','state']);assert.ok(!redirect.toString().includes(upstreamA.bearer));
// Fixture-only ephemeral key; hosted gateway must use independently managed versioned KEK.
const key=randomBytes(32),keyVersion='fixture-v1';
function fingerprint(operation,request){return hash(JSON.stringify([operation,request]));}
function encrypted(operation,idempotency,req,id,a,r){const nonce=randomBytes(12),aad=Buffer.from(JSON.stringify([operation,hash(idempotency),req,id,keyVersion]));const c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(aad);const ct=Buffer.concat([c.update(JSON.stringify({access:a,refresh:r}),'utf8'),c.final()]);return Buffer.concat([nonce,c.getAuthTag(),ct]).toString('hex');}
function decode(operation,idempotency,req,receipt){const raw=Buffer.from(receipt.ciphertext,'hex'),aad=Buffer.from(JSON.stringify([operation,hash(idempotency),req,receipt.sessionId,receipt.keyVersion]));const c=createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));c.setAAD(aad);c.setAuthTag(raw.subarray(12,28));return JSON.parse(Buffer.concat([c.update(raw.subarray(28)),c.final()]).toString());}
const hex=x=>"decode("+quote(x)+",'hex')";
function exchange(c,v,redirect,id,a,r,ik,req){const cipher=encrypted('exchange',ik,req,id,a,r);return JSON.parse(sql("SELECT "+ns+".exchange_idempotent("+[h(ik),hex(req),quote(keyVersion),hex(cipher),...[c,v,redirect,client,id].map(quote),h(a),h(r),"statement_timestamp()+interval '10 minutes'","statement_timestamp()+interval '1 day'"].join(',')+")"));}
function rotate(id,r,a2,r2,ik,req){const cipher=encrypted('refresh',ik,req,id,a2,r2);return JSON.parse(sql("SELECT "+ns+".refresh_idempotent("+[h(ik),hex(req),quote(keyVersion),hex(cipher),quote(id),quote(r),h(a2),h(r2),"statement_timestamp()+interval '10 minutes'"].join(',')+")"));}

function authenticate(a){return sql("SELECT subject_id||':'||session_id FROM "+ns+".authenticate_access("+quote(a)+")");}
const ik=gen(),req=fingerprint('exchange',[code,verifier,uri]);assert.equal(exchange(code,gen(),uri,appId,access,refresh,gen(),fingerprint('exchange',[code,'wrong',uri])).state,'denied');
const ex=exchange(code,verifier,uri,appId,access,refresh,ik,req);assert.equal(ex.state,'ready');assert.equal(ex.userId,A.id);assert.equal(ex.sessionId,appId);assert.ok(ex.refreshExpires<=shortExp*1000);assert.deepEqual(decode('exchange',ik,req,ex),{access,refresh});
const replay=exchange(code,verifier,uri,randomUUID(),gen(),gen(),ik,req);assert.deepEqual(replay,ex,'same proof and key must replay identical credentials');
assert.equal(exchange(code,verifier,uri,randomUUID(),gen(),gen(),ik,hash('different request')).state,'conflict');
assert.equal(exchange(code,verifier,uri,randomUUID(),gen(),gen(),gen(),req).state,'denied');
assert.equal(authenticate(access),A.id+':'+appId);assert.equal(authenticate(upstreamA.bearer),'');assert.equal(authenticate(refresh),'');
const rejected=await request('/user',{token:access});assert.ok(rejected.status>=400,'opaque desktop token accepted as auth bearer');
const device=JSON.parse(sql("SELECT "+ns+".register_device("+[access,'first-party-test','Fixture','windows','fixture'].map(quote).join(',')+")"));assert.equal(device.deviceId,'first-party-test');assert.equal(device.trusted,false);
const profile=JSON.parse(sql("SELECT "+ns+".read_profile("+quote(access)+")"));assert.equal(profile.userId,A.id);assert.equal(profile.displayName,'Fixture A');assert.equal(profile.plan,'free');assert.equal(profile.verified,true);
const access2=gen(),refresh2=gen();
const rk=gen(),rr=fingerprint('refresh',[appId,refresh]);const rot=rotate(appId,refresh,access2,refresh2,rk,rr);assert.equal(rot.state,'ready');assert.deepEqual(decode('refresh',rk,rr,rot),{access:access2,refresh:refresh2});assert.deepEqual(rotate(appId,refresh,gen(),gen(),rk,rr),rot);
assert.equal(rotate(appId,refresh,gen(),gen(),gen(),rr).state,'denied');assert.equal(exchange(code,verifier,uri,randomUUID(),gen(),gen(),ik,req).state,'expired');
assert.equal(authenticate(access),'');assert.equal(authenticate(access2),A.id+':'+appId);
const lease=gen();
function claimRenewal(id,r,l){return JSON.parse(sql("SELECT "+ns+".claim_upstream_renewal("+[id,r].map(quote).join(',')+","+h(l)+")"));}
const claim=claimRenewal(appId,refresh2,lease);assert.equal(claim.state,'claimed');assert.equal(claim.userId,A.id);assert.equal(claim.upstreamSessionId,upstreamA.session);
assert.equal(claimRenewal(appId,refresh2,gen()).state,'busy');
const pRefresh=openUpstream(claim.ciphertext,claim.upstreamSessionId);
const renewed=await request('/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:pRefresh}});status(renewed,[200],'real first-party upstream renewal');const proof=await authority(renewed.body.access_token);assert.equal(proof.subject,A.id);assert.equal(proof.session,upstreamA.session);assert.equal(proof.aal,'aal2');assert.ok(proof.exp>shortExp);
function commitRenewal(l){return sql("SELECT "+ns+".commit_upstream_renewal("+quote(appId)+","+h(l)+","+[proof.subject,proof.session,proof.aal].map(quote).join(',')+",to_timestamp("+proof.exp+"),"+quote(renewalVersion)+","+hhex(sealUpstream(renewed.body.refresh_token,proof.session))+")");}
assert.equal(commitRenewal(gen()),'f');assert.equal(commitRenewal(lease),'t');assert.equal(commitRenewal(lease),'f');
const a3=gen(),r3=gen(),ik3=gen(),fp3=fingerprint('refresh',[appId,refresh2]);const rr3=rotate(appId,refresh2,a3,r3,ik3,fp3);assert.equal(rr3.state,'ready');assert.ok(rr3.refreshExpires>rot.refreshExpires&&rr3.refreshExpires<=proof.exp*1000);assert.deepEqual(decode('refresh',ik3,fp3,rr3),{access:a3,refresh:r3});
assert.equal(authenticate(access2),'');assert.equal(authenticate(a3),A.id+':'+appId);assert.ok(!rr3.ciphertext.includes(renewed.body.refresh_token));

 // Pilot revoke and regrant must never renew previously authorized session; reaper wipes retained ciphertext.
 sql("UPDATE "+ns+".pilot_subjects SET enabled=false WHERE subject_id="+quote(A.id));
 sql("UPDATE "+ns+".pilot_subjects SET enabled=true WHERE subject_id="+quote(A.id));
 assert.equal(authenticate(a3),'');
 assert.equal(claimRenewal(appId,r3,gen()).state,'denied');
 assert.equal(sql("SELECT "+ns+".reap_upstream_review(100)"),'1');
 assert.equal(sql("SELECT state||':'||(ciphertext IS NULL)::text FROM "+ns+".upstream_vault WHERE upstream_session_id="+quote(proof.session)),'revoked:true');
 // Additional independent account exercises a crashed provider renewal lease.
 const cp=await authority(C.browser),cve=gen(),cc=gen(),cf=begin(cve,uri,gen()),ci=randomUUID(),ca=gen(),cr=gen(),cik=gen(),creq=fingerprint('exchange',[cc,cve,uri]);
 const cshort=Math.min(cp.exp,Math.floor(Date.now()/1000)+60);
 const cLogin=await request('/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:C.refresh}});
 // Account helper retains refresh only for this local synthetic fixture.
 status(cLogin,[200],'second real provider refresh');const cProof=await authority(cLogin.body.access_token);assert.equal(cProof.session,cp.session);
 const cConsent=JSON.parse(sql("SELECT "+ns+".finish_browser_upstream_review("+[cf.nonce,cf.csrf,client,cProof.subject,cProof.session,cProof.aal].map(quote).join(',')+",to_timestamp("+cshort+"),"+h(cc)+","+quote(renewalVersion)+","+hhex(sealUpstream(cLogin.body.refresh_token,cProof.session))+")"));assert.equal(cConsent.state,'authorized');
 assert.equal(exchange(cc,cve,uri,ci,ca,cr,cik,creq).state,'ready');
 const cle=gen();assert.equal(claimRenewal(ci,cr,cle).state,'claimed');
 sql("UPDATE "+ns+".upstream_vault SET lease_until=statement_timestamp()-interval '1 second' WHERE upstream_session_id="+quote(cp.session));
 assert.equal(claimRenewal(ci,cr,gen()).state,'reauth_required');
 assert.equal(authenticate(ca),'');
 assert.equal(sql("SELECT state||':'||(ciphertext IS NULL)::text FROM "+ns+".upstream_vault WHERE upstream_session_id="+quote(cp.session)),'ambiguous:true');
const revoked=await request('/logout?scope=local',{token:renewed.body.access_token,method:'POST'});status(revoked,[200,204],'dedicated browser authority revocation');
assert.equal(authenticate(a3),'','upstream revocation must immediately block app session');assert.equal(sql("SELECT count(*) FROM "+ns+".upstream_vault WHERE upstream_session_id="+quote(proof.session)),'0');
console.log('PILOT_RENEWAL_REVOCATION_REGRANT_DENIED;EXPIRED_LEASE_WIPED;ACTUAL_MFA_REFRESH_PASS');
