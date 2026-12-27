const auth={"login": ["Вход", "Sign in"], "register": ["Регистрация", "Register"], "recovery": ["Восстановление пароля", "Password recovery"], "reset": ["Новый пароль", "New password"], "verify": ["Подтверждение почты", "Email verification"], "2fa": ["Двухфакторная защита", "Two-factor authentication"], "authorize": ["Подтверждение входа", "Authorize access"]};const account={"": ["Главная", "Overview"], "profile": ["Мой профиль", "My profile"], "security": ["Безопасность", "Security"], "wallet": ["RAVDIC Wallet", "RAVDIC Wallet"], "products": ["Мои продукты", "My products"], "subscriptions": ["Подписки", "Subscriptions"], "devices": ["Мои устройства", "My devices"], "connections": ["Связанные аккаунты", "Connected accounts"], "notifications": ["Уведомления", "Notifications"], "settings": ["Настройки", "Settings"], "support": ["Поддержка", "Support"], "dialogues": ["Сообщения администрации", "Administration messages"]};

const app=document.querySelector('#app'), script=document.currentScript, root=new URL('../../',script.src);let group=document.body.dataset.group,page=document.body.dataset.page,lang='ru';try{lang=localStorage.getItem('ravdic-ui-lang')==='en'?'en':'ru'}catch{};
const t=(ru,en)=>lang==='ru'?ru:en, name=(v)=>v[lang==='ru'?0:1], url=(g,p='')=>new URL(g+'/'+(p?p+'/':''),root).href;
const link=(g,p,label,cls='')=>`<a class="${cls}" href="${url(g,p)}" data-route="${g}:${p}">${label}</a>`;
const notice=()=>t('Демонстрационный режим. Сервер не подключён. Не вводите настоящие пароли.','Preview mode. Server not connected. Do not enter real passwords.');
const field=(label,type='text',extra='')=>`<label class="field"><span>${label}</span><input type="${type}" ${extra} autocomplete="off" required>${type==='password'?`<button type="button" class="eye" aria-label="${t('Показать пароль','Show password')}">◉</button>`:''}</label>`;
const action=(s)=>`<button class="primary" type="submit">${s}</button>`;
const brand=(s)=>`<div class="brand"><img src="${new URL('auth/assets/emblem.png',root)}" alt=""><strong>RAVDIC</strong><span>${s}</span></div>`;
const language=()=>`<button type="button" class="language" data-lang>◎ ${lang.toUpperCase()} ▾</button>`;
function renderAuth(){if(coreAuthBlocked()){app.innerHTML=`<div class="auth-layout"><section class="glass auth-card">${language()}${brand('AUTH')}<h1>${t('Доступ пока закрыт','Not enabled yet')}</h1><p role="status">${t('Регистрация и восстановление будут доступны после настройки почты.','Registration and recovery will be available after email setup.')}</p>${link('auth','login',name(auth.login),'outline')}</section></div>`;return;}let f='',title=name(auth[page]||auth.login);const email=()=>field(t('Электронная почта','Email'),'email'),pw=()=>field(t('Пароль','Password'),'password','minlength="8"');
if(page==='login')f=email()+pw()+`<div class="between"><label><input type="checkbox"> ${t('Запомнить меня','Remember me')}</label>${coreReadOnly()?'':link('auth','recovery',t('Забыли пароль?','Forgot password?'))}</div>`+action(t('Войти','Sign in'));
if(page==='register')f=field(t('Имя или никнейм','Display name'))+email()+pw()+field(t('Повторите пароль','Repeat password'),'password','minlength="8"')+action(t('Зарегистрироваться','Register'));
if(page==='recovery')f=email()+action(t('Отправить ссылку','Send recovery link'));
if(page==='reset')f=pw()+field(t('Повторите пароль','Repeat password'),'password','minlength="8"')+action(t('Сохранить пароль','Save password'));
if(page==='verify'||page==='2fa')f=field(t('Код подтверждения','Verification code'),'text','inputmode="numeric" pattern="[0-9]{6}" maxlength="6"')+action(t('Подтвердить','Verify'));
if(page==='authorize')f=`<p>${t('Подключение продукта станет доступно после настройки единого входа.','Product authorization will be available after SSO setup.')}</p>`;
app.innerHTML=`<div class="auth-layout"><section class="glass auth-card">${language()}${brand('AUTH')}<p class="subtitle">${t('Единая система авторизации RAVDIC','Unified RAVDIC authentication')}</p>${['login','register'].includes(page)?`<nav class="tabs">${link('auth','login',name(auth.login),page==='login'?'active':'')}${coreReadOnly()?'':link('auth','register',name(auth.register),page==='register'?'active':'')}</nav>`:`<h1>${title}</h1>`}<form>${f}<p class="feedback" role="status"></p></form>${page==='login'?`<div class="separator">${t('или продолжить через','or continue with')}</div><div class="social">${['Google','Discord','Telegram','Microsoft'].map(x=>`<button disabled title="${t('Не подключено','Not connected')}">${x}</button>`).join('')}</div>`:''}<p class="center">${page==='login'?(coreReadOnly()?'':link('auth','register',t('Нет аккаунта? Зарегистрироваться','No account? Register'))):link('auth','login',t('Вернуться ко входу','Back to sign in'))}</p><p class="preview">${notice()}</p>${link('account','',t('Посмотреть макет кабинета','Preview account'),'preview-link')}</section><footer class="glass benefits">${[t('Один аккаунт для всех продуктов','One account for all products'),t('Общая экосистема RAVDIC','Unified RAVDIC ecosystem'),t('Безопасность и защита данных','Security and data protection'),t('Синхронизация устройств','Device synchronization')].map((x,i)=>`<span><b>${['◇','▱','♧','↔'][i]}</b>${x}</span>`).join('')}</footer></div>`;}
const tile=(title,body)=>`<article class="glass tile"><h2>${title}</h2>${body}</article>`, unavailable=()=>`<p class="muted">${t('Будет доступно после подключения сервера.','Available after server integration.')}</p>`, btn=(s)=>`<button disabled>${s}</button>`;
function renderAccount(){let content='';const products=()=>`<div class="tiles">${[['AI Studio','web'],['EvoAI','apps'],['RAVDIC Games','games'],['RAVDIC Robotics','robotics']].map(([n,p])=>tile(n,`<a class="outline" href="${url(p)}">${t('Официальный сайт','Official website')}</a>`)).join('')}</div>`;
if(page==='')content=`<div class="tiles">${tile('RAVDIC Wallet',`<div class="balance">— ₽</div>${unavailable()}`)}${tile(t('Безопасность','Security'),link('account','security',t('Настройки безопасности','Security settings'),'outline'))}</div><h2>${t('Наши продукты','Our products')}</h2>${products()}`;
if(page==='profile')content=tile(t('Личные данные','Personal details'),`<form>${field(t('Имя','Name'))}${field(t('Имя пользователя','Username'))}${field(t('О себе','About me'))}${action(t('Сохранить','Save'))}<p class="feedback" role="status"></p></form>`);
if(page==='security')content=tile(t('Пароль и защита','Password and protection'),link('auth','recovery',t('Восстановление пароля','Password recovery'),'outline')+link('auth','2fa','2FA','outline')+unavailable());
if(page==='wallet')content=tile(t('Баланс','Balance'),'<div class="balance">— ₽</div>'+btn(t('Пополнить','Top up'))+unavailable())+tile(t('История операций','Transaction history'),unavailable());
if(page==='products')content=products();
if(page==='connections')content=tile(t('Подключения','Connections'),['Google','Telegram','Discord','Microsoft'].map(x=>`<div class="between service"><span>${x}</span>${btn(t('Подключить','Connect'))}</div>`).join('')+unavailable());
if(page==='settings')content=tile(t('Язык интерфейса','Interface language'),language())+tile(t('Конфиденциальность','Privacy'),unavailable());
if(['subscriptions','devices','notifications','support','dialogues'].includes(page))content=tile(name(account[page]),unavailable());
app.innerHTML=`<div class="dashboard"><aside class="glass sidebar">${brand('ACCOUNT')}<nav>${Object.entries(account).filter(([p])=>p!=='dialogues'||cloud()?.config?.dialoguesEnabled===true).map(([p,n])=>link('account',p,name(n),p===page?'active':'')).join('')}</nav>${link('auth','login',t('К странице входа','Back to sign in'))}</aside><section class="workspace"><header class="glass topbar"><span>RAVDIC ACCOUNT</span>${language()}</header><p class="preview">${notice()}</p><h1>${name(account[page]||account[''])}</h1>${content}</section></div>`;}
const cloud=()=>window.RAVDICCloud;
let client=null,accountSubject=null,subscribed=false,active=false,epoch=0,recoveryGrant=null,captchaId=null,captchaToken=null,callbackAttempted=false;
const pendingReturn='ravdic-return-v1';
const warn=()=>t('Сервис пока недоступен.','Service unavailable.');
const feedback=(msg)=>{const f=app.querySelector('.feedback');if(f)f.textContent=msg;};
const checked=(result)=>{if(result?.error)throw result.error;return result?.data??result;};
const clean=()=>history.replaceState(history.state,'',location.pathname);
const proof=async()=>{const v=checked(await cloud().getVerifiedUser());return v?.user??v;};
const aal=async()=>checked(await cloud().getAssuranceLevel());
const config=()=>coreReadOnly()?(cloud()?.config?.authUi??{}):(window.RAVDIC_AUTH_UI_CONFIG??{});
const coreReadOnly=()=>cloud()?.config?.releaseMode==='core-readonly';
const coreAuthBlocked=()=>group==='auth'&&coreReadOnly()&&!['login','authorize','2fa'].includes(page);
const authSdk=()=>client.auth;
function nextUrl(){const saved=sessionStorage.getItem(pendingReturn);return cloud().safeReturnUrl(saved??url('account'))||url('account');}
async function finish(tag=epoch){if(tag!==epoch)throw Error();const u=await proof(),a=await aal();if(tag!==epoch||!u?.id||!u.email_confirmed_at||!a?.currentLevel)throw Error();if(a.nextLevel==='aal2'&&a.currentLevel!=='aal2'){location.replace(url('auth','2fa'));return;}const dst=nextUrl();sessionStorage.removeItem(pendingReturn);location.replace(dst);}
function password(v){return v.length>=8&&/[a-z]/.test(v)&&/[A-Z]/.test(v)&&/[0-9]/.test(v)&&/[^a-zA-Z0-9\s]/.test(v);}
const humanPages=new Set(['login','register','recovery','verify']);
let resentAt=0;
const marker=()=>{const token=captchaToken;captchaToken=null;if(captchaId!==null)window.turnstile?.reset(captchaId);if(!token)throw Error('captcha');return token;};
function mountCaptcha(form,tag){if(!humanPages.has(page))return;const key=config().turnstileSiteKey;if(!key)return;
 const box=document.createElement('div');box.className='auth-captcha';form.insertBefore(box,form.querySelector('.feedback'));
 const mount=()=>{if(tag!==epoch||!window.turnstile)return;captchaId=window.turnstile.render(box,{sitekey:key,size:box.clientWidth>=300?'normal':'compact',callback:token=>{if(tag===epoch)captchaToken=token;},'expired-callback':()=>{if(tag===epoch)captchaToken=null;},'error-callback':()=>{if(tag===epoch)captchaToken=null;}});};
 if(window.turnstile)mount();else{let s=document.querySelector('[data-ravdic-turnstile]');if(!s){s=document.createElement('script');s.dataset.ravdicTurnstile='1';s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';s.async=true;document.head.append(s);}s.addEventListener('load',mount,{once:true});}}
let pendingCallback=null,callbackMalformed=false;
function readCallback(){const q=new URLSearchParams(location.search),frag=new URLSearchParams(String(location.hash??'').replace(/^#/,''));const keys=['code','token_hash','access_token','refresh_token','error','error_code','error_description','type'];const legacy=['access_token','refresh_token','token_hash','code'].some(k=>frag.has(k)||q.has(k)&&['access_token','refresh_token'].includes(k));const present=keys.some(k=>q.has(k))||legacy;if(!present)return;clean();if(legacy||!['verify','reset','authorize'].includes(page)||keys.some(k=>q.getAll(k).length>1)||q.has('error')||q.has('error_code')||q.has('error_description')||Number(q.has('code'))+Number(q.has('token_hash'))!==1||!((q.get('code')??q.get('token_hash'))||'').trim()){callbackMalformed=true;return;}pendingCallback=q;}
function invalidate(){recoveryGrant=null;pendingCallback=null;accountSubject=null;++epoch;app.replaceChildren();}
async function guardedMfa(binding,u,tag,operation,rotates=false){if(tag!==epoch||(await cloud().assertSessionBinding(binding))?.id!==u.id||tag!==epoch)throw Error('session');const stable=await cloud().captureSessionBinding();const check=await cloud().captureSessionBinding();if((await cloud().assertSessionBinding(binding))?.id!==u.id||tag!==epoch)throw Error('session');const result=checked(await cloud().withVerifiedSession(stable,operation));if(tag!==epoch)throw Error('session');if(rotates){const returned=result?.access_token??result?.session?.access_token;if(typeof returned!=='string'||!returned)throw Error('session');const next=await cloud().captureSessionBinding(returned);if((await cloud().assertSessionBinding(next))?.id!==u.id)throw Error('session');}else if((await cloud().assertSessionBinding(check))?.id!==u.id)throw Error('session');if(tag!==epoch)throw Error('session');return result;}
async function consumeRecovery(tag,value){const grant=recoveryGrant;recoveryGrant=null;if(!grant||tag!==epoch||Date.now()>=grant.expires)throw Error('session');if((await cloud().assertSessionBinding(grant.binding))?.id!==grant.owner||tag!==epoch)throw Error('session');checked(await cloud().withVerifiedSession(grant.binding,()=>authSdk().updateUser({password:value})));}
function subscribe(){if(subscribed)return;subscribed=true;Promise.resolve(cloud().onAuthStateChange((event,subject)=>{if(event==='INITIAL_SESSION')return;recoveryGrant=null;if(group==='account'){invalidate();if(event==='SIGNED_OUT')location.replace(url('auth','login'));else render();}else if(page==='reset'){const form=app.querySelector('form');for(const b of form?.querySelectorAll('button[type=submit]')??[])b.disabled=true;}})).catch(()=>{subscribed=false;recoveryGrant=null;});}

async function callback(tag){if(callbackAttempted)return;callbackAttempted=true;if(callbackMalformed)throw Error();const params=pendingCallback;pendingCallback=null;if(!params)return;const code=params.get("code"),hash=params.get("token_hash");
 const api=authSdk();if(code&&hash)throw Error();let result;
 const emailFlow=page==='verify'&&(params.get('type')==='email_change'||sessionStorage.getItem(emailChangeFlow));if(emailFlow){sessionStorage.removeItem(emailChangeFlow);throw Error('email_review_required');}if(code){result=checked(await api.exchangeCodeForSession(code));if(page==='reset'&&result?.redirectType!=='recovery'&&result?.redirectType!=='PASSWORD_RECOVERY')throw Error();}else{if(!['reset','verify'].includes(page)||params.get('type')!==(page==='reset'?'recovery':'email'))throw Error();result=checked(await api.verifyOtp({token_hash:hash,type:params.get('type')}));}
 if(page==="reset"){if(tag!==epoch||typeof result?.session?.access_token!=="string")throw Error();const binding=await cloud().captureSessionBinding(result.session.access_token),u=await cloud().assertSessionBinding(binding);if(tag!==epoch||!u?.id)throw Error();recoveryGrant={binding,owner:u.id,expires:Date.now()+600000};return;}await finish(tag);}
async function submitLive(form){const p=page,tag=epoch; if(active||group!=='auth'||coreAuthBlocked())return; const fields=[...form.querySelectorAll('input:not([type=checkbox])')].map(i=>i.value);const api=authSdk();active=true;for(const b of form.querySelectorAll('button[type=submit]'))b.disabled=true;feedback(t('Подождите…','Working…'));try{
 if(p==='login'){await cloud().setRememberMe(form.querySelector('input[type=checkbox]').checked);client=await cloud().init();checked(await authSdk().signInWithPassword({email:fields[0],password:fields[1],options:{captchaToken:marker()}}));await finish(tag);}
 if(p==='register'){if(!password(fields[2])||fields[2]!==fields[3])throw Error('password');const token=marker();await api.signUp({email:fields[1],password:fields[2],options:{captchaToken:token,emailRedirectTo:url('auth','verify'),data:{display_name:fields[0]}}});feedback(t('Если адрес подходит, проверьте почту.','If the address is eligible, check your inbox.'));}
 if(p==='recovery'){const token=marker();await api.resetPasswordForEmail(fields[0],{redirectTo:url('auth','reset'),captchaToken:token});feedback(t('Если аккаунт существует, письмо будет отправлено.','If eligible, you will receive an email.'));}
 if(p==='reset'){if(!password(fields[0])||fields[0]!==fields[1])throw Error('password');await consumeRecovery(tag,fields[0]);if(tag===epoch){feedback(t('Пароль изменён. Войдите заново.','Password changed. Sign in again.'));location.replace(url('auth','login'));}}
 if(p==='verify'){checked(await api.verifyOtp({email:fields[0],token:fields[1],type:'email',options:{captchaToken:marker()}}));await finish(tag);}
 if(p==='2fa'){const binding=await cloud().captureSessionBinding(),u=await cloud().assertSessionBinding(binding);if(!u?.id||tag!==epoch)throw Error();const v=await guardedMfa(binding,u,tag,()=>api.mfa.listFactors());const available=totpFactors(v).filter(x=>x.status==='verified');const selected=form.querySelector('[data-mfa-factor]')?.value;const id=selected?available.find(x=>x.id===selected)?.id:available[0]?.id;if(!id)throw Error();await guardedMfa(binding,u,tag,()=>api.mfa.challengeAndVerify({factorId:id,code:fields[0]}),true);await finish(tag);}
 }catch(e){if(tag===epoch)feedback(e.message==='captcha'?t('Подтвердите проверку безопасности.','Complete the security check.'):e.message==='password'?t('Проверьте совпадение и требования к паролю.','Check password matching and requirements.'):t('Не удалось завершить. Проверьте данные или срок действия ссылки.','Could not complete the request. Check your details or link expiry.'));}finally{active=false;for(const b of form.querySelectorAll('button[type=submit]'))b.disabled=false;}}
const PROFILE_KEYS=['display_name','username','bio','language','timezone'];
const length=v=>Array.from(v).length;
function profilePayload(values){const v={};for(const k of PROFILE_KEYS){if(typeof values[k]!=='string')throw Error('profile');v[k]=values[k];}
v.display_name=v.display_name.trim();v.username=v.username.trim()||null;
if(length(v.display_name)<1||length(v.display_name)>80||v.username!==null&&!/^[a-z0-9_]{3,24}$/.test(v.username)||length(v.bio)>500||!['ru','en'].includes(v.language)||length(v.timezone)<1||length(v.timezone)>100)throw Error('profile');
return v;}
async function currentOwner(u,tag){if(tag!==epoch||accountSubject!==u.id)throw Error('session');const verified=await proof();if(tag!==epoch||accountSubject!==u.id||verified?.id!==u.id)throw Error('session');}
async function ownedData(u,tag,table,columns,order,limit=100){await currentOwner(u,tag);let q=client.from(table).select(columns).eq('user_id',u.id);if(order)q=q.order(order,{ascending:false});const rows=checked(await q.limit(limit));await currentOwner(u,tag);if(!Array.isArray(rows)||rows.some(row=>row?.user_id!==u.id))throw Error('scope');return rows;}
const profileTextReady=()=>!coreReadOnly()||cloud()?.config?.profileTextEnabled===true;
async function saveProfile(u,tag,values,stamp){if(!profileTextReady())throw Error('disabled');const payload=profilePayload(values);if(typeof stamp!=='string'||!stamp)throw Error('profile');await currentOwner(u,tag);const binding=await cloud().captureSessionBinding();const row=await guardedMfa(binding,u,tag,()=>client.from('ravdic_profiles').update(payload).eq('user_id',u.id).eq('updated_at',stamp).select('user_id,updated_at,display_name,username,bio,language,timezone').maybeSingle());await currentOwner(u,tag);if(!row||row.user_id!==u.id)throw Error('profile');return row;}
function appendText(parent,value){const p=document.createElement('p');p.textContent=value;parent.append(p);return p;}
const AVATAR_MAX=10485760;
const AVATAR_EXT={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const avatarReady=()=>cloud()?.config?.environment==='production-planned'&&cloud()?.config?.liveEnabled===true&&(coreReadOnly()?cloud()?.config?.avatarEnabled===true:config().reviewedPublicAvatar===true);
function avatarOrigin(){const origin=new URL(cloud().config.url).origin;if(origin!=='https://zzjfceazpjpavnyyigek.supabase.co')throw Error('avatar');return origin;}
function avatarUrl(value,owner){try{if(typeof value!=='string'||!UUID.test(owner))return null;const uri=new URL(value),base=avatarOrigin();if(uri.origin!==base||uri.username||uri.password||uri.search||uri.hash)return null;const prefix='/storage/v1/object/public/avatars/'+owner+'/';if(!uri.pathname.startsWith(prefix)||!new RegExp('^[A-Za-z0-9][A-Za-z0-9_.-]{0,180}\\.(?:jpg|jpeg|png|webp|gif)$','i').test(uri.pathname.slice(prefix.length))||uri.pathname.includes('..'))return null;return uri.href===value?value:null;}catch{return null;}}
async function inspectAvatar(file){const ext=AVATAR_EXT[file?.type];if(!Object.hasOwn(AVATAR_EXT,file?.type)||!Number.isSafeInteger(file.size)||file.size<12||file.size>AVATAR_MAX||typeof file.slice!=='function')throw Error('avatar');const header=new Uint8Array(await file.slice(0,12).arrayBuffer());if(header.length!==12)throw Error('avatar');const matches=bytes=>bytes.every((x,i)=>header[i]===x);const chars=(offset,len)=>String.fromCharCode(...header.slice(offset,offset+len));const good=file.type==='image/jpeg'?matches([255,216,255]):file.type==='image/png'?matches([137,80,78,71,13,10,26,10]):file.type==='image/webp'?chars(0,4)==='RIFF'&&chars(8,4)==='WEBP':file.type==='image/gif'&&['GIF87a','GIF89a'].includes(chars(0,6));if(!good)throw Error('avatar');return ext;}
async function uploadAvatar(u,tag,file,stamp,confirmed,binding){if(!avatarReady()||confirmed!==true||!UUID.test(u.id)||typeof stamp!=='string'||!stamp)throw Error('disabled');await currentOwner(u,tag);if((await cloud().assertSessionBinding(binding))?.id!==u.id)throw Error("session");const ext=await inspectAvatar(file);const random=window.crypto.randomUUID();if(!UUID.test(random))throw Error('avatar');const path=u.id+'/'+random+'.'+ext;const publicUrl=avatarOrigin()+'/storage/v1/object/public/avatars/'+path;if(!avatarReady()||!avatarUrl(publicUrl,u.id))throw Error('disabled');
 const result=await guardedMfa(binding,u,tag,()=>client.storage.from('avatars').upload(path,file,{contentType:file.type,upsert:false}));if(result?.path!==path)throw Error('avatar');
 if(!avatarReady())throw Error('disabled');try{const row=await guardedMfa(binding,u,tag,()=>client.from('ravdic_profiles').update({avatar_url:publicUrl}).eq('user_id',u.id).eq('updated_at',stamp).select('user_id,avatar_url,updated_at').maybeSingle());if(!row||row.user_id!==u.id||row.avatar_url!==publicUrl||typeof row.updated_at!=='string')throw Error('profile');return row;}catch{throw Error('avatar_profile_unconfirmed');}}
function avatarPanel(form,u,tag,info,getStamp,onSaved,binding){const panel=document.createElement('section');form.append(panel);appendText(panel,t('Фото профиля','Profile avatar'));const image=avatarUrl(info.avatar_url,u.id);if(image){const img=document.createElement('img');img.className='profile-avatar';img.alt=t('Фото профиля','Profile avatar');img.src=image;panel.append(img);}if(!avatarReady()){appendText(panel,t('Загрузка фото пока недоступна.','Avatar upload is not enabled.'));return;}
 const note=appendText(panel,t('Фото будет доступно любому, у кого есть ссылка. JPG, PNG, WebP или GIF, до 10 МБ. Не загружайте конфиденциальные изображения.','Anyone with the URL can view this avatar. JPG, PNG, WebP or GIF, up to 10 MB. Do not upload confidential images.'));
 const label=document.createElement('label'),pick=document.createElement('input');pick.type='file';pick.accept='image/jpeg,image/png,image/webp,image/gif';pick.setAttribute('aria-label',t('Выберите изображение','Choose image'));label.append(pick);panel.append(label);const out=appendText(panel,'');out.setAttribute('role','status');
 const button=document.createElement('button');button.type='button';button.textContent=t('Загрузить публичное фото','Upload public avatar');panel.append(button);button.onclick=async()=>{if(active||tag!==epoch||!pick.files?.[0])return;if(!window.confirm(t('Подтвердите публикацию этого изображения по общедоступной ссылке.','Confirm that this image may be publicly accessible by its URL.')))return;const file=pick.files[0];pick.value='';active=true;button.disabled=true;try{const row=await uploadAvatar(u,tag,file,getStamp(),true,binding);onSaved(row.updated_at);if(tag===epoch){out.textContent=t('Фото сохранено.','Avatar saved.');render();}}catch(e){if(tag===epoch)out.textContent=e.message==='avatar_profile_unconfirmed'?t('Изменение профиля не подтверждено. Обновите страницу. Файл может остаться загруженным.','Profile change unconfirmed. Refresh the page. The file may remain uploaded.'):t('Фото профиля не изменено. Загруженный файл может остаться в хранилище.','Profile avatar was not changed. An uploaded file may remain in storage.');}finally{active=false;button.disabled=false;}};}

async function profilePanel(form,u,tag){form.replaceChildren();const info=checked(await cloud().getProfile());await currentOwner(u,tag);appendText(form,t('Почта: ','Email: ')+(u.email??''));if(!info||info.user_id!==u.id){appendText(form,warn());return;}
 const labels={display_name:t('Имя','Name'),username:t('Имя пользователя','Username'),bio:t('О себе','About'),language:t('Язык','Language'),timezone:t('Часовой пояс','Timezone')};
 if(!profileTextReady()){for(const k of PROFILE_KEYS)appendText(form,labels[k]+': '+(info[k]??'-'));const image=avatarUrl(info.avatar_url,u.id);if(image){const img=document.createElement('img');img.className='profile-avatar';img.alt=t('Фото профиля','Profile avatar');img.src=image;form.append(img);}appendText(form,t('Редактирование пока недоступно.','Editing is not enabled yet.'));form.onsubmit=e=>e.preventDefault();return;}
 let stamp=info.updated_at;const binding=await cloud().captureSessionBinding();await currentOwner(u,tag);if((await cloud().assertSessionBinding(binding))?.id!==u.id)return;avatarPanel(form,u,tag,info,()=>stamp,v=>{stamp=v;},binding);const controls={};for(const k of PROFILE_KEYS){const label=document.createElement('label');label.className='field';label.textContent=labels[k];const input=document.createElement(k==='bio'?'textarea':k==='language'?'select':'input');if(k==='language'){for(const [v,caption] of [['ru','Русский'],['en','English']]){const opt=document.createElement('option');opt.value=v;opt.textContent=caption;input.append(opt);}}if(k==='display_name')input.maxLength=80;if(k==='username'){input.maxLength=24;input.placeholder='username_123';}if(k==='bio')input.maxLength=500;if(k==='timezone'){input.maxLength=100;input.placeholder='Europe/Moscow';}input.value=info[k]??'';input.setAttribute('aria-label',labels[k]);label.append(input);form.append(label);controls[k]=input;}
 const save=document.createElement('button');save.type='submit';save.className='primary';save.textContent=t('Сохранить','Save');form.append(save);const out=appendText(form,'');out.setAttribute('role','status');
 form.onsubmit=async e=>{e.preventDefault();if(active||tag!==epoch)return;active=true;save.disabled=true;try{const values=Object.fromEntries(PROFILE_KEYS.map(k=>[k,controls[k].value]));const row=await saveProfile(u,tag,values,stamp);stamp=row.updated_at;out.textContent=t('Сохранено.','Saved.');}catch{if(tag===epoch)out.textContent=t('Сохранение не подтверждено. Проверьте имя пользователя, часовой пояс и обновите страницу.','Save not confirmed. Check username, timezone and refresh the page.');}finally{active=false;save.disabled=false;}};}
function minor(value){if(typeof value==='number')return Number.isSafeInteger(value)?String(value):null;return typeof value==='string'&&/^-?[0-9]{1,19}$/.test(value)?value:null;}

const bonusWalletReady=()=>cloud()?.config?.bonusEnabled===true;
function walletFormat(value,units){if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(value)||!Number.isInteger(units)||units<0||units>4)return null;const s=value.padStart(units+1,'0');return units?s.slice(0,-units)+(lang==='ru'?',':'.')+s.slice(-units):s}
async function bonusWalletBalances(u,tag,p){
 await currentOwner(u,tag);const binding=await cloud().captureSessionBinding();await currentOwner(u,tag);
 const rows=await guardedMfa(binding,u,tag,()=>client.rpc('ravdic_get_my_bonus_balances',{}));if(tag!==epoch)return;
 if(!Array.isArray(rows)||rows.length>100||rows.some(r=>!r||typeof r.currency_code!=='string'||!/^[A-Z]{3}$/.test(r.currency_code)||!['bonus_minor','bonus_reserved_minor','cash_minor','cash_reserved_minor'].every(k=>walletFormat(r[k],r.minor_units)!==null)))throw Error('wallet');
 if(!rows.length)appendText(p,t('Денежный баланс и бонусы: 0.','Cash and bonus balance: 0.'));
 for(const r of rows){
  const card=document.createElement('article');card.className='support-card';appendText(card,r.currency_code);
  appendText(card,t('Денежные средства: ','Cash funds: ')+walletFormat(r.cash_minor,r.minor_units));
  appendText(card,t('Бонусные средства: ','Bonus funds: ')+walletFormat(r.bonus_minor,r.minor_units));
  if(r.cash_reserved_minor!=='0'||r.bonus_reserved_minor!=='0')appendText(card,t('Зарезервировано (деньги / бонусы): ','Reserved (cash / bonus): ')+walletFormat(r.cash_reserved_minor,r.minor_units)+' / '+walletFormat(r.bonus_reserved_minor,r.minor_units));
  p.append(card);
 }
 appendText(p,t('Бонусы не являются реальными деньгами. Пополнение и расходование пока не включены.','Bonuses are not real money. Top-ups and spending are not enabled.'));
 return new Map(rows.map(r=>[r.currency_code,r.minor_units]));
}


const noticesReady=()=>cloud()?.config?.notificationsEnabled===true;
const noticeKinds=new Set(['support_reply','support_resolved','bonus_grant','product_access','admin_message','user_dialogue_reply']);
const noticeKind=k=>({support_reply:t('Новый ответ поддержки','New support reply'),support_resolved:t('Обращение закрыто','Support ticket closed'),bonus_grant:t('Начислены бонусные средства','Bonus funds granted'),product_access:t('Доступ к продукту обновлён','Product access updated'),admin_message:t('Новое сообщение администрации','New administration message'),user_dialogue_reply:t('Ответ пользователя на сообщение','User replied to a dialogue')})[k];
const noticePage=k=>({support_reply:'support',support_resolved:'support',bonus_grant:'wallet',product_access:'products',admin_message:'dialogues'})[k];
async function noticeRead(binding,u,tag,page){
 if(!noticesReady()||!Number.isInteger(page)||page<0||page>4000)throw Error('disabled');await currentOwner(u,tag);
 const x=await guardedMfa(binding,u,tag,()=>client.rpc('ravdic_get_my_notifications',{p_limit:25,p_offset:page*25}));
 if(!x||typeof x.unread!=='string'||!/^(0|[1-9][0-9]*)$/.test(x.unread)||!Array.isArray(x.rows)||x.rows.length>25||x.rows.some(r=>!r||!UUID.test(r.notification_id)||!noticeKinds.has(r.kind)||typeof r.created_at!=='string'||!Number.isFinite(Date.parse(r.created_at))||r.read_at!==null&&(typeof r.read_at!=='string'||!Number.isFinite(Date.parse(r.read_at)))))throw Error('notification_response');
 return x;
}
async function noticeMark(binding,u,tag,id){
 if(!noticesReady()||!UUID.test(id))throw Error('disabled');await currentOwner(u,tag);
 const ok=await guardedMfa(binding,u,tag,()=>client.rpc('ravdic_mark_notification_read',{p_id:id}));if(ok!==true)throw Error('not confirmed');
}
async function notificationAccount(u,tag){
 if(!noticesReady()||!['','notifications'].includes(page))return;
 const workspace=app.querySelector('.workspace');if(!workspace)return;
 const binding=await cloud().captureSessionBinding();await currentOwner(u,tag);if(tag!==epoch)return;
 const home=page==='',tile=home?document.createElement('article'):workspace.querySelector('.tile');if(!tile)return;
 if(home){tile.className='glass tile';const h=document.createElement('h2');h.textContent=t('Уведомления','Notifications');tile.append(h);workspace.append(tile);}
 else tile.querySelector('.muted')?.remove();
 const status=appendText(tile,'');status.setAttribute('role','status');const list=document.createElement('div');list.className='support-list';tile.append(list);
 const controls=document.createElement('div');controls.className='between';tile.append(controls);let current=0,busy=false;
 const prev=document.createElement('button'),next=document.createElement('button'),refresh=document.createElement('button');
 for(const [b,l] of [[refresh,t('Обновить','Refresh')],[prev,t('Назад','Previous')],[next,t('Далее','Next')]]){b.type='button';b.textContent=l;if(!home||b===refresh)controls.append(b)}
 function renderNotice(r){const card=document.createElement('article');card.className='support-card';const h=document.createElement('h3');h.textContent=noticeKind(r.kind);card.append(h);const stamp=appendText(card,new Date(r.created_at).toLocaleString(lang==='ru'?'ru-RU':'en-GB'));stamp.className='muted';appendText(card,r.read_at?t('Прочитано','Read'):t('Новое','New'));
 const a=document.createElement('a');a.className='outline';a.href=r.kind==='user_dialogue_reply'?url('admin')+'#dialogues':url('account',noticePage(r.kind));a.textContent=t('Открыть раздел','Open section');card.append(a);
 if(!r.read_at&&!home){const mark=document.createElement('button');mark.type='button';mark.textContent=t('Отметить прочитанным','Mark as read');card.append(mark);mark.onclick=async()=>{if(busy||active||tag!==epoch)return;busy=true;active=true;mark.disabled=true;try{await noticeMark(binding,u,tag,r.notification_id);busy=false;active=false;await load(current)}catch{if(tag===epoch)status.textContent=t('Не удалось подтвердить прочтение. Обновите список.','Read status not confirmed. Refresh the list.');}finally{busy=false;active=false;mark.disabled=false;}};}
 return card;}
 async function load(index){if(busy||tag!==epoch)return;busy=true;prev.disabled=next.disabled=refresh.disabled=true;try{const x=await noticeRead(binding,u,tag,index);if(tag!==epoch)return;current=index;status.textContent=t('Непрочитанных: ','Unread: ')+x.unread;list.replaceChildren();if(!home){for(const r of x.rows)list.append(renderNotice(r));if(!x.rows.length)appendText(list,t('Уведомлений нет.','No notifications.'));}else{const a=document.createElement('a');a.className='outline';a.href=url('account','notifications');a.textContent=t('Все уведомления','All notifications');list.append(a);}prev.disabled=index===0;next.disabled=x.rows.length!==25;}catch{if(tag===epoch){list.replaceChildren();status.textContent=t('Не удалось загрузить уведомления.','Unable to load notifications.');}}finally{busy=false;refresh.disabled=false;}}
 refresh.onclick=()=>load(current);prev.onclick=()=>load(Math.max(0,current-1));next.onclick=()=>load(current+1);await load(0);
}

async function accountData(u,tag){const workspace=app.querySelector('.workspace');if(!workspace)return;let walletPrecisions=new Map();
 const add=(title)=>{const a=document.createElement('article');a.className='glass tile';const h=document.createElement('h2');h.textContent=title;a.append(h);workspace.append(a);return a;};
 if(page==='products'||page===''){const p=add(t('Мой доступ к продуктам','My product access'));try{const rows=await ownedData(u,tag,'ravdic_user_products','user_id,product_key,access_status,expires_at','granted_at');if(tag!==epoch)return;if(!rows.length)appendText(p,t('Нет записей о доступе.','No access records.'));for(const r of rows)appendText(p,String(r.product_key)+': '+String(r.access_status)+(r.expires_at?' / '+r.expires_at:''));}catch{if(tag===epoch)appendText(p,warn());}}
 if(page==='wallet'||page===''){const old=workspace.querySelector('.balance')?.closest('.tile');const p=old??add(t('Баланс по валютам (в минимальных единицах)','Balances by currency (minor units)'));if(old){old.querySelector('.balance')?.remove();old.querySelector('.muted')?.remove();if(!bonusWalletReady())appendText(old,t('Суммы в минимальных единицах валют.','Amounts in currency minor units.'));}try{if(bonusWalletReady()){walletPrecisions=await bonusWalletBalances(u,tag,p)||new Map();}else{const rows=await ownedData(u,tag,'ravdic_wallets','user_id,currency_code,balance_minor,reserved_minor');if(tag!==epoch)return;if(!rows.length)appendText(p,t('Нет записей о кошельке.','No wallet records.'));for(const r of rows){const a=minor(r.balance_minor),b=minor(r.reserved_minor);appendText(p,String(r.currency_code)+': '+(a??warn())+' / '+t('зарезервировано: ','reserved: ')+(b??warn()));}}}catch{if(tag===epoch)appendText(p,warn());}
 if(page==='wallet'){const ledger=workspace.querySelectorAll('.tile')[1]??add(t('Последние операции (в минимальных единицах)','Recent transactions (minor units)'));ledger.querySelector('.muted')?.remove();appendText(ledger,bonusWalletReady()?t('Последние 50 записей.','Latest 50 records.'):t('Последние 50 записей, суммы в минимальных единицах.','Latest 50 records, amounts in minor units.'));try{const rows=await ownedData(u,tag,'ravdic_wallet_ledger','user_id,currency_code,operation_type,amount_minor,created_at','created_at',50);if(tag!==epoch)return;if(!rows.length)appendText(ledger,t('Нет записей об операциях.','No transaction records.'));for(const r of rows){const raw=minor(r.amount_minor);let formatted=raw??warn();if(bonusWalletReady()&&raw!==null){const negative=raw.startsWith('-'),value=walletFormat(negative?raw.slice(1):raw,walletPrecisions.get(r.currency_code));formatted=value===null?raw+' '+t('мин. ед.','minor units'):(negative?'-':'+')+value;}appendText(ledger,String(r.created_at)+' / '+(bonusWalletReady()&&r.operation_type==='adjustment'?t('Бонусное начисление / корректировка','Bonus grant / correction'):String(r.operation_type))+' / '+formatted+' '+String(r.currency_code));}}catch{if(tag===epoch)appendText(ledger,warn());}}}}

const emailChangeFlow='ravdic-email-change-v1';
const emailSecurityReady=()=>!coreReadOnly()&&cloud()?.config?.environment==="production-planned"&&cloud()?.config?.liveEnabled===true&&config().reviewedEmailSecurity===true&&config().crossDeviceEmailVerified===true;
function requireEmailSecurity(){if(!emailSecurityReady())throw Error('disabled');}
async function requestNonce(u,tag){requireEmailSecurity();await currentOwner(u,tag);const binding=await cloud().captureSessionBinding();await guardedMfa(binding,u,tag,()=>authSdk().reauthenticate());return {owner:u.id,binding,expires:Date.now()+600000,used:false};}
async function changePassword(u,tag,challenge,newPassword,repeat,nonce){requireEmailSecurity();if(!challenge||challenge.owner!==u.id||challenge.used||Date.now()>=challenge.expires||!password(newPassword)||newPassword!==repeat||typeof nonce!=='string'||!/^[0-9]{6,8}$/.test(nonce))throw Error('password');await currentOwner(u,tag);requireEmailSecurity();challenge.used=true;await guardedMfa(challenge.binding,u,tag,()=>authSdk().updateUser({password:newPassword,nonce}));}
async function changeEmail(u,tag,email){requireEmailSecurity();if(typeof email!=='string'||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.toLowerCase()===String(u.email).toLowerCase())throw Error('email');await currentOwner(u,tag);requireEmailSecurity();const redirect=url('auth','verify');if(new URL(redirect).origin!==location.origin)throw Error('redirect');sessionStorage.setItem(emailChangeFlow,JSON.stringify({owner:u.id,expires:Date.now()+600000}));try{const binding=await cloud().captureSessionBinding();await guardedMfa(binding,u,tag,()=>authSdk().updateUser({email},{emailRedirectTo:redirect}));}catch(e){sessionStorage.removeItem(emailChangeFlow);throw e;}}
async function sensitiveSettings(panel,u,tag){const box=document.createElement('section');panel.append(box);appendText(box,t('Смена пароля и почты','Change password and email'));if(!emailSecurityReady()){appendText(box,t('Доступно после проверки безопасной почты и конфигурации.','Available after reviewed secure email setup.'));return;}
 const make=(label,type)=>{const l=document.createElement('label');l.className='field';l.textContent=label;const i=document.createElement('input');i.type=type;i.autocomplete=type==='password'?'new-password':type==='email'?'email':'one-time-code';l.append(i);box.append(l);return i;};
 const out=appendText(box,'');out.setAttribute('role','status');let nonceChallenge=null,requestAt=0;
 const run=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;box.append(b);b.onclick=async()=>{if(active||tag!==epoch)return;active=true;b.disabled=true;try{await fn();}catch{if(tag===epoch)out.textContent=t('Не удалось завершить. Проверьте данные или срок кода.','Could not finish. Check the details or code expiry.');}finally{active=false;b.disabled=false;}};return b;};
 run(t('Запросить код безопасности','Request security code'),async()=>{if(Date.now()-requestAt<60000)return;requestAt=Date.now();nonceChallenge=await requestNonce(u,tag);out.textContent=t('Проверьте почту.','Check your inbox.');});
 const nonce=make(t('Код безопасности из письма','Security code from email'),'text');nonce.inputMode='numeric';nonce.maxLength=8;
 const pw=make(t('Новый пароль','New password'),'password'),repeat=make(t('Повторите пароль','Repeat password'),'password');
 run(t('Сменить пароль','Change password'),async()=>{const value=pw.value,confirm=repeat.value,code=nonce.value;pw.value=repeat.value=nonce.value='';await changePassword(u,tag,nonceChallenge,value,confirm,code);if(tag===epoch)out.textContent=t('Пароль изменён.','Password changed.');});
 const email=make(t('Новая почта','New email'),'email');run(t('Запросить смену почты','Request email change'),async()=>{const value=email.value.trim();email.value='';await changeEmail(u,tag,value);if(tag===epoch)out.textContent=t('Если запрос принят, подтвердите старый и новый адрес по письмам.','If accepted, confirm both the old and new addresses by email.');});
}
async function connectedAccounts(u,tag){const tile=app.querySelector('.workspace .tile');if(!tile)return;await currentOwner(u,tag);const verified=await proof();if(tag!==epoch||verified?.id!==u.id)throw Error('session');const providers=new Set((Array.isArray(verified.identities)?verified.identities:[]).filter(row=>typeof row?.provider==='string').map(row=>row.provider));appendText(tile,t('Подключённые способы входа:','Linked sign-in methods:'));for(const provider of ['email','google','telegram','discord','azure']){if(providers.has(provider))appendText(tile,({email:'Email',google:'Google',telegram:'Telegram',discord:'Discord',azure:'Microsoft'})[provider]);}if(!providers.size)appendText(tile,t('Сведения недоступны.','Information unavailable.'));appendText(tile,t('Ручная привязка отключена.','Manual linking disabled.'));}

const supportReady=()=>cloud()?.config?.environment==='production-planned'&&cloud()?.config?.liveEnabled===true&&(coreReadOnly()?cloud()?.config?.supportEnabled===true:config().reviewedSupportBackend===true);
function supportText(subject,body){if(typeof subject!=='string'||typeof body!=='string'||length(subject)>160||length(body)>4000||!subject.trim()||!body.trim())throw Error('support_text');return{subject:subject.trim(),body:body.trim()};}
function supportRequest(pending,subject,body){const content=supportText(subject,body);if(pending){if(pending.subject!==content.subject||pending.body!==content.body||!UUID.test(pending.id))throw Error('pending');return pending;}const id=window.crypto.randomUUID();if(!UUID.test(id))throw Error('support_request');return Object.freeze({id,...content});}
async function supportAccess(binding,u,tag){if(!supportReady())throw Error('disabled');await currentOwner(u,tag);if((await cloud().assertSessionBinding(binding))?.id!==u.id||tag!==epoch)throw Error('session');const rights=await cloud().getPermissions();if((await cloud().assertSessionBinding(binding))?.id!==u.id||tag!==epoch||!Array.isArray(rights)||!rights.some(p=>p?.permission_key==='support.create'))throw Error('permission');}
async function createTicket(binding,u,tag,request){if(!supportReady()||!request||!UUID.test(request.id))throw Error('disabled');const v=supportText(request.subject,request.body);await supportAccess(binding,u,tag);const id=await guardedMfa(binding,u,tag,()=>client.rpc('ravdic_create_support_ticket',{p_request_id:request.id,p_subject:v.subject,p_body:v.body}));if(typeof id!=='string'||!UUID.test(id))throw Error('support_response');return id;}
async function listTickets(binding,u,tag,offset){if(!supportReady()||!Number.isInteger(offset)||offset<0||offset>10000)throw Error('disabled');await supportAccess(binding,u,tag);const rows=await guardedMfa(binding,u,tag,()=>client.rpc('ravdic_get_my_support_tickets',{p_limit:25,p_offset:offset}));if(!Array.isArray(rows)||rows.length>25||rows.some(r=>!r||!UUID.test(r.ticket_id)||typeof r.subject!=='string'||typeof r.body!=='string'||length(r.subject)>160||length(r.body)>4000||!['open','in_progress','resolved'].includes(r.status)||r.staff_reply!==null&&(typeof r.staff_reply!=='string'||length(r.staff_reply)>4000)||typeof r.created_at!=='string'||typeof r.updated_at!=='string'))throw Error('support_response');return rows;}

const messagesReady=()=>supportReady()&&cloud()?.config?.supportMessagesEnabled===true;
async function mySupportMessages(binding,u,tag,ticket,offset){
 if(!messagesReady()||!UUID.test(ticket)||!Number.isInteger(offset)||offset<0||offset>100000)throw Error('disabled');
 await supportAccess(binding,u,tag);
 const rows=await guardedMfa(binding,u,tag,()=>client.rpc('ravdic_get_my_support_messages',{p_ticket_id:ticket,p_limit:25,p_offset:offset}));
 if(!Array.isArray(rows)||rows.length>25||rows.some(r=>!r||!UUID.test(r.message_id)||!['user','staff'].includes(r.sender)||typeof r.body!=='string'||length(r.body)>4000||typeof r.sent_at!=='string'||r.actor_id!==null||r.actor_name!==null))throw Error('support_response');
 return rows;
}
async function appendSupportMessage(binding,u,tag,ticket,request){
 if(!messagesReady()||!UUID.test(ticket)||!request||!UUID.test(request.id)||typeof request.body!=='string'||!request.body.trim()||length(request.body)>4000)throw Error('support_text');
 await supportAccess(binding,u,tag);
 const id=await guardedMfa(binding,u,tag,()=>client.rpc('ravdic_append_my_support_message',{p_ticket_id:ticket,p_request_id:request.id,p_body:request.body}));
 if(typeof id!=='string'||!UUID.test(id))throw Error('support_response');return id;
}
function attachSupportThread(card,r,binding,u,tag,pendingMessages){
 const section=document.createElement('section'),controls=document.createElement('div'),rows=document.createElement('div'),status=appendText(section,'');status.setAttribute('role','status');
 section.className='support-thread';controls.className='between';section.append(rows,controls);card.append(section);
 const prev=document.createElement('button'),next=document.createElement('button'),reload=document.createElement('button');
 for(const [button,label] of [[prev,t('Назад','Previous')],[next,t('Далее','Next')],[reload,t('Открыть переписку / обновить','Open conversation / refresh')]]){button.type='button';button.textContent=label;controls.append(button)}
 let page=0,hasNext=false,busy=false,loaded=false;prev.disabled=next.disabled=true;
 async function load(index){if(busy||tag!==epoch)return;busy=true;prev.disabled=next.disabled=reload.disabled=true;try{const data=await mySupportMessages(binding,u,tag,r.ticket_id,index*25);if(tag!==epoch)return;rows.replaceChildren();page=index;hasNext=data.length===25;loaded=true;for(const m of data){const box=document.createElement('article');box.className=m.sender==='staff'?'support-answer':'support-message';const who=appendText(box,(m.sender==='staff'?t('Поддержка','Support'):t('Вы','You'))+' · '+new Date(m.sent_at).toLocaleString(lang==='ru'?'ru-RU':'en-GB'));who.className='muted';appendText(box,m.body);rows.append(box)}status.textContent=data.length?'':t('Дополнительных сообщений нет.','No additional messages.')}catch{if(tag===epoch)status.textContent=t('Не удалось загрузить переписку.','Unable to load messages.')}finally{busy=false;reload.disabled=false;prev.disabled=!loaded||page===0;next.disabled=!loaded||!hasNext}}
 reload.onclick=()=>void load(page);prev.onclick=()=>void load(Math.max(0,page-1));next.onclick=()=>void load(page+1);
 if(r.status!=='resolved'){
  const form=document.createElement('form'),label=document.createElement('label'),message=document.createElement('textarea'),send=document.createElement('button'),out=appendText(form,'');
  label.className='field';label.textContent=t('Новое сообщение (отправленное нельзя изменить)','New message (sent messages cannot be edited)');message.maxLength=4000;message.required=true;label.append(message);send.type='submit';send.className='primary';send.textContent=t('Отправить новое сообщение','Send new message');out.setAttribute('role','status');form.prepend(label,send);section.append(form);
  const old=pendingMessages.get(r.ticket_id);if(old)message.value=old.body;
  form.onsubmit=async e=>{e.preventDefault();if(active||busy||tag!==epoch)return;const body=message.value.trim();if(!body||length(body)>4000)return;const prior=pendingMessages.get(r.ticket_id);if(prior&&prior.body!==body){out.textContent=t('Повторите тот же текст для проверки предыдущей отправки.','Retry the same text to verify the previous send.');return}
   const req=prior||Object.freeze({id:window.crypto.randomUUID(),body});pendingMessages.set(r.ticket_id,req);active=true;send.disabled=true;
   try{await appendSupportMessage(binding,u,tag,r.ticket_id,req);if(tag!==epoch)return;pendingMessages.delete(r.ticket_id);message.value='';out.textContent=t('Сообщение отправлено.','Message sent.');await load(page);}catch{if(tag===epoch)out.textContent=t('Отправка не подтверждена. Повторите тот же текст.','Send not confirmed. Retry the same text.');}finally{active=false;send.disabled=false;}
  };
 }
}

async function supportPanel(u,tag){const tile=app.querySelector('.workspace .tile');if(!tile)return;if(!supportReady())return;const binding=await cloud().captureSessionBinding();await supportAccess(binding,u,tag);if(tag!==epoch)return;
 tile.classList.add('support-account');tile.querySelector('.muted')?.remove();appendText(tile,t('Обращения видит только уполномоченная служба поддержки. Не отправляйте пароли или платёжные данные.','Tickets are visible only to authorized support staff. Do not send passwords or payment details.'));
 const form=document.createElement('form');form.className='support-form';tile.append(form);const subject=document.createElement('input'),body=document.createElement('textarea');subject.required=body.required=true;subject.maxLength=160;body.maxLength=4000;
 for(const [label,input] of [[t('Тема','Subject'),subject],[t('Сообщение','Message'),body]]){const l=document.createElement('label');l.className='field';l.textContent=label;l.append(input);form.append(l);}
 const send=document.createElement('button');send.type='submit';send.className='primary';send.textContent=t('Создать обращение','Create ticket');form.append(send);const out=appendText(form,'');out.setAttribute('role','status');
 const list=document.createElement('section');list.className='support-list';tile.append(list);const nav=document.createElement('div');nav.className='between';tile.append(nav);const prev=document.createElement('button'),next=document.createElement('button');prev.type=next.type='button';prev.textContent=t('Назад','Previous');next.textContent=t('Далее','Next');nav.append(prev,next);let offset=0,pending=null;const pendingMessages=new Map();
 const statuses={open:t('Открыто','Open'),in_progress:t('В работе','In progress'),resolved:t('Решено','Resolved')};
 async function load(index){list.replaceChildren();prev.disabled=next.disabled=true;const rows=await listTickets(binding,u,tag,index);if(tag!==epoch)return;offset=index;prev.disabled=index===0;next.disabled=rows.length!==25||index+25>10000;if(!rows.length)appendText(list,t('Нет обращений.','No tickets.'));for(const r of rows){const a=document.createElement('article');a.className='support-card';const h=document.createElement('h2');h.textContent=r.subject;a.append(h);const badge=appendText(a,statuses[r.status]);badge.className='support-badge '+r.status;const stamp=appendText(a,new Date(r.created_at).toLocaleString(lang==='ru'?'ru-RU':'en-GB'));stamp.className='muted';const msg=appendText(a,r.body);msg.className='support-message';if(!messagesReady()&&r.staff_reply!==null){const reply=appendText(a,t('Ответ поддержки: ','Support reply: ')+r.staff_reply);reply.className='support-answer';}if(messagesReady())attachSupportThread(a,r,binding,u,tag,pendingMessages);list.append(a);}}
 function report(){if(tag===epoch)out.textContent=t('Результат не подтверждён. Повторите с тем же текстом, чтобы не создать дубликат.','Result not confirmed. Retry with the same text to avoid duplicates.');}
 form.onsubmit=async e=>{e.preventDefault();if(active||tag!==epoch)return;active=true;send.disabled=true;try{pending=supportRequest(pending,subject.value,body.value);await createTicket(binding,u,tag,pending);pending=null;subject.value=body.value='';out.textContent=t('Обращение создано.','Ticket created.');try{await load(0);}catch{if(tag===epoch)appendText(list,warn());}}catch(e){if(tag===epoch&&e.message==="support_text")out.textContent=t("Проверьте тему и текст обращения.","Check the ticket subject and message.");else report();}finally{active=false;send.disabled=false;}};
 async function move(index){if(active||tag!==epoch)return;active=true;try{await load(index);}catch{if(tag===epoch)appendText(list,warn());}finally{active=false;}}
 const refresh=document.createElement('button');refresh.type='button';refresh.textContent=t('Обновить','Refresh');nav.prepend(refresh);refresh.onclick=()=>void move(offset);prev.onclick=()=>void move(Math.max(0,offset-25));next.onclick=()=>void move(offset+25);await move(0);}


const mfaSettingsReady=()=>!coreReadOnly()||cloud()?.config?.mfaSettingsEnabled===true;
function totpFactors(listed){
 const rows=Array.isArray(listed?.all)?listed.all:Array.isArray(listed?.totp)?listed.totp:[];
 return rows.filter(x=>x&&UUID.test(x.id)&&(x.factor_type===undefined||x.factor_type==='totp')&&['verified','unverified'].includes(x.status));
}
const factorLabel=(f,i)=>(typeof f.friendly_name==='string'&&f.friendly_name.trim()?f.friendly_name.slice(0,80):t('Аутентификатор ','Authenticator ')+(i+1));
const mfaAdminPermissions=new Set(['audit.read','users.read','roles.manage','products.access_manage','products.manage','news.publish','support.manage','developer.tools','diagnostics.read','finance.adjustments_manage','finance.currencies_manage','finance.ledger_read','finance.payments_read','finance.pricing_manage','finance.refunds_manage','finance.reports_read','finance.wallets_read']);
async function mfaPrivileged(u,tag){try{await currentOwner(u,tag);const rights=await cloud().getPermissions();await currentOwner(u,tag);return !Array.isArray(rights)||rights.some(r=>mfaAdminPermissions.has(r?.permission_key));}catch{return true}}
function mfaCanRemove(factors,id,privileged,level){
 const factor=factors.find(f=>f.id===id);if(!factor)return false;
 if(factor.status==='unverified')return true;
 return level==='aal2'&&(!privileged||factors.filter(f=>f.status==='verified').length>1);
}
async function loadMfaChoices(form,tag){
 const binding=await cloud().captureSessionBinding(),u=await cloud().assertSessionBinding(binding);if(!u?.id||tag!==epoch)return;
 const list=totpFactors(await guardedMfa(binding,u,tag,()=>authSdk().mfa.listFactors())).filter(f=>f.status==='verified');
 if(tag!==epoch||list.length<2)return;
 const label=document.createElement('label'),select=document.createElement('select');label.className='field';label.textContent=t('Приложение-аутентификатор','Authenticator app');select.setAttribute('data-mfa-factor','');
 for(const [i,f] of list.entries()){const opt=document.createElement('option');opt.value=f.id;opt.textContent=factorLabel(f,i);select.append(opt)}label.append(select);form.prepend(label);
}
async function securityPanel(tag,u){
 const panel=app.querySelector('.workspace .tile');if(!panel)return;
 const level=await aal();await currentOwner(u,tag);if(tag!==epoch)return;
 panel.replaceChildren();appendText(panel,t('Двухфакторная защита: ','Two-factor authentication: ')+(level?.currentLevel==='aal2'?'AAL2':t('Не подтверждена','Not verified')));
 if(!mfaSettingsReady()){appendText(panel,t('Изменение настроек безопасности пока недоступно.','Security changes are not enabled yet.'));return;}
 await sensitiveSettings(panel,u,tag);if(tag!==epoch)return;
 const api=authSdk(),binding=await cloud().captureSessionBinding(),listed=totpFactors(await guardedMfa(binding,u,tag,()=>api.mfa.listFactors()));
 if(tag!==epoch)return;const privileged=await mfaPrivileged(u,tag);if(tag!==epoch)return;
 const section=document.createElement('section'),out=appendText(section,'');out.setAttribute('role','status');panel.append(section);
 appendText(section,t('Подключение нового приложения завершит остальные сеансы после подтверждения. Сохраните доступ к аутентификатору.','Verifying a new authenticator signs out other sessions. Keep access to your authenticator.'));
 if(privileged)appendText(section,t('Для административного доступа нужен минимум один проверенный фактор. Единственный фактор удалить нельзя.','Administrative access requires at least one verified factor. The sole factor cannot be removed.'));
 const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=async()=>{if(active||tag!==epoch)return;active=true;b.disabled=true;try{await fn();}catch{if(tag===epoch)out.textContent=t('Операция не подтверждена. Обновите страницу для проверки состояния.','Operation not confirmed. Refresh to check the current status.');}finally{active=false;b.disabled=false;}};return b;};
 let attempt=null,attemptBox=null;
 async function removeFactor(id){
  const fresh=totpFactors(await guardedMfa(binding,u,tag,()=>api.mfa.listFactors())),isAdmin=await mfaPrivileged(u,tag),nowLevel=await aal();await currentOwner(u,tag);
  if(!mfaCanRemove(fresh,id,isAdmin,nowLevel?.currentLevel)){out.textContent=t('Нельзя удалить этот фактор.','This factor cannot be removed.');return;}
  const factor=fresh.find(f=>f.id===id);if(!window.confirm(factor.status==='verified'?t('Удалить проверенный фактор 2FA?','Remove this verified MFA factor?'):t('Удалить незавершённую настройку?','Cancel this unverified factor?')))return;
  await guardedMfa(binding,u,tag,()=>api.mfa.unenroll({factorId:id}));
  if(factor.status==='verified'){
   await guardedMfa(binding,u,tag,()=>api.refreshSession(),true);
  }
  if(tag===epoch)render();
 }
 if(!listed.length)appendText(section,t('Подключённых приложений нет.','No authenticators configured.'));
 for(const [i,factor] of listed.entries()){
  const row=appendText(section,factorLabel(factor,i)+' · '+(factor.status==='verified'?t('Подтверждён','Verified'):t('Не завершено','Unverified')));
  const removal=button(factor.status==='verified'?t('Удалить фактор','Remove factor'):t('Отменить настройку','Cancel setup'),()=>removeFactor(factor.id));
  removal.disabled=!mfaCanRemove(listed,factor.id,privileged,level?.currentLevel);row.append(removal);
 }
 const nameLabel=document.createElement('label'),nameField=document.createElement('input');nameLabel.className='field';nameLabel.textContent=t('Название нового приложения (необязательно)','New authenticator name (optional)');nameField.maxLength=40;nameLabel.append(nameField);section.append(nameLabel);
 const setup=button(t('Подключить приложение','Set up authenticator'),async()=>{
  if(attempt)return;
  if(!window.confirm(t('Настроить новый TOTP? После успешного подтверждения остальные сеансы будут завершены.','Set up a new TOTP factor? Other sessions will be signed out after verification.')))return;
  const opts={factorType:'totp',issuer:'RAVDIC'};if(nameField.value.trim())opts.friendlyName=nameField.value.trim();
  const v=await guardedMfa(binding,u,tag,()=>api.mfa.enroll(opts));
  if(tag!==epoch)return;if(!v||!UUID.test(v.id)||typeof v.totp?.secret!=='string')throw Error('enrollment');
  attempt=v.id;nameField.disabled=true;setup.hidden=true;attemptBox=document.createElement('div');section.append(attemptBox);
  const code=document.createElement('input');code.inputMode='numeric';code.maxLength=6;code.autocomplete='one-time-code';code.setAttribute('aria-label',t('Шестизначный код','Six-digit code'));
  if(typeof v.totp.qr_code==='string'&&v.totp.qr_code.startsWith('data:image/svg+xml')&&v.totp.qr_code.length<100000){const qr=document.createElement('img');qr.width=180;qr.height=180;qr.src=v.totp.qr_code;qr.alt=t('QR-код аутентификатора','Authenticator QR code');attemptBox.append(qr);}
  appendText(attemptBox,t('Ключ для ручного ввода: ','Manual setup key: ')+v.totp.secret);attemptBox.append(code);
  const verify=button(t('Подтвердить MFA','Confirm MFA'),async()=>{
   if(!/^[0-9]{6}$/.test(code.value)){out.textContent=t('Введите шесть цифр.','Enter six digits.');return;}
   const value=code.value;code.value='';
   await guardedMfa(binding,u,tag,()=>api.mfa.challengeAndVerify({factorId:attempt,code:value}),true);
   attemptBox.replaceChildren();attempt=null;if(tag===epoch)render();
  });
  const cancel=button(t('Отменить настройку','Cancel setup'),async()=>{await removeFactor(attempt);if(tag!==epoch)attemptBox.replaceChildren();});
  attemptBox.append(verify,cancel);
 });section.append(setup);
}


let staffLinkRequest=0;
async function refreshStaffAccountLink(tag){
 const request=++staffLinkRequest;
 const nav=app.querySelector('.sidebar nav');if(!nav)return;
 nav.querySelector('#staff-workspace-link')?.remove();
 if(group!=='account'||cloud()?.config?.staffConsoleEnabled!==true||cloud()?.config?.staffAccountLinkEnabled!==true||!accountSubject)return;
 try{
  const u=await proof();if(tag!==epoch||request!==staffLinkRequest||u?.id!==accountSubject)return;
  await currentOwner(u,tag);const binding=await cloud().captureSessionBinding();
  const allowed=await guardedMfa(binding,u,tag,()=>client.rpc('ravdic_my_support_staff_access',{}));
  await currentOwner(u,tag);
  if(tag!==epoch||request!==staffLinkRequest||group!=='account'||allowed!==true||app.querySelector('.sidebar nav')!==nav)return;
  const a=document.createElement('a');a.id='staff-workspace-link';a.href=url('support-staff');a.textContent=t('Рабочий кабинет поддержки','Support staff workspace');nav.append(a);
 }catch{/* Fail closed: normal account remains usable, no staff link. */}
}

async function dialogueAccount(u,tag){
 if(page!=='dialogues'||cloud()?.config?.dialoguesEnabled!==true||!window.RAVDICDialogues)return;
 const host=app.querySelector('.workspace .tile');if(!host)return;host.querySelector('.muted')?.remove();const shell=document.createElement('div');host.append(shell);
 window.RAVDICDialogues.mount(shell,{mode:'user',t,isCurrent:()=>epoch===tag&&accountSubject===u.id,call:async(name,params)=>{if(!['ravdic_dialogue_list','ravdic_dialogue_history','ravdic_dialogue_send'].includes(name)||params.p_mode!=='user')throw Error('route');await currentOwner(u,tag);const binding=await cloud().captureSessionBinding();const result=await guardedMfa(binding,u,tag,()=>client.rpc(name,params));await currentOwner(u,tag);return result}});
}
async function connect(tag){try{if(coreAuthBlocked())return;if(callbackMalformed)throw Error();if(!cloud())throw Error();client=await cloud().init();if(tag!==epoch)return; if(group==='account'){subscribe();const u=await proof();if(tag!==epoch)return;if(!u?.id||!u.email_confirmed_at){location.replace(url('auth','login'));return;}const a=await aal();if(tag!==epoch)return;if(!a?.currentLevel)throw Error();if(a.nextLevel==='aal2'&&a.currentLevel!=='aal2'){location.replace(url('auth','2fa'));return;}accountSubject=u.id;renderAccount();app.querySelector(".preview")?.remove();await refreshStaffAccountLink(tag);if(tag!==epoch)return;const bal=app.querySelectorAll(".balance");for(const item of bal)item.textContent=t("Недоступно","Unavailable");const profileForm=app.querySelector(".workspace form");if(profileForm)await profilePanel(profileForm,u,tag);await currentOwner(u,tag);const logoutBinding=await cloud().captureSessionBinding();await currentOwner(u,tag);const bar=app.querySelector('.topbar');if(bar){const who=document.createElement('span');who.className="account-email";who.textContent=u.email??'';bar.append(who);const out=document.createElement('button');out.textContent=t('Выйти','Sign out');out.onclick=async()=>{app.replaceChildren();try{checked(await cloud().signOut(logoutBinding));sessionStorage.removeItem(emailChangeFlow);location.replace(url('auth','login'));}catch{app.textContent=warn();}};bar.append(out);}if(page==="security")await securityPanel(tag,u);if(page==="connections")await connectedAccounts(u,tag);if(page==="support")await supportPanel(u,tag);if(page==="dialogues")await dialogueAccount(u,tag);await accountData(u,tag);await notificationAccount(u,tag);return;}
 const form=app.querySelector('form');if(!form)return;const requested=new URLSearchParams(location.search).get('return');if(requested&&!['reset','verify','authorize'].includes(page)){const safe=cloud().safeReturnUrl(requested);if(safe)sessionStorage.setItem(pendingReturn,safe);}
 const copy=app.querySelector('.preview');if(copy)copy.hidden=true;app.querySelector('.preview-link')?.remove();
 if(['verify','authorize','reset'].includes(page))await callback(tag);subscribe();
 if(tag!==epoch)return;
 if(page==='verify'){const wrap=document.createElement('label');wrap.className='field';wrap.textContent=t('Электронная почта','Email');const input=document.createElement('input');input.type='email';input.required=true;wrap.append(input);form.prepend(wrap);const code=form.querySelector('input[inputmode=numeric]');code.pattern='[0-9]{8}';code.maxLength=8;code.autocomplete='one-time-code';const resend=document.createElement('button');resend.type='button';resend.textContent=t('Отправить код снова','Resend code');resend.onclick=async()=>{if(active||!input.reportValidity()||Date.now()-resentAt<60000)return;active=true;resend.disabled=true;try{const token=marker();resentAt=Date.now();await authSdk().resend({type:'signup',email:input.value,options:{emailRedirectTo:url('auth','verify'),captchaToken:token}});feedback(t('Если адрес подходит, проверьте почту.','If the address is eligible, check your inbox.'));}catch{feedback(t('Подтвердите проверку безопасности.','Complete the security check.'));}finally{active=false;resend.disabled=false;}};form.append(resend);}
 mountCaptcha(form,tag);
 if(page==='2fa')await loadMfaChoices(form,tag);
 if((!humanPages.has(page)||config().turnstileSiteKey)&&(page!=="reset"||recoveryGrant))for(const b of form.querySelectorAll('button[type=submit]'))b.disabled=false;else feedback(warn());
 form.addEventListener('submit',e=>{e.preventDefault();e.stopPropagation();if(!active)void submitLive(form);});
 const google=app.querySelector('.social button');if(google&&config().googleEnabled===true&&config().turnstileSiteKey){google.disabled=false;google.onclick=async()=>{if(active)return;active=true;google.disabled=true;try{marker();await cloud().setRememberMe(form.querySelector('input[type=checkbox]').checked);client=await cloud().init();checked(await authSdk().signInWithOAuth({provider:'google',options:{redirectTo:url('auth','authorize'),queryParams:{prompt:'select_account'}}}));}catch{feedback(warn());}finally{active=false;google.disabled=false;}};}
 }catch(e){if(tag!==epoch)return;const msg=e?.code==="RAVDIC_LIVE_DISABLED"?t("Доступ к серверу ещё не включён.","Live access has not been enabled."):warn();if(group==="account")app.textContent=msg;else feedback(msg);}}
function render(){recoveryGrant=null;const tag=++epoch;if(captchaId!==null){window.turnstile?.remove(captchaId);captchaId=null;}captchaToken=null;document.documentElement.lang=lang;document.body.className=group;document.title='RAVDIC '+(group==='auth'?'Auth':'Account');if(group==='account'){app.textContent=t('Проверка сессии…','Checking session…');}else{renderAuth();for(const b of app.querySelectorAll('button[type=submit]'))b.disabled=true;}void connect(tag);}

app.addEventListener('click',e=>{const b=e.target.closest('[data-lang]');if(b){lang=lang==='ru'?'en':'ru';try{localStorage.setItem('ravdic-ui-lang',lang)}catch{}render();return}const eye=e.target.closest('.eye');if(eye){const i=eye.parentElement.querySelector('input');i.type=i.type==='password'?'text':'password';return}const l=e.target.closest('[data-route]');if(l&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){e.preventDefault();[group,page]=l.dataset.route.split(':');if(group==='auth'&&!page)page='login';history.pushState({group,page},'',l.href);pendingCallback=null;callbackAttempted=true;render();window.scrollTo(0,0)}});

document.addEventListener?.('visibilitychange',()=>{if(document.visibilityState==='visible'&&group==='account'&&!active&&accountSubject)void refreshStaffAccountLink(epoch)});
history.replaceState({group,page},'');window.addEventListener('popstate',e=>{if(e.state){({group,page}=e.state);pendingCallback=null;callbackAttempted=true;render()}});readCallback();window.addEventListener("pagehide",()=>invalidate());window.addEventListener("pageshow",e=>{if(e.persisted){invalidate();render();}});render();
