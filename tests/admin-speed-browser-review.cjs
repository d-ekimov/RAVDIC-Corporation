'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const root=path.resolve(process.argv[2]||'.'),expect=process.argv[3]||'fixed';
const target='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333',keys=['ai_studio','evo_robotics','evoai','ravdic_games','ravdic_labs'];
// All requests are fabricated locally. No credentials; no provider or production network.
const sdk=`(()=>{
 const actor='11111111-1111-4111-8111-111111111111',target=${JSON.stringify(target)},other=${JSON.stringify(other)},keys=${JSON.stringify(keys)};
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));const calls=[];let active=false;
 window.fixtureCalls=calls;window.fixtureTargets=[];window.fixtureTimings={};
 window.RAVDICCloud={
  config:{productAccessEnabled:true,catalogEnabled:true,overviewEnabled:true},
  init:async()=>{},onAuthStateChange:async()=>{},
  getVerifiedUser:async()=>{await sleep(12);return{id:actor}},
  getAssuranceLevel:async()=>{await sleep(12);return{currentLevel:'aal2'}},
  getPermissions:async()=>{await sleep(12);return['users.read','roles.manage','products.access_manage','products.manage'].map(permission_key=>({permission_key}))},
  captureSessionBinding:async()=>({}),assertSessionBinding:async()=>({id:actor}),
  withVerifiedSession:async(_,operation)=>{if(active)throw Error('fixture concurrent binding');active=true;try{return await operation()}finally{active=false}},
  getClient:async()=>({rpc:async(name,params)=>{
   calls.push(name);
   if(name==='ravdic_get_users'){await sleep(170);return{data:[{user_id:target,display_name:'Fixture user A',assigned_roles:['user']},{user_id:other,display_name:'Fixture user B',assigned_roles:['user']}]}};
   if(name==='ravdic_admin_product_access_details'){const id=params.p_user_id;if(id!==target&&id!==other)throw Error('wrong target');window.fixtureTargets.push(id);await sleep(950);return{data:(id===target?keys:['evoai','ravdic_games']).map(k=>({product_key:k,product_name:(id===target?'Verified A ':'Verified B ')+k,product_status:'development',access_status:null,expires_at:null,updated_at:null}))}};
   throw Error('unexpected fixture RPC '+name);
  }})
 };
})();`;
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp'};
const server=http.createServer((req,res)=>{
 let file;try{const u=new URL(req.url,'http://127.0.0.1');
  if(u.pathname==='/fixture-sdk.js'){res.writeHead(200,{'Content-Type':mime['.js'],'Cache-Control':'no-store'});return res.end(sdk)}
  file=path.resolve(root,'.'+decodeURIComponent(u.pathname));
  if(!file.startsWith(root+path.sep))throw Error('path');
  let data=fs.readFileSync(file);
  if(u.pathname==='/admin/index.html'){data=String(data).replace(/\.\.\/shared\/ravdic-cloud\.js\?[^"']+/,'/fixture-sdk.js');if(!data.includes('/fixture-sdk.js'))throw Error('SDK fixture not substituted')}
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(data);
 }catch{res.writeHead(404);res.end()}
});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,timeout=10000){const limit=Date.now()+timeout;while(Date.now()<limit){const result=await fn();if(result)return result;await delay(15)}throw Error('fixture timeout')}
async function run(){
 assert.equal(typeof WebSocket,'function','Node runtime requires built-in WebSocket');
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const port=server.address().port,temp=fs.mkdtempSync(path.join(os.tmpdir(),'ravdic-admin-review-'));
 const dp=9222;let chromeErrors='';const chrome=spawn(process.env.CHROME_BIN||'google-chrome',['--headless=new','--no-sandbox','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps','--no-default-browser-check','--remote-debugging-port='+dp,'--remote-debugging-address=127.0.0.1','--disable-dev-shm-usage','--user-data-dir='+temp,'about:blank'],{stdio:['ignore','ignore','pipe']});chrome.stderr.on('data',d=>{chromeErrors=(chromeErrors+String(d)).slice(-3000)});chrome.on('error',e=>{chromeErrors+=String(e)});
 let ws;try{
 const page=await until(async()=>{try{const pages=await (await fetch('http://127.0.0.1:'+dp+'/json/list')).json();return pages.find(p=>p.type==='page')}catch{return null}},30000);
 ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});
 let seq=0;const waiting=new Map();ws.addEventListener('message',e=>{const x=JSON.parse(String(e.data)),p=waiting.get(x.id);if(p){waiting.delete(x.id);x.error?p.reject(Error(JSON.stringify(x.error))):p.resolve(x.result)}});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;waiting.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
 const evaluate=async(expression)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('browser JS '+JSON.stringify(r.exceptionDetails));return r.result.value};
 const wait=expression=>until(()=>evaluate(expression));
 const key=async(value,code=value,nativeCode=0)=>{for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:value,code,windowsVirtualKeyCode:nativeCode,nativeVirtualKeyCode:nativeCode})};
 await send('Page.enable');await send('Runtime.enable');
 await send('Page.navigate',{url:'http://127.0.0.1:'+port+'/admin/index.html#products'});
 const usersReady=`(()=>{const e=document.getElementById('product-target');return e&&!e.disabled&&[...e.options].some(o=>o.value===${JSON.stringify(target)})&&performance.now()})()`;
 const phases=[];
 async function cycle(name,userStart){
  const userEnd=await wait(usersReady);
  // Real keyboard selection, not assigning a value in JavaScript.
  await evaluate("document.getElementById('product-target').focus()");const chosenAt=await evaluate('performance.now()');await key('ArrowDown','ArrowDown',40);
  await wait(`document.getElementById('product-target')?.value===${JSON.stringify(target)}`);
  const choiceReady=await wait("(()=>{const e=document.getElementById('product-key');return e&&!e.disabled&&e.options.length>1&&performance.now()})()");
  assert.equal(await evaluate("document.getElementById('product-review').disabled&&document.getElementById('product-confirm').disabled&&document.getElementById('product-action').disabled"),true,'no mutation while pending');
  if(expect==='fixed')assert.equal(await evaluate("document.getElementById('overview-reload').disabled&&document.getElementById('catalog-reload').disabled"),true,'no concurrent overview/catalog requests while grant pending');
  await evaluate("document.getElementById('product-key').focus()");await key('ArrowDown','ArrowDown',40);
  await wait("document.getElementById('product-key')?.value==='ai_studio'");
  // Baseline also rerenders on the keyboard change; capture current DOM and refocus
  // specifically to reproduce the additional asynchronous response replacement.
  await evaluate("window.focusProbe=document.getElementById('product-key');focusProbe.focus();window.optionProbe=focusProbe.options[1]");
  assert.equal(await evaluate("document.activeElement===window.focusProbe"),true,'focus before delayed receipt');
  const freshEnd=await wait("(()=>{const a=document.getElementById('product-action');return a&&!a.disabled&&performance.now()})()");
  const final=await evaluate(`({sameNode:document.getElementById('product-key')===window.focusProbe,focus:document.activeElement===window.focusProbe,connected:window.focusProbe.isConnected,value:document.getElementById('product-key').value,sameOption:document.getElementById('product-key').options[1]===window.optionProbe,calls:window.fixtureCalls.slice()})`);
  assert.equal(final.value,'ai_studio','keyboard choice survives');
  assert.equal(await evaluate("document.getElementById('product-review').disabled&&document.getElementById('product-confirm').disabled"),true,'no mutation without reviewed parameters');
  phases.push({name,userListMs:Math.round(userEnd-userStart),tentativeChoiceMs:Math.round(choiceReady-chosenAt),verifiedDetailsMs:Math.round(freshEnd-chosenAt),...final});
  return final;
 }
 const cold=await cycle('cold navigation',0);
 // Warm reload uses the same fixed RPC latency and cache-control:no-store.
 await evaluate("document.getElementById('product-target').focus()");await key('Home','Home',36);
 await wait("document.getElementById('product-target')?.value===''");const warmStart=await evaluate("(()=>{const start=performance.now();document.getElementById('product-reload').click();return start})()");
 const warm=await cycle('warm same-session reload',warmStart);
 assert.deepEqual(warm.calls,['ravdic_get_users','ravdic_admin_product_access_details','ravdic_get_users','ravdic_admin_product_access_details']);
 console.log('ADMIN_CHROME_MOCKED_TIMINGS',JSON.stringify({delayMs:{identity:12,assurance:12,permissions:12,usersRpc:170,detailsRpc:950},phases}));
 if(expect==='baseline-loss'){
  assert.equal(cold.sameNode,false);assert.equal(cold.focus,false);assert.equal(cold.connected,false);
  assert.equal(warm.sameNode,false);assert.equal(warm.focus,false);assert.equal(warm.connected,false);
  console.log('ADMIN_CHROME_FOCUS_LOSS_REPRODUCED');
 }else{
  for(const phase of [cold,warm]){assert.equal(phase.sameNode,true);assert.equal(phase.focus,true);assert.equal(phase.connected,true);assert.equal(phase.sameOption,true)}
  console.log('ADMIN_CHROME_FOCUS_AND_KEYBOARD_PRESERVED_PASS');
  // Select A then B while A's request is in flight. B's real response omits the tentative choice.
  await evaluate("document.getElementById('product-target').focus()");await key('Home','Home',36);await wait("document.getElementById('product-target')?.value===''");
  await evaluate("document.getElementById('product-target').focus()");await key('ArrowDown','ArrowDown',40);
  await wait(`window.fixtureTargets?.length===3&&document.getElementById('product-target')?.value===${JSON.stringify(target)}`);
  await evaluate("document.getElementById('product-target').focus()");await key('ArrowDown','ArrowDown',40);
  await wait(`document.getElementById('product-target')?.value===${JSON.stringify(other)}`);
  assert.equal(await evaluate('window.fixtureTargets.length'),3,'B waits for A, never opens a second binding');
  await evaluate("document.getElementById('product-key').focus()");await key('ArrowDown','ArrowDown',40);await wait("document.getElementById('product-key')?.value==='ai_studio'");
  await evaluate("window.raceProbe=document.getElementById('product-key');window.raceProbe.focus()");
  await wait("window.fixtureTargets.length===4");
  assert.equal(await evaluate("document.getElementById('product-action').disabled&&document.getElementById('product-review').disabled&&document.getElementById('product-confirm').disabled"),true,'stale A never unlocks B');
  assert.equal(await evaluate("[...document.getElementById('product-key').options].some(o=>o.textContent.includes('Verified A'))"),false);
  await wait("(()=>{const e=document.getElementById('product-key');return [...e.options].some(o=>o.textContent.includes('Verified B'))})()");
  const race=await evaluate(`({sameNode:document.getElementById('product-key')===window.raceProbe,focus:document.activeElement===window.raceProbe,value:document.getElementById('product-key').value,keys:[...document.getElementById('product-key').options].map(o=>o.value),blocked:document.getElementById('product-review').disabled&&document.getElementById('product-confirm').disabled&&document.getElementById('product-action').disabled,targets:window.fixtureTargets.slice()})`);
  assert.equal(race.sameNode,true);assert.equal(race.focus,true);assert.equal(race.value,'');assert.deepEqual(race.keys,['','evoai','ravdic_games']);assert.equal(race.blocked,true);
  assert.deepEqual(race.targets,[target,target,target,other]);
  await key('ArrowDown','ArrowDown',40);await wait("document.getElementById('product-key')?.value==='evoai'&&!document.getElementById('product-action').disabled");
  assert.equal(await evaluate("document.getElementById('product-review').disabled&&document.getElementById('product-confirm').disabled"),true);
  assert.deepEqual(await evaluate('window.fixtureCalls'),['ravdic_get_users','ravdic_admin_product_access_details','ravdic_get_users','ravdic_admin_product_access_details','ravdic_admin_product_access_details','ravdic_admin_product_access_details']);
  console.log('ADMIN_CHROME_LATEST_TARGET_AND_PREVIEW_MISMATCH_PASS',JSON.stringify(race));
 }
 }catch(e){if(!ws)console.error('Chrome startup diagnostics',chromeErrors);throw e;}finally{ws?.close();chrome.kill();server.close();await delay(200);try{fs.rmSync(temp,{recursive:true,force:true})}catch{}}
}
run().catch(err=>{server.close();console.error(err);process.exitCode=1});
