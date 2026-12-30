// Isolated Telegram bridge DB runtime. No root secrets loaded here.
// Caller must be a dedicated bot-specific service with a scoped DB login;
// the only trusted bot event source is the existing getMe-verified poller.
import {createHmac} from 'node:crypto';
const ns='ravdic_evoai_telegram_private';
const bots=Object.freeze({evo:'ravdic_evoai_telegram_evo',vexa:'ravdic_evoai_telegram_vexa'});
const exact=(v,k)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const sender=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&BigInt(v)<9007199254740992n;
const eventId=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const code=v=>typeof v==='string'&&/^[0-9]{6}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const valid=x=> exact(x,['op','sender'])&&['pending','proof_context'].includes(x.op)&&sender(x.sender)
 ||exact(x,['op','sender','updateId','linkHash'])&&x.op==='start'&&sender(x.sender)&&eventId(x.updateId)&&hex(x.linkHash)
 ||exact(x,['op','sender','updateId','code'])&&x.op==='code'&&sender(x.sender)&&eventId(x.updateId)&&code(x.code);
const pending=v=>exact(v,['attempt','linkHash','state'])&&uuid(v.attempt)&&hex(v.linkHash)&&['pending','ready'].includes(v.state);
const unavailable=()=>({status:'unavailable'});
const rejected=()=>({status:'rejected'});
const bad=()=>({status:'invalid'});
function proofMac(key,attempt,linkHash,digits){
 return createHmac('sha256',key).update(Buffer.concat([Buffer.from('ravdic-evoai-telegram-link-v2\0','ascii'),Buffer.from(attempt.replaceAll('-',''),'hex'),Buffer.from([0]),Buffer.from(linkHash,'hex'),Buffer.from([0]),Buffer.from(digits,'ascii')])).digest();
}
export function createBotIngressRuntime({pool,bot,proofKey,enabled=false}){
 if(!Object.hasOwn(bots,bot)||typeof enabled!=='boolean'||!pool||typeof pool.connect!=='function'||!Buffer.isBuffer(proofKey)||proofKey.length!==32)throw Error('BOT_INGRESS_CONFIG_INVALID');
 const key=Buffer.from(proofKey),role=bots[bot];
 const ops={pending:'SELECT '+ns+'.'+bot+'_pending($1::text) AS value',start:'SELECT '+ns+'.'+bot+'_start($1::text,$2::bigint,$3::bytea) AS value',code:'SELECT '+ns+'.'+bot+'_code($1::text,$2::bigint,$3::uuid,$4::bytea) AS value'};
 async function handle(request){
  if(!enabled)return unavailable();
  if(!valid(request))return bad();
  let db,destroy=false;
  try{
   db=await pool.connect();await db.query('BEGIN');await db.query('SET LOCAL ROLE '+role);
   await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");await db.query("SET LOCAL idle_in_transaction_session_timeout='10s'");
   const query=async(op,values)=>(await db.query({text:ops[op],values})).rows[0]?.value;
   let response;
   if(request.op==='start'){
    const v=await query('start',[request.sender,String(request.updateId),Buffer.from(request.linkHash,'hex')]);
    if(typeof v!=='boolean')throw Error('BRIDGE_RESPONSE');
    response=v?{status:'accepted'}:rejected();
   }else{
    const v=await query('pending',[request.sender]);
    if(v!==null&&!pending(v))throw Error('BRIDGE_RESPONSE');
    if(request.op==='pending')response={status:'ok',pending:v!==null&&v.state==='pending'};
    // Additive local-only proof privacy query: ready remains a protected proof context.
    // Preserve legacy pending=false for ready; no new SQL API or grants.
    else if(request.op==='proof_context')response={status:'ok',pending:v!==null};
    else if(v===null||v.state!=='pending')response=rejected();
    else{
     const mac=proofMac(key,v.attempt,v.linkHash,request.code),r=await query('code',[request.sender,String(request.updateId),v.attempt,mac]);
     if(typeof r!=='boolean')throw Error('BRIDGE_RESPONSE');
     response=r?{status:'accepted'}:rejected();
    }
   }
   await db.query('COMMIT');return response;
  }catch{if(db)try{await db.query('ROLLBACK')}catch{destroy=true;}return unavailable();}
  finally{if(db)db.release(destroy);}
 }
 return Object.freeze({handle});
}
