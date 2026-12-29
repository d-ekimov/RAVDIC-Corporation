// Website-side adapter. The existing RAVDIC site must supply the official Supabase
// createClient factory and its reviewed public configuration. No CDN, provider secret,
// user password storage, desktop bearer, or automatic consent.
const tok=/^[A-Za-z0-9_-]{43}$/,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const prefix='ravdic-evoai-dedicated:';
function isolatedStorage(storage){return{getItem:k=>storage.getItem(prefix+k),setItem:(k,v)=>storage.setItem(prefix+k,v),removeItem:k=>storage.removeItem(prefix+k),clear:()=>{const keys=[];for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k?.startsWith(prefix))keys.push(k);}for(const k of keys)storage.removeItem(k);}};}
function safeRedirect(raw){const u=new URL(raw);if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.username||u.password||u.pathname!=='/callback'||u.hash||!/^\d+$/.test(u.port)||Number(u.port)<1024||Number(u.port)>65535||[...u.searchParams.keys()].length!==2||u.searchParams.getAll('code').length!==1||u.searchParams.getAll('state').length!==1||!tok.test(u.searchParams.get('code'))||!tok.test(u.searchParams.get('state')))throw Error('Неверный адрес возврата в EvoAI');return u.toString();}
function success(r,label){if(!r||r.error)throw Error(label);return r.data;}
export function createDedicatedLogin({createClient,authUrl,publicKey,origin,callbackPath,storage=sessionStorage,fetchImpl=fetch,navigate=url=>location.assign(url)}){
 const base=new URL(origin),auth=new URL(authUrl);
 if(base.protocol!=='https:'||base.pathname!=='/'||base.search||base.hash||base.username||base.password||auth.protocol!=='https:'||auth.search||auth.hash||auth.username||auth.password||!['/','/auth/v1'].includes(auth.pathname)||typeof createClient!=='function'||typeof publicKey!=='string'||publicKey.length<20||typeof callbackPath!=='string'||!/^\/[A-Za-z0-9/_-]+$/.test(callbackPath)||callbackPath.startsWith('//'))throw Error('Неверная конфигурация входа');
 const callback=new URL(callbackPath,base);if(callback.origin!==base.origin)throw Error('Неверный callback');
 const local=isolatedStorage(storage);
 const client=createClient(auth.origin,publicKey,{auth:{flowType:'pkce',persistSession:true,autoRefreshToken:false,detectSessionInUrl:true,storageKey:'ravdic-evoai-browser-v1',storage:local}});
 let context=null,verifiedFactorIds=[];
 async function loadContext(){const res=await fetchImpl(new URL('/evoai/consent/context',base),{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error'});if(!res.ok)throw Error('Запрос входа истёк или недоступен');const j=await res.json(),d=j?.data;if(j?.version!==1||!d||!['site','email'].includes(d.method)||!tok.test(d.csrf)||!Number.isSafeInteger(d.expiresAt)||d.expiresAt<=Date.now())throw Error('Неверный запрос входа');context=d;return{method:d.method,expiresAt:d.expiresAt};}
 async function signedIn(){const session=success(await client.auth.getSession(),'Не удалось проверить сессию')?.session;if(!session?.access_token)return{signedIn:false};const user=success(await client.auth.getUser(),'Не удалось подтвердить аккаунт')?.user;if(!user?.id||user.id!==session.user?.id)throw Error('Аккаунт не подтверждён');
  const aal=success(await client.auth.mfa.getAuthenticatorAssuranceLevel(),'Не удалось проверить двухфакторную защиту');if(!['aal1','aal2'].includes(aal?.currentLevel))throw Error('Уровень защиты неизвестен');
  if(aal.nextLevel==='aal2'&&aal.currentLevel!=='aal2'){const f=success(await client.auth.mfa.listFactors(),'Не удалось проверить способы подтверждения');verifiedFactorIds=(f?.totp??[]).filter(x=>x.status==='verified'&&uuid.test(x.id)).map(x=>x.id);return{signedIn:true,needsMfa:true,totpFactors:verifiedFactorIds.map(id=>({id})),unsupported:verifiedFactorIds.length===0};}
  verifiedFactorIds=[];return{signedIn:true,needsMfa:false,email:user.email??null};}
 async function startGoogle(){if(!context||context.method!=='site'||context.expiresAt<=Date.now())await loadContext();if(context.method!=='site')throw Error('Выберите разрешённый способ входа');
  local.clear();success(await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:callback.toString(),queryParams:{prompt:'select_account'}}}),'Не удалось открыть вход Google');}
 async function signInEmail({email,password,captchaToken}){if(!context||context.expiresAt<=Date.now())await loadContext();if(context.method!=='email'||typeof email!=='string'||typeof password!=='string'||!email||!password)throw Error('Неверный способ входа');local.clear();
  success(await client.auth.signInWithPassword({email,password,...(captchaToken?{options:{captchaToken}}:{})}),'Не удалось войти');return signedIn();}
 async function verifyTotp(factorId,code){if(!verifiedFactorIds.includes(factorId)||!/^\d{6}$/.test(code??''))throw Error('Введите код приложения-аутентификатора');success(await client.auth.mfa.challengeAndVerify({factorId,code}),'Код подтверждения не принят');return signedIn();}
 async function consent(decision){if(!['approve','deny'].includes(decision))throw Error('Нужно явное решение пользователя');if(!context||context.expiresAt<=Date.now())await loadContext();const authState=await signedIn();if(!authState.signedIn||authState.needsMfa)throw Error('Сначала подтвердите аккаунт и двухфакторный вход');
  const session=success(await client.auth.getSession(),'Не удалось проверить сессию')?.session;if(!session?.access_token)throw Error('Аккаунт не подтверждён');
  const res=await fetchImpl(new URL('/evoai/consent',base),{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'content-type':'application/json',authorization:'Bearer '+session.access_token},body:JSON.stringify({decision,csrf:context.csrf})});
  if(decision==='deny'){client.auth.stopAutoRefresh();local.clear();context=null;return{cancelled:true};}
  if(!res.ok)throw Error('Доступ к EvoAI не подтверждён');const j=await res.json();if(j?.version!==1||typeof j.data?.redirectUri!=='string')throw Error('Неверный ответ сервера');
  const target=safeRedirect(j.data.redirectUri);client.auth.stopAutoRefresh();local.clear();context=null;
  // Do not call signOut: doing so would revoke the dedicated upstream authority for the desktop.
  navigate(target);return{authorized:true};}
 return Object.freeze({loadContext,signedIn,startGoogle,signInEmail,verifyTotp,consent});
}
