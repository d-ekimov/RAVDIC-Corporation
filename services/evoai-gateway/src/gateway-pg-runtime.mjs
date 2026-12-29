// Server-only reviewed adapter. Explicit pool, authority, verified origin and versioned keyring.
// No provider key, database password, URL or default deployment target in this module.
import {randomBytes,randomUUID,createHash,createCipheriv,createDecipheriv} from 'node:crypto';
const ns='ravdic_desktop_grant_private';
const statements=Object.freeze({
 finishUp:'SELECT '+ns+'.finish_browser_upstream_review($1::text,$2::text,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::timestamptz,$8::bytea,$9::text,$10::bytea) AS value',
 claimUp:'SELECT '+ns+'.claim_upstream_renewal($1::uuid,$2::text,$3::bytea) AS value',
 commitUp:'SELECT '+ns+'.commit_upstream_renewal($1::uuid,$2::bytea,$3::uuid,$4::uuid,$5::text,$6::timestamptz,$7::text,$8::bytea) AS value',
 failUp:'SELECT '+ns+'.fail_upstream_renewal($1::uuid,$2::bytea) AS value',
 reapUp:'SELECT '+ns+'.reap_upstream_review($1::integer) AS value',
 health:'SELECT '+ns+'.gateway_health($1::uuid) AS value',
 rate:'SELECT '+ns+'.take_rate($1::uuid,$2::bytea,$3::integer,$4::integer) AS value',
 begin:'SELECT '+ns+'.begin_browser($1::bytea,$2::bytea,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::timestamptz) AS value',
 context:'SELECT '+ns+'.browser_context($1::text,$2::text,$3::uuid) AS value',
 finish:'SELECT '+ns+'.finish_browser($1::text,$2::text,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::timestamptz,$8::bytea,$9::boolean) AS value',
 exchange:'SELECT '+ns+'.exchange_idempotent($1::bytea,$2::bytea,$3::text,$4::bytea,$5::text,$6::text,$7::text,$8::uuid,$9::uuid,$10::bytea,$11::bytea,$12::timestamptz,$13::timestamptz) AS value',
 refresh:'SELECT '+ns+'.refresh_idempotent($1::bytea,$2::bytea,$3::text,$4::bytea,$5::uuid,$6::text,$7::bytea,$8::bytea,$9::timestamptz) AS value',
 action:'SELECT '+ns+'.execute_action($1::text,$2::text,$3::text,$4::jsonb) AS value',
 active:'SELECT EXISTS(SELECT 1 FROM '+ns+'.authenticate_access($1::text)) AS value',
 profile:'SELECT '+ns+'.read_profile($1::text) AS value',
 devices:'SELECT '+ns+'.list_devices($1::text) AS value'
});
const keyRe=/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,tokenRe=/^[A-Za-z0-9_-]{43}$/;
const gen=()=>randomBytes(32).toString('base64url'),hash=v=>createHash('sha256').update(v).digest(),fp=(op,v)=>hash(JSON.stringify([op,v]));
const keyString=b=>b.toString('hex'),isUuid=v=>typeof v==='string'&&uuid.test(v),isToken=v=>typeof v==='string'&&tokenRe.test(v);
const ok=data=>({status:200,data}),fail=status=>({status});
export function createPgGatewayRuntime({pool,authorityKey,activeKeyVersion,keyring,accessTtlMs,refreshTtlMs,upstreamTransport=null}){
 if(!pool||typeof pool.connect!=='function'||!isUuid(authorityKey)||!keyRe.test(activeKeyVersion??'')||!(keyring instanceof Map)||!Buffer.isBuffer(keyring.get(activeKeyVersion))||keyring.get(activeKeyVersion).length!==32)throw Error('Gateway configuration incomplete');
 if(!Number.isSafeInteger(accessTtlMs)||accessTtlMs<60000||accessTtlMs>900000||!Number.isSafeInteger(refreshTtlMs)||refreshTtlMs<accessTtlMs||refreshTtlMs>30*86400000)throw Error('Review session limits');
 if(upstreamTransport!==null&&(!upstreamTransport||typeof upstreamTransport.verify!=='function'||typeof upstreamTransport.refresh!=='function'))throw Error('Explicit upstream transport required');
 const keys=new Map();for(const [v,k] of keyring){if(!keyRe.test(v)||!Buffer.isBuffer(k)||k.length!==32)throw Error('Invalid gateway keyring');keys.set(v,Buffer.from(k));}
 async function query(operation,args){
  if(!Object.hasOwn(statements,operation))throw Error('Unknown gateway operation');
  const db=await pool.connect();let destroy=false;
  try{await db.query('BEGIN');await db.query('SET LOCAL ROLE ravdic_evoai_gateway');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");await db.query("SET LOCAL idle_in_transaction_session_timeout='10s'");
   const result=await db.query({text:statements[operation],values:args});await db.query('COMMIT');
   if(result.rows.length!==1)return null;return result.rows[0].value;
  }catch(e){try{await db.query('ROLLBACK');}catch{destroy=true;}throw Error('Gateway database unavailable',{cause:undefined});}finally{db.release(destroy);}
 }
 function aad(operation,ik,request,id,version){return Buffer.from(JSON.stringify([operation,keyString(hash(ik)),keyString(request),id,version]));}
 function seal(operation,ik,request,id,a,r){const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',keys.get(activeKeyVersion),nonce);c.setAAD(aad(operation,ik,request,id,activeKeyVersion));const body=Buffer.concat([c.update(JSON.stringify({access:a,refresh:r}),'utf8'),c.final()]);return Buffer.concat([nonce,c.getAuthTag(),body]);}
 function unseal(operation,ik,request,receipt){const k=keys.get(receipt.keyVersion);if(!k||typeof receipt.ciphertext!=='string'||!/^[a-f0-9]{64,8192}$/.test(receipt.ciphertext)||receipt.ciphertext.length%2||!isUuid(receipt.sessionId)||!isUuid(receipt.userId))throw Error('Receipt unavailable');
  const raw=Buffer.from(receipt.ciphertext,'hex'),c=createDecipheriv('aes-256-gcm',k,raw.subarray(0,12));c.setAAD(aad(operation,ik,request,receipt.sessionId,receipt.keyVersion));c.setAuthTag(raw.subarray(12,28));const value=JSON.parse(Buffer.concat([c.update(raw.subarray(28)),c.final()]).toString());
  if(!isToken(value.access)||!isToken(value.refresh)||value.access===value.refresh||Object.keys(value).length!==2)throw Error('Receipt unavailable');return value;}
 function credentials(operation,ik,request,r){if(!r||r.state!=='ready')return fail(r?.state==='conflict'?409:r?.state==='invalid'?400:401);try{return ok({userId:r.userId,sessionId:r.sessionId,expires:r.expires,refreshExpires:r.refreshExpires,...unseal(operation,ik,request,r)});}catch{return fail(503);}}
// Separate AEAD domain binds encrypted upstream refresh to verified subject, session, assurance and authority.
 function validProof(p){return p&&isUuid(p.subject)&&isUuid(p.session)&&['aal1','aal2'].includes(p.aal)&&Number.isSafeInteger(p.exp)&&p.exp*1000>Date.now();}
 function sameProof(a,b){return a&&b&&a.subject===b.subject&&a.session===b.session&&a.aal===b.aal;}
 function upstreamAad(p,v){return Buffer.from(JSON.stringify(['upstream-refresh-v1',authorityKey,p.subject,p.session,p.aal,v]));}
 function sealUp(p,token){if(!validProof(p)||typeof token!=='string'||! /^[A-Za-z0-9._~-]{8,8192}$/.test(token))throw Error('Upstream proof unavailable');const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',keys.get(activeKeyVersion),nonce);c.setAAD(upstreamAad(p,activeKeyVersion));const body=Buffer.concat([c.update(token,'utf8'),c.final()]);return Buffer.concat([nonce,c.getAuthTag(),body]);}
 function unsealUp(p,claim){const key=keys.get(claim.keyVersion);if(!key||typeof claim.ciphertext!=='string'||! /^[0-9a-f]{64,32768}$/.test(claim.ciphertext)||claim.ciphertext.length%2)throw Error('Upstream vault unavailable');const raw=Buffer.from(claim.ciphertext,'hex'),c=createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));c.setAAD(upstreamAad(p,claim.keyVersion));c.setAuthTag(raw.subarray(12,28));const t=Buffer.concat([c.update(raw.subarray(28)),c.final()]).toString('utf8');if(! /^[A-Za-z0-9._~-]{8,8192}$/.test(t))throw Error('Upstream vault unavailable');return t;}
 async function renewIfNeeded(body){
  if(upstreamTransport===null)return null;
  const lease=gen(),leaseHash=hash(lease),claim=await query('claimUp',[body.sessionId,body.refresh,leaseHash]);
  if(!claim)return fail(503);
  // Denied may be an exact idempotent retry of a prior opaque refresh; normal receipt validation decides.
  if(['denied','not_needed','not_configured'].includes(claim.state))return null;
  if(claim.state==='busy')return fail(409);
  if(claim.state!=='claimed')return fail(401);
  const proof={subject:claim.userId,session:claim.upstreamSessionId,aal:claim.issuedAal};
  try{
   if(!isUuid(proof.subject)||!isUuid(proof.session)||!['aal1','aal2'].includes(proof.aal))throw Error('Invalid vault identity');
   const refresh=unsealUp(proof,claim),fresh=await upstreamTransport.refresh({proof,refresh});
   if(!fresh||!validProof(fresh.proof)||!sameProof(proof,fresh.proof))throw Error('Upstream renewal unavailable');
   const checked=await upstreamTransport.verify(fresh.access);
   if(!validProof(checked)||!sameProof(fresh.proof,checked)||checked.exp!==fresh.proof.exp)throw Error('Upstream proof unavailable');
   const committed=await query('commitUp',[body.sessionId,leaseHash,checked.subject,checked.session,checked.aal,new Date(checked.exp*1000),activeKeyVersion,sealUp(checked,fresh.refresh)]);
   if(committed!==true)throw Error('Upstream renewal unavailable');
   return null;
  }catch{try{await query('failUp',[body.sessionId,leaseHash]);}catch{}return fail(401);}
 }
  const active=async a=>await query('active',[a])===true;
 const action=operation=>async({bearer,body,idempotencyKey})=>query('action',[bearer,operation,idempotencyKey,JSON.stringify(body)]);
 const backend={
  health:async()=>await query('health',[authorityKey])===true?ok({available:true}):fail(503),
  exchange:async({body,idempotencyKey:ik})=>{const request=fp('exchange',[body.clientId,body.code,body.verifier,body.redirectUri]),id=randomUUID(),a=gen(),r=gen(),now=Date.now();const receipt=await query('exchange',[hash(ik),request,activeKeyVersion,seal('exchange',ik,request,id,a,r),body.code,body.verifier,body.redirectUri,authorityKey,id,hash(a),hash(r),new Date(now+accessTtlMs),new Date(now+refreshTtlMs)]);return credentials('exchange',ik,request,receipt);},
  refresh:async({body,idempotencyKey:ik})=>{const renewal=await renewIfNeeded(body);if(renewal)return renewal;const request=fp('refresh',[body.sessionId,body.refresh]),a=gen(),r=gen();const receipt=await query('refresh',[hash(ik),request,activeKeyVersion,seal('refresh',ik,request,body.sessionId,a,r),body.sessionId,body.refresh,hash(a),hash(r),new Date(Date.now()+accessTtlMs)]);return credentials('refresh',ik,request,receipt);},
  logout:action('logout'),revokeSessions:action('revokeSessions'),revokeDevice:action('revokeDevice'),registerDevice:action('registerDevice'),renameDevice:action('renameDevice'),editProfile:action('editProfile'),
  getProfile:async({bearer})=>{const data=await query('profile',[bearer]);return data?ok(data):fail(await active(bearer)?503:401);},
  getDevices:async({bearer})=>{const data=await query('devices',[bearer]);return data?ok(data):fail(await active(bearer)?403:401);}
 };
 async function beginBrowser({redirectUri,state,challenge,method}){const nonce=gen(),csrf=gen();const available=await query('begin',[hash(nonce),hash(csrf),authorityKey,redirectUri,state,challenge,method,new Date(Date.now()+8*60000)]);return available===true?{nonce,csrf}:null;}
 async function finishBrowser({nonce,csrf,proof,approve}){if(!proof||!isUuid(proof.subject)||!isUuid(proof.session)||!['aal1','aal2'].includes(proof.aal)||!Number.isSafeInteger(proof.exp)||proof.exp*1000<=Date.now())return null;const code=gen();const r=await query('finish',[nonce,csrf,authorityKey,proof.subject,proof.session,proof.aal,new Date(proof.exp*1000),hash(code),approve]);if(r?.state!=='authorized')return r;return{...r,code};}
 // Only an internal BFF adapter may receive server-held provider credentials. Never call from the old browser-bearer endpoint.
 async function finishBrowserUpstream({nonce,csrf,session}){
  if(upstreamTransport===null||!session||!validProof(session.proof))return null;
  const proof=await upstreamTransport.verify(session.access);if(!validProof(proof)||!sameProof(proof,session.proof)||proof.exp!==session.proof.exp)return null;
  const code=gen();const r=await query('finishUp',[nonce,csrf,authorityKey,proof.subject,proof.session,proof.aal,new Date(proof.exp*1000),hash(code),activeKeyVersion,sealUp(proof,session.refresh)]);
  return r?.state==='authorized'?{...r,code}:r;
 }
 async function reapExpiredUpstream(limit=100){if(upstreamTransport===null)return 0;return query('reapUp',[limit]);}
 async function browserContext({nonce,csrf}){return query('context',[nonce,csrf,authorityKey]);}
 async function takeRate(bucket,limit,seconds){if(!Buffer.isBuffer(bucket)||bucket.length!==32)return false;return query('rate',[authorityKey,bucket,limit,seconds]);}
 return Object.freeze({backend,beginBrowser,browserContext,finishBrowser,finishBrowserUpstream,reapExpiredUpstream,takeRate});
}
export function createBrowserBearerVerifier({authBase,publicKey,localFixture=false,fetchImpl=fetch}){
 const url=new URL(authBase);if(url.username||url.password||url.search||url.hash||url.pathname!=='/auth/v1'||(!localFixture&&url.protocol!=='https:')||(localFixture&&!(url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)&&url.port==='54321'))||typeof publicKey!=='string'||publicKey.length<20)throw Error('Invalid Auth origin');
 return async bearer=>{if(typeof bearer!=='string'||bearer.length>8192||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer))return null;
  let c;try{c=JSON.parse(Buffer.from(bearer.split('.')[1],'base64url').toString('utf8'));}catch{return null;}
  if(!isUuid(c.sub)||!isUuid(c.session_id)||c.role!=='authenticated'||c.client_id!==undefined||c.is_anonymous===true||!['aal1','aal2'].includes(c.aal)||!Number.isSafeInteger(c.exp)||c.exp*1000<=Date.now()||c.iss!==url.toString()||!(c.aud==='authenticated'||Array.isArray(c.aud)&&c.aud.includes('authenticated')))return null;
  try{const r=await fetchImpl(url.toString()+'/user',{headers:{apikey:publicKey,authorization:'Bearer '+bearer},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)return null;const u=await r.json();if(u.id!==c.sub)return null;return {subject:c.sub,session:c.session_id,aal:c.aal,exp:c.exp};}catch{return null;}
 };
}
