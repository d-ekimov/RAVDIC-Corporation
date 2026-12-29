const el=id=>document.getElementById(id);
const panels=['start','factor-panel','otp-panel','consent','retry','deny'];
let csrf=null,busy=false;
function display(message,show=[]){el('status').textContent=message;for(const id of panels)el(id).hidden=!show.includes(id);}
async function api(path,body){const options={credentials:'same-origin',cache:'no-store',redirect:'error',headers:{accept:'application/json'},signal:AbortSignal.timeout(12000)};if(body!==undefined){options.method='POST';options.headers['content-type']='application/json';options.body=JSON.stringify(body);}const r=await fetch(path,options);if(!r.ok)return {status:r.status};const json=await r.json();if(json.version!==1||!json.data)throw Error('response');return{status:200,data:json.data};}
function failure(){display('Не удалось подтвердить вход. Вернитесь в EvoAI и запустите вход снова.');}
async function run(fn){if(busy)return;busy=true;for(const b of document.querySelectorAll('button'))b.disabled=true;try{await fn();}catch{failure();}finally{busy=false;for(const b of document.querySelectorAll('button'))b.disabled=false;}}
async function render(){if(!csrf){const c=await api('/evoai/consent/context');if(c.status!==200||c.data.method!=='site'||!/^[A-Za-z0-9_-]{43}$/.test(c.data.csrf)){failure();return;}csrf=c.data.csrf;}
 const r=await api('/evoai/auth/status');if(r.status===403){display('Войдите в аккаунт RAVDIC через Google.',['start','deny']);return;}if(r.status!==200){failure();return;}
 const s=r.data;switch(s.state){
 case 'waiting':display('Ожидаем завершения входа в аккаунт.',['retry','deny']);break;
 case 'busy':display('Подтверждение ещё выполняется.',['retry','deny']);break;
 case 'mfa':el('factor').replaceChildren();for(const f of s.factors??[]){const o=document.createElement('option');o.value=f.id;o.textContent='Аутентификатор '+(el('factor').options.length+1);el('factor').append(o);}if(!el('factor').options.length){failure();return;}display('Для аккаунта включена двухфакторная защита.',['factor-panel','deny']);break;
 case 'challenge':display('Введите текущий шестизначный код.',['otp-panel','deny']);break;
 case 'ready':el('account').textContent=s.accountHint?'Аккаунт: '+s.accountHint:'Аккаунт подтверждён.';display('Подтвердите доступ приложения.',['consent','deny']);break;
 default:display('Этот способ двухфакторной защиты пока недоступен.',['deny']);}}
el('start').addEventListener('click',()=>run(async()=>{const r=await api('/evoai/auth/start',{csrf});if(r.status!==200){failure();return;}const u=new URL(r.data.authorizationUrl);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/auth/v1/authorize'||u.searchParams.get('provider')!=='google')throw Error('Invalid login URL');location.assign(u.toString());}));
el('challenge').addEventListener('click',()=>run(async()=>{const r=await api('/evoai/auth/mfa/challenge',{csrf,factorId:el('factor').value});if(r.status!==200){failure();return;}await render();}));
el('otp-panel').addEventListener('submit',e=>{e.preventDefault();run(async()=>{const code=el('otp').value;el('otp').value='';if(!/^\d{6}$/.test(code))return;const r=await api('/evoai/auth/mfa/verify',{csrf,code});if(r.status!==200){failure();return;}await render();});});
el('approve').addEventListener('click',()=>run(async()=>{const r=await api('/evoai/auth/consent',{csrf,decision:'approve'});if(r.status!==200){failure();return;}const u=new URL(r.data.redirectUri);if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||Number(u.port)<1024||Number(u.port)>65535||u.pathname!=='/callback'||u.username||u.password||u.hash||[...u.searchParams.keys()].length!==2||!['code','state'].every(k=>u.searchParams.getAll(k).length===1&&/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get(k))))throw Error('Invalid application callback');display('Вход подтверждён. Возвращаемся в приложение…');location.assign(u.toString());}));
el('deny').addEventListener('click',()=>run(async()=>{if(csrf)await api('/evoai/auth/consent',{csrf,decision:'deny'});csrf=null;display('Вход отменён. Можно закрыть эту страницу.');}));
el('retry').addEventListener('click',()=>run(render));run(render);
