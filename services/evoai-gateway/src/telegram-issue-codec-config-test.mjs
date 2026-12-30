// Local synthetic credential + cryptographic acceptance; no real providers or external calls.
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,unlinkSync,symlinkSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {loadGatewayConfig,launch} from './server.mjs';
import {createTelegramLinkIssueCodec,telegramProofMac} from './telegram-link-issue-codec.mjs';
const dir=realpathSync(mkdtempSync(join(tmpdir(),'evoai-telegram-config-fixture-')));chmodSync(dir,0o700);
const put=(name,data)=>{const p=join(dir,name);writeFileSync(p,data,{mode:0o600});chmodSync(p,0o600);return p;};
const key=()=>randomBytes(32),b64=b=>b.toString('base64');
const accountKey=key(),rateKey=key(),syncKey=key(),exportKey=key(),issue1=key(),issue2=key(),digestKey=key(),proofKey=key();
const ring=put('telegram-issue-keyring.json',JSON.stringify({v1:b64(issue1),v2:b64(issue2)})),digestFile=put('telegram-request-digest-key',b64(digestKey)),proofFile=put('telegram-proof-key',b64(proofKey));
const env={
 EVOAI_GATEWAY_ENABLED:'true',EVOAI_LOGIN_READY:'true',EVOAI_PUBLIC_ORIGIN:'https://gateway.fixture.invalid',EVOAI_AUTH_BASE:'https://auth.fixture.invalid/auth/v1',
 EVOAI_DB_URL_FILE:put('db-url','postgresql://ravdic_evoai_gateway_login:fictional-only@db.fixture.invalid/postgres'),
 EVOAI_KEYRING_FILE:put('account-keyring',JSON.stringify({local:b64(accountKey)})),EVOAI_ACTIVE_KEY_VERSION:'local',
 EVOAI_PROXY_TOKEN_FILE:put('proxy-marker',randomBytes(40).toString('hex')),EVOAI_RATE_HMAC_FILE:put('rate-key',b64(rateKey)),EVOAI_PUBLISHABLE_KEY_FILE:put('publishable','sb_publishable_fictional_demo'),
 EVOAI_LOGIN_PATH:'/evoai/login',EVOAI_LOGIN_METHODS:'site',EVOAI_SERVE_LOGIN_ASSETS:'true',EVOAI_BFF_ENABLED:'true',EVOAI_BFF_APPROVED:'true',EVOAI_BFF_PASSWORD_ENABLED:'true',EVOAI_BFF_PASSWORD_APPROVED:'true',EVOAI_BFF_PASSWORD_SITE_KEY:'0xFixtureOnly1234',
 EVOAI_AUTHORITY_ID:'00000000-0000-4000-8000-000000000001',EVOAI_ACCESS_TTL_MS:'600000',EVOAI_REFRESH_TTL_MS:'86400000',
 EVOAI_SYNC_ENABLED:'true',EVOAI_SYNC_APPROVED:'true',EVOAI_SYNC_CURSOR_KEY_FILE:put('sync-cursor',b64(syncKey)),
 EVOAI_PRIVACY_SYNC_ENABLED:'true',EVOAI_PRIVACY_SYNC_APPROVED:'true',EVOAI_PRIVACY_EXPORT_ENABLED:'true',EVOAI_PRIVACY_EXPORT_APPROVED:'true',EVOAI_PRIVACY_EXPORT_CURSOR_KEY_FILE:put('export-cursor',b64(exportKey)),
 EVOAI_TELEGRAM_ENABLED:'true',EVOAI_TELEGRAM_APPROVED:'true',EVOAI_TELEGRAM_ACTIVE_ISSUE_KEY_VERSION:'v1',
 CREDENTIALS_DIRECTORY:dir,EVOAI_TELEGRAM_ISSUE_KEYRING_FILE:ring,EVOAI_TELEGRAM_REQUEST_DIGEST_KEY_FILE:digestFile,EVOAI_TELEGRAM_PROOF_KEY_FILE:proofFile
};
let app;
try{
 assert.equal(loadGatewayConfig({EVOAI_GATEWAY_ENABLED:'false',EVOAI_TELEGRAM_ENABLED:'true',EVOAI_TELEGRAM_ISSUE_KEYRING_FILE:'/missing'}).enabled,false);
 const off=loadGatewayConfig({...env,EVOAI_TELEGRAM_ENABLED:'false',EVOAI_TELEGRAM_APPROVED:'false',EVOAI_TELEGRAM_ISSUE_KEYRING_FILE:'/missing'});assert.equal(off.telegramEnabled,false);assert.equal(off.telegramIssueCodec,undefined);assert.equal(off.syncEnabled,true);assert.equal(off.passwordEnabled,true);
 assert.throws(()=>loadGatewayConfig({...env,EVOAI_TELEGRAM_APPROVED:'false'}),/Explicit Telegram pilot approval/);
 assert.throws(()=>loadGatewayConfig({...env,EVOAI_TELEGRAM_PROOF_KEY_FILE:join(dir,'rate-key')}),/Fixed Telegram credential path/);
 chmodSync(proofFile,0o644);assert.throws(()=>loadGatewayConfig(env),/Protected Telegram credential file/);chmodSync(proofFile,0o600);
 const alias=put('alias-key',b64(proofKey));unlinkSync(proofFile);symlinkSync(alias,proofFile);assert.throws(()=>loadGatewayConfig(env),/Fixed Telegram credential path/);unlinkSync(proofFile);put('telegram-proof-key',b64(proofKey));
 chmodSync(dir,0o755);assert.throws(()=>loadGatewayConfig(env),/Protected Telegram credential directory/);chmodSync(dir,0o700);
 for(const reused of [issue1,digestKey,accountKey,rateKey,syncKey,exportKey]){put('telegram-proof-key',b64(reused));assert.throws(()=>loadGatewayConfig(env),/Telegram keys must be independent/);}
 put('telegram-proof-key',b64(proofKey));
 put('telegram-issue-keyring.json',JSON.stringify({v1:b64(issue1),v2:b64(issue1)}));assert.throws(()=>loadGatewayConfig(env),/Telegram keys must be independent/);
 put('telegram-issue-keyring.json','{"v1":"'+b64(issue1)+'","v1":"'+b64(issue2)+'"}');assert.throws(()=>loadGatewayConfig(env),/Invalid Telegram issue keyring/);
 put('telegram-issue-keyring.json',JSON.stringify({v1:b64(issue1),v2:b64(issue2)}));
 assert.throws(()=>loadGatewayConfig({...env,EVOAI_TELEGRAM_ACTIVE_ISSUE_KEY_VERSION:'missing'}),/Invalid Telegram issue settings/);
 const enabled=loadGatewayConfig(env);assert.equal(enabled.telegramApproved,true);assert.equal(enabled.telegramEnabled,true);
 const codec=enabled.telegramIssueCodec,rotated=loadGatewayConfig({...env,EVOAI_TELEGRAM_ACTIVE_ISSUE_KEY_VERSION:'v2'}).telegramIssueCodec;
 const attempt='12345678-1234-4abc-9234-567890abcdef',sessionId='11111111-2222-4333-8444-555555555555',idempotencyKey='fixture-request-1234';
 const requestDigest=codec.requestDigest(idempotencyKey),input={attempt,sessionId,requestDigest,keyVersion:'v1'};
 const first=codec.derive(input);assert.deepEqual(codec.derive(input),first);assert.deepEqual(rotated.requestDigest(idempotencyKey),requestDigest);assert.deepEqual(rotated.derive(input),first);
 assert.notEqual(rotated.derive({...input,keyVersion:'v2'}).link,first.link);assert.notEqual(codec.derive({...input,attempt:'22345678-1234-4abc-9234-567890abcdef'}).link,first.link);assert.notEqual(codec.derive({...input,sessionId:'21111111-2222-4333-8444-555555555555'}).link,first.link);assert.notEqual(codec.derive({...input,requestDigest:codec.requestDigest('fixture-another-key')}).link,first.link);
 assert.match(first.link,/^[A-Za-z0-9_-]{43}$/);assert.match(first.code,/^[0-9]{6}$/);assert.equal(first.linkHash.length,32);assert.equal(first.codeMac.length,32);
 assert.throws(()=>codec.requestDigest('bad key'),/Invalid Telegram request identity/);assert.throws(()=>codec.derive({...input,keyVersion:'missing'}),/Unknown or invalid Telegram issue identity/);
 const vectorToken=Buffer.from(Array.from({length:32},(_,i)=>i)).toString('base64url'),vectorKey=Buffer.from(Array.from({length:32},(_,i)=>31-i)),vectorHash=createHash('sha256').update(vectorToken,'ascii').digest();
 assert.equal(telegramProofMac({proofKey:vectorKey,attempt,linkHash:vectorHash,code:'042137'}).toString('hex'),'b095fe1812f3297fdd74c2a25a67ececebff38e73e2dc712fea71e533044b10a');
 // Real launch path only, fictional DB/auth endpoints and no network request except loopback health.
 const probe=createServer();await new Promise((ok,fail)=>{probe.once('error',fail);probe.listen(0,'127.0.0.1',ok)});const port=String(probe.address().port);await new Promise(ok=>probe.close(ok));
 app=await launch({...env,EVOAI_GATEWAY_PORT:port});const health=await fetch('http://127.0.0.1:'+port+'/healthz');assert.equal(health.status,200);assert.deepEqual(await health.json(),{running:true,enabled:true});
 console.log('TELEGRAM_PROTECTED_CONFIG_CODEC_REAL_LAUNCH=PASS;DEFAULT_OFF;APPROVAL;FIXED_PATHS;MODE;NO_SYMLINK;STRICT_RING;INDEPENDENT_KEYS;V2_VECTOR;KEY_VERSION_REPLAY');
}finally{if(app)await app.close();rmSync(dir,{recursive:true,force:true});}
