// Undeployed service entry point. Production CLI has no fixture escape hatch.
import pg from 'pg';
import {chmod,lstat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {loadBotServiceConfig} from './telegram-bot-service-config.mjs';
import {createBotIngressRuntime} from './telegram_bot_ingress_runtime_candidate.mjs';
import {createBotIngressSocketServer} from './telegram_bot_ingress_socket_candidate.mjs';
const roleQuery=`
 SELECT session_user::text AS login, current_user::text AS active, current_database() AS database,
 (l.rolcanlogin AND NOT l.rolinherit AND NOT l.rolsuper AND NOT l.rolcreaterole AND NOT l.rolcreatedb AND NOT l.rolreplication AND NOT l.rolbypassrls) AS restricted_login,
 (NOT r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication AND NOT r.rolbypassrls) AS restricted_parent,
 (SELECT count(*)::int FROM pg_auth_members m WHERE m.member=l.oid) AS login_memberships,
 (SELECT count(*)::int FROM pg_auth_members m WHERE m.member=r.oid) AS parent_memberships,
 EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=l.oid AND m.roleid=r.oid AND m.set_option AND NOT m.inherit_option AND NOT m.admin_option) AS exact_membership,
 NOT has_schema_privilege(l.oid,'ravdic_evoai_telegram_private','USAGE') AS no_direct_scope,
 NOT pg_has_role(l.oid,'ravdic_evoai_gateway','SET') AS no_gateway,
 NOT pg_has_role(l.oid,$3::name,'SET') AS no_other
 FROM pg_roles l CROSS JOIN pg_roles r WHERE l.rolname=$1 AND r.rolname=$2`;
const roleOther=bot=>'ravdic_evoai_telegram_'+(bot==='evo'?'vexa':'evo');
async function verifyScope(client,c){
 const r=await client.query({text:roleQuery,values:[c.login,c.role,roleOther(c.bot)]}),v=r.rows[0];
 if(r.rows.length!==1||v.login!==c.login||v.active!==c.login||v.database!=='postgres'||v.login_memberships!==1||v.parent_memberships!==0||
   !['restricted_login','restricted_parent','exact_membership','no_direct_scope','no_gateway','no_other'].every(k=>v[k]===true))throw Error('BOT_SERVICE_SCOPE_REJECTED');
}
async function absent(path){try{await lstat(path);throw Error('BOT_SERVICE_SOCKET_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}}
export async function launchBotService(config){
 if(config.enabled===false)return Object.freeze({enabled:false,stop:async()=>{}});
 if(config.enabled!==true)throw Error('BOT_SERVICE_CONFIG_REJECTED');
 const pool=new pg.Pool(config.pool),sockets=new Set();let server,stopping=false,scopeReady=false;
 // A lost idle connection must never emit a secret-bearing error to stderr.
 pool.on('error',()=>{});
 const scoped={connect:async()=>{const c=await pool.connect();try{await verifyScope(c,config);return c;}catch{c.release(true);throw Error('BOT_SERVICE_SCOPE_REJECTED');}}};
 async function stop(){
  if(stopping)return;stopping=true;
  for(const s of sockets)s.destroy();
  if(server?.listening)await new Promise(ok=>server.close(ok));
  await pool.end();
 }
 try{
  await absent(config.socketPath);
  const c=await scoped.connect();
  try{
   await c.query('BEGIN');await c.query('SET LOCAL ROLE '+config.role);
   const v=(await c.query('SELECT current_user::text AS role, session_user::text AS login')).rows[0];
   if(v.role!==config.role||v.login!==config.login)throw Error('BOT_SERVICE_SCOPE_REJECTED');
   await c.query('ROLLBACK');scopeReady=true;
  }finally{c.release(!scopeReady);}
  const runtime=createBotIngressRuntime({pool:scoped,bot:config.bot,proofKey:config.proofKey,enabled:true});
  server=createBotIngressSocketServer({runtime,enabled:true});server.maxConnections=32;
  server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
  // Only Unix listener, directory is preverified 0750 and group cannot modify it.
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(config.socketPath,()=>{server.off('error',fail);ok();});});
  await chmod(config.socketPath,0o660);
  const ss=await lstat(config.socketPath);
  if(!ss.isSocket()||ss.uid!==config.uid||ss.gid!==config.gid||(ss.mode&0o777)!==0o660||server.address()!==config.socketPath)throw Error('BOT_SERVICE_SOCKET_REJECTED');
  server.on('error',()=>{void stop();});
  return Object.freeze({enabled:true,stop});
 }catch{await stop();throw Error('BOT_SERVICE_START_REJECTED');}
}
async function cli(){
 let service;
 try{
  if(process.argv.length!==3)throw Error('BOT_SERVICE_CONFIG_REJECTED');
  service=await launchBotService(loadBotServiceConfig(process.env,process.argv[2]));
  if(!service.enabled){console.log('BOT_BRIDGE_DISABLED');return;}
  console.log('BOT_BRIDGE_SCOPE_READY'); // no DB/telegram request, only role metadata check & Unix bind
  const stop=()=>{void service.stop().then(()=>{process.exitCode=0;},()=>{process.exitCode=1;});};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
 }catch{console.error('BOT_BRIDGE_START_REJECTED');process.exitCode=1;}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await cli();
