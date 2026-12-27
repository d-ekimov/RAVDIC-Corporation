// Local browser-to-PostgreSQL CMS rehearsal. No production transport, credentials or account records.
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {PGlite}=require(process.env.RAVDIC_PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite(),root=path.resolve(__dirname,'..'),mount='/RAVDIC-Corporation/';
const port=Number(process.env.RAVDIC_CMS_FIXTURE_PORT||18789),owner='11111111-1111-4111-8111-111111111111';
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid loopback port');
const origin='http://127.0.0.1:'+port,sites=new Set(['corporation','games','robotics','apps','web']);
const headers={'Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'none'; form-action 'self'; object-src 'none'; base-uri 'none'",'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon'};
const stub=`(()=>{const u=Object.freeze({id:"${owner}",email:"fixture@example.invalid",email_confirmed_at:"2026-01-01T00:00:00Z"});let user=u;const used=new WeakSet();const call=async(path,payload)=>{const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});return r.json()};const auth={getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:user?{user}:null}})};const client={auth,storage:{from(bucket){if(bucket!=='ravdic-cms-media')throw Error('fixture bucket');return {upload:async(key,file,opts)=>{const bytes=new Uint8Array(await file.arrayBuffer());return call('/__fixture/media',{action:'upload',key,mime:opts.contentType,b64:btoa(String.fromCharCode(...bytes))})},download:async(key)=>{const r=await call('/__fixture/media',{action:'download',key,admin:location.pathname.includes('/admin/')});return r.error?r:{data:new Blob([Uint8Array.from(atob(r.data.b64),c=>c.charCodeAt(0))],{type:r.data.mime}),error:null}}}}},rpc:(name,params)=>call("/__fixture/rpc",{name,params}),from(name){if(name!=="ravdic_cms_publications")throw Error("fixture table denied");let site=null,cutoff=null;return{select(){return this},contains(k,v){if(k!=="sites"||!Array.isArray(v)||v.length!==1)throw Error("fixture scope");site=v[0];return this},lte(k,v){if(k!=="publish_at")throw Error("fixture time");cutoff=v;return this},order(){return this},limit(n){return call("/__fixture/public",{site,cutoff,n})}}}};window.RAVDICCloud={config:{environment:"synthetic",liveEnabled:true,cmsEnabled:true,cmsMediaEnabled:true,url:location.origin},init:async()=>client,getClient:async()=>client,getVerifiedUser:async()=>user,getSession:async()=>user?{user,access_token:"fixture-only"}:null,getAssuranceLevel:async()=>({currentLevel:"aal2",nextLevel:"aal2"}),getProfile:async()=>null,getPermissions:async()=>[{permission_key:"users.read"},{permission_key:"audit.read"},{permission_key:"news.publish"}],onAuthStateChange:async()=>({unsubscribe(){}}),captureSessionBinding:async()=>({owner:user?.id}),assertSessionBinding:async b=>b?.owner===user?.id&&!used.has(b)?user:null,withVerifiedSession:async(b,op)=>{if(!user||b?.owner!==user.id||used.has(b))throw Error("stale fixture");used.add(b);return op()},safeReturnUrl:(raw,fallback)=>fallback||location.origin+"/RAVDIC-Corporation/account/"};})();`;
const objects=new Map();const q=async(s,p)=> (await db.query(s,p)).rows;
let queue=Promise.resolve();
function serialized(f){const n=queue.then(f);queue=n.catch(()=>{});return n;}
async function asRole(role,fn){
 await db.exec('RESET ROLE');await q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(role==='authenticated'?{sub:owner,role,aal:'aal2'}:{})]);await db.exec('SET ROLE '+role);
 try{return await fn();}finally{await db.exec('RESET ROLE');}
}
function json(res,value,status=200){res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));}
function readBody(req){return new Promise((resolve,reject)=>{let b='';req.on('data',v=>{b+=v;if(b.length>32000){reject(Error('body too large'));req.destroy()}});req.on('end',()=>{try{resolve(JSON.parse(b));}catch(e){reject(e)}});req.on('error',reject);});}
async function rpc({name,params:p}){
 if(name==='ravdic_get_users')return [{user_id:owner,email:'fixture@example.invalid',display_name:'CMS synthetic owner',assigned_roles:['owner'],email_verified:true}];
 if(name==='ravdic_get_audit_log')return asRole('postgres',async()=>q('select created_at,actor as actor_user_id,action as action_key,status as event_status from public.audit_fixture order by created_at desc'));
 if(name==='ravdic_cms_admin_read')return asRole('authenticated',async()=> (await q('select public.ravdic_cms_admin_read($1,$2,$3,$4) r',[p.p_article_id,p.p_history,p.p_limit,p.p_offset]))[0].r);
 if(name==='ravdic_cms_change')return asRole('authenticated',async()=> (await q('select public.ravdic_cms_change($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r',[p.p_action,p.p_article_id,p.p_expected_revision,p.p_title_ru,p.p_title_en,p.p_body_ru,p.p_body_en,p.p_sites,p.p_media_key,p.p_publish_at]))[0].r);
 throw Object.assign(Error('unknown fixture operation'),{code:'42501'});
}
async function media({action,key,mime,b64,admin}){
 if(action==='upload'){return asRole('authenticated',async()=>{const bytes=Buffer.from(b64,'base64');if(bytes.length>10000||!['image/png','image/jpeg','image/webp'].includes(mime))throw Error('fixture image');await q("SELECT set_config('storage.operation','storage.object.upload',false)");await q("INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('ravdic-cms-media',$1,jsonb_build_object('mimetype',$2::text,'size',$3::int))",[key,mime,bytes.length]);objects.set(key,{mime,b64});return {path:key}})}
 if(action==='download'){return asRole(admin?'authenticated':'anon',async()=>{await q("SELECT set_config('storage.operation','storage.object.get_authenticated',false)");const rows=await q("SELECT name FROM storage.objects WHERE bucket_id='ravdic-cms-media' AND name=$1",[key]);if(rows.length!==1||!objects.has(key))throw Object.assign(Error('denied'),{code:'42501'});return objects.get(key)})}
 throw Error('fixture media');
}
async function publicRead({site,cutoff,n}){
 if(!sites.has(site)||!Number.isFinite(Date.parse(cutoff))||n!==20)throw Object.assign(Error('invalid public scope'),{code:'22023'});
 return asRole('anon',()=>q("select article_id,revision,title_ru,title_en,body_ru,body_en,sites,media_key,publish_at from public.ravdic_cms_publications where sites @> array[$1]::text[] and publish_at <= $2::timestamptz order by publish_at desc limit 20",[site,cutoff]));
}
async function boot(){
 await db.exec(`
 CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
 CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO anon,authenticated;
 CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT COALESCE(NULLIF(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT (auth.jwt()->>'sub')::uuid$$;
 CREATE FUNCTION public.ravdic_has_permission(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1='news.publish' AND auth.uid()='${owner}'::uuid$$;
 CREATE TABLE public.audit_fixture(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor uuid,action text,target text,status text,detail jsonb,created_at timestamptz default now());
 CREATE FUNCTION public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb) RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
 DECLARE x uuid; BEGIN INSERT INTO public.audit_fixture(actor,action,target,status,detail) VALUES($1,$2,$4,$5,$6) RETURNING id INTO x;RETURN x;END;$$;
 REVOKE ALL ON FUNCTION public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
 GRANT EXECUTE ON FUNCTION public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb) TO service_role;
 `);
 const closed=process.env.RAVDIC_CMS_CLOSED_SQL,enable=process.env.RAVDIC_CMS_ENABLE_SQL;
 if(Boolean(closed)!==Boolean(enable))throw Error('both rehearsal SQL paths required');
 if(closed){await db.exec(fs.readFileSync(closed,'utf8'));await db.exec(fs.readFileSync(enable,'utf8'));}
 else await db.exec(fs.readFileSync(path.join(root,'supabase/drafts/20261226_cms_candidate.sql'),'utf8'));
 if(!process.env.RAVDIC_CMS_MEDIA_SQL)throw Error('Explicit media SQL required');
 await db.exec("CREATE SCHEMA storage; GRANT USAGE ON SCHEMA storage TO anon,authenticated; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text,metadata jsonb,UNIQUE(bucket_id,name)); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO anon,authenticated; CREATE FUNCTION storage.allow_only_operation(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('storage.operation',true)=$1,false)$$;");
 const local=(await q("SELECT md5(pg_get_functiondef('ravdic_cms_private.change(text,uuid,bigint,text,text,text,text,text[],text,timestamptz)'::regprocedure)) d"))[0].d;
 await db.exec(fs.readFileSync(process.env.RAVDIC_CMS_MEDIA_SQL,'utf8').replace(/^\uFEFF/,'').replace('c2e7d76431e1b58bf5c13f3452fa5b41',local));
 const server=http.createServer(async(req,res)=>{
  try{
   if(req.headers.host!=='127.0.0.1:'+port)return json(res,{error:'host'},403);
   const url=new URL(req.url,origin);
   if(req.method==='POST'&&['/__fixture/rpc','/__fixture/public','/__fixture/media'].includes(url.pathname)){
    if(req.headers.origin!==origin||!String(req.headers['content-type']).startsWith('application/json'))return json(res,{error:{code:'42501'}},403);
    const payload=await readBody(req);try{const data=await serialized(()=>url.pathname.endsWith('/rpc')?rpc(payload):url.pathname.endsWith('/media')?media(payload):publicRead(payload));return json(res,{data,error:null});}catch(e){return json(res,{data:null,error:{code:e.code||'XX000'}});}
   }
   if(req.method==='GET'&&url.pathname==='/__fixture/status')return json(res,await serialized(async()=>{await db.exec('RESET ROLE');return (await q("select (select count(*)::int from ravdic_cms_private.drafts) drafts,(select count(*)::int from ravdic_cms_private.history) history,(select count(*)::int from public.ravdic_cms_publications) publications,(select count(*)::int from public.audit_fixture) audit"))[0]}));
   if(!['GET','HEAD'].includes(req.method))return json(res,{error:'method'},405);
   if(!url.pathname.startsWith(mount))return json(res,{error:'path'},404);
   if(url.pathname===mount+'shared/ravdic-cloud.js'){res.writeHead(200,{...headers,'Content-Type':types['.js']});return res.end(req.method==='HEAD'?'':stub);}
   let rel=decodeURIComponent(url.pathname.slice(mount.length));
   if(rel.split('/').some(s=>s.startsWith('.'))||rel.includes('\\')||/^(tests|docs|supabase)\//.test(rel))return json(res,{error:'path'},404);
   if(!rel||rel.endsWith('/'))rel+='index.html';const file=path.resolve(root,rel);const type=types[path.extname(file).toLowerCase()];
   if(!type||!file.startsWith(root+path.sep))return json(res,{error:'path'},404);
   const actual=fs.realpathSync(file);if(!actual.startsWith(root+path.sep))return json(res,{error:'path'},404);
   let body=fs.readFileSync(actual);
   // Real application gate reads the synthetic fixture config; no production files are rewritten.
   res.writeHead(200,{...headers,'Content-Type':type});res.end(req.method==='HEAD'?'':body);
  }catch{if(!res.headersSent)json(res,{error:'fixture unavailable'},500);else res.end()}
 });
 server.listen(port,'127.0.0.1',()=>console.log('CMS fixture ready at '+origin));
 const stop=()=>server.close(async()=>{await db.close();process.exit(0)});setTimeout(stop,15*60*1000).unref();process.on('SIGINT',stop);
}
boot().catch(async e=>{console.error('CMS fixture boot failed:',e.code,e.message);await db.close();process.exitCode=1;});
