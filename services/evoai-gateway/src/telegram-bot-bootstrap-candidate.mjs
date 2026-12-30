// Review-only owner-run bootstrap. No operation on import; no real calls in tests.
// Fixed roles and private schema; plaintext passwords exist only in process memory
// and root-protected credential files. SQL contains SCRAM verifiers, never passwords.
import pg from 'pg';
import {randomBytes,pbkdf2Sync,createHmac,createHash,X509Certificate} from 'node:crypto';
import {constants,openSync,fstatSync,readFileSync,readSync,closeSync,writeFileSync,fchmodSync,fsyncSync,lstatSync,realpathSync,mkdirSync,mkdtempSync,renameSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
const ns='ravdic_evoai_telegram_private';
const bots=['evo','vexa'],role=b=>'ravdic_evoai_telegram_'+b,login=b=>role(b)+'_login';
const lockedTables=['control','pilot_subjects','attempts','links','bot_receipts','begin_requests'];
const project='zzjfceazpjpavnyyigek',host='aws-0-eu-west-1.pooler.supabase.com';
const finalDir='/etc/ravdic/evoai-telegram-bridge-credentials',sourceDir='/etc/ravdic/evoai-gateway-credentials';
const fail=code=>{throw Error(code);};
function absent(path){try{lstatSync(path);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}}
function validProof(text){if(!/^[A-Za-z0-9+/]{43}=$/.test(text)||Buffer.from(text,'base64').toString('base64')!==text)fail('BOOTSTRAP_PROOF_INVALID');return text;}
function validCA(text){if(!/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(text))fail('BOOTSTRAP_CA_INVALID');new X509Certificate(text);return text;}
function secureSource(path,proof=false){
 const parent=dirname(path),d=lstatSync(parent);if(realpathSync(parent)!==parent||!d.isDirectory()||d.uid!==0||(d.mode&0o022)!==0||realpathSync(path)!==path)fail('BOOTSTRAP_SOURCE_UNSAFE');
 let fd;try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);const s=fstatSync(fd);
  if(!s.isFile()||s.uid!==0||(s.mode&(proof?0o077:0o022))!==0||s.size<1||s.size>(proof?128:65536))fail('BOOTSTRAP_SOURCE_UNSAFE');
  return readFileSync(fd,'utf8').trim();
 }finally{if(fd!==undefined)closeSync(fd);}
}
function syncDir(p){let fd;try{fd=openSync(p,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);fsyncSync(fd);}finally{if(fd!==undefined)closeSync(fd);}}
function secureWrite(path,text){
 let fd;try{fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);fchmodSync(fd,0o600);writeFileSync(fd,text,'utf8');fsyncSync(fd);}finally{if(fd!==undefined)closeSync(fd);}
}
function sameDir(path,id){try{const s=lstatSync(path);return s.isDirectory()&&!s.isSymbolicLink()&&s.dev===id.dev&&s.ino===id.ino&&s.uid===process.geteuid()&&(s.mode&0o777)===0o700;}catch{return false;}}
function parentSafe(p){const d=lstatSync(p);return realpathSync(p)===p&&d.isDirectory()&&d.uid===process.geteuid()&&(d.mode&0o022)===0;}
export function createProtectedCredentialStore({destination,proofKey,ca,connectionUrl}){
 const parent=dirname(destination);validProof(proofKey);validCA(ca);
 if(!parentSafe(parent)||!absent(destination))fail('BOOTSTRAP_CREDENTIAL_DESTINATION_EXISTS_OR_UNSAFE');
 let id=null;
 return Object.freeze({
  publish(passwords){
   if(id||!absent(destination)||!parentSafe(parent))fail('BOOTSTRAP_CREDENTIAL_DESTINATION_EXISTS_OR_UNSAFE');
   const stage=mkdtempSync(join(parent,'.evoai-tg-bridge-'));let moved=false;const staged=lstatSync(stage);
   try{
    if(!sameDir(stage,staged))fail('BOOTSTRAP_STAGE_UNSAFE');
    for(const bot of bots){
     const dir=join(stage,bot);mkdirSync(dir,{mode:0o700});
     const u=connectionUrl(bot,passwords[bot]);if(typeof u!=='string')fail('BOOTSTRAP_URI_INVALID');
     secureWrite(join(dir,'db-url'),u+'\n');secureWrite(join(dir,'db-ca.pem'),ca+'\n');secureWrite(join(dir,'proof-key'),proofKey+'\n');syncDir(dir);
    }
    syncDir(stage);if(!absent(destination))fail('BOOTSTRAP_CREDENTIAL_DESTINATION_EXISTS_OR_UNSAFE');
    renameSync(stage,destination);moved=true;id=staged;syncDir(parent);
   }catch(e){if(!moved&&sameDir(stage,staged))rmSync(stage,{recursive:true});throw e;}
  },
  remove(){
   if(id===null)return;
   if(!sameDir(destination,id))fail('BOOTSTRAP_CREDENTIAL_IDENTITY_CHANGED_STOP');
   rmSync(destination,{recursive:true});syncDir(parent);id=null;
  },
  published(){return id!==null;}
 });
}
export function scramVerifier(password,salt=randomBytes(16)){
 if(typeof password!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(password)||!Buffer.isBuffer(salt)||salt.length!==16)fail('BOOTSTRAP_PASSWORD_INVALID');
 const salted=pbkdf2Sync(password,salt,4096,32,'sha256'),client=createHmac('sha256',salted).update('Client Key').digest(),
 stored=createHash('sha256').update(client).digest('base64'),server=createHmac('sha256',salted).update('Server Key').digest('base64');
 salted.fill(0);client.fill(0);return 'SCRAM-SHA-256$4096:'+salt.toString('base64')+'$'+stored+':'+server;
}
async function acquire(c){
 await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='10s'");await c.query("SET LOCAL lock_timeout='3s'");await c.query("SET LOCAL idle_in_transaction_session_timeout='20s'");
 await c.query("SELECT pg_advisory_xact_lock(hashtext('ravdic.evoai.telegram.bot-login.bootstrap'))");
}
async function gate(c){
 const own=(await c.query("SELECT current_user::text AS actor,current_setting('server_version_num')::int AS version,current_setting('createrole_self_grant',true) AS grant_mode")).rows[0];
 if(own.actor!=='postgres'||own.version<170000||own.grant_mode!=='')fail('BOOTSTRAP_ADMIN_SCOPE_STOP');
 const tables=(await c.query("SELECT c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r' ORDER BY c.relname",[ns])).rows;
 if(tables.length!==lockedTables.length||tables.some(t=>!lockedTables.includes(t.relname)||!t.relrowsecurity))fail('BOOTSTRAP_SCHEMA_STOP');
 await c.query('LOCK TABLE '+lockedTables.map(t=>ns+'.'+t).join(',')+' IN SHARE MODE');
 const control=(await c.query('SELECT singleton,mode FROM '+ns+'.control')).rows;
 if(control.length!==1||control[0].singleton!==true||control[0].mode!=='disabled')fail('BOOTSTRAP_GATE_NOT_DISABLED');
 for(const t of lockedTables.slice(1))if((await c.query('SELECT EXISTS(SELECT 1 FROM '+ns+'.'+t+') AS populated')).rows[0].populated)fail('BOOTSTRAP_GATE_HAS_DATA');
 const parent=(await c.query("SELECT rolname,rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=ANY($1::text[])",[bots.map(role)])).rows;
 if(parent.length!==2||parent.some(r=>r.rolcanlogin||r.rolsuper||r.rolcreaterole||r.rolcreatedb||r.rolreplication||r.rolbypassrls))fail('BOOTSTRAP_PARENT_SCOPE_STOP');
 for(const b of bots){
  const r=role(b);
  if((await c.query("SELECT count(*)::int AS n FROM pg_auth_members m JOIN pg_roles x ON x.oid=m.member WHERE x.rolname=$1",[r])).rows[0].n!==0)fail('BOOTSTRAP_PARENT_SCOPE_STOP');
  const funcs=(await c.query("SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND has_function_privilege($2::name,p.oid,'EXECUTE') ORDER BY p.proname",[ns,r])).rows.map(x=>x.proname);
  if(funcs.join(',')!==[b+'_code',b+'_pending',b+'_start'].join(','))fail('BOOTSTRAP_PARENT_SCOPE_STOP');
  const tbl=(await c.query("SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r' AND has_table_privilege($2::name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS granted",[ns,r])).rows[0];
  if(tbl.granted)fail('BOOTSTRAP_PARENT_SCOPE_STOP');
 }
}
async function identities(c){return (await c.query("SELECT rolname,oid::text AS oid FROM pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname",[bots.map(login)])).rows;}
async function scope(c,ids,activated){
 const rows=await identities(c);if(rows.length!==2||rows.some((r,i)=>r.rolname!==ids[i].rolname||r.oid!==ids[i].oid))fail('BOOTSTRAP_LOGIN_IDENTITY_CHANGED');
 for(const b of bots){
  const l=login(b),r=role(b),other=role(b==='evo'?'vexa':'evo');
  const m=(await c.query(`SELECT x.rolcanlogin AS login,NOT(x.rolinherit OR x.rolsuper OR x.rolcreaterole OR x.rolcreatedb OR x.rolreplication OR x.rolbypassrls) AS restricted,x.rolconnlimit AS conn_limit,
    (SELECT count(*)::int FROM pg_auth_members m WHERE m.member=x.oid) AS memberships,
    EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles y ON y.oid=m.roleid WHERE m.member=x.oid AND y.rolname=$2 AND m.set_option AND NOT m.inherit_option AND NOT m.admin_option) AS exact,
    NOT has_schema_privilege(x.oid,$3::text,'USAGE') AS no_direct,NOT pg_has_role(x.oid,'ravdic_evoai_gateway','SET') AS no_gateway,NOT pg_has_role(x.oid,$4::name,'SET') AS no_other
    FROM pg_roles x WHERE x.rolname=$1`,[l,r,ns,other])).rows[0];
  if(!m||m.login!==activated||m.conn_limit!==3||m.memberships!==1||!['restricted','exact','no_direct','no_gateway','no_other'].every(k=>m[k]===true))fail('BOOTSTRAP_LOGIN_SCOPE_STOP');
  const own=(await c.query("SELECT x.rolname AS member,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles y ON y.oid=m.roleid JOIN pg_roles x ON x.oid=m.member WHERE y.rolname=$1",[l])).rows;
  if(own.some(x=>x.member!=='postgres'||!x.admin_option||x.inherit_option||x.set_option))fail('BOOTSTRAP_LOGIN_GRANT_STOP');
  const a=(await c.query("SELECT x.rolname AS member,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles y ON y.oid=m.roleid JOIN pg_roles x ON x.oid=m.member WHERE y.rolname=$1",[r])).rows;
  if(a.filter(x=>x.member===l&&x.set_option&&!x.inherit_option&&!x.admin_option).length!==1||a.some(x=>x.member!==l&&!(x.member==='postgres'&&x.admin_option&&!x.inherit_option&&!x.set_option)))fail('BOOTSTRAP_PARENT_MEMBERSHIP_STOP');
 }
}
async function initialParents(c){
 for(const b of bots){
  const a=(await c.query("SELECT x.rolname AS member,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles y ON y.oid=m.roleid JOIN pg_roles x ON x.oid=m.member WHERE y.rolname=$1",[role(b)])).rows;
  if(a.some(x=>x.member!=='postgres'||!x.admin_option||x.inherit_option||x.set_option))fail('BOOTSTRAP_PARENT_MEMBERSHIP_STOP');
 }
}
async function rollback(c){try{await c.query('ROLLBACK');}catch{}}
async function end(c){try{await c?.end();}catch{}}
async function compensate(connectAdmin,ids){
 let c;try{
  c=await connectAdmin();await acquire(c);await gate(c);
  const rows=await identities(c);
  if(rows.length===0){await c.query('ROLLBACK');return;}
  if(ids.length!==2||rows.some((r,i)=>r.oid!==ids[i]?.oid||r.rolname!==ids[i]?.rolname)||rows.length!==2)fail('BOOTSTRAP_ROLLBACK_IDENTITY_CHANGED_STOP');
  await scope(c,ids,true);
  for(const b of bots){await c.query('ALTER ROLE '+login(b)+' NOLOGIN');await c.query('REVOKE '+role(b)+' FROM '+login(b));await c.query('DROP ROLE '+login(b));}
  if((await identities(c)).length!==0)fail('BOOTSTRAP_ROLLBACK_STOP');
  await c.query('COMMIT');
 }catch(e){if(c)await rollback(c);throw e;}finally{await end(c);}
}
async function verifyLogin(connectLogin,b,password){
 let c;try{
  c=await connectLogin(b,password);await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='5s'");
  let r=(await c.query('SELECT session_user::text AS login,current_user::text AS active,current_database() AS database')).rows[0];
  if(r.login!==login(b)||r.active!==login(b)||r.database!=='postgres')fail('BOOTSTRAP_DEDICATED_LOGIN_STOP');
  await c.query('SET LOCAL ROLE '+role(b));
  r=(await c.query('SELECT session_user::text AS login,current_user::text AS active')).rows[0];
  if(r.login!==login(b)||r.active!==role(b))fail('BOOTSTRAP_DEDICATED_LOGIN_STOP');
  await c.query('ROLLBACK');
 }finally{if(c)await rollback(c);await end(c);}
}
// All external effects are explicit injected adapters; CLI below is the only production binding.
export async function bootstrapBotIdentities({connectAdmin,connectLogin,store}){
 let c,ids=[],commitAttempted=false,passwords=Object.create(null);
 try{
  c=await connectAdmin();await acquire(c);await gate(c);await initialParents(c);
  if((await identities(c)).length!==0)fail('BOOTSTRAP_LOGIN_ALREADY_EXISTS');
  for(const b of bots){
   const password=randomBytes(32).toString('base64url');passwords[b]=password;
   const verifier=scramVerifier(password);
   await c.query("CREATE ROLE "+login(b)+" NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3 PASSWORD '"+verifier+"'");
   await c.query('GRANT '+role(b)+' TO '+login(b)+' WITH ADMIN FALSE, INHERIT FALSE, SET TRUE');
  }
  if(passwords.evo===passwords.vexa)fail('BOOTSTRAP_COLLISION_STOP');
  ids=await identities(c);await scope(c,ids,false);
  // Root-only files are published while the DB transaction is still closed to other clients.
  store.publish(passwords);
  for(const b of bots)await c.query('ALTER ROLE '+login(b)+' LOGIN');
  await scope(c,ids,true);commitAttempted=true;await c.query('COMMIT');await end(c);c=null;
  for(const b of bots)await verifyLogin(connectLogin,b,passwords[b]);
  return Object.freeze({status:'BOOTSTRAP_DEDICATED_TLS_SCOPE_READY_GATE_DISABLED',ids});
 }catch{
  if(c){await rollback(c);await end(c);c=null;}
  if(commitAttempted){
   // COMMIT result may be ambiguous. Reconnect and verify exact role OIDs before compensation.
   try{await compensate(connectAdmin,ids);}catch{fail('BOOTSTRAP_RECONCILIATION_REQUIRED_KEEP_PROTECTED_CREDENTIALS');}
  }
  if(store.published())try{store.remove();}catch{fail('BOOTSTRAP_RECONCILIATION_REQUIRED_KEEP_PROTECTED_CREDENTIALS');}
  fail('BOOTSTRAP_STOP_NO_NEW_USABLE_IDENTITIES');
 }finally{for(const b of bots)passwords[b]='';}
}
function uri(bot,password){
 const u=new URL('postgresql://'+host+':5432/postgres');u.username=login(bot)+'.'+project;u.password=password;return u.toString();
}
function tlsClient(user,password,ca){
 return async()=>{const c=new pg.Client({host,port:5432,database:'postgres',user,password,ssl:{rejectUnauthorized:true,ca},connectionTimeoutMillis:5000,query_timeout:15000});
  c.on('error',()=>{});
  try{await c.connect();const t=c.connection.stream;if(!t?.encrypted||!t.authorized)fail('BOOTSTRAP_TLS_STOP');return c;}catch{await end(c);throw Error('BOOTSTRAP_TLS_STOP');}
 };
}
function hiddenInput(){
 const bytes=Buffer.alloc(4097);let n=0;
 try{while(n<bytes.length){const got=readSync(0,bytes,n,bytes.length-n,null);if(got===0)break;n+=got;}if(!n||n>4096)fail('BOOTSTRAP_INPUT_STOP');const v=bytes.subarray(0,n).toString('utf8');if(v.includes('\n')||v.includes('\r')||v.includes('\0'))fail('BOOTSTRAP_INPUT_STOP');return v;}finally{bytes.fill(0);}
}
async function cli(){
 let password='';
 try{
  if(process.geteuid()!==0||process.argv.length!==3||process.argv[2]!=='--apply-reviewed-owner-bootstrap'||Object.keys(process.env).some(k=>/^PG[A-Z_]/.test(k)))fail('BOOTSTRAP_EXPLICIT_REVIEW_REQUIRED');
  if(!absent(finalDir)||!parentSafe(dirname(finalDir)))fail('BOOTSTRAP_CREDENTIAL_DESTINATION_EXISTS_OR_UNSAFE');
  const ca=validCA(secureSource(join(sourceDir,'ca.pem'))),proofKey=validProof(secureSource(join(sourceDir,'telegram-proof-key'),true));password=hiddenInput();
  const store=createProtectedCredentialStore({destination:finalDir,ca,proofKey,connectionUrl:uri});
  const result=await bootstrapBotIdentities({connectAdmin:tlsClient('postgres.'+project,password,ca),connectLogin:(b,p)=>tlsClient(login(b)+'.'+project,p,ca)(),store});
  console.log(result.status);
 }catch(e){console.error(['BOOTSTRAP_RECONCILIATION_REQUIRED_KEEP_PROTECTED_CREDENTIALS','BOOTSTRAP_STOP_NO_NEW_USABLE_IDENTITIES'].includes(e?.message)?e.message:'BOOTSTRAP_REVIEW_PRECHECK_STOP');process.exitCode=1;}
 finally{password='';}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await cli();
