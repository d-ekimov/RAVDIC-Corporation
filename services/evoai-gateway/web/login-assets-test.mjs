import assert from 'node:assert/strict';import {createLoginAssets} from './login-assets.mjs';
const opts={origin:'https://fixture.invalid',authUrl:'https://auth.fixture.invalid/auth/v1',publicKey:'sb_publishable_fixtureonly123'};
assert.throws(()=>createLoginAssets({...opts,publicKey:'sb_secret_fixtureonly123'}));
const disabled=createLoginAssets(opts);assert.equal((await disabled(new Request('https://fixture.invalid/evoai/login'))).status,503);
const ready=createLoginAssets({...opts,enabled:true});
const cfg=await ready(new Request('https://fixture.invalid/evoai/login/config'));assert.deepEqual((await cfg.json()).data,{authUrl:'https://auth.fixture.invalid',publicKey:opts.publicKey,callbackPath:'/evoai/login'});
for(const p of ['','/style.css','/app.js']){const r=await ready(new Request('https://fixture.invalid/evoai/login'+p));assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/script-src 'self'/);}
assert.equal((await ready(new Request('https://fixture.invalid/evoai/login/../../package.json'))).status,404);
assert.equal((await ready(new Request('https://fixture.invalid/evoai/login?code=fixture'))).status,200);
console.log('STATIC_BROWSER_LOGIN_ASSETS_CSP_PASS');
