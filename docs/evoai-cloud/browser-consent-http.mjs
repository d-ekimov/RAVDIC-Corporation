// Portable browser boundary for the first-party gateway. Not a hosted login page.
// Same-origin UI authenticates with the existing RAVDIC IdP and calls consent POST.
// The only callback delivered to desktop is a one-time proof-bound code and state.
const token=/^[A-Za-z0-9_-]{43}$/,fields=['client_id','response_type','redirect_uri','state','method','code_challenge_method','code_challenge'];
const cookieNames=['__Host-ravdic-flow','__Host-ravdic-csrf'],attrs='; Path=/; Secure; HttpOnly; SameSite=Lax';
const validUri=v=>typeof v==='string'&&/^http:\/\/127[.]0[.]0[.]1:[1-9][0-9]{0,4}\/callback$/.test(v)&&Number(v.split(':')[2].split('/')[0])>=1024&&Number(v.split(':')[2].split('/')[0])<=65535;
function response(status,data=null,headers={}){return new Response(data===null?null:JSON.stringify(data),{status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; frame-ancestors 'none'",...(data===null?{}:{'content-type':'application/json; charset=utf-8'}),...headers}});}
function withCookies(resp,values,maxAge){for(let i=0;i<cookieNames.length;i++)resp.headers.append('set-cookie',cookieNames[i]+'='+values[i]+'; Max-Age='+maxAge+attrs);return resp;}
function cookies(req){const values={};for(const part of(req.headers.get('cookie')??'').split(';')){const [key,val]=part.trim().split('=');if(cookieNames.includes(key)){if(Object.hasOwn(values,key))return null;values[key]=val;}}return cookieNames.every(k=>token.test(values[k]??''))?{nonce:values[cookieNames[0]],csrf:values[cookieNames[1]]}:null;}
async function smallJson(req){if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw Error('type');const length=req.headers.get('content-length');if(length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>4096))throw Error('size');const reader=req.body?.getReader();if(!reader)throw Error('body');let n=0,parts=[];try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>4096){await reader.cancel();throw Error('size');}parts.push(value);}return JSON.parse(Buffer.concat(parts).toString('utf8'));}finally{reader.releaseLock();}}
export function createBrowserConsentBoundary({enabled=false,origin,loginPath,contextPath='/evoai/consent/context',consentPath='/evoai/consent',enabledMethods=[],runtime,verifyBrowserBearer,rateLimit,localFixture=false}){
 const base=new URL(origin);if(base.username||base.password||base.search||base.hash||base.pathname!=='/'||(!localFixture&&base.protocol!=='https:')||(localFixture&&!(base.protocol==='http:'&&['127.0.0.1','localhost'].includes(base.hostname))))throw Error('Invalid gateway origin');
 const paths=[loginPath,contextPath,consentPath];if(paths.some(p=>typeof p!=='string'||!/^\/[A-Za-z0-9/_-]+$/.test(p)||p.startsWith('//'))||new Set(paths).size!==3||paths.includes('/authorize'))throw Error('Fixed same-origin routes required');
 if(enabled&&(!runtime||typeof verifyBrowserBearer!=='function'||typeof rateLimit!=='function'||!Array.isArray(enabledMethods)||enabledMethods.some(m=>!['site','register','email','recover','telegram'].includes(m))))throw Error('Gateway dependencies incomplete');
 const allowed=new Set(enabledMethods);
 return async req=>{const u=new URL(req.url);if(u.origin!==base.origin)return response(400);const route=req.method+' '+u.pathname;if(!['GET /authorize','GET '+contextPath,'POST '+consentPath].includes(route))return response(404);
 if(!enabled)return response(503);
 try{if(!await rateLimit(req,route))return response(429);
 if(route==='GET /authorize'){
  if([...u.searchParams.keys()].length!==fields.length||!fields.every(k=>u.searchParams.getAll(k).length===1))return response(400);const x=Object.fromEntries(u.searchParams);
  if(x.client_id!=='evoai-desktop'||x.response_type!=='code'||!validUri(x.redirect_uri)||!token.test(x.state)||!token.test(x.code_challenge)||x.code_challenge_method!=='S256'||!['site','register','email','recover','telegram'].includes(x.method))return response(400);
  if(!allowed.has(x.method))return response(503);
  const p=await runtime.beginBrowser({redirectUri:x.redirect_uri,state:x.state,challenge:x.code_challenge,method:x.method});if(!p)return response(503);
  return withCookies(response(302,null,{location:loginPath}),[p.nonce,p.csrf],480);
 }
 if(u.search)return response(400);const c=cookies(req);if(!c)return response(401);
 if(route==='GET '+contextPath){
  const originHeader=req.headers.get('origin'),site=req.headers.get('sec-fetch-site');if(originHeader&&originHeader!==base.origin||site&&site!=='same-origin'&&site!=='none')return response(403);
  const ctx=await runtime.browserContext(c);if(!ctx||!allowed.has(ctx.method))return response(403);return response(200,{version:1,data:{method:ctx.method,expiresAt:ctx.expiresAt,csrf:c.csrf}});
 }
 if(req.headers.get('origin')!==base.origin)return response(403);
 const m=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(req.headers.get('authorization')??'');if(!m||m[1].length>8192)return response(401);
 let body;try{body=await smallJson(req);}catch{return response(400);}
 if(!body||Object.getPrototypeOf(body)!==Object.prototype||Object.keys(body).length!==2||!['approve','deny'].includes(body.decision)||!token.test(body.csrf)||body.csrf!==c.csrf)return response(403);
 const proof=await verifyBrowserBearer(m[1]);if(!proof)return response(401);
 const ctx=await runtime.browserContext(c);if(!ctx||!allowed.has(ctx.method))return response(403);
 const result=await runtime.finishBrowser({nonce:c.nonce,csrf:c.csrf,proof,approve:body.decision==='approve'});
 if(!result||result.state!=='authorized')return withCookies(response(403),['',''],0);
 if(!validUri(result.redirectUri)||!token.test(result.callbackState)||!token.test(result.code))return withCookies(response(503),['',''],0);
 const cb=new URL(result.redirectUri);cb.searchParams.set('code',result.code);cb.searchParams.set('state',result.callbackState);
 // Same-origin consent UI navigates explicitly; fetch manual redirects to loopback are opaque in a real browser.
 return withCookies(response(200,{version:1,data:{redirectUri:cb.toString()}}),['',''],0);
 }catch{return response(503);}
 };
}
