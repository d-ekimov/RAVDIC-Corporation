// Real disposable PostgreSQL + local Auth. No Telegram/provider calls or production endpoints.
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
const adminCall=async(fn,args,casts)=>{const params=casts.map((x,i)=>'$'+(i+1)+'::'+x).join(',');return (await admin.query('SELECT '+ns+'.'+fn+'('+params+') AS value',args)).rows[0].value;};
try{
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='pilot',authority_key=$1",[authorityKey]);
 const gateway=await role('gateway_link_login','ravdic_evoai_gateway'),evo=await role('tg_fixture_evo_login','ravdic_evoai_telegram_evo'),vexa=await role('tg_fixture_vexa_login','ravdic_evoai_telegram_vexa');
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return bearer;}
 const a=await account(),b=await account(),ab=await device(a,'tg-a1'),ab2=await device(a,'tg-a2'),bb=await device(b,'tg-b1');
 const newAttempt=()=>({id:randomUUID(),link:randomBytes(32),mac:randomBytes(32),expires:new Date(Date.now()+240000)});
 const offer=(bearer,o)=>adminCall('start_link',[bearer,o.id,o.link,o.mac,o.expires],['text','uuid','bytea','bytea','timestamptz']);
 const start=(pool,bot,sender,update,o)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_start',[sender,update,o.link],['text','bigint','bytea']);
 const pending=(pool,bot,sender)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_pending',[sender],['text']);
 const code=(pool,bot,sender,update,o,mac=o.mac)=>call(pool,'ravdic_evoai_telegram_'+bot,bot+'_code',[sender,update,o.id,mac],['text','bigint','uuid','bytea']);
 const confirm=(bearer,o,id)=>adminCall('confirm_link',[bearer,o.id,'Telegram ID '+id],['text','uuid','text']);
 const o0=newAttempt();assert.equal((await offer(ab,o0)).status,503);assert.equal(await start(evo,'evo','111',1,o0),false);
 await admin.query("UPDATE "+ns+".control SET mode='fixture'");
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
 assert.equal(await adminCall('unlink',[ab],['text']),true);
 assert.equal(await start(vexa,'vexa','111',33,o2),true);
 await admin.query("UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=false WHERE subject_id=$1",[b.id]);
 assert.equal(await code(vexa,'vexa','111',34,o2),false);
 assert.equal(await pending(vexa,'vexa','111'),null);
 console.log('ACTUAL_LOCAL_TELEGRAM_BOT_ROLES=PASS;DEFAULT_OFF;CROSS_BOT_DENIED;RACE;FIVE_FAILURES;SAME_SESSION;UNIQUE_ID;UNLINK;REVOKED_DENIED');
}finally{for(const p of pools)await p.end();await admin.end();}
