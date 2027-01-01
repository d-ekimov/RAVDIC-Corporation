// Execute the actual served browser entrypoint in a deterministic DOM/fetch fixture.
// No real browser traffic, provider, CAPTCHA, auth values or credentials.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../web/bff-app.mjs',import.meta.url),'utf8');
const sentinel='FIXTURE_MUST_NEVER_APPEAR_IN_DIAGNOSTIC',csrf='C'.repeat(43),code='A'.repeat(43),state='B'.repeat(43);
const ok=data=>({status:200,data}),http=status=>({status}),fault=name=>({fault:name}),broken=()=>({status:200,broken:true}),context=ok({method:'site',csrf});
const paths={context:'/evoai/consent/context',status:'/evoai/auth/status',config:'/evoai/login/password-config',start:'/evoai/auth/start',password:'/evoai/auth/password',challenge:'/evoai/auth/mfa/challenge',verify:'/evoai/auth/mfa/verify',consent:'/evoai/auth/consent'};
const ready=ok({state:'ready',accountHint:'fixture only'}),mfa=ok({state:'mfa',factors:[{id:'fixture-factor'}]}),challenge=ok({state:'challenge'}),config=ok({siteKey:'0xFixtureKey123456789'});
function fixture(entries){
 const ids=['status','password','password-submit','captcha','captcha-status','email','otp','factor','account','password-panel','start','factor-panel','otp-panel','consent','retry','deny','challenge','approve'];
 class Element{constructor(id){this.id=id;this.hidden=true;this.disabled=false;this.value='';this.textContent='';this.options=[];this.handlers={};}
  addEventListener(type,fn){this.handlers[type]=fn;}
  replaceChildren(){this.options=[];}
  append(o){this.options.push(o);if(this.options.length===1)this.value=o.value;}
  trigger(type){assert.equal(typeof this.handlers[type],'function');return this.handlers[type]({preventDefault(){}});}
 }
 const elements=Object.fromEntries(ids.map(id=>[id,new Element(id)])),calls=[],navigations=[],scripts=[],q=entries.slice();let captcha=null;
 const document={getElementById:id=>{assert.ok(elements[id],id);return elements[id];},querySelectorAll:()=>['password-submit','start','challenge','approve','retry','deny'].map(id=>elements[id]),createElement:tag=>new Element(tag),head:{append:x=>scripts.push(x)}};
 const simulatedSignal={timeout(ms){return {timeoutMs:ms,aborted:false};}};
 const fetch=async(path,options)=>{assert.equal(options.signal.timeoutMs,path===paths.password?40000:12000,'exact timeout by route');calls.push({path,method:options.method??'GET',timeoutMs:options.signal.timeoutMs});assert.equal(options.credentials,'same-origin');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');const step=q.shift();assert.ok(step,'Unexpected fetch');assert.equal(path,step[0]);const data=step[1];if(data.elapsedMs!==undefined){await new Promise(r=>setImmediate(r));if(data.elapsedMs>=options.signal.timeoutMs){options.signal.aborted=true;const e=new Error(sentinel);e.name='TimeoutError';throw e;}}if(data.fault){const e=new Error(sentinel);e.name=data.fault;throw e;}return{status:data.status,ok:data.status>=200&&data.status<300,json:async()=>{if(data.broken)throw Error(sentinel);return {version:1,data:data.data};}};};
 const sandbox=vm.createContext({document,window:{turnstile:{render(_el,options){captcha=options;return 0;}}},fetch,URL,AbortSignal:simulatedSignal,location:{assign:u=>navigations.push(u)}});
 vm.runInContext(source,sandbox,{filename:'actual-bff-app.mjs'});
 const idle=async()=>{for(let i=0;i<100;i++){await new Promise(r=>setImmediate(r));if(!vm.runInContext('busy',sandbox))return;}throw Error('browser fixture did not settle');};
 const trigger=async(id,type='click')=>{elements[id].trigger(type);await idle();};
 const checkError=(expected)=>{assert.match(elements.status.textContent,new RegExp(expected));assert.ok(!elements.status.textContent.includes(sentinel));assert.equal(elements.password.value,'');assert.equal(elements.otp.value,'');assert.equal(elements['password-submit'].disabled,true);assert.equal(navigations.length,0);assert.ok(['password-panel','start','factor-panel','otp-panel','consent','retry','deny'].every(id=>elements[id].hidden));};
 const done=()=>assert.equal(q.length,0,'unused fixture response');
 return {elements,calls,navigations,scripts,idle,trigger,checkError,done,captcha:()=>captcha};
}
let cases=0;
async function expectInitial(entries,diagnostic){const f=fixture(entries);await f.idle();f.checkError(diagnostic);f.done();cases++;}
for(const status of [401,403,429,503])await expectInitial([[paths.context,http(status)]],'BFF-CONTEXT-HTTP-'+status);
await expectInitial([[paths.context,fault('TimeoutError')]],'BFF-CONTEXT-TIMEOUT');
await expectInitial([[paths.context,fault('TypeError')]],'BFF-CONTEXT-NETWORK');
await expectInitial([[paths.context,broken()]],'BFF-CONTEXT-INVALID_RESPONSE');
await expectInitial([[paths.context,ok({method:'wrong',csrf:sentinel})]],'BFF-CONTEXT-INVALID_RESPONSE');
await expectInitial([[paths.context,context],[paths.status,http(429)]],'BFF-STATUS-HTTP-429');
await expectInitial([[paths.context,context],[paths.status,ok({state:'mfa',factors:[]})]],'BFF-STATUS-INVALID_RESPONSE');
await expectInitial([[paths.context,context],[paths.status,ok({state:sentinel})]],'BFF-STATUS-INVALID_RESPONSE');
for(const [response,expected] of [[http(503),'BFF-PASSWORD_CONFIG-HTTP-503'],[ok({siteKey:sentinel}),'BFF-PASSWORD_CONFIG-INVALID_RESPONSE']]){
 const f=fixture([[paths.context,context],[paths.status,http(403)],[paths.config,response]]);await f.idle();assert.match(f.elements.status.textContent,new RegExp(expected));assert.equal(f.elements.start.hidden,false);assert.equal(f.elements['password-panel'].hidden,true);assert.ok(!f.elements.status.textContent.includes(sentinel));f.done();cases++;
}
{
 const f=fixture([[paths.context,context],[paths.status,http(403)],[paths.config,http(404)],[paths.start,http(403)]]);await f.idle();assert.equal(f.elements.status.textContent,'Войдите в аккаунт RAVDIC через Google.');await f.trigger('start');f.checkError('BFF-GOOGLE_START-HTTP-403');f.done();cases++;
}
{
 const f=fixture([[paths.context,context],[paths.status,http(403)],[paths.config,http(404)],[paths.start,ok({authorizationUrl:'https://fixture.invalid/'+sentinel})]]);await f.idle();await f.trigger('start');f.checkError('BFF-GOOGLE_START-INVALID_REDIRECT');f.done();cases++;
}
for(const status of [403,429]){
 const f=fixture([[paths.context,context],[paths.status,http(403)],[paths.config,config],[paths.password,http(status)]]);await f.idle();assert.equal(f.elements['password-submit'].disabled,true);f.elements.password.value=sentinel;await f.trigger('password-panel','submit');assert.equal(f.calls.length,3,'CAPTCHA bypass');f.captcha().callback(sentinel);assert.equal(f.elements['password-submit'].disabled,false);await f.trigger('password-panel','submit');f.checkError('BFF-PASSWORD-HTTP-'+status);f.done();cases++;
}
{
 const f=fixture([[paths.context,context],[paths.status,http(403)],[paths.config,config]]);await f.idle();f.captcha().callback(sentinel);f.captcha()['expired-callback']();assert.match(f.elements['captcha-status'].textContent,/BFF-CAPTCHA-EXPIRED/);assert.equal(f.elements['password-submit'].disabled,true);f.captcha()['error-callback']();assert.match(f.elements['captcha-status'].textContent,/BFF-CAPTCHA-UNAVAILABLE/);assert.equal(f.calls.length,3);f.done();cases++;
}
{
 const f=fixture([[paths.context,context],[paths.status,mfa],[paths.challenge,http(503)]]);await f.idle();await f.trigger('challenge');f.checkError('BFF-MFA_CHALLENGE-HTTP-503');f.done();cases++;
}
{
 const f=fixture([[paths.context,context],[paths.status,challenge],[paths.verify,http(403)]]);await f.idle();f.elements.otp.value='000123';await f.trigger('otp-panel','submit');f.checkError('BFF-MFA_VERIFY-HTTP-403');f.done();cases++;
}
for(const [response,diagnostic] of [[http(403),'BFF-CONSENT-HTTP-403'],[fault('TimeoutError'),'BFF-CONSENT-TIMEOUT'],[broken(),'BFF-CONSENT-INVALID_RESPONSE'],[ok({redirectUri:'http://127.0.0.1:49157/callback?code='+sentinel}),'BFF-CONSENT-INVALID_REDIRECT']]){
 const f=fixture([[paths.context,context],[paths.status,ready],[paths.consent,response]]);await f.idle();await f.trigger('approve');f.checkError(diagnostic);f.done();cases++;
}
{
 const f=fixture([[paths.context,context],[paths.status,ready],[paths.consent,http(503)]]);await f.idle();await f.trigger('deny');f.checkError('BFF-CANCEL-HTTP-503');f.done();cases++;
}
{
 const target='http://127.0.0.1:49157/callback?code='+code+'&state='+state;
 const f=fixture([[paths.context,context],[paths.status,http(403)],[paths.config,config],[paths.password,ok({accepted:true})],[paths.status,mfa],[paths.challenge,ok({accepted:true})],[paths.status,challenge],[paths.verify,ok({accepted:true})],[paths.status,ready],[paths.consent,ok({redirectUri:target})]]);
 await f.idle();f.captcha().callback(sentinel);f.elements.password.value=sentinel;await f.trigger('password-panel','submit');assert.equal(f.elements['factor-panel'].hidden,false);await f.trigger('challenge');assert.equal(f.elements['otp-panel'].hidden,false);f.elements.otp.value='000123';await f.trigger('otp-panel','submit');assert.equal(f.elements.consent.hidden,false);await f.trigger('approve');assert.deepEqual(f.navigations,[target]);assert.match(f.elements.status.textContent,/Вход подтверждён/);assert.equal(f.calls.length,10);f.done();cases++;
}
{
 const target='https://auth.fixture.invalid/auth/v1/authorize?provider=google';
 const f=fixture([[paths.context,context],[paths.status,http(403)],[paths.config,http(404)],[paths.start,ok({authorizationUrl:target})]]);await f.idle();await f.trigger('start');assert.deepEqual(f.navigations,[target]);f.done();cases++;
}
{
 const f=fixture([[paths.context,context],[paths.status,ready],[paths.consent,ok({accepted:true})]]);await f.idle();await f.trigger('deny');assert.match(f.elements.status.textContent,/Вход отменён/);assert.equal(f.navigations.length,0);f.done();cases++;
}
// Virtual-clock fetch fixture exercises the actual entrypoint's exact timeout
// argument, not an actual 40-second network. It simulates elapsed handler time
// against the signal and preserves the existing no-retry/busy/token guards.
for(const elapsedMs of [13000,39000,41000]){
 const delayed={...ok({accepted:true}),elapsedMs},entries=[[paths.context,context],[paths.status,http(403)],[paths.config,config],[paths.password,delayed]];
 if(elapsedMs<40000)entries.push([paths.status,ready]);
 const f=fixture(entries);await f.idle();f.captcha().callback(sentinel);f.elements.password.value=sentinel;
 f.elements['password-panel'].trigger('submit');
 assert.match(f.elements.status.textContent,/до 40 секунд/);assert.equal(f.elements['password-submit'].disabled,true);
 f.elements['password-panel'].trigger('submit'); // attempted double click before delayed response
 await f.idle();assert.equal(f.calls.filter(x=>x.path===paths.password).length,1);assert.equal(f.calls.find(x=>x.path===paths.password).timeoutMs,40000);
 if(elapsedMs<40000){assert.equal(f.elements.consent.hidden,false);assert.equal(f.calls.filter(x=>x.path===paths.status).length,2);}
 else{f.checkError('BFF-PASSWORD-TIMEOUT');assert.equal(f.calls.filter(x=>x.path===paths.status).length,1);}
 assert.equal(f.navigations.length,0);f.done();cases++;
}
{
 const f=fixture([[paths.context,{...context,elapsedMs:13000}]]);await f.idle();f.checkError('BFF-CONTEXT-TIMEOUT');assert.equal(f.calls[0].timeoutMs,12000);f.done();cases++;
}
console.log('BFF_PASSWORD_WAIT_VIRTUAL=PASS;PASSWORD_40000;OTHER_12000;13S_39S_ACCEPTED;41S_TIMEOUT_ONCE;DOUBLE_SUBMIT_DENIED;NO_EXTRA_REQUESTS;VIRTUAL_CLOCK_ONLY');
assert.ok(!/console\.|localStorage|sessionStorage|document\.cookie/.test(source));
console.log('BFF_BROWSER_ENTRY_DIAGNOSTICS=PASS;CASES='+cases+';STATUS_STEP;HTTP_TIMEOUT_NETWORK_RESPONSE_REDIRECT;NO_RAW_ERROR_DATA;CAPTCHA_UNCHANGED;SUCCESS_CALLBACK;NO_EXTRA_REQUESTS');
