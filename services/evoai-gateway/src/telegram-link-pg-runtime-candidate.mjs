// Isolated Telegram HTTP adapter candidate. No server wiring or provider requests.
// codec.requestDigest uses a stable gateway-only digest domain across access refresh;
// codec.derive uses versioned gateway-only issue material and separate shared proof key.
// Both are injected; this module never obtains or persists raw secrets.
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
const ns='ravdic_evoai_telegram_private',uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,idem=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/,version=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const queries=Object.freeze({
 reserve:'SELECT '+ns+'.reserve_begin($1::text,$2::bytea,$3::uuid,$4::text,$5::timestamptz) AS value',
 commit:'SELECT '+ns+'.commit_begin($1::text,$2::bytea,$3::uuid,$4::text,$5::bytea,$6::bytea) AS value',
 status:'SELECT '+ns+'.link_status($1::text,$2::uuid) AS value',
 confirm:'SELECT '+ns+'.confirm_link($1::text,$2::uuid,$3::text) AS value',
 cancel:'SELECT '+ns+'.cancel_link($1::text,$2::uuid) AS value',
 unlink:'SELECT '+ns+'.unlink($1::text) AS value'
});
const fail=status=>({status}),accepted={status:200,data:{accepted:true}};
const isBytes=v=>Buffer.isBuffer(v)&&v.length===32;
const validReservation=r=>r&&Object.getPrototypeOf(r)===Object.prototype&&Object.keys(r).length===6&&uuid.test(r.userId)&&uuid.test(r.sessionId)&&uuid.test(r.attempt)&&version.test(r.keyVersion)&&Number.isSafeInteger(r.expires)&&r.expires>0&&typeof r.committed==='boolean';
export function createTelegramLinkPgRuntime({pool,codec,enabled=false}){
 if(!pool||typeof pool.connect!=='function')throw Error('Explicit database pool required');
 if(enabled&&(!codec||!version.test(codec.activeKeyVersion??'')||typeof codec.requestDigest!=='function'||typeof codec.derive!=='function'))throw Error('Explicit versioned Telegram issue codec required');
 async function query(op,args){
  if(!enabled)return fail(503);
  let db,destroy=false;
  try{db=await pool.connect();await db.query('BEGIN');await db.query('SET LOCAL ROLE ravdic_evoai_gateway');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");await db.query("SET LOCAL idle_in_transaction_session_timeout='10s'");const r=await db.query({text:queries[op],values:args});await db.query('COMMIT');return r.rows[0]?.value??null;}
  catch{if(db)try{await db.query('ROLLBACK');}catch{destroy=true;}return null;}finally{if(db)db.release(destroy);}
 }
 return Object.freeze({
  beginTelegram:async({bearer,body,idempotencyKey})=>{
   if(!enabled)return fail(503);if(!body||Object.getPrototypeOf(body)!==Object.prototype||Object.keys(body).length!==0||!idem.test(idempotencyKey??''))return fail(400);
   try{
    const digest=codec.requestDigest(idempotencyKey);if(!isBytes(digest))return fail(503);
    const reserved=await query('reserve',[bearer,digest,randomUUID(),codec.activeKeyVersion,new Date(Date.now()+240000)]);
    if(reserved?.status!==200)return reserved??fail(503);const r=reserved.data;
    if(!validReservation(r)||r.expires<=Date.now())return fail(409);
    const issued=codec.derive({attempt:r.attempt,sessionId:r.sessionId,requestDigest:Buffer.from(digest),keyVersion:r.keyVersion});
    if(!issued||typeof issued.link!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(issued.link)||typeof issued.code!=='string'||!/^\d{6}$/.test(issued.code)||!isBytes(issued.linkHash)||!isBytes(issued.codeMac)||!timingSafeEqual(createHash('sha256').update(issued.link,'ascii').digest(),issued.linkHash))return fail(503);
    const done=await query('commit',[bearer,digest,r.attempt,r.keyVersion,issued.linkHash,issued.codeMac]);
    if(done?.status!==200)return done??fail(503);const d=done.data;
    if(!d||d.userId!==r.userId||d.attempt!==r.attempt||d.expires!==r.expires||!['pending','ready'].includes(d.state))return fail(503);
    // Construct only the existing client response contract; internal metadata is never spread.
    return{status:200,data:{userId:d.userId,attempt:d.attempt,expires:d.expires,state:d.state,...(typeof d.identity==='string'?{identity:d.identity}:{}),code:issued.code,link:issued.link}};
   }catch{return fail(503);}
  },
  telegramStatus:async({bearer,body})=>!enabled?fail(503):!uuid.test(body?.attempt??'')?fail(400):(await query('status',[bearer,body.attempt]))??fail(503),
  confirmTelegram:async({bearer,body})=>!enabled?fail(503):!uuid.test(body?.attempt??'')||typeof body.identity!=='string'?fail(400):(await query('confirm',[bearer,body.attempt,body.identity]))??fail(503),
  cancelTelegram:async({bearer,body})=>{if(!enabled)return fail(503);if(!uuid.test(body?.attempt??''))return fail(400);const r=await query('cancel',[bearer,body.attempt]);return r===true?accepted:r===false?fail(403):fail(503);},
  unlinkTelegram:async({bearer})=>{if(!enabled)return fail(503);const r=await query('unlink',[bearer]);return r===true?accepted:r===false?fail(403):fail(503);}
 });
}
