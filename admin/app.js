const $=id=>document.getElementById(id);
let access={state:'checking',user:null,keys:new Set()}, authController=null, generation=0, pageIndex=0, currentRows=null, suspended=false;
// Intentionally false: server-side AAL2 rollout and acceptance are pending.
// Enable only in a reviewed candidate after backend migration and behavioral tests.
const VERIFIED_BACKEND=false;
const CMS_BACKEND_VERIFIED=false;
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
const cmsSiteKeys=['corporation','games','robotics','apps','web'];
const cmsNew=()=>({article_id:null,revision:0,title_ru:'',title_en:'',body_ru:'',body_en:'',sites:[],date:''});
const cmsInitial=()=>({form:cmsNew(),dirty:false,rows:[],history:[],busy:false,uncertain:false,page:0,hpage:0,next:false,hnext:false,published:null,message:'',preview:false});
let cms=cmsInitial();
const cmsRoute=id=>id==='news'||id==='sites';
function cmsCanUse(){return !suspended&&access.state==='authorized'&&access.keys.has('news.publish')}
function cmsLive(){return cmsCanUse()&&CMS_BACKEND_VERIFIED&&Boolean(authController)}
function cmsMsg(code){
 const labels={off:['Сервер CMS ещё не проверен. Доступен только локальный предпросмотр; сохранение и публикация отключены.','CMS backend not verified. Local preview only; save and publish disabled.'],denied:['Нет разрешения news.publish.','Missing news.publish permission.'],ok:['Готово.','Done.'],invalid:['Проверьте оба языка, площадки и дату.','Check both languages, sites and date.'],conflict:['Ревизия изменилась. Обновите список перед изменением.','Revision changed. Reload the list before editing.'],uncertain:['Результат не подтверждён. Не повторяйте: обновите список и проверьте состояние.','Result not confirmed. Do not retry; reload and check state.'],unavailable:['Данные недоступны.','Data unavailable.'],busy:['Запрос выполняется…','Request in progress…'],dirty:['Сначала сохраните черновик.','Save the draft first.']};
 return t(...(labels[code]||labels.unavailable));
}
function selectCms(row){
 cms.form={article_id:row.article_id,revision:row.revision,title_ru:typeof row.title_ru==='string'?row.title_ru:'',title_en:typeof row.title_en==='string'?row.title_en:'',body_ru:typeof row.body_ru==='string'?row.body_ru:'',body_en:typeof row.body_en==='string'?row.body_en:'',sites:Array.isArray(row.sites)?row.sites.filter(x=>cmsSiteKeys.includes(x)):[],date:''};
 cms.published=row.publish_at;cms.dirty=false;cms.uncertain=false;cms.history=[];cms.hpage=0;cms.hnext=false;cms.preview=false;
}
function bindCms(){
 const status=$('cms-status');if(!status)return;
 status.textContent=cmsMsg(!cmsCanUse()?'denied':cms.busy?'busy':cms.message||(!CMS_BACKEND_VERIFIED?'off':'ok'));
 const fields={'cms-title-ru':'title_ru','cms-title-en':'title_en','cms-body-ru':'body_ru','cms-body-en':'body_en'};
 for(const [id,key] of Object.entries(fields)){const input=$(id);input.value=cms.form[key];input.disabled=!cmsCanUse()||cms.busy;input.oninput=()=>{cms.form[key]=input.value;cms.dirty=true;cms.preview=false;$('cms-preview-panel').hidden=true;cmsButtons()}}
 for(const site of cmsSiteKeys){const input=$('cms-site-'+site);input.checked=cms.form.sites.includes(site);input.disabled=!cmsCanUse()||cms.busy;input.onchange=()=>{cms.form.sites=cmsSiteKeys.filter(k=>$('cms-site-'+k).checked);cms.dirty=true;cms.preview=false;$('cms-preview-panel').hidden=true;cmsButtons()}}
 const date=$('cms-date');date.value=cms.form.date;date.disabled=!cmsCanUse()||cms.busy;date.oninput=()=>{cms.form.date=date.value};
 const choices=$('cms-drafts');choices.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent=t('Выберите черновик','Select a draft');choices.append(blank);
 for(const row of cms.rows){const opt=document.createElement('option');opt.value=row.article_id;opt.textContent=(lang==='ru'?row.title_ru:row.title_en)||row.article_id;choices.append(opt)}
 choices.value=cms.form.article_id||'';choices.onchange=()=>{if(cms.dirty){cms.message='dirty';render();return;}const row=cms.rows.find(r=>r.article_id===choices.value);if(row)selectCms(row);else cms.form=cmsNew();render()};
 $('cms-current').textContent=cms.form.article_id?`${t('Ревизия','Revision')}: ${cms.form.revision}; ${t('Публикация','Publication')}: ${cms.published||'—'}`:t('Новый черновик','New draft');
 $('cms-new').onclick=()=>{cms.form=cmsNew();cms.dirty=false;cms.published=null;cms.history=[];cms.hnext=false;cms.preview=false;cms.message='';render()};
 $('cms-reload').onclick=()=>loadCms(false,null);
 $('cms-prev').onclick=()=>{cms.page--;loadCms(false,null)};$('cms-next').onclick=()=>{cms.page++;loadCms(false,null)};
 $('cms-preview').onclick=()=>{if(!cmsCanUse())return;const candidate=window.RAVDICAdmin.cmsParams({...cms.form,action:'save_draft'});if(!candidate){cms.message='invalid';render();return;}cms.preview=true;cms.message='';render()};
 $('cms-preview-panel').hidden=!cms.preview;
 if(cms.preview){$('cms-preview-title').textContent=lang==='ru'?cms.form.title_ru:cms.form.title_en;$('cms-preview-body').textContent=lang==='ru'?cms.form.body_ru:cms.form.body_en;$('cms-preview-sites').textContent=cms.form.sites.join(', ')}
 for(const action of ['save_draft','publish','unpublish'])$(action==='save_draft'?'cms-save':'cms-'+action).onclick=()=>changeCms(action);
 $('cms-history').onclick=()=>{cms.hpage=0;return loadCms(true,cms.form.article_id)};
 $('cms-hprev').onclick=()=>{cms.hpage--;loadCms(true,cms.form.article_id)};$('cms-hnext').onclick=()=>{cms.hpage++;loadCms(true,cms.form.article_id)};
 const tb=$('cms-history-rows');tb.replaceChildren();
 for(const h of cms.history){const tr=document.createElement('tr');for(const v of [h.revision,h.action,h.occurred_at,lang==='ru'?h.snapshot?.title_ru:h.snapshot?.title_en]){const td=document.createElement('td');td.textContent=v==null?'—':String(v);tr.append(td)}tb.append(tr)}
 cmsButtons();
}
function cmsButtons(){
 const live=cmsLive()&&!cms.busy, editable=live&&!cms.uncertain, saved=Boolean(cms.form.article_id)&&!cms.dirty;
 $('cms-preview').disabled=!cmsCanUse()||cms.busy;
 $('cms-new').disabled=!cmsCanUse()||cms.busy||cms.uncertain;
 $('cms-drafts').disabled=!live||cms.dirty||cms.uncertain;
 $('cms-reload').disabled=!live||cms.dirty&&!cms.uncertain;
 $('cms-prev').disabled=!live||cms.dirty||cms.page===0;
 $('cms-next').disabled=!live||cms.dirty||!cms.next;
 $('cms-save').disabled=!editable||!cms.dirty;
 $('cms-publish').disabled=!editable||!saved;
 $('cms-unpublish').disabled=!editable||!saved||!cms.published;
 $('cms-history').disabled=!live||!cms.form.article_id;
 $('cms-hprev').disabled=!live||cms.hpage===0;
 $('cms-hnext').disabled=!live||!cms.hnext;
}
async function loadCms(history,id,selectId=null){
 if(!cmsLive()||cms.busy||!cmsRoute(route()))return;
 const mark=++generation, who=access.user.id, selected=cms.form.article_id;
 cms.busy=true;cms.message='';render();
 const r=await authController.cmsRead(id,history,history?cms.hpage:cms.page,who);
 if(suspended||mark!==generation||!cmsRoute(route())||access.user?.id!==who)return;
 cms.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){cms.message=r.state;render();return}
 if(history){if(selected===cms.form.article_id){cms.history=r.rows;cms.hnext=r.hasNext}}
 else{
  cms.rows=r.rows;cms.next=r.hasNext;const row=r.rows.find(x=>x.article_id===(selectId||selected));
  if(row)selectCms(row);else {cms.form=cmsNew();cms.published=null;cms.dirty=false;cms.history=[];cms.uncertain=false;}
 }
 cms.message='ok';render();
}
async function changeCms(action){
 if(!cmsLive()||cms.busy||cms.uncertain||!cmsRoute(route()))return;
 if(action!=='save_draft'&&(!cms.form.article_id||cms.dirty)){cms.message='dirty';render();return}
 const input={...cms.form,action};
 if(action==='publish'&&cms.form.date){const dt=new Date(cms.form.date);if(!Number.isFinite(dt.getTime())){cms.message='invalid';render();return}input.publish_at=dt.toISOString()}
 const mark=++generation,who=access.user.id;cms.busy=true;cms.message='';render();
 const r=await authController.cmsChange(input,who);
 if(suspended||mark!==generation||!cmsRoute(route())||access.user?.id!==who)return;
 cms.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){cms.message=r.state;cms.uncertain=['conflict','uncertain'].includes(r.state);render();return}
 cms.form.article_id=r.article_id;cms.form.revision=r.revision;cms.published=r.publish_at;cms.dirty=false;cms.preview=false;cms.page=0;cms.message='ok';render();await loadCms(false,null,r.article_id);
}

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
 if(access.state==='authorized'&&cmsRoute(id))bindCms();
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
function clearGate(){
 generation++;authController?.invalidate();
 access={state:'checking',user:null,keys:new Set()};currentRows=null;cms=cmsInitial();render();
}
async function loadRows(){
 const kind=route(), who=access.user?.id;
 currentRows=null;render();
 if(suspended||access.state!=='authorized')return;
 if(cmsRoute(kind)){await loadCms(false,null);return;}
 const run=++generation;
 const permission=kind==='users'?'users.read':kind==='audit'?'audit.read':null;
 if(!VERIFIED_BACKEND||!authController||!permission||!access.keys.has(permission))return;
 const result=await authController.read(kind,pageIndex,who);
 if(suspended||run!==generation||kind!==route()||access.user?.id!==who)return;
 if(result.state==='forbidden'||result.state==='stale'){await refresh(false);return;}
 currentRows={...result,kind};render();
}
async function refresh(reloadRows=true){
 if(suspended)return;
 const run=++generation;
 authController?.invalidate();
 access={state:'checking',user:null,keys:new Set()};
 currentRows=null;cms=cmsInitial();render();
 try{
   if(!window.RAVDICCloud || !window.RAVDICAdmin)throw new Error('SDK unavailable');
   await window.RAVDICCloud.init();
   if(suspended||run!==generation)return;
   if(!authController)authController=window.RAVDICAdmin.controller(window.RAVDICCloud,{verifiedBackend:VERIFIED_BACKEND,verifiedCmsBackend:CMS_BACKEND_VERIFIED});
   const next=await authController.check();
   if(suspended||run!==generation)return;
   access=next;render();if(access.state==='authorized'&&reloadRows!==false)loadRows();
 }catch{if(!suspended&&run===generation){access={state:'unavailable',user:null,keys:new Set()};render()}}
}
function closeMenu(){document.body.classList.remove('menu-open');$('menu').setAttribute('aria-expanded','false')}
$('menu').onclick=()=>$('menu').setAttribute('aria-expanded',String(document.body.classList.toggle('menu-open')));
window.addEventListener('hashchange',()=>{closeMenu();pageIndex=0;cms=cmsInitial();loadRows();window.scrollTo(0,0)});
window.addEventListener('pagehide',()=>{suspended=true;clearGate()});
window.addEventListener('pageshow',e=>{if(e.persisted||suspended){suspended=false;clearGate();void refresh()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()});
render();
(async()=>{try{if(!window.RAVDICCloud)throw new Error('SDK unavailable');await window.RAVDICCloud.init();await window.RAVDICCloud.onAuthStateChange(()=>{clearGate();if(!suspended)setTimeout(()=>{if(!suspended)void refresh()},0)});if(!suspended)await refresh()}catch{if(!suspended){access={state:'unavailable',user:null,keys:new Set()};render()}}})();