// Disposable local Postgres only; no external provider calls or real credentials.
import pg from 'pg';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {rootCertificates} from 'node:tls';
import {mkdtemp,chmod,readFile,lstat,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {bootstrapBotIdentities,createProtectedCredentialStore} from './telegram-bot-bootstrap-candidate.mjs';
const db=new URL(process.env.DB_URL??'');if(db.protocol!=='postgresql:'||db.hostname!=='127.0.0.1'||db.port!=='54322')throw Error('LOCAL_ONLY');
const bots=['evo','vexa'],role=b=>'ravdic_evoai_telegram_'+b,login=b=>role(b)+'_login',ns='ravdic_evoai_telegram_private';
const connect=async(url=db)=>{const c=new pg.Client({connectionString:url.toString(),ssl:false});await c.connect();return c;};
const loginUrl=(b,password)=>{const u=new URL(db);u.username=login(b);u.password=password;return u.toString();};
const connectLogin=(b,p)=>connect(loginUrl(b,p));
const admin=await connect(),dir=await mkdtemp(join(tmpdir(),'evoai-tg-bootstrap-fixture-'));await chmod(dir,0o700);
const target=join(dir,'credentials'),proofKey=randomBytes(32).toString('base64'),ca=rootCertificates[0];
const store=()=>createProtectedCredentialStore({destination:target,proofKey,ca,connectionUrl:loginUrl});
const ids=async()=> (await admin.query("SELECT rolname,oid::text AS oid FROM pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname",[bots.map(login)])).rows;
const before=async()=> (await admin.query("SELECT a.rolname AS parent,b.rolname AS member,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles a ON a.oid=m.roleid JOIN pg_roles b ON b.oid=m.member WHERE a.rolname=ANY($1::text[]) ORDER BY a.rolname,b.rolname",[bots.map(role)])).rows;
const bootstrap=(s,verify=connectLogin)=>bootstrapBotIdentities({connectAdmin:()=>connect(),connectLogin:verify,store:s});
const noNew=async()=>{assert.equal((await ids()).length,0);await assert.rejects(lstat(target),e=>e.code==='ENOENT');};
const clean=async()=>{for(const b of bots){const exists=(await admin.query('SELECT to_regrole($1) IS NOT NULL AS present',[login(b)])).rows[0].present;if(exists){await admin.query('ALTER ROLE '+login(b)+' NOLOGIN');await admin.query('REVOKE '+role(b)+' FROM '+login(b));await admin.query('DROP ROLE '+login(b));}}};
try{
 const original=await before();await noNew();
 // Gate is independently disabled and must stay so; refuse existing role, even a harmless NOLOGIN.
 await admin.query("CREATE ROLE "+login('evo')+" NOLOGIN");const old=(await ids())[0];
 await assert.rejects(bootstrap(store()),/BOOTSTRAP_STOP_NO_NEW_USABLE_IDENTITIES/);assert.deepEqual(await ids(),[old]);await admin.query('DROP ROLE '+login('evo'));
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 await assert.rejects(bootstrap(store()),/BOOTSTRAP_STOP_NO_NEW_USABLE_IDENTITIES/);await noNew();await admin.query("UPDATE "+ns+".control SET mode='disabled'");
 // Simulate filesystem staging failure after both attempted uncommitted identities exist.
 await assert.rejects(bootstrap({publish(){throw Error('FAKE_ONLY_STAGE_FAILURE');},published(){return false;}}),/BOOTSTRAP_STOP_NO_NEW_USABLE_IDENTITIES/);
 await noNew();assert.deepEqual(await before(),original);
 // Simulate failure after commit and first successful SCRAM login: compensation must drop exactly
 // those newly created role OIDs, restore membership snapshot and remove only its own root store.
 await assert.rejects(bootstrap(store(),async(b,p)=>{if(b==='vexa')throw Error('FAKE_ONLY_DEDICATED_LOGIN_FAILURE');return connectLogin(b,p);}),/BOOTSTRAP_STOP_NO_NEW_USABLE_IDENTITIES/);
 await noNew();assert.deepEqual(await before(),original);
 const protectedStore=store(),out=await bootstrap(protectedStore);assert.equal(out.status,'BOOTSTRAP_DEDICATED_TLS_SCOPE_READY_GATE_DISABLED');assert.deepEqual(out.ids,await ids());
 const rootStat=await lstat(target);assert.ok(rootStat.isDirectory());assert.equal(rootStat.mode&0o777,0o700);assert.equal(rootStat.uid,process.geteuid());
 assert.deepEqual((await readdir(target)).sort(),bots.slice().sort());
 const credentials={};
 for(const b of bots){
  const child=join(target,b);const st=await lstat(child);assert.ok(st.isDirectory());assert.equal(st.mode&0o777,0o700);
  assert.deepEqual((await readdir(child)).sort(),['db-ca.pem','db-url','proof-key']);
  for(const name of ['db-ca.pem','db-url','proof-key']){const f=await lstat(join(child,name));assert.ok(f.isFile());assert.equal(f.mode&0o777,0o600);assert.equal(f.uid,process.geteuid());}
  assert.equal((await readFile(join(child,'proof-key'),'utf8')).trim(),proofKey);
  const u=new URL((await readFile(join(child,'db-url'),'utf8')).trim());assert.equal(u.username,login(b));credentials[b]=u.password;
  const c=await connect(u);try{
   await c.query('BEGIN');await assert.rejects(c.query('SET LOCAL ROLE '+role(b==='evo'?'vexa':'evo')),e=>e.code==='42501');await c.query('ROLLBACK');
   await c.query('BEGIN');await assert.rejects(c.query('SET LOCAL ROLE ravdic_evoai_gateway'),e=>e.code==='42501');await c.query('ROLLBACK');
   await c.query('BEGIN');await c.query('SET LOCAL ROLE '+role(b));assert.equal((await c.query('SELECT current_user::text AS actor')).rows[0].actor,role(b));await c.query('ROLLBACK');
  }finally{await c.end();}
 }
 assert.notEqual(credentials.evo,credentials.vexa);
 // Preexisting protected credential store is never overwritten.
 assert.throws(()=>store(),/BOOTSTRAP_CREDENTIAL_DESTINATION_EXISTS_OR_UNSAFE/);
 assert.equal((await admin.query('SELECT mode FROM '+ns+'.control')).rows[0].mode,'disabled');
 for(const t of ['pilot_subjects','attempts','links','bot_receipts','begin_requests'])assert.equal((await admin.query('SELECT count(*)::int AS n FROM '+ns+'.'+t)).rows[0].n,0);
 await clean();protectedStore.remove();await noNew();assert.deepEqual(await before(),original);
 console.log('ACTUAL_LOCAL_BOT_CREDENTIAL_BOOTSTRAP=PASS;SCRAM_DISTINCT_LOGIN;GATE_DISABLED;EXISTING_ROLE_UNCHANGED;STAGING_ROLLBACK;POSTCOMMIT_COMPENSATION;ROLE_OID_SCOPE;PROTECTED_FILES;NO_CROSS_ROLE;NO_USER_DATA');
}finally{await clean();await admin.end();await rm(dir,{recursive:true,force:true});}
