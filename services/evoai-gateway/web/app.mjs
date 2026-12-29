import {createClient} from '@supabase/supabase-js';
import {createDedicatedLogin} from './first-party-login.mjs';
const $=id=>document.getElementById(id);
const show=(id,on=true)=>{$(id).hidden=!on;};
function status(text){$('status').textContent=text;}
function busy(on){for(const id of ['google','verify','approve','deny'])$(id).disabled=on;}
let login;
async function render(){show('login',false);show('mfa',false);show('consent',false);const auth=await login.signedIn();
 if(!auth.signedIn){show('login');status('Войдите в аккаунт RAVDIC.');return;}
 if(auth.needsMfa){if(auth.unsupported){status('Этот способ двухфакторной защиты пока не подключён. Вход не разрешён.');return;}
  $('factor').replaceChildren();auth.totpFactors.forEach((f,i)=>{const o=document.createElement('option');o.value=f.id;o.textContent='Приложение-аутентификатор '+(i+1);$('factor').append(o);});show('mfa');status('Подтвердите вход двухфакторным кодом.');return;}
 $('account').textContent=auth.email?'Аккаунт: '+auth.email:'Аккаунт подтверждён';show('consent');status('Подтвердите подключение приложения.');
}
async function run(fn){busy(true);try{await fn();}catch(e){status(typeof e?.message==='string'?e.message:'Операция недоступна.');}finally{busy(false);}}
$('google').addEventListener('click',()=>run(()=>login.startGoogle()));$('verify').addEventListener('click',()=>run(async()=>{const code=$('totp').value;$('totp').value='';await login.verifyTotp($('factor').value,code);await render();}));
$('approve').addEventListener('click',()=>run(()=>login.consent('approve')));$('deny').addEventListener('click',()=>run(async()=>{await login.consent('deny');show('consent',false);status('Подключение отменено. Можете закрыть страницу.');}));
await run(async()=>{const r=await fetch('/evoai/login/config',{credentials:'same-origin',cache:'no-store',redirect:'error'});if(!r.ok)throw Error('Вход сейчас недоступен.');const j=await r.json();if(j?.version!==1||!j.data)throw Error('Неверная конфигурация входа.');const cfg=j.data;
login=createDedicatedLogin({createClient,authUrl:cfg.authUrl,publicKey:cfg.publicKey,origin:location.origin,callbackPath:cfg.callbackPath});
const ctx=await login.loadContext();if(ctx.method!=='site'){status('Этот способ входа ещё не подключён. Выберите вход через сайт в EvoAI.');return;}await render();});
