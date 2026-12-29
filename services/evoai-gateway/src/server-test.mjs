import assert from 'node:assert/strict';import {makeService,loadGatewayConfig} from './server.mjs';
const disabled=loadGatewayConfig({EVOAI_GATEWAY_PORT:'8787'});assert.equal(disabled.enabled,false);
assert.throws(()=>loadGatewayConfig({EVOAI_GATEWAY_ENABLED:'true',EVOAI_GATEWAY_PORT:'8787'}));
const s=makeService(disabled);await new Promise(r=>s.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+s.address().port;
try{const h=await fetch(base+'/healthz');assert.equal(h.status,200);assert.deepEqual(await h.json(),{running:true,enabled:false});
assert.equal((await fetch(base+'/v1/health',{headers:{'X-Ravdic-Version':'1'}})).status,503);
assert.equal((await fetch(base+'/authorize',{redirect:'manual'})).status,503);
}finally{await new Promise(r=>s.close(r));}
console.log('DEPLOYABLE_GATEWAY_DISABLED_STARTUP_PASS');
