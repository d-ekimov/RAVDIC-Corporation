// Local-review event transport. Fixture payloads only; no provider, Telegram or client worker is started.
import {createHmac,timingSafeEqual} from 'node:crypto';
const ns='ravdic_evoai_events_private',uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,hex=/^[a-f0-9]{64}$/,id=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const exact=(v,k)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const queries=Object.freeze({
 consent:'SELECT '+ns+'.get_consent($1::text) AS value',
 config:'SELECT '+ns+'.set_consent($1::text,$2::uuid,$3::boolean,$4::text) AS value',
 pull:'SELECT '+ns+'.pull_fixture($1::text,$2::text) AS value',
 ack:'SELECT '+ns+'.ack_fixture($1::text,$2::text) AS value'
});
export function createEventFixtureRuntime({pool,cursorKey,enabled=false}){
 if(!pool||typeof pool.connect!=='function'||!Buffer.isBuffer(cursorKey)||cursorKey.length!==32)throw Error('Explicit fixture event configuration required');
 const key=Buffer.from(cursorKey),sign=s=>createHmac('sha256',key).update('evoai-events-v1|'+s).digest('base64url');
 function decode(s){if(s===null)return null;if(typeof s!=='string'||!/^e1\.[0-9a-f]{64}\.[A-Za-z0-9_-]{43}$/.test(s))throw Error('CURSOR');const [v,scope,mac]=s.split('.');if(!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(v+'.'+scope))))throw Error('CURSOR');return scope;}
 function encode(scope){if(typeof scope!=='string'||!hex.test(scope))throw Error('CURSOR');const s='e1.'+scope;return s+'.'+sign(s);}
 async function query(op,args){if(!enabled)return {status:503};const connection=await pool.connect();let destroy=false;try{await connection.query('BEGIN');await connection.query('SET LOCAL ROLE ravdic_evoai_gateway');await connection.query("SET LOCAL statement_timeout='5s'");await connection.query("SET LOCAL lock_timeout='2s'");const r=await connection.query({text:queries[op],values:args});await connection.query('COMMIT');return r.rows[0]?.value??{status:503};}catch{try{await connection.query('ROLLBACK');}catch{destroy=true;}return{status:503};}finally{connection.release(destroy);}}
 return Object.freeze({
  getConsent:async({bearer})=>query('consent',[bearer]),
  setConsent:async({bearer,body,idempotencyKey})=>{if(!enabled)return{status:503};if(!exact(body,['expectedRevision','enabled'])||body.expectedRevision!==null&&!(typeof body.expectedRevision==='string'&&uuid.test(body.expectedRevision))||typeof body.enabled!=='boolean'||typeof idempotencyKey!=='string')return{status:400};return query('config',[bearer,body.expectedRevision,body.enabled,idempotencyKey]);},
  pull:async({bearer,body})=>{if(!enabled)return{status:503};if(!exact(body,['cursor','product'])||body.product!=='evoai')return{status:400};let scope;try{scope=decode(body.cursor);}catch{return{status:400};}
   const r=await query('pull',[bearer,scope]);if(r.status!==200)return r;
   // This rehearsal never returns an unreviewed real notification payload.
   const items=r.data.items;if(!Array.isArray(items)||items.length>50||!items.every(x=>exact(x,['version','product','userId','eventId','owner','type','payload'])&&x.version===1&&x.product==='evoai'&&uuid.test(x.userId??'')&&id.test(x.eventId??'')&&['robot','waifu'].includes(x.owner)&&['message','state','result','reminder','memory','goal'].includes(x.type)&&exact(x.payload,['fixture'])&&typeof x.payload.fixture==='string'&&/^synthetic-[A-Za-z0-9_-]{1,64}$/.test(x.payload.fixture)))return{status:503};
   return{status:200,data:{cursor:encode(r.data.scope),more:r.data.more,items}};},
  ack:async({bearer,body,idempotencyKey})=>{if(!enabled)return{status:503};if(!exact(body,['eventId'])||typeof body.eventId!=='string'||!id.test(body.eventId)||['constructor','prototype'].includes(body.eventId)||idempotencyKey!==body.eventId)return{status:400};return query('ack',[bearer,body.eventId]);}
 });
}
