// Actual disposable Supabase Auth + Mailpit. No production, external email or Google call.
import assert from 'node:assert/strict';
import {randomBytes,createHmac} from 'node:crypto';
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
 const u=new URL(flow.authorizationUrl);assert.equal(u.origin,base.origin);assert.equal(u.searchParams.get('redirect_to'),callback);assert.equal(u.searchParams.get('code_challenge'),flow.challenge);assert.equal(u.searchParams.get('code_challenge_method'),'s256');assert.equal(u.searchParams.get('prompt'),'select_account');assert.ok(!u.toString().includes(flow.verifier));
 await post('/otp?redirect_to='+encodeURIComponent(callback),{email,create_user:false,code_challenge:flow.challenge,code_challenge_method:'s256'});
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
const flow=transport.newFlow(),code=await getCode(flow);
let session=await transport.exchange(code,flow.verifier);
assert.ok(session,'server-side code exchange failed');assert.equal(session.proof.subject,user.id);assert.equal(session.proof.aal,'aal1');assert.notEqual(session.proof.session,(await transport.verify(old.access_token)).session);
assert.ok(await transport.exchange(code,flow.verifier)===null,'code must not replay');
const factor=enroll.id;const challenge=await transport.challengeMfa(session,factor);assert.ok(challenge);
// A new TOTP step avoids provider's replay guard after enrollment.
await sleep(31000);
const upgraded=await transport.verifyMfa(session,factor,challenge,totp(enroll.totp.secret));
assert.ok(upgraded,'server-side MFA verification failed');assert.equal(upgraded.proof.aal,'aal2');assert.equal(upgraded.proof.session,session.proof.session);
const renewed=await transport.refresh(upgraded);assert.ok(renewed,'actual MFA refresh failed');assert.equal(renewed.proof.aal,'aal2');assert.equal(renewed.proof.session,session.proof.session);
const otherFlow=transport.newFlow(),otherCode=await getCode(otherFlow);
assert.ok(await transport.exchange(otherCode,flow.verifier)===null,'incorrect verifier must be rejected');
console.log('SERVER_PKCE_LOCAL_AUTH_CODE_SINGLE_USE=PASS;WRONG_VERIFIER=DENIED;FIRST_PARTY_MFA=PASS;RENEWAL_SAME_SESSION_AAL2=PASS;MAILPIT_ONLY');
