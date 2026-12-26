// Synthetic browser preview only: no external network or real backend.
'use strict';
const http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const root=path.resolve(__dirname,'..'), mount='/RAVDIC-Corporation/';
const signed=process.argv.includes('--signed-in'), port=Number(process.env.RAVDIC_PREVIEW_PORT||18765);
if(!Number.isInteger(port)||port<1024||port>65535) throw Error('Invalid loopback port');
const stub=`(()=>{const u=${signed?'Object.freeze({id:"synthetic-preview",email:"fixture@example.invalid",email_confirmed_at:"2026-01-01T00:00:00Z"})':'null'};const p=u?{user_id:u.id,display_name:"Synthetic preview",username:"synthetic",bio:"Fixture only",language:"en",timezone:"UTC",updated_at:"2026-01-01T00:00:00Z"}:null;let user=u;const listeners=[];const auth={getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:user?{user}:null}}),mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:"aal1",nextLevel:"aal1"}}),listFactors:async()=>({data:{totp:[],all:[]}})},signOut:async()=>({error:null})};window.RAVDICCloud={config:{environment:"synthetic",url:location.origin},init:async()=>({auth}),getClient:async()=>({auth}),getVerifiedUser:async()=>user,getSession:async()=>user?{user,access_token:"synthetic-preview-only"}:null,getAssuranceLevel:async()=>({currentLevel:"aal1",nextLevel:"aal1"}),getProfile:async()=>user?p:null,getPermissions:async()=>[],onAuthStateChange:async(fn)=>{listeners.push(fn);return {unsubscribe(){}}},captureSessionBinding:async()=>({owner:user?.id}),assertSessionBinding:async(b)=>b?.owner===user?.id?user:null,withVerifiedSession:async(b,op)=>{if(!user||b?.owner!==user.id)throw Error("stale synthetic session");return op()},signOut:async(b)=>{if(b&&b.owner!==user?.id)throw Error("stale synthetic session");user=null;listeners.forEach(f=>f("SIGNED_OUT",null))},setRememberMe(){},safeReturnUrl(raw,fallback=location.origin+"/RAVDIC-Corporation/"){try{const x=new URL(raw,location.origin);return x.origin===location.origin&&x.pathname.startsWith("/RAVDIC-Corporation/")?x.href:fallback}catch{return fallback}}};})();`;
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon','.woff2':'font/woff2'};
const headers={'Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'none'; form-action 'self'; object-src 'none'; base-uri 'none'",'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
http.createServer((req,res)=>{
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,headers);return res.end();}
 let url;try{url=new URL(req.url,'http://127.0.0.1:'+port)}catch{res.writeHead(400,headers);return res.end();}
 if(url.pathname===mount+'shared/ravdic-cloud.js'){res.writeHead(200,{...headers,'Content-Type':types['.js']});return res.end(req.method==='HEAD'?'':stub);}
 if(!url.pathname.startsWith(mount)){res.writeHead(404,headers);return res.end();}
 let rel;try{rel=decodeURIComponent(url.pathname.slice(mount.length))}catch{res.writeHead(400,headers);return res.end();}
 if(rel.split('/').some(s=>s.startsWith('.'))||rel.includes('\\')||rel.startsWith('tests/')||rel.startsWith('docs/')||rel.startsWith('supabase/')){res.writeHead(404,headers);return res.end();}
 if(!rel||rel.endsWith('/'))rel+='index.html';
 const p=path.resolve(root,rel);if(!p.startsWith(root+path.sep)||!types[path.extname(p).toLowerCase()]){res.writeHead(404,headers);return res.end();}
 fs.realpath(p,(e,actual)=>{if(e||!actual.startsWith(root+path.sep)){res.writeHead(404,headers);return res.end();}
 fs.readFile(actual,(err,bytes)=>{if(err){res.writeHead(404,headers);return res.end();}res.writeHead(200,{...headers,'Content-Type':types[path.extname(actual).toLowerCase()]});res.end(req.method==='HEAD'?'':bytes);});});
}).listen(port,'127.0.0.1',()=>console.log('Synthetic preview: http://127.0.0.1:'+port+mount+' signed='+signed));
