const el=id=>document.getElementById(id);
const panels=['password-panel','start','factor-panel','otp-panel','consent','retry','deny'];
let csrf=null,busy=false,passwordSiteKey=null,captchaId=null,captchaToken=null,captchaLoading=false;
// Fixed diagnostic vocabulary only. Never display response bodies, exception messages,
// authorization/callback URLs, user input, challenge IDs or account identity in an error.
const steps=Object.freeze({
 '/evoai/consent/context':'CONTEXT','/evoai/auth/status':'STATUS','/evoai/login/password-config':'PASSWORD_CONFIG',
 '/evoai/auth/start':'GOOGLE_START','/evoai/auth/password':'PASSWORD','/evoai/auth/mfa/challenge':'MFA_CHALLENGE',
 '/evoai/auth/mfa/verify':'MFA_VERIFY','/evoai/auth/consent':'CONSENT'
});
const labels=Object.freeze({CONTEXT:'Проверка запроса приложения',STATUS:'Проверка состояния входа',PASSWORD_CONFIG:'Настройка входа по почте',GOOGLE_START:'Начало входа через Google',PASSWORD:'Вход по почте',MFA_CHALLENGE:'Запрос двухфакторной проверки',MFA_VERIFY:'Подтверждение двухфакторной проверки',CONSENT:'Подтверждение доступа EvoAI',CANCEL:'Отмена входа',GENERAL:'Подтверждение входа'});
class AuthStepError extends Error{
 constructor(step,reason,status){super('BFF_DIAGNOSTIC');this.step=step;this.reason=reason;this.status=status;}
}
const reasons=new Set(['HTTP','TIMEOUT','NETWORK','INVALID_RESPONSE','INVALID_REDIRECT','INPUT']);
function problem(step,reason,status){return new AuthStepError(Object.hasOwn(labels,step)?step:'GENERAL',reasons.has(reason)?reason:'INVALID_RESPONSE',status);}
function detail(error,step='GENERAL'){
 const e=error instanceof AuthStepError?error:problem(step,'INVALID_RESPONSE');
 const st=Object.hasOwn(labels,e.step)?e.step:'GENERAL',reason=reasons.has(e.reason)?e.reason:'INVALID_RESPONSE';
 const http=reason==='HTTP'&&Number.isInteger(e.status)&&e.status>=100&&e.status<=599;
 const tail=http?'HTTP-'+e.status:reason==='HTTP'?'INVALID_RESPONSE':reason;
 let explanation;
 if(http){
  explanation=e.status===429?'Сервер временно ограничил число запросов.':e.status===401||e.status===403?'Запрос не был подтверждён сервером.':e.status===404?'Запрошенный раздел недоступен.':e.status>=500?'Сервер не смог завершить этот этап.':'Сервер отклонил запрос.';
 }else explanation=reason==='TIMEOUT'?'Сервер не ответил вовремя.':reason==='NETWORK'?'Не удалось получить ответ от сервера.':reason==='INVALID_REDIRECT'?'Адрес перехода не прошёл проверку безопасности.':reason==='INPUT'?'Необходимые данные для входа отсутствуют.':'Ответ сервера не прошёл проверку.';
 return labels[st]+': '+explanation+' Код: BFF-'+st+'-'+tail+'.';
}
function captchaReady(){el('password-submit').disabled=busy||!captchaToken;}
function captchaIssue(code){captchaToken=null;el('captcha-status').textContent=code==='EXPIRED'?'Срок проверки безопасности истёк. Код: BFF-CAPTCHA-EXPIRED.':'Проверка безопасности недоступна. Код: BFF-CAPTCHA-UNAVAILABLE.';captchaReady();}
function mountCaptcha(){if(!passwordSiteKey||captchaId!==null||captchaLoading)return;captchaLoading=true;const mount=()=>{try{captchaId=window.turnstile.render(el('captcha'),{sitekey:passwordSiteKey,size:'flexible',callback:t=>{captchaToken=t;el('captcha-status').textContent='Проверка пройдена.';captchaReady();},'expired-callback':()=>captchaIssue('EXPIRED'),'error-callback':()=>captchaIssue('UNAVAILABLE')});}catch{captchaIssue('UNAVAILABLE');}finally{captchaLoading=false;}};if(window.turnstile){mount();return;}const s=document.createElement('script');s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';s.async=true;s.addEventListener('load',mount,{once:true});s.addEventListener('error',()=>{captchaLoading=false;captchaIssue('UNAVAILABLE');},{once:true});document.head.append(s);}
function display(message,show=[]){el('status').textContent=message;for(const id of panels)el(id).hidden=!show.includes(id);}
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
async function api(path,body,step=steps[path]){
 const options={credentials:'same-origin',cache:'no-store',redirect:'error',headers:{accept:'application/json'},signal:AbortSignal.timeout(path==='/evoai/auth/password'?40000:12000)};
 if(body!==undefined){options.method='POST';options.headers['content-type']='application/json';options.body=JSON.stringify(body);}
 let r;try{r=await fetch(path,options);}catch(e){throw problem(step,e?.name==='TimeoutError'||options.signal.aborted?'TIMEOUT':'NETWORK');}
 if(!Number.isInteger(r?.status)||r.status<100||r.status>599)throw problem(step,'INVALID_RESPONSE');
 if(!r.ok)return {status:r.status};
 let json;try{json=await r.json();}catch(e){throw problem(step,e?.name==='TimeoutError'||options.signal.aborted?'TIMEOUT':'INVALID_RESPONSE');}
 if(!plain(json)||json.version!==1||!plain(json.data))throw problem(step,'INVALID_RESPONSE');
 return{status:200,data:json.data};
}
function requireOK(r,step){if(r.status!==200)throw problem(step,'HTTP',r.status);return r.data;}
function failure(error,step){el('password').value='';el('otp').value='';captchaToken=null;captchaReady();display(detail(error,step)+' Вернитесь в EvoAI и запустите вход снова.');}
async function run(fn,step='GENERAL'){if(busy)return;busy=true;for(const b of document.querySelectorAll('button'))b.disabled=true;try{await fn();}catch(e){failure(e,step);}finally{busy=false;for(const b of document.querySelectorAll('button'))b.disabled=false;captchaReady();}}
async function render(){if(!csrf){const c=requireOK(await api('/evoai/consent/context'),'CONTEXT');if(c.method!=='site'||!/^[A-Za-z0-9_-]{43}$/.test(c.csrf))throw problem('CONTEXT','INVALID_RESPONSE');csrf=c.csrf;}
 const r=await api('/evoai/auth/status');
 if(r.status===403){
  // This is the expected unsigned-in path, not a diagnosis of a failed login.
  const p=await api('/evoai/login/password-config');
  if(p.status===200&&/^0x[0-9A-Za-z_-]{10,80}$/.test(p.data.siteKey)){passwordSiteKey=p.data.siteKey;display('Войдите в аккаунт RAVDIC.',['start','password-panel','deny']);mountCaptcha();}
  else{const note=p.status===404?'': ' '+detail(problem('PASSWORD_CONFIG',p.status===200?'INVALID_RESPONSE':'HTTP',p.status));display('Войдите в аккаунт RAVDIC через Google.'+note,['start','deny']);}
  return;
 }
 const s=requireOK(r,'STATUS');switch(s.state){
 case 'waiting':display('Ожидаем завершения входа в аккаунт.',['retry','deny']);break;
 case 'busy':display('Подтверждение ещё выполняется.',['retry','deny']);break;
 case 'mfa':el('factor').replaceChildren();if(!Array.isArray(s.factors))throw problem('STATUS','INVALID_RESPONSE');for(const f of s.factors){if(!plain(f)||typeof f.id!=='string')throw problem('STATUS','INVALID_RESPONSE');const o=document.createElement('option');o.value=f.id;o.textContent='Аутентификатор '+(el('factor').options.length+1);el('factor').append(o);}if(!el('factor').options.length)throw problem('STATUS','INVALID_RESPONSE');display('Для аккаунта включена двухфакторная защита.',['factor-panel','deny']);break;
 case 'challenge':display('Введите текущий шестизначный код.',['otp-panel','deny']);break;
 case 'ready':el('account').textContent=s.accountHint?'Аккаунт: '+s.accountHint:'Аккаунт подтверждён.';display('Подтвердите доступ приложения.',['consent','deny']);break;
 case 'unsupported':display('Этот способ двухфакторной защиты пока недоступен.',['deny']);break;
 default:throw problem('STATUS','INVALID_RESPONSE');
 }}
function parsedRedirect(value,step){try{return new URL(value);}catch{throw problem(step,'INVALID_REDIRECT');}}
el('start').addEventListener('click',()=>run(async()=>{const r=requireOK(await api('/evoai/auth/start',{csrf}),'GOOGLE_START');const u=parsedRedirect(r.authorizationUrl,'GOOGLE_START');if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/auth/v1/authorize'||u.searchParams.get('provider')!=='google')throw problem('GOOGLE_START','INVALID_REDIRECT');location.assign(u.toString());},'GOOGLE_START'));
el('password-panel').addEventListener('submit',e=>{e.preventDefault();if(!captchaToken||busy)return;run(async()=>{const password=el('password').value,token=captchaToken;el('password').value='';captchaToken=null;captchaReady();if(!password||!token)throw problem('PASSWORD','INPUT');el('status').textContent='Проверяем вход в аккаунт. Это может занять до 40 секунд. Не нажимайте повторно.';const r=await api('/evoai/auth/password',{csrf,email:el('email').value,password,captchaToken:token});requireOK(r,'PASSWORD');await render();},'PASSWORD');});
el('challenge').addEventListener('click',()=>run(async()=>{requireOK(await api('/evoai/auth/mfa/challenge',{csrf,factorId:el('factor').value}),'MFA_CHALLENGE');await render();},'MFA_CHALLENGE'));
el('otp-panel').addEventListener('submit',e=>{e.preventDefault();run(async()=>{const code=el('otp').value;el('otp').value='';if(!/^\d{6}$/.test(code))return;requireOK(await api('/evoai/auth/mfa/verify',{csrf,code}),'MFA_VERIFY');await render();},'MFA_VERIFY');});
el('approve').addEventListener('click',()=>run(async()=>{const r=requireOK(await api('/evoai/auth/consent',{csrf,decision:'approve'}),'CONSENT');const u=parsedRedirect(r.redirectUri,'CONSENT');if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||Number(u.port)<1024||Number(u.port)>65535||u.pathname!=='/callback'||u.username||u.password||u.hash||[...u.searchParams.keys()].length!==2||!['code','state'].every(k=>u.searchParams.getAll(k).length===1&&/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get(k))))throw problem('CONSENT','INVALID_REDIRECT');display('Вход подтверждён. Возвращаемся в приложение…');location.assign(u.toString());},'CONSENT'));
el('deny').addEventListener('click',()=>run(async()=>{if(csrf)requireOK(await api('/evoai/auth/consent',{csrf,decision:'deny'},'CANCEL'),'CANCEL');csrf=null;el('password').value='';captchaToken=null;captchaReady();display('Вход отменён. Можно закрыть эту страницу.');},'CANCEL'));
el('retry').addEventListener('click',()=>run(render,'STATUS'));run(render,'CONTEXT');
