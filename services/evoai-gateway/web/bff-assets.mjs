import {readFile} from 'node:fs/promises';
const assets=Object.freeze({'/evoai/login':['./bff-index.html','text/html; charset=utf-8'],'/evoai/login/style.css':['./bff-style.css','text/css; charset=utf-8'],'/evoai/login/app.js':['./bff-app.mjs','text/javascript; charset=utf-8']});
const headers={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
export function createBffLoginAssets({enabled=false,origin,localFixture=false}){
 const base=new URL(origin);if(base.pathname!=='/'||base.username||base.password||base.search||base.hash||(!localFixture&&base.protocol!=='https:')||(localFixture&&!(base.protocol==='http:'&&['127.0.0.1','localhost'].includes(base.hostname))))throw Error('Fixed BFF origin required');
 return async req=>{const u=new URL(req.url);if(req.method!=='GET'||u.origin!==base.origin||u.search)return new Response(null,{status:404,headers});if(!enabled)return new Response(null,{status:503,headers});const a=assets[u.pathname];if(!a)return new Response(null,{status:404,headers});try{return new Response(await readFile(new URL(a[0],import.meta.url)),{status:200,headers:{...headers,'content-type':a[1]}});}catch{return new Response(null,{status:503,headers});}};
}
