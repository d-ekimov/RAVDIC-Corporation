// Product-local erase preview and explicit fresh-login confirmation; default off.
// This does not erase the RAVDIC account, wallet, Telegram, attachments or backups.
import {normalizeCategories} from './sync-wire-v1.mjs';
const ns='ravdic_evoai_privacy_sync_v1',uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const exact=(v,k)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const queries=Object.freeze({
 request:'SELECT '+ns+'.request_erase($1::text,$2::text[],$3::text) AS value',
 status:'SELECT '+ns+'.status($1::text,$2::uuid) AS value',
 confirm:'SELECT '+ns+'.confirm($1::text,$2::uuid,$3::boolean,$4::text) AS value',
 cancel:'SELECT '+ns+'.cancel($1::text,$2::uuid) AS value'
});
export function createPrivacySyncRuntime({pool,enabled=false}){
 if(!pool||typeof pool.connect!=='function')throw Error('Explicit privacy pool required');
 async function query(op,args){if(!enabled)return{status:503};const db=await pool.connect();let destroy=false;try{await db.query('BEGIN');await db.query('SET LOCAL ROLE ravdic_evoai_gateway');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");const r=await db.query({text:queries[op],values:args});await db.query('COMMIT');return r.rows[0]?.value??{status:503};}catch{try{await db.query('ROLLBACK');}catch{destroy=true;}return{status:503};}finally{db.release(destroy);}}
 const receipt=b=>typeof b?.receipt==='string'&&uuid.test(b.receipt);
 return Object.freeze({
  requestErase:async({bearer,body,idempotencyKey})=>{if(!enabled)return{status:503};if(!exact(body,['product','categories'])||body.product!=='evoai'||typeof idempotencyKey!=='string')return{status:400};let cats;try{cats=normalizeCategories(body.categories);if(!cats.length)return{status:400};}catch{return{status:400};}return query('request',[bearer,cats,idempotencyKey]);},
  eraseStatus:async({bearer,body})=>{if(!enabled)return{status:503};if(!exact(body,['product','receipt'])||body.product!=='evoai'||!receipt(body))return{status:400};return query('status',[bearer,body.receipt]);},
  confirmErase:async({bearer,body,idempotencyKey})=>{if(!enabled)return{status:503};if(!exact(body,['product','receipt','confirm'])||body.product!=='evoai'||!receipt(body)||body.confirm!==true||typeof idempotencyKey!=='string')return{status:400};return query('confirm',[bearer,body.receipt,true,idempotencyKey]);},
  cancelErase:async({bearer,body})=>{if(!enabled)return{status:503};if(!exact(body,['product','receipt'])||body.product!=='evoai'||!receipt(body))return{status:400};return query('cancel',[bearer,body.receipt]);}
 });
}
