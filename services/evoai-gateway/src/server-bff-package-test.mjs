import assert from 'node:assert/strict';
import {request} from 'node:http';
import {randomBytes} from 'node:crypto';
import {makeService,loadGatewayConfig} from './server.mjs';
const gen=()=>randomBytes(32).toString('base64url'),origin='https://gateway.fixture.invalid',authBase='https://auth.fixture.invalid/auth/v1',flow={nonce:gen(),csrf:gen()},proxyToken=gen(),cookie='__Host-ravdic-flow='+flow.nonce+'; __Host-ravdic-csrf='+flow.csrf;
const config={enabled:true,origin,authBase,publicKey:'sb_publishable_fixture_only',loginPath:'/evoai/login',methods:['site'],proxyToken,rateKey:randomBytes(32),serveLoginAssets:true,bffEnabled:true};
let startCalls=0,oldConsentCalls=0;
const runtime={backend:{health:async()=>({status:200,data:{available:true}})},takeRate:async()=>true,beginBrowser:async()=>flow,browserContext:async()=>({method:'site',expiresAt:Date.now()+60000}),finishBrowser:async()=>{oldConsentCalls++;return null;}};
const providerBff={start:async()=>{startCalls++;const u=new URL(authBase+'/authorize');u.searchParams.set('provider','google');u.searchParams.set('redirect_to',origin+'/evoai/auth/callback');u.searchParams.set('code_challenge',gen());u.searchParams.set('code_challenge_method','s256');u.searchParams.set('prompt','select_account');return {authorizationUrl:u.toString()};},callback:async()=>true,status:async()=>({state:'ready',accountHint:'f***@example.test',factors:[]}),challenge:async()=>true,mfa:async()=>true,approve:async()=>({state:'authorized',redirectUri:'http://127.0.0.1:49157/callback',callbackState:gen(),code:gen()}),deny:async()=>true};
let server=makeService(config,{runtime,verifyBrowserBearer:async()=>null,providerBff});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
function req(method,path,body,cookies=cookie){return new Promise((resolve,reject)=>{const bytes=body===undefined?null:Buffer.from(JSON.stringify(body));const headers={host:new URL(origin).host,'x-ravdic-proxy-token':proxyToken,'x-ravdic-client-ip':'127.0.0.1',cookie:cookies,...(bytes?{origin,'content-type':'application/json','content-length':bytes.length}:{})};
const q=request({hostname:'127.0.0.1',port:server.address().port,path,method,headers},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>resolve({status:res.statusCode,text:Buffer.concat(parts).toString(),headers:res.headers}));});q.setTimeout(5000,()=>q.destroy(Error('timeout')));q.on('error',reject);q.end(bytes??undefined);});}
try{
 assert.equal(loadGatewayConfig({EVOAI_GATEWAY_ENABLED:'false'}).enabled,false);
 const html=await req('GET','/evoai/login');assert.equal(html.status,200);assert.ok(html.text.includes('Единый аккаунт'));assert.match(html.headers['content-security-policy'],/connect-src 'self';/);assert.ok(!html.text.includes('supabase'));
 const js=await req('GET','/evoai/login/app.js');assert.equal(js.status,200);assert.ok(!/localStorage|sessionStorage|access_token|refresh_token|supabase-js|sb_publishable/.test(js.text));assert.equal((await req('GET','/evoai/login/config')).status,404);
 assert.equal((await req('GET','/evoai/consent/context')).status,200);
 assert.equal((await req('POST','/evoai/auth/start',{csrf:gen()})).status,403);assert.equal(startCalls,0);
 const start=await req('POST','/evoai/auth/start',{csrf:flow.csrf});assert.equal(start.status,200);assert.equal(startCalls,1);const data=JSON.parse(start.text).data;assert.deepEqual(Object.keys(data),['authorizationUrl']);
 const status=await req('GET','/evoai/auth/status');assert.equal(status.status,200);
 assert.equal((await req('POST','/evoai/consent',{csrf:flow.csrf,decision:'approve'})).status,503);assert.equal(oldConsentCalls,0);
 const consent=await req('POST','/evoai/auth/consent',{csrf:flow.csrf,decision:'approve'});assert.equal(consent.status,200);assert.equal(consent.headers['set-cookie'].length,2);assert.ok(JSON.parse(consent.text).data.redirectUri.startsWith('http://127.0.0.1:49157/callback?'));

 assert.equal((await req('GET','/evoai/login/password-config')).status,404);
 assert.equal((await req('POST','/evoai/auth/password',{csrf:flow.csrf,email:'fixture@example.invalid',password:'Fixture-pass',captchaToken:'fixture'})).status,404);
 await new Promise(resolve=>server.close(resolve));
 let passwordCalls=0,rateLimit=null;
 runtime.takeRate=async(_bucket,limit)=>{rateLimit=limit;return true;};
 providerBff.password=async(c,credentials)=>{passwordCalls++;assert.deepEqual(c,flow);assert.deepEqual(credentials,{email:'fixture@example.invalid',password:'Fixture-pass',captchaToken:'fixture'});return true;};
 server=makeService({...config,passwordEnabled:true,passwordSiteKey:'0xFixtureKey123456789'},{runtime,verifyBrowserBearer:async()=>null,providerBff});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const ph=await req('GET','/evoai/login');assert.equal(ph.status,200);assert.ok(ph.text.includes('password-panel'));const csp=ph.headers['content-security-policy'];assert.match(csp,/script-src 'self' https:\/\/challenges\.cloudflare\.com;/);assert.match(csp,/frame-src https:\/\/challenges\.cloudflare\.com;/);
 const cfg=await req('GET','/evoai/login/password-config');assert.equal(cfg.status,200);assert.deepEqual(JSON.parse(cfg.text).data,{siteKey:'0xFixtureKey123456789'});
 const credentials={csrf:flow.csrf,email:'fixture@example.invalid',password:'Fixture-pass',captchaToken:'fixture'};
 assert.equal((await req('POST','/evoai/auth/password',{...credentials,csrf:gen()})).status,403);assert.equal(passwordCalls,0);
 assert.equal((await req('POST','/evoai/auth/password',{...credentials,captchaToken:''})).status,400);assert.equal(passwordCalls,0);
 const accepted=await req('POST','/evoai/auth/password',credentials);assert.equal(accepted.status,200);assert.deepEqual(JSON.parse(accepted.text).data,{accepted:true});assert.equal(passwordCalls,1);assert.equal(rateLimit,5);
 assert.equal((await req('POST','/evoai/consent',{csrf:flow.csrf,decision:'approve'})).status,503);
 console.log('PASSWORD_BFF_DEFAULT_OFF_HTTP_CSRF_CAPTCHA_RATE_CSP=PASS');
 console.log('BFF_PACKAGE_ROUTING_CSP_NO_BROWSER_TOKENS=PASS;OLD_BEARER_CONSENT_DISABLED');
}finally{await new Promise(resolve=>server.close(resolve));}
