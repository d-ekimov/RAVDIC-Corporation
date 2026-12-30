// Review-only metadata lock for closed bridge launch. No user rows or Telegram calls.
import {createRequire} from 'node:module';
import {openSync,fstatSync,lstatSync,readFileSync,realpathSync,closeSync,constants} from 'node:fs';
import {X509Certificate} from 'node:crypto';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
const project='zzjfceazpjpavnyyigek',host='aws-0-eu-west-1.pooler.supabase.com';
const ns='ravdic_evoai_telegram_private',tables=['control','pilot_subjects','attempts','links','bot_receipts','begin_requests'];
const bots=['evo','vexa'],role=b=>'ravdic_evoai_telegram_'+b,login=b=>role(b)+'_login';
const fail=()=>{throw Error('BRIDGE_CLOSED_METADATA_STOP');};
async function verify(c){
 const who=(await c.query("SELECT current_user::text AS actor,current_database() AS database,current_setting('server_version_num')::int AS version")).rows[0];
 if(who.actor!=='postgres'||who.database!=='postgres'||who.version<170000)fail();
 const rows=(await c.query("SELECT c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r'",[ns])).rows;
 if(rows.length!==tables.length||rows.some(r=>!tables.includes(r.relname)||r.relrowsecurity!==true))fail();
 const control=(await c.query('SELECT singleton,mode FROM '+ns+'.control')).rows;
 if(control.length!==1||control[0].singleton!==true||control[0].mode!=='disabled')fail();
 for(const t of tables.slice(1))if((await c.query('SELECT EXISTS(SELECT 1 FROM '+ns+'.'+t+') AS populated')).rows[0].populated!==false)fail();
 for(const bot of bots){
  const l=login(bot),r=role(bot),other=role(bot==='evo'?'vexa':'evo');
  const scope=(await c.query(`SELECT 
   (x.rolcanlogin AND NOT x.rolinherit AND NOT x.rolsuper AND NOT x.rolcreaterole AND NOT x.rolcreatedb AND NOT x.rolreplication AND NOT x.rolbypassrls AND x.rolconnlimit=3) AS login_ok,
   (NOT y.rolcanlogin AND NOT y.rolsuper AND NOT y.rolcreaterole AND NOT y.rolcreatedb AND NOT y.rolreplication AND NOT y.rolbypassrls) AS role_ok,
   (SELECT count(*)::int FROM pg_auth_members m WHERE m.member=x.oid) AS login_memberships,
   (SELECT count(*)::int FROM pg_auth_members m WHERE m.member=y.oid) AS parent_memberships,
   EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=x.oid AND m.roleid=y.oid AND m.set_option AND NOT m.inherit_option AND NOT m.admin_option) AS exact,
   NOT has_schema_privilege(x.oid,$3::text,'USAGE') AS no_direct,
   NOT pg_has_role(x.oid,'ravdic_evoai_gateway','SET') AS no_gateway,
   NOT pg_has_role(x.oid,$4::name,'SET') AS no_other
   FROM pg_roles x CROSS JOIN pg_roles y WHERE x.rolname=$1 AND y.rolname=$2`,[l,r,ns,other])).rows;
  if(scope.length!==1||scope[0].login_memberships!==1||scope[0].parent_memberships!==0||!['login_ok','role_ok','exact','no_direct','no_gateway','no_other'].every(k=>scope[0][k]===true))fail();
  for(const name of [l,r]){
   const members=(await c.query("SELECT x.rolname AS member,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles y ON y.oid=m.roleid JOIN pg_roles x ON x.oid=m.member WHERE y.rolname=$1",[name])).rows;
   if(name===r&&members.filter(m=>m.member===l&&m.set_option&&!m.inherit_option&&!m.admin_option).length!==1)fail();
   if(members.some(m=>!(m.member==='postgres'&&m.admin_option&&!m.inherit_option&&!m.set_option)&&!(name===r&&m.member===l&&m.set_option&&!m.inherit_option&&!m.admin_option)))fail();
  }
  const funcs=(await c.query("SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND has_function_privilege($2::name,p.oid,'EXECUTE') ORDER BY p.proname",[ns,r])).rows.map(x=>x.proname);
  if(funcs.join(',')!==[bot+'_code',bot+'_pending',bot+'_start'].join(','))fail();
  if((await c.query("SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r' AND has_table_privilege($2::name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS granted",[ns,r])).rows[0].granted)fail();
 }
}
export async function holdClosedMetadata(c){
 let open=false;
 try{
  await c.query('BEGIN');open=true;
  await c.query("SET LOCAL statement_timeout='5s'");
  await c.query("SET LOCAL lock_timeout='3s'");
  await c.query("SET LOCAL idle_in_transaction_session_timeout='75s'");
  await c.query("SELECT pg_advisory_xact_lock(hashtext('ravdic.evoai.telegram.bot-login.bootstrap'))");
  // Exclusive of writes to the six new Telegram tables only. No user/account data reads.
  await c.query('LOCK TABLE '+tables.map(x=>ns+'.'+x).join(',')+' IN SHARE MODE');
  await verify(c);
  return Object.freeze({
   async verifyAndRelease(){if(!open)fail();await verify(c);await c.query('ROLLBACK');open=false;},
   async abort(){if(open){try{await c.query('ROLLBACK');}finally{open=false;}}}
  });
 }catch{if(open)try{await c.query('ROLLBACK');}catch{};fail();}
}
function caSource(){
 const path='/etc/ravdic/evoai-gateway-credentials/ca.pem',dir='/etc/ravdic/evoai-gateway-credentials';const ds=lstatSync(dir);
 if(realpathSync(dir)!==dir||!ds.isDirectory()||ds.uid!==0||(ds.mode&0o022)!==0||realpathSync(path)!==path)fail();
 let fd;try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);const s=fstatSync(fd);
  if(!s.isFile()||s.uid!==0||(s.mode&0o022)!==0||s.size<1||s.size>65536)fail();const ca=readFileSync(fd,'utf8').trim();new X509Certificate(ca);return ca;
 }finally{if(fd!==undefined)closeSync(fd);}
}
async function cli(){
 let c,held,password='',rl;
 try{
  if(process.geteuid()!==0||process.argv.length!==3||process.argv[2]!=='--verify-main-closed-metadata'||Object.keys(process.env).some(k=>/^PG[A-Z_]/.test(k)))fail();
  const req=createRequire('/opt/ravdic/evoai-telegram-bridge/current/package.json'),pg=req('pg'),ca=caSource();
  // Input pipe is controlled by root wrapper after a hidden interactive user prompt.
  rl=createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});const it=rl[Symbol.asyncIterator]();
  const first=await it.next();password=first.value??'';if(first.done||!password||Buffer.byteLength(password)>4096||/[\r\n\0]/.test(password))fail();
  c=new pg.Client({host,port:5432,database:'postgres',user:'postgres.'+project,password,ssl:{rejectUnauthorized:true,ca},connectionTimeoutMillis:5000,query_timeout:10000});
  c.on('error',()=>{});await c.connect();password='';const t=c.connection.stream;if(!t?.encrypted||!t.authorized)fail();
  held=await holdClosedMetadata(c);console.log('BRIDGE_CLOSED_METADATA_LOCK_READY');
  const command=await it.next();if(command.done||command.value!=='VERIFY_RELEASE')fail();
  await held.verifyAndRelease();console.log('BRIDGE_CLOSED_METADATA_RELEASED');
 }catch{console.error('BRIDGE_CLOSED_METADATA_STOP');process.exitCode=1;}
 finally{password='';if(held)try{await held.abort();}catch{};if(c)try{await c.end();}catch{};rl?.close();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await cli();
