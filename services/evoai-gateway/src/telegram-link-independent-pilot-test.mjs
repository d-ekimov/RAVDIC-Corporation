// Independent disabled-pilot contract: disposable PostgreSQL + local Auth; no Telegram/provider calls.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(api.protocol!=='http:'||!['127.0.0.1','localhost'].includes(api.hostname)||api.port!=='54321'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const auth=api.origin+'/auth/v1',verify=createBrowserBearerVerifier({authBase:auth,publicKey:anon,localFixture:true});
const gen=()=>randomBytes(32).toString('base64url'),authorityKey=randomUUID(),ns='ravdic_evoai_telegram_private';
const admin=new pg.Pool({connectionString:db.toString(),max:3});const pools=[];
async function post(path,body,key=anon){const r=await fetch(auth+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'});assert.ok(r.ok,'local Auth status='+r.status);return r.json();}
async function account(){const email='telegram-fixture-'+randomUUID()+'@example.test',password='Fixture-'+gen(),u=await post('/admin/users',{email,password,email_confirm:true},service);await admin.query("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES($1,'evoai',true)",[u.id]);await admin.query("INSERT INTO ravdic_desktop_grant_private.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[u.id]);return {id:u.id,email,password};}
async function role(name,parent){const pwd=gen();await admin.query("CREATE ROLE "+name+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT "+parent+" TO "+name);const url=new URL(db.toString());url.username=name;url.password=pwd;const p=new pg.Pool({connectionString:url.toString(),max:3});pools.push(p);return p;}
async function call(pool,role,fn,args,casts){const client=await pool.connect();try{await client.query('BEGIN');await client.query('SET LOCAL ROLE '+role);const params=casts.map((x,i)=>'$'+(i+1)+'::'+x).join(',');const r=await client.query('SELECT '+ns+'.'+fn+'('+params+') AS value',args);await client.query('COMMIT');return r.rows[0].value;}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}
const allow=(id,enabled=true,seconds=300)=>admin.query('INSERT INTO '+ns+'.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,$2,clock_timestamp()+make_interval(secs=>$3)) ON CONFLICT(subject_id) DO UPDATE SET enabled=excluded.enabled,allowed_until=excluded.allowed_until',[id,enabled,seconds]);
try{
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='pilot',authority_key=$1",[authorityKey]);
 const gateway=await role('gateway_link_login','ravdic_evoai_gateway'),evo=await role('tg_fixture_evo_login','ravdic_evoai_telegram_evo'),vexa=await role('tg_fixture_vexa_login','ravdic_evoai_telegram_vexa');
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return bearer;}
 const a=await account(),b=await account(),ab=await device(a,'tg-a1'),ab2=await device(a,'tg-a2'),bb=await device(b,'tg-b1');
 const newAttempt=()=>({id:randomUUID(),link:randomBytes(32),mac:randomBytes(32),expires:new Date(Date.now()+240000)});
 const direct=(fn,args,casts)=>call(gateway,'ravdic_evoai_gateway',fn,args,casts);
 const offer=(bearer,o)=>direct('start_link',[bearer,o.id,o.link,o.mac,o.expires],['text','uuid','bytea','bytea','timestamptz']);
 const start=(pool,bot,sender,update,o)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_start',[sender,update,o.link],['text','bigint','bytea']);
 const pending=(pool,bot,sender)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_pending',[sender],['text']);
 const code=(pool,bot,sender,update,o,mac=o.mac)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_code',[sender,update,o.id,mac],['text','bigint','uuid','bytea']);
 const confirm=(bearer,o,id)=>direct('confirm_link',[bearer,o.id,'Telegram ID '+id],['text','uuid','text']);
 const o0=newAttempt();assert.equal((await offer(ab,o0)).status,503);assert.equal(await start(evo,'evo','111',1,o0),false);
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 assert.equal((await offer(ab,newAttempt())).status,403);
 await allow(a.id,true,-1);assert.equal((await offer(ab,newAttempt())).status,403);
 await allow(a.id);await allow(b.id);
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
  const pendingOffer=offer(ab,newAttempt());await waitLock(ns+'.start_link(');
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
 assert.equal((await confirm(bb,o1,'111')).status,403);
 assert.equal((await confirm(ab2,o1,'111')).status,403);
 assert.equal((await confirm(ab,o1,'456')).status,409);
 assert.equal((await confirm(ab,o1,'111')).status,200);
 const o2=newAttempt();assert.equal((await offer(bb,o2)).status,200);assert.equal(await start(vexa,'vexa','111',32,o2),false);
 assert.equal(await direct('unlink',[ab],['text']),true);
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
 await allow(a.id);assert.equal((await confirm(ab,o3,'777')).status,200);
 await admin.query("UPDATE "+ns+".control SET mode='disabled'");assert.equal((await offer(ab,newAttempt())).status,503);assert.equal(await pending(evo,'evo','777'),null);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM "+ns+".links")).rows[0].n,1);
 console.log('ACTUAL_LOCAL_TELEGRAM_INDEPENDENT_PILOT=PASS;DEFAULT_OFF;SUBJECT_EXPIRY;POST_LOCK_DESKTOP;POST_LOCK_START;POST_LOCK_CODE;POST_LOCK_CONFIRM;CROSS_BOT_DENIED;DURABLE_REPLAY;SAME_SESSION;UNIQUE_ID;REVOKED_DENIED');
}finally{for(const p of pools)await p.end();await admin.end();}
