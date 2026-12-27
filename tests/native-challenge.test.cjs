const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const root='auth/native-challenge/';
const script=fs.readFileSync(root+'challenge.js','utf8');
const html=fs.readFileSync(root+'index.html','utf8');
const exact='https://d-ekimov.github.io/RAVDIC-Corporation/auth/native-challenge/';
const nonce='a'.repeat(64);
function harness({href=exact,frame=false,withBridge=true}={}) {
  let now=0,timer,opts,loads=0,rendered=0,removed=0;
  let status={textContent:''},box={clientWidth:320},scriptTag,hide;
  const messages=[];
  const bridge={postMessage:s=>messages.push(JSON.parse(s)),onmessage:null};
  const window={top:null,addEventListener:(name,fn)=>{if(name==='pagehide')hide=fn;},
    turnstile:{ready:fn=>fn(),render:(node,options)=>{rendered++;opts=options;return 7;},
      remove:id=>{assert.equal(id,7);removed++;}}};
  window.top=frame?{}:window;
  if(withBridge)window.RavdicCaptcha=bridge;
  const document={getElementById:id=>id==='status'?status:box,createElement:()=>({}),
    head:{append:tag=>{loads++;scriptTag=tag;}}};
  const context={window,location:{href},document,performance:{now:()=>now},
    setTimeout:fn=>{timer=fn;return 1},clearTimeout:()=>{timer=null}};
  vm.runInNewContext(script,context);
  return {messages,bridge,window,status,begin:(body={v:1,kind:'begin',nonce})=>
      bridge.onmessage?.({data:JSON.stringify(body)}),
    load:()=>scriptTag?.onload(),error:()=>scriptTag?.onerror(),hide:()=>hide?.(),
    expire:()=>{now=120000;timer?.()},advance:ms=>{now=ms},
    opts:()=>opts,loads:()=>loads,rendered:()=>rendered,removed:()=>removed};
}
test('only exact main page with native channel starts',()=>{
  for(const args of [{href:exact+'?token=not-real'},{href:exact+'#x'},
    {href:exact.replace('.github.io','.example.org')},{frame:true},{withBridge:false}]){
    const h=harness(args);assert.deepEqual(h.messages,[]);assert.equal(h.loads(),0);
  }
  const h=harness();assert.deepEqual(h.messages,[{v:1,kind:'ready'}]);assert.equal(h.loads(),0);
});
test('native nonce triggers one real-widget render; proof is emitted once, no field',()=>{
  const h=harness();h.begin();h.begin();h.load();h.load();
  assert.equal(h.loads(),1);assert.equal(h.rendered(),1);
  assert.equal(h.opts()['response-field'],false);assert.equal(h.opts().retry,'never');
  assert.equal(h.opts()['refresh-expired'],'never');
  h.opts().callback('synthetic-mock-token');h.opts().callback('another-fake');h.hide();
  assert.deepEqual(h.messages,[{v:1,kind:'ready'},{v:1,kind:'proof',nonce,token:'synthetic-mock-token'}]);
  assert.equal(h.removed(),1);assert.equal(h.bridge.onmessage,null);
  assert.doesNotMatch(h.status.textContent,/synthetic-mock-token/);
});
test('wrong type, nonce, extras and malformed begin do not load external script',()=>{
  for(const body of [{v:2,kind:'begin',nonce},{v:1,kind:'begin',nonce:'x'},
    {v:1,kind:'begin',nonce,password:'fake'},{v:1,kind:'proof',nonce},null]){
    const h=harness();h.begin(body);assert.equal(h.loads(),0);assert.equal(h.bridge.onmessage,null);
  }
  const h=harness();h.bridge.onmessage({data:'malformed'});assert.equal(h.loads(),0);
});
test('provider failures and pagehide fail once, no tokens',()=>{
  for(const event of ['expired-callback','timeout-callback','error-callback','unsupported-callback','hide','error']){
    const h=harness();h.begin();h.load();
    if(event==='hide')h.hide();else if(event==='error')h.error();else h.opts()[event]();
    h.opts().callback('synthetic-late');assert.deepEqual(h.messages,[{v:1,kind:'ready'},{v:1,kind:'failed',nonce}]);
    assert.equal(h.removed(),1);
  }
});
test('local timeout and late callback cannot produce proof',()=>{
  const h=harness();h.begin();h.load();h.expire();h.opts().callback('synthetic-late');
  assert.deepEqual(h.messages,[{v:1,kind:'ready'},{v:1,kind:'failed',nonce}]);
  const late=harness();late.begin();late.load();late.advance(120000);
  late.opts().callback('synthetic-late');assert.equal(late.messages.at(-1).kind,'failed');
});
test('invalid token rejected, no storage/network/auth, no forms or unsafe CSP',()=>{
  for(const token of ['', 'a b','a\x7f','a'.repeat(2049),null]){
    const h=harness();h.begin();h.load();h.opts().callback(token);
    assert.deepEqual(h.messages.at(-1),{v:1,kind:'failed',nonce});
  }
  assert.doesNotMatch(script,/localStorage|sessionStorage|document\.cookie|fetch\(|console\.|XMLHttpRequest|location\.assign/);
  assert.doesNotMatch(html,/<form|<input|unsafe-inline|unsafe-eval|\bhttps:\/\/[^\s'"]+\.supabase\.co/);
  assert.match(html,/default-src 'none'/);assert.match(html,/form-action 'none'/);
  assert.match(html,/referrer" content="no-referrer"/);
  assert.match(script,/https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js\?render=explicit/);
  const shared=fs.readFileSync('shared/ravdic-cloud.js','utf8');
  const publicKey=shared.match(/turnstileSiteKey:'([^']+)'/)[1];
  assert.ok(script.includes("const key = '"+publicKey+"'"));
});
