// Optional static website assets, fixed path allowlist and no runtime secret output.
// This handler is mounted only after explicit configuration and approved redirect setup.
import {readFile} from 'node:fs/promises';
const assets=Object.freeze({'/evoai/login':['./index.html','text/html; charset=utf-8'],'/evoai/login/style.css':['./style.css','text/css; charset=utf-8'],'/evoai/login/app.js':['./dist/app.js','text/javascript; charset=utf-8']});
export function createLoginAssets({enabled=false,origin,authUrl,publicKey,callbackPath='/evoai/login'}){
 const base=new URL(origin),auth=new URL(authUrl);if(base.protocol!=='https:'||base.pathname!=='/'||auth.protocol!=='https:'||auth.pathname!=='/auth/v1'||base.username||base.password||auth.username||auth.password||base.search||base.hash||auth.search||auth.hash||callbackPath!=='/evoai/login'||typeof publicKey!=='string'||publicKey.length<20)throw Error('Login assets config required');
 // Reject service-role/secret keys, even if operator accidentally passes one instead of publishable key.
 if(!publicKey.startsWith('sb_publishable_')){let c;try{c=JSON.parse(Buffer.from(publicKey.split('.')[1],'base64url').toString('utf8'));}catch{throw Error('Publishable key required');}if(c.role!=='anon')throw Error('Publishable key required');}
 const heads={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' "+auth.origin+"; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
 return async req=>{const u=new URL(req.url);if(req.method!=='GET'||u.origin!==base.origin)return new Response(null,{status:404,headers:heads});if(!enabled)return new Response(null,{status:503,headers:heads});
 if(u.pathname==='/evoai/login/config'&&!u.search)return new Response(JSON.stringify({version:1,data:{authUrl:auth.origin,publicKey,callbackPath}}),{status:200,headers:{...heads,'content-type':'application/json'}});
 const a=assets[u.pathname];if(!a||u.search&&u.pathname!=='/evoai/login')return new Response(null,{status:404,headers:heads});try{return new Response(await readFile(new URL(a[0],import.meta.url)),{status:200,headers:{...heads,'content-type':a[1]}});}catch{return new Response(null,{status:503,headers:heads});}
 };
}
