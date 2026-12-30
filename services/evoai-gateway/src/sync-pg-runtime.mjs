// Reviewed private adapter, disabled unless explicitly supplied by a future closed-pilot listener.
import {createCursorCodec,normalizeCategories,validateBatch,decodeStored} from './sync-wire-v1.mjs';
const schema='ravdic_evoai_sync_v1',uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const q=Object.freeze({
 identity:'SELECT '+schema+'.identity($1::text) AS value',
 consent:'SELECT '+schema+'.get_consent($1::text) AS value',
 configure:'SELECT '+schema+'.set_consent($1::text,$2::uuid,$3::text[],$4::text[],$5::text) AS value',
 push:'SELECT '+schema+'.push($1::text,$2::jsonb,$3::text) AS value',
 pull:'SELECT '+schema+'.pull($1::text,$2::text[],$3::text,$4::bigint,$5::integer) AS value'
});
const exact=(v,k)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
export function createSyncPgRuntime({pool,cursorKey,enabled=false}){
 if(!pool||typeof pool.connect!=='function')throw Error('Explicit database pool required');
 const codec=createCursorCodec(cursorKey);
 async function query(op,args){
  if(!enabled)return {status:503};
  const db=await pool.connect();let destroy=false;
  try{await db.query('BEGIN');await db.query('SET LOCAL ROLE ravdic_evoai_gateway');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");await db.query("SET LOCAL idle_in_transaction_session_timeout='10s'");
   const result=await db.query({text:q[op],values:args});await db.query('COMMIT');return result.rows[0]?.value??null;
  }catch{try{await db.query('ROLLBACK');}catch{destroy=true;}return {status:503};}finally{db.release(destroy);}
 }
 return Object.freeze({
  getConsent:async({bearer})=>query('consent',[bearer]),
  setConsent:async({bearer,body,idempotencyKey})=>{
   if(!enabled)return {status:503};if(!(exact(body,['expectedRevision','categories'])||exact(body,['expectedRevision','categories','sharedCategories']))||body.expectedRevision!==null&&!(typeof body.expectedRevision==='string'&&uuid.test(body.expectedRevision))||typeof idempotencyKey!=='string')return {status:400};
   let cats,shared;try{cats=normalizeCategories(body.categories);shared=normalizeCategories(Object.hasOwn(body,'sharedCategories')?body.sharedCategories:[]);if(shared.some(x=>!['memory','knowledge'].includes(x)||!cats.includes(x)))return {status:400};}catch{return {status:400};}
   return query('configure',[bearer,body.expectedRevision,cats,shared,idempotencyKey]);
  },
  push:async({bearer,body,idempotencyKey})=>{
   if(!enabled)return {status:503};if(!exact(body,['product','items'])||body.product!=='evoai')return {status:400};
   const context=await query('identity',[bearer]);if(context?.status)return context;if(!context)return {status:401};let items;
   try{items=validateBatch(body.items,context,idempotencyKey);}catch{return {status:400};}
   return query('push',[bearer,JSON.stringify(items),idempotencyKey]);
  },
  pull:async({bearer,body})=>{
   if(!enabled)return {status:503};if(!exact(body,['product','cursor','categories','limit'])||body.product!=='evoai'||!Number.isInteger(body.limit)||body.limit<1||body.limit>50)return {status:400};let cursor,cats;
   try{cursor=codec.decode(body.cursor);cats=normalizeCategories(body.categories);}catch{return {status:400};}
   const r=await query('pull',[bearer,cats,cursor?.scope??null,cursor?.position??0,body.limit]);if(r?.status!==200)return r??{status:503};
   try{const items=r.data.items.map(decodeStored),data={cursor:codec.encode(r.data.position,r.data.scope),more:r.data.more,items};if(Buffer.byteLength(JSON.stringify({version:1,data}))>12*1024*1024)return {status:503};return{status:200,data};}catch{return {status:503};}
  }
 });
}
