// Genuine local GoTrue + PostgREST integration; all users/creds generated in CI, not production.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHmac,randomBytes} from 'node:crypto';
const AUTH='http://127.0.0.1:9999',REST='http://127.0.0.1:3000';
const container=process.env.POSTGRES_CONTAINER;
assert.ok(container,'disposable container required');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function sql(s){return execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-U','postgres','-d','ravdic_real_auth_fixture','-v','ON_ERROR_STOP=1'],{input:s,encoding:'utf8'}).trim();}
assert.equal(sql("select current_database()||':'||(inet_server_addr() is null)::text"),'ravdic_real_auth_fixture:true');
async function request(base,path,{token,body,method='POST',headers={}}={}){
 const res=await fetch(base+path,{method,headers:{...headers,...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(15000)});
 const raw=await res.text();let data=null;try{if(raw)data=JSON.parse(raw);}catch{}return {status:res.status,data};
}
function claims(token){assert.equal(typeof token,'string');const c=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());assert.ok(uuid.test(c.sub)&&uuid.test(c.session_id),'valid fixture token subject/session');return c;}
async function signUp(email,password){const r=await request(AUTH,'/signup',{body:{email,password}});assert.ok(r.status===200||r.status===201,'local signup status '+r.status);assert.ok(typeof r.data?.access_token==='string','auto-confirmed fixture login required');return r.data;}
async function login(email,password){const r=await request(AUTH,'/token?grant_type=password',{body:{email,password}});assert.equal(r.status,200,'local password login');return r.data;}
const rpc=(token,name,body)=>request(REST,'/rpc/'+name,{token,body});
const read=(token,name,id)=>rpc(token,name,{p_expected:id,p_id:'same'});
const table=(token,name)=>request(REST,'/'+name+'?select=id,payload',{token,method:'GET'});
const pass=s=>console.log('PASS: '+s);
const salt=randomBytes(8).toString('hex'),emailA='fixture-a-'+salt+'@example.invalid',emailB='fixture-b-'+salt+'@example.invalid',password='Fixture!'+randomBytes(16).toString('hex');
const a1=await signUp(emailA,password),a2=await login(emailA,password),b1=await signUp(emailB,password);
const ca=claims(a1.access_token),ca2=claims(a2.access_token),cb=claims(b1.access_token);
assert.equal(ca.sub,ca2.sub);assert.notEqual(ca.session_id,ca2.session_id);assert.notEqual(ca.sub,cb.sub);pass('genuine two users and independent GoTrue sessions');
for(const tableName of ['fixture_legacy_chat','fixture_guarded_chat','fixture_mobile_cloud'])sql("insert into public."+tableName+"(id,owner_id,payload) values('same','"+ca.sub+"','fixture-a'),('same','"+cb.sub+"','fixture-b');");
let r=await read(a1.access_token,'fixture_read_current',ca.sub);assert.equal(r.status,200);assert.equal(r.data,'fixture-a');r=await read(b1.access_token,'fixture_read_current',cb.sub);assert.equal(r.status,200);assert.equal(r.data,'fixture-b');pass('real REST authenticates own same-ID records separately');
r=await read(a1.access_token,'fixture_read_current',cb.sub);assert.equal(r.status,403);r=await read(null,'fixture_read_current',ca.sub);assert.ok([401,403].includes(r.status));pass('foreign account and anonymous RPC denied');
let parts=a1.access_token.split('.');parts[2]='A'.repeat(parts[2].length);
r=await read(parts.join('.'),'fixture_read_current',ca.sub);assert.equal(r.status,401);pass('tampered signed token rejected by actual REST');
r=await table(a1.access_token,'fixture_guarded_chat');assert.equal(r.status,200);assert.deepEqual(r.data,[{id:'same',payload:'fixture-a'}]);pass('actual RLS returns own row only');
r=await rpc(a1.access_token,'fixture_write_current',{p_expected:ca.sub,p_id:'same',p_payload:'fixture-a-updated'});assert.equal(r.status,200);assert.equal(r.data,true);
r=await read(b1.access_token,'fixture_read_current',cb.sub);assert.equal(r.data,'fixture-b');pass('own write does not change identical ID of other user');
const logout=await request(AUTH,'/logout?scope=others',{token:a1.access_token});assert.ok([200,204].includes(logout.status),'actual GoTrue others sign-out '+logout.status);pass('local GoTrue ended only other session');
r=await read(a2.access_token,'fixture_read_baseline',ca.sub);assert.equal(r.status,200);assert.equal(r.data,'fixture-a-updated');r=await table(a2.access_token,'fixture_legacy_chat');assert.equal(r.status,200);assert.equal(r.data.length,1);pass('real stale unexpired JWT still reaches baseline own-only RPC/RLS in fixture');
r=await read(a2.access_token,'fixture_read_current',ca.sub);assert.equal(r.status,403);r=await rpc(a2.access_token,'fixture_write_current',{p_expected:ca.sub,p_id:'same',p_payload:'forbidden'});assert.equal(r.status,403);pass('revoked real session blocks guarded RPC read and write');
r=await table(a2.access_token,'fixture_guarded_chat');assert.equal(r.status,200);assert.deepEqual(r.data,[]);r=await request(REST,'/fixture_guarded_chat',{token:a2.access_token,body:{id:'new',owner_id:ca.sub,payload:'forbidden'}});assert.equal(r.status,403);pass('revoked real session blocks guarded legacy RLS read and insert');
r=await request(AUTH,'/token?grant_type=refresh_token',{body:{refresh_token:a2.refresh_token}});assert.ok(r.status>=400,'revoked refresh token not accepted');
r=await read(a1.access_token,'fixture_read_current',ca.sub);assert.equal(r.status,200);r=await read(b1.access_token,'fixture_read_current',cb.sub);assert.equal(r.status,200);pass('current session and second account retain access');
r=await request(AUTH,'/token?grant_type=refresh_token',{body:{refresh_token:b1.refresh_token}});assert.equal(r.status,200);const b2=r.data;assert.equal(claims(b2.access_token).sub,cb.sub);pass('second synthetic user refresh still works');
sql("update auth.users set banned_until=clock_timestamp()+interval '1 hour' where id='"+ca.sub+"';");
r=await read(a1.access_token,'fixture_read_current',ca.sub);assert.equal(r.status,403);r=await table(a1.access_token,'fixture_guarded_chat');assert.deepEqual(r.data,[]);pass('actual Auth ban state checked by guarded REST even before JWT expiry');
sql("update auth.users set banned_until=null where id='"+ca.sub+"';");
r=await read(a1.access_token,'fixture_read_current',ca.sub);assert.equal(r.status,200);pass('restored eligible own session remains usable');
// Genuine TOTP; never print the secret, generated code, tokens or raw error response.
function fromBase32(s){const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let acc=0,bits=0;const bytes=[];for(const ch of s.toUpperCase().replace(/=+$/,'')){const v=chars.indexOf(ch);assert.ok(v>=0,'base32 format');acc=(acc<<5)|v;bits+=5;if(bits>=8){bits-=8;bytes.push((acc>>bits)&255);}}return Buffer.from(bytes);}
function totp(secret){const n=BigInt(Math.floor(Date.now()/30000)),msg=Buffer.alloc(8);msg.writeBigUInt64BE(n);const h=createHmac('sha1',fromBase32(secret)).update(msg).digest(),off=h[h.length-1]&15;return String((h.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
r=await request(AUTH,'/factors',{token:a1.access_token,body:{factor_type:'totp',friendly_name:'Fixture TOTP'}});assert.ok([200,201].includes(r.status),'local TOTP enroll status '+r.status);const factor=r.data?.id,secret=r.data?.totp?.secret;assert.ok(uuid.test(factor)&&typeof secret==='string','synthetic TOTP enrolled');
r=await request(AUTH,'/factors/'+factor+'/challenge',{token:a1.access_token,body:{}});assert.equal(r.status,200,'local TOTP challenge');const challenge=r.data?.id;assert.ok(uuid.test(challenge));
r=await request(AUTH,'/factors/'+factor+'/verify',{token:a1.access_token,body:{challenge_id:challenge,code:totp(secret)}});assert.equal(r.status,200,'local TOTP verification');const a3=r.data;assert.equal(claims(a3.access_token).aal,'aal2');pass('genuine GoTrue TOTP produces AAL2 token');
r=await read(a1.access_token,'fixture_read_current',ca.sub);assert.equal(r.status,403);r=await read(a3.access_token,'fixture_read_current',ca.sub);assert.equal(r.status,200);assert.equal(r.data,'fixture-a-updated');pass('configured MFA rejects previous AAL1, current AAL2 works');
r=await read(b2.access_token,'fixture_read_current',cb.sub);assert.equal(r.status,200);assert.equal(r.data,'fixture-b');pass('unrelated confirmed account with no configured MFA still authorized');
