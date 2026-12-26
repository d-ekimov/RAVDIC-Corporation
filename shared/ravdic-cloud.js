/* RAVDIC Cloud: Production planned, live network disabled until reviewed rollout. Official Supabase JS pinned to 2.121.0.
 * A session is not an authorization decision: backend RLS/RPC must check it.
 * Do not enable Production by editing URL parameters or browser storage.
 */
(function(root,factory){
  if(typeof module==='object'&&module.exports) module.exports=(env)=>factory(env,true);
  else if(!root.RAVDICCloud) root.RAVDICCloud=factory(root);
})(typeof globalThis!=='undefined'?globalThis:this,function createRavdicCloud(env,allowTestFactory){
  'use strict';
  env=env||globalThis;
  const config=Object.freeze({
    environment:'production-planned',liveEnabled:false,url:'https://zzjfceazpjpavnyyigek.supabase.co',
    sdkVersion:'2.121.0',sdkUrl:'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm'
  });
  const publishableKey='sb_publishable_uZhcc1D66aEzG5xqoe1jcg_Ts7NZI3V';
  const storageKey='ravdic-production-auth-v1', preferenceKey=storageKey+'-remember';
  const prefix='/RAVDIC-Corporation/';
  const allowed=new Set(['','games/','robotics/','apps/','web/','account/','admin/'].map(path=>prefix+path));
  let singleton=null, initializing=null, authEpoch=0, lastOwner=undefined;
  function store(which){
    try{const item=env[which];if(!item)throw Error('Storage unavailable');return item;}catch{return null;}
  }
  function read(which,key){
    const s=store(which);if(!s)return null;
    try{return s.getItem(key);}catch{return null;}
  }
  function write(which,key,value){
    const s=store(which);if(!s)throw Error('Browser session storage is unavailable');
    try{s.setItem(key,String(value));if(s.getItem(key)!==String(value))throw Error();}catch{throw Error('Browser session storage is unavailable');}
  }
  function clear(which,key){
    const s=store(which);if(!s)return;
    try{s.removeItem(key);}catch{throw Error('Browser session storage is unavailable');}
  }
  let rememberOverride=null;
  function mode(){
    const pref=read('sessionStorage',preferenceKey);
    if(rememberOverride!==null)return rememberOverride?'localStorage':'sessionStorage';
    if(pref==='yes')return 'localStorage';
    if(pref==='no')return 'sessionStorage';
    if(read('sessionStorage',storageKey)||read('sessionStorage',storageKey+'-code-verifier'))return 'sessionStorage';
    if(read('localStorage',storageKey)||read('localStorage',storageKey+'-code-verifier'))return 'localStorage';
    return 'sessionStorage';
  }
  function setRememberMe(remember){
    if(typeof remember!=='boolean')throw TypeError('Remember Me requires a boolean');
    const before=mode(),after=remember?'localStorage':'sessionStorage';
    if(before!==after&&(read('sessionStorage',storageKey)||read('localStorage',storageKey)))throw Error('Sign out before changing session persistence');
    // Keep PKCE verifier in the selected store across a same-tab callback.
    write('sessionStorage',preferenceKey,remember?'yes':'no');
    if(remember&&!store('localStorage'))throw Error('Persistent session storage unavailable');
    rememberOverride=remember;
  }
  const authStorage={
    getItem(key){return read(mode(),key);},
    setItem(key,value){write(mode(),key,value);},
    removeItem(key){clear(mode(),key);}
  };
  function safeReturnUrl(raw,fallback){
    const origin=env.location?.origin;
    if(!origin||origin==='null')throw Error('RAVDIC requires a web origin');
    const safeDefault=new URL(prefix+'account/',origin).href;
    const valid=value=>{
      if(typeof value!=='string'||value.length>1024||!value||/[\\\\\u0000-\u0020\u007f]/.test(value)||value.startsWith('//'))return null;
      try{
        const u=new URL(value,origin);if(u.origin!==origin||u.username||u.password||u.search||u.hash||!allowed.has(u.pathname))return null;
        return u.href;
      }catch{return null;}
    };
    return valid(raw)||valid(fallback)||safeDefault;
  }
  function safeError(action){const e=new Error('RAVDIC '+action+' failed. Check your connection and sign in again if required.');e.code='RAVDIC_REQUEST_FAILED';return e;}
  function unwrap(result,action){if(!result||result.error||!Object.hasOwn(result,'data'))throw safeError(action);return result.data;}
  async function call(action,fn){try{return unwrap(await fn(),action);}catch{throw safeError(action);}}
  function validUser(user){return user&&typeof user.id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id);}
  function track(event,session){
    const next=session?.user?.id??null;
    if(event==='SIGNED_OUT'||lastOwner!==next){authEpoch++;lastOwner=next;}
  }
  async function init(options={}){
    // No configurable URL/key, including test overrides: only the client implementation is injectable.
    if(Object.keys(options).some(k=>!['createClient','remember'].includes(k)))throw Error('Only the configured RAVDIC Cloud is supported');
    if(options.remember!==undefined)setRememberMe(options.remember);
    if(singleton)return singleton;
    if(initializing)return initializing;
    const testFactory=allowTestFactory===true&&typeof options.createClient==='function';
    if(options.createClient!==undefined&&!testFactory)throw Error('Client injection unavailable outside tests');
    if(!config.liveEnabled&&!testFactory){const disabled=new Error('RAVDIC live authentication is disabled pending reviewed release.');disabled.code='RAVDIC_LIVE_DISABLED';throw disabled;}
    if(!initializing)initializing=(async()=>{
      try{
        const make=testFactory?options.createClient:(await import(config.sdkUrl)).createClient;
        if(typeof make!=='function')throw Error('SDK unavailable');
        const c=make(config.url,publishableKey,{auth:{flowType:'pkce',detectSessionInUrl:false,persistSession:true,autoRefreshToken:true,storageKey,storage:authStorage}});
        if(!c||!c.auth)throw Error('SDK unavailable');
        c.auth.onAuthStateChange(track);
        singleton=c;return c;
      }catch{throw safeError('initialization');}
    })().finally(()=>{initializing=null;});
    return initializing;
  }
  async function getSession(){const c=await init();const d=await call('session',()=>c.auth.getSession());return d?.session??null;}
  async function getVerifiedUser(){
    const c=await init(), before=await getSession();
    if(!before)return null;
    if(!validUser(before.user))throw safeError('session');
    const epoch=authEpoch,owner=before.user.id;
    const d=await call('user verification',()=>c.auth.getUser());
    const after=await getSession();
    if(!validUser(d?.user)||d.user.id!==owner||after?.user?.id!==owner||authEpoch!==epoch)throw safeError('session changed');
    return d.user;
  }
  async function ownedRead(action,make,validate){
    const c=await init(),u=await getVerifiedUser();if(!u)throw safeError('sign in');
    const epoch=authEpoch, result=await call(action,()=>make(c,u.id));
    const after=await getVerifiedUser();
    if(after?.id!==u.id||epoch!==authEpoch)throw safeError('session changed');
    if(validate&&!validate(result,u.id))throw safeError(action);
    return result;
  }
  async function getProfile(){
    const row=await ownedRead('profile',(c,id)=>c.from('ravdic_profiles').select('user_id,username,display_name,avatar_url,bio,language,timezone,created_at,updated_at').eq('user_id',id).maybeSingle(),(row,id)=>row===null||row?.user_id===id);
    return row??null;
  }
  async function getPermissions(){
    const rows=await ownedRead('permissions',c=>c.rpc('ravdic_get_my_permissions'));
    if(!Array.isArray(rows)||rows.some(p=>!p||typeof p.permission_key!=='string'))throw safeError('permissions');
    return rows;
  }
  async function getAssuranceLevel(){
    const data=await ownedRead('MFA',c=>c.auth.mfa.getAuthenticatorAssuranceLevel());
    if(!['aal1','aal2'].includes(data?.currentLevel)||!['aal1','aal2'].includes(data?.nextLevel))throw safeError('MFA');
    return data;
  }
  async function signOut(){
    const c=await init();
    try{const result=await c.auth.signOut({scope:'local'});if(result?.error||!result||!Object.hasOwn(result,'error'))throw Error();
      if(await getSession())throw Error();
      return true;
    }catch{throw safeError('sign out');}
  }
  async function onAuthStateChange(callback){
    if(typeof callback!=='function')throw TypeError('Callback required');
    const c=await init();
    // Event is only an invalidation hint; callers verify the current user before rendering.
    let active=true;
    const result=c.auth.onAuthStateChange((event,session)=>{
      const id=session?.user?.id??null;
      setTimeout(()=>{if(active)callback(event,id);},0);
    });
    const subscription=result?.data?.subscription;
    return {unsubscribe(){active=false;subscription?.unsubscribe?.();}};
  }
  return Object.freeze({config,init,getClient:init,setRememberMe,safeReturnUrl,getSession,getVerifiedUser,getProfile,getPermissions,getAssuranceLevel,signOut,onAuthStateChange});
});
