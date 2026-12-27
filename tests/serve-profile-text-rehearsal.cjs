// Local-only support UI rehearsal. Synthetic identities and database, no network to production.
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {PGlite}=require(process.env.RAVDIC_PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite(),root=path.resolve(__dirname,'..'),mount='/RAVDIC-Corporation/';
const port=18774,origin='http://127.0.0.1:'+port,ids={a:'11111111-1111-4111-8111-111111111111',b:'22222222-2222-4222-8222-222222222222',staff:'33333333-3333-4333-8333-333333333333',owner:'44444444-4444-4444-8444-444444444444'};
const roles={a:['products.use'],b:['products.use'],staff:['finance.adjustments_manage','finance.wallets_read','users.read'],owner:['finance.adjustments_manage','finance.wallets_read','users.read','roles.manage']};
const headers={'Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'none'; form-action 'self'; object-src 'none'; base-uri 'none'",'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon'};
const stub=`(()=>{const ids=${JSON.stringify(ids)},rights=${JSON.stringify(roles)},actor=new URLSearchParams(location.search).get('fixture')||'a',id=ids[actor],u=id?{id,email:actor+"@fixture.invalid",email_confirmed_at:"2026-01-01T00:00:00Z"}:null,aal=["staff","owner"].includes(actor)?"aal2":"aal1",used=new WeakSet();const rpc=async(name,params)=>{const r=await fetch("/__fixture/rpc",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({actor,name,params})});return r.json()};const client={auth:{},rpc,from(table){let patch=null,filters={};return {select(){return this},update(data){patch=data;return this},eq(k,v){filters[k]=v;return this},order(){return this},limit(n){return rpc("fixture_ledger",{table,limit:n})},maybeSingle(){return rpc(patch?"fixture_profile_update":"fixture_profile_read",{table,filters,patch})}}}};window.RAVDICCloud={config:Object.freeze({environment:"production-planned",releaseMode:"core-readonly",liveEnabled:true,supportEnabled:true,cmsEnabled:true,supportQualityEnabled:true,bonusEnabled:true,profileTextEnabled:true,url:"https://zzjfceazpjpavnyyigek.supabase.co"}),init:async()=>client,getClient:async()=>client,getVerifiedUser:async()=>u,getProfile:async()=>rpc("fixture_profile_read",{table:"ravdic_profiles",filters:{user_id:u?.id}}),getSession:async()=>u?{user:u,access_token:"fixture-only"}:null,getAssuranceLevel:async()=>({currentLevel:aal,nextLevel:aal}),getPermissions:async()=>rights[actor]?.map(permission_key=>({permission_key}))||[],onAuthStateChange:async()=>({unsubscribe(){}}),captureSessionBinding:async()=>({owner:u?.id}),assertSessionBinding:async b=>b?.owner===u?.id&&!used.has(b)?u:null,withVerifiedSession:async(b,op)=>{if(!u||b?.owner!==u.id||used.has(b))throw Error("stale fixture");used.add(b);return op()},safeReturnUrl:(raw,fallback)=>fallback||location.origin+"/RAVDIC-Corporation/account/"};})();`;
const q=async(s,p)=>(await db.query(s,p)).rows;
let queue=Promise.resolve();function serial(f){const n=queue.then(f);queue=n.catch(()=>{});return n}
async function asActor(actor,fn){if(!Object.hasOwn(ids,actor))throw Object.assign(Error('unknown fixture actor'),{code:'42501'});await db.exec('RESET ROLE');await q("select set_config('request.jwt.claim.sub',$1,false)",[ids[actor]]);await db.exec('SET ROLE authenticated');try{return await fn()}finally{await db.exec('RESET ROLE')}}
async function rpc({actor,name,params:p}){return asActor(actor,async()=>{
if(name==='fixture_profile_read'&&p.table==='ravdic_profiles')return (await q('SELECT user_id,display_name,username,bio,language,timezone,avatar_url,updated_at::text FROM public.ravdic_profiles WHERE user_id=$1',[p.filters.user_id]))[0]||null;
if(name==='fixture_profile_update'&&p.table==='ravdic_profiles'){const x=p.patch;return (await q('UPDATE public.ravdic_profiles SET display_name=$1,username=$2,bio=$3,language=$4,timezone=$5 WHERE user_id=$6 AND updated_at=$7 RETURNING user_id,display_name,username,bio,language,timezone,updated_at::text',[x.display_name,x.username,x.bio,x.language,x.timezone,p.filters.user_id,p.filters.updated_at]))[0]||null;}
throw Object.assign(Error('unknown route'),{code:'42501'})})}

function json(res,value,status=200){res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
function readBody(req){return new Promise((resolve,reject)=>{let b='';req.on('data',v=>{b+=v;if(b.length>32000){reject(Error('body too large'));req.destroy()}});req.on('end',()=>{try{resolve(JSON.parse(b))}catch(e){reject(e)}});req.on('error',reject)})}
async function boot(){


if(!process.env.RAVDIC_PROFILE_FIXTURE)throw Error('Explicit local SQL required');
await db.exec(fs.readFileSync(process.env.RAVDIC_PROFILE_FIXTURE,'utf8').replace(/^\uFEFF/,''));
for(const [actor,id] of Object.entries(ids)){await q('insert into auth.users values($1)',[id]);await q('insert into public.ravdic_profiles(user_id,username,display_name,updated_at) values($1,$2,$3,$4)',[id,'fixture_'+actor,'Synthetic '+actor,'2026-01-01']);}
const server=http.createServer(async(req,res)=>{try{
if(req.headers.host!=='127.0.0.1:'+port)return json(res,{error:'host'},403);
const url=new URL(req.url,origin);
if(req.method==='POST'&&url.pathname==='/__fixture/rpc'){if(req.headers.origin!==origin||!String(req.headers['content-type']).startsWith('application/json'))return json(res,{error:{code:'42501'}},403);const payload=await readBody(req);try{return json(res,{data:await serial(()=>rpc(payload)),error:null})}catch(e){return json(res,{data:null,error:{code:e.code||'XX000'}})}}
if(req.method==='GET'&&url.pathname==='/__fixture/status')return json(res,await serial(async()=>q("SELECT count(*)::int AS profiles,count(*) FILTER(WHERE updated_at>'2026-01-01')::int AS changed FROM public.ravdic_profiles")));
if(!['GET','HEAD'].includes(req.method)||!url.pathname.startsWith(mount))return json(res,{error:'path'},404);
if(url.pathname===mount+'shared/ravdic-cloud.js'){res.writeHead(200,{...headers,'Content-Type':types['.js']});return res.end(req.method==='HEAD'?'':stub)}
let rel=decodeURIComponent(url.pathname.slice(mount.length));if(rel.split('/').some(s=>s.startsWith('.'))||rel.includes('\\')||/^(tests|docs|supabase)\//.test(rel))return json(res,{error:'path'},404);
if(!rel||rel.endsWith('/'))rel+='index.html';const file=path.resolve(root,rel),type=types[path.extname(file).toLowerCase()];if(!type||!file.startsWith(root+path.sep))return json(res,{error:'path'},404);const actual=fs.realpathSync(file);if(!actual.startsWith(root+path.sep))return json(res,{error:'path'},404);res.writeHead(200,{...headers,'Content-Type':type});res.end(req.method==='HEAD'?'':fs.readFileSync(actual))
}catch{if(!res.headersSent)json(res,{error:'fixture unavailable'},500);else res.end()}});
server.listen(port,'127.0.0.1',()=>console.log('Support fixture ready at '+origin));const stop=()=>server.close(async()=>{await db.close();process.exit(0)});setTimeout(stop,15*60*1000).unref();process.on('SIGINT',stop);
}
boot().catch(async e=>{console.error('Support fixture boot failed:',e.code||e.message);await db.close();process.exitCode=1});
