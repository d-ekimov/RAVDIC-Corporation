// Portable route boundary for review. Backend is injected; no host, database key or provider secret.
// Default disabled; no unimplemented route can produce a successful response.
const token=/^[A-Za-z0-9_-]{43}$/,id=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const noControl=/[\u0000-\u001f\u007f]/,text=(v,n)=>typeof v==='string'&&v.length>=1&&v.length<=n&&v===v.trim()&&!noControl.test(v),isId=v=>typeof v==='string'&&id.test(v),isUuid=v=>typeof v==='string'&&uuid.test(v),isToken=v=>typeof v==='string'&&token.test(v),int=v=>Number.isSafeInteger(v)&&v>=0;
const keys=(o,k)=>!!o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const redirect=v=>{if(typeof v!=='string'||!/^http:\/\/127[.]0[.]0[.]1:[1-9][0-9]{0,4}\/callback$/.test(v))return false;const p=Number(v.split(':')[2].split('/')[0]);return p>=1024&&p<=65535;};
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
 ['POST /v1/devices/revoke',{call:'revokeDevice',fields:['deviceId'],valid:b=>isId(b.deviceId)}]
]);
const resp=(status,data)=>new Response(status===200?JSON.stringify({version:1,data}):null,{status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff',...(status===200?{'content-type':'application/json; charset=utf-8'}:{})}});
async function readJson(req){const ct=req.headers.get('content-type')?.split(';')[0].trim().toLowerCase();if(ct!=='application/json')throw Error('type');const length=req.headers.get('content-length');if(length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>16384))throw Error('size');const reader=req.body?.getReader();if(!reader)throw Error('missing');let total=0,chunks=[];try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>16384){await reader.cancel();throw Error('size');}chunks.push(value);}const buf=new Uint8Array(total);let off=0;for(const c of chunks){buf.set(c,off);off+=c.byteLength;}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf));}finally{reader.releaseLock();}}
function validResponse(call,d){if(call==='health')return keys(d,['available'])&&d.available===true;
 if(call==='exchange'||call==='refresh')return keys(d,['userId','access','refresh','sessionId','expires','refreshExpires'])&&isUuid(d.userId)&&isToken(d.access)&&isToken(d.refresh)&&d.access!==d.refresh&&isUuid(d.sessionId)&&int(d.expires)&&int(d.refreshExpires)&&d.expires<=d.refreshExpires;
 if(call==='logout'||call==='revokeSessions'||call==='revokeDevice')return keys(d,['accepted'])&&d.accepted===true;
 const device=v=>keys(v,['deviceId','name','platform','version','registeredAt','lastActive','trusted','status'])&&isId(v.deviceId)&&text(v.name,64)&&text(v.platform,254)&&text(v.version,254)&&int(v.registeredAt)&&int(v.lastActive)&&typeof v.trusted==='boolean'&&['active','expired','revoked'].includes(v.status);
 if(call==='registerDevice'||call==='renameDevice')return device(d);
 if(call==='getDevices')return keys(d,['items'])&&Array.isArray(d.items)&&d.items.length<=100&&d.items.every(device);
 if(call==='getProfile'||call==='editProfile'){const required=['userId','displayName','registeredAt','status','verified','plan','methods','settings','revision'];const allowed=new Set([...required,'username','email','avatar','language','timezone','telegram']);return !!d&&Object.getPrototypeOf(d)===Object.prototype&&required.every(k=>Object.hasOwn(d,k))&&Object.keys(d).every(k=>allowed.has(k))&&isUuid(d.userId)&&text(d.displayName,80)&&int(d.registeredAt)&&['active','suspended','deleted'].includes(d.status)&&typeof d.verified==='boolean'&&isId(d.plan)&&Array.isArray(d.methods)&&d.methods.length<=10&&d.methods.every(isId)&&int(d.revision)&&!!d.settings&&Object.getPrototypeOf(d.settings)===Object.prototype&&Object.keys(d.settings).every(k=>['uiTheme','uiLanguage','currency'].includes(k)&&text(d.settings[k],254))&&['username','email','language','timezone','telegram'].every(k=>!Object.hasOwn(d,k)||d[k]===null||text(d[k],254))&&(!Object.hasOwn(d,'avatar')||d.avatar===null||typeof d.avatar==='string'&&/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]{4,131072}$/.test(d.avatar));}
 return false;}
export function createAccountBoundary({enabled=false,backend}){return async req=>{const u=new URL(req.url),r=routes.get(req.method+' '+u.pathname);if(!r||u.search)return resp(404);if(req.headers.get('x-ravdic-version')!=='1')return resp(400);if(!enabled||!backend||typeof backend[r.call]!=='function')return resp(503);let bearer=null,body=null,idem=null;if(!r.public){const match=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('authorization')??'');if(!match)return resp(401);bearer=match[1];}
 if(r.fields){idem=req.headers.get('idempotency-key');if(!isId(idem))return resp(400);try{body=await readJson(req);}catch{return resp(400);}if(!keys(body,r.fields)||!r.valid(body))return resp(400);}else if(req.body)return resp(400);
 try{const result=await backend[r.call]({bearer,body,idempotencyKey:idem});if(!result||!Number.isInteger(result.status))return resp(503);if(result.status!==200)return resp([400,401,403,409,429,503].includes(result.status)?result.status:503);return validResponse(r.call,result.data)?resp(200,result.data):resp(503);}catch{return resp(503);}
};}
