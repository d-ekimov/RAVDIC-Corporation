// Internal provider-code BFF. No browser or desktop receives provider access/refresh tokens.
import {randomBytes,createHash,createCipheriv,createDecipheriv} from 'node:crypto';
const ns='ravdic_desktop_grant_private',keyRe=/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,tokenRe=/^[A-Za-z0-9_-]{43}$/;
const gen=()=>randomBytes(32).toString('base64url'),hash=v=>createHash('sha256').update(v).digest(),validProof=p=>p&&uuid.test(p.subject??'')&&uuid.test(p.session??'')&&['aal1','aal2'].includes(p.aal)&&Number.isSafeInteger(p.exp)&&p.exp*1000>Date.now();
const q=Object.freeze({
 start:'SELECT '+ns+'.bff_start($1::text,$2::text,$3::uuid,$4::text,$5::bytea) AS value',
 inspect:'SELECT '+ns+'.bff_inspect($1::text,$2::text,$3::uuid) AS value',
 claim:'SELECT '+ns+'.bff_claim($1::text,$2::text,$3::uuid,$4::text,$5::text,$6::bytea) AS value',
 commit:'SELECT '+ns+'.bff_commit($1::text,$2::text,$3::uuid,$4::bytea,$5::text,$6::text,$7::bytea) AS value',
 abort:'SELECT '+ns+'.bff_abort($1::text,$2::text,$3::uuid,$4::bytea) AS value',
 finish:'SELECT '+ns+'.bff_finish($1::text,$2::text,$3::uuid,$4::bytea,$5::uuid,$6::uuid,$7::text,$8::timestamptz,$9::bytea,$10::text,$11::bytea) AS value',
 reap:'SELECT '+ns+'.bff_reap($1::integer) AS value'
});
export function createProviderBff({pool,authorityKey,activeKeyVersion,keyring,transport,enabled=false}){
 if(!pool||typeof pool.connect!=='function'||!uuid.test(authorityKey??'')||!keyRe.test(activeKeyVersion??'')||!(keyring instanceof Map)||!Buffer.isBuffer(keyring.get(activeKeyVersion))||keyring.get(activeKeyVersion).length!==32||!transport||!['newFlow','exchange','challengeMfa','verifyMfa','info'].every(x=>typeof transport[x]==='function'))throw Error('Explicit BFF dependencies required');
 const keys=new Map();for(const [v,k] of keyring){if(!keyRe.test(v)||!Buffer.isBuffer(k)||k.length!==32)throw Error('Invalid BFF keyring');keys.set(v,Buffer.from(k));}
 const args=c=>{if(!c||typeof c.nonce!=='string'||typeof c.csrf!=='string'||!tokenRe.test(c.nonce)||!tokenRe.test(c.csrf))throw Error('Flow missing');return[c.nonce,c.csrf,authorityKey];};
 async function query(op,v){if(!enabled)return null;const db=await pool.connect();let destroy=false;try{await db.query('BEGIN');await db.query('SET LOCAL ROLE ravdic_evoai_gateway');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");const r=await db.query({text:q[op],values:v});await db.query('COMMIT');return r.rows[0]?.value??null;}catch{try{await db.query('ROLLBACK');}catch{destroy=true;}return null;}finally{db.release(destroy);}}
 function aad(c,stage,v){return Buffer.from(JSON.stringify(['provider-flow-v1',hash(c.nonce).toString('hex'),hash(c.csrf).toString('hex'),authorityKey,stage,v]));}
 function encrypt(data,a){const n=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keys.get(activeKeyVersion),n);cipher.setAAD(a);const body=Buffer.concat([cipher.update(data,'utf8'),cipher.final()]);return Buffer.concat([n,cipher.getAuthTag(),body]);}
 function seal(c,stage,data){const serialized=JSON.stringify(data);if(Buffer.byteLength(serialized)>32700)throw Error('Flow too large');return encrypt(serialized,aad(c,stage,activeKeyVersion));}
 function open(c,r){const key=keys.get(r?.keyVersion);if(!key||typeof r.ciphertext!=='string'||!/^[a-f0-9]{64,65536}$/.test(r.ciphertext)||r.ciphertext.length%2)throw Error('Flow unavailable');const b=Buffer.from(r.ciphertext,'hex'),d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));d.setAAD(aad(c,r.stage,r.keyVersion));d.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]).toString('utf8'));}
 async function start(c){if(!enabled)return null;try{const f=transport.newFlow();if(!tokenRe.test(f.verifier)||!tokenRe.test(f.challenge))return null;const ok=await query('start',[...args(c),activeKeyVersion,seal(c,'prepared',{verifier:f.verifier})]);return ok===true?{authorizationUrl:f.authorizationUrl}:null;}catch{return null;}}
 async function transition(c,from,to,next,fn){
  if(!enabled)return null;let a;try{a=args(c);}catch{return null;}const lease=hash(gen()),r=await query('claim',[...a,from,to,lease]);if(!r)return null;
  try{const data=await fn(open(c,r));if(!data)throw Error('Flow step failed');const ok=await query('commit',[...a,lease,next,activeKeyVersion,seal(c,next,data)]);if(ok!==true)throw Error('Flow step expired');return true;}
  catch{await query('abort',[...a,lease]);return null;}
 }
 async function callback(c,code){if(typeof code!=='string'||!uuid.test(code))return null;return transition(c,'prepared','exchanging','authenticated',async x=>{const session=await transport.exchange(code,x.verifier);return session&&validProof(session.proof)?{session}:null;});}
 async function password(c,credentials){
  if(!enabled||typeof transport.password!=='function')return null;
  try{const ok=await query('start',[...args(c),activeKeyVersion,seal(c,'prepared',{kind:'password'})]);if(ok!==true)return null;
  return transition(c,'prepared','exchanging','authenticated',async x=>{if(x.kind!=='password')return null;const session=await transport.password(credentials);return session&&validProof(session.proof)?{session}:null;});}catch{return null;}
 }
 async function status(c){if(!enabled)return null;try{const r=await query('inspect',args(c));if(!r)return null;if(!['authenticated','challenged'].includes(r.stage))return{state:r.stage==='prepared'?'waiting':'busy'};const x=open(c,r),info=await transport.info(x.session);if(!info)return null;
  // Only masked account hint and permitted factor IDs leave server; never provider tokens or proof internals.
  return {state:info.unsupportedMfa?'unsupported':r.stage==='challenged'?'challenge':info.requiresMfa?'mfa':'ready',accountHint:info.accountHint,factors:info.requiresMfa?info.factors:[]};
 }catch{return null;}}
 async function challenge(c,factor){if(!uuid.test(factor??''))return null;return transition(c,'authenticated','challenging','challenged',async x=>{const info=await transport.info(x.session);if(!info?.requiresMfa||!info.factors.some(f=>f.id===factor))return null;const id=await transport.challengeMfa(x.session,factor);return id?{session:x.session,factor,challenge:id}:null;});}
 async function mfa(c,code){if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;return transition(c,'challenged','verifying','authenticated',async x=>{const session=await transport.verifyMfa(x.session,x.factor,x.challenge,code);return session&&validProof(session.proof)&&session.proof.aal==='aal2'?{session}:null;});}
 async function approve(c){
  if(!enabled)return null;let a;try{a=args(c);}catch{return null;}const lease=hash(gen()),r=await query('claim',[...a,'authenticated','consenting',lease]);if(!r)return null;
  try{const {session}=open(c,r),info=await transport.info(session);if(!info||info.requiresMfa||!validProof(info.proof)||!session.refresh||!/^[A-Za-z0-9._~-]{8,8192}$/.test(session.refresh))throw Error('Consent requires verified session');
   const p=info.proof,code=gen(),upstreamAad=Buffer.from(JSON.stringify(['upstream-refresh-v1',authorityKey,p.subject,p.session,p.aal,activeKeyVersion])),cipher=encrypt(session.refresh,upstreamAad);
   const result=await query('finish',[...a,lease,p.subject,p.session,p.aal,new Date(p.exp*1000),hash(code),activeKeyVersion,cipher]);if(result?.state!=='authorized')throw Error('Consent denied');
   return{...result,code};
  }catch{await query('abort',[...a,lease]);return null;}
 }
 async function deny(c){try{return await query('abort',[...args(c),null])===true;}catch{return false;}}
 return Object.freeze({start,callback,password,status,challenge,mfa,approve,deny,reap:async(limit=100)=>query('reap',[limit])});
}
