/* RAVDIC Cloud: Reviewed core read-only release with the approved CMS exception; other administrative mutations and public email registration remain unavailable. Official Supabase JS pinned to 2.121.0.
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
    environment:'production-planned',releaseMode:'core-readonly',liveEnabled:true,cmsEnabled:true,supportEnabled:true,overviewEnabled:true,rolesEnabled:true,productAccessEnabled:true,supportQualityEnabled:true,supportMessagesEnabled:true,bonusEnabled:true,profileTextEnabled:true,avatarEnabled:true,mfaSettingsEnabled:true,notificationsEnabled:true,financeReadEnabled:true,staffConsoleEnabled:true,catalogEnabled:true,aiCatalogEnabled:false,aiPricingEvidenceEnabled:false,aiPublicPriceSnapshotEnabled:false,aiPriceProposalEnabled:false,aiMediaCatalogEnabled:false,aiAnalyticsEnabled:false,aiLedgerAnalyticsEnabled:false,staffAccountLinkEnabled:true,userSearchEnabled:true,dialoguesEnabled:true,cmsMediaEnabled:true,diagnosticsEnabled:true,sessionManagementEnabled:true,url:'https://zzjfceazpjpavnyyigek.supabase.co',
    // Public Turnstile site key only. Google and existing-account login are approved; shared signup policy is unchanged.
    authUi:Object.freeze({turnstileSiteKey:'0x4AAAAAAFjpWgRYIgGwKivv',googleEnabled:true}),
    sdkVersion:'2.121.0',sdkUrl:'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm'
  });
  const publishableKey='sb_publishable_uZhcc1D66aEzG5xqoe1jcg_Ts7NZI3V';
  const storageKey='ravdic-production-auth-v1', tabStorageKey=storageKey+'-tab', preferenceKey=storageKey+'-remember';
  const prefix='/RAVDIC-Corporation/';
  const allowed=new Set(['','games/','robotics/','apps/','web/','account/','account/dialogues/','admin/','support-staff/'].map(path=>prefix+path));
  let singleton=null, initializing=null, authEpoch=0, lastOwner=undefined, generation=0, clientMode=null, clientStorageKey=null, testMake=null, trackSub=null, activeMutation=null;
  const listeners=new Set(), bindings=new WeakMap();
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
    if(read('sessionStorage',tabStorageKey)||read('sessionStorage',tabStorageKey+'-code-verifier'))return 'sessionStorage';
    if(read('localStorage',storageKey)||read('localStorage',storageKey+'-code-verifier'))return 'localStorage';
    return 'sessionStorage';
  }
  function physicalKey(key,sdkKey,selectedMode){
    if(key!==sdkKey&&!key.startsWith(sdkKey+'-'))throw Error('Unexpected auth storage key');
    return (selectedMode==='localStorage'?storageKey:tabStorageKey)+key.slice(sdkKey.length);
  }
  function activeStoredSession(){
    if(!clientMode)return null;
    const k=clientMode==='localStorage'?storageKey:tabStorageKey;
    try{return JSON.parse(read(clientMode,k)||'null');}catch{return null;}
  }
  function setPreference(remember){
    if(typeof remember!=='boolean')throw TypeError('Remember Me requires a boolean');
    const before=clientMode||mode(),after=remember?'localStorage':'sessionStorage';
    if(before!==after&&(read('sessionStorage',tabStorageKey)||read('localStorage',storageKey)))throw Error('Sign out before changing session persistence');
    if(remember&&!store('localStorage'))throw Error('Persistent session storage unavailable');
    write('sessionStorage',preferenceKey,remember?'yes':'no');rememberOverride=remember;
    return after;
  }
  async function setRememberMe(remember){
    if(activeMutation||initializing)throw safeError('session persistence');
    const after=setPreference(remember);
    if(singleton&&clientMode!==after){
      // A stale client may finish an in-flight auth job; its guarded network
      // and storage adapters deny any work once generation has changed.
      const old=singleton;generation++;authEpoch++;lastOwner=undefined;singleton=null;
      trackSub?.unsubscribe?.();trackSub=null;
      try{await old.auth.stopAutoRefresh?.();}catch{throw safeError('session persistence');}
      clientMode=null;clientStorageKey=null;
    }
    return init(testMake?{createClient:testMake}:{});
  }
  function makeStorage(selectedMode,sdkKey,gen){
    function check(){if(gen!==generation)throw safeError('stale auth client');}
    return {
      getItem(key){check();return read(selectedMode,physicalKey(key,sdkKey,selectedMode));},
      setItem(key,value){check();write(selectedMode,physicalKey(key,sdkKey,selectedMode),value);},
      removeItem(key){check();clear(selectedMode,physicalKey(key,sdkKey,selectedMode));}
    };
  }
  function sensitive(path,method){
    if(path==='/auth/v1/user')return method!=='GET'&&method!=='HEAD';
    if(path==='/auth/v1/reauthenticate'||path==='/auth/v1/logout')return true;
    return path.startsWith('/auth/v1/factors')&&method!=='GET'&&method!=='HEAD';
  }
  const readMethod=method=>method==='GET'||method==='HEAD';
  const cmsMediaKey=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(value);
  function validCmsMediaWrite(url,raw,method,headers,owner){
    const base='/storage/v1/object/ravdic-cms-media/',key=url.pathname.slice(base.length),upsert=headers.get('x-upsert');
    return config.cmsMediaEnabled===true&&method==='POST'&&!url.search&&!url.hash&&url.pathname.startsWith(base)&&raw===config.url+url.pathname&&cmsMediaKey(key)&&key.startsWith(owner+'/')&&(upsert===null||upsert.toLowerCase()==='false');
  }
  function validAvatarWrite(url,raw,method,headers,owner){
    const base='/storage/v1/object/avatars/';
    if(method!=='POST'||url.search||url.hash||!url.pathname.startsWith(base)||raw!==config.url+url.pathname)return false;
    const tail=url.pathname.slice(base.length).split('/');
    if(tail.length!==2||tail[0]!==owner||!/[0-9a-f]/i.test(tail[1]))return false;
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp|gif)$/i.test(tail[1]))return false;
    const upsert=headers.get('x-upsert');
    return upsert===null||upsert.toLowerCase()==='false';
  }
  function validProfileWrite(url,raw,method,owner){
    if(method!=='PATCH'||url.pathname!=='/rest/v1/ravdic_profiles'||url.hash||raw!==config.url+url.pathname+url.search)return false;
    const params=url.searchParams;
    if([...params.keys()].some(k=>!['user_id','updated_at','select'].includes(k)))return false;
    for(const k of ['user_id','updated_at'])if(params.getAll(k).length!==1)return false;
    if(params.get('user_id')!=='eq.'+owner||params.getAll('select').length>1)return false;
    if(params.has('select')&&!/^[a-z_][a-z0-9_,]*$/.test(params.get('select')))return false;
    // PostgREST exact equality, including PostgreSQL timestamp with offset/microseconds.
    return /^eq\.\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(params.get('updated_at'));
  }

  function validProfileTextBody(init,input){
    // Production release accepts only the five reviewed own-profile fields.
    const raw=init?.body;if(typeof raw!=='string'||raw.length>5000)return false;
    let x;try{x=JSON.parse(raw)}catch{return false}
    const keys=['display_name','username','bio','language','timezone'];
    const len=v=>Array.from(v).length;
    return x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))&&
      typeof x.display_name==='string'&&len(x.display_name.trim())>=1&&len(x.display_name.trim())<=80&&
      (x.username===null||typeof x.username==='string'&&/^[a-z0-9_]{3,24}$/.test(x.username))&&
      typeof x.bio==='string'&&len(x.bio)<=500&&['ru','en'].includes(x.language)&&typeof x.timezone==='string'&&len(x.timezone)>=1&&len(x.timezone)<=100;
  }

  function validAvatarProfileBody(init,owner){
    const raw=init?.body;if(typeof raw!=='string'||raw.length>2048)return false;
    let x,u;try{x=JSON.parse(raw);if(!x||Object.keys(x).length!==1||typeof x.avatar_url!=='string')return false;u=new URL(x.avatar_url)}catch{return false}
    const prefix='/storage/v1/object/public/avatars/'+owner+'/';
    return u.origin===config.url&&!u.username&&!u.password&&!u.search&&!u.hash&&u.href===x.avatar_url&&u.pathname.startsWith(prefix)&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp|gif)$/i.test(u.pathname.slice(prefix.length));
  }

  function validMfaEnrollBody(init){
    let x;try{x=JSON.parse(init?.body)}catch{return false}
    return x&&x.factor_type==='totp'&&Object.keys(x).every(k=>['factor_type','friendly_name','issuer'].includes(k))&&(x.issuer===undefined||x.issuer==='RAVDIC')&&(x.friendly_name===undefined||typeof x.friendly_name==='string'&&x.friendly_name.length<=40);
  }
  // First reviewed release is intentionally limited to existing-account authentication and reads.
  // This is a client-side safety belt; the database must still enforce authorization.
  function coreRouteAllowed(method,url,route){
    if(route!==url.pathname||url.hash)return false;
    const reads=new Set(['/auth/v1/user','/auth/v1/factors','/rest/v1/ravdic_profiles','/rest/v1/ravdic_user_products','/rest/v1/ravdic_wallets','/rest/v1/ravdic_wallet_ledger']);
    if(readMethod(method))return reads.has(route)||(config.cmsEnabled===true&&route==='/rest/v1/ravdic_cms_publications')||(config.cmsMediaEnabled===true&&method==='GET'&&!url.search&&route.startsWith('/storage/v1/object/authenticated/ravdic-cms-media/')&&cmsMediaKey(route.slice('/storage/v1/object/authenticated/ravdic-cms-media/'.length)));
    if(method==='PATCH'&&(config.profileTextEnabled===true||config.avatarEnabled===true)&&route==='/rest/v1/ravdic_profiles')return true;
    if(method==='POST'&&config.cmsMediaEnabled===true&&route.startsWith('/storage/v1/object/ravdic-cms-media/')&&!url.search)return true;
    if(method==='POST'&&config.avatarEnabled===true&&route.startsWith('/storage/v1/object/avatars/')&&!url.search)return true;
    if(config.mfaSettingsEnabled===true&&method==='DELETE'&&/^\/auth\/v1\/factors\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(route))return !url.search;
    if(method!=='POST')return false;
    if(config.mfaSettingsEnabled===true&&route==='/auth/v1/factors')return !url.search;
    if(route==='/auth/v1/token')return [...url.searchParams.keys()].join(',')==='grant_type'&&['password','pkce','refresh_token'].includes(url.searchParams.get('grant_type'));
    if(route==='/auth/v1/logout')return url.search==='?scope=local'||(config.sessionManagementEnabled===true&&url.search==='?scope=others');
    if(/^\/auth\/v1\/factors\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:challenge|verify)$/i.test(route))return !url.search;
    return !url.search&&(new Set(['/rest/v1/rpc/ravdic_get_my_permissions','/rest/v1/rpc/ravdic_get_users','/rest/v1/rpc/ravdic_get_audit_log']).has(route)||(config.cmsEnabled===true&&new Set(['/rest/v1/rpc/ravdic_cms_admin_read','/rest/v1/rpc/ravdic_cms_change']).has(route))||(config.supportEnabled===true&&new Set(['/rest/v1/rpc/ravdic_create_support_ticket','/rest/v1/rpc/ravdic_get_my_support_tickets','/rest/v1/rpc/ravdic_get_support_tickets','/rest/v1/rpc/ravdic_update_support_ticket']).has(route))||(config.overviewEnabled===true&&new Set(['/rest/v1/rpc/ravdic_admin_user_overview','/rest/v1/rpc/ravdic_admin_product_access_overview']).has(route))||(config.rolesEnabled===true&&new Set(['/rest/v1/rpc/ravdic_assign_role','/rest/v1/rpc/ravdic_revoke_role']).has(route))||(config.productAccessEnabled===true&&new Set(['/rest/v1/rpc/ravdic_admin_product_access_details','/rest/v1/rpc/ravdic_admin_product_access_change']).has(route))||(config.supportQualityEnabled===true&&new Set(['/rest/v1/rpc/ravdic_admin_support_quality_read','/rest/v1/rpc/ravdic_admin_support_quality_rate']).has(route))||(config.supportMessagesEnabled===true&&new Set(['/rest/v1/rpc/ravdic_get_my_support_messages','/rest/v1/rpc/ravdic_get_support_messages','/rest/v1/rpc/ravdic_append_my_support_message']).has(route))||(config.bonusEnabled===true&&new Set(['/rest/v1/rpc/ravdic_admin_bonus_read','/rest/v1/rpc/ravdic_get_my_bonus_balances','/rest/v1/rpc/ravdic_admin_bonus_grant']).has(route))||(config.notificationsEnabled===true&&new Set(['/rest/v1/rpc/ravdic_get_my_notifications','/rest/v1/rpc/ravdic_mark_notification_read','/rest/v1/rpc/ravdic_admin_notification_overview']).has(route))||(config.financeReadEnabled===true&&new Set(['/rest/v1/rpc/ravdic_admin_finance_snapshot','/rest/v1/rpc/ravdic_admin_finance_rows']).has(route))||(config.catalogEnabled===true&&new Set(['/rest/v1/rpc/ravdic_admin_catalog_read','/rest/v1/rpc/ravdic_admin_catalog_change']).has(route))||(config.aiCatalogEnabled===true&&new Set(['/rest/v1/rpc/ravdic_ai_catalog_admin_read','/rest/v1/rpc/ravdic_ai_catalog_admin_create','/rest/v1/rpc/ravdic_ai_catalog_admin_update']).has(route))||(config.aiCatalogEnabled===true&&config.aiPricingEvidenceEnabled===true&&new Set(['/rest/v1/rpc/ravdic_ai_price_evidence_summary','/rest/v1/rpc/ravdic_ai_record_price_evidence']).has(route))||(config.aiCatalogEnabled===true&&config.aiPriceProposalEnabled===true&&new Set(['/rest/v1/rpc/ravdic_ai_price_proofs_read_v1','/rest/v1/rpc/ravdic_ai_price_proposals_read_v1','/rest/v1/rpc/ravdic_ai_price_propose_v1','/rest/v1/rpc/ravdic_ai_price_decide_v1']).has(route))||(config.aiCatalogEnabled===true&&config.aiMediaCatalogEnabled===true&&new Set(['/rest/v1/rpc/ravdic_ai_media_catalog_read_v1','/rest/v1/rpc/ravdic_ai_media_catalog_services_v1','/rest/v1/rpc/ravdic_ai_media_catalog_bind_v1','/rest/v1/rpc/ravdic_ai_media_catalog_update_v1']).has(route))||(config.aiAnalyticsEnabled===true&&route==='/rest/v1/rpc/ravdic_ai_admin_usage_summary_v1')||(config.aiLedgerAnalyticsEnabled===true&&config.aiCatalogEnabled===true&&route==='/rest/v1/rpc/ravdic_ai_admin_ledger_summary_v2')||(config.staffAccountLinkEnabled===true&&new Set(['/rest/v1/rpc/ravdic_my_support_staff_access']).has(route))||(config.userSearchEnabled===true&&new Set(['/rest/v1/rpc/ravdic_admin_user_search','/rest/v1/rpc/ravdic_admin_user_detail']).has(route))||(config.dialoguesEnabled===true&&new Set(['/rest/v1/rpc/ravdic_dialogue_list','/rest/v1/rpc/ravdic_dialogue_history','/rest/v1/rpc/ravdic_dialogue_send']).has(route))||(config.diagnosticsEnabled===true&&route==='/rest/v1/rpc/ravdic_admin_diagnostics')||(config.sessionManagementEnabled===true&&route==='/rest/v1/rpc/ravdic_my_sessions'));
  }
  function guardFetch(gen){
    const fetcher=env.fetch||globalThis.fetch;
    return async(input,init)=>{
      if(gen!==generation)throw safeError('stale auth client');
      const raw=typeof input==='string'||input instanceof URL?String(input):input.url;
      const url=new URL(raw);
      const method=String(init?.method??input?.method??'GET').toUpperCase();
      if(url.origin!==config.url||url.username||url.password)throw safeError('unexpected API origin');
      let route=url.pathname;
      try{for(let i=0;i<2&&route.includes('%');i++)route=decodeURIComponent(route);route=new URL(route,config.url).pathname;}catch{throw safeError('invalid API path');}
      if(config.liveEnabled&&(config.releaseMode!=='core-readonly'||!coreRouteAllowed(method,url,route)))throw safeError('release policy blocked');
      const storageWrite=!readMethod(method)&&route.startsWith('/storage/v1/');
      const profileWrite=!readMethod(method)&&route.startsWith('/rest/v1/ravdic_profiles');
      const authWrite=sensitive(route,method);
      const guardedRpcWrites=new Set(['ravdic_cms_change','ravdic_create_support_ticket','ravdic_update_support_ticket','ravdic_assign_role','ravdic_revoke_role','ravdic_admin_product_access_change','ravdic_admin_support_quality_rate','ravdic_append_my_support_message','ravdic_admin_bonus_grant','ravdic_mark_notification_read','ravdic_admin_catalog_change','ravdic_ai_catalog_admin_create','ravdic_ai_catalog_admin_update','ravdic_ai_record_price_evidence','ravdic_dialogue_send','ravdic_ai_price_propose_v1','ravdic_ai_price_decide_v1','ravdic_ai_media_catalog_bind_v1','ravdic_ai_media_catalog_update_v1'].map(name=>'/rest/v1/rpc/'+name)),rpcWrite=guardedRpcWrites.has(route);
      const disabledAdminWrites=new Set(['ravdic_grant_product_access','ravdic_restrict_product_access',...(config.rolesEnabled===true?[]:['ravdic_assign_role','ravdic_revoke_role'])].map(name=>'/rest/v1/rpc/'+name));
      if(disabledAdminWrites.has(route))throw safeError('admin mutation unavailable');
      if(authWrite||storageWrite||profileWrite||rpcWrite){
        if(route!==url.pathname)throw safeError('noncanonical API path');
        if(rpcWrite&&(method!=='POST'||url.search||url.hash||raw!==config.url+route))throw safeError('RPC mutation blocked');
        const h=new Headers(init?.headers??input?.headers), token=activeMutation?.token;
        const saved=activeStoredSession();
        if(!activeMutation||!token||activeMutation.gen!==gen||activeMutation.epoch!==authEpoch||Date.now()>=activeMutation.expires||h.get('authorization')!=='Bearer '+token||saved?.access_token!==token||saved?.user?.id!==activeMutation.owner)
          throw safeError('session mutation blocked');
        if(config.liveEnabled&&route==='/auth/v1/factors'&&method==='POST'&&!validMfaEnrollBody(init))throw safeError('MFA enrollment blocked');
        if(storageWrite&&!validAvatarWrite(url,raw,method,h,activeMutation.owner)&&!validCmsMediaWrite(url,raw,method,h,activeMutation.owner))throw safeError('storage mutation blocked');
        if(profileWrite&&(!validProfileWrite(url,raw,method,activeMutation.owner)||(config.liveEnabled&&!(config.profileTextEnabled===true&&validProfileTextBody(init,input)||config.avatarEnabled===true&&validAvatarProfileBody(init,activeMutation.owner)))))throw safeError('profile mutation blocked');
      }
      return fetcher.call(env,input,init);
    };
  }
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
    for(const entry of listeners)setTimeout(()=>{if(entry.active)entry.callback(event,next);},0);
  }
  async function init(options={}){
    // No configurable URL/key, including test overrides: only the client implementation is injectable.
    if(Object.keys(options).some(k=>!['createClient','remember'].includes(k)))throw Error('Only the configured RAVDIC Cloud is supported');
    if(options.remember!==undefined){if(singleton) return setRememberMe(options.remember);setPreference(options.remember);}
    if(singleton)return singleton;
    if(initializing)return initializing;
    const testFactory=allowTestFactory===true&&typeof options.createClient==='function';
    if(testFactory)testMake=options.createClient;
    if(options.createClient!==undefined&&!testFactory)throw Error('Client injection unavailable outside tests');
    if(!config.liveEnabled&&!testFactory){const disabled=new Error('RAVDIC live authentication is disabled pending reviewed release.');disabled.code='RAVDIC_LIVE_DISABLED';throw disabled;}
    if(!initializing)initializing=(async()=>{
      try{
        const make=testFactory?options.createClient:(await import(config.sdkUrl)).createClient;
        if(typeof make!=='function')throw Error('SDK unavailable');
        const selectedMode=mode(), gen=++generation;
        const random=env.crypto||globalThis.crypto;
        // A per-document SDK key prevents cross-tab BroadcastChannel tokens.
        // Physical sessionStorage key remains constant across a tab's navigation/callback.
        const sdkKey=selectedMode==='localStorage'?storageKey:tabStorageKey+'-'+random.randomUUID();
        clientMode=selectedMode;clientStorageKey=sdkKey;
        const c=make(config.url,publishableKey,{auth:{flowType:'pkce',detectSessionInUrl:false,persistSession:true,autoRefreshToken:true,storageKey:sdkKey,storage:makeStorage(selectedMode,sdkKey,gen)},global:{fetch:guardFetch(gen)}});
        if(!c||!c.auth)throw Error('SDK unavailable');
        trackSub=c.auth.onAuthStateChange((event,session)=>{if(generation===gen)track(event,session);})?.data?.subscription;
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
    if(typeof before.access_token!=='string'||!before.access_token)throw safeError('session');
    const d=await call('user verification',()=>c.auth.getUser(before.access_token));
    const after=await getSession();
    if(!validUser(d?.user)||d.user.id!==owner||after?.user?.id!==owner||after?.access_token!==before.access_token||authEpoch!==epoch)throw safeError('session changed');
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
  async function captureSessionBinding(expectedAccessToken){
    if(expectedAccessToken!==undefined&&(typeof expectedAccessToken!=='string'||!expectedAccessToken))throw safeError('session binding');
    const before=await getSession(),user=await getVerifiedUser(),after=await getSession();
    if(!validUser(user)||before?.user?.id!==user.id||after?.user?.id!==user.id||typeof after?.access_token!=='string'||!after.access_token||before.access_token!==after.access_token||(expectedAccessToken!==undefined&&expectedAccessToken!==after.access_token))throw safeError('session binding');
    const opaque=Object.freeze(Object.create(null)),expires=Math.min(Date.now()+300000,Number.isFinite(after.expires_at)?after.expires_at*1000:Infinity);
    if(Date.now()>=expires)throw safeError('session binding expired');
    bindings.set(opaque,{owner:user.id,token:after.access_token,gen:generation,epoch:authEpoch,expires,used:false});
    return opaque;
  }
  async function assertSessionBinding(binding){
    const grant=bindings.get(binding);
    if(!grant||grant.used||grant.gen!==generation||grant.epoch!==authEpoch||Date.now()>=grant.expires)throw safeError('session binding');
    const user=await getVerifiedUser(),session=await getSession();
    if(grant.used||grant.gen!==generation||grant.epoch!==authEpoch||Date.now()>=grant.expires||user?.id!==grant.owner||session?.user?.id!==grant.owner||session?.access_token!==grant.token)throw safeError('session binding');
    return user;
  }
  async function withVerifiedSession(binding,operation){
    if(typeof operation!=='function'||activeMutation)throw safeError('session mutation');
    await assertSessionBinding(binding);
    const grant=bindings.get(binding);
    if(activeMutation||grant.used||grant.gen!==generation||grant.epoch!==authEpoch||Date.now()>=grant.expires)throw safeError('session mutation');
    grant.used=true;activeMutation=grant;
    try{return await operation();}finally{activeMutation=null;grant.token=null;}
  }
  async function signOut(binding){
    const c=await init();
    try{
      if(binding!==undefined||await getSession()){
        const grant=binding===undefined?await captureSessionBinding():binding;
        // A caller-supplied preflight is never recaptured for a replacement session.
        const result=await withVerifiedSession(grant,()=>c.auth.signOut({scope:'local'}));
        if(result?.error||!result||!Object.hasOwn(result,'error'))throw Error();
      }
      if(await getSession())throw Error();
      return true;
    }catch{throw safeError('sign out');}
  }
  async function endOtherSessions(binding){
    if(config.sessionManagementEnabled!==true||!binding)throw safeError('other sessions disabled');
    try{const c=await init(),u=await assertSessionBinding(binding),proof=await captureSessionBinding();const result=await withVerifiedSession(binding,()=>c.auth.signOut({scope:'others'}));if(!result||!Object.hasOwn(result,'error')||result.error||(await assertSessionBinding(proof))?.id!==u.id)throw Error();return true;}catch{throw safeError('end other sessions');}
  }
  async function onAuthStateChange(callback){
    if(typeof callback!=='function')throw TypeError('Callback required');
    await init();const entry={callback,active:true};listeners.add(entry);
    return {unsubscribe(){entry.active=false;listeners.delete(entry);}};
  }
  return Object.freeze({config,init,getClient:init,setRememberMe,safeReturnUrl,getSession,getVerifiedUser,getProfile,getPermissions,getAssuranceLevel,captureSessionBinding,assertSessionBinding,withVerifiedSession,signOut,endOtherSessions,onAuthStateChange});
});
