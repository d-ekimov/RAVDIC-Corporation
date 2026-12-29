import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(!['127.0.0.1','localhost'].includes(api.hostname)||!['127.0.0.1','localhost'].includes(db.hostname)||api.protocol!=='http:'||db.protocol!=='postgresql:'||api.port!=='54321'||db.port!=='54322')throw Error('LOCAL_FIXTURE_ONLY');
const service=process.env.SERVICE_ROLE_KEY,anon=process.env.ANON_KEY;assert.ok(service&&anon);
const headers=(t=anon,k=anon)=>({apikey:k,authorization:'Bearer '+t,'content-type':'application/json'});
const sql=s=>execFileSync('psql',[db.toString(),'-v','ON_ERROR_STOP=1','-At','-c',s],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const claims=t=>JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString('utf8'));
async function auth(path,token,body,method='POST'){const r=await fetch(api.origin+'/auth/v1'+path,{method,headers:headers(token,token===service?service:anon),...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json().catch(()=>({}))};}
async function account(label,allowed){const email='evoai-fixture-'+label+'@example.test',password='Fixture-'+crypto.randomUUID();const r=await auth('/admin/users',service,{email,password,email_confirm:true});assert.ok([200,201].includes(r.status));assert.ok(uuid.test(r.data.id));const id=r.data.id;sql("INSERT INTO public.ravdic_profiles(user_id,display_name) VALUES('"+id+"','Synthetic "+label+"'); INSERT INTO public.fixture_product_access VALUES('"+id+"','evoai',"+allowed+");");return{id,email,password};}
async function login(account){const r=await auth('/token?grant_type=password',anon,{email:account.email,password:account.password});assert.equal(r.status,200);assert.equal(r.data.user.id,account.id);return r.data.access_token;}
function fromBase32(s){let value=0,bits=0;const out=[];for(const c of s.toUpperCase().replace(/=+$/,'')){const v='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);if(v<0)throw Error('fixture secret');value=(value<<5)|v;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}return Buffer.from(out);}
function totp(secret){const n=BigInt(Math.floor(Date.now()/30000)),msg=Buffer.alloc(8);msg.writeBigUInt64BE(n);const h=createHmac('sha1',fromBase32(secret)).update(msg).digest(),off=h[h.length-1]&15;return String((h.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
async function enroll(token){const r=await auth('/factors',token,{factor_type:'totp',friendly_name:'Synthetic TOTP'});assert.ok([200,201].includes(r.status));assert.ok(uuid.test(r.data.id)&&typeof r.data.totp.secret==='string');return{id:r.data.id,secret:r.data.totp.secret};}
const usedCodes=new Map();
async function stepUp(token,factor){let code=totp(factor.secret);while(usedCodes.get(factor.id)===code){await new Promise(r=>setTimeout(r,1000));code=totp(factor.secret);}usedCodes.set(factor.id,code);const c=await auth('/factors/'+factor.id+'/challenge',token,{});assert.equal(c.status,200);const r=await auth('/factors/'+factor.id+'/verify',token,{challenge_id:c.data.id,code});assert.equal(r.status,200);assert.equal(claims(r.data.access_token).aal,'aal2');return r.data.access_token;}
async function probe(token,expected){const r=await fetch(api.origin+'/rest/v1/rpc/ravdic_evoai_account_probe_v1',{method:'POST',headers:headers(token),body:JSON.stringify({p_expected:expected})});return {status:r.status,data:await r.json().catch(()=>({}))};}
const a=await account('A',true),b=await account('B',false),a1=await login(a),b1=await login(b);
assert.equal(claims(a1).aal,'aal1');assert.ok(uuid.test(claims(a1).session_id));
let ready=false;for(let i=0;i<30;i++){const r=await probe(a1,a.id);if(r.status===200){assert.equal(r.data.state,'not_enabled');ready=true;break;}await new Promise(r=>setTimeout(r,500));}assert.equal(ready,true,'default-closed endpoint did not become available');
sql("UPDATE ravdic_evoai_account_private.control SET mode='pilot'; INSERT INTO ravdic_evoai_account_private.pilot_accounts VALUES('"+a.id+"'),('"+b.id+"');");
let snapshot=await probe(a1,a.id);assert.equal(snapshot.status,200);assert.equal(snapshot.data.state,'ready');assert.equal(snapshot.data.profile.userId,a.id);assert.equal(snapshot.data.profile.displayName,'Synthetic A');assert.equal(snapshot.data.capabilities.billing,false);
assert.equal((await probe(b1,b.id)).data.state,'product_access_denied');assert.equal((await probe(a1,b.id)).status,403);assert.notEqual((await probe(anon,a.id)).status,200);
const factor=await enroll(a1),a2=await stepUp(a1,factor);
assert.equal((await probe(a1,a.id)).status,403,'old AAL1 after MFA verification');assert.equal((await probe(a2,a.id)).status,200,'current AAL2');
const a3=await stepUp(await login(a),factor);assert.notEqual(claims(a2).session_id,claims(a3).session_id);
const logout=await auth('/logout?scope=others',a3,undefined);assert.ok([200,204].includes(logout.status));assert.equal((await probe(a2,a.id)).status,403,'revoked session rejected');assert.equal((await probe(a3,a.id)).status,200,'new session retained');
sql("UPDATE public.fixture_product_access SET allowed=false WHERE user_id='"+a.id+"'");assert.equal((await probe(a3,a.id)).data.state,'product_access_denied','access revocation immediate');assert.equal(sql("SELECT count(*) FROM public.ravdic_profiles"),'2');
console.log('EVOAI_ACCOUNT_REAL_DISPOSABLE_AUTH_MFA_REVOCATION_PASS');
