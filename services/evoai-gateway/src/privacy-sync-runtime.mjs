// Product-local erase preview and explicit fresh-login confirmation; default off.
// This does not erase the RAVDIC account, wallet, Telegram, attachments or backups.
import {normalizeCategories,decodeStored} from './sync-wire-v1.mjs';
import {createHmac,timingSafeEqual} from 'node:crypto';
const ns='ravdic_evoai_privacy_sync_v1',uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const exact=(v,k)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const queries=Object.freeze({
 request:'SELECT '+ns+'.request_erase($1::text,$2::text[],$3::text) AS value',
 status:'SELECT '+ns+'.status($1::text,$2::uuid) AS value',
 confirm:'SELECT '+ns+'.confirm($1::text,$2::uuid,$3::boolean,$4::text) AS value',
 cancel:'SELECT '+ns+'.cancel($1::text,$2::uuid) AS value',
 exportRequest:'SELECT '+ns+'.request_export($1::text,$2::text) AS value',
 exportStatus:'SELECT '+ns+'.export_status($1::text,$2::uuid) AS value',
 exportPage:'SELECT '+ns+'.export_page($1::text,$2::uuid,$3::text,$4::bigint,$5::integer) AS value',
 exportCancel:'SELECT '+ns+'.export_cancel($1::text,$2::uuid) AS value'
});
export function createPrivacySyncRuntime({pool,enabled=false,exportEnabled=false,exportCursorKey=null}){
 if(!pool||typeof pool.connect!=='function')throw Error('Explicit privacy pool required');
 if(exportEnabled&&(!enabled||!Buffer.isBuffer(exportCursorKey)||exportCursorKey.length!==32))throw Error('Explicit export approval and separate key required');
 const key=exportEnabled?Buffer.from(exportCursorKey):null,sign=s=>createHmac('sha256',key).update('evoai-export-v1|'+s).digest('base64url');
 function decode(s){if(s===null)return null;if(typeof s!=='string'||!/^x1\.[0-9]{1,16}\.[0-9a-f]{64}\.[A-Za-z0-9_-]{43}$/.test(s))throw Error('CURSOR');const [v,p,scope,mac]=s.split('.'),position=Number(p);if(!Number.isSafeInteger(position)||position<0||String(position)!==p||!timingSafeEqual(Buffer.from(mac),Buffer.from(sign([v,p,scope].join('.')))))throw Error('CURSOR');return{position,scope};}
 function encode(position,scope){if(!Number.isSafeInteger(position)||position<0||typeof scope!=='string'||! /^[a-f0-9]{64}$/.test(scope))throw Error('CURSOR');const s='x1.'+position+'.'+scope;return s+'.'+sign(s);}
 async function query(op,args){if(!enabled)return{status:503};const db=await pool.connect();let destroy=false;try{await db.query('BEGIN');await db.query('SET LOCAL ROLE ravdic_evoai_gateway');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");const r=await db.query({text:queries[op],values:args});await db.query('COMMIT');return r.rows[0]?.value??{status:503};}catch{try{await db.query('ROLLBACK');}catch{destroy=true;}return{status:503};}finally{db.release(destroy);}}
 const receipt=b=>typeof b?.receipt==='string'&&uuid.test(b.receipt);
 return Object.freeze({
  requestErase:async({bearer,body,idempotencyKey})=>{if(!enabled)return{status:503};if(!exact(body,['product','categories'])||body.product!=='evoai'||typeof idempotencyKey!=='string')return{status:400};let cats;try{cats=normalizeCategories(body.categories);if(!cats.length)return{status:400};}catch{return{status:400};}return query('request',[bearer,cats,idempotencyKey]);},
  eraseStatus:async({bearer,body})=>{if(!enabled)return{status:503};if(!exact(body,['product','receipt'])||body.product!=='evoai'||!receipt(body))return{status:400};return query('status',[bearer,body.receipt]);},
  confirmErase:async({bearer,body,idempotencyKey})=>{if(!enabled)return{status:503};if(!exact(body,['product','receipt','confirm'])||body.product!=='evoai'||!receipt(body)||body.confirm!==true||typeof idempotencyKey!=='string')return{status:400};return query('confirm',[bearer,body.receipt,true,idempotencyKey]);},
  cancelErase:async({bearer,body})=>{if(!enabled)return{status:503};if(!exact(body,['product','receipt'])||body.product!=='evoai'||!receipt(body))return{status:400};return query('cancel',[bearer,body.receipt]);},
  requestExport:async({bearer,body,idempotencyKey})=>{if(!exportEnabled)return{status:503};if(!exact(body,['product'])||body.product!=='evoai'||typeof idempotencyKey!=='string')return{status:400};return query('exportRequest',[bearer,idempotencyKey]);},
  exportStatus:async({bearer,body})=>{if(!exportEnabled)return{status:503};if(!exact(body,['product','receipt'])||body.product!=='evoai'||!receipt(body))return{status:400};return query('exportStatus',[bearer,body.receipt]);},
  exportPage:async({bearer,body})=>{if(!exportEnabled)return{status:503};if(!exact(body,['product','receipt','cursor','limit'])||body.product!=='evoai'||!receipt(body)||!Number.isInteger(body.limit)||body.limit<1||body.limit>50)return{status:400};let c;try{c=decode(body.cursor);}catch{return{status:400};}const r=await query('exportPage',[bearer,body.receipt,c?.scope??null,c?.position??0,body.limit]);if(r.status!==200)return r;
   try{const items=r.data.items.map(decodeStored);if(items.some(x=>x.deleted)||!Number.isSafeInteger(r.data.snapshotRevision)||r.data.snapshotRevision<0)throw Error('EXPORT');const data={cursor:encode(r.data.position,r.data.scope),more:r.data.more,items,snapshotRevision:r.data.snapshotRevision};if(Buffer.byteLength(JSON.stringify({version:1,data}))>12*1024*1024)return{status:503};return{status:200,data};}catch{return{status:503};}},
  cancelExport:async({bearer,body})=>{if(!exportEnabled)return{status:503};if(!exact(body,['product','receipt'])||body.product!=='evoai'||!receipt(body))return{status:400};return query('exportCancel',[bearer,body.receipt]);}
 });
}
