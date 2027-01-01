const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
process.chdir(require('node:path').resolve(__dirname,'..'));
const source=fs.readFileSync('auth/assets/ui.js','utf8');
function boot({group='auth',page='login',query='',hash='',bridge=null}={}){
 const listeners={},events={},btn={disabled:false},form={querySelectorAll:()=>[btn],querySelector:()=>null,addEventListener(){}};
 const node={innerHTML:'',textContent:'',replaceChildren(){this.innerHTML='';this.textContent='';},querySelectorAll:()=>[btn],querySelector:k=>k==='form'?form:null,addEventListener:(k,fn)=>listeners[k]=fn};
 let dest,clean;const location={search:query,hash,pathname:'/auth/'+page+'/',replace:v=>{dest=v}};
 const w={RAVDICCloud:bridge,addEventListener(k,fn){events[k]=fn;},scrollTo(){}};
 const st={getItem:()=>null,setItem(){},removeItem(){}};
 const c={window:w,document:{querySelector:()=>node,currentScript:{src:'https://staging.invalid/auth/assets/ui.js'},body:{dataset:{group,page}},documentElement:{}},
 localStorage:st,sessionStorage:st,history:{state:null,replaceState:(state,title,path)=>{if(path)clean=path}},location,URL,URLSearchParams,Set,Promise};
 vm.runInNewContext(source,c);return{node,btn,events,dest:()=>dest,clean:()=>clean,eval:code=>vm.runInNewContext(code,c)};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('login stays disabled without verified captcha setup',async()=>{const x=boot({bridge:{init:async()=>({auth:{}}),onAuthStateChange(){}}});await tick();assert.equal(x.btn.disabled,true);});
test('account is not rendered before verified identity',async()=>{let resolve;const proposed=new Promise(r=>resolve=r);const x=boot({group:'account',page:'wallet',bridge:{init:async()=>({auth:{}}),onAuthStateChange(){},getVerifiedUser:()=>proposed}});await tick();assert.equal(x.node.innerHTML,'');resolve(null);await tick();assert.match(x.dest(),/auth\/login/);});
test('PKCE callback consumes code and scrubs URL before verified redirect',async()=>{let invoked=[];const x=boot({page:'authorize',query:'?code=fixture-code',bridge:{init:async()=>({auth:{exchangeCodeForSession:async v=>{invoked.push(v);return {data:{session:{}}};}}}),onAuthStateChange(){},getVerifiedUser:async()=>({id:'fake',email_confirmed_at:'confirmed'}),getAssuranceLevel:async()=>({currentLevel:'aal1',nextLevel:'aal1'}),safeReturnUrl:()=>'/account/'}});await tick();assert.deepEqual(invoked,['fixture-code']);assert.equal(x.clean(),'/auth/authorize/');assert.equal(x.dest(),'/account/');});
test('direct reset page is blocked when no recovery proof',async()=>{const x=boot({page:'reset',bridge:{init:async()=>({auth:{}}),onAuthStateChange(){}}});await tick();assert.equal(x.btn.disabled,true);});
const isolatedMobileCaptcha='auth/mobile-captcha/index.html';
test('all account UI auth/account entry points load the shared SDK facade before UI',()=>{
  let checked=0;
  for(const root of ['auth','account'])for(const f of fs.readdirSync(root,{recursive:true}).filter(x=>x.endsWith('index.html'))){
    const entry=root+'/'+String(f).replaceAll('\\','/');
    if(entry===isolatedMobileCaptcha)continue;
    const html=fs.readFileSync(entry,'utf8');
    const a=html.indexOf('shared/ravdic-cloud.js'),b=html.indexOf('auth/assets/ui.js');
    assert.ok(a>=0&&a<b,entry);checked++;
  }
  assert.ok(checked>0,'normal account UI entry points must be covered');
});
test('isolated mobile CAPTCHA entry loads only challenge and official Turnstile scripts, never account credentials',()=>{
  const html=fs.readFileSync(isolatedMobileCaptcha,'utf8');
  const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  assert.equal(scripts.length,2,'exact dedicated challenge scripts, no inline SDK/account bootstrap');
  assert.deepEqual(scripts.map(m=>m[1].match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]),[
    'challenge.js','https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
  ]);
  assert.ok(scripts.every(m=>/\bdefer\b/i.test(m[1])&&!m[2].trim()),'deferred external scripts only');
  assert.doesNotMatch(html,/shared\/ravdic-cloud\.js|auth\/assets\/ui\.js|supabase(?:\.js|[-.]js|\/)/i);
  assert.doesNotMatch(html,/<(?:form|input|textarea|select)\b|\bcontenteditable\s*=/i,'no credential-entry controls');
  assert.match(html,/form-action 'none'/);
  assert.match(html,/script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
  assert.match(html,/<div\s+id="challenge"\s*>/);
});

test('profile validation matches catalog and excludes privilege fields',async()=>{const x=boot();await tick();const f=x.eval('profilePayload');const input={display_name:' Name ',username:'abc_9',bio:'',language:'ru',timezone:'UTC',user_id:'foreign',role:'owner',avatar_url:'https://invalid'};const got=f(input);assert.equal(got.display_name,'Name');assert.deepEqual(Object.keys(got),['display_name','username','bio','language','timezone']);assert.throws(()=>f({...input,username:'ABC'}));assert.throws(()=>f({...input,bio:'a'.repeat(501)}));assert.equal(f({...input,username:''}).username,null);});
test('owned SQL always scopes by verified subject; detects stale session',async()=>{let id='me',filters=[],payload;const q={select(){return this},eq(k,v){filters.push([k,v]);return this},order(){return this},limit:async()=>({data:[{user_id:'me',balance_minor:4}]}),update(v){payload=v;return this},maybeSingle:async()=>({data:{user_id:'me',updated_at:'new'}})};const b=guardBridge();b.init=async()=>({auth:{},from:()=>q});b.getVerifiedUser=async()=>({id});const x=boot({bridge:b});await tick();x.eval('accountSubject="me"');const tag=x.eval('epoch');const u={id:'me'};const read=x.eval('ownedData'),save=x.eval('saveProfile');await read(u,tag,'ravdic_wallets','user_id,balance_minor');assert.deepEqual(filters,[['user_id','me']]);filters=[];await save(u,tag,{display_name:'Name',username:'abc',bio:'',language:'ru',timezone:'UTC'},'old');assert.deepEqual(filters,[['user_id','me'],['updated_at','old']]);assert.equal(payload.user_id,undefined);id='other';await assert.rejects(read(u,tag,'ravdic_wallets','user_id,balance_minor'));assert.equal(filters.length,2);});
test('wallet minor units never round unsafe numeric inputs',async()=>{const x=boot();await tick();const minor=x.eval('minor');assert.equal(minor(9007199254740992),null);assert.equal(minor('9007199254740992123'),'9007199254740992123');});

test('account topbar permits wrapping and protects long email from overflow',()=>{const css=fs.readFileSync('auth/assets/ui.css','utf8');assert.match(css,/\.topbar\{[^}]*flex-wrap:wrap/);assert.match(css,/\.topbar \.account-email\{[^}]*min-width:0[^}]*overflow-wrap:anywhere/);assert.match(source,/who\.className="account-email"/);});
test('review gate refuses secure email and nonce calls before SDK invocation',async()=>{let calls=0;const b={config:{environment:'production-planned',liveEnabled:false},init:async()=>({auth:{reauthenticate:async()=>{calls++;return {data:{}};},updateUser:async()=>{calls++;return {data:{}};}}}),onAuthStateChange(){},getVerifiedUser:async()=>({id:'me'})};const x=boot({bridge:b});await tick();x.eval('accountSubject="me";window.RAVDIC_AUTH_UI_CONFIG={reviewedEmailSecurity:true,crossDeviceEmailVerified:true}');const tag=x.eval('epoch');await assert.rejects(x.eval('requestNonce')({id:'me'},tag));await assert.rejects(x.eval('changeEmail')({id:'me'},tag,'fixture@example.invalid'));assert.equal(calls,0);});
test('nonce is explicitly supplied once and stale subject blocks security operations',async()=>{let id='me',calls=[];const b={config:{environment:'production-planned',liveEnabled:true},init:async()=>({auth:{reauthenticate:async()=>{calls.push('nonce');return {data:{}};},updateUser:async(attributes,options)=>{calls.push({attributes,options});return {data:{}};}}}),onAuthStateChange(){},getVerifiedUser:async()=>({id,email:'old@example.invalid'})};const x=boot({bridge:b});await tick();x.eval('accountSubject="me";window.RAVDIC_AUTH_UI_CONFIG={reviewedEmailSecurity:true,crossDeviceEmailVerified:true};location.origin="https://staging.invalid"');const tag=x.eval('epoch'),u={id:'me',email:'old@example.invalid'};Object.assign(b,guardBridge());b.init=async()=>({auth:{reauthenticate:async()=>{calls.push("nonce");return {data:{}};},updateUser:async(attributes,options)=>{calls.push({attributes,options});return {data:{}};}}});b.getVerifiedUser=async()=>({id,email:"old@example.invalid"});const nonce=await x.eval('requestNonce')(u,tag);await x.eval('changePassword')(u,tag,nonce,'Example!8','Example!8','12345678');assert.equal(calls[1].attributes.nonce,'12345678');await assert.rejects(x.eval('changePassword')(u,tag,nonce,'Example!8','Example!8','12345678'));await x.eval('changeEmail')(u,tag,'new@example.invalid');assert.deepEqual(Object.keys(calls[2].attributes),['email']);assert.match(calls[2].options.emailRedirectTo,/auth\/verify\/$/);id='two';await assert.rejects(x.eval('requestNonce')(u,tag));assert.equal(calls.length,3);});
test('security credentials are not persisted to storage or logs',()=>{assert.doesNotMatch(source,/sessionStorage\.setItem\([^;]*(newPassword|nonce|password)\b/);assert.doesNotMatch(source,/console\.(log|debug|info)\([^;]*(nonce|password|token)\b/);});

function guardBridge(auth={},initial='session-A'){let token=initial,id='me',listeners;const b={init:async()=>({auth}),onAuthStateChange(fn){listeners=fn;},getVerifiedUser:async()=>({id,email_confirmed_at:'confirmed'}),captureSessionBinding:async expected=>{if(expected!==undefined&&expected!==token)throw Error('session');return {proof:token};},assertSessionBinding:async x=>{if(x.proof!==token||x.used)throw Error('session');return{id};},withVerifiedSession:async(x,op)=>{if(x.proof!==token||x.used)throw Error('session');x.used=true;return op();},swap(v,actor=id){token=v;id=actor;},event(v){listeners?.(v,id);}};return b;}
test('recovery cannot survive ordinary re-login for same subject or be replayed',async()=>{let writes=0;const api={exchangeCodeForSession:async()=>({data:{redirectType:'recovery',session:{access_token:'session-A'}}}),updateUser:async()=>{writes++;return{data:{}};}};const b=guardBridge(api);const x=boot({page:'reset',query:'?code=fixture-code',bridge:b});await tick();assert.equal(x.btn.disabled,false);b.swap('session-B');await assert.rejects(x.eval('consumeRecovery')(x.eval('epoch'),'Example!8'));assert.equal(writes,0);b.swap('session-A');await assert.rejects(x.eval('consumeRecovery')(x.eval('epoch'),'Example!8'));assert.equal(writes,0);});
test('MFA stale actor or rotated session cannot send SDK request',async()=>{let invoked=0;const b=guardBridge();const x=boot({bridge:b});await tick();const bind=await b.captureSessionBinding(),u={id:'me'},tag=x.eval('epoch');b.swap('session-B');await assert.rejects(x.eval('guardedMfa')(bind,u,tag,async()=>{invoked++;return{data:{}};}));assert.equal(invoked,0);b.swap('session-A');await assert.rejects(x.eval('guardedMfa')(bind,u,tag,async()=>{invoked++;b.swap('session-B','other');return{data:{secret:'fake'}};}));assert.equal(invoked,1);});
test('implicit credentials and duplicated callback code scrub before SDK init',async()=>{for(const opts of [{query:'?code=one&code=two'},{query:'?code=one&token_hash=two'},{hash:'#access_token=secret&refresh_token=secret'}]){let initialized=0;const x=boot({page:'authorize',...opts,bridge:{init:async()=>{initialized++;throw Error();}}});assert.equal(x.clean(),'/auth/authorize/');await tick();assert.equal(initialized,0);}});
test('pagehide erases protected DOM and invalidates recovery before persisted restore',async()=>{const b=guardBridge({exchangeCodeForSession:async()=>({data:{redirectType:'recovery',session:{access_token:'session-A'}}})});const x=boot({page:'reset',query:'?code=fixture-code',bridge:b});await tick();assert.equal(x.btn.disabled,false);x.events.pagehide();assert.equal(x.eval('recoveryGrant'),null);assert.equal(x.node.innerHTML,'');x.events.pageshow({persisted:true});await tick();assert.equal(x.btn.disabled,true);});

const AUSER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222',BASE='https://zzjfceazpjpavnyyigek.supabase.co';
const png=[137,80,78,71,13,10,26,10,0,0,0,0];function avatarFile(type='image/png',size=12,bytes=png){return{type,size,slice(){return{arrayBuffer:async()=>Uint8Array.from(bytes).buffer};}};}
test('avatar size MIME and signature reject false files',async()=>{const x=boot();await tick();const f=x.eval('inspectAvatar');assert.equal(await f(avatarFile()),'png');for(const file of [avatarFile('image/svg+xml'),avatarFile('image/png',10485761),avatarFile('image/png',11),avatarFile('image/png',12,[1,2,3]),avatarFile('image/jpeg',12,png)])await assert.rejects(f(file));});
test('avatar URLs authorize only exact approved public HTTPS own path',async()=>{const x=boot({bridge:{config:{url:BASE},init:async()=>({auth:{}}),onAuthStateChange(){}}});await tick();const f=x.eval('avatarUrl'),prefix=BASE+'/storage/v1/object/public/avatars/';assert.equal(f(prefix+AUSER+'/abc.png',AUSER),prefix+AUSER+'/abc.png');for(const value of [prefix+OTHER+'/abc.png',prefix+AUSER+'/abc.png?foo=1',prefix+AUSER+'/../'+OTHER+'/abc.png','http://zzjfceazpjpavnyyigek.supabase.co/storage/v1/object/public/avatars/'+AUSER+'/abc.png',prefix+AUSER+'/abc.svg','https://foreign.invalid/storage/v1/object/public/avatars/'+AUSER+'/abc.png'])assert.equal(f(value,AUSER),null);});
test('avatar gated, unique owner objects, no upsert, profile CAS bound and stale login refused',async()=>{let paths=[],filters=[],updates=[],nonce=0;const api={};const b=guardBridge(api);b.swap('session-A',AUSER);b.config={environment:'production-planned',liveEnabled:true,url:BASE};const q={update(v){updates.push(v);return this;},eq(k,v){filters.push([k,v]);return this;},select(){return this;},maybeSingle:async()=>({data:{user_id:AUSER,avatar_url:updates.at(-1).avatar_url,updated_at:'new'}})};b.init=async()=>({auth:api,storage:{from(bucket){assert.equal(bucket,'avatars');return{upload:async(path,file,options)=>{assert.equal(options.upsert,false);assert.equal(options.contentType,'image/png');paths.push(path);return{data:{path}};}};}},from:()=>q});const x=boot({bridge:b});await tick();x.eval('accountSubject="'+AUSER+'";window.crypto={randomUUID:()=> "12345678-1234-4234-8234-"+String(++window.counter).padStart(12,"0")};window.counter=0');let tag=x.eval('epoch');const u={id:AUSER},fn=x.eval('uploadAvatar'),binding=await b.captureSessionBinding();await assert.rejects(fn(u,tag,avatarFile(),'old',true,binding));assert.equal(paths.length,0);x.eval('window.RAVDIC_AUTH_UI_CONFIG={reviewedPublicAvatar:true}');await assert.rejects(fn(u,tag,avatarFile(),'old',false,binding));assert.equal(paths.length,0);await fn(u,tag,avatarFile(),'old',true,binding);await fn(u,tag,avatarFile(),'new',true,binding);assert.ok(paths.every(p=>p.startsWith(AUSER+'/')));assert.notEqual(paths[0],paths[1]);assert.deepEqual(filters,[['user_id',AUSER],['updated_at','old'],['user_id',AUSER],['updated_at','new']]);assert.deepEqual(Object.keys(updates[0]),['avatar_url']);b.swap('session-B',AUSER);await assert.rejects(fn(u,tag,avatarFile(),'new',true,binding));assert.equal(paths.length,2);});

test('avatar upload becoming stale after storage never writes profile',async()=>{let writes=0,uploaded=0;const b=guardBridge();b.swap('session-A',AUSER);b.config={environment:'production-planned',liveEnabled:true,url:BASE};b.init=async()=>({auth:{},storage:{from(){return{upload:async(path)=>{uploaded++;b.swap('session-B',AUSER);return{data:{path}};}};}},from(){writes++;throw Error('unexpected patch');}});const x=boot({bridge:b});await tick();x.eval('accountSubject="'+AUSER+'";window.RAVDIC_AUTH_UI_CONFIG={reviewedPublicAvatar:true};window.crypto={randomUUID:()=> "12345678-1234-4234-8234-123456789012"}');const binding=await b.captureSessionBinding();await assert.rejects(x.eval('uploadAvatar')({id:AUSER},x.eval('epoch'),avatarFile(),'old',true,binding));assert.equal(uploaded,1);assert.equal(writes,0);});

test('support text is bounded and retry keeps exact one request id',async()=>{const x=boot();await tick();x.eval('window.crypto={randomUUID:()=> "12345678-1234-4234-8234-123456789012"}');const f=x.eval('supportRequest');for(const args of [[null,'','ok'],[null,'x'.repeat(161),'ok'],[null,'a','x'.repeat(4001)]])assert.throws(()=>f(...args));const first=f(null,' subject ',' body ');assert.equal(first.subject,'subject');assert.equal(f(first,'subject','body'),first);assert.throws(()=>f(first,'changed','body'));});
test('support default gate and stale binding never call RPC; current request has exact id and no user field',async()=>{let calls=[];const b=guardBridge();b.swap('session-A',AUSER);b.config={environment:'production-planned',liveEnabled:true};b.getPermissions=async()=>[{permission_key:'support.create'}];b.init=async()=>({auth:{},rpc:async(name,args)=>{calls.push({name,args});return{name,data:name==='ravdic_create_support_ticket'?'12345678-1234-4234-8234-123456789012':[]};}});const x=boot({bridge:b});await tick();x.eval('accountSubject="'+AUSER+'";window.crypto={randomUUID:()=> "12345678-1234-4234-8234-123456789013"}');const binding=await b.captureSessionBinding(),u={id:AUSER},tag=x.eval('epoch'),request=x.eval('supportRequest')(null,'subject','body'),create=x.eval('createTicket'),list=x.eval('listTickets');await assert.rejects(create(binding,u,tag,request));await assert.rejects(list(binding,u,tag,0));assert.equal(calls.length,0);x.eval('window.RAVDIC_AUTH_UI_CONFIG={reviewedSupportBackend:true}');await create(binding,u,tag,request);await create(binding,u,tag,request);await list(binding,u,tag,25);assert.equal(calls[0].args.p_request_id,calls[1].args.p_request_id);assert.deepEqual(Object.keys(calls[0].args),['p_request_id','p_subject','p_body']);assert.equal(calls[2].args.p_limit,25);assert.equal(calls[2].args.p_offset,25);b.swap('replacement',AUSER);await assert.rejects(create(binding,u,tag,request));assert.equal(calls.length,3);});
test('support reply from replaced session never reaches renderer',async()=>{const b=guardBridge();b.swap('session-A',AUSER);b.config={environment:'production-planned',liveEnabled:true};b.getPermissions=async()=>[{permission_key:'support.create'}];b.init=async()=>({auth:{},rpc:async()=>{b.swap('replacement',OTHER);return{data:[]};}});const x=boot({bridge:b});await tick();x.eval('accountSubject="'+AUSER+'";window.RAVDIC_AUTH_UI_CONFIG={reviewedSupportBackend:true}');const tag=x.eval('epoch'),binding=await b.captureSessionBinding();await assert.rejects(x.eval('listTickets')(binding,{id:AUSER},tag,0));});

test('Google OAuth explicitly requests account selection and retains the verified captcha gate',()=>{assert.match(source,/marker\(\);await cloud\(\)\.setRememberMe/);assert.match(source,/signInWithOAuth\(\{provider:'google',options:\{redirectTo:url\('auth','authorize'\),queryParams:\{prompt:'select_account'\}\}\}\)/);});
test('core release hides registration/recovery and refuses direct routes without contacting Auth',async()=>{
 let inits=0;const bridge={config:{releaseMode:'core-readonly',liveEnabled:true},init:async()=>{inits++;return {auth:{}}},onAuthStateChange(){}};
 for(const [page,query] of [['register',''],['recovery',''],['reset','?code=synthetic-code'],['verify','?token_hash=synthetic-hash']]){
  const x=boot({page,query,bridge});await tick();assert.equal(x.eval('coreAuthBlocked()'),true);assert.doesNotMatch(x.node.innerHTML,/<form|type="password"|type="submit"/);assert.match(x.node.innerHTML,/Доступ пока закрыт/);
  await x.eval('submitLive')({});assert.equal(inits,0);
 }
 const x=boot({page:'login',bridge});await tick();assert.equal(x.eval('coreAuthBlocked()'),false);assert.match(x.node.innerHTML,/<form/);assert.doesNotMatch(x.node.innerHTML,/data-route="auth:(register|recovery)"/);assert.equal(x.btn.disabled,true);
 const before=inits;await assert.rejects(x.eval('saveProfile')({},x.eval('epoch'),{},'stamp'));assert.equal(inits,before);
 bridge.config.authUi=Object.freeze({turnstileSiteKey:'synthetic-site-key',googleEnabled:false});x.eval('window.RAVDIC_AUTH_UI_CONFIG={reviewedPublicAvatar:true,reviewedEmailSecurity:true,crossDeviceEmailVerified:true,reviewedSupportBackend:true}');x.eval('window.RAVDIC_AUTH_UI_CONFIG.googleEnabled=true');assert.equal(x.eval('config().googleEnabled'),false);assert.equal(x.eval('config().turnstileSiteKey'),'synthetic-site-key');assert.equal(x.eval('avatarReady()'),false);assert.equal(x.eval('emailSecurityReady()'),false);assert.equal(x.eval('supportReady()'),false);
});

test('Turnstile is mounted below the submit button, centered, and compact on narrow forms',async()=>{
 const x=boot();await tick();
 const css=fs.readFileSync('auth/assets/ui.css','utf8');
 assert.match(css,/\.auth-captcha\{[^}]*display:flex;justify-content:center;[^}]*margin:18px 0 6px/);
 for(const [width,expected] of [[420,'normal'],[300,'normal'],[299,'compact'],[254,'compact']]){
  const result=x.eval(`(()=>{let mounted,params;window.RAVDIC_AUTH_UI_CONFIG={turnstileSiteKey:'synthetic-layout-key'};document.createElement=()=>({clientWidth:${width}});window.turnstile={render:(box,options)=>{params={box,options};return 1;}};const feedback={};const form={querySelector:s=>s==='.feedback'?feedback:null,insertBefore:(box,target)=>{mounted={box,target}}};mountCaptcha(form,epoch);return {className:mounted.box.className,beforeFeedback:mounted.target===feedback,width:params.box.clientWidth,size:params.options.size,key:params.options.sitekey,callback:typeof params.options.callback};})()`);
  assert.equal(result.className,'auth-captcha');assert.equal(result.beforeFeedback,true);assert.equal(result.width,width);assert.equal(result.size,expected);assert.equal(result.key,'synthetic-layout-key');assert.equal(result.callback,'function');
 }
});

test('core support uses independent reviewed release flag, no profile or security expansion',async()=>{const b=guardBridge();b.config={environment:'production-planned',releaseMode:'core-readonly',liveEnabled:true,supportEnabled:false};const x=boot({bridge:b});await tick();x.eval('window.RAVDIC_AUTH_UI_CONFIG={reviewedSupportBackend:true}');assert.equal(x.eval('supportReady()'),false);b.config.supportEnabled=true;assert.equal(x.eval('supportReady()'),true);assert.equal(x.eval('avatarReady()'),false);assert.equal(x.eval('emailSecurityReady()'),false);});

test('MFA settings preserve final verified administrator factor and permit ordinary verified removal only at AAL2',async()=>{
 const x=boot();await tick();const f=x.eval('mfaCanRemove'),normalize=x.eval('totpFactors');
 const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
 const verified={id:a,status:'verified',factor_type:'totp'},unverified={id:b,status:'unverified',factor_type:'totp'};
 assert.equal(f([verified],a,true,'aal2'),false);assert.equal(f([verified],a,false,'aal2'),true);assert.equal(f([verified],a,false,'aal1'),false);
 assert.equal(f([verified,unverified],a,true,'aal2'),false);assert.equal(f([verified,{...unverified,status:'verified'}],a,true,'aal2'),true);assert.equal(f([unverified],b,true,'aal1'),true);
 assert.equal(f([verified],b,false,'aal2'),false);assert.equal(normalize({all:[verified,unverified,{id:'bad',status:'verified'}]}).length,2);
});

test('staff account link is fail-closed while role check pending and after account replacement',async()=>{
 const b=guardBridge();b.config={environment:'production-planned',liveEnabled:true,releaseMode:'core-readonly',staffConsoleEnabled:true,staffAccountLinkEnabled:true};
 let finish;const rpcPromise=new Promise(r=>finish=r);b.init=async()=>({auth:{},rpc:async()=>rpcPromise});
 const x=boot({bridge:b});await tick();
 x.eval('group="account";accountSubject="me";const stubNav={children:[],querySelector(){return this.children[0]||null},append(v){this.children.push(v)}};app.querySelector=sel=>sel===".sidebar nav"?stubNav:null;document.createElement=()=>({remove(){stubNav.children=[]}})');
 const pending=x.eval('refreshStaffAccountLink(epoch)');await tick();assert.equal(x.eval('stubNav.children.length'),0);
 b.swap('replacement','other');finish({data:true});await pending;assert.equal(x.eval('stubNav.children.length'),0);
});


/* Support receipt review: actual support form handlers, fake transport whose first
   response is lost after a synthetic commit. No live network, database or credentials. */
const fixtureUUID=i=>'12345678-1234-4234-8234-'+String(i).padStart(12,'0');
function supportReceiptFixture(){
 const tickets=new Map(),messages=new Map(),requests=[],b=guardBridge();b.swap('session-A',AUSER);
 b.config={environment:'production-planned',releaseMode:'core-readonly',liveEnabled:true,supportEnabled:true,supportMessagesEnabled:true};
 b.getPermissions=async()=>[{permission_key:'support.create'}];
 let loseTicket=true,loseMessage=true;
 b.init=async()=>({auth:{},rpc:async(name,args)=>{
  requests.push({name,args:{...args}});
  if(name==='ravdic_create_support_ticket'){
   if(!tickets.has(args.p_request_id))tickets.set(args.p_request_id,{ticket_id:fixtureUUID(800),subject:args.p_subject,body:args.p_body,status:'open',staff_reply:null,created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'});
   if(loseTicket){loseTicket=false;return{error:Error('fixture receipt lost after ticket committed')};}
   return{data:tickets.get(args.p_request_id).ticket_id};
  }
  if(name==='ravdic_get_my_support_tickets')return{data:[...tickets.values()]};
  if(name==='ravdic_append_my_support_message'){
   const key=args.p_ticket_id+'|'+args.p_request_id;
   if(!messages.has(key))messages.set(key,{message_id:fixtureUUID(900),sender:'user',body:args.p_body,sent_at:'2026-01-01T00:01:00Z',actor_id:null,actor_name:null});
   if(loseMessage){loseMessage=false;return{error:Error('fixture receipt lost after message committed')};}
   return{data:messages.get(key).message_id};
  }
  if(name==='ravdic_get_my_support_messages')return{data:[...messages.values()]};
  throw Error('unexpected fixture route '+name);
 }});
 return{b,tickets,messages,requests};
}
async function supportFormFixture(b,lang='ru'){
 const x=boot({bridge:b});await tick();x.eval('accountSubject="'+AUSER+'";lang="'+lang+'";window.counter=0;window.crypto={randomUUID:()=> "12345678-1234-4234-8234-"+String(++window.counter).padStart(12,"0")}');
 x.eval(`window.supportReviewStorage=[];
 localStorage.setItem=(...v)=>window.supportReviewStorage.push(v);sessionStorage.setItem=(...v)=>window.supportReviewStorage.push(v);
 document.createElement=tag=>({tagName:tag,children:[],textContent:'',className:'',value:'',readOnly:false,disabled:false,
 classList:{add(){}},style:{},setAttribute(){},querySelector(){return null;},append(...nodes){this.children.push(...nodes);},prepend(...nodes){this.children.unshift(...nodes);},replaceChildren(...nodes){this.children=nodes;}});
 window.supportReviewTile=document.createElement('section');app.querySelector=k=>k==='.workspace .tile'?window.supportReviewTile:null;`);
 const u={id:AUSER},tag=x.eval('epoch');await x.eval('supportPanel')(u,tag);
 return{x,tile:x.eval('window.supportReviewTile'),u,tag};
}
function supportFindAll(node,predicate){return [node,...(node.children||[]).flatMap(n=>supportFindAll(n,()=>true))].filter(predicate)}
function supportNode(node,predicate){const hit=supportFindAll(node,predicate)[0];assert.ok(hit,'fixture node not found');return hit}
const supportTexts=node=>supportFindAll(node,n=>typeof n.textContent==='string').map(n=>n.textContent).join('\n');
const supportSubmit=form=>form.onsubmit({preventDefault(){}});
test('support ticket and reply retain one exact request on dropped receipt; pending editors locked and changed text rejected',async()=>{
 const f=supportReceiptFixture(),{x,tile}=await supportFormFixture(f.b);
 const create=supportNode(tile,n=>n.tagName==='form'&&n.className==='support-form'),subject=supportNode(create,n=>n.tagName==='input'),body=supportNode(create,n=>n.tagName==='textarea'),send=supportNode(create,n=>n.type==='submit');
 assert.match(supportTexts(tile),/не гарантирует отсутствие дубликата/);
 subject.value='  Синтетическая тема  ';body.value='Синтетическое обращение';await supportSubmit(create);
 assert.equal(f.tickets.size,1);assert.equal(subject.value,'Синтетическая тема');assert.equal(subject.readOnly,true);assert.equal(body.readOnly,true);assert.equal(send.textContent,'Повторить отправку');assert.match(supportTexts(create),/закрыли или обновили/);
 subject.value='Другая тема';await supportSubmit(create);
 assert.equal(subject.value,'Синтетическая тема');assert.equal(f.requests.filter(r=>r.name==='ravdic_create_support_ticket').length,1);
 await supportSubmit(create);
 const sends=f.requests.filter(r=>r.name==='ravdic_create_support_ticket');assert.equal(sends.length,2);assert.deepEqual(sends[0].args,sends[1].args);assert.equal(f.tickets.size,1);assert.equal(subject.readOnly,false);assert.equal(body.value,'');assert.equal(send.textContent,'Создать обращение');
 const reply=supportNode(tile,n=>n.tagName==='form'&&n!==create),msg=supportNode(reply,n=>n.tagName==='textarea'),replySend=supportNode(reply,n=>n.type==='submit');
 msg.value='Синтетическое дополнительное сообщение';await supportSubmit(reply);
 assert.equal(f.messages.size,1);assert.equal(msg.readOnly,true);assert.equal(replySend.textContent,'Повторить отправку');assert.match(supportTexts(reply),/проверьте точную переписку/);
 msg.value='Другой текст';await supportSubmit(reply);
 assert.equal(msg.value,'Синтетическое дополнительное сообщение');assert.equal(f.requests.filter(r=>r.name==='ravdic_append_my_support_message').length,1);
 await supportSubmit(reply);
 const replies=f.requests.filter(r=>r.name==='ravdic_append_my_support_message');assert.equal(replies.length,2);assert.deepEqual(replies[0].args,replies[1].args);assert.equal(f.messages.size,1);assert.equal(msg.value,'');assert.equal(msg.readOnly,false);assert.equal(replySend.textContent,'Отправить новое сообщение');
 assert.equal(x.eval('window.supportReviewStorage.length'),0);
 assert.equal([...f.tickets.values()][0].body,'Синтетическое обращение');assert.equal([...f.messages.values()][0].body,'Синтетическое дополнительное сообщение');
});
test('support uncertainty is not automatically replayed after reopen or session replacement',async()=>{
 const f=supportReceiptFixture(),{x,tile}=await supportFormFixture(f.b);
 const create=supportNode(tile,n=>n.tagName==='form'&&n.className==='support-form'),subject=supportNode(create,n=>n.tagName==='input'),body=supportNode(create,n=>n.tagName==='textarea');
 subject.value='Fixture ticket';body.value='Fixture private text';await supportSubmit(create);
 assert.equal(f.tickets.size,1);assert.equal(f.requests.filter(r=>r.name==='ravdic_create_support_ticket').length,1);
 f.b.swap('session-B',OTHER);await supportSubmit(create);assert.equal(f.requests.filter(r=>r.name==='ravdic_create_support_ticket').length,1);assert.equal(x.eval('window.supportReviewStorage.length'),0);
 f.b.swap('session-C',AUSER);const reopened=await supportFormFixture(f.b,'en');
 const fresh=supportNode(reopened.tile,n=>n.tagName==='form'&&n.className==='support-form');
 assert.equal(supportNode(fresh,n=>n.tagName==='textarea').value,'');
 assert.equal(supportNode(fresh,n=>n.tagName==='textarea').readOnly,false);
 assert.match(supportTexts(reopened.tile),/first check the ticket list or the exact conversation/);
 assert.match(supportTexts(reopened.tile),/does not guarantee that a duplicate will be avoided/);
 assert.equal(f.requests.filter(r=>r.name==='ravdic_create_support_ticket').length,1);
 assert.equal(reopened.x.eval('window.supportReviewStorage.length'),0);
 const reply=supportNode(reopened.tile,n=>n.tagName==='form'&&n!==fresh),message=supportNode(reply,n=>n.tagName==='textarea');
 message.value='Fixture private reply';await supportSubmit(reply);
 assert.equal(f.messages.size,1);assert.equal(message.readOnly,true);assert.equal(f.requests.filter(r=>r.name==='ravdic_append_my_support_message').length,1);
 f.b.swap('session-D',AUSER);await supportSubmit(reply);
 assert.equal(f.requests.filter(r=>r.name==='ravdic_append_my_support_message').length,1,'same subject with a replaced session must not replay old pending message');
 f.b.swap('session-E',OTHER);await supportSubmit(reply);
 assert.equal(f.requests.filter(r=>r.name==='ravdic_append_my_support_message').length,1,'other subject must not replay old pending message');
 assert.equal(reopened.x.eval('window.supportReviewStorage.length'),0);
 f.b.swap('session-F',AUSER);const reopenedAgain=await supportFormFixture(f.b,'en');
 const freshCreate=supportNode(reopenedAgain.tile,n=>n.tagName==='form'&&n.className==='support-form'),freshReply=supportNode(reopenedAgain.tile,n=>n.tagName==='form'&&n!==freshCreate);
 assert.equal(supportNode(freshReply,n=>n.tagName==='textarea').value,'');
 assert.equal(supportNode(freshReply,n=>n.tagName==='textarea').readOnly,false);
 assert.equal(f.requests.filter(r=>r.name==='ravdic_append_my_support_message').length,1);
 assert.equal(reopenedAgain.x.eval('window.supportReviewStorage.length'),0);
 assert.equal([...f.messages.values()][0].body,'Fixture private reply');
});
