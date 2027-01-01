// Actual local Auth/Postgres plus real deterministic production-shaped Telegram gateway HTTP wiring.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createTelegramLinkPgRuntime} from './telegram-link-pg-runtime-candidate.mjs';
import {createTelegramLinkIssueCodec} from './telegram-link-issue-codec.mjs';
import {makeService} from './server.mjs';
import pg from 'pg';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(api.protocol!=='http:'||!['127.0.0.1','localhost'].includes(api.hostname)||api.port!=='54321'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const auth=api.origin+'/auth/v1',verify=createBrowserBearerVerifier({authBase:auth,publicKey:anon,localFixture:true});
const gen=()=>randomBytes(32).toString('base64url'),authorityKey=randomUUID(),ns='ravdic_evoai_telegram_private';
const admin=new pg.Pool({connectionString:db.toString(),max:3});const pools=[];let server,disabledServer;
async function post(path,body,key=anon){const r=await fetch(auth+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'});assert.ok(r.ok,'local Auth status='+r.status);return r.json();}
async function account(){const email='telegram-fixture-'+randomUUID()+'@example.test',password='Fixture-'+gen(),u=await post('/admin/users',{email,password,email_confirm:true},service);await admin.query("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES($1,'evoai',true)",[u.id]);await admin.query("INSERT INTO ravdic_desktop_grant_private.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[u.id]);return {id:u.id,email,password};}
async function role(name,parent){const pwd=gen();await admin.query("CREATE ROLE "+name+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT "+parent+" TO "+name);const url=new URL(db.toString());url.username=name;url.password=pwd;const p=new pg.Pool({connectionString:url.toString(),max:3});pools.push(p);return p;}
async function call(pool,role,fn,args,casts){const client=await pool.connect();try{await client.query('BEGIN');await client.query('SET LOCAL ROLE '+role);const params=casts.map((x,i)=>'$'+(i+1)+'::'+x).join(',');const r=await client.query('SELECT '+ns+'.'+fn+'('+params+') AS value',args);await client.query('COMMIT');return r.rows[0].value;}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}
const allow=(id,enabled=true,seconds=300)=>admin.query('INSERT INTO '+ns+'.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,$2,clock_timestamp()+make_interval(secs=>$3)) ON CONFLICT(subject_id) DO UPDATE SET enabled=excluded.enabled,allowed_until=excluded.allowed_until',[id,enabled,seconds]);
try{
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='pilot',authority_key=$1",[authorityKey]);
 const gateway=await role('gateway_link_login','ravdic_evoai_gateway'),evo=await role('tg_fixture_evo_login','ravdic_evoai_telegram_evo'),vexa=await role('tg_fixture_vexa_login','ravdic_evoai_telegram_vexa');
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return ex.data;}
 const a=await account(),b=await account();
 for(const user of [a,b]){
  await admin.query("INSERT INTO public.ravdic_profiles(user_id,display_name) VALUES($1,'Synthetic profile')",[user.id]);
  await admin.query("INSERT INTO ravdic_desktop_grant_private.profile_plan_assignments(subject_id,plan_key,enabled,active_from) VALUES($1,'free',true,statement_timestamp()-interval '1 second')",[user.id]);
 }
 const sessionA=await device(a,'tg-a1'),sessionA2=await device(a,'tg-a2'),sessionB=await device(b,'tg-b1');let ab=sessionA.access;const ab2=sessionA2.access,bb=sessionB.access;
 

 // Actual deterministic codec, fictional independent keys only, no external provider calls.
 const issueKeys=new Map([['fixture-v1',randomBytes(32)],['fixture-v2',randomBytes(32)]]), proofKey=randomBytes(32),requestDigestKey=randomBytes(32);
 let activeVersion='fixture-v1',codec=createTelegramLinkIssueCodec({issueKeys,activeKeyVersion:activeVersion,requestDigestKey,proofKey});
 let telegram=createTelegramLinkPgRuntime({pool:gateway,codec,enabled:true});
 const origin='https://gateway.fixture.invalid',config={enabled:true,origin,authBase:auth,loginPath:'/evoai/login',methods:['site'],proxyToken:gen(),rateKey:randomBytes(32),telegramEnabled:true,telegramApproved:true,serveLoginAssets:false};
 const listen=async(s)=>{await new Promise((ok,fail)=>{s.once('error',fail);s.listen(0,'127.0.0.1',ok)});return s;};
 const close=s=>new Promise(ok=>s.close(ok));
 const create=()=>makeService(config,{runtime,verifyBrowserBearer:verify,telegramRuntime:telegram});
 assert.throws(()=>makeService({...config,telegramApproved:false},{runtime,verifyBrowserBearer:verify,telegramRuntime:telegram}),/Explicit Telegram pilot/);
 server=await listen(create());
 disabledServer=await listen(makeService({...config,telegramEnabled:false,telegramApproved:false},{runtime,verifyBrowserBearer:verify,telegramRuntime:telegram}));
 const http=(bearer,key,body={},path='/v1/telegram/link',srv=server,method='POST',overrides={})=>new Promise((resolve,reject)=>{
  const bytes=['GET','HEAD'].includes(method)?null:Buffer.from(JSON.stringify(body));
  const headers={host:new URL(origin).host,'x-ravdic-version':'1','x-ravdic-proxy-token':config.proxyToken,'x-ravdic-client-ip':'127.0.0.1','idempotency-key':key,...(bytes?{'content-type':'application/json','content-length':bytes.length}:{}),...overrides};
  if(bearer)headers.authorization='Bearer '+bearer;
  const req=httpRequest({hostname:'127.0.0.1',port:srv.address().port,path,method,headers},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>{try{const raw=Buffer.concat(parts).toString();if(res.statusCode!==200)assert.equal(raw,'');resolve({status:res.statusCode,body:raw?JSON.parse(raw):null});}catch(e){reject(e);}});});
  req.setTimeout(15000,()=>req.destroy(Error('fixture HTTP timeout')));req.on('error',reject);req.end(bytes??undefined);
 });
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/link',disabledServer)).status,404);
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/proof',server)).status,404);
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/link',server,'POST',{'x-ravdic-proxy-token':'invalid'})).status,403);
 assert.equal((await http(ab,randomUUID(),{},'/v1/health',server,'GET')).status,200);
 assert.equal((await http(ab,randomUUID(),{},'/v1/devices',server,'GET')).status,200); 
 // Proposed profile identity format is the exact confirmed LinkState.identity.
 // This fixture does not establish a final cross-device or profile edit contract.
 let profileIp=10;
 const readProfile=async(bearer)=>(await http(bearer,randomUUID(),{},'/v1/profile',server,'GET',{'x-ravdic-client-ip':'192.0.2.'+(profileIp++)}));
 const profile=async(bearer,subject,identity=null)=>{
  const r=await readProfile(bearer);assert.equal(r.status,200);assert.equal(r.body.version,1);assert.equal(r.body.data.userId,subject);
  if(identity===null)assert.equal(Object.hasOwn(r.body.data,'telegram'),false);
  else assert.equal(r.body.data.telegram,identity);
  for(const key of ['code','link','attempt','telegram_id','link_hash','code_mac','sessionId'])assert.equal(Object.hasOwn(r.body.data,key),false);
  return r.body.data;
 };
 const beforeProfile=await profile(ab,a.id);await profile(ab2,a.id);await profile(bb,b.id);
 assert.equal((await readProfile(null)).status,401);

 const newAttempt=()=>({id:randomUUID(),digest:randomBytes(32),link:randomBytes(32),mac:randomBytes(32),expires:new Date(Date.now()+240000)});
 const direct=(fn,args,casts)=>call(gateway,'ravdic_evoai_gateway',fn,args,casts);
 const reserve=(bearer,o,keyVersion=activeVersion)=>direct('reserve_begin',[bearer,o.digest,o.id,keyVersion,o.expires],['text','bytea','uuid','text','timestamptz']);
 const derive=(o,r)=>{const x=codec.derive({attempt:r.data.attempt,sessionId:r.data.sessionId,requestDigest:o.digest,keyVersion:r.data.keyVersion});o.id=r.data.attempt;o.keyVersion=r.data.keyVersion;o.link=x.linkHash;o.mac=x.codeMac;return x;};
 const commit=(bearer,o,keyVersion=o.keyVersion,link=o.link,mac=o.mac)=>direct('commit_begin',[bearer,o.digest,o.id,keyVersion,link,mac],['text','bytea','uuid','text','bytea','bytea']);
 const offer=async(bearer,o)=>{const r=await reserve(bearer,o);if(r.status!==200)return r;derive(o,r);return commit(bearer,o);};
 const start=(pool,bot,sender,update,o)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_start',[sender,update,o.link],['text','bigint','bytea']);
 const pending=(pool,bot,sender)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_pending',[sender],['text']);
 const code=(pool,bot,sender,update,o,mac=o.mac)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_code',[sender,update,o.id,mac],['text','bigint','uuid','bytea']);
 const confirm=(bearer,o,id)=>direct('confirm_link',[bearer,o.id,'Telegram ID '+id],['text','uuid','text']);
 const o0=newAttempt();assert.equal((await offer(ab,o0)).status,503);assert.equal(await start(evo,'evo','111',1,o0),false);
 assert.equal((await http(ab,randomUUID())).status,503);assert.equal((await http(null,randomUUID())).status,401);
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 assert.equal((await offer(ab,newAttempt())).status,403);
 await allow(a.id,true,-1);assert.equal((await offer(ab,newAttempt())).status,403);
 await allow(a.id);await allow(b.id);
 // Only reserve/commit may issue after the patch; direct fixture-era gateway begin is revoked.
 await assert.rejects(direct('start_link',[ab,randomUUID(),randomBytes(32),randomBytes(32),new Date(Date.now()+240000)],['text','uuid','bytea','bytea','timestamptz']),e=>e.code==='42501');
 for(const [pool,r] of [[evo,'ravdic_evoai_telegram_evo'],[vexa,'ravdic_evoai_telegram_vexa']])await assert.rejects(call(pool,r,'reserve_begin',[ab,randomBytes(32),randomUUID(),activeVersion,new Date(Date.now()+240000)],['text','bytea','uuid','text','timestamptz']),e=>e.code==='42501');
 const q1=newAttempt(),q1r=await reserve(ab,q1),q1retry={...newAttempt(),digest:q1.digest};
 assert.equal(q1r.status,200);assert.equal(q1r.data.committed,false);
 assert.deepEqual(await reserve(ab,q1retry,'fixture-v2'),q1r);
 assert.equal((await reserve(ab2,q1retry)).status,409);assert.equal((await reserve(bb,q1retry)).status,409);
 assert.equal((await admin.query('SELECT count(*)::int AS n FROM '+ns+'.attempts WHERE attempt=$1',[q1r.data.attempt])).rows[0].n,0);
 const q1issued=derive(q1,q1r);assert.equal((await commit(ab,q1,'fixture-v2')).status,409);
 const committed=await commit(ab,q1);assert.equal(committed.status,200);assert.equal(committed.data.attempt,q1r.data.attempt);
 assert.deepEqual(await commit(ab,q1),committed);assert.equal((await commit(ab,q1,q1.keyVersion,randomBytes(32),q1.mac)).status,409);
 const q1committed=await reserve(ab,q1retry);assert.equal(q1committed.data.committed,true);assert.equal(q1committed.data.attempt,q1.id);
 assert.deepEqual(derive(q1retry,q1committed),q1issued);
 // Two new reservations are serialized. Superseding an uncommitted reservation cannot cancel
 // an actually committed old attempt. Commit of the newest reservation replaces it atomically.
 const q2=newAttempt(),q2r=await reserve(ab,q2);derive(q2,q2r);const q3=newAttempt(),q3r=await reserve(ab,q3);derive(q3,q3r);
 assert.equal((await commit(ab,q2)).status,409);
 assert.equal((await admin.query('SELECT state FROM '+ns+'.attempts WHERE attempt=$1',[q1.id])).rows[0].state,'pending');
 const qholder=await admin.connect();try{
  await qholder.query('BEGIN');await qholder.query('SELECT attempt FROM '+ns+'.attempts WHERE attempt=$1 FOR UPDATE',[q1.id]);
  const pendingCommit=commit(ab,q3);let blocked=false;for(let i=0;i<100;i++){if((await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE $1",['%'+ns+'.commit_begin(%'])).rows[0].n===1){blocked=true;break;}await new Promise(r=>setTimeout(r,25));}assert.equal(blocked,true);
  await allow(a.id,false);await qholder.query('COMMIT');assert.equal((await pendingCommit).status,403);
 }finally{await qholder.query('ROLLBACK');qholder.release();}
 assert.equal((await admin.query('SELECT state FROM '+ns+'.attempts WHERE attempt=$1',[q1.id])).rows[0].state,'pending');await allow(a.id);
 assert.equal((await commit(ab,q3)).status,200);assert.equal((await admin.query('SELECT state FROM '+ns+'.attempts WHERE attempt=$1',[q1.id])).rows[0].state,'cancelled');
 assert.equal((await reserve(ab,q1retry)).status,409);
 const collision=newAttempt(),collisionRes=await reserve(ab,collision);derive(collision,collisionRes);
 // The old q1 hash remains unique; forced duplicate is rejected without cancelling active q3.
 assert.equal((await commit(ab,collision,collision.keyVersion,q1.link,collision.mac)).status,409);
 assert.equal((await admin.query('SELECT state FROM '+ns+'.attempts WHERE attempt=$1',[q3.id])).rows[0].state,'pending');
 assert.equal((await admin.query('SELECT state FROM '+ns+'.begin_requests WHERE request_digest=$1',[collision.digest])).rows[0].state,'reserved');
 assert.equal(await direct('cancel_link',[ab,q3.id],['text','uuid']),true);
 // Exercise the exact client POST empty-body contract and prove stable replay through refresh.
 const httpKey=randomUUID();assert.equal((await http(null,httpKey)).status,401);assert.equal((await http(ab,httpKey,{unexpected:true})).status,400);
 const duplicate=await Promise.all([http(ab,httpKey),http(ab,httpKey)]);assert.equal(duplicate[0].status,200);assert.deepEqual(duplicate[0],duplicate[1]);
 const before=duplicate[0].body.data;assert.deepEqual(Object.keys(before).sort(),['attempt','code','expires','link','state','userId'].sort());assert.equal(before.userId,a.id);
 activeVersion='fixture-v2';await close(server);server=null;codec=createTelegramLinkIssueCodec({issueKeys,activeKeyVersion:activeVersion,requestDigestKey,proofKey});telegram=createTelegramLinkPgRuntime({pool:gateway,codec,enabled:true});server=await listen(create());const refreshed=await runtime.backend.refresh({body:{sessionId:sessionA.sessionId,refresh:sessionA.refresh},idempotencyKey:randomUUID()});assert.equal(refreshed.status,200);assert.equal(refreshed.data.sessionId,sessionA.sessionId);ab=refreshed.data.access;
 assert.deepEqual(await http(ab,httpKey),duplicate[0]);assert.equal((await http(ab2,httpKey)).status,409);assert.equal((await http(bb,httpKey)).status,409);
 const digest=codec.requestDigest(httpKey),row=(await admin.query('SELECT app_session_id,attempt,key_version,state FROM '+ns+'.begin_requests WHERE request_digest=$1',[digest])).rows[0];
 assert.deepEqual(row,{app_session_id:sessionA.sessionId,attempt:before.attempt,key_version:'fixture-v1',state:'committed'});
 const expected=codec.derive({attempt:before.attempt,sessionId:sessionA.sessionId,requestDigest:digest,keyVersion:'fixture-v1'}),stored=(await admin.query('SELECT link_hash,code_mac FROM '+ns+'.attempts WHERE attempt=$1',[before.attempt])).rows[0];assert.deepEqual(stored,{link_hash:expected.linkHash,code_mac:expected.codeMac});
 const cols=(await admin.query("SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name='begin_requests' ORDER BY ordinal_position",[ns])).rows.map(z=>z.column_name);assert.deepEqual(cols,['request_digest','subject_id','app_session_id','attempt','key_version','state','created_at','expires_at']);
 assert.equal((await admin.query("SELECT (to_jsonb(q)::text LIKE '%'||$2||'%' OR to_jsonb(q)::text LIKE '%'||$3||'%') AS raw FROM "+ns+".begin_requests q WHERE q.request_digest=$1",[digest,httpKey,before.link])).rows[0].raw,false);
 assert.equal((await http(ab,randomUUID(),{attempt:before.attempt},'/v1/telegram/cancel')).status,200);assert.equal((await http(ab,httpKey)).status,409);
 const expiredRequest=newAttempt();expiredRequest.expires=new Date(Date.now()+1000);const er=await reserve(ab,expiredRequest);assert.equal(er.status,200);derive(expiredRequest,er);await new Promise(r=>setTimeout(r,1100));assert.equal((await commit(ab,expiredRequest)).status,409);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM "+ns+".bot_receipts")).rows[0].n,0);
 assert.equal((await admin.query("SELECT to_regprocedure('"+ns+".bot_verified_fixture(bytea,bytea,text)') IS NULL AND to_regprocedure('"+ns+".bot_attempt_fixture(bytea)') IS NULL AS absent")).rows[0].absent,true);
 for(const roleName of ['ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa'])assert.equal((await admin.query("SELECT rolcanlogin OR rolsuper OR rolbypassrls AS unsafe FROM pg_roles WHERE rolname=$1",[roleName])).rows[0].unsafe,false);
 for(const [pool,r] of [[gateway,'ravdic_evoai_gateway'],[evo,'ravdic_evoai_telegram_evo'],[vexa,'ravdic_evoai_telegram_vexa']]) {
  const c=await pool.connect();try{await c.query('BEGIN');await c.query('SET LOCAL ROLE '+r);await assert.rejects(c.query('SELECT * FROM '+ns+'.pilot_subjects'),e=>e.code==='42501');await c.query('ROLLBACK');}finally{c.release();}
 }
 // Hold the subject lock, expire its independent eligibility, then release; no desktop attempt is created.
 const waitLock=async(pattern)=>{for(let i=0;i<100;i++){if((await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE $1",['%'+pattern+'%'])).rows[0].n===1)return;await new Promise(r=>setTimeout(r,25));}throw Error('expected lock wait');};
 const g=await admin.connect();try{
  await g.query('BEGIN');await g.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[a.id]);
  const pendingOffer=offer(ab,newAttempt());await waitLock(ns+'.reserve_begin(');
  await allow(a.id,false);await g.query('COMMIT');assert.equal((await pendingOffer).status,403);
 }finally{await g.query('ROLLBACK');g.release();}
 await allow(a.id);
 // A bot claim waiting for a row lock must also reject independent expiry after the lock.
 const held=newAttempt();assert.equal((await offer(ab,held)).status,200);
 const holder=await admin.connect();try{
  await holder.query('BEGIN');await holder.query('SELECT attempt FROM '+ns+'.attempts WHERE attempt=$1 FOR UPDATE',[held.id]);
  const pendingStart=start(evo,'evo','555',900,held);await waitLock(ns+'.evo_start(');
  await allow(a.id,true,-1);await holder.query('COMMIT');assert.equal(await pendingStart,false);
 }finally{await holder.query('ROLLBACK');holder.release();}
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM "+ns+".bot_receipts WHERE update_id=900")).rows[0].n,0);
 await allow(a.id);
 const heldCode=newAttempt();assert.equal((await offer(ab,heldCode)).status,200);assert.equal(await start(evo,'evo','555',901,heldCode),true);
 const holder2=await admin.connect();try{
  await holder2.query('BEGIN');await holder2.query('SELECT attempt FROM '+ns+'.attempts WHERE attempt=$1 FOR UPDATE',[heldCode.id]);
  const pendingCode=code(evo,'evo','555',902,heldCode);await waitLock(ns+'.evo_code(');
  await allow(a.id,false);await holder2.query('COMMIT');assert.equal(await pendingCode,false);
 }finally{await holder2.query('ROLLBACK');holder2.release();}
 assert.equal(await pending(evo,'evo','555'),null);await allow(a.id);
 assert.equal(await direct('cancel_link',[ab,heldCode.id],['text','uuid']),true);
 await assert.rejects(call(evo,'ravdic_evoai_telegram_evo','vexa_start',['111',2,o0.link],['text','bigint','bytea']),e=>e.code==='42501');
 await assert.rejects(call(evo,'ravdic_evoai_telegram_evo','confirm_link',[ab,o0.id,'Telegram ID 111'],['text','uuid','text']),e=>e.code==='42501');
 await assert.rejects(call(gateway,'ravdic_evoai_gateway','evo_pending',['111'],['text']),e=>e.code==='42501');
 const o=newAttempt();assert.equal((await offer(ab,o)).status,200);
 const race=await Promise.all([start(evo,'evo','111',3,o),start(vexa,'vexa','222',3,o)]);assert.equal(race.filter(Boolean).length,1);
 const bot=race[0]?'evo':'vexa',p=race[0]?evo:vexa,sender=race[0]?'111':'222',other=race[0]?vexa:evo,otherBot=race[0]?'vexa':'evo';
 assert.deepEqual(await pending(p,bot,sender),{attempt:o.id,linkHash:o.link.toString('hex'),state:'pending'});
 assert.equal(await pending(other,otherBot,sender),null);
 assert.equal(await code(other,otherBot,sender,4,o),false);
 assert.equal(await code(p,bot,'333',4,o),false);
 for(let i=10;i<15;i++)assert.equal(await code(p,bot,sender,i,o,randomBytes(32)),false);
 assert.equal(await code(p,bot,sender,16,o),false);assert.equal(await pending(p,bot,sender),null);
 const o1=newAttempt();assert.equal((await offer(ab,o1)).status,200);assert.equal(await start(evo,'evo','111',30,o1),true);
 assert.equal(await start(evo,'evo','111',30,o1),false);
 assert.equal(await code(evo,'evo','111',31,o1),true);
 assert.equal(await code(evo,'evo','111',31,o1),false);
 assert.equal(await pending(evo,'evo','111').then(x=>x.state),'ready');
 await profile(ab,a.id);await profile(bb,b.id); // ready identity is not in profile

 assert.equal((await confirm(bb,o1,'111')).status,403);
 assert.equal((await confirm(ab2,o1,'111')).status,403);
 assert.equal((await confirm(ab,o1,'456')).status,409);
 assert.equal((await confirm(ab,o1,'000111')).status,409,'leading-zero identity alias must not verify');
 assert.equal((await confirm(ab,o1,'111')).status,200);
 const linkedProfile=await profile(ab,a.id,'Telegram ID 111');const {telegram:projected,...base}=linkedProfile;assert.equal(projected,'Telegram ID 111');assert.deepEqual(base,beforeProfile,'unrelated profile fields changed');
 await profile(ab2,a.id);await profile(bb,b.id);assert.equal((await readProfile(sessionA.access)).status,401,'rotated old bearer accepted');
 // Restricted bot roles cannot read the account profile with a supplied bearer.
 for(const [pool,roleName] of [[evo,'ravdic_evoai_telegram_evo'],[vexa,'ravdic_evoai_telegram_vexa']]){
  const cl=await pool.connect();try{await cl.query('BEGIN');await cl.query('SET LOCAL ROLE '+roleName);await assert.rejects(cl.query('SELECT ravdic_desktop_grant_private.read_profile($1)',[ab]),e=>e.code==='42501');}finally{await cl.query('ROLLBACK');cl.release();}
 }

 const o2=newAttempt();assert.equal((await offer(bb,o2)).status,200);assert.equal(await start(vexa,'vexa','111',32,o2),false);
 const unlinked=await http(ab,randomUUID(),{},'/v1/telegram/link',server,'DELETE');assert.equal(unlinked.status,200);assert.deepEqual(unlinked.body.data,{accepted:true});
 await profile(ab,a.id); // immediate omission after actual unlink

 // Old bot update IDs remain claimed even when a new attempt is issued.
 const replay=newAttempt();assert.equal((await offer(ab,replay)).status,200);
 assert.equal(await start(evo,'evo','111',30,replay),false);assert.equal(await start(evo,'evo','111',35,replay),true);
 assert.equal(await code(evo,'evo','111',31,replay),false);assert.equal(await code(evo,'evo','111',36,replay),true);
 assert.equal(await direct('cancel_link',[ab,replay.id],['text','uuid']),true);
 assert.equal(await start(vexa,'vexa','111',33,o2),true);
 await admin.query("UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=false WHERE subject_id=$1",[b.id]);
 assert.equal(await code(vexa,'vexa','111',34,o2),false);
 assert.equal(await pending(vexa,'vexa','111'),null);
 // Revocation and expiry of the independent Telegram gate do not change account login.
 const o3=newAttempt();assert.equal((await offer(ab,o3)).status,200);assert.equal(await start(evo,'evo','777',50,o3),true);assert.equal(await code(evo,'evo','777',51,o3),true);
 const holder3=await admin.connect();try{
  await holder3.query('BEGIN');await holder3.query('SELECT attempt FROM '+ns+'.attempts WHERE attempt=$1 FOR UPDATE',[o3.id]);
  const pendingConfirm=confirm(ab,o3,'777');await waitLock(ns+'.confirm_link(');
  await allow(a.id,true,-1);await holder3.query('COMMIT');assert.equal((await pendingConfirm).status,403);
 }finally{await holder3.query('ROLLBACK');holder3.release();}
 assert.equal((await direct('link_status',[ab,o3.id],['text','uuid'])).status,403);assert.equal(await pending(evo,'evo','777'),null);
 await allow(a.id);
 const readyHttp=await http(ab,randomUUID(),{attempt:o3.id},'/v1/telegram/status');assert.equal(readyHttp.status,200);assert.equal(readyHttp.body.data.identity,'Telegram ID 777');
 await profile(ab,a.id);

 assert.equal((await http(ab2,randomUUID(),{attempt:o3.id},'/v1/telegram/status')).status,403);
 const confirmedHttp=await http(ab,randomUUID(),{attempt:o3.id,identity:'Telegram ID 777'},'/v1/telegram/confirm');assert.equal(confirmedHttp.status,200);assert.equal(confirmedHttp.body.data.state,'linked');
 await profile(ab,a.id,confirmedHttp.body.data.identity);await profile(ab2,a.id);
 await allow(a.id,false);await profile(ab,a.id);
 await allow(a.id,true,-1);await profile(ab,a.id);
 await allow(a.id);await profile(ab,a.id,confirmedHttp.body.data.identity);

 await admin.query("UPDATE "+ns+".control SET mode='disabled'");assert.equal((await offer(ab,newAttempt())).status,503);assert.equal(await pending(evo,'evo','777'),null);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM "+ns+".links")).rows[0].n,1);
 await profile(ab,a.id); // actual verified link remains stored behind closed Telegram gate
 await admin.query("UPDATE ravdic_desktop_grant_private.app_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[sessionA.sessionId]);
 assert.equal((await readProfile(ab)).status,401);
 await profile(ab2,a.id);
 assert.equal((await readProfile(bb)).status,401);
 console.log('PROPOSED_LOCAL_PROFILE_TELEGRAM_IDENTITY=PASS;ACTUAL_REGISTERED_BEARER_PROFILE_HTTP;NO_LINK_READY_OMIT;CONFIRM_EXACT_IDENTITY;OTHER_OWNER_OTHER_SESSION_OMIT;OLD_BEARER_DENIED;UNLINK_OMIT;GATE_EXPIRY_REVOKE;NO_PROOF_SECRETS;BOT_READ_DENIED');

 console.log('ACTUAL_LOCAL_TELEGRAM_GATEWAY_HTTP=PASS;ACTUAL_LOOPBACK;PROXY_TOKEN;DEFAULT_404;NO_PROOF_ROUTE;ACCOUNT_ROUTES;EMPTY_BODY_HTTP;STATUS_CONFIRM_UNLINK_HTTP;SAME_SESSION_REFRESH;CROSS_SESSION_CONFLICT;KEY_VERSION_REPLAY;CONCURRENT_REPLAY;NO_RAW;RESERVATION_SUPERSEDE;COLLISION_ROLLBACK;POST_LOCK_COMMIT;DEFAULT_OFF;SUBJECT_EXPIRY;POST_LOCK_DESKTOP;POST_LOCK_START;POST_LOCK_CODE;POST_LOCK_CONFIRM;CROSS_BOT_DENIED;DURABLE_REPLAY;SAME_SESSION;UNIQUE_ID;REVOKED_DENIED');
}finally{for(const s of [server,disabledServer])if(s?.listening)await new Promise(ok=>s.close(ok));for(const p of pools)await p.end();await admin.end();}
