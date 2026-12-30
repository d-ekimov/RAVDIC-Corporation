// Portable route boundary for review. Backend is injected; no host, database key or provider secret.
// Default disabled; no unimplemented route can produce a successful response.
const token=/^[A-Za-z0-9_-]{43}$/,id=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const noControl=/[\u0000-\u001f\u007f]/,text=(v,n)=>typeof v==='string'&&v.length>=1&&v.length<=n&&v===v.trim()&&!noControl.test(v),isId=v=>typeof v==='string'&&id.test(v),isUuid=v=>typeof v==='string'&&uuid.test(v),isToken=v=>typeof v==='string'&&token.test(v),int=v=>Number.isSafeInteger(v)&&v>=0;
const keys=(o,k)=>!!o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const redirect=v=>{if(typeof v!=='string'||!/^http:\/\/127[.]0[.]0[.]1:[1-9][0-9]{0,4}\/callback$/.test(v))return false;const p=Number(v.split(':')[2].split('/')[0]);return p>=1024&&p<=65535;};
const catSet=new Set(['profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality']);
const product=v=>v==='evoai',owner=v=>['robot','waifu','shared'].includes(v),character=v=>['robot','waifu'].includes(v);
const money=v=>typeof v==='string'&&/^-?(0|[1-9][0-9]{0,29})$/.test(v);
const currency=v=>typeof v==='string'&&/^[A-Z]{3}$/.test(v),scale=v=>Number.isSafeInteger(v)&&v>=0&&v<=9;
const cats=v=>Array.isArray(v)&&v.length<=12&&new Set(v).size===v.length&&v.every(x=>catSet.has(x));
const cursor=v=>v===null||text(v,300),plain=v=>!!v&&Object.getPrototypeOf(v)===Object.prototype;
const validChange=v=>keys(v,['version','product','userId','eventId','owner','category','recordId','digest','deleted','value','deviceId','baseRevision','consentEpoch'])&&v.version===1&&product(v.product)&&isUuid(v.userId)&&isId(v.eventId)&&owner(v.owner)&&catSet.has(v.category)&&text(v.recordId,300)&&typeof v.digest==='string'&&/^[a-f0-9]{64}$/.test(v.digest)&&typeof v.deleted==='boolean'&&(v.deleted?v.value===null:plain(v.value))&&isId(v.deviceId)&&int(v.baseRevision)&&isUuid(v.consentEpoch);
const validGenerate=b=>text(b.model,254)&&['text','voice','image'].includes(b.kind)&&character(b.owner)&&product(b.product)&&Array.isArray(b.messages)&&b.messages.length<=100&&b.messages.every(plain)&&Array.isArray(b.attachments)&&b.attachments.length<=16&&b.attachments.every(isId);
const routes=new Map([
 ['GET /v1/health',{call:'health',public:true}],
 ['POST /v1/auth/exchange',{call:'exchange',public:true,fields:['clientId','code','verifier','redirectUri'],valid:b=>b.clientId==='evoai-desktop'&&isToken(b.code)&&isToken(b.verifier)&&redirect(b.redirectUri)}],
 ['POST /v1/auth/refresh',{call:'refresh',public:true,fields:['refresh','sessionId'],valid:b=>isToken(b.refresh)&&isUuid(b.sessionId)}],
 ['POST /v1/auth/logout',{call:'logout',fields:['sessionId'],valid:b=>isUuid(b.sessionId)}],
 ['POST /v1/sessions/revoke',{call:'revokeSessions',fields:['deviceId'],valid:b=>isId(b.deviceId)}],
 ['GET /v1/profile',{call:'getProfile'}],
 ['PATCH /v1/profile',{call:'editProfile',fields:['displayName','revision'],valid:b=>text(b.displayName,80)&&int(b.revision)}],
 ['GET /v1/devices',{call:'getDevices'}],
 ['POST /v1/devices',{call:'registerDevice',fields:['deviceId','name','platform','version'],valid:b=>isId(b.deviceId)&&text(b.name,64)&&text(b.platform,254)&&text(b.version,254)}],
 ['PATCH /v1/devices',{call:'renameDevice',fields:['deviceId','name'],valid:b=>isId(b.deviceId)&&text(b.name,64)}],
 ['POST /v1/devices/revoke',{call:'revokeDevice',fields:['deviceId'],valid:b=>isId(b.deviceId)}],
 ['GET /v1/balance',{call:'getBalance'}],
 ['GET /v1/transactions',{call:'getTransactions'}],
 ['GET /v1/usage',{call:'getUsage'}],
 ['GET /v1/subscription',{call:'getSubscription'}],
 ['GET /v1/entitlements',{call:'getEntitlements'}],
 ['GET /v1/models',{call:'getModels'}],
 ['POST /v1/telegram/link',{call:'beginTelegram',fields:[],valid:()=>true}],
 ['DELETE /v1/telegram/link',{call:'unlinkTelegram',fields:[],valid:()=>true}],
 ['POST /v1/telegram/status',{call:'telegramStatus',fields:['attempt'],valid:b=>isId(b.attempt)}],
 ['POST /v1/telegram/confirm',{call:'confirmTelegram',fields:['attempt','identity'],valid:b=>isId(b.attempt)&&text(b.identity,254)}],
 ['POST /v1/telegram/cancel',{call:'cancelTelegram',fields:['attempt'],valid:b=>isId(b.attempt)}],
 ['GET /v1/sync/consent',{call:'syncGetConsent'}],
 ['POST /v1/sync/consent',{call:'syncSetConsent',fields:['expectedRevision','categories'],valid:b=>(b.expectedRevision===null||isUuid(b.expectedRevision))&&cats(b.categories)}],
 ['POST /v1/sync/pull',{call:'syncPull',fields:['cursor','categories','product','limit'],valid:b=>cursor(b.cursor)&&cats(b.categories)&&product(b.product)&&b.limit===50}],
 ['POST /v1/sync/push',{call:'syncPush',fields:['product','items'],valid:b=>product(b.product)&&Array.isArray(b.items)&&b.items.length>=1&&b.items.length<=25&&b.items.every(validChange),projection:'sync',maxBody:12*1024*1024}],
 ['GET /v1/events/consent',{call:'eventsGetConsent'}],
 ['POST /v1/events/consent',{call:'eventsSetConsent',fields:['expectedRevision','enabled'],valid:b=>(b.expectedRevision===null||isUuid(b.expectedRevision))&&typeof b.enabled==='boolean'}],
 ['POST /v1/events/pull',{call:'eventsPull',fields:['product','cursor'],valid:b=>product(b.product)&&cursor(b.cursor)}],
 ['POST /v1/events/ack',{call:'eventsAck',fields:['eventId'],valid:b=>isId(b.eventId)}],
 ['POST /v1/privacy/erase',{call:'privacyErase',fields:['product','categories'],valid:b=>product(b.product)&&cats(b.categories)&&b.categories.length>0}],
 ['POST /v1/privacy/account',{call:'privacyAccount',fields:['product'],valid:b=>product(b.product)}],
 ['POST /v1/privacy/export',{call:'privacyExport',fields:['product'],valid:b=>product(b.product)}],
 ['POST /v1/ai/generate',{call:'generate',fields:['model','kind','owner','product','messages','attachments'],valid:validGenerate,projection:'model'}],
 ['POST /v1/ai/stream',{call:'stream',fields:['model','kind','owner','product','messages','attachments'],valid:validGenerate,projection:'model',stream:true}]
]);
const resp=(status,data)=>new Response(status===200?JSON.stringify({version:1,data}):null,{status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff',...(status===200?{'content-type':'application/json; charset=utf-8'}:{})}});
async function readJson(req,max=16384){const ct=req.headers.get('content-type')?.split(';')[0].trim().toLowerCase();if(ct!=='application/json')throw Error('type');const length=req.headers.get('content-length');if(length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>max))throw Error('size');const reader=req.body?.getReader();if(!reader)throw Error('missing');let total=0,chunks=[];try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw Error('size');}chunks.push(value);}const buf=new Uint8Array(total);let off=0;for(const c of chunks){buf.set(c,off);off+=c.byteLength;}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf));}finally{reader.releaseLock();}}
function validResponse(call,d){if(call==='health')return keys(d,['available'])&&d.available===true;
 if(call==='exchange'||call==='refresh')return keys(d,['userId','access','refresh','sessionId','expires','refreshExpires'])&&isUuid(d.userId)&&isToken(d.access)&&isToken(d.refresh)&&d.access!==d.refresh&&isUuid(d.sessionId)&&int(d.expires)&&int(d.refreshExpires)&&d.expires<=d.refreshExpires;
 if(call==='logout'||call==='revokeSessions'||call==='revokeDevice')return keys(d,['accepted'])&&d.accepted===true;
 const device=v=>keys(v,['deviceId','name','platform','version','registeredAt','lastActive','trusted','status'])&&isId(v.deviceId)&&text(v.name,64)&&text(v.platform,254)&&text(v.version,254)&&int(v.registeredAt)&&int(v.lastActive)&&typeof v.trusted==='boolean'&&['active','expired','revoked'].includes(v.status);
 if(call==='registerDevice'||call==='renameDevice')return device(d);
 if(call==='getDevices')return keys(d,['items'])&&Array.isArray(d.items)&&d.items.length<=100&&d.items.every(device);
 if(call==='getProfile'||call==='editProfile'){const required=['userId','displayName','registeredAt','status','verified','plan','methods','settings','revision'];const allowed=new Set([...required,'username','email','avatar','language','timezone','telegram']);return !!d&&Object.getPrototypeOf(d)===Object.prototype&&required.every(k=>Object.hasOwn(d,k))&&Object.keys(d).every(k=>allowed.has(k))&&isUuid(d.userId)&&text(d.displayName,80)&&int(d.registeredAt)&&['active','suspended','deleted'].includes(d.status)&&typeof d.verified==='boolean'&&isId(d.plan)&&Array.isArray(d.methods)&&d.methods.length<=10&&d.methods.every(isId)&&int(d.revision)&&!!d.settings&&Object.getPrototypeOf(d.settings)===Object.prototype&&Object.keys(d.settings).every(k=>['uiTheme','uiLanguage','currency'].includes(k)&&text(d.settings[k],254))&&['username','email','language','timezone','telegram'].every(k=>!Object.hasOwn(d,k)||d[k]===null||text(d[k],254))&&(!Object.hasOwn(d,'avatar')||d.avatar===null||typeof d.avatar==='string'&&/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]{4,131072}$/.test(d.avatar));}
 if(call==='getBalance')return keys(d,['currency','scale','available','reserved','at'])&&currency(d.currency)&&scale(d.scale)&&money(d.available)&&money(d.reserved)&&int(d.at);
 if(call==='getTransactions'||call==='getUsage')return keys(d,['items'])&&Array.isArray(d.items)&&d.items.length<=200&&d.items.every(v=>plain(v)&&['amount','at','category','currency','scale'].every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>['amount','at','category','currency','scale','owner'].includes(k))&&money(v.amount)&&int(v.at)&&isId(v.category)&&currency(v.currency)&&scale(v.scale)&&(!Object.hasOwn(v,'owner')||character(v.owner)));
 if(call==='getSubscription')return keys(d,['plan','status','until'])&&isId(d.plan)&&['active','expired','cancelled','none'].includes(d.status)&&(d.until===null||int(d.until));
 if(call==='getEntitlements')return plain(d)&&['features','until','revision'].every(k=>Object.hasOwn(d,k))&&Object.keys(d).every(k=>['features','until','revision','plans'].includes(k))&&Array.isArray(d.features)&&d.features.length<=200&&d.features.every(isId)&&int(d.until)&&int(d.revision)&&(!Object.hasOwn(d,'plans')||Array.isArray(d.plans)&&d.plans.length<=15&&d.plans.every(p=>keys(p,['name','features'])&&isId(p.name)&&Array.isArray(p.features)&&p.features.length<=200&&p.features.every(isId)));
 if(call==='getModels')return keys(d,['items'])&&Array.isArray(d.items)&&d.items.length<=200&&d.items.every(v=>plain(v)&&['model','feature','kinds'].every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>['model','feature','kinds','estimateMicros'].includes(k))&&text(v.model,254)&&isId(v.feature)&&Array.isArray(v.kinds)&&v.kinds.length<=200&&v.kinds.every(k=>['text','voice','image'].includes(k))&&(!Object.hasOwn(v,'estimateMicros')||money(v.estimateMicros)));
 if(['unlinkTelegram','cancelTelegram','eventsAck','privacyErase','privacyAccount','privacyExport'].includes(call))return plain(d)&&Object.keys(d).every(k=>['accepted','receipt'].includes(k))&&d.accepted===true&&(!Object.hasOwn(d,'receipt')||isId(d.receipt));
 if(['beginTelegram','telegramStatus','confirmTelegram'].includes(call)){const required=['userId','attempt','expires','state'];return plain(d)&&required.every(k=>Object.hasOwn(d,k))&&Object.keys(d).every(k=>[...required,'identity','code','link'].includes(k))&&isUuid(d.userId)&&isId(d.attempt)&&int(d.expires)&&['pending','ready','linked','expired','cancelled'].includes(d.state)&&(!Object.hasOwn(d,'identity')||d.identity===null||text(d.identity,254))&&(call!=='beginTelegram'||typeof d.code==='string'&&/^[0-9]{6}$/.test(d.code)&&typeof d.link==='string'&&/^[A-Za-z0-9_-]{10,64}$/.test(d.link))&&(!Object.hasOwn(d,'code')||text(d.code,254))&&(!Object.hasOwn(d,'link')||text(d.link,254));}
 if(call==='syncGetConsent'||call==='syncSetConsent')return keys(d,['revision','epochs','availableCategories'])&&(d.revision===null||isUuid(d.revision))&&plain(d.epochs)&&cats(d.availableCategories)&&Object.keys(d.epochs).every(k=>d.availableCategories.includes(k)&&isUuid(d.epochs[k]));
 if(call==='eventsGetConsent'||call==='eventsSetConsent')return keys(d,['revision','enabled'])&&(d.revision===null||isUuid(d.revision))&&typeof d.enabled==='boolean';
 if(call==='syncPush')return keys(d,['items'])&&Array.isArray(d.items)&&d.items.length<=25&&d.items.every(v=>keys(v,['eventId','digest','revision'])&&isId(v.eventId)&&typeof v.digest==='string'&&/^[a-f0-9]{64}$/.test(v.digest)&&int(v.revision)&&v.revision>0);
 if(call==='syncPull'||call==='eventsPull'){if(!keys(d,['cursor','more','items'])||!text(d.cursor,300)||typeof d.more!=='boolean'||!Array.isArray(d.items)||d.items.length>50)return false;
  if(call==='eventsPull')return d.items.every(v=>plain(v)&&['version','product','userId','eventId','owner','type'].every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>['version','product','userId','eventId','owner','type','payload'].includes(k))&&v.version===1&&product(v.product)&&isUuid(v.userId)&&isId(v.eventId)&&character(v.owner)&&['message','state','result','reminder','memory','goal'].includes(v.type)&&(!Object.hasOwn(v,'payload')||plain(v.payload)));
  return d.items.every(v=>plain(v)&&['version','product','userId','eventId','owner','category','recordId','digest','deleted','value','revision'].every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>['version','product','userId','eventId','owner','category','recordId','digest','deleted','value','revision','deviceId','baseRevision'].includes(k))&&v.version===1&&product(v.product)&&isUuid(v.userId)&&isId(v.eventId)&&owner(v.owner)&&catSet.has(v.category)&&text(v.recordId,300)&&typeof v.digest==='string'&&/^[a-f0-9]{64}$/.test(v.digest)&&typeof v.deleted==='boolean'&&(v.deleted?v.value===null:plain(v.value))&&int(v.revision)&&v.revision>0&&(!Object.hasOwn(v,'deviceId')||isId(v.deviceId))&&(!Object.hasOwn(v,'baseRevision')||int(v.baseRevision)));
 }
 if(call==='generate')return plain(d)&&Object.keys(d).every(k=>['requestId','reply','costMicros'].includes(k))&&isId(d.requestId)&&typeof d.reply==='string'&&d.reply.length<=2000000&&(!Object.hasOwn(d,'costMicros')||money(d.costMicros));
 return false;}
export function createAccountBoundary({enabled=false,backend,projectionValidators={}}){return async req=>{const u=new URL(req.url),r=routes.get(req.method+' '+u.pathname);if(!r||u.search)return resp(404);if(req.headers.get('x-ravdic-version')!=='1')return resp(400);if(!enabled||r.stream||!backend||typeof backend[r.call]!=='function')return resp(503);let bearer=null,body=null,idem=null;if(!r.public){const match=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('authorization')??'');if(!match)return resp(401);bearer=match[1];}
 if(r.fields){idem=req.headers.get('idempotency-key');if(!isId(idem))return resp(400);try{body=await readJson(req,r.maxBody);}catch{return resp(400);}if(!keys(body,r.fields)||!r.valid(body))return resp(400);if(r.projection){try{if(typeof projectionValidators[r.projection]!=='function')return resp(503);if(!await projectionValidators[r.projection](body))return resp(r.projection==='sync'?400:503);}catch{return resp(503);}}}else if(req.body)return resp(400);
 try{const result=await backend[r.call]({bearer,body,idempotencyKey:idem});if(!result||!Number.isInteger(result.status))return resp(503);if(result.status!==200)return resp([400,401,403,409,429,503].includes(result.status)?result.status:503);return validResponse(r.call,result.data)?resp(200,result.data):resp(503);}catch{return resp(503);}
};}
