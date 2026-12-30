// Same-origin server BFF routes. All browser responses omit provider credentials.
import {passwordInput} from './password-input.mjs';
const tok=/^[A-Za-z0-9_-]{43}$/,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const names=['__Host-ravdic-flow','__Host-ravdic-csrf'],attrs='; Path=/; Secure; HttpOnly; SameSite=Lax';
const exact=(v,k)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
function cookies(req){const values={};for(const part of(req.headers.get('cookie')??'').split(';')){const [key,val]=part.trim().split('=');if(names.includes(key)){if(Object.hasOwn(values,key))return null;values[key]=val;}}return names.every(k=>tok.test(values[k]??''))?{nonce:values[names[0]],csrf:values[names[1]]}:null;}
function response(status,data=null,extra={}){return new Response(data===null?null:JSON.stringify({version:1,data}),{status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; frame-ancestors 'none'",...(data===null?{}:{'content-type':'application/json; charset=utf-8'}),...extra}});}
function clear(r){for(const name of names)r.headers.append('set-cookie',name+'=; Max-Age=0'+attrs);return r;}
async function body(req){if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw Error('type');const length=req.headers.get('content-length');if(length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>4096))throw Error('size');const reader=req.body?.getReader();if(!reader)throw Error('body');let n=0,parts=[];try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>4096){await reader.cancel();throw Error('size');}parts.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));}finally{reader.releaseLock();}}
function loopback(uri){if(typeof uri!=='string'||!/^http:\/\/127[.]0[.]0[.]1:[1-9][0-9]{0,4}\/callback$/.test(uri))return false;const p=Number(uri.split(':')[2].split('/')[0]);return p>=1024&&p<=65535;}
export function createBffBrowserBoundary({enabled=false,origin,authBase,loginPath='/evoai/login',bff,localFixture=false,passwordEnabled=false}){
 const base=new URL(origin),auth=new URL(authBase),local=u=>u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname);
 if(base.pathname!=='/'||base.username||base.password||base.search||base.hash||auth.pathname!=='/auth/v1'||auth.username||auth.password||auth.search||auth.hash||(!localFixture&&(base.protocol!=='https:'||auth.protocol!=='https:'))||(localFixture&&(!local(base)||!local(auth)||auth.port!=='54321'))||loginPath!=='/evoai/login')throw Error('Fixed BFF origins required');
 if(enabled&&(!bff||!['start','callback','status','challenge','mfa','approve','deny'].every(x=>typeof bff[x]==='function')))throw Error('BFF dependencies required');
 if(passwordEnabled&&(!enabled||typeof bff.password!=='function'))throw Error('Explicit password dependency required');
 const routes=new Set(['POST /evoai/auth/start',...(passwordEnabled?['POST /evoai/auth/password']:[]),'GET /evoai/auth/callback','GET /evoai/auth/status','POST /evoai/auth/mfa/challenge','POST /evoai/auth/mfa/verify','POST /evoai/auth/consent']);
 const external=url=>{try{const u=new URL(url),expected=['provider','redirect_to','code_challenge','code_challenge_method','prompt'];return u.origin===auth.origin&&u.pathname===auth.pathname+'/authorize'&&!u.username&&!u.password&&!u.hash&&[...u.searchParams.keys()].length===expected.length&&expected.every(k=>u.searchParams.getAll(k).length===1)&&u.searchParams.get('provider')==='google'&&u.searchParams.get('redirect_to')===base.origin+'/evoai/auth/callback'&&tok.test(u.searchParams.get('code_challenge')??'')&&u.searchParams.get('code_challenge_method')==='s256'&&u.searchParams.get('prompt')==='select_account';}catch{return false;}};
 return async req=>{const u=new URL(req.url),route=req.method+' '+u.pathname;if(u.origin!==base.origin||!routes.has(route))return response(404);if(!enabled)return response(503);const c=cookies(req);
 try{
  if(route==='GET /evoai/auth/callback'){
   const allowed=['code','sb_flow_id'],code=u.searchParams.get('code');
   const valid=c&&typeof code==='string'&&uuid.test(code)&&u.searchParams.getAll('code').length===1&&[...u.searchParams.keys()].every(k=>allowed.includes(k))&&u.searchParams.getAll('sb_flow_id').length<=1&&(!u.searchParams.has('sb_flow_id')||uuid.test(u.searchParams.get('sb_flow_id')));
   if(valid&&await bff.callback(c,code)===true)return response(303,null,{location:loginPath});
   if(valid){const prior=await bff.status(c);if(prior&&['busy','mfa','challenge','ready','unsupported'].includes(prior.state))return response(303,null,{location:loginPath});}
   if(c)await bff.deny(c);return clear(response(303,null,{location:loginPath}));
  }
  if(u.search)return response(400);if(!c)return response(401);
  const site=req.headers.get('sec-fetch-site');if(site&&site!=='same-origin'&&site!=='none')return response(403);
  if(route==='GET /evoai/auth/status'){
   const originHeader=req.headers.get('origin');if(originHeader&&originHeader!==base.origin)return response(403);
   const v=await bff.status(c);if(!v)return response(403);
   const validState=['waiting','busy','mfa','unsupported','challenge','ready'].includes(v.state);
   if(!validState||!Object.keys(v).every(k=>['state','accountHint','factors'].includes(k))||Object.hasOwn(v,'accountHint')&&v.accountHint!==null&&(typeof v.accountHint!=='string'||v.accountHint.length>254)||Object.hasOwn(v,'factors')&&(!Array.isArray(v.factors)||v.factors.length>20||!v.factors.every(f=>exact(f,['id','type'])&&uuid.test(f.id)&&f.type==='totp')))return response(503);
   return response(200,v);
  }
  if(req.headers.get('origin')!==base.origin)return response(403);let b;try{b=await body(req);}catch{return response(400);}
  if(!b||b.csrf!==c.csrf||!tok.test(b.csrf??''))return response(403);
  if(route==='POST /evoai/auth/password'){const v=passwordInput(b);if(!v)return response(400);return await bff.password(c,v)===true?response(200,{accepted:true}):response(403);}
  if(route==='POST /evoai/auth/start'){if(!exact(b,['csrf']))return response(400);const v=await bff.start(c);if(!v||!external(v.authorizationUrl))return response(403);return response(200,{authorizationUrl:v.authorizationUrl});}
  if(route==='POST /evoai/auth/mfa/challenge'){if(!exact(b,['csrf','factorId'])||!uuid.test(b.factorId??''))return response(400);return await bff.challenge(c,b.factorId)===true?response(200,{accepted:true}):clear(response(403));}
  if(route==='POST /evoai/auth/mfa/verify'){if(!exact(b,['csrf','code'])||typeof b.code!=='string'||!/^\d{6}$/.test(b.code))return response(400);return await bff.mfa(c,b.code)===true?response(200,{accepted:true}):clear(response(403));}
  if(!exact(b,['csrf','decision'])||!['approve','deny'].includes(b.decision))return response(400);
  if(b.decision==='deny'){await bff.deny(c);return clear(response(200,{accepted:true}));}
  const v=await bff.approve(c);if(!v||v.state!=='authorized'||!loopback(v.redirectUri)||!tok.test(v.code??'')||!tok.test(v.callbackState??''))return clear(response(403));
  const cb=new URL(v.redirectUri);cb.searchParams.set('code',v.code);cb.searchParams.set('state',v.callbackState);return clear(response(200,{redirectUri:cb.toString()}));
 }catch{return response(503);}
 };
}
