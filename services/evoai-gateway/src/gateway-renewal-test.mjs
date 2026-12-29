// Local-only end-to-end gateway runtime with official Supabase Auth and encrypted renewable consent.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash,createHmac} from 'node:crypto';
import pg from 'pg';
import {createPgGatewayRuntime} from './gateway-pg-runtime.mjs';
import {createUpstreamFirstParty} from './upstream-first-party.mjs';
const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(api.protocol!=='http:'||!['127.0.0.1','localhost'].includes(api.hostname)||api.port!=='54321'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const auth=api.origin+'/auth/v1',transport=createUpstreamFirstParty({authBase:auth,publicKey:anon,callbackUrl:'http://127.0.0.1:3000/evoai/auth/callback',localFixture:true});
const pool=new pg.Pool({connectionString:db.toString(),max:4});
let gatewayPool;
const ns='ravdic_desktop_grant_private',gen=()=>randomBytes(32).toString('base64url'),authorityKey=randomUUID(),email='runtime-'+randomUUID()+'@example.test',password='Fixture-'+gen();
async function post(path,body,key=anon,bearer=key){const r=await fetch(auth+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'});assert.ok(r.ok,'local Auth status='+r.status);return r.json();}
function b32(s){let value=0,bits=0;const out=[];for(const c of s.toUpperCase().replace(/=+$/,'')){const n='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);if(n<0)throw Error('fixture TOTP');value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}return Buffer.from(out);}
function totp(s){const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const mac=createHmac('sha1',b32(s)).update(msg).digest(),off=mac[mac.length-1]&15;return String((mac.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');}
try{
 const u=await post('/admin/users',{email,password,email_confirm:true},service),login=await post('/token?grant_type=password',{email,password});
 const en=await post('/factors',{factor_type:'totp',friendly_name:'Synthetic factor'},anon,login.access_token);
 const ch=await post('/factors/'+en.id+'/challenge',{},anon,login.access_token);
 const m=await post('/factors/'+en.id+'/verify',{challenge_id:ch.id,code:totp(en.totp.secret)},anon,login.access_token);
 const session={proof:await transport.verify(m.access_token),access:m.access_token,refresh:m.refresh_token};
 assert.ok(session.proof&&session.proof.aal==='aal2');
 await pool.query("UPDATE "+ns+".control SET mode='pilot',authority_key=$1",[authorityKey]);
 await pool.query("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES($1,'evoai',true)",[u.id]);
 await pool.query("INSERT INTO "+ns+".pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[u.id]);
 const keyring=new Map([['local',randomBytes(32)]]);
 let calls=0;
 const wrapped={verify:transport.verify,refresh:async session=>{calls++;return transport.refresh(session);}};
 const pwd=gen();await pool.query("CREATE ROLE gateway_runtime_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT ravdic_evoai_gateway TO gateway_runtime_login");
 const gatewayUrl=new URL(db.toString());gatewayUrl.username='gateway_runtime_login';gatewayUrl.password=pwd;gatewayPool=new pg.Pool({connectionString:gatewayUrl.toString(),max:3});
 const runtime=createPgGatewayRuntime({pool:gatewayPool,authorityKey,activeKeyVersion:'local',keyring,accessTtlMs:600000,refreshTtlMs:86400000,upstreamTransport:wrapped});
 const v=gen(),uri='http://127.0.0.1:49157/callback',f=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});
 assert.ok(f);
 assert.ok(await runtime.finishBrowserUpstream({nonce:f.nonce,csrf:gen(),session})===null,'wrong CSRF');
 const approved=await runtime.finishBrowserUpstream({...f,session});assert.ok(approved?.code,'actual encrypted consent');
 const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:approved.code,verifier:v,redirectUri:uri},idempotencyKey:gen()});
 assert.equal(ex.status,200);assert.ok(ex.data.access&&ex.data.refresh);assert.ok(!JSON.stringify(ex).includes(session.refresh));assert.ok(!JSON.stringify(ex).includes(session.access));
 // Shorten only fixture DB authority to exercise actual renewal without waiting an hour.
 await pool.query("UPDATE "+ns+".app_sessions SET access_until=statement_timestamp()+interval '45 seconds', refresh_until=statement_timestamp()+interval '60 seconds',authority_until=statement_timestamp()+interval '60 seconds' WHERE id=$1",[ex.data.sessionId]);
 await pool.query("UPDATE "+ns+".upstream_vault SET authority_until=statement_timestamp()+interval '60 seconds' WHERE upstream_session_id=$1",[session.proof.session]);
 const refreshBody={sessionId:ex.data.sessionId,refresh:ex.data.refresh},ik=gen(),renewed=await runtime.backend.refresh({body:refreshBody,idempotencyKey:ik});
 assert.equal(renewed.status,200);assert.equal(calls,1);assert.ok(renewed.data.refreshExpires>Date.now()+60000);
 assert.ok(!JSON.stringify(renewed).includes(session.refresh));assert.ok(!JSON.stringify(renewed).includes(session.access));
 const replay=await runtime.backend.refresh({body:refreshBody,idempotencyKey:ik});assert.ok(JSON.stringify(replay)===JSON.stringify(renewed),'idempotent receipt');assert.equal(calls,1);
 await pool.query("UPDATE "+ns+".pilot_subjects SET enabled=false WHERE subject_id=$1",[u.id]);
 await pool.query("UPDATE "+ns+".pilot_subjects SET enabled=true WHERE subject_id=$1",[u.id]);
 const denied=await runtime.backend.refresh({body:{sessionId:ex.data.sessionId,refresh:renewed.data.refresh},idempotencyKey:gen()});assert.equal(denied.status,401);assert.equal(calls,1);
 assert.equal(await runtime.reapExpiredUpstream(),1);
 const result=await pool.query("SELECT state,ciphertext IS NULL AS wiped FROM "+ns+".upstream_vault WHERE upstream_session_id=$1",[session.proof.session]);assert.deepEqual(result.rows,[{state:'revoked',wiped:true}]);
 console.log('OPAQUE_GATEWAY_SERVER_UPSTREAM_RENEWAL_ACTUAL_AUTH=PASS;ONE_PROVIDER_CALL;REPLAY;PILOT_REVOKE;WIPED;NO_BROWSER_CREDENTIALS');
}finally{if(gatewayPool)await gatewayPool.end();await pool.end();}
