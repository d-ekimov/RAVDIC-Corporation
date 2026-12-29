'use strict';
(() => {
 const origin='https://d-ekimov.github.io',path='/RAVDIC-Corporation/auth/mobile-captcha/';
 const key="0x4AAAAAAFjpWgRYIgGwKivv"; // Public Turnstile site key, never a secret.
 let nonce=null,started=false,done=false;
 const status=document.getElementById('status'),slot=document.getElementById('challenge');
 const valid=()=>window.top===window.self&&location.origin===origin&&location.pathname===path&&!location.search&&!location.hash;
 const fail=()=>{status.textContent='Проверка не завершена. Закройте окно и попробуйте снова. / Verification incomplete. Close and retry.';};
 window.ravdicStartChallenge=(value)=>{
  if(started||!valid()||typeof value!=='string'||! /^[0-9a-f]{64}$/.test(value)||typeof window.ravdicCaptchaBridge?.postMessage!=='function'){fail();return;}
  started=true;nonce=value;
  if(!window.turnstile?.render){fail();return;}
  try{
   window.turnstile.render(slot,{sitekey:key,size:'flexible',theme:'auto',
    callback:token=>{
     if(done||!valid()||typeof token!=='string'||!token.trim()||token.length>2048||/[\s\x00-\x1f]/.test(token)){fail();return;}
     done=true;const id=nonce;nonce=null;
     window.ravdicCaptchaBridge.postMessage(JSON.stringify({challengeId:id,token}));
     status.textContent='Проверка завершена / Verification complete.';
    },
    'expired-callback':fail,'error-callback':fail,'timeout-callback':fail
   });
   status.textContent='Выполните проверку / Complete the check.';
  }catch(_){fail();}
 };
})();
