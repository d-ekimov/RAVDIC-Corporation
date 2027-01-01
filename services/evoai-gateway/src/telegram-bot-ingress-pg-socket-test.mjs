// Actual local Auth/Postgres with gateway-issued proof and independent per-bot Unix bridge sockets. No Telegram/provider calls.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createTelegramLinkPgRuntime} from './telegram-link-pg-runtime-candidate.mjs';
import {createTelegramLinkIssueCodec,telegramProofMac} from './telegram-link-issue-codec.mjs';
import {createBotIngressRuntime} from './telegram_bot_ingress_runtime_candidate.mjs';
import {createBotIngressSocketServer} from './telegram_bot_ingress_socket_candidate.mjs';
import net from 'node:net';
import {mkdtemp,chmod,rm,mkdir,writeFile,lstat,symlink,unlink as unlinkFile,readdir,readlink,readFile} from 'node:fs/promises';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {rootCertificates} from 'node:tls';
import {fileURLToPath} from 'node:url';
import {loadBotServiceConfig} from './telegram-bot-service-config.mjs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeService} from './server.mjs';
import pg from 'pg';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(api.protocol!=='http:'||!['127.0.0.1','localhost'].includes(api.hostname)||api.port!=='54321'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const auth=api.origin+'/auth/v1',verify=createBrowserBearerVerifier({authBase:auth,publicKey:anon,localFixture:true});
const gen=()=>randomBytes(32).toString('base64url'),authorityKey=randomUUID(),ns='ravdic_evoai_telegram_private';
const admin=new pg.Pool({connectionString:db.toString(),max:3});const pools=[],sockets=[],children=[],roleUrls=new Map();let server,disabledServer,dir;
async function post(path,body,key=anon){const r=await fetch(auth+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'});assert.ok(r.ok,'local Auth status='+r.status);return r.json();}
async function account(){const email='telegram-fixture-'+randomUUID()+'@example.test',password='Fixture-'+gen(),u=await post('/admin/users',{email,password,email_confirm:true},service);await admin.query("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES($1,'evoai',true)",[u.id]);await admin.query("INSERT INTO ravdic_desktop_grant_private.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[u.id]);return {id:u.id,email,password};}
async function role(name,parent){const pwd=gen();await admin.query("CREATE ROLE "+name+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT "+parent+" TO "+name+" WITH ADMIN FALSE, INHERIT FALSE, SET TRUE");const url=new URL(db.toString());url.username=name;url.password=pwd;roleUrls.set(name,url.toString());const p=new pg.Pool({connectionString:url.toString(),max:3});pools.push(p);return p;}
async function call(pool,role,fn,args,casts){const client=await pool.connect();try{await client.query('BEGIN');await client.query('SET LOCAL ROLE '+role);const params=casts.map((x,i)=>'$'+(i+1)+'::'+x).join(',');const r=await client.query('SELECT '+ns+'.'+fn+'('+params+') AS value',args);await client.query('COMMIT');return r.rows[0].value;}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}
const allow=(id,enabled=true,seconds=300)=>admin.query('INSERT INTO '+ns+'.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,$2,clock_timestamp()+make_interval(secs=>$3)) ON CONFLICT(subject_id) DO UPDATE SET enabled=excluded.enabled,allowed_until=excluded.allowed_until',[id,enabled,seconds]);
try{
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='pilot',authority_key=$1",[authorityKey]);
 // The previous disposable regression leaves its synthetic records intact; only disable its eligibility.
 await admin.query('UPDATE '+ns+'.pilot_subjects SET enabled=false WHERE enabled');
 await admin.query("UPDATE "+ns+".control SET mode='disabled'");
 const gateway=await role('gateway_bridge_login','ravdic_evoai_gateway'),evo=await role('ravdic_evoai_telegram_evo_login','ravdic_evoai_telegram_evo'),vexa=await role('ravdic_evoai_telegram_vexa_login','ravdic_evoai_telegram_vexa');
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return ex.data;}
 const a=await account(),b=await account(),sessionA=await device(a,'tg-bridge-a1'),sessionA2=await device(a,'tg-bridge-a2'),sessionB=await device(b,'tg-bridge-b1');let ab=sessionA.access;const ab2=sessionA2.access,bb=sessionB.access;
 // Rollback-only rehearsal of bounded activation using exactly one fictional subject.
 const activationClient=await admin.connect();
 try {
  await activationClient.query('BEGIN');
  await activationClient.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
  await activationClient.query("LOCK TABLE ravdic_desktop_grant_private.control,ravdic_desktop_grant_private.pilot_subjects IN SHARE MODE");
  await activationClient.query("LOCK TABLE "+['control','pilot_subjects','attempts','links','bot_receipts','begin_requests'].map(t=>ns+'.'+t).join(',')+" IN ACCESS EXCLUSIVE MODE");
  // Previous CI regression data is synthetic, rollback restores the original fixture rows.
  for(const t of ['begin_requests','bot_receipts','links','attempts','pilot_subjects'])await activationClient.query('DELETE FROM '+ns+'.'+t);
  await activationClient.query("UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=false WHERE subject_id<>$1",[a.id]);
  const cap=(await activationClient.query("SELECT allowed_until::text AS cap FROM ravdic_desktop_grant_private.pilot_subjects WHERE subject_id=$1",[a.id])).rows[0].cap;
  assert.match(a.id,/^[0-9a-f-]{36}$/);assert.match(cap,/^[0-9 :+.-]+$/);
  const fnHash=(await activationClient.query("SELECT md5(pg_get_functiondef('ravdic_evoai_telegram_private.subject_enabled(uuid)'::regprocedure)) AS h")).rows[0].h;
  assert.match(fnHash,/^[a-f0-9]{32}$/);
  await activationClient.query(`DO $pilot$ DECLARE s constant uuid:='${a.id}'; cap constant timestamptz:='${cap}'; e timestamptz; n int; BEGIN
  IF (SELECT count(*) FROM ravdic_evoai_telegram_private.control WHERE singleton AND mode='disabled')<>1 OR EXISTS(SELECT 1 FROM ravdic_evoai_telegram_private.pilot_subjects UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.attempts UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.links UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.bot_receipts UNION ALL SELECT 1 FROM ravdic_evoai_telegram_private.begin_requests) THEN RAISE EXCEPTION 'TELEGRAM_EMPTY_CLOSED_REQUIRED'; END IF;
  IF (SELECT count(*) FROM ravdic_desktop_grant_private.control WHERE singleton AND mode='pilot')<>1 OR (SELECT count(*) FROM ravdic_desktop_grant_private.pilot_subjects WHERE enabled AND allowed_until>clock_timestamp())<>1 OR NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.pilot_subjects WHERE subject_id=s AND enabled AND allowed_until=cap AND allowed_until>clock_timestamp()) OR public.ravdic_user_has_product_access(s,'evoai') IS DISTINCT FROM true OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=s AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()) AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL)) THEN RAISE EXCEPTION 'ACCOUNT_ELIGIBILITY_DRIFT'; END IF;
  IF EXISTS(SELECT 1 FROM (VALUES ('ravdic_evoai_telegram_private.subject_enabled(uuid)','${fnHash}')) AS f(sig,h) WHERE to_regprocedure(f.sig) IS NULL OR md5(pg_get_functiondef(to_regprocedure(f.sig))) IS DISTINCT FROM f.h) THEN RAISE EXCEPTION 'FUNCTION_DRIFT'; END IF;
  e:=least(cap,clock_timestamp()+interval '15 minutes');IF e<=clock_timestamp()+interval '5 minutes' THEN RAISE EXCEPTION 'TEST_WINDOW_TOO_SHORT'; END IF;
  INSERT INTO ravdic_evoai_telegram_private.pilot_subjects(subject_id,enabled,allowed_until) VALUES(s,true,e);
  UPDATE ravdic_evoai_telegram_private.control SET mode='pilot' WHERE singleton AND mode='disabled'; GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 OR NOT ravdic_evoai_telegram_private.subject_enabled(s) OR (SELECT count(*) FROM ravdic_evoai_telegram_private.pilot_subjects)<>1 THEN RAISE EXCEPTION 'TEST_GATE_POSTCHECK'; END IF;
  END $pilot$`);
  const v=(await activationClient.query("SELECT mode,(SELECT count(*)::int FROM "+ns+".pilot_subjects WHERE enabled AND allowed_until>clock_timestamp()+interval '5 minutes' AND allowed_until<=clock_timestamp()+interval '15 minutes') AS eligible FROM "+ns+".control")).rows[0];
  assert.deepEqual(v,{mode:'pilot',eligible:1});
 } finally {await activationClient.query('ROLLBACK');activationClient.release();}
 assert.equal((await admin.query("SELECT mode FROM "+ns+".control")).rows[0].mode,'disabled');
 console.log('ACTUAL_LOCAL_TELEGRAM_BOUNDED_ACTIVATION=PASS;ONE_FIXTURE_SUBJECT;EMPTY_GATE;TIME_CAP;ROLLBACK');

 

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
 // Separate trusted proxy fixture addresses model independent client networks; never change the real limiter.
 let fixtureClientIp='192.0.2.10';
 const http=(bearer,key,body={},path='/v1/telegram/link',srv=server,method='POST',overrides={})=>new Promise((resolve,reject)=>{
  const bytes=['GET','HEAD'].includes(method)?null:Buffer.from(JSON.stringify(body));
  const headers={host:new URL(origin).host,'x-ravdic-version':'1','x-ravdic-proxy-token':config.proxyToken,'x-ravdic-client-ip':fixtureClientIp,'idempotency-key':key,...(bytes?{'content-type':'application/json','content-length':bytes.length}:{}),...overrides};
  if(bearer)headers.authorization='Bearer '+bearer;
  const req=httpRequest({hostname:'127.0.0.1',port:srv.address().port,path,method,headers},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>{try{const raw=Buffer.concat(parts).toString();if(res.statusCode!==200)assert.equal(raw,'');resolve({status:res.statusCode,body:raw?JSON.parse(raw):null});}catch(e){reject(e);}});});
  req.setTimeout(15000,()=>req.destroy(Error('fixture HTTP timeout')));req.on('error',reject);req.end(bytes??undefined);
 });
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/link',disabledServer)).status,404);
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/proof',server)).status,404);
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/link',server,'POST',{'x-ravdic-proxy-token':'invalid'})).status,403);
 assert.equal((await http(ab,randomUUID(),{},'/v1/health',server,'GET')).status,200);
 assert.equal((await http(ab,randomUUID(),{},'/v1/devices',server,'GET')).status,200);

 dir=await mkdtemp(join(tmpdir(),'evoai-tg-bridge-fixture-'));await chmod(dir,0o700);
 const launchSocket=async(name,runtime,enabled=true)=>{const socketPath=join(dir,name+'.sock'),s=createBotIngressSocketServer({runtime,enabled});sockets.push(s);await new Promise((ok,fail)=>{s.once('error',fail);s.listen(socketPath,ok)});await chmod(socketPath,0o600);return socketPath;};
 const callSocket=(socketPath,req)=>new Promise((resolve,reject)=>{
  const c=net.createConnection({path:socketPath,allowHalfOpen:true}),parts=[];c.setTimeout(8000,()=>c.destroy(Error('fixture socket timeout')));
  c.on('connect',()=>c.end(JSON.stringify(req)+'\n'));c.on('data',x=>parts.push(x));c.on('error',reject);c.on('end',()=>{try{const raw=Buffer.concat(parts).toString('utf8');assert.ok(raw.endsWith('\n')&&!raw.slice(0,-1).includes('\n'));resolve(JSON.parse(raw));}catch(e){reject(e);}});
 });
 // Run the real service entrypoint/config default-off; production CLI has no fixture escape.
 const cliPath=fileURLToPath(new URL('./telegram-bot-service.mjs',import.meta.url));
 const cleanEnv={PATH:process.env.PATH,EVOAI_TELEGRAM_BOT:'evo'};
 const offCli=spawnSync(process.execPath,[cliPath,'evo'],{env:cleanEnv,encoding:'utf8'});
 assert.equal(offCli.status,0);assert.equal(offCli.stdout.trim(),'BOT_BRIDGE_DISABLED');assert.equal(offCli.stderr,'');
 const unapprovedCli=spawnSync(process.execPath,[cliPath,'evo'],{env:{...cleanEnv,EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED:'true'},encoding:'utf8'});
 assert.equal(unapprovedCli.status,1);assert.equal(unapprovedCli.stderr.trim(),'BOT_BRIDGE_START_REJECTED');
 const fresh=async(bot)=>{
  const runtimeDir=join(dir,bot+'-run'),creds=join(dir,bot+'-cred');await mkdir(runtimeDir,{mode:0o750});await chmod(runtimeDir,0o750);await mkdir(creds,{mode:0o700});
  const write=(name,raw)=>writeFile(join(creds,name),raw,{mode:0o400});
  await write('telegram-db-url',roleUrls.get('ravdic_evoai_telegram_'+bot+'_login'));
  await write('telegram-db-ca.pem',rootCertificates[0]);await write('telegram-proof-key',proofKey.toString('base64'));
  const env={PATH:process.env.PATH,EVOAI_TELEGRAM_BOT:bot,EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED:'true',EVOAI_TELEGRAM_BOT_BRIDGE_APPROVED:'true',CREDENTIALS_DIRECTORY:creds};
  return {runtimeDir,creds,env,write};
 };
 const fE=await fresh('evo'),fV=await fresh('vexa');
 const parse=f=>loadBotServiceConfig(f.env,f.env.EVOAI_TELEGRAM_BOT,{fixtureRuntimeDir:f.runtimeDir});
 const rejected=f=>assert.throws(()=>parse(f),/BOT_SERVICE_CONFIG_REJECTED/);
 for(const f of [fE,fV]){
  assert.equal(parse(f).socketPath,join(f.runtimeDir,'ingress.sock'));assert.deepEqual(parse(f).proofKey,proofKey);
  // Raw env secrets, wrong role, URI downgrade, altered credential directory and extra issue key fail closed.
  rejected({...f,env:{...f.env,EVOAI_TELEGRAM_ISSUE_KEY:'forbidden'}});rejected({...f,env:{...f.env,PGOPTIONS:'-c sslmode=disable'}});
  rejected({...f,env:{...f.env,EVOAI_TELEGRAM_BOT_BRIDGE_APPROVED:'false'}});
  const other=f===fE?'vexa':'evo',name='telegram-db-url',own=roleUrls.get('ravdic_evoai_telegram_'+f.env.EVOAI_TELEGRAM_BOT+'_login');
  await chmod(join(f.creds,name),0o600);await f.write(name,roleUrls.get('ravdic_evoai_telegram_'+other+'_login'));await chmod(join(f.creds,name),0o400);rejected(f);
  await chmod(join(f.creds,name),0o600);await f.write(name,own+'?sslmode=disable');await chmod(join(f.creds,name),0o400);rejected(f);
  await chmod(join(f.creds,name),0o600);await f.write(name,own);await chmod(join(f.creds,name),0o400);
  const proof=join(f.creds,'telegram-proof-key');await chmod(proof,0o640);rejected(f);await chmod(proof,0o400);
  await f.write('telegram-issue-keyring.json','{}');rejected(f);await unlinkFile(join(f.creds,'telegram-issue-keyring.json'));
  await unlinkFile(proof);await symlink(join(f.creds,name),proof);rejected(f);await unlinkFile(proof);await f.write('telegram-proof-key',proofKey.toString('base64'));
  await chmod(f.runtimeDir,0o770);rejected(f);await chmod(f.runtimeDir,0o750);
  await chmod(f.creds,0o750);rejected(f);await chmod(f.creds,0o700);
  assert.equal(parse(f).enabled,true);
 }
 const serviceUrl=new URL('./telegram-bot-service.mjs',import.meta.url).href,configUrl=new URL('./telegram-bot-service-config.mjs',import.meta.url).href;
 const fixtureCode=`import {launchBotService} from '${serviceUrl}';import {loadBotServiceConfig} from '${configUrl}';
  try{const bot=process.argv[1],dir=process.argv[2];const s=await launchBotService(loadBotServiceConfig(process.env,bot,{fixtureRuntimeDir:dir}));
  console.log('FIXTURE_SCOPE_READY');process.once('SIGTERM',()=>void s.stop());}catch{console.error('FIXTURE_SCOPE_REJECTED');process.exitCode=1;}`;
 const launchProcess=async(f,expectReady=true)=>{
  const child=spawn(process.execPath,['--input-type=module','-e',fixtureCode,f.env.EVOAI_TELEGRAM_BOT,f.runtimeDir],{env:f.env,stdio:['ignore','pipe','pipe']});
  children.push(child);let output='',err='';child.stdout.on('data',x=>output+=x.toString());child.stderr.on('data',x=>err+=x.toString());
  if(!expectReady){const [rc]=await once(child,'exit');assert.equal(rc,1);assert.equal(err.trim(),'FIXTURE_SCOPE_REJECTED');assert.equal(output,'');return;}
  for(let i=0;i<100&&!output.includes('FIXTURE_SCOPE_READY');i++){if(child.exitCode!==null)throw Error('fixture process failed');await new Promise(r=>setTimeout(r,100));}
  assert.equal(output.trim(),'FIXTURE_SCOPE_READY');assert.equal(err,'');const path=join(f.runtimeDir,'ingress.sock'),ss=await lstat(path);
  assert.equal(ss.isSocket(),true);assert.equal(ss.uid,process.geteuid());assert.equal(ss.gid,process.getegid());assert.equal(ss.mode&0o777,0o660);
  // Linux process fd inspection: no public TCP LISTEN owned by bridge.
  const fdDir='/proc/'+child.pid+'/fd',owned=new Set();for(const n of await readdir(fdDir)){try{const v=await readlink(join(fdDir,n));if(/^socket:\[\d+\]$/.test(v))owned.add(v.slice(8,-1));}catch(e){if(e.code!=='ENOENT')throw e;}}
  assert.ok(owned.size>0);for(const proto of ['tcp','tcp6']){const lines=(await readFile('/proc/'+child.pid+'/net/'+proto,'utf8')).trim().split('\n').slice(1);for(const line of lines){const cols=line.trim().split(/\s+/);assert.ok(!(cols[3]==='0A'&&owned.has(cols[9])));}}
  return path;
 };
 // Actual scoped DB rejects extra memberships before opening any Unix listener; no secrets logged.
 await admin.query('GRANT ravdic_evoai_telegram_vexa TO ravdic_evoai_telegram_evo_login WITH ADMIN FALSE, INHERIT FALSE, SET TRUE');
 await launchProcess(fE,false);await assert.rejects(lstat(join(fE.runtimeDir,'ingress.sock')),e=>e.code==='ENOENT');
 await admin.query('REVOKE ravdic_evoai_telegram_vexa FROM ravdic_evoai_telegram_evo_login');
 const launchedEvo=await launchProcess(fE),launchedVexa=await launchProcess(fV);
 // Existing fixture stubs below still exercise runtime and transport negative combinations.
 const evoRuntime=createBotIngressRuntime({pool:evo,bot:'evo',proofKey,enabled:true}),vexaRuntime=createBotIngressRuntime({pool:vexa,bot:'vexa',proofKey,enabled:true});
 const evoSock=launchedEvo,vexaSock=launchedVexa;
 const offSock=await launchSocket('off-runtime',createBotIngressRuntime({pool:evo,bot:'evo',proofKey}),true),offTransport=await launchSocket('off-transport',evoRuntime,false);
 const wrongRuntime=createBotIngressRuntime({pool:evo,bot:'vexa',proofKey,enabled:true}),wrongSock=await launchSocket('wrong-role',wrongRuntime);
 const gwWrong=createBotIngressRuntime({pool:gateway,bot:'evo',proofKey,enabled:true});
 const ok={status:'accepted'},no={status:'rejected'},empty={status:'ok',pending:false},has={status:'ok',pending:true};
 const senderA='8111111111111',senderB='8222222222222',foreign='8333333333333',senderC='8444444444444';
 let next=1234567800000;const id=()=>++next;
 const linkHash=x=>createHash('sha256').update(x.link,'ascii').digest('hex');
 const pend=(sock,sender)=>callSocket(sock,{op:'pending',sender});
 const context=(sock,sender)=>callSocket(sock,{op:'proof_context',sender});
 const start=(sock,sender,updateId,x)=>callSocket(sock,{op:'start',sender,updateId,linkHash:linkHash(x)});
 const code=(sock,sender,updateId,digits)=>callSocket(sock,{op:'code',sender,updateId,code:digits});
 const issue=async bearer=>{const key=randomUUID(),r=await http(bearer,key);assert.equal(r.status,200);assert.deepEqual(Object.keys(r.body.data).sort(),['attempt','code','expires','link','state','userId'].sort());return {...r.body.data,key};};
 const confirm=(bearer,x,identity)=>http(bearer,randomUUID(),{attempt:x.attempt,identity:'Telegram ID '+identity},'/v1/telegram/confirm');
 const status=(bearer,x)=>http(bearer,randomUUID(),{attempt:x.attempt},'/v1/telegram/status');
 const unlink=async bearer=>{const r=await http(bearer,randomUUID(),{},'/v1/telegram/link',server,'DELETE');assert.equal(r.status,200);assert.deepEqual(r.body.data,{accepted:true});};
 const cancel=async(bearer,x)=>{const r=await http(bearer,randomUUID(),{attempt:x.attempt},'/v1/telegram/cancel');assert.equal(r.status,200);};
 const correct=(sock,sender,updateId,x)=>code(sock,sender,updateId,x.code);
 const cnt=async(q,args=[])=>Number((await admin.query(q,args)).rows[0].n);
 // Both runtime and transport gates default off, without reading actual DB rows.
 assert.deepEqual(await pend(offSock,senderA),{status:'unavailable'});assert.deepEqual(await pend(offTransport,senderA),{status:'unavailable'});
 assert.deepEqual(await context(offSock,senderA),{status:'unavailable'});assert.deepEqual(await context(offTransport,senderA),{status:'unavailable'});
 // Wrong scoped login role rolls back; gateway login cannot act as bot. The good pool
 // continues to work after this actual database permission error, not merely a fake throw.
 assert.deepEqual(await pend(wrongSock,senderA),{status:'unavailable'});assert.deepEqual(await gwWrong.handle({op:'pending',sender:senderA}),{status:'unavailable'});
 assert.deepEqual(await context(wrongSock,senderA),{status:'unavailable'});
 assert.deepEqual(await pend(evoSock,senderA),empty);
 // Revalidate the actual login scope on every acquired connection, even after launch.
 await admin.query('GRANT ravdic_evoai_telegram_vexa TO ravdic_evoai_telegram_evo_login WITH ADMIN FALSE, INHERIT FALSE, SET TRUE');
 assert.deepEqual(await pend(evoSock,senderA),{status:'unavailable'});assert.deepEqual(await pend(vexaSock,senderA),empty);
 await admin.query('REVOKE ravdic_evoai_telegram_vexa FROM ravdic_evoai_telegram_evo_login');assert.deepEqual(await pend(evoSock,senderA),empty);
 assert.equal((await http(ab,randomUUID())).status,503);
 assert.deepEqual(await context(evoSock,senderA),empty);assert.deepEqual(await context(vexaSock,senderA),empty);
 assert.deepEqual(await callSocket(evoSock,{op:'start',sender:senderA,updateId:id(),linkHash:randomBytes(32).toString('hex')}),no);
 // Direct table reads from the bot roles and gateway begin from a bot role stay forbidden.
 for(const [pool,r] of [[evo,'ravdic_evoai_telegram_evo'],[vexa,'ravdic_evoai_telegram_vexa']]){
  const c=await pool.connect();try{await c.query('BEGIN');await c.query('SET LOCAL ROLE '+r);await assert.rejects(c.query('SELECT * FROM '+ns+'.begin_requests'),e=>e.code==='42501');await c.query('ROLLBACK');}finally{c.release();}
  await assert.rejects(call(pool,r,'reserve_begin',[ab,randomBytes(32),randomUUID(),'fixture-v1',new Date(Date.now()+240000)],['text','bytea','uuid','text','timestamptz']),e=>e.code==='42501');
 }
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");await allow(a.id);assert.equal((await http(bb,randomUUID())).status,403);
 const a1=await issue(ab);
 assert.deepEqual(await pend(evoSock,senderA),empty);
 assert.deepEqual(await callSocket(vexaSock,{op:'start',sender:senderB,updateId:id(),linkHash:randomBytes(32).toString('hex')}),no);
 assert.deepEqual(await callSocket(evoSock,{op:'start',sender:senderA,updateId:id(),linkHash:'x'}),{status:'invalid'});
 const firstStart=id(),firstCode=id();
 assert.deepEqual(await start(evoSock,senderA,firstStart,a1),ok);assert.deepEqual(await start(evoSock,senderA,firstStart,a1),no);
 assert.deepEqual(await pend(evoSock,senderA),has);assert.deepEqual(await pend(vexaSock,senderA),empty);assert.deepEqual(await pend(evoSock,foreign),empty);
 assert.deepEqual(await context(evoSock,senderA),has);assert.deepEqual(await context(vexaSock,senderA),empty);assert.deepEqual(await context(evoSock,foreign),empty);
 assert.deepEqual(await start(vexaSock,senderA,id(),a1),no);assert.deepEqual(await correct(vexaSock,senderA,id(),a1),no);assert.deepEqual(await correct(evoSock,foreign,id(),a1),no);
 // Raw six-digit code crosses the local socket only; actual bridge computes the V2 MAC,
 // DB stores/compares the expected binary MAC, and only the verified sender+bot can advance.
 const stored=(await admin.query('SELECT link_hash,code_mac,bot_key,telegram_id FROM '+ns+'.attempts WHERE attempt=$1',[a1.attempt])).rows[0];
 const expectedHash=Buffer.from(linkHash(a1),'hex');
 assert.deepEqual(stored,{link_hash:expectedHash,code_mac:telegramProofMac({proofKey,attempt:a1.attempt,linkHash:expectedHash,code:a1.code}),bot_key:'evo',telegram_id:senderA});
 assert.deepEqual(await correct(evoSock,senderA,firstCode,a1),ok);assert.deepEqual(await correct(evoSock,senderA,firstCode,a1),no);assert.deepEqual(await pend(evoSock,senderA),empty);
 // Ready still owns proof context until confirmation. A new six-digit repeat must be
 // intercepted by link-only poller and terminal rejected, with legacy pending unchanged.
 assert.deepEqual(await context(evoSock,senderA),has);assert.deepEqual(await context(vexaSock,senderA),empty);
 const readyRepeat=id();assert.deepEqual(await correct(evoSock,senderA,readyRepeat,a1),no);
 assert.deepEqual(await context(evoSock,senderA),has);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.bot_receipts WHERE bot_key=$1 AND update_id=$2',['evo',readyRepeat]),0);
 const ready=await status(ab,a1);assert.equal(ready.status,200);assert.equal(ready.body.data.state,'ready');assert.equal(ready.body.data.identity,'Telegram ID '+senderA);
 assert.equal((await status(ab2,a1)).status,403);assert.equal((await confirm(ab2,a1,senderA)).status,403);assert.equal((await confirm(bb,a1,senderA)).status,403);
 assert.equal((await confirm(ab,a1,foreign)).status,409);assert.equal((await confirm(ab,a1,senderA)).status,200);
 assert.deepEqual(await context(evoSock,senderA),empty);
 // Linked identity remains stored but all same-session actions fail at expiry.
 const linkCount=await cnt('SELECT count(*) AS n FROM '+ns+'.links WHERE subject_id=$1',[a.id]);
 const beforeClosed=await Promise.all(['attempts','links','bot_receipts','begin_requests'].map(t=>cnt('SELECT count(*) AS n FROM '+ns+'.'+t)));
 await allow(a.id,true,-1);
 assert.equal((await status(ab,a1)).status,403);assert.equal((await confirm(ab,a1,senderA)).status,403);
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/link',server,'DELETE')).status,403);
 assert.equal((await http(ab,randomUUID())).status,403);
 assert.deepEqual(await context(evoSock,senderA),empty);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.links WHERE subject_id=$1',[a.id]),linkCount);
 // Unconditional close retains all data and disables exactly the pilot subject, no account gate changes.
 const closeClient=await admin.connect();try{
  await closeClient.query('BEGIN');await closeClient.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='20s'");
  await closeClient.query("LOCK TABLE "+['control','pilot_subjects','attempts','links','bot_receipts','begin_requests'].map(t=>ns+'.'+t).join(',')+" IN ACCESS EXCLUSIVE MODE");
  await closeClient.query("UPDATE "+ns+".control SET mode='disabled' WHERE singleton");
  await closeClient.query("UPDATE "+ns+".pilot_subjects SET enabled=false WHERE subject_id=$1",[a.id]);await closeClient.query('COMMIT');
 }catch(e){await closeClient.query('ROLLBACK');throw e;}finally{closeClient.release();}
 assert.equal((await status(ab,a1)).status,503);assert.equal((await confirm(ab,a1,senderA)).status,503);
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/link',server,'DELETE')).status,403);
 assert.deepEqual(await Promise.all(['attempts','links','bot_receipts','begin_requests'].map(t=>cnt('SELECT count(*) AS n FROM '+ns+'.'+t))),beforeClosed);
 assert.equal((await admin.query("SELECT mode FROM ravdic_desktop_grant_private.control")).rows[0].mode,'pilot');
 assert.deepEqual(await context(evoSock,senderA),empty);
 // Re-enable fictional fixture only, prove user unlink within expiry, and continue pre-existing tests.
 await allow(a.id);await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 assert.equal((await status(ab,a1)).status,200);
 console.log('ACTUAL_LOCAL_TELEGRAM_LINKED_EXPIRY_CLOSURE=PASS;STALE_SAME_SESSION_DENIED;NO_LINK_OR_RECEIPT_DELETE;ACCOUNT_UNCHANGED');
 // An already linked Telegram identity cannot bind to a different subject even through the other bot.
 await allow(b.id);const b1=await issue(bb);assert.deepEqual(await start(vexaSock,senderA,id(),b1),no);
 assert.deepEqual(await start(vexaSock,senderB,id(),b1),ok);assert.deepEqual(await correct(vexaSock,senderB,id(),b1),ok);assert.equal((await confirm(bb,b1,senderB)).status,200);
 await unlink(bb);await unlink(ab);assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.links WHERE subject_id=$1',[a.id]),0);console.log('ACTUAL_LOCAL_TELEGRAM_UNLINK_BEFORE_EXPIRY=PASS');
 // Remaining replay/failure scenarios use another documentation-only client network.
 // The same subject, bearer, session and bot identities persist across this network change.
 // The real 30/60s Telegram per-IP bucket remains enforced; the expanded fixture exceeds it in aggregate.
 fixtureClientIp='192.0.2.11';
 const a2=await issue(ab);
 // Durable replay spans attempts, not only the current in-memory socket request. Same bot update
 // IDs previously consumed are rejected even with a new valid token/code, while new IDs work.
 assert.deepEqual(await start(evoSock,senderA,firstStart,a2),no);assert.deepEqual(await start(evoSock,senderA,id(),a2),ok);
 assert.deepEqual(await correct(evoSock,senderA,firstCode,a2),no);assert.deepEqual(await correct(evoSock,senderA,id(),a2),ok);assert.equal((await confirm(ab,a2,senderA)).status,200);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.bot_receipts WHERE bot_key=$1 AND update_id IN($2,$3)',['evo',firstStart,firstCode]),2);
 await unlink(ab);
 // Five wrong codes, with distinct durable receipts, cancel attempt; actual correct code is then denied.
 const a3=await issue(ab);assert.deepEqual(await start(vexaSock,senderA,id(),a3),ok);const wrong=a3.code==='000000'?'000001':'000000';
 for(let i=0;i<5;i++)assert.deepEqual(await code(vexaSock,senderA,id(),wrong),no);
 assert.deepEqual(await correct(vexaSock,senderA,id(),a3),no);assert.deepEqual(await pend(vexaSock,senderA),empty);
 assert.deepEqual(await context(vexaSock,senderA),empty);
 assert.deepEqual((await admin.query('SELECT failures,state FROM '+ns+'.attempts WHERE attempt=$1',[a3.attempt])).rows[0],{failures:5,state:'cancelled'});
 // Independent subject eligibility expiry rejects further bot proof, no durable receipt for it.
 const a4=await issue(ab);assert.deepEqual(await start(evoSock,senderC,id(),a4),ok);await allow(a.id,true,-1);
 const expiredUpdate=id();assert.deepEqual(await correct(evoSock,senderC,expiredUpdate,a4),no);assert.deepEqual(await pend(evoSock,senderC),empty);assert.deepEqual(await context(evoSock,senderC),empty);assert.equal((await confirm(ab,a4,senderC)).status,403);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.bot_receipts WHERE bot_key=$1 AND update_id=$2',['evo',expiredUpdate]),0);
 await allow(a.id);await cancel(ab,a4);
 // Actual attempt expiry (not just subject expiry) loses proof context.
 const expiredAttempt=await issue(ab);assert.deepEqual(await start(evoSock,senderC,id(),expiredAttempt),ok);assert.deepEqual(await context(evoSock,senderC),has);
 await admin.query("UPDATE "+ns+".attempts SET created_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 minute' WHERE attempt=$1",[expiredAttempt.attempt]);
 assert.deepEqual(await context(evoSock,senderC),empty);assert.deepEqual(await pend(evoSock,senderC),empty);assert.deepEqual(await correct(evoSock,senderC,id(),expiredAttempt),no);
 // The global gate remains independent and cannot leak a pending code through bridge response.
 const a5=await issue(ab);assert.deepEqual(await start(vexaSock,senderC,id(),a5),ok);
 await admin.query("UPDATE "+ns+".control SET mode='disabled'");
 assert.deepEqual(await pend(vexaSock,senderC),empty);assert.deepEqual(await context(vexaSock,senderC),empty);assert.deepEqual(await correct(vexaSock,senderC,id(),a5),no);assert.equal((await status(ab,a5)).status,503);
 // Assert exact metadata, no raw token/key/code fields; raw material only lived in local test memory.
 const digest=codec.requestDigest(a1.key),mapping=(await admin.query('SELECT request_digest,app_session_id,attempt,key_version,state FROM '+ns+'.begin_requests WHERE request_digest=$1',[digest])).rows[0];assert.deepEqual(mapping,{request_digest:digest,app_session_id:sessionA.sessionId,attempt:a1.attempt,key_version:'fixture-v1',state:'committed'});
 const columns=await admin.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name IN('attempts','begin_requests','bot_receipts') ORDER BY table_name,ordinal_position",[ns]);const names=columns.rows.map(x=>x.column_name);assert.ok(!names.some(n=>['code','link','token','request_key','raw_code','raw_token'].includes(n)));
 assert.equal((await admin.query("SELECT (to_jsonb(q)::text LIKE '%'||$2||'%' OR to_jsonb(q)::text LIKE '%'||$3||'%') AS raw FROM "+ns+".begin_requests q WHERE q.request_digest=$1",[digest,a1.key,a1.link])).rows[0].raw,false);
 assert.equal((await admin.query("SELECT to_jsonb(a)::text LIKE '%'||$2||'%' AS raw FROM "+ns+".attempts a WHERE a.attempt=$1",[a1.attempt,a1.link])).rows[0].raw,false);
 assert.equal(await cnt("SELECT count(*) AS n FROM pg_stat_activity WHERE usename IN('ravdic_evoai_telegram_evo_login','ravdic_evoai_telegram_vexa_login','gateway_bridge_login') AND state LIKE 'idle in transaction%'"),0);
 // Dedicated independent network exercises the original actual database-backed rate limiter.
 // Unknown route is read-only; it still consumes a Telegram bucket entry at the trusted listener.
 fixtureClientIp='192.0.2.12';
 for(let i=0;i<30;i++)assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/proof')).status,404);
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/proof')).status,429);
 fixtureClientIp='192.0.2.13';
 assert.equal((await http(ab,randomUUID(),{},'/v1/telegram/proof')).status,404);
 console.log('ACTUAL_LOCAL_TELEGRAM_RATE_LIMIT=PASS;THIRTY_PER_TRUSTED_IP;31ST_429;INDEPENDENT_IP_404');

 // Retained-data reopen rehearsal: only a fresh synthetic account is eligible; previous
 // fixture rows remain intact. Simulate elapsed finite caps in this disposable database.
 fixtureClientIp='192.0.2.14';
 const c=await account(),senderD='8555555555555';
 // This table/function are disposable fixture substitutes, not production migrations.
 // Extend their local representation only after prior tests have completed.
 await admin.query("ALTER TABLE public.ravdic_user_products ADD COLUMN access_status text NOT NULL DEFAULT 'early_access', ADD COLUMN expires_at timestamptz");
 await admin.query("CREATE OR REPLACE FUNCTION public.ravdic_user_has_product_access(p_user_id uuid,p_product_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$ SELECT EXISTS(SELECT 1 FROM public.ravdic_user_products WHERE user_id=p_user_id AND product_key=p_product_key AND allowed AND access_status='early_access' AND (expires_at IS NULL OR expires_at>statement_timestamp())) $f$");
 await admin.query("UPDATE public.ravdic_user_products SET expires_at=clock_timestamp()+interval '60 minutes' WHERE user_id=$1 AND product_key='evoai'",[c.id]);
 await admin.query("INSERT INTO public.ravdic_profiles(user_id,display_name) VALUES($1,'Synthetic profile')",[c.id]);
 await admin.query("INSERT INTO ravdic_desktop_grant_private.profile_plan_assignments(subject_id,plan_key,enabled,active_from,active_until) VALUES($1,'early_access',true,date_trunc('milliseconds',clock_timestamp())-interval '1 day',date_trunc('milliseconds',clock_timestamp())+interval '45 minutes')",[c.id]);
 await admin.query("UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=false WHERE subject_id<>$1 AND enabled",[c.id]);
 await admin.query("UPDATE ravdic_desktop_grant_private.pilot_subjects SET allowed_until=clock_timestamp()+interval '45 minutes' WHERE subject_id=$1",[c.id]);
 await admin.query('UPDATE '+ns+'.pilot_subjects SET enabled=false WHERE enabled');
 await allow(c.id,true,900);
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 const oldSession=await device(c,'tg-retained-old'),oldBearer=oldSession.access;
 assert.equal((await http(oldBearer,randomUUID(),{},'/v1/profile',server,'GET')).status,200);
 const oldAttempt=await issue(oldBearer),oldStart=id(),oldCode=id();
 assert.deepEqual(await start(evoSock,senderD,oldStart,oldAttempt),ok);
 assert.deepEqual(await correct(evoSock,senderD,oldCode,oldAttempt),ok);
 assert.equal((await status(oldBearer,oldAttempt)).body.data.state,'ready');
 const oldDigest=codec.requestDigest(oldAttempt.key);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.attempts WHERE subject_id=$1',[c.id]),1);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.begin_requests WHERE subject_id=$1',[c.id]),1);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.links WHERE subject_id=$1',[c.id]),0);
 // Expire the original ready attempt and both authorization caps without deleting any receipts.
 const timed=await admin.connect();try{
  await timed.query('BEGIN');
  const times=(await timed.query("SELECT clock_timestamp()-interval '2 minutes' AS created,clock_timestamp()-interval '1 minute' AS expires")).rows[0];
  await timed.query('UPDATE '+ns+'.attempts SET created_at=$2,expires_at=$3 WHERE attempt=$1',[oldAttempt.attempt,times.created,times.expires]);
  await timed.query('UPDATE '+ns+'.begin_requests SET created_at=$2,expires_at=$3 WHERE request_digest=$1',[oldDigest,times.created,times.expires]);
  await timed.query('UPDATE '+ns+'.pilot_subjects SET enabled=false,allowed_until=$2 WHERE subject_id=$1',[c.id,times.expires]);
  await timed.query("UPDATE "+ns+".control SET mode='disabled' WHERE singleton");
  await timed.query('COMMIT');
 }catch(e){await timed.query('ROLLBACK');throw e;}finally{timed.release();}
 const snap=async()=>({
  attempt:(await admin.query('SELECT to_jsonb(x) AS value FROM '+ns+'.attempts x WHERE attempt=$1',[oldAttempt.attempt])).rows[0].value,
  begin:(await admin.query('SELECT to_jsonb(x) AS value FROM '+ns+'.begin_requests x WHERE request_digest=$1',[oldDigest])).rows[0].value,
  receipts:(await admin.query('SELECT to_jsonb(x) AS value FROM '+ns+'.bot_receipts x WHERE bot_key=$1 AND update_id IN($2,$3) ORDER BY update_id',['evo',oldStart,oldCode])).rows.map(x=>x.value)
 });
 // Keep Account open briefly, expire informational plan only; actual profile should be 503.
 await admin.query("UPDATE ravdic_desktop_grant_private.profile_plan_assignments SET active_until=date_trunc('milliseconds',clock_timestamp())-interval '1 minute' WHERE subject_id=$1",[c.id]);
 assert.equal((await http(oldBearer,randomUUID(),{},'/v1/profile',server,'GET')).status,503);
 const oldPlan=(await admin.query("SELECT active_from,active_until FROM ravdic_desktop_grant_private.profile_plan_assignments WHERE subject_id=$1",[c.id])).rows[0];
 const retained=await snap();assert.equal(retained.receipts.length,2);
 assert.ok(retained.attempt.state==='ready'&&retained.attempt.telegram_id===senderD,'OLD_READY_IDENTITY_PRECONDITION');
 const sameSnapshot=(actual,expected,label)=>assert.ok(JSON.stringify(actual)===JSON.stringify(expected),label);
 // Telegram-only closure is 503. Closing Account too disables gateway_health, so
 // take_rate denies at the trusted listener before it reaches Telegram (429).
 assert.equal((await status(oldBearer,oldAttempt)).status,503);
 const closingAccount=await admin.connect();try{
  await closingAccount.query('BEGIN');
  await closingAccount.query("UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=false,allowed_until=$2 WHERE subject_id=$1",[c.id,oldPlan.active_until]);
  await closingAccount.query("UPDATE ravdic_desktop_grant_private.control SET mode='disabled',authority_key=NULL WHERE singleton");
  await closingAccount.query('COMMIT');
 }catch(e){await closingAccount.query('ROLLBACK');throw e;}finally{closingAccount.release();}
 assert.equal((await status(oldBearer,oldAttempt)).status,429);
 assert.deepEqual(await context(evoSock,senderD),empty);

 // Simulated previous grant expiry and explicit fresh local fixture grant. The
 // production grant is always granted by the real owner RPC, never this test helper.
 await admin.query("UPDATE public.ravdic_user_products SET expires_at=clock_timestamp()-interval '1 minute' WHERE user_id=$1 AND product_key='evoai'",[c.id]);
 assert.equal((await admin.query("SELECT public.ravdic_user_has_product_access($1,'evoai') AS ok",[c.id])).rows[0].ok,false);
 const caps=(await admin.query("SELECT clock_timestamp()+interval '44 minutes' AS account,clock_timestamp()+interval '54 minutes' AS product")).rows[0];
 const freshGrant=(await admin.query("UPDATE public.ravdic_user_products SET expires_at=$2,updated_at=date_trunc('milliseconds',clock_timestamp()) WHERE user_id=$1 AND product_key='evoai' AND access_status='early_access' AND allowed RETURNING updated_at",[c.id,caps.product])).rows[0].updated_at;
 const accountRows=async()=>({
  control:(await admin.query('SELECT to_jsonb(x) AS v FROM ravdic_desktop_grant_private.control x')).rows[0].v,
  subject:(await admin.query('SELECT to_jsonb(x) AS v FROM ravdic_desktop_grant_private.pilot_subjects x WHERE subject_id=$1',[c.id])).rows[0].v,
  plan:(await admin.query('SELECT to_jsonb(x) AS v FROM ravdic_desktop_grant_private.profile_plan_assignments x WHERE subject_id=$1',[c.id])).rows[0].v
 });
 const preAccount=await accountRows();
 const reopenAccount=async fault=>{
 const reopen=await admin.connect();try{
  await reopen.query('BEGIN');
  await reopen.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
  await reopen.query("LOCK TABLE ravdic_desktop_grant_private.control,ravdic_desktop_grant_private.pilot_subjects,ravdic_desktop_grant_private.profile_plan_assignments IN SHARE ROW EXCLUSIVE MODE");
  await reopen.query("LOCK TABLE "+['control','pilot_subjects','attempts','links','bot_receipts','begin_requests'].map(t=>ns+'.'+t).join(',')+" IN SHARE MODE");
  await reopen.query("SELECT 1 FROM public.ravdic_user_products WHERE user_id=$1 AND product_key='evoai' FOR UPDATE",[c.id]);
  assert.ok((await reopen.query("SELECT count(*)=1 AS ok FROM public.ravdic_user_products WHERE user_id=$1 AND product_key='evoai' AND access_status='early_access' AND expires_at=$2 AND updated_at=$3 AND public.ravdic_user_has_product_access($1,'evoai') AND $4::timestamptz>clock_timestamp()+interval '20 minutes' AND $4::timestamptz<=clock_timestamp()+interval '45 minutes' AND $4::timestamptz<=expires_at",[c.id,caps.product,fault==='grant'?new Date(0):freshGrant,caps.account])).rows[0].ok,'PRODUCT_GRANT_DRIFT');
  const baseline=(await reopen.query("SELECT (SELECT mode='disabled' AND authority_key IS NULL FROM ravdic_desktop_grant_private.control WHERE singleton) AS account_closed,(SELECT mode='disabled' FROM "+ns+".control WHERE singleton) AS telegram_closed,(SELECT count(*)::int FROM ravdic_desktop_grant_private.pilot_subjects WHERE enabled) AS account_enabled,(SELECT count(*)::int FROM "+ns+".pilot_subjects WHERE enabled) AS telegram_enabled,(SELECT count(*)::int FROM "+ns+".attempts WHERE subject_id=$1 AND attempt=$2 AND state='ready' AND expires_at<=clock_timestamp() AND app_session_id=$3) AS old_attempt,(SELECT count(*)::int FROM "+ns+".attempts WHERE subject_id=$1) AS attempts,(SELECT count(*)::int FROM "+ns+".begin_requests WHERE subject_id=$1) AS begins,(SELECT count(*)::int FROM "+ns+".links WHERE subject_id=$1) AS links,(SELECT count(*)::int FROM ravdic_desktop_grant_private.pilot_subjects WHERE subject_id=$1 AND NOT enabled AND allowed_until<=clock_timestamp()) AS old_account_subject,(SELECT count(*)::int FROM "+ns+".pilot_subjects WHERE subject_id=$1 AND NOT enabled AND allowed_until<=clock_timestamp()) AS old_tg_subject",( [c.id,oldAttempt.attempt,oldSession.sessionId] ))).rows[0];
  assert.deepEqual(baseline,{account_closed:true,telegram_closed:true,account_enabled:0,telegram_enabled:0,old_attempt:fault==='history'?0:1,attempts:1,begins:1,links:0,old_account_subject:1,old_tg_subject:1});

  assert.ok((await reopen.query("SELECT count(*)=1 AS ok FROM "+ns+".begin_requests b JOIN "+ns+".attempts a ON b.attempt=a.attempt AND b.app_session_id=a.app_session_id AND b.subject_id=a.subject_id AND b.expires_at=a.expires_at JOIN ravdic_desktop_grant_private.app_sessions z ON z.id=a.app_session_id WHERE a.subject_id=$1 AND a.state='ready' AND a.bot_key='evo' AND a.failures=0 AND a.telegram_id IS NOT NULL AND a.expires_at<=clock_timestamp() AND b.state='committed' AND NOT ravdic_desktop_grant_private.app_session_live(z)",[c.id])).rows[0].ok,'RETAINED_LINEAGE_DRIFT');
  assert.equal((await reopen.query("SELECT count(*)::int AS n FROM "+ns+".bot_receipts WHERE bot_key='evo' AND (update_id=$1 AND kind='start' OR update_id=$2 AND kind='code')",[oldStart,oldCode])).rows[0].n,2);
  assert.ok((await reopen.query("SELECT count(*)=1 AS ok FROM ravdic_desktop_grant_private.profile_plan_assignments WHERE subject_id=$1 AND plan_key='early_access' AND enabled AND active_from=$2 AND active_until=$3",[c.id,oldPlan.active_from,fault==='plan'?new Date(0):oldPlan.active_until])).rows[0].ok,'PLAN_BASELINE_DRIFT');
  assert.equal((await reopen.query("UPDATE ravdic_desktop_grant_private.profile_plan_assignments SET active_until=$2 WHERE subject_id=$1 AND plan_key='early_access' AND enabled AND active_from=$3 AND active_until=$4",[c.id,caps.account,oldPlan.active_from,oldPlan.active_until])).rowCount,1);
  assert.equal((await reopen.query("UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=true,allowed_until=$2 WHERE subject_id=$1 AND NOT enabled AND allowed_until=$3",[c.id,caps.account,oldPlan.active_until])).rowCount,1);
  assert.equal((await reopen.query("UPDATE ravdic_desktop_grant_private.control SET mode='pilot',authority_key=$1 WHERE singleton AND mode='disabled' AND authority_key IS NULL",[authorityKey])).rowCount,1);
  assert.ok((await reopen.query("SELECT ravdic_desktop_grant_private.profile_projection($1) IS NOT NULL AS ok",[c.id])).rows[0].ok&&fault!=='postcheck','FRESH_ACCOUNT_POSTCHECK');
  assert.equal((await reopen.query("SELECT count(*)::int AS n FROM ravdic_desktop_grant_private.app_sessions z WHERE z.subject_id=$1 AND ravdic_desktop_grant_private.app_session_live(z)",[c.id])).rows[0].n,0);
  await reopen.query('COMMIT');
 }catch(e){await reopen.query('ROLLBACK');throw e;}finally{reopen.release();}
 };
 for(const fault of ['plan','grant','history','postcheck']){
  await assert.rejects(reopenAccount(fault));
  sameSnapshot(await accountRows(),preAccount,'FAILED_GUARD_ACCOUNT_ROWS_CHANGED');
  sameSnapshot(await snap(),retained,'FAILED_GUARD_RETAINED_ROWS_CHANGED');
 }
 await reopenAccount(null);
 const postAccount=await accountRows();
 assert.ok(preAccount.control.generation!==postAccount.control.generation&&preAccount.subject.revision!==postAccount.subject.revision,'FRESH_GENERATIONS_REQUIRED');
 assert.equal((await status(oldBearer,oldAttempt)).status,503);
 console.log('ACTUAL_LOCAL_ACCOUNT_PLAN_ATOMIC_REACTIVATION=PASS;EXPIRED_PLAN_503;PLAN_GRANT_HISTORY_REJECTED;POSTWRITE_ROLLBACK_ALL_THREE;FRESH_GENERATION');

 const newSession=await device(c,'tg-retained-new'),newBearer=newSession.access;
 assert.notEqual(newSession.sessionId,oldSession.sessionId);
 assert.equal((await http(newBearer,randomUUID(),{},'/v1/profile',server,'GET')).status,200);
 const tgcap=(await admin.query("SELECT clock_timestamp()+interval '14 minutes' AS cap")).rows[0].cap;
 const openTg=async()=>{
  const tx=await admin.connect();try{
   await tx.query('BEGIN');
   await tx.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'");
   await tx.query("LOCK TABLE ravdic_desktop_grant_private.control,ravdic_desktop_grant_private.pilot_subjects,ravdic_desktop_grant_private.profile_plan_assignments IN SHARE MODE");
   await tx.query("LOCK TABLE "+['control','pilot_subjects','attempts','links','bot_receipts','begin_requests'].map(t=>ns+'.'+t).join(',')+" IN ACCESS EXCLUSIVE MODE");
   await tx.query("SELECT 1 FROM public.ravdic_user_products WHERE user_id=$1 AND product_key='evoai' FOR UPDATE",[c.id]);
   const a=(await tx.query("SELECT (SELECT count(*)::int FROM ravdic_desktop_grant_private.app_sessions z WHERE z.subject_id=$1 AND ravdic_desktop_grant_private.app_session_live(z)) AS total_live,(SELECT count(*)::int FROM ravdic_desktop_grant_private.app_sessions z WHERE z.subject_id=$1 AND z.device_id IS NOT NULL AND ravdic_desktop_grant_private.app_session_live(z)) AS registered_live,(SELECT count(*)::int FROM ravdic_desktop_grant_private.control WHERE singleton AND mode='pilot' AND authority_key=$2) AS authority,(SELECT count(*)::int FROM ravdic_desktop_grant_private.pilot_subjects WHERE subject_id=$1 AND enabled AND allowed_until=$3) AS subject,(SELECT count(*)::int FROM ravdic_desktop_grant_private.profile_plan_assignments WHERE subject_id=$1 AND enabled AND plan_key='early_access' AND active_until=$3) AS plan,(SELECT count(*)::int FROM public.ravdic_user_products WHERE user_id=$1 AND product_key='evoai' AND expires_at=$4 AND updated_at=$5 AND access_status='early_access' AND public.ravdic_user_has_product_access($1,'evoai')) AS grant, ravdic_desktop_grant_private.profile_projection($1) IS NOT NULL AS profile,($6::timestamptz<= $3::timestamptz AND $6::timestamptz>clock_timestamp()+interval '5 minutes' AND $6::timestamptz<=clock_timestamp()+interval '15 minutes') AS bounded",[c.id,authorityKey,caps.account,caps.product,freshGrant,tgcap])).rows[0];
   assert.deepEqual(a,{total_live:1,registered_live:1,authority:1,subject:1,plan:1,grant:1,profile:true,bounded:true});
   const old=(await tx.query("SELECT (SELECT mode='disabled' FROM "+ns+".control WHERE singleton) AS closed,(SELECT count(*)::int FROM "+ns+".pilot_subjects WHERE enabled) AS enabled,(SELECT count(*)::int FROM "+ns+".attempts WHERE subject_id=$1 AND state='ready' AND expires_at<=clock_timestamp()) AS expired,(SELECT count(*)::int FROM "+ns+".begin_requests WHERE subject_id=$1 AND state='committed') AS begins,(SELECT count(*)::int FROM "+ns+".links WHERE subject_id=$1) AS links",[c.id])).rows[0];
   assert.deepEqual(old,{closed:true,enabled:0,expired:1,begins:1,links:0});
   assert.equal((await tx.query("UPDATE "+ns+".pilot_subjects SET enabled=true,allowed_until=$2 WHERE subject_id=$1 AND NOT enabled AND allowed_until<=clock_timestamp()",[c.id,tgcap])).rowCount,1);
   assert.equal((await tx.query("UPDATE "+ns+".control SET mode='pilot' WHERE singleton AND mode='disabled'")).rowCount,1);
   assert.equal((await tx.query("SELECT "+ns+".subject_enabled($1) AS ok",[c.id])).rows[0].ok,true);
   await tx.query('COMMIT');
  }catch(e){await tx.query('ROLLBACK');throw e;}finally{tx.release();}
 };
 // Exchange a valid second app session without registration. Registered count alone
 // remains one; total-live guard must refuse, then explicit logout returns sole session.
 const loginExtra=await post('/token?grant_type=password',{email:c.email,password:c.password});
 const proofExtra=await verify(loginExtra.access_token),ve=gen(),ue='http://127.0.0.1:49157/callback';
 const fe=await runtime.beginBrowser({redirectUri:ue,state:gen(),challenge:createHash('sha256').update(ve).digest('base64url'),method:'site'});
 const ce=await runtime.finishBrowser({...fe,proof:proofExtra,approve:true});
 const xe=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:ce.code,verifier:ve,redirectUri:ue},idempotencyKey:randomUUID()});
 assert.equal(xe.status,200);
 await assert.rejects(openTg(),e=>e.code==='ERR_ASSERTION'&&e.actual?.total_live===2&&e.actual?.registered_live===1&&JSON.stringify({...e.actual,total_live:1})===JSON.stringify(e.expected));
 assert.equal((await admin.query("SELECT mode FROM "+ns+".control")).rows[0].mode,'disabled');
 assert.equal((await admin.query("SELECT enabled FROM "+ns+".pilot_subjects WHERE subject_id=$1",[c.id])).rows[0].enabled,false);
 sameSnapshot(await snap(),retained,'EXTRA_SESSION_GUARD_RETAINED_ROWS_CHANGED');
 const logoutExtra=await http(xe.data.access,randomUUID(),{sessionId:xe.data.sessionId},'/v1/auth/logout');
 assert.equal(logoutExtra.status,200);
 await openTg();
 assert.equal((await status(oldBearer,oldAttempt)).status,401);
 console.log('ACTUAL_LOCAL_TELEGRAM_GUARDED_REACTIVATION=PASS;TOTAL_AND_REGISTERED_LIVE_ONE;EXTRA_UNREGISTERED_REJECTED;FRESH_PROFILE;SAME_AUTHORITY;FINITE_CAP');

 assert.equal((await status(newBearer,oldAttempt)).status,403);
 assert.equal((await http(newBearer,oldAttempt.key)).status,409);
 assert.deepEqual(await context(evoSock,senderD),empty);
 assert.deepEqual(await start(evoSock,senderD,id(),oldAttempt),no);
 assert.deepEqual(await correct(evoSock,senderD,id(),oldAttempt),no);
 sameSnapshot(await snap(),retained,'OLD_ROWS_CHANGED_BEFORE_COMMITTED_BEGIN');
 const newAttempt=await issue(newBearer);assert.notEqual(newAttempt.attempt,oldAttempt.attempt);
 // Successful commit_begin cancels the exact old ready row and clears telegram_id.
 // Retain every other field, original begin request and both receipts. No value dumps.
 const minimized={...retained,attempt:{...retained.attempt,state:'cancelled',telegram_id:null}};
 sameSnapshot(await snap(),minimized,'OLD_ATTEMPT_MINIMIZATION_DIFF');
 assert.deepEqual(await start(evoSock,senderD,oldStart,newAttempt),no);
 assert.deepEqual(await start(evoSock,senderD,id(),newAttempt),ok);
 assert.deepEqual(await correct(evoSock,senderD,oldCode,newAttempt),no);
 assert.deepEqual(await correct(evoSock,senderD,id(),newAttempt),ok);
 assert.equal((await status(newBearer,newAttempt)).body.data.state,'ready');
 assert.equal((await confirm(newBearer,newAttempt,senderD)).status,200);
 // Owner-only database projection review: no bot/poller route, grants or consent writer.
 // Roll back the entire private candidate and synthetic consent lifecycle.
 const aclSnapshot=async client=>{
   const args=[['ravdic_evoai_telegram_private','ravdic_desktop_grant_private']];
   const f=(await client.query("SELECT n.nspname,p.oid::text,p.proname,pg_get_function_identity_arguments(p.oid) AS args,p.proowner::text,p.proacl::text,p.prosecdef,md5(pg_get_functiondef(p.oid)) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=ANY($1::text[]) AND p.prokind='f' ORDER BY p.oid",args)).rows;
   const t=(await client.query("SELECT n.nspname,c.oid::text,c.relname,c.relowner::text,c.relacl::text,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1::text[]) AND c.relkind IN('r','p','v','m','S') ORDER BY c.oid",args)).rows;
   const n=(await client.query("SELECT oid::text,nspname,nspowner::text,nspacl::text FROM pg_namespace WHERE nspname=ANY($1::text[]) ORDER BY oid",args)).rows;
   return {f,t,n};
 };
 const beforeMenuAcl=await aclSnapshot(admin);
 const menu=await admin.connect(),mn='ravdic_evoai_menu_projection_review';
 try{
  const ddl=await readFile(new URL('../../../docs/evoai-cloud/telegram-menu-projection-owner-only-review.sql',import.meta.url),'utf8');
  assert.match(ddl,/ROLLBACK;\s*$/);
  await menu.query(ddl.replace(/ROLLBACK;\s*$/,''));
  assert.deepEqual(await aclSnapshot(menu),beforeMenuAcl,'preexisting ownership, ACL, RLS or function definition drift during menu review');
  const roles=['anon','authenticated','service_role','ravdic_evoai_gateway','ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa'];
  for(const role of roles){
   const {rows:[r]}=await menu.query("SELECT has_schema_privilege($1,$2,'USAGE') AS schema,has_table_privilege($1,$3,'SELECT') AS read,has_table_privilege($1,$3,'INSERT') AS write,has_function_privilege($1,$4,'EXECUTE') AS call",[role,mn,mn+'.consents',mn+'.project(text,text,text,boolean,boolean)']);
   assert.deepEqual(r,{schema:false,read:false,write:false,call:false});
  }
  const u={status:'unavailable'},v={link:'linked',profile:'verified'};
  const read=async(bot='evo',sender=senderD,chat=senderD,dm=true,local=true)=>(await menu.query('SELECT '+mn+'.project($1,$2,$3,$4,$5) AS v',[bot,sender,chat,dm,local])).rows[0].v;
  assert.deepEqual(await read(),u);
  assert.equal((await menu.query('SELECT count(*)::int AS n FROM '+mn+'.consents')).rows[0].n,0);
  await menu.query('UPDATE '+mn+'.control SET enabled=true WHERE singleton');
  assert.deepEqual(await read(),u);
  // Synthetic owner-only fixture consent for exact confirmed attempt, no public writer.
  const grantFixture=async(attempt=newAttempt.attempt)=>assert.equal((await menu.query('INSERT INTO '+mn+'.consents(attempt,subject_id,app_session_id,bot_key,purpose,generation,telegram_control_epoch,telegram_subject_epoch,telegram_cap,allowed_until) SELECT a.attempt,a.subject_id,a.app_session_id,a.bot_key,\'private_link_profile_status\',g.generation,tc.menu_epoch,t.menu_epoch,t.allowed_until,least(t.allowed_until,d.allowed_until,z.authority_until,z.refresh_until) FROM '+ns+'.attempts a JOIN '+ns+'.pilot_subjects t ON t.subject_id=a.subject_id JOIN ravdic_desktop_grant_private.pilot_subjects d ON d.subject_id=a.subject_id JOIN ravdic_desktop_grant_private.app_sessions z ON z.id=a.app_session_id CROSS JOIN '+mn+'.control g CROSS JOIN '+ns+'.control tc WHERE tc.singleton AND tc.mode=\'pilot\' AND a.attempt=$1 AND a.subject_id=$2 AND a.state=\'linked\'',[attempt,c.id])).rowCount,1);
  await grantFixture();
  assert.deepEqual(await read(),v);
  for(const input of [['vexa'],['evo','1','1'],['evo',senderD,'1'],['evo',senderD,senderD,false],['evo',senderD,senderD,true,false],['evo','9007199254740992','9007199254740992'],['evo','not-id','not-id']])assert.deepEqual(await read(...input),u);
  const deny=async(q,args=[])=>{await menu.query('SAVEPOINT menu_negative');try{await menu.query(q,args);assert.deepEqual(await read(),u);}finally{await menu.query('ROLLBACK TO SAVEPOINT menu_negative');await menu.query('RELEASE SAVEPOINT menu_negative');}assert.deepEqual(await read(),v);};
  await deny('UPDATE '+mn+'.consents SET revoked_at=clock_timestamp()');
  await deny('UPDATE '+mn+'.consents SET allowed_until=clock_timestamp()-interval \'1 second\'');
  await deny('UPDATE '+mn+'.control SET enabled=false');
  await deny('UPDATE '+ns+'.control SET mode=\'disabled\'');
  await deny('UPDATE '+ns+'.pilot_subjects SET enabled=false WHERE subject_id=$1',[c.id]);
  await deny('UPDATE '+ns+'.pilot_subjects SET allowed_until=clock_timestamp()-interval \'1 second\' WHERE subject_id=$1',[c.id]);
  await deny('UPDATE '+ns+'.links SET revoked_at=clock_timestamp() WHERE subject_id=$1',[c.id]);
  await deny('UPDATE '+ns+'.attempts SET state=\'cancelled\',telegram_id=NULL WHERE attempt=$1',[newAttempt.attempt]);
  await deny('UPDATE ravdic_desktop_grant_private.control SET mode=\'disabled\',authority_key=NULL');
  await deny('UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=false WHERE subject_id=$1',[c.id]);
  await deny('UPDATE ravdic_desktop_grant_private.profile_plan_assignments SET enabled=false WHERE subject_id=$1',[c.id]);
  await deny('UPDATE public.ravdic_user_products SET allowed=false WHERE user_id=$1 AND product_key=\'evoai\'',[c.id]);
  await deny('UPDATE ravdic_desktop_grant_private.app_sessions SET revoked_at=clock_timestamp() WHERE id=$1',[newSession.sessionId]);
  await deny('UPDATE ravdic_desktop_grant_private.app_sessions SET device_id=NULL WHERE id=$1',[newSession.sessionId]);
  await deny('UPDATE ravdic_desktop_grant_private.app_sessions SET access_until=least(access_until,clock_timestamp()+interval \'1 second\'),refresh_until=clock_timestamp()+interval \'1 second\' WHERE id=$1',[newSession.sessionId]);
  // Use actual existing SQL transitions with the real restricted application roles in the
  // same disposable rollback transaction; the menu DDL holds locks so a second
  // connection cannot execute these transitions. No external Telegram request.
  await menu.query('SAVEPOINT menu_relink');
  try{
   const callRole=async(role,fn,args,casts)=>{
    await menu.query('SET LOCAL ROLE '+role);
    try{return (await menu.query('SELECT '+ns+'.'+fn+'('+casts.map((x,i)=>'
  const lifecycle=async()=> (await menu.query("SELECT tc.menu_epoch AS control_epoch,t.menu_epoch AS subject_epoch,t.allowed_until AS cap,g.generation AS menu_generation,c.telegram_control_epoch AS agreed_control,c.telegram_subject_epoch AS agreed_subject,c.telegram_cap AS agreed_cap,ravdic_desktop_grant_private.app_session_live(z) AS live, a.state='linked' AND l.revoked_at IS NULL AS linked FROM "+ns+".control tc CROSS JOIN "+mn+".control g JOIN "+mn+".consents c ON c.generation=g.generation JOIN "+ns+".pilot_subjects t ON t.subject_id=c.subject_id JOIN "+ns+".attempts a ON a.attempt=c.attempt JOIN "+ns+".links l ON l.subject_id=a.subject_id AND l.telegram_id=a.telegram_id JOIN ravdic_desktop_grant_private.app_sessions z ON z.id=c.app_session_id WHERE tc.singleton AND g.singleton AND c.attempt=$1",[newAttempt.attempt])).rows[0];
  const beforeControl=await lifecycle();
  assert.ok(beforeControl.live&&beforeControl.linked&&beforeControl.control_epoch===beforeControl.agreed_control&&beforeControl.subject_epoch===beforeControl.agreed_subject);
  await menu.query("UPDATE "+ns+".control SET mode='disabled' WHERE singleton");
  assert.deepEqual(await read(),u);
  await menu.query("UPDATE "+ns+".control SET mode='pilot' WHERE singleton");
  assert.deepEqual(await read(),u);
  const controlReopened=await lifecycle();
  assert.ok(controlReopened.live&&controlReopened.linked&&controlReopened.cap.getTime()===beforeControl.cap.getTime()
   &&controlReopened.menu_generation===beforeControl.menu_generation&&controlReopened.control_epoch!==beforeControl.control_epoch
   &&controlReopened.agreed_control===beforeControl.agreed_control&&controlReopened.subject_epoch===beforeControl.subject_epoch,'TG_CONTROL_REOPEN_REVIVED_CONSENT');
  // Explicit fresh synthetic consent only, in fixture (not a writer).
  assert.equal((await menu.query('DELETE FROM '+mn+'.consents WHERE attempt=$1',[newAttempt.attempt])).rowCount,1);
  await grantFixture();
  assert.deepEqual(await read(),v);
  const beforeSubject=await lifecycle();
  await menu.query("UPDATE "+ns+".pilot_subjects SET enabled=false WHERE subject_id=$1",[c.id]);
  assert.deepEqual(await read(),u);
  await menu.query("UPDATE "+ns+".pilot_subjects SET enabled=true WHERE subject_id=$1",[c.id]);
  assert.deepEqual(await read(),u);
  const subjectReopened=await lifecycle();
  assert.ok(subjectReopened.live&&subjectReopened.linked&&subjectReopened.cap.getTime()===beforeSubject.cap.getTime()
   &&subjectReopened.menu_generation===beforeSubject.menu_generation&&subjectReopened.control_epoch===beforeSubject.control_epoch
   &&subjectReopened.subject_epoch!==beforeSubject.subject_epoch&&subjectReopened.agreed_subject===beforeSubject.agreed_subject,'TG_SUBJECT_REOPEN_REVIVED_CONSENT');
  assert.equal((await menu.query('DELETE FROM '+mn+'.consents WHERE attempt=$1',[newAttempt.attempt])).rowCount,1);
  await grantFixture();
  assert.deepEqual(await read(),v);
  await menu.query('UPDATE '+mn+'.control SET enabled=false');
  await menu.query('UPDATE '+mn+'.control SET enabled=true');
  assert.deepEqual(await read(),u);
 }finally{await menu.query('ROLLBACK');menu.release();}
 assert.equal((await admin.query("SELECT to_regnamespace('ravdic_evoai_menu_projection_review') IS NULL AS gone")).rows[0].gone,true);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid IN(to_regclass('ravdic_evoai_telegram_private.control'),to_regclass('ravdic_evoai_telegram_private.pilot_subjects')) AND attname='menu_epoch' AND NOT attisdropped")).rows[0].n,0);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid IN(to_regclass('ravdic_evoai_telegram_private.control'),to_regclass('ravdic_evoai_telegram_private.pilot_subjects')) AND tgname IN('review_menu_control_epoch','review_menu_subject_epoch')")).rows[0].n,0);
 assert.deepEqual(await aclSnapshot(admin),beforeMenuAcl,'preexisting owner/ACL/RLS/function drift after rollback');
 console.log('ACTUAL_LOCAL_TELEGRAM_MENU_RELINK_ACL=PASS;ACTUAL_RESTRICTED_ROLE_UNLINK_RELINK;OLD_CONSENT_DENIED;NEW_EXPLICIT_FIXTURE_CONSENT;SESSION_REVOKE_DEVICE_CAP;PREEXISTING_ACL_OWNER_RLS_FUNCTION_UNCHANGED;ROLLBACK');
 console.log('ACTUAL_LOCAL_TELEGRAM_MENU_LIFECYCLE_EPOCHS=PASS;TG_CONTROL_SAME_CAP_REOPEN_DENIED;TG_SUBJECT_SAME_CAP_REOPEN_DENIED;UNCHANGED_MENU_GENERATION_AND_LIVE_LINK;FRESH_EXPLICIT_FIXTURE_CONSENT;EPOCH_DDL_ROLLED_BACK');
 console.log('ACTUAL_LOCAL_TELEGRAM_MENU_OWNER_ONLY_PROJECTION=PASS;DEFAULT_OFF;EMPTY_CONSENT;EXACT_BOT_LINK_SESSION;NO_RAW_DTO;WITHDRAWAL;EXPIRY;PRODUCT_PROFILE_GATES;MENU_GENERATION;NO_ROLE_GRANTS;ROLLBACK');
 await unlink(newBearer);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.links WHERE subject_id=$1',[c.id]),0);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.attempts WHERE subject_id=$1',[c.id]),2);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.begin_requests WHERE subject_id=$1',[c.id]),2);
 sameSnapshot(await snap(),minimized,'OLD_ROWS_CHANGED_AFTER_CONFIRM_UNLINK');
 await admin.query("UPDATE "+ns+".control SET mode='disabled'");
 await admin.query('UPDATE '+ns+'.pilot_subjects SET enabled=false WHERE subject_id=$1',[c.id]);
 assert.equal((await status(newBearer,newAttempt)).status,503);
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='disabled',authority_key=NULL");
 await admin.query('UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=false WHERE subject_id=$1',[c.id]);
 assert.equal((await status(newBearer,newAttempt)).status,429);
 console.log('ACTUAL_LOCAL_TELEGRAM_RETAINED_PILOT_REOPEN=PASS;READY_EXPIRED;OLD_SESSION_DENIED;OLD_BEGIN_AND_PROOF_REPLAY_DENIED;NEW_CONFIRM_UNLINK;OLD_ROWS_PRESERVED_EXCEPT_CANCELLED_IDENTITY_CLEAR;CLOSED');
 console.log('ACTUAL_LOCAL_TELEGRAM_PROOF_CONTEXT=PASS;LEGACY_PENDING_UNCHANGED;PENDING_AND_READY;READY_REPEAT_TERMINAL_REJECT;CONFIRMED_CANCELLED_EXPIRED_DISABLED_FALSE;CROSS_BOT_FOREIGN_FALSE;NO_EXTRA_RECEIPT');
 console.log('BOT_PROTECTED_SERVICE_CONFIG_REAL_LAUNCH=PASS;CLI_DEFAULT_OFF;APPROVAL;ROLE_BINDING;EXTRA_MEMBERSHIP_REJECTED;PER_QUERY_SCOPE_RECHECK;PROTECTED_CREDENTIALS;NO_ISSUE_KEYS;FIXED_UNIX_PERMISSION;NO_TCP_LISTEN;TWO_PROCESSES');
 console.log('ACTUAL_LOCAL_TELEGRAM_BOT_PG_UNIX_BRIDGE=PASS;GATEWAY_ISSUED_V2_MAC;PER_BOT_LOGIN;CLOSED_GATES;WRONG_ROLE_ROLLBACK;FOREIGN_SENDER;CROSS_BOT;DURABLE_CROSS_ATTEMPT_REPLAY;FIVE_FAILURES;SUBJECT_EXPIRY;SAME_SESSION_CONFIRM;UNIQUE_ID;NO_RAW;NO_IDLE_TX');
}finally{
 for(const child of children){if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,7000))]);if(child.exitCode===null)child.kill('SIGKILL');}}
 for(const s of sockets)if(s.listening)await new Promise(ok=>s.close(ok));
 for(const s of [server,disabledServer])if(s?.listening)await new Promise(ok=>s.close(ok));
 if(dir)await rm(dir,{recursive:true,force:true});for(const p of pools)await p.end();await admin.end();
}
+(i+1)+'::'+x).join(',')+') AS v',args)).rows[0].v;}
    finally{await menu.query('RESET ROLE');}
   };
   const gatewayRole='ravdic_evoai_gateway',botRole='ravdic_evoai_telegram_evo';
   const oldConsent=(await menu.query('SELECT to_jsonb(c) AS v FROM '+mn+'.consents c WHERE attempt=$1',[newAttempt.attempt])).rows[0].v;
   assert.equal(await callRole(gatewayRole,'unlink',[newBearer],['text']),true);
   assert.deepEqual(await read(),u);
   assert.deepEqual((await menu.query('SELECT state,telegram_id FROM '+ns+'.attempts WHERE attempt=$1',[newAttempt.attempt])).rows[0],{state:'cancelled',telegram_id:null});
   const relinkAttempt=randomUUID(),digest=randomBytes(32),linkHash=randomBytes(32),codeMac=randomBytes(32),version='fixture-menu-relink';
   const reserved=await callRole(gatewayRole,'reserve_begin',[newBearer,digest,relinkAttempt,version,new Date(Date.now()+120000)],['text','bytea','uuid','text','timestamptz']);assert.equal(reserved.status,200);
   assert.equal((await callRole(gatewayRole,'commit_begin',[newBearer,digest,relinkAttempt,version,linkHash,codeMac],['text','bytea','uuid','text','bytea','bytea'])).status,200);
   assert.equal(await callRole(botRole,'evo_start',[senderD,id(),linkHash],['text','bigint','bytea']),true);
   assert.equal(await callRole(botRole,'evo_code',[senderD,id(),relinkAttempt,codeMac],['text','bigint','uuid','bytea']),true);
   assert.equal((await callRole(gatewayRole,'confirm_link',[newBearer,relinkAttempt,'Telegram ID '+senderD],['text','uuid','text'])).status,200);
   assert.deepEqual(await read(),u,'old menu consent survived unlink and new confirmed link');
   assert.deepEqual((await menu.query('SELECT to_jsonb(c) AS v FROM '+mn+'.consents c WHERE attempt=$1',[newAttempt.attempt])).rows[0].v,oldConsent,'stale consent was overwritten');
   await grantFixture(relinkAttempt);
   assert.deepEqual(await read(),v,'fresh explicit fixture consent for new lineage required');
   assert.equal((await menu.query('SELECT count(*)::int AS n FROM '+mn+'.consents')).rows[0].n,2);
  }finally{await menu.query('ROLLBACK TO SAVEPOINT menu_relink');await menu.query('RELEASE SAVEPOINT menu_relink');}
  assert.deepEqual(await read(),v);
  // No operator menu update: same TG cap, same live desktop grant and link.
  const lifecycle=async()=> (await menu.query("SELECT tc.menu_epoch AS control_epoch,t.menu_epoch AS subject_epoch,t.allowed_until AS cap,g.generation AS menu_generation,c.telegram_control_epoch AS agreed_control,c.telegram_subject_epoch AS agreed_subject,c.telegram_cap AS agreed_cap,ravdic_desktop_grant_private.app_session_live(z) AS live, a.state='linked' AND l.revoked_at IS NULL AS linked FROM "+ns+".control tc CROSS JOIN "+mn+".control g JOIN "+mn+".consents c ON c.generation=g.generation JOIN "+ns+".pilot_subjects t ON t.subject_id=c.subject_id JOIN "+ns+".attempts a ON a.attempt=c.attempt JOIN "+ns+".links l ON l.subject_id=a.subject_id AND l.telegram_id=a.telegram_id JOIN ravdic_desktop_grant_private.app_sessions z ON z.id=c.app_session_id WHERE tc.singleton AND g.singleton AND c.attempt=$1",[newAttempt.attempt])).rows[0];
  const beforeControl=await lifecycle();
  assert.ok(beforeControl.live&&beforeControl.linked&&beforeControl.control_epoch===beforeControl.agreed_control&&beforeControl.subject_epoch===beforeControl.agreed_subject);
  await menu.query("UPDATE "+ns+".control SET mode='disabled' WHERE singleton");
  assert.deepEqual(await read(),u);
  await menu.query("UPDATE "+ns+".control SET mode='pilot' WHERE singleton");
  assert.deepEqual(await read(),u);
  const controlReopened=await lifecycle();
  assert.ok(controlReopened.live&&controlReopened.linked&&controlReopened.cap.getTime()===beforeControl.cap.getTime()
   &&controlReopened.menu_generation===beforeControl.menu_generation&&controlReopened.control_epoch!==beforeControl.control_epoch
   &&controlReopened.agreed_control===beforeControl.agreed_control&&controlReopened.subject_epoch===beforeControl.subject_epoch,'TG_CONTROL_REOPEN_REVIVED_CONSENT');
  // Explicit fresh synthetic consent only, in fixture (not a writer).
  assert.equal((await menu.query('DELETE FROM '+mn+'.consents WHERE attempt=$1',[newAttempt.attempt])).rowCount,1);
  await grantFixture();
  assert.deepEqual(await read(),v);
  const beforeSubject=await lifecycle();
  await menu.query("UPDATE "+ns+".pilot_subjects SET enabled=false WHERE subject_id=$1",[c.id]);
  assert.deepEqual(await read(),u);
  await menu.query("UPDATE "+ns+".pilot_subjects SET enabled=true WHERE subject_id=$1",[c.id]);
  assert.deepEqual(await read(),u);
  const subjectReopened=await lifecycle();
  assert.ok(subjectReopened.live&&subjectReopened.linked&&subjectReopened.cap.getTime()===beforeSubject.cap.getTime()
   &&subjectReopened.menu_generation===beforeSubject.menu_generation&&subjectReopened.control_epoch===beforeSubject.control_epoch
   &&subjectReopened.subject_epoch!==beforeSubject.subject_epoch&&subjectReopened.agreed_subject===beforeSubject.agreed_subject,'TG_SUBJECT_REOPEN_REVIVED_CONSENT');
  assert.equal((await menu.query('DELETE FROM '+mn+'.consents WHERE attempt=$1',[newAttempt.attempt])).rowCount,1);
  await grantFixture();
  assert.deepEqual(await read(),v);
  await menu.query('UPDATE '+mn+'.control SET enabled=false');
  await menu.query('UPDATE '+mn+'.control SET enabled=true');
  assert.deepEqual(await read(),u);
 }finally{await menu.query('ROLLBACK');menu.release();}
 assert.equal((await admin.query("SELECT to_regnamespace('ravdic_evoai_menu_projection_review') IS NULL AS gone")).rows[0].gone,true);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid IN(to_regclass('ravdic_evoai_telegram_private.control'),to_regclass('ravdic_evoai_telegram_private.pilot_subjects')) AND attname='menu_epoch' AND NOT attisdropped")).rows[0].n,0);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid IN(to_regclass('ravdic_evoai_telegram_private.control'),to_regclass('ravdic_evoai_telegram_private.pilot_subjects')) AND tgname IN('review_menu_control_epoch','review_menu_subject_epoch')")).rows[0].n,0);
 console.log('ACTUAL_LOCAL_TELEGRAM_MENU_LIFECYCLE_EPOCHS=PASS;TG_CONTROL_SAME_CAP_REOPEN_DENIED;TG_SUBJECT_SAME_CAP_REOPEN_DENIED;UNCHANGED_MENU_GENERATION_AND_LIVE_LINK;FRESH_EXPLICIT_FIXTURE_CONSENT;EPOCH_DDL_ROLLED_BACK');
 console.log('ACTUAL_LOCAL_TELEGRAM_MENU_OWNER_ONLY_PROJECTION=PASS;DEFAULT_OFF;EMPTY_CONSENT;EXACT_BOT_LINK_SESSION;NO_RAW_DTO;WITHDRAWAL;EXPIRY;PRODUCT_PROFILE_GATES;MENU_GENERATION;NO_ROLE_GRANTS;ROLLBACK');
 await unlink(newBearer);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.links WHERE subject_id=$1',[c.id]),0);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.attempts WHERE subject_id=$1',[c.id]),2);
 assert.equal(await cnt('SELECT count(*) AS n FROM '+ns+'.begin_requests WHERE subject_id=$1',[c.id]),2);
 sameSnapshot(await snap(),minimized,'OLD_ROWS_CHANGED_AFTER_CONFIRM_UNLINK');
 await admin.query("UPDATE "+ns+".control SET mode='disabled'");
 await admin.query('UPDATE '+ns+'.pilot_subjects SET enabled=false WHERE subject_id=$1',[c.id]);
 assert.equal((await status(newBearer,newAttempt)).status,503);
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='disabled',authority_key=NULL");
 await admin.query('UPDATE ravdic_desktop_grant_private.pilot_subjects SET enabled=false WHERE subject_id=$1',[c.id]);
 assert.equal((await status(newBearer,newAttempt)).status,429);
 console.log('ACTUAL_LOCAL_TELEGRAM_RETAINED_PILOT_REOPEN=PASS;READY_EXPIRED;OLD_SESSION_DENIED;OLD_BEGIN_AND_PROOF_REPLAY_DENIED;NEW_CONFIRM_UNLINK;OLD_ROWS_PRESERVED_EXCEPT_CANCELLED_IDENTITY_CLEAR;CLOSED');
 console.log('ACTUAL_LOCAL_TELEGRAM_PROOF_CONTEXT=PASS;LEGACY_PENDING_UNCHANGED;PENDING_AND_READY;READY_REPEAT_TERMINAL_REJECT;CONFIRMED_CANCELLED_EXPIRED_DISABLED_FALSE;CROSS_BOT_FOREIGN_FALSE;NO_EXTRA_RECEIPT');
 console.log('BOT_PROTECTED_SERVICE_CONFIG_REAL_LAUNCH=PASS;CLI_DEFAULT_OFF;APPROVAL;ROLE_BINDING;EXTRA_MEMBERSHIP_REJECTED;PER_QUERY_SCOPE_RECHECK;PROTECTED_CREDENTIALS;NO_ISSUE_KEYS;FIXED_UNIX_PERMISSION;NO_TCP_LISTEN;TWO_PROCESSES');
 console.log('ACTUAL_LOCAL_TELEGRAM_BOT_PG_UNIX_BRIDGE=PASS;GATEWAY_ISSUED_V2_MAC;PER_BOT_LOGIN;CLOSED_GATES;WRONG_ROLE_ROLLBACK;FOREIGN_SENDER;CROSS_BOT;DURABLE_CROSS_ATTEMPT_REPLAY;FIVE_FAILURES;SUBJECT_EXPIRY;SAME_SESSION_CONFIRM;UNIQUE_ID;NO_RAW;NO_IDLE_TX');
}finally{
 for(const child of children){if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,7000))]);if(child.exitCode===null)child.kill('SIGKILL');}}
 for(const s of sockets)if(s.listening)await new Promise(ok=>s.close(ok));
 for(const s of [server,disabledServer])if(s?.listening)await new Promise(ok=>s.close(ok));
 if(dir)await rm(dir,{recursive:true,force:true});for(const p of pools)await p.end();await admin.end();
}
