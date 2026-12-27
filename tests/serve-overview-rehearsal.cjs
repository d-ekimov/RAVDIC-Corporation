// Local-only aggregate overview UI rehearsal. Synthetic identities and database, no network to production.
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {PGlite}=require(process.env.RAVDIC_PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite(),root=path.resolve(__dirname,'..'),mount='/RAVDIC-Corporation/';
const port=18768,origin='http://127.0.0.1:'+port,ids={a:'11111111-1111-4111-8111-111111111111',b:'22222222-2222-4222-8222-222222222222',staff:'33333333-3333-4333-8333-333333333333'};
const roles={a:['users.read'],b:['products.use'],staff:['users.read','products.access_manage','products.use']};
const headers={'Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'none'; form-action 'self'; object-src 'none'; base-uri 'none'",'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon'};
const stub=`(()=>{const ids=${JSON.stringify(ids)},rights=${JSON.stringify(roles)},actor=new URLSearchParams(location.search).get('fixture')||'a',id=ids[actor],u=id?{id,email:actor+"@fixture.invalid",email_confirmed_at:"2026-01-01T00:00:00Z"}:null,aal=actor==="b"?"aal1":"aal2",used=new WeakSet();const rpc=async(name,params)=>{const r=await fetch("/__fixture/rpc",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({actor,name,params})});return r.json()};const client={auth:{},rpc};window.RAVDICCloud={config:Object.freeze({environment:"production-planned",releaseMode:"core-readonly",liveEnabled:true,supportEnabled:true,cmsEnabled:true,overviewEnabled:true,url:location.origin}),init:async()=>client,getClient:async()=>client,getVerifiedUser:async()=>u,getSession:async()=>u?{user:u,access_token:"fixture-only"}:null,getAssuranceLevel:async()=>({currentLevel:aal,nextLevel:aal}),getPermissions:async()=>rights[actor]?.map(permission_key=>({permission_key}))||[],onAuthStateChange:async()=>({unsubscribe(){}}),captureSessionBinding:async()=>({owner:u?.id}),assertSessionBinding:async b=>b?.owner===u?.id&&!used.has(b)?u:null,withVerifiedSession:async(b,op)=>{if(!u||b?.owner!==u.id||used.has(b))throw Error("stale fixture");used.add(b);return op()},safeReturnUrl:(raw,fallback)=>fallback||location.origin+"/RAVDIC-Corporation/account/"};})();`;
const q=async(s,p)=>(await db.query(s,p)).rows;
let queue=Promise.resolve();function serial(f){const n=queue.then(f);queue=n.catch(()=>{});return n}
async function asActor(actor,fn){if(!Object.hasOwn(ids,actor))throw Object.assign(Error('unknown fixture actor'),{code:'42501'});await db.exec('RESET ROLE');await q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:ids[actor],aal:actor==='b'?'aal1':'aal2',role:'authenticated'})]);await db.exec('SET ROLE authenticated');try{return await fn()}finally{await db.exec('RESET ROLE')}}
async function rpc({actor,name,params:p}){return asActor(actor,async()=>{if(name==='ravdic_admin_user_overview')return q('select total_accounts::text,new_registrations::text,window_start::text,window_end::text from public.ravdic_admin_user_overview($1)',[p.p_days]);if(name==='ravdic_admin_product_access_overview')return q('select product_key,product_name,product_status,eligible_assigned_accounts::text,as_of::text from public.ravdic_admin_product_access_overview($1,$2)',[p.p_limit,p.p_offset]);throw Object.assign(Error('unknown route'),{code:'42501'})})}
function json(res,value,status=200){res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
function readBody(req){return new Promise((resolve,reject)=>{let b='';req.on('data',v=>{b+=v;if(b.length>32000){reject(Error('body too large'));req.destroy()}});req.on('end',()=>{try{resolve(JSON.parse(b))}catch(e){reject(e)}});req.on('error',reject)})}
async function boot(){
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,created_at timestamptz);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(auth.jwt()->>'sub','')::uuid$$;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon,authenticated,service_role;
CREATE TABLE public.ravdic_permissions(permission_key text PRIMARY KEY);INSERT INTO public.ravdic_permissions VALUES ('users.read'),('products.access_manage'),('products.use');
CREATE TABLE public.ravdic_user_roles(user_id uuid,role_key text,PRIMARY KEY(user_id,role_key));
CREATE TABLE public.ravdic_role_permissions(role_key text,permission_key text,PRIMARY KEY(role_key,permission_key));
CREATE FUNCTION public.ravdic_has_permission(text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$SELECT EXISTS(SELECT 1 FROM public.ravdic_user_roles ur JOIN public.ravdic_role_permissions rp ON rp.role_key=ur.role_key WHERE ur.user_id=auth.uid() AND rp.permission_key=$1)$$;
CREATE TABLE public.ravdic_products(product_key text PRIMARY KEY,name text,status text);
CREATE TABLE public.ravdic_user_products(user_id uuid,product_key text,access_status text,expires_at timestamptz,PRIMARY KEY(user_id,product_key));
`);
for(const [actor,id] of Object.entries(ids)){await q('insert into auth.users values($1,now()-$2::interval)',[id,actor==='a'?'45 days':'2 days']);await q('insert into public.ravdic_user_roles values($1,$2)',[id,actor]);for(const key of roles[actor])await q('insert into public.ravdic_role_permissions values($1,$2)',[actor,key])}
await db.exec("insert into public.ravdic_products values('alpha','Alpha fixture','released'),('beta','Beta fixture','planned'),('archived','Archived fixture','archived')");
await q("insert into public.ravdic_user_products values($1,'alpha','active',null),($2,'alpha','early_access',null),($2,'beta','active',now()-interval '1 day'),($2,'archived','active',null)",[ids.b,ids.staff]);
for(const v of ['RAVDIC_OVERVIEW_CLOSED_SQL','RAVDIC_OVERVIEW_ENABLE_SQL'])if(!process.env[v])throw Error('Explicit local SQL required');
await db.exec(fs.readFileSync(process.env.RAVDIC_OVERVIEW_CLOSED_SQL,'utf8'));await db.exec(fs.readFileSync(process.env.RAVDIC_OVERVIEW_ENABLE_SQL,'utf8'));
const server=http.createServer(async(req,res)=>{try{
if(req.headers.host!=='127.0.0.1:'+port)return json(res,{error:'host'},403);
const url=new URL(req.url,origin);
if(req.method==='POST'&&url.pathname==='/__fixture/rpc'){if(req.headers.origin!==origin||!String(req.headers['content-type']).startsWith('application/json'))return json(res,{error:{code:'42501'}},403);const payload=await readBody(req);try{return json(res,{data:await serial(()=>rpc(payload)),error:null})}catch(e){return json(res,{data:null,error:{code:e.code||'XX000'}})}}
if(req.method==='GET'&&url.pathname==='/__fixture/status')return json(res,await serial(async()=>q('select count(*)::int accounts from auth.users')));
if(!['GET','HEAD'].includes(req.method)||!url.pathname.startsWith(mount))return json(res,{error:'path'},404);
if(url.pathname===mount+'shared/ravdic-cloud.js'){res.writeHead(200,{...headers,'Content-Type':types['.js']});return res.end(req.method==='HEAD'?'':stub)}
let rel=decodeURIComponent(url.pathname.slice(mount.length));if(rel.split('/').some(s=>s.startsWith('.'))||rel.includes('\\')||/^(tests|docs|supabase)\//.test(rel))return json(res,{error:'path'},404);
if(!rel||rel.endsWith('/'))rel+='index.html';const file=path.resolve(root,rel),type=types[path.extname(file).toLowerCase()];if(!type||!file.startsWith(root+path.sep))return json(res,{error:'path'},404);const actual=fs.realpathSync(file);if(!actual.startsWith(root+path.sep))return json(res,{error:'path'},404);res.writeHead(200,{...headers,'Content-Type':type});res.end(req.method==='HEAD'?'':fs.readFileSync(actual))
}catch{if(!res.headersSent)json(res,{error:'fixture unavailable'},500);else res.end()}});
server.listen(port,'127.0.0.1',()=>console.log('Overview fixture ready at '+origin));const stop=()=>server.close(async()=>{await db.close();process.exit(0)});setTimeout(stop,15*60*1000).unref();process.on('SIGINT',stop);
}
boot().catch(async e=>{console.error('Overview fixture boot failed:',e.code||e.message);await db.close();process.exitCode=1});
