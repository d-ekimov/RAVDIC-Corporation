const $=id=>document.getElementById(id);
let access={state:'checking',user:null,keys:new Set()}, authController=null, generation=0, pageIndex=0, currentRows=null;
// Intentionally false: server-side AAL2 rollout and acceptance are pending.
// Enable only in a reviewed candidate after backend migration and behavioral tests.
const VERIFIED_BACKEND=false;
const copy={
 checking:['Проверяем сессию…','Checking session…'],
 'signed-out':['Войдите в аккаунт RAVDIC.','Sign in to your RAVDIC account.'],
 mfa:['Для Administration требуется подтверждённая двухфакторная аутентификация (AAL2).','Administration requires verified two-factor authentication (AAL2).'],
 forbidden:['Нет административных разрешений.','Administrative permissions required.'],
 unavailable:['Не удалось безопасно проверить доступ. Повторите попытку.','Unable to verify access securely. Please retry.'],
 authorized:['Доступ проверен. Административные данные недоступны до проверки серверной MFA-защиты; операции записи отключены.','Access verified. Administrative data unavailable until backend MFA is verified; writes disabled.']
};
const entry=new URL('../auth/login/',document.currentScript.src);
function loginUrl(){const out=new URL(entry);out.searchParams.set('return',new URL('./',document.currentScript?.src||location.href).href);return out.href;}
function route(){let id=location.hash.slice(1);return sections.some(s=>s[0]===id)?id:'home';}
function statusNotice(){return '<div class="notice" role="status">'+t(...(copy[access.state]||copy.unavailable))+'</div>';}
function render(){
 document.documentElement.lang=lang;
 const id=route(), section=sections.find(s=>s[0]===id);
 $('sidebar').innerHTML=`<a class="brand" href="#home"><img src="assets/logo.png" alt=""><div><b>RAVDIC</b><small>ADMINISTRATION</small></div></a><p class="tagline">${t('Центр управления корпорацией','Corporate control center')}</p><nav>${sections.map(s=>`<a href="#${s[0]}" ${id===s[0]?'class="active" aria-current="page"':''}><span>${s[1]}</span>${t(s[2],s[3])}</a>`).join('')}</nav><section class="panel ecosystem"><h2>${t('Экосистема RAVDIC','RAVDIC ecosystem')}</h2>${[['RAVDIC Corporation','../'],...products.map(p=>[p[0],p[3]])].map(p=>`<a href="${p[1]}"><span>◇ ${p[0]}</span><small>↗</small></a>`).join('')}</section>`;
 $('header').innerHTML=`<div class="welcome"><img src="assets/logo.png" alt=""><div><h1>${id==='home'?t('Центр управления RAVDIC','RAVDIC control center'):t(section[2],section[3])}</h1><small>${t('Единый центр управления экосистемой','Unified ecosystem management')}</small></div></div><div class="tools"><a href="#notifications" aria-label="${t('Уведомления','Notifications')}">♧</a><a href="#support" aria-label="${t('Поддержка','Support')}">ⓘ</a><button id="language">◎ ${lang.toUpperCase()} ▾</button><a class="profile" id="admin-profile" href="../auth/login/"><span class="avatar">♙</span><div>${access.state==='authorized'?t('Сессия подтверждена','Session verified'):t('Войти','Sign in')}<small>${access.state==='authorized'?'AAL2':t('Доступ не проверен','Access not verified')}</small></div></a></div>`;
 $('admin-profile').href=loginUrl();
 $('view').innerHTML=statusNotice()+(access.state==='authorized'?(id==='home'?home():detail(id)):`<section class="panel"><a id="admin-signin" href="../auth/login/">${t('Перейти ко входу','Go to sign in')}</a> <button id="admin-retry">${t('Повторить проверку','Retry access check')}</button></section>`);
 if($('admin-signin'))$('admin-signin').href=loginUrl();
 if($('admin-retry'))$('admin-retry').onclick=refresh;
 $('language').onclick=()=>{lang=lang==='ru'?'en':'ru';try{localStorage.setItem('ravdic-admin-language',lang)}catch{}render()};
 document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{period=b.dataset.period;render()});
 if(access.state==='authorized' && currentRows && currentRows.kind===id && currentRows.state==='ok') renderRows(id,currentRows);
}
function renderRows(kind,result){
 const body=$('view').querySelector('tbody');
 if(!body)return;
 body.replaceChildren();
 const appendRow=values=>{const tr=document.createElement('tr');for(const value of values){const td=document.createElement('td');td.textContent=value==null?'—':String(value);tr.append(td)}body.append(tr)};
 for(const row of result.rows){
   if(kind==='users')appendRow([row.display_name||row.user_id,row.email,Array.isArray(row.assigned_roles)?row.assigned_roles.join(', '):'—',row.email_verified?t('Почта подтверждена','Email verified'):t('Почта не подтверждена','Email unverified')]);
   else appendRow([row.created_at,row.actor_user_id,row.action_key,row.event_status]);
 }
 if(!result.rows.length)appendRow([t('Нет записей','No records')]);
 const controls=document.createElement('div');
 for(const [delta,label,disabled] of [[-1,t('Назад','Previous'),pageIndex===0],[1,t('Далее','Next'),!result.hasNext]]){
   const b=document.createElement('button');b.textContent=label;b.disabled=disabled;b.onclick=()=>{pageIndex+=delta;loadRows()};controls.append(b);
 }
 body.closest('section')?.append(controls);
}
async function loadRows(){
 const kind=route(), who=access.user?.id, run=++generation;
 currentRows=null;render();
 if(!VERIFIED_BACKEND||!authController||access.state!=='authorized')return;
 const result=await authController.read(kind,pageIndex,who);
 if(run!==generation||kind!==route()||access.user?.id!==who)return;
 currentRows={...result,kind};render();
}
async function refresh(){
 const run=++generation;
 authController?.invalidate();
 access={state:'checking',user:null,keys:new Set()};
 currentRows=null;render();
 try{
   if(!window.RAVDICCloud || !window.RAVDICAdmin)throw new Error('SDK unavailable');
   await window.RAVDICCloud.init();
   if(!authController)authController=window.RAVDICAdmin.controller(window.RAVDICCloud,{verifiedBackend:VERIFIED_BACKEND});
   const next=await authController.check();
   if(run!==generation)return;
   access=next;render();if(access.state==='authorized')loadRows();
 }catch{if(run===generation){access={state:'unavailable',user:null,keys:new Set()};render()}}
}
function closeMenu(){document.body.classList.remove('menu-open');$('menu').setAttribute('aria-expanded','false')}
$('menu').onclick=()=>$('menu').setAttribute('aria-expanded',String(document.body.classList.toggle('menu-open')));
window.addEventListener('hashchange',()=>{closeMenu();pageIndex=0;loadRows();window.scrollTo(0,0)});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()});
render();
(async()=>{try{if(!window.RAVDICCloud)throw new Error('SDK unavailable');await window.RAVDICCloud.init();await window.RAVDICCloud.onAuthStateChange(()=>{generation++;authController?.invalidate(); access={state:'checking',user:null,keys:new Set()};currentRows=null;render();setTimeout(refresh,0)});await refresh()}catch{access={state:'unavailable',user:null,keys:new Set()};render()}})();
