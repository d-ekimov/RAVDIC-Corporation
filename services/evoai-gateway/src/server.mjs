// Deployable account-only service candidate. Default disabled. No listener on public interfaces.
// Real deployment requires reviewed environment, HTTPS reverse proxy, login UI, backup and approval.
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {isIP} from 'node:net';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {createAccountBoundary} from './account-http-boundary.mjs';
import {createBrowserConsentBoundary} from './browser-consent-http.mjs';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
import {createWalletReadRuntime} from './wallet-read-runtime.mjs';
import {createPrivacySyncRuntime} from './privacy-sync-runtime.mjs';
import {createSyncPgRuntime} from './sync-pg-runtime.mjs';
import {createTelegramLinkPgRuntime} from './telegram-link-pg-runtime-candidate.mjs';
import {loadTelegramIssueCodec} from './telegram-credential-config.mjs';
import {validateBatch,batchKey} from './sync-wire-v1.mjs';
import {createUpstreamFirstParty} from './upstream-first-party.mjs';
import {createProviderBff} from './provider-bff-runtime.mjs';
import {createBffBrowserBoundary} from './provider-bff-http.mjs';
import {createBffLoginAssets} from '../web/bff-assets.mjs';
import {createLoginAssets} from '../web/login-assets.mjs';
const roleFileName='ravdic_evoai_gateway_login';
function readSecret(path){if(typeof path!=='string'||!path.startsWith('/')||!statSync(path).isFile())throw Error('Secret file required');const value=readFileSync(path,'utf8').trim();if(!value||value.length>65536)throw Error('Invalid secret configuration');return value;}
const isLocal=a=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(a);
const safePath=p=>typeof p==='string'&&/^\/[A-Za-z0-9/_-]+$/.test(p)&&!p.startsWith('//');
const integer=(s,min,max)=>{if(!/^[0-9]+$/.test(s??''))throw Error('Invalid integer');const n=Number(s);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('Invalid integer');return n;};
export function loadGatewayConfig(env=process.env){
 const enabled=env.EVOAI_GATEWAY_ENABLED==='true',port=integer(env.EVOAI_GATEWAY_PORT??'8787',1024,65535);
 if(!enabled)return{enabled,port};
 if(env.EVOAI_LOGIN_READY!=='true')throw Error('Login UI not approved');
 const origin=new URL(env.EVOAI_PUBLIC_ORIGIN??'');
 if(origin.protocol!=='https:'||origin.pathname!=='/'||origin.username||origin.password||origin.search||origin.hash||isLocal(origin.hostname))throw Error('HTTPS gateway origin required');
 const auth=new URL(env.EVOAI_AUTH_BASE??'');if(auth.protocol!=='https:'||auth.pathname!=='/auth/v1'||auth.username||auth.password||auth.search||auth.hash)throw Error('Official Auth URL required');
 const db=new URL(readSecret(env.EVOAI_DB_URL_FILE));if(db.protocol!=='postgresql:'||isLocal(db.hostname)||!db.password||!(decodeURIComponent(db.username)===roleFileName||new RegExp('^'+roleFileName+'[.][a-z0-9]+$').test(decodeURIComponent(db.username)))||[...db.searchParams.keys()].some(k=>k.toLowerCase().startsWith('ssl')))throw Error('Dedicated TLS database login required');
 const keyData=JSON.parse(readSecret(env.EVOAI_KEYRING_FILE)),keys=new Map();for(const [v,k] of Object.entries(keyData)){if(typeof k!=='string'||! /^[A-Za-z0-9+/]{43}=$/.test(k))throw Error('Invalid keyring encoding');const b=Buffer.from(k,'base64');if(b.length!==32||b.toString('base64')!==k)throw Error('Invalid key');keys.set(v,b);}
 const proxyToken=readSecret(env.EVOAI_PROXY_TOKEN_FILE),rateKey=Buffer.from(readSecret(env.EVOAI_RATE_HMAC_FILE),'base64');if(proxyToken.length<32||rateKey.length!==32)throw Error('Invalid proxy/rate secret');
 const loginPath=env.EVOAI_LOGIN_PATH;if(!safePath(loginPath))throw Error('Fixed login path required');
 const methods=(env.EVOAI_LOGIN_METHODS??'').split(',').filter(Boolean);if(!methods.length||methods.some(m=>!['site','email'].includes(m)))throw Error('Unapproved login method');
 const serveLoginAssets=env.EVOAI_SERVE_LOGIN_ASSETS==='true';if(serveLoginAssets&&(loginPath!=='/evoai/login'||methods.some(m=>m!=='site')))throw Error('Built-in login supports approved site/Google method only');
 const syncEnabled=env.EVOAI_SYNC_ENABLED==='true';let syncKey;
 if(syncEnabled){if(env.EVOAI_SYNC_APPROVED!=='true')throw Error('Explicit sync pilot approval required');const raw=readSecret(env.EVOAI_SYNC_CURSOR_KEY_FILE);syncKey=Buffer.from(raw,'base64');if(syncKey.length!==32||syncKey.toString('base64')!==raw)throw Error('Independent sync cursor key required');}
 const privacySyncEnabled=env.EVOAI_PRIVACY_SYNC_ENABLED==='true';if(privacySyncEnabled&&env.EVOAI_PRIVACY_SYNC_APPROVED!=='true')throw Error('Explicit privacy sync pilot approval required');
 const privacyExportEnabled=env.EVOAI_PRIVACY_EXPORT_ENABLED==='true';let privacyExportKey;
 if(privacyExportEnabled){if(!privacySyncEnabled||env.EVOAI_PRIVACY_EXPORT_APPROVED!=='true')throw Error('Explicit export pilot approval required');const raw=readSecret(env.EVOAI_PRIVACY_EXPORT_CURSOR_KEY_FILE);privacyExportKey=Buffer.from(raw,'base64');if(privacyExportKey.length!==32||privacyExportKey.toString('base64')!==raw||syncKey&&timingSafeEqual(syncKey,privacyExportKey))throw Error('Independent export cursor key required');}
 const telegramEnabled=env.EVOAI_TELEGRAM_ENABLED==='true',telegramApproved=env.EVOAI_TELEGRAM_APPROVED==='true';let telegramIssueCodec;
 if(telegramEnabled){if(!telegramApproved)throw Error('Explicit Telegram pilot approval required');telegramIssueCodec=loadTelegramIssueCodec(env,[...keys.values(),rateKey,...(syncKey?[syncKey]:[]),...(privacyExportKey?[privacyExportKey]:[])]);}
 const walletReadsEnabled=env.EVOAI_WALLET_READS_ENABLED==='true';if(walletReadsEnabled&&env.EVOAI_WALLET_READS_APPROVED!=='true')throw Error('Explicit wallet read pilot approval required');
 const bffEnabled=env.EVOAI_BFF_ENABLED==='true';
 if(bffEnabled&&(env.EVOAI_BFF_APPROVED!=='true'||!serveLoginAssets||loginPath!=='/evoai/login'||methods.length!==1||methods[0]!=='site'))throw Error('Explicit BFF pilot approval and login assets required');
 const passwordEnabled=env.EVOAI_BFF_PASSWORD_ENABLED==='true';
 const passwordSiteKey=env.EVOAI_BFF_PASSWORD_SITE_KEY;
 if(passwordEnabled&&(!bffEnabled||env.EVOAI_BFF_PASSWORD_APPROVED!=='true'||!/^0x[0-9A-Za-z_-]{10,80}$/.test(passwordSiteKey??'')))throw Error('Explicit password pilot and Turnstile key required');
 const publicKey=readSecret(env.EVOAI_PUBLISHABLE_KEY_FILE);if(!publicKey.startsWith('sb_publishable_')){let claims;try{claims=JSON.parse(Buffer.from(publicKey.split('.')[1],'base64url').toString('utf8'));}catch{throw Error('Publishable key required');}if(claims.role!=='anon')throw Error('Publishable key required');}
 const accessTtlMs=integer(env.EVOAI_ACCESS_TTL_MS,60000,900000),refreshTtlMs=integer(env.EVOAI_REFRESH_TTL_MS,accessTtlMs,30*86400000);
 return{enabled,port,origin:origin.origin,authBase:auth.toString(),publicKey,dbUrl:db.toString(),ca:env.EVOAI_DB_CA_FILE?readFileSync(env.EVOAI_DB_CA_FILE,'utf8'):undefined,authorityKey:env.EVOAI_AUTHORITY_ID,activeKeyVersion:env.EVOAI_ACTIVE_KEY_VERSION,keys,proxyToken,rateKey,loginPath,methods,serveLoginAssets,bffEnabled,passwordEnabled,passwordSiteKey,syncEnabled,syncKey,privacySyncEnabled,privacyExportEnabled,privacyExportKey,telegramEnabled,telegramApproved,telegramIssueCodec,walletReadsEnabled,accessTtlMs,refreshTtlMs};
}
const digest=v=>createHash('sha256').update(v).digest();
export function makeService(config,{runtime,verifyBrowserBearer,providerBff,syncRuntime,privacySyncRuntime,walletReadsRuntime,eventFixtureRuntime,telegramRuntime}={}){
 let browser,account,assets,bffBoundary,syncInFlight=0;
 if(config.enabled){if(!runtime||typeof verifyBrowserBearer!=='function')throw Error('Gateway dependencies required');
  if(config.syncEnabled&&!syncRuntime)throw Error('Sync pilot dependencies required');
  if(config.telegramEnabled===true&&(config.telegramApproved!==true||!telegramRuntime||['beginTelegram','telegramStatus','confirmTelegram','cancelTelegram','unlinkTelegram'].some(k=>typeof telegramRuntime[k]!=='function')))throw Error('Explicit Telegram pilot dependencies required');
  if((config.privacySyncEnabled||config.privacyExportEnabled)&&!privacySyncRuntime)throw Error('Privacy sync dependencies required');
  if(config.walletReadsEnabled&&!walletReadsRuntime)throw Error('Wallet read dependencies required');
  if(config.eventFixtureEnabled&&!eventFixtureRuntime)throw Error('Explicit event fixture dependencies required');
  const backend={...runtime.backend,...(config.telegramEnabled===true?{beginTelegram:telegramRuntime.beginTelegram,telegramStatus:telegramRuntime.telegramStatus,confirmTelegram:telegramRuntime.confirmTelegram,cancelTelegram:telegramRuntime.cancelTelegram,unlinkTelegram:telegramRuntime.unlinkTelegram}:{}),...(config.walletReadsEnabled?{getBalance:walletReadsRuntime.getBalance,getTransactions:walletReadsRuntime.getTransactions,getUsage:walletReadsRuntime.getUsage}:{}),...(config.eventFixtureEnabled?{eventsGetConsent:eventFixtureRuntime.getConsent,eventsSetConsent:eventFixtureRuntime.setConsent,eventsPull:eventFixtureRuntime.pull,eventsAck:eventFixtureRuntime.ack}:{}),...(config.syncEnabled?{syncGetConsent:syncRuntime.getConsent,syncSetConsent:syncRuntime.setConsent,syncPush:syncRuntime.push,syncPull:syncRuntime.pull}:{}),...(config.privacySyncEnabled?{privacyErase:privacySyncRuntime.requestErase,privacyEraseStatus:privacySyncRuntime.eraseStatus,privacyEraseConfirm:privacySyncRuntime.confirmErase,privacyEraseCancel:privacySyncRuntime.cancelErase}:{}),...(config.privacyExportEnabled?{privacyExport:privacySyncRuntime.requestExport,privacyExportStatus:privacySyncRuntime.exportStatus,privacyExportPage:privacySyncRuntime.exportPage,privacyExportCancel:privacySyncRuntime.cancelExport}:{})};
  account=createAccountBoundary({enabled:true,backend,projectionValidators:config.syncEnabled?{sync:body=>{try{const first=body.items[0];validateBatch(body.items,{userId:first.userId,deviceId:first.deviceId},batchKey(body.items));return true;}catch{return false;}}}:{}});
  // Rate checks happen at the single trusted listener before either boundary. No raw IP retained.
  browser=createBrowserConsentBoundary({enabled:true,origin:config.origin,loginPath:config.loginPath,enabledMethods:config.methods,runtime,verifyBrowserBearer,rateLimit:async()=>true});
  if(config.bffEnabled){
   if(!providerBff||!config.serveLoginAssets)throw Error('BFF service dependencies required');
   bffBoundary=createBffBrowserBoundary({enabled:true,origin:config.origin,authBase:config.authBase,loginPath:config.loginPath,bff:providerBff,passwordEnabled:config.passwordEnabled===true});
   assets=createBffLoginAssets({enabled:true,origin:config.origin,passwordSiteKey:config.passwordEnabled===true?config.passwordSiteKey:undefined});
  }else if(config.serveLoginAssets)assets=createLoginAssets({enabled:true,origin:config.origin,authUrl:config.authBase,publicKey:config.publicKey});
 }
 function reply(res,status,data=null){res.writeHead(status,{'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff',...(data===null?{}:{'content-type':'application/json'})});res.end(data===null?'':JSON.stringify(data));}
 return createServer({maxHeaderSize:16*1024,requestTimeout:10000,headersTimeout:5000,keepAliveTimeout:5000},async(req,res)=>{
  try{
   if(!isLocal(req.socket.remoteAddress))return reply(res,403);
   // Liveness is not readiness. Disabled mode doesn't read secrets or hit the database.
   if(req.method==='GET'&&req.url==='/healthz')return reply(res,200,{running:true,enabled:config.enabled});
   if(!config.enabled)return reply(res,503);
   const origin=new URL(config.origin);
   if(req.headers.host!==origin.host||typeof req.url!=='string'||!req.url.startsWith('/')||req.url.startsWith('//'))return reply(res,400);
   const supplied=req.headers['x-ravdic-proxy-token'],ip=req.headers['x-ravdic-client-ip'];
   if(typeof supplied!=='string'||supplied.length>1024||!timingSafeEqual(digest(supplied),digest(config.proxyToken))||typeof ip!=='string'||!isIP(ip))return reply(res,403);
   const u=new URL(req.url,config.origin);if(u.origin!==config.origin)return reply(res,400);
   const telegramRequest=u.pathname.startsWith('/v1/telegram/');
   if(telegramRequest&&config.telegramEnabled!==true)return reply(res,404);
   const syncRequest=u.pathname.startsWith('/v1/sync/');
   const group=u.pathname==='/evoai/auth/password'?'password':u.pathname.startsWith('/v1/events/')?'events':['/v1/balance','/v1/transactions','/v1/usage'].includes(u.pathname)?'wallet':u.pathname.startsWith('/v1/privacy/')?'privacy':telegramRequest?'telegram':syncRequest?'sync':(u.pathname==='/authorize'||u.pathname.startsWith('/evoai/consent')||u.pathname.startsWith('/evoai/login')||u.pathname.startsWith('/evoai/auth/')||u.pathname.startsWith('/v1/auth/'))?'auth':'api';
   const bucket=createHmac('sha256',config.rateKey).update(group+'|'+ip.toLowerCase()).digest();
   if(!await runtime.takeRate(bucket,group==='password'?5:group==='auth'?30:group==='sync'?30:group==='telegram'?30:group==='privacy'?6:group==='events'?12:group==='wallet'?30:180,60))return reply(res,429);
   const headers=new Headers();for(const [k,v] of Object.entries(req.headers)){if(k==='x-ravdic-proxy-token'||k==='x-ravdic-client-ip'||v===undefined)continue;for(const x of Array.isArray(v)?v:[v])headers.append(k,x);}
   const init={method:req.method,headers};if(!['GET','HEAD'].includes(req.method)){init.body=Readable.toWeb(req);init.duplex='half';}
   if(config.bffEnabled&&u.pathname==='/evoai/consent'&&req.method==='POST')return reply(res,503);
   const handler=bffBoundary&&u.pathname.startsWith('/evoai/auth/')?bffBoundary:assets&&(u.pathname==='/evoai/login'||u.pathname.startsWith('/evoai/login/'))?assets:u.pathname==='/authorize'||u.pathname.startsWith('/evoai/consent')?browser:account;
   if(syncRequest&&syncInFlight>=2)return reply(res,429);
   if(syncRequest)syncInFlight++;
   let response;try{response=await handler(new Request(u,init));}finally{if(syncRequest)syncInFlight--;}
   const h=Object.fromEntries(response.headers),cs=response.headers.getSetCookie();if(cs.length)h['set-cookie']=cs;
   const body=Buffer.from(await response.arrayBuffer());res.writeHead(response.status,h);res.end(body);
  }catch{return reply(res,503);}
 });
}
export async function launch(env=process.env){
 const config=loadGatewayConfig(env);let pool,runtime,verifyBrowserBearer,providerBff,syncRuntime,privacySyncRuntime,walletReadsRuntime,telegramRuntime,maintenanceTimer,maintenanceActive=false;
 if(config.enabled){pool=new pg.Pool({connectionString:config.dbUrl,ssl:{rejectUnauthorized:true,...(config.ca?{ca:config.ca}:{})},max:5,connectionTimeoutMillis:5000,idleTimeoutMillis:10000});
  pool.on('error',()=>{});
  const upstream=config.bffEnabled?createUpstreamFirstParty({authBase:config.authBase,publicKey:config.publicKey,callbackUrl:config.origin+'/evoai/auth/callback'}):null;
  runtime=createPgGatewayRuntime({pool,authorityKey:config.authorityKey,activeKeyVersion:config.activeKeyVersion,keyring:config.keys,accessTtlMs:config.accessTtlMs,refreshTtlMs:config.refreshTtlMs,upstreamTransport:upstream});
  if(config.bffEnabled){providerBff=createProviderBff({pool,authorityKey:config.authorityKey,activeKeyVersion:config.activeKeyVersion,keyring:config.keys,transport:upstream,enabled:true});
   maintenanceTimer=setInterval(async()=>{if(maintenanceActive)return;maintenanceActive=true;try{await providerBff.reap(100);await runtime.reapExpiredUpstream(100);}catch{}finally{maintenanceActive=false;}},60000);maintenanceTimer.unref();}
  verifyBrowserBearer=createBrowserBearerVerifier({authBase:config.authBase,publicKey:config.publicKey});
  if(config.syncEnabled)syncRuntime=createSyncPgRuntime({pool,cursorKey:config.syncKey,enabled:true});
  if(config.telegramEnabled)telegramRuntime=createTelegramLinkPgRuntime({pool,codec:config.telegramIssueCodec,enabled:true});
  if(config.privacySyncEnabled)privacySyncRuntime=createPrivacySyncRuntime({pool,enabled:true,exportEnabled:config.privacyExportEnabled,exportCursorKey:config.privacyExportKey});
  if(config.walletReadsEnabled)walletReadsRuntime=createWalletReadRuntime({pool,enabled:true});}
 const server=makeService(config,{runtime,verifyBrowserBearer,providerBff,syncRuntime,privacySyncRuntime,walletReadsRuntime,telegramRuntime});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(config.port,'127.0.0.1',resolve);});
 return{server,async close(){if(maintenanceTimer)clearInterval(maintenanceTimer);await new Promise(resolve=>server.close(resolve));if(pool)await pool.end();}};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){launch().then(({close})=>{process.once('SIGTERM',()=>close().finally(()=>process.exit(0)));process.once('SIGINT',()=>close().finally(()=>process.exit(0)));console.log('EvoAI account gateway listener started (readiness checked separately)');}).catch(()=>{console.error('EvoAI gateway configuration/startup unavailable');process.exitCode=1;});}
