// Local-only support UI rehearsal. Synthetic identities and database, no network to production.
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {PGlite}=require(process.env.RAVDIC_PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite(),root=path.resolve(__dirname,'..'),mount='/RAVDIC-Corporation/';
const port=18779,origin='http://127.0.0.1:'+port,ids={a:'11111111-1111-4111-8111-111111111111',b:'22222222-2222-4222-8222-222222222222',staff:'33333333-3333-4333-8333-333333333333',owner:'44444444-4444-4444-8444-444444444444'};
const roles={a:['products.use'],b:['products.use'],staff:['finance.reports_read','finance.wallets_read','finance.ledger_read','finance.payments_read'],owner:['finance.adjustments_manage','finance.wallets_read','users.read','roles.manage','finance.reports_read','finance.ledger_read','finance.payments_read']};
const headers={'Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'none'; form-action 'self'; object-src 'none'; base-uri 'none'",'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon'};
const stub=`(()=>{const ids=${JSON.stringify(ids)},rights=${JSON.stringify(roles)},actor=new URLSearchParams(location.search).get('fixture')||'a',id=ids[actor],u=id?{id,email:actor+"@fixture.invalid",email_confirmed_at:"2026-01-01T00:00:00Z"}:null,aal=["staff","owner"].includes(actor)?"aal2":"aal1",used=new WeakSet();const rpc=async(name,params)=>{const r=await fetch("/__fixture/rpc",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({actor,name,params})});return r.json()};const client={auth:{},rpc,from(table){return {select(){return this},eq(){return this},order(){return this},limit(n){return rpc("fixture_ledger",{table,limit:n})}}}};window.RAVDICCloud={config:Object.freeze({environment:"production-planned",releaseMode:"core-readonly",liveEnabled:true,supportEnabled:true,cmsEnabled:true,supportQualityEnabled:true,bonusEnabled:true,financeReadEnabled:true,url:location.origin}),init:async()=>client,getClient:async()=>client,getVerifiedUser:async()=>u,getSession:async()=>u?{user:u,access_token:"fixture-only"}:null,getAssuranceLevel:async()=>({currentLevel:aal,nextLevel:aal}),getPermissions:async()=>rights[actor]?.map(permission_key=>({permission_key}))||[],onAuthStateChange:async()=>({unsubscribe(){}}),captureSessionBinding:async()=>({owner:u?.id}),assertSessionBinding:async b=>b?.owner===u?.id&&!used.has(b)?u:null,withVerifiedSession:async(b,op)=>{if(!u||b?.owner!==u.id||used.has(b))throw Error("stale fixture");used.add(b);return op()},safeReturnUrl:(raw,fallback)=>fallback||location.origin+"/RAVDIC-Corporation/account/"};})();`;
const q=async(s,p)=>(await db.query(s,p)).rows;
let queue=Promise.resolve();function serial(f){const n=queue.then(f);queue=n.catch(()=>{});return n}
async function asActor(actor,fn){if(!Object.hasOwn(ids,actor))throw Object.assign(Error('unknown fixture actor'),{code:'42501'});await db.exec('RESET ROLE');await q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:ids[actor],aal:['staff','owner'].includes(actor)?'aal2':'aal1',role:'authenticated'})]);await db.exec('SET ROLE authenticated');try{return await fn()}finally{await db.exec('RESET ROLE')}}
async function rpc({actor,name,params:p}){return asActor(actor,async()=>{
if(name==='ravdic_get_users'){if(!['owner','staff'].includes(actor))throw Object.assign(Error('denied'),{code:'42501'});return Object.entries(ids).map(([k,id])=>({user_id:id,display_name:'Synthetic '+k,email:k+'@fixture.invalid',assigned_roles:[k==='owner'?'owner':'user']}))}
if(name==='ravdic_admin_bonus_read')return q('select * from public.ravdic_admin_bonus_read($1)',[p.p_user]);
if(name==='ravdic_get_my_bonus_balances')return q('select * from public.ravdic_get_my_bonus_balances()');
if(name==='ravdic_admin_bonus_grant')return (await q('select public.ravdic_admin_bonus_grant($1,$2,$3,$4,$5) data',[p.p_user,p.p_currency,p.p_amount_minor,p.p_request,p.p_reason]))[0].data;
if(name==='ravdic_admin_finance_snapshot')return (await q('select public.ravdic_admin_finance_snapshot() data'))[0].data;if(name==='ravdic_admin_finance_rows')return q('select record_id,user_id,currency_code,minor_units,state,amount_minor,secondary_minor,third_minor,occurred_at::text from public.ravdic_admin_finance_rows($1,$2,$3)',[p.p_kind,p.p_limit,p.p_offset]);if(name==='fixture_ledger'&&p.table==='ravdic_wallet_ledger'){return []}
throw Object.assign(Error('unknown route'),{code:'42501'})})}

function json(res,value,status=200){res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
function readBody(req){return new Promise((resolve,reject)=>{let b='';req.on('data',v=>{b+=v;if(b.length>32000){reject(Error('body too large'));req.destroy()}});req.on('end',()=>{try{resolve(JSON.parse(b))}catch(e){reject(e)}});req.on('error',reject)})}
async function boot(){

for(const v of ['RAVDIC_BONUS_FIXTURE','RAVDIC_BONUS_SQL'])if(!process.env[v])throw Error('Explicit local SQL required');
await db.exec(fs.readFileSync(process.env.RAVDIC_BONUS_FIXTURE,'utf8').replace(/^\uFEFF/,''));
for(const [actor,id] of Object.entries(ids)){await q('insert into auth.users values($1)',[id]);for(const key of roles[actor])await q('insert into public.fixture_permissions values($1,$2)',[id,key])}
await q("INSERT INTO public.ravdic_user_roles VALUES($1,'owner'),($2,'admin')",[ids.owner,ids.staff]);
await db.exec(fs.readFileSync(process.env.RAVDIC_BONUS_SQL,'utf8').replace(/^\uFEFF/,''));

for(const v of ['RAVDIC_FINANCE_EXTRA','RAVDIC_FINANCE_SQL'])if(!process.env[v])throw Error('Explicit local SQL required');
await db.exec(fs.readFileSync(process.env.RAVDIC_FINANCE_EXTRA,'utf8').replace(/^\uFEFF/,''));
const local=(await q("SELECT md5(pg_get_functiondef('public.ravdic_financial_health_fund_refunds()'::regprocedure)) d"))[0].d;
await db.exec(fs.readFileSync(process.env.RAVDIC_FINANCE_SQL,'utf8').replace(/^\uFEFF/,'').replace('5fff18a38a10271ff9297e7107439f92',local));
await q("INSERT INTO public.ravdic_wallets(user_id,currency_code,balance_minor,reserved_minor) VALUES($1,'RUB',1500,100)",[ids.a]);
await q("INSERT INTO public.ravdic_wallet_fund_balances(user_id,currency_code,fund_type,balance_minor,reserved_minor) VALUES($1,'RUB','cash',1000,100),($1,'RUB','bonus',500,0)",[ids.a]);
const ledger=(await q("INSERT INTO public.ravdic_wallet_ledger(user_id,currency_code,operation_type,amount_minor,balance_before_minor,balance_after_minor,idempotency_key) VALUES($1,'RUB','adjustment',500,1000,1500,'synthetic') RETURNING entry_id",[ids.a]))[0].entry_id;
await q("INSERT INTO public.ravdic_wallet_fund_entries(user_id,currency_code,fund_type,ledger_entry_id,amount_minor,balance_before_minor,balance_after_minor) VALUES($1,'RUB','bonus',$2,500,0,500)",[ids.a,ledger]);
await q("INSERT INTO public.ravdic_payments(user_id,currency_code,status,amount_minor) VALUES($1,'RUB','succeeded',1000)",[ids.a]);
await q("INSERT INTO public.ravdic_payment_refunds(user_id,currency_code,status,amount_minor,reserved_minor) VALUES($1,'RUB','pending',100,100)",[ids.a]);
await q("INSERT INTO public.ravdic_wallet_holds(user_id,currency_code,status,amount_minor,captured_minor) VALUES($1,'RUB','active',100,0)",[ids.a]);
await q("INSERT INTO public.ravdic_wallet_debts(user_id,currency_code,status,original_minor,outstanding_minor) VALUES($1,'RUB','outstanding',200,100)",[ids.a]);
await q("INSERT INTO public.ravdic_wallet_restrictions(user_id,currency_code,is_active,restriction_type) VALUES($1,'RUB',true,'spending')",[ids.a]);
const server=http.createServer(async(req,res)=>{try{
if(req.headers.host!=='127.0.0.1:'+port)return json(res,{error:'host'},403);
const url=new URL(req.url,origin);
if(req.method==='POST'&&url.pathname==='/__fixture/rpc'){if(req.headers.origin!==origin||!String(req.headers['content-type']).startsWith('application/json'))return json(res,{error:{code:'42501'}},403);const payload=await readBody(req);try{return json(res,{data:await serial(()=>rpc(payload)),error:null})}catch(e){return json(res,{data:null,error:{code:e.code||'XX000'}})}}
if(req.method==='GET'&&url.pathname==='/__fixture/status')return json(res,await serial(async()=>q("SELECT (SELECT count(*)::int FROM public.ravdic_wallet_adjustments) AS adjustments,(SELECT coalesce(sum(balance_minor),0)::text FROM public.ravdic_wallet_fund_balances WHERE fund_type='bonus') AS bonus,(SELECT coalesce(sum(balance_minor),0)::text FROM public.ravdic_wallet_fund_balances WHERE fund_type='cash') AS cash,(SELECT count(*)::int FROM public.ravdic_currencies WHERE is_enabled OR deposits_enabled OR spending_enabled) AS enabled")));
if(!['GET','HEAD'].includes(req.method)||!url.pathname.startsWith(mount))return json(res,{error:'path'},404);
if(url.pathname===mount+'shared/ravdic-cloud.js'){res.writeHead(200,{...headers,'Content-Type':types['.js']});return res.end(req.method==='HEAD'?'':stub)}
let rel=decodeURIComponent(url.pathname.slice(mount.length));if(rel.split('/').some(s=>s.startsWith('.'))||rel.includes('\\')||/^(tests|docs|supabase)\//.test(rel))return json(res,{error:'path'},404);
if(!rel||rel.endsWith('/'))rel+='index.html';const file=path.resolve(root,rel),type=types[path.extname(file).toLowerCase()];if(!type||!file.startsWith(root+path.sep))return json(res,{error:'path'},404);const actual=fs.realpathSync(file);if(!actual.startsWith(root+path.sep))return json(res,{error:'path'},404);res.writeHead(200,{...headers,'Content-Type':type});res.end(req.method==='HEAD'?'':fs.readFileSync(actual))
}catch{if(!res.headersSent)json(res,{error:'fixture unavailable'},500);else res.end()}});
server.listen(port,'127.0.0.1',()=>console.log('Support fixture ready at '+origin));const stop=()=>server.close(async()=>{await db.close();process.exit(0)});setTimeout(stop,15*60*1000).unref();process.on('SIGINT',stop);
}
boot().catch(async e=>{console.error('Support fixture boot failed:',e.code||e.message);await db.close();process.exitCode=1});
