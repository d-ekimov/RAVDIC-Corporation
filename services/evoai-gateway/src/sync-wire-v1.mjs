// Server-side wire compatibility. JSON field order is part of the v1 integrity digest.
// Database stores the exact serialized event tuple (text), never reserializes it from JSONB.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const ID=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/,HEX=/^[a-f0-9]{64}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const keys=['version','product','userId','eventId','owner','category','recordId','digest','deleted','value','deviceId','baseRevision','consentEpoch'];
export const categories=Object.freeze(['profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality']);
const actors=['robot','waifu'],singleton=new Set(['profile','settings','emotion','personality']),shared=new Set(['profile','settings','room']);
const plain=v=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const exact=(v,k)=>plain(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const safeInt=v=>Number.isSafeInteger(v)&&v>=0;
const string=(v,min,max)=>typeof v==='string'&&v.length>=min&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
const maxBytes=12*1024*1024;
function ownerAllowed(c,o){return shared.has(c)?o==='shared':c==='knowledge'?[...actors,'shared'].includes(o):actors.includes(o);}
function validRecord(c,id){return string(id,1,300)&&(!singleton.has(c)||id==='main');}
export function eventWire(r){return JSON.stringify(['evoai',r.userId,r.category,r.owner,r.recordId,r.deleted,r.value]);}
export function eventDigest(r){return hash(eventWire(r));}
export function batchKey(items){return hash(JSON.stringify(items.map(r=>r.eventId)));}
export function normalizeCategories(v){if(!Array.isArray(v)||v.length>12||new Set(v).size!==v.length||v.some(x=>!categories.includes(x)))throw Error('CATEGORY_INVALID');return [...v].sort();}
export function validateValue(category,recordId,deleted,value){
 if(typeof deleted!=='boolean'||deleted!==(value===null))throw Error('PROJECTION_INVALID');
 // Only fully bounded, reviewed categories are admitted by this initial closed pilot.
 // Other projection schemas remain disabled until their actual client validators are reviewed.
 if(category!=='emotion')throw Error('CATEGORY_NOT_READY');
 if(deleted)return;
 if(!exact(value,['name','level','at'])||!string(value.name,1,64)||!Number.isFinite(value.level)||!safeInt(value.at))throw Error('PROJECTION_INVALID');
}
export function validateChange(r,{userId,deviceId}){
 if(!exact(r,keys)||r.version!==1||r.product!=='evoai'||r.userId!==userId||r.deviceId!==deviceId||!ID.test(userId??'')||!ID.test(deviceId??'')||typeof r.eventId!=='string'||!ID.test(r.eventId)||!categories.includes(r.category)||!ownerAllowed(r.category,r.owner)||!validRecord(r.category,r.recordId)||!safeInt(r.baseRevision)||typeof r.digest!=='string'||!HEX.test(r.digest)||typeof r.consentEpoch!=='string'||!UUID.test(r.consentEpoch))throw Error('ENVELOPE_INVALID');
 validateValue(r.category,r.recordId,r.deleted,r.value);
 const wire=eventWire(r);if(Buffer.byteLength(wire)>maxBytes||hash(wire)!==r.digest)throw Error('INTEGRITY');
 return {eventId:r.eventId,owner:r.owner,category:r.category,recordId:r.recordId,digest:r.digest,deleted:r.deleted,deviceId:r.deviceId,baseRevision:r.baseRevision,consentEpoch:r.consentEpoch,wire};
}
export function validateBatch(items,context,idempotencyKey){
 if(!Array.isArray(items)||items.length<1||items.length>25||typeof idempotencyKey!=='string'||!HEX.test(idempotencyKey)||new Set(items.map(x=>x?.eventId)).size!==items.length||Buffer.byteLength(JSON.stringify(items))>maxBytes||batchKey(items)!==idempotencyKey)throw Error('BATCH_INVALID');
 return items.map(x=>validateChange(x,context));
}
export function decodeStored(r){
 if(!plain(r)||typeof r.wire!=='string'||Buffer.byteLength(r.wire)>maxBytes||!HEX.test(r.digest??'')||hash(r.wire)!==r.digest||!safeInt(r.revision)||r.revision===0||!safeInt(r.baseRevision)||typeof r.eventId!=='string'||!ID.test(r.eventId)||!ID.test(r.userId??'')||!ID.test(r.deviceId??''))throw Error('STORED_INTEGRITY');
 const v=JSON.parse(r.wire);if(!Array.isArray(v)||v.length!==7||v[0]!=='evoai'||v[1]!==r.userId||v[2]!==r.category||v[3]!==r.owner||v[4]!==r.recordId||v[5]!==r.deleted||!ownerAllowed(r.category,r.owner)||!validRecord(r.category,r.recordId)||JSON.stringify(v)!==r.wire)throw Error('STORED_INTEGRITY');
 validateValue(r.category,r.recordId,r.deleted,v[6]);
 return {version:1,product:'evoai',userId:r.userId,eventId:r.eventId,owner:r.owner,category:r.category,recordId:r.recordId,digest:r.digest,deleted:r.deleted,value:v[6],deviceId:r.deviceId,baseRevision:r.baseRevision,revision:r.revision};
}
export function createCursorCodec(secret){
 if(!Buffer.isBuffer(secret)||secret.length!==32)throw Error('CURSOR_KEY_REQUIRED');
 const key=Buffer.from(secret),sign=s=>createHmac('sha256',key).update('evoai-sync-v1|'+s).digest('base64url');
 return Object.freeze({encode(position,scope){if(!safeInt(position)||typeof scope!=='string'||!HEX.test(scope))throw Error('CURSOR_INVALID');const p='v1.'+position+'.'+scope;return p+'.'+sign(p);},
 decode(cursor){if(cursor===null)return null;if(typeof cursor!=='string'||!/^v1\.[0-9]{1,16}\.[0-9a-f]{64}\.[A-Za-z0-9_-]{43}$/.test(cursor))throw Error('CURSOR_INVALID');const [v,p,scope,sig]=cursor.split('.'),position=Number(p);if(!safeInt(position)||String(position)!==p||!timingSafeEqual(Buffer.from(sig),Buffer.from(sign([v,p,scope].join('.')))))throw Error('CURSOR_INVALID');return {position,scope};}});
}
