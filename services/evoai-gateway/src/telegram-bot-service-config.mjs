// Production-shaped but undeployed. No raw environment secrets or fixture mode in CLI.
import {constants,openSync,fstatSync,readFileSync,closeSync,lstatSync,realpathSync,readdirSync} from 'node:fs';
import {isAbsolute,join,normalize} from 'node:path';
import {userInfo} from 'node:os';
import {X509Certificate} from 'node:crypto';
const names=['telegram-db-url','telegram-db-ca.pem','telegram-proof-key'];
const bots=Object.freeze({
 evo:Object.freeze({login:'ravdic_evoai_telegram_evo_login',role:'ravdic_evoai_telegram_evo',user:'evoai-tg-evo'}),
 vexa:Object.freeze({login:'ravdic_evoai_telegram_vexa_login',role:'ravdic_evoai_telegram_vexa',user:'evoai-tg-vexa'})
});
const bad=()=>{throw Error('BOT_SERVICE_CONFIG_REJECTED');};
function canonical(path){return typeof path==='string'&&isAbsolute(path)&&normalize(path)===path&&realpathSync(path)===path;}
function owner(s,uid){return s.uid===uid||s.uid===0;}
function credDir(dir,uid){
 if(!canonical(dir))bad();const d=lstatSync(dir);
 if(!d.isDirectory()||!owner(d,uid)||(d.mode&0o077)!==0)bad();
 if(readdirSync(dir).sort().join(',')!==names.slice().sort().join(','))bad();return dir;
}
function credential(dir,name,uid,max){
 const p=join(dir,name);if(!canonical(p))bad();let fd;
 try{fd=openSync(p,constants.O_RDONLY|constants.O_NOFOLLOW);const s=fstatSync(fd);
  if(!s.isFile()||!owner(s,uid)||(s.mode&0o077)!==0||s.size<1||s.size>max)bad();
  const raw=readFileSync(fd,'utf8').trim();if(!raw||Buffer.byteLength(raw)>max)bad();return raw;
 }finally{if(fd!==undefined)closeSync(fd);}
}
function parseProof(raw){if(!/^[A-Za-z0-9+/]{43}=$/.test(raw))bad();const b=Buffer.from(raw,'base64');if(b.length!==32||b.toString('base64')!==raw)bad();return b;}
function database(url,ca,bot,project,fixture){
 const u=new URL(url),role=bots[bot].login;
 if(u.protocol!=='postgresql:'||u.pathname!=='/postgres'||!u.password||u.search||u.hash||u.port!==(fixture?'54322':'5432'))bad();
 const username=decodeURIComponent(u.username);
 if(fixture){
  if(u.hostname!=='127.0.0.1'||username!==role)bad();
 }else{
  if(!/^[a-z0-9]{20}$/.test(project??''))bad();
  if(u.hostname==='db.'+project+'.supabase.co'){if(username!==role)bad();}
  else if(/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname)){if(username!==role+'.'+project)bad();}
  else bad();
 }
 // Reject malformed CA or arbitrary data; pg receives explicit verify-full equivalent, never URI TLS options.
 if(!/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(ca))bad();
 new X509Certificate(ca);
 return {host:u.hostname,port:Number(u.port),database:'postgres',user:username,password:decodeURIComponent(u.password),ssl:fixture?false:{rejectUnauthorized:true,ca},max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:5000,application_name:'evoai-telegram-'+bot+'-bridge'};
}
export function loadBotServiceConfig(env,bot,{fixtureRuntimeDir}={}){
 try{
  if(!Object.hasOwn(bots,bot)||env.EVOAI_TELEGRAM_BOT!==bot)bad();
  const enabled=env.EVOAI_TELEGRAM_BOT_BRIDGE_ENABLED??'false',approved=env.EVOAI_TELEGRAM_BOT_BRIDGE_APPROVED??'false';
  if(!['true','false'].includes(enabled)||!['true','false'].includes(approved))bad();
  if(enabled==='false')return Object.freeze({enabled:false,bot});
  if(approved!=='true')bad();
  // Fixture path can be injected by a local test module only, not CLI or environment.
  const fixture=fixtureRuntimeDir!==undefined,identity=userInfo(),uid=process.geteuid(),gid=process.getegid();
  if(!fixture&&(uid===0||identity.username!==bots[bot].user||identity.uid!==uid||identity.gid!==gid))bad();
  if(Object.keys(env).some(k=>/^PG[A-Z_]/.test(k)||/^EVOAI_TELEGRAM_.*(?:ISSUE|DIGEST|KEY|PASSWORD|DB_URL)/.test(k)))bad();
  const dir=fixture?fixtureRuntimeDir:'/run/evoai-telegram-bridge-'+bot;
  if(!canonical(dir))bad();
  const ds=lstatSync(dir);
  if(!ds.isDirectory()||ds.uid!==uid||ds.gid!==gid||(ds.mode&0o777)!==0o750)bad();
  const socketPath=join(dir,'ingress.sock');if(Buffer.byteLength(socketPath)>100)bad();
  if(!fixture&&env.CREDENTIALS_DIRECTORY!=='/run/credentials/evoai-telegram-bridge@'+bot+'.service')bad();
  const cd=credDir(env.CREDENTIALS_DIRECTORY,uid);
  const proofKey=parseProof(credential(cd,'telegram-proof-key',uid,128));
  const ca=credential(cd,'telegram-db-ca.pem',uid,65536),url=credential(cd,'telegram-db-url',uid,4096);
  const pool=database(url,ca,bot,env.EVOAI_TELEGRAM_DB_PROJECT_REF,fixture);
  return Object.freeze({enabled:true,bot,login:bots[bot].login,role:bots[bot].role,socketPath,uid,gid,pool,proofKey});
 }catch{bad();}
}
