const $=id=>document.getElementById(id);
let access={state:'checking',user:null,keys:new Set()}, authController=null, generation=0, pageIndex=0, currentRows=null, suspended=false;
// Core reads are approved for the read-only release; management stays disabled.
// Other backend switches stay off until their separate acceptance and rollout.
const VERIFIED_BACKEND=true;
const DIAGNOSTICS_BACKEND_VERIFIED=window.RAVDICCloud?.config?.diagnosticsEnabled===true;
const CMS_MEDIA_BACKEND_VERIFIED=window.RAVDICCloud?.config?.cmsMediaEnabled===true;
const CMS_BACKEND_VERIFIED=window.RAVDICCloud?.config?.cmsEnabled===true;
const SUPPORT_BACKEND_VERIFIED=window.RAVDICCloud?.config?.supportEnabled===true;
const QUALITY_BACKEND_VERIFIED=window.RAVDICCloud?.config?.supportQualityEnabled===true;
const MESSAGES_BACKEND_VERIFIED=window.RAVDICCloud?.config?.supportMessagesEnabled===true;
const BONUS_BACKEND_VERIFIED=window.RAVDICCloud?.config?.bonusEnabled===true;
const NOTIFICATIONS_BACKEND_VERIFIED=window.RAVDICCloud?.config?.notificationsEnabled===true;
const FINANCE_READ_BACKEND_VERIFIED=window.RAVDICCloud?.config?.financeReadEnabled===true;
const STAFF_CONSOLE=document.body?.dataset?.staffConsole==='true';
const STAFF_CONSOLE_VERIFIED=window.RAVDICCloud?.config?.staffConsoleEnabled===true;
const CATALOG_BACKEND_VERIFIED=window.RAVDICCloud?.config?.catalogEnabled===true;
const AI_CATALOG_BACKEND_VERIFIED=window.RAVDICCloud?.config?.aiCatalogEnabled===true;
const AI_PRICING_BACKEND_VERIFIED=window.RAVDICCloud?.config?.aiPricingEvidenceEnabled===true;
const AI_PROPOSAL_BACKEND_VERIFIED=window.RAVDICCloud?.config?.aiPriceProposalEnabled===true;
const AI_PUBLIC_PRICE_SNAPSHOT_ENABLED=window.RAVDICCloud?.config?.aiPublicPriceSnapshotEnabled===true;
const AI_MEDIA_BACKEND_VERIFIED=window.RAVDICCloud?.config?.aiMediaCatalogEnabled===true;
const AI_ANALYTICS_BACKEND_VERIFIED=window.RAVDICCloud?.config?.aiAnalyticsEnabled===true;
const AI_LEDGER_ANALYTICS_BACKEND_VERIFIED=window.RAVDICCloud?.config?.aiLedgerAnalyticsEnabled===true;
const DIALOGUES_BACKEND_VERIFIED=window.RAVDICCloud?.config?.dialoguesEnabled===true;
let dialogueTarget=null;
const dialogueCanUse=()=>DIALOGUES_BACKEND_VERIFIED&&!STAFF_CONSOLE&&!suspended&&access.state==='authorized'&&access.keys.has('users.read');
const USER_SEARCH_BACKEND_VERIFIED=window.RAVDICCloud?.config?.userSearchEnabled===true;
const ROLE_BACKEND_VERIFIED=window.RAVDICCloud?.config?.rolesEnabled===true;
const PRODUCT_MANAGEMENT_VERIFIED=window.RAVDICCloud?.config?.productAccessEnabled===true;
const OVERVIEW_BACKEND_VERIFIED=window.RAVDICCloud?.config?.overviewEnabled===true;
const copy={
 checking:['Проверяем сессию…','Checking session…'],
 'signed-out':['Войдите в аккаунт RAVDIC.','Sign in to your RAVDIC account.'],
 mfa:['Для Administration требуется подтверждённая двухфакторная аутентификация (AAL2).','Administration requires verified two-factor authentication (AAL2).'],
 forbidden:['Нет административных разрешений.','Administrative permissions required.'],
 unavailable:['Не удалось безопасно проверить доступ. Повторите попытку.','Unable to verify access securely. Please retry.'],
 authorized:['Доступ подтверждён. Пользователи и журнал доступны для чтения по разрешениям; изменения пока отключены.','Access verified. User and audit reads follow permissions; writes remain disabled.']
};
const entry=new URL('../auth/login/',document.currentScript.src);
function loginUrl(){const out=new URL(entry);out.searchParams.set('return',new URL('./',location.href).href);return out.href;}
function route(){if(STAFF_CONSOLE)return 'support';let id=location.hash.slice(1);return sections.some(s=>s[0]===id)&&(id!=='dialogues'||dialogueCanUse())?id:'home';}
function statusNotice(){if(STAFF_CONSOLE)return '<div class="notice" role="status">'+(access.state==='authorized'?t('Доступ подтверждён. Рабочий кабинет службы поддержки.','Access verified. Support staff workspace.'):(access.state==='forbidden'?t('Требуются полномочия службы поддержки.','Support staff permission required.'):access.state==='mfa'?t('Для кабинета поддержки нужна двухфакторная аутентификация (AAL2).','Support staff workspace requires two-factor authentication (AAL2).'):t(...(copy[access.state]||copy.unavailable))))+'</div>';const label=access.state==='authorized'&&BONUS_BACKEND_VERIFIED?t('Доступ подтверждён. Начисление бонусов доступно по разрешениям; реальные платежи отключены.','Access verified. Bonus grants follow permissions; real payments disabled.'):access.state==='authorized'&&PRODUCT_MANAGEMENT_VERIFIED?t('Доступ подтверждён. Новости, поддержка, роли и продуктовые доступы доступны по разрешениям; финансовые операции отключены.','Access verified. News, support, roles and product access follow permissions; finances stay disabled.'):access.state==='authorized'&&ROLE_BACKEND_VERIFIED?t('Доступ подтверждён. Новости, поддержка и роли доступны по разрешениям; финансовые операции и управление продуктовым доступом отключены.','Access verified. News, support and roles follow permissions; finances and product access changes stay disabled.'):access.state==='authorized'&&SUPPORT_BACKEND_VERIFIED?t('Доступ подтверждён. Новости и поддержка доступны по разрешениям; другие изменения отключены.','Access verified. News and support follow permissions; other mutations stay disabled.'):access.state==='authorized'&&CMS_BACKEND_VERIFIED?t('Доступ подтверждён. Новости доступны по разрешениям; другие изменения отключены.','Access verified. News management follows permissions; other mutations stay disabled.'):t(...(copy[access.state]||copy.unavailable));return '<div class="notice" role="status">'+label+'</div>';}
const cmsSiteKeys=['corporation','games','robotics','apps','web'];
const cmsNew=()=>({article_id:null,revision:0,title_ru:'',title_en:'',body_ru:'',body_en:'',sites:[],media_key:null,remove_media:false,date:''});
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
 cms.form={article_id:row.article_id,revision:row.revision,title_ru:typeof row.title_ru==='string'?row.title_ru:'',title_en:typeof row.title_en==='string'?row.title_en:'',body_ru:typeof row.body_ru==='string'?row.body_ru:'',body_en:typeof row.body_en==='string'?row.body_en:'',sites:Array.isArray(row.sites)?row.sites.filter(x=>cmsSiteKeys.includes(x)):[],media_key:CMS_MEDIA_BACKEND_VERIFIED&&window.RAVDICAdmin.mediaKey(row.media_key)?row.media_key:null,remove_media:false,date:''};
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
 $('cms-preview').onclick=()=>{if(!cmsCanUse())return;const candidate=window.RAVDICAdmin.cmsParams({...cms.form,action:'save_draft'},CMS_MEDIA_BACKEND_VERIFIED);if(!candidate){cms.message='invalid';render();return;}cms.preview=true;cms.message='';render()};
 $('cms-preview-panel').hidden=!cms.preview;
 if(cms.preview){$('cms-preview-title').textContent=lang==='ru'?cms.form.title_ru:cms.form.title_en;$('cms-preview-body').textContent=lang==='ru'?cms.form.body_ru:cms.form.body_en;$('cms-preview-sites').textContent=cms.form.sites.join(', ');if(cms.form.media_key)void cmsPreviewImage(cms.form.media_key)}
 for(const action of ['save_draft','publish','unpublish'])$(action==='save_draft'?'cms-save':'cms-'+action).onclick=()=>changeCms(action);
 $('cms-history').onclick=()=>{cms.hpage=0;return loadCms(true,cms.form.article_id)};
 $('cms-hprev').onclick=()=>{cms.hpage--;loadCms(true,cms.form.article_id)};$('cms-hnext').onclick=()=>{cms.hpage++;loadCms(true,cms.form.article_id)};
 if(CMS_MEDIA_BACKEND_VERIFIED){const file=$('cms-media-file'),upload=$('cms-media-upload'),remove=$('cms-media-remove');$('cms-media-status').textContent=cms.form.media_key?t('Изображение прикреплено.','Image attached.'):t('Изображение не выбрано.','No image attached.');file.onchange=()=>{upload.disabled=!cmsLive()||cms.busy||!file.files?.length};upload.onclick=()=>cmsUploadImage(file.files?.[0]);remove.onclick=()=>{if(!cmsLive()||cms.busy)return;cms.form.media_key=null;cms.form.remove_media=true;cms.dirty=true;cms.preview=false;render()}}
 const tb=$('cms-history-rows');tb.replaceChildren();
 for(const h of cms.history){const tr=document.createElement('tr');for(const v of [h.revision,h.action,h.occurred_at,lang==='ru'?h.snapshot?.title_ru:h.snapshot?.title_en]){const td=document.createElement('td');td.textContent=v==null?'—':String(v);tr.append(td)}tb.append(tr)}
 cmsButtons();
}
function cmsButtons(){
 const live=cmsLive()&&!cms.busy, editable=live&&!cms.uncertain, saved=Boolean(cms.form.article_id)&&!cms.dirty;
 if(CMS_MEDIA_BACKEND_VERIFIED){$('cms-media-file').disabled=!editable;$('cms-media-upload').disabled=!editable||!$('cms-media-file').files?.length;$('cms-media-remove').disabled=!editable||!cms.form.media_key;}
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
async function cmsUploadImage(file){
 if(!file||!CMS_MEDIA_BACKEND_VERIFIED||!cmsLive()||cms.busy||cms.uncertain)return;
 const mark=++generation,actor=access.user.id;cms.busy=true;render();const r=await authController.cmsMediaUpload(file,actor);
 if(suspended||mark!==generation||!cmsRoute(route())||access.user?.id!==actor)return;cms.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){cms.message=r.state;render();$('cms-media-status').textContent=t('Не удалось подтвердить загрузку. Изображение не прикреплено.','Upload not confirmed. Image was not attached.');return}
 cms.form.media_key=r.key;cms.form.remove_media=false;cms.dirty=true;cms.preview=false;cms.message='ok';render();
}
async function cmsPreviewImage(key){const img=$('cms-preview-image'),mark=generation,actor=access.user?.id;if(!img||!CMS_MEDIA_BACKEND_VERIFIED||!cmsLive())return;const r=await authController.cmsMediaDownload(key,actor);if(r.state!=='ok'||suspended||mark!==generation||!img.isConnected||cms.form.media_key!==key||!cms.preview)return;const u=URL.createObjectURL(r.blob);img.onload=img.onerror=()=>URL.revokeObjectURL(u);img.alt=t('Изображение новости','News image');img.src=u;img.hidden=false}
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
 const input={...cms.form,action,remove_media:action==='save_draft'&&cms.form.remove_media===true};
 if(action==='publish'&&cms.form.date){const dt=new Date(cms.form.date);if(!Number.isFinite(dt.getTime())){cms.message='invalid';render();return}input.publish_at=dt.toISOString()}
 const mark=++generation,who=access.user.id;cms.busy=true;cms.message='';render();
 const r=await authController.cmsChange(input,who);
 if(suspended||mark!==generation||!cmsRoute(route())||access.user?.id!==who)return;
 cms.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){cms.message=r.state;cms.uncertain=['conflict','uncertain'].includes(r.state);render();return}
 cms.form.article_id=r.article_id;cms.form.revision=r.revision;cms.published=r.publish_at;cms.dirty=false;cms.preview=false;cms.page=0;cms.message='ok';render();await loadCms(false,null,r.article_id);
}

const supportInitial=()=>({rows:[],selected:null,filter:null,page:0,next:false,busy:false,uncertain:false,message:'',reply:'',newStatus:'in_progress',quality:null,qualityPage:0,qualityScore:'',qualityNote:'',qualityReady:false,qualityMessage:'',thread:[],threadPage:0,threadNext:false,threadMessage:''});
let support=supportInitial();
function supportCanUse(){return !suspended&&access.state==='authorized'&&access.keys.has('support.manage')}
function supportLive(){return supportCanUse()&&SUPPORT_BACKEND_VERIFIED&&Boolean(authController)}
function supportMsg(code){
 const labels={off:['Сервер поддержки ещё не проверен; обращения и операции отключены.','Support backend not verified; tickets and updates disabled.'],denied:['Нет разрешения support.manage.','Missing support.manage permission.'],ok:['Данные обновлены.','Data refreshed.'],saved:['Изменение сохранено в кабинете.','Update saved in the account.'],noop:['Изменений нет.','No changes.'],invalid:['Проверьте статус и ответ. Для решения требуется ответ.','Check status and reply. Resolving requires a reply.'],conflict:['Обращение изменилось или закрыто. Обновите список.','Ticket changed or closed. Reload the list.'],uncertain:['Результат не подтверждён. Не повторяйте: обновите список.','Result not confirmed. Do not retry; reload the list.'],unavailable:['Данные недоступны.','Data unavailable.'],busy:['Запрос выполняется…','Request in progress…']};
 return t(...(labels[code]||labels.unavailable));
}
const supportStatusLabel=status=>({open:t('Открыто','Open'),in_progress:t('В работе','In progress'),resolved:t('Решено','Resolved')})[status]||'-';
function selectSupport(row){support.selected=row||null;support.reply='';support.newStatus=row?.status==='resolved'?'resolved':'in_progress';support.uncertain=false;support.quality=null;support.qualityPage=0;support.qualityScore='';support.qualityNote='';support.qualityReady=false;support.qualityMessage='';support.thread=[];support.threadPage=0;support.threadNext=false;support.threadMessage=''}
function bindSupport(){
 const status=$('support-status');if(!status)return;
 status.textContent=supportMsg(!supportCanUse()?'denied':support.busy?'busy':support.message||(!SUPPORT_BACKEND_VERIFIED?'off':'ok'));
 const live=supportLive()&&!support.busy, editable=live&&!support.uncertain&&support.selected?.status!=='resolved'&&Boolean(support.selected);
 const filter=$('support-filter');filter.value=support.filter||'';filter.disabled=!live;filter.onchange=()=>{support.filter=filter.value||null;support.page=0;selectSupport(null);return loadSupport()};
 $('support-reload').disabled=!live;$('support-reload').onclick=()=>loadSupport();
 $('support-prev').disabled=!live||support.page===0;$('support-prev').onclick=()=>{support.page--;return loadSupport()};
 $('support-next').disabled=!live||!support.next;$('support-next').onclick=()=>{support.page++;return loadSupport()};
 const list=$('support-tickets');list.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent=support.rows.length?t('Выберите обращение','Select ticket'):t('Нет обращений','No tickets');list.append(blank);
 for(const row of support.rows){const opt=document.createElement('option');opt.value=row.ticket_id;opt.textContent=(typeof row.subject==='string'?row.subject:row.ticket_id)+' · '+supportStatusLabel(row.status);list.append(opt)}
 list.value=support.selected?.ticket_id||'';list.disabled=!live||support.uncertain;list.onchange=()=>{selectSupport(support.rows.find(row=>row.ticket_id===list.value));support.message='';render();if(MESSAGES_BACKEND_VERIFIED)void loadSupportThread()};
 const row=support.selected;
 $('support-ticket').hidden=!row;
 $('support-subject').textContent=row?.subject||'';
 $('support-body').textContent=row?.body||'';
 $('support-meta').textContent=row?`${row.ticket_id} · ${supportStatusLabel(row.status)} · ${row.updated_at}`:'';
 $('support-existing').textContent=row?.staff_reply||'—';
 $('support-new-status').value=support.newStatus;$('support-new-status').disabled=!editable;$('support-new-status').onchange=e=>{support.newStatus=e.target.value};
 $('support-reply').value=support.reply;$('support-reply').disabled=!editable;$('support-reply').oninput=e=>{support.reply=e.target.value};
 $('support-save').disabled=!editable;$('support-save').onclick=()=>updateSupport();
 bindSupportThread();bindQuality();
}


function bindSupportThread(){
 const sec=$('support-thread');if(!sec)return;
 const allowed=MESSAGES_BACKEND_VERIFIED&&supportLive()&&Boolean(support.selected);sec.hidden=!allowed;if(!allowed)return;
 $('support-thread-status').textContent=support.threadMessage||t('Сообщения сохраняются по порядку, без редактирования.','Messages are stored in order without edits.');
 const rows=$('support-thread-rows');rows.replaceChildren();
 for(const h of support.thread){const card=document.createElement('article');card.className='cms-block';const meta=document.createElement('p'),body=document.createElement('p');meta.className='muted';meta.textContent=(h.sender==='staff'?t('Поддержка','Support'):t('Пользователь','User'))+(h.actor_name?' · '+h.actor_name:'')+(h.actor_id?' · '+h.actor_id:'')+' · '+h.sent_at;body.textContent=h.body;body.style.whiteSpace='pre-wrap';card.append(meta,body);rows.append(card)}
 const live=!support.busy;$('support-thread-reload').disabled=!live;$('support-thread-reload').onclick=()=>loadSupportThread();
 $('support-thread-prev').disabled=!live||support.threadPage===0;$('support-thread-prev').onclick=()=>{support.threadPage--;return loadSupportThread()};
 $('support-thread-next').disabled=!live||!support.threadNext;$('support-thread-next').onclick=()=>{support.threadPage++;return loadSupportThread()};
}
async function loadSupportThread(){
 if(!MESSAGES_BACKEND_VERIFIED||!supportLive()||support.busy||!support.selected||route()!=='support')return;
 const mark=++generation,who=access.user.id,ticket=support.selected.ticket_id;
 support.busy=true;support.threadMessage=t('Загрузка…','Loading…');render();
 const r=await authController.supportMessages(ticket,support.threadPage,who);
 if(suspended||mark!==generation||route()!=='support'||access.user?.id!==who||support.selected?.ticket_id!==ticket)return;
 support.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 support.thread=r.state==='ok'?r.rows:[];support.threadNext=r.state==='ok'&&r.hasNext;support.threadMessage=r.state==='ok'?(r.rows.length?'':t('Новых сообщений нет.','No additional messages.')):supportMsg(r.state);render();
}

function qualityCanView(){return !STAFF_CONSOLE&&QUALITY_BACKEND_VERIFIED&&supportLive()&&access.keys.has('roles.manage')}
function qualityCanUse(){return qualityCanView()&&support.selected?.status==='resolved'}
function bindQuality(){
 const panel=$('quality-panel');if(!panel)return;
 const allowed=qualityCanView();panel.hidden=!allowed;
 if(!allowed)return;
 if(!qualityCanUse()){$('quality-status').textContent=t('Выберите закрытое обращение в списке выше.','Select a resolved ticket from the list above.');$('quality-load').disabled=true;$('quality-details').hidden=true;return;}
 const x=support.quality,live=!support.busy&&!support.uncertain;
 $('quality-status').textContent=support.qualityMessage;
 $('quality-load').disabled=!live;$('quality-load').onclick=()=>{support.qualityPage=0;return loadQuality()};
 $('quality-details').hidden=!x;if(!x)return;
 $('quality-resolver').textContent=t('Закрыл обращение: ','Resolved by: ')+(x.resolver_name?x.resolver_name+' · ':'')+(x.resolver_id||t('Не установлен','Unknown'));
 $('quality-date').textContent=t('Дата закрытия: ','Resolved at: ')+x.resolved_at;
 $('quality-history-count').textContent=x.total?t('Записей: ','Records: ')+x.total:t('История изменений не была записана. Текст итогового ответа выше.','No change history recorded. Final reply shown above.');
 const hist=$('quality-history');hist.replaceChildren();
 for(const h of x.history){
  const card=document.createElement('article');card.className='cms-block';
  const lines=[(h.actor_name?h.actor_name+' · ':'')+(h.actor_id||t('Не установлен','Unknown'))+' · '+h.occurred_at,supportStatusLabel(h.old_status)+' → '+supportStatusLabel(h.new_status),t('Первый ответ на тот момент: ','First reply at that time: ')+(h.reply||'—')];
  for(const value of lines){const p=document.createElement('p');p.style.whiteSpace='pre-wrap';p.style.overflowWrap='anywhere';p.textContent=value;card.append(p)}hist.append(card);
 }
 $('quality-prev').disabled=!live||support.qualityPage===0;$('quality-prev').onclick=()=>{support.qualityPage--;return loadQuality()};
 $('quality-next').disabled=!live||(support.qualityPage+1)*25>=x.total;$('quality-next').onclick=()=>{support.qualityPage++;return loadQuality()};
 $('quality-existing').textContent=x.evaluation?t('Оценка: ','Rating: ')+x.evaluation.score+'/5 · '+x.evaluation.reviewed_at+(x.evaluation.note?' · '+x.evaluation.note:''):'';
 $('quality-form').hidden=Boolean(x.evaluation);if(x.evaluation)return;
 const score=$('quality-score'),note=$('quality-note');score.value=support.qualityScore;note.value=support.qualityNote;
 score.disabled=note.disabled=!live||support.qualityReady;
 const update=()=>{$('quality-prepare').disabled=!live||!support.qualityScore||support.qualityReady};
 score.onchange=()=>{support.qualityScore=score.value;update()};note.oninput=()=>{support.qualityNote=note.value};update();
 $('quality-prepare').onclick=()=>{if(!live||!support.qualityScore)return;support.qualityReady=true;render()};
 $('quality-confirm-panel').hidden=!support.qualityReady;
 $('quality-confirm-text').textContent=t('Подтвердите оценку: ','Confirm rating: ')+support.qualityScore+'/5 '+support.qualityNote;
 $('quality-confirm').disabled=!live||!support.qualityReady;$('quality-confirm').onclick=()=>rateQuality();
 $('quality-cancel').disabled=!live;$('quality-cancel').onclick=()=>{support.qualityReady=false;render()};
}
async function loadQuality(){
 if(!qualityCanUse()||support.busy||route()!=='support')return;
 const mark=++generation,who=access.user.id,ticket=support.selected.ticket_id;
 support.busy=true;support.qualityReady=false;support.qualityMessage=t('Загрузка…','Loading…');render();
 const r=await authController.supportQualityRead(ticket,support.qualityPage,who);
 if(suspended||mark!==generation||route()!=='support'||access.user?.id!==who||support.selected?.ticket_id!==ticket)return;
 support.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 support.quality=r.state==='ok'?r.data:null;support.qualityMessage=r.state==='ok'?'':supportMsg(r.state);render();
}
async function rateQuality(){
 if(!qualityCanUse()||support.busy||support.uncertain||!support.qualityReady||!support.quality||support.quality.evaluation)return;
 const mark=++generation,who=access.user.id,ticket=support.selected.ticket_id,score=Number(support.qualityScore),note=support.qualityNote;
 support.busy=true;support.qualityReady=false;render();
 const r=await authController.supportQualityRate(ticket,score,note,who);
 if(suspended||mark!==generation||route()!=='support'||access.user?.id!==who||support.selected?.ticket_id!==ticket)return;
 support.busy=false;support.quality=null;support.qualityScore='';support.qualityNote='';
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){support.qualityMessage=supportMsg(r.state);render();return}
 await loadQuality();
}

async function loadSupport(preserveMessage=''){
 if(!supportLive()||support.busy||route()!=='support')return;
 const mark=++generation, who=access.user.id, selected=support.selected?.ticket_id;
 support.busy=true;support.message='';render();
 const r=await authController.supportRead(support.filter,support.page,who);
 if(suspended||mark!==generation||route()!=='support'||access.user?.id!==who)return;
 support.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){support.message=r.state;support.rows=[];selectSupport(null);render();return}
 support.rows=r.rows;support.next=r.hasNext;selectSupport(r.rows.find(row=>row.ticket_id===selected));support.message=preserveMessage||'ok';render();if(MESSAGES_BACKEND_VERIFIED&&support.selected)await loadSupportThread();
}
async function updateSupport(){
 const row=support.selected;if(!supportLive()||support.busy||support.uncertain||route()!=='support'||!row||row.status==='resolved')return;
 const reply=support.reply.trim()||null;
 if(!['in_progress','resolved'].includes(support.newStatus)||support.reply.length>4000||support.newStatus==='resolved'&&!reply&&!row.staff_reply){support.message='invalid';render();return}
 const input={ticket_id:row.ticket_id,expected_status:row.status,expected_updated_at:row.updated_at,new_status:support.newStatus,staff_reply:reply};
 const mark=++generation,who=access.user.id;support.busy=true;support.message='';render();
 const r=await authController.supportUpdate(input,who);
 if(suspended||mark!==generation||route()!=='support'||access.user?.id!==who)return;
 support.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){support.message=r.state;support.uncertain=['conflict','uncertain'].includes(r.state);render();return}
 support.reply='';render();await loadSupport(r.changed?'saved':'noop');
}

const verifiedRoleKeys=['admin','developer','support','user'];
const readableRole=k=>({admin:t('Администратор','Administrator'),developer:t('Разработчик','Developer'),support:t('Поддержка','Support'),user:t('Пользователь','User'),owner:t('Владелец','Owner')})[k]||k;
// ravdic_account is catalogued but deliberately excluded here: core-account access is not managed by this control.
const verifiedProductKeys=['ai_studio','evo_robotics','evoai','ravdic_games','ravdic_labs'];
const roleInitial=()=>({rows:[],target:null,page:0,next:false,busy:false,uncertain:false,message:'',action:null,key:'',status:'suspended',confirmed:null,confirmText:'',productRows:[],productAction:'',productStatus:'',productDate:''});
let roles=roleInitial();
const roleRoute=id=>id==='roles'||id==='products';
function roleCanUse(){const id=route();return !suspended&&access.state==='authorized'&&roleRoute(id)&&access.keys.has('users.read')&&access.keys.has(id==='roles'?'roles.manage':'products.access_manage')&&(id!=='products'||access.keys.has('roles.manage'))}
function roleGate(){return route()==='roles'?ROLE_BACKEND_VERIFIED:PRODUCT_MANAGEMENT_VERIFIED}
function roleLive(){return roleCanUse()&&roleGate()&&Boolean(authController)}
function roleMsg(code){
 const labels={off:['Сервер управления ролями и продуктами ещё не проверен; изменения отключены.','Role/product backend not verified; changes disabled.'],denied:['Недостаточно разрешений для списка пользователей и изменений.','Insufficient permissions to list users and make changes.'],ok:['Список обновлён.','List refreshed.'],saved:['Сервер подтвердил изменение.','Server confirmed the change.'],noop:['Изменений нет.','No changes.'],invalid:['Выберите допустимое действие и пользователя.','Choose an allowed action and target.'],conflict:['Пользователь или его роли изменились. Обновите список.','User or roles changed. Reload the list.'],uncertain:['Результат не подтверждён. Не повторяйте: обновите список.','Result not confirmed. Do not retry; reload the list.'],unavailable:['Данные недоступны.','Data unavailable.'],busy:['Запрос выполняется…','Request in progress…']};
 return t(...(labels[code]||labels.unavailable));
}
function forgetRoleConfirmation(){roles.confirmed=null;roles.confirmText=''}
function bindRoles(){
 const status=$('role-status');if(!status)return;
 status.textContent=roleMsg(!roleCanUse()?'denied':roles.busy?'busy':roles.message||(!roleGate()?'off':'ok'));
 const live=roleLive()&&!roles.busy, blocked=roles.uncertain||Boolean(roles.confirmed), id=route();
 if(!roles.action)roles.action=id==='roles'?'assign':'restrict';
 $('role-reload').disabled=!live||Boolean(roles.confirmed);$('role-reload').onclick=()=>loadRoleTargets();
 $('role-prev').disabled=!live||blocked||roles.page===0;$('role-prev').onclick=()=>{roles.page--;return loadRoleTargets()};
 $('role-next').disabled=!live||blocked||!roles.next;$('role-next').onclick=()=>{roles.page++;return loadRoleTargets()};
 const list=$('role-target');list.replaceChildren();let opt=document.createElement('option');opt.value='';opt.textContent=t('Выберите пользователя','Select user');list.append(opt);
 for(const row of roles.rows){opt=document.createElement('option');opt.value=row.user_id;opt.textContent=(row.display_name||row.user_id);list.append(opt)}
 list.value=roles.target?.user_id||'';list.disabled=!live||blocked;list.onchange=()=>{roles.target=roles.rows.find(row=>row.user_id===list.value)||null;roles.key='';forgetRoleConfirmation();render()};
 $('role-current').textContent=roles.target?t('Текущие роли: ','Current roles: ')+roles.target.assigned_roles.map(readableRole).join(', '):'';
 $('role-action').value=roles.action;$('role-action').disabled=!live||blocked;$('role-action').onchange=e=>{roles.action=e.target.value;roles.key='';forgetRoleConfirmation();render()};
 const key=$('role-key');key.replaceChildren();opt=document.createElement('option');opt.value='';opt.textContent='—';key.append(opt);
 const keys=id==='roles'?verifiedRoleKeys.filter(k=>roles.action==='revoke'?k!=='user'&&roles.target?.assigned_roles.includes(k):!roles.target?.assigned_roles.includes(k)):verifiedProductKeys;
 for(const k of keys){opt=document.createElement('option');opt.textContent=id==='roles'?readableRole(k):k;opt.value=k;key.append(opt)}
 key.value=keys.includes(roles.key)?roles.key:'';key.disabled=!live||blocked;key.onchange=()=>{roles.key=key.value;forgetRoleConfirmation();render()};
 const accessSelect=$('role-access');if(accessSelect&&id==='products'){accessSelect.value=roles.status;accessSelect.disabled=!live||blocked;accessSelect.onchange=e=>{roles.status=e.target.value;forgetRoleConfirmation();render()}}
 $('role-prepare').disabled=!live||blocked||!roles.target||!roles.key||roles.action==='grant';$('role-prepare').onclick=()=>{
  if(!roleLive()||roles.busy||roles.uncertain||!roles.target||roles.confirmed||roles.action==='grant')return;
  const input={action:roles.action,user_id:roles.target.user_id,role_key:roles.key,product_key:roles.key,access_status:roles.status};
  const handle=authController.prepareRoleAction(input,access.user.id);
  if(!handle){roles.message='invalid';render();return}
  roles.confirmed=handle;roles.confirmText=`${t('Подтвердите','Confirm')}: ${roles.action==='assign'?t('Назначить','Assign'):roles.action==='revoke'?t('Отозвать','Revoke'):t('Ограничить','Restrict')} · ${id==='roles'?readableRole(roles.key):roles.key} · ${roles.target.display_name||roles.target.user_id} (${roles.target.user_id})${id==='products'?' · '+roles.status:''}`;render()
 };
 $('role-confirm-panel').hidden=!roles.confirmed;$('role-confirm-text').textContent=roles.confirmText;
 $('role-confirm').disabled=!live||!roles.confirmed;$('role-confirm').onclick=()=>confirmRole();
 $('role-cancel').disabled=!roles.confirmed||roles.busy;$('role-cancel').onclick=()=>{forgetRoleConfirmation();render()};
}
async function loadRoleTargets(keep=''){
 if(!roleLive()||roles.busy||!roleRoute(route()))return;
 const mark=++generation,who=access.user.id,id=route(),selected=roles.target?.user_id;
 forgetRoleConfirmation();roles.busy=true;roles.message='';render();
 const r=await authController.roleRead(roles.page,id,who);
 if(suspended||mark!==generation||route()!==id||access.user?.id!==who)return;
 roles.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){roles.message=r.state;roles.rows=[];roles.target=null;render();return}
 roles.rows=r.rows;roles.next=r.hasNext;roles.target=r.rows.find(row=>row.user_id===selected)||null;roles.uncertain=false;roles.message=keep||'ok';roles.key='';roles.productRows=[];roles.productAction='';roles.productStatus='';roles.productDate='';render();if(id==='products'&&roles.target)await loadProductDetails(keep)
}
async function confirmRole(){
 if(!roleLive()||roles.busy||roles.uncertain||!roles.confirmed)return;
 const handle=roles.confirmed,mark=++generation,who=access.user.id,id=route();forgetRoleConfirmation();roles.busy=true;roles.message='';render();
 const r=await authController.confirmRoleAction(handle,who);
 if(suspended||mark!==generation||route()!==id||access.user?.id!==who)return;
 roles.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){roles.uncertain=['conflict','uncertain'].includes(r.state);roles.message=r.state;render();return}
 await loadRoleTargets(r.changed?'saved':'noop');
}

const productAccessLabel=k=>({active:t('Активный','Active'),early_access:t('Ранний доступ','Early access'),suspended:t('Приостановлен','Suspended'),revoked:t('Отозван','Revoked'),released:t('Выпущен','Released'),development:t('В разработке','Development'),planned:t('Запланирован','Planned'),archived:t('Архив','Archived')})[k]||k;
function bindProductEditor(){
 const status=$('product-access-status');if(!status)return;
 status.textContent=roleMsg(!roleCanUse()?'denied':roles.busy?'busy':roles.message||(!roleGate()?'off':'ok'));
 const live=roleLive()&&!roles.busy,blocked=roles.uncertain||Boolean(roles.confirmed),select=$('product-target');
 function option(parent,value,label){const option=document.createElement('option');option.value=value;option.textContent=label;parent.append(option)}
 select.replaceChildren();option(select,'',t('Выберите пользователя','Select user'));for(const r of roles.rows)option(select,r.user_id,r.display_name||r.user_id);
 select.value=roles.target?.user_id||'';select.disabled=!live||blocked;select.onchange=()=>{roles.target=roles.rows.find(r=>r.user_id===select.value)||null;roles.key='';roles.productRows=[];roles.productAction='';roles.productDate='';roles.productStatus='';forgetRoleConfirmation();render();if(roles.target)void loadProductDetails()};
 $('product-reload').disabled=!live||Boolean(roles.confirmed);$('product-reload').onclick=()=>loadRoleTargets();
 $('product-prev').disabled=!live||blocked||roles.page===0;$('product-prev').onclick=()=>{roles.page--;return loadRoleTargets()};
 $('product-next').disabled=!live||blocked||!roles.next;$('product-next').onclick=()=>{roles.page++;return loadRoleTargets()};
 const key=$('product-key');key.replaceChildren();option(key,'',t('Выберите продукт','Select product'));for(const r of roles.productRows)option(key,r.product_key,r.product_name+' · '+productAccessLabel(r.product_status));
 key.value=roles.key;key.disabled=!live||blocked||!roles.target||!roles.productRows.length;key.onchange=()=>{roles.key=key.value;roles.productAction='';roles.productDate='';roles.productStatus='';forgetRoleConfirmation();render()};
 const row=roles.productRows.find(r=>r.product_key===roles.key);
 $('product-current').textContent=row?row.access_status?t('Текущий доступ: ','Current access: ') +productAccessLabel(row.access_status)+' · '+(row.expires_at?t('До: ','Until: ')+new Date(row.expires_at).toLocaleString():t('Бессрочно','Permanent')):t('Доступ не назначен.','No access assigned.'):'';
 const act=$('product-action');act.value=roles.productAction;act.disabled=!live||blocked||!row;act.onchange=()=>{roles.productAction=act.value;roles.productStatus='';roles.productDate='';forgetRoleConfirmation();render()};
 const state=$('product-state');state.replaceChildren();option(state,'',t('Выберите статус','Select status'));for(const [v,label] of (roles.productAction==='restrict'?[['suspended',t('Приостановлен','Suspended')],['revoked',t('Отозван','Revoked')]]:[['active',t('Активный','Active')],['early_access',t('Ранний доступ','Early access')]]))option(state,v,label);
 state.value=roles.productStatus;state.disabled=!live||blocked||!roles.productAction;state.onchange=()=>{roles.productStatus=state.value;forgetRoleConfirmation();render()};
 const date=$('product-date');$('product-date-field').hidden=roles.productAction!=='grant_until';date.value=roles.productDate;date.disabled=!live||blocked||roles.productAction!=='grant_until';date.oninput=()=>{roles.productDate=date.value;forgetRoleConfirmation()};
 const review=$('product-review');review.disabled=!live||blocked||!row||!roles.productAction||!roles.productStatus;review.onclick=()=>{
  if(!roleLive()||roles.busy||roles.uncertain||!row||roles.confirmed)return;
  let expiry=null;if(roles.productAction==='grant_until'){const d=new Date(roles.productDate);if(!roles.productDate||!Number.isFinite(d.getTime())||d.getTime()<=Date.now()){roles.message='invalid';render();return;}expiry=d.toISOString()}
  const handle=authController.prepareProductAction({user_id:roles.target.user_id,product_key:row.product_key,action:roles.productAction,access_status:roles.productStatus,expires_at:expiry},access.user.id);
  if(!handle){roles.message='invalid';render();return}
  roles.confirmed=handle;roles.confirmText=[roles.target.display_name||roles.target.user_id,'('+roles.target.user_id+')',row.product_name,productAccessLabel(roles.productStatus),roles.productAction==='grant_permanent'?t('БЕССРОЧНО','PERMANENT'):roles.productAction==='grant_until'?t('До ','Until ')+new Date(expiry).toLocaleString()+' ('+expiry+')':t('Срок сохраняется','Term preserved')].join(' · ');render();
 };
 $('product-confirm-panel').hidden=!roles.confirmed;$('product-confirm-text').textContent=roles.confirmText;
 const confirm=$('product-confirm');confirm.textContent=roles.productAction==='grant_permanent'?t('Подтвердить бессрочный доступ','Confirm permanent access'):t('Подтвердить изменение','Confirm change');confirm.disabled=!live||!roles.confirmed;confirm.onclick=()=>confirmProduct();
 $('product-cancel').disabled=!roles.confirmed||roles.busy;$('product-cancel').onclick=()=>{forgetRoleConfirmation();render()};
}
async function loadProductDetails(keep=''){
 if(!roleLive()||roles.busy||route()!=='products'||!roles.target)return;
 const mark=++generation,who=access.user.id,target=roles.target.user_id;roles.busy=true;roles.productRows=[];forgetRoleConfirmation();render();
 const r=await authController.productDetails(target,who);
 if(suspended||mark!==generation||route()!=='products'||access.user?.id!==who||roles.target?.user_id!==target)return;
 roles.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 roles.productRows=r.state==='ok'?r.rows:[];roles.message=r.state==='ok'?(keep||'ok'):r.state;render();
}
async function confirmProduct(){
 if(!roleLive()||route()!=='products'||roles.busy||roles.uncertain||!roles.confirmed)return;
 const handle=roles.confirmed,mark=++generation,who=access.user.id;forgetRoleConfirmation();roles.busy=true;render();
 const r=await authController.confirmProductAction(handle,who);
 if(suspended||mark!==generation||route()!=='products'||access.user?.id!==who)return;
 roles.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){roles.uncertain=['conflict','uncertain'].includes(r.state);roles.message=r.state;render();return;}
 await loadRoleTargets(r.changed?'saved':'noop');
}

const overviewInitial=()=>({users:null,products:null,busy:false,page:0,next:false});
let overview=overviewInitial();
const overviewRoute=id=>['home','analytics','products'].includes(id);
function overviewPermissions(){return access.state==='authorized'&&(['users.read','products.access_manage'].some(k=>access.keys.has(k)))}
function bindOverview(){
 const status=$('overview-status');if(!status)return;
 const enabled=OVERVIEW_BACKEND_VERIFIED&&overviewPermissions()&&!suspended;
 const labels={off:['Серверные показатели ещё не проверены.','Overview backend not verified.'],denied:['Недостаточно разрешений.','Insufficient permissions.'],loading:['Проверяем показатели…','Loading overview…'],ready:['Показаны только разрешённые подтверждённые агрегаты.','Only permitted, verified aggregates displayed.'],partial:['Некоторые показатели недоступны. Обновите данные.','Some metrics are unavailable. Reload the data.']};
 status.textContent=t(...labels[!overviewPermissions()?'denied':!enabled?'off':overview.busy?'loading':[overview.users,overview.products].some(x=>x&&x.state!=='ok')?'partial':'ready']);
 const row=overview.users?.state==='ok'?overview.users.rows[0]:null;
 $('overview-total').textContent=row?.total_accounts??'—';$('overview-new').textContent=row?.new_registrations??'—';$('overview-window').textContent=row?`${row.window_start||'—'} – ${row.window_end||'—'}`:'';
 for(const [id,value] of [['metric-total',row?.total_accounts],['metric-registrations',row?.new_registrations]]){const el=$(id);if(el)el.textContent=value??'—';const note=$(id+'-note');if(note)note.textContent=value!=null?t('Подтверждённые данные','Verified data'):overview.busy?t('Загрузка…','Loading…'):t('Недоступно','Unavailable')}
 const list=$('overview-products');list.replaceChildren();if(overview.products?.state==='ok')for(const r of overview.products.rows){const tr=document.createElement('tr');for(const v of [r.product_name||r.product_key,r.product_status,r.eligible_assigned_accounts,r.as_of]){const td=document.createElement('td');td.textContent=v??'—';tr.append(td)}list.append(tr)}
 $('overview-reload').disabled=!enabled||overview.busy;$('overview-reload').onclick=()=>loadOverview();
 $('overview-prev').disabled=!enabled||overview.busy||overview.page===0;$('overview-prev').onclick=()=>{overview.page--;return loadOverview()};
 $('overview-next').disabled=!enabled||overview.busy||!overview.next;$('overview-next').onclick=()=>{overview.page++;return loadOverview()};
}
async function loadOverview(){
 if(!OVERVIEW_BACKEND_VERIFIED||!overviewPermissions()||overview.busy||suspended||!overviewRoute(route())||!authController)return;
 const id=route(),who=access.user.id,view=overview;overview.busy=true;overview.users=null;overview.products=null;render();
 const still=()=>!suspended&&view===overview&&route()===id&&access.user?.id===who;
 for(const [kind,key] of [['users','users.read'],['products','products.access_manage']]){
  if(!access.keys.has(key))continue;
  const r=await authController.overviewRead(kind,overview.page,who);
  if(!still())return;
  if(r.state==='stale'||r.state==='forbidden'){await refresh(false);return}
  overview[kind]=r;if(kind==='products')overview.next=Boolean(r.hasNext);
 }
 overview.busy=false;render();
}


const bonusInitial=()=>({rows:[],target:null,page:0,next:false,currencies:[],currency:'',amount:'',reason:'',handle:null,confirmText:'',busy:false,uncertain:false,message:'',receipt:''});
let bonus=bonusInitial();
function bonusCanUse(){return BONUS_BACKEND_VERIFIED&&!suspended&&access.state==='authorized'&&['users.read','finance.wallets_read','finance.adjustments_manage','roles.manage'].every(k=>access.keys.has(k))&&Boolean(authController)}
function bonusFormat(raw,units){const s=String(raw).padStart(units+1,'0');return units?s.slice(0,-units)+(lang==='ru'?',':'.')+s.slice(-units):s}
function bonusMinor(value,units){if(typeof value!=='string'||!Number.isInteger(units)||units<0||units>4)return null;const m=value.trim().match(/^(0|[1-9][0-9]{0,18})(?:[.,]([0-9]+))?$/);if(!m||m[2]&&m[2].length>units)return null;const n=BigInt(m[1]+(m[2]||'').padEnd(units,'0'));return n>0n&&n<=9223372036854775807n?n.toString():null}
function bonusClear(){bonus.handle=null;bonus.confirmText=''}
function bonusBind(){
 const status=$('bonus-status');if(!status)return;
 const allowed=bonusCanUse(),live=allowed&&!bonus.busy,editable=live&&!bonus.uncertain&&!bonus.handle;
 status.textContent=!allowed?t('Доступно только владельцу с 2FA.','Owner with 2FA only.'):bonus.busy?t('Запрос выполняется.','Request in progress.'):bonus.message||t('Выберите пользователя и валюту.','Choose a user and currency.');
 const target=$('bonus-target');target.replaceChildren();let opt=document.createElement('option');opt.value='';opt.textContent=t('Выберите пользователя','Choose user');target.append(opt);
 for(const row of bonus.rows){opt=document.createElement('option');opt.value=row.user_id;opt.textContent=(row.display_name||row.email||row.user_id)+' · '+row.user_id;target.append(opt)}target.value=bonus.target?.user_id||'';target.disabled=!editable;target.onchange=()=>{bonus.target=bonus.rows.find(r=>r.user_id===target.value)||null;bonus.currencies=[];bonus.currency='';bonus.amount='';bonus.reason='';bonus.receipt='';bonusClear();render();if(bonus.target)void bonusLoadDetails()};
 const currency=$('bonus-currency');currency.replaceChildren();opt=document.createElement('option');opt.value='';opt.textContent=t('Выберите валюту','Choose currency');currency.append(opt);for(const row of bonus.currencies){opt=document.createElement('option');opt.value=row.currency_code;opt.textContent=row.currency_code;currency.append(opt)}currency.value=bonus.currency;currency.disabled=!editable||!bonus.target;currency.onchange=()=>{bonus.currency=currency.value;bonus.amount='';bonusClear();render()};
 const row=bonus.currencies.find(x=>x.currency_code===bonus.currency);
 $('bonus-current').textContent=row?t('Бонусы: ','Bonus: ')+bonusFormat(row.bonus_minor,row.minor_units)+' '+row.currency_code+' · '+t('Денежные средства: ','Cash: ')+bonusFormat(row.cash_minor,row.minor_units)+' '+row.currency_code:'';
 const amount=$('bonus-amount'),reason=$('bonus-reason');amount.value=bonus.amount;reason.value=bonus.reason;amount.disabled=reason.disabled=!editable||!row;
 const update=()=>{$('bonus-prepare').disabled=!editable||!row||!bonusMinor(bonus.amount,row.minor_units)||!bonus.reason.trim()||bonus.reason.length>500};
 amount.oninput=()=>{bonus.amount=amount.value;update()};reason.oninput=()=>{bonus.reason=reason.value;update()};update();
 $('bonus-reload').disabled=!live||Boolean(bonus.handle);$('bonus-reload').onclick=()=>bonusLoadTargets();
 $('bonus-prev').disabled=!editable||bonus.page===0;$('bonus-prev').onclick=()=>{bonus.page--;return bonusLoadTargets()};
 $('bonus-next').disabled=!editable||!bonus.next;$('bonus-next').onclick=()=>{bonus.page++;return bonusLoadTargets()};
 $('bonus-prepare').onclick=()=>{if(!editable||!row||!bonus.target)return;const minor=bonusMinor(bonus.amount,row.minor_units);if(!minor)return;const handle=authController.prepareBonus({user_id:bonus.target.user_id,currency_code:row.currency_code,amount_minor:minor,reason:bonus.reason,request_id:window.crypto.randomUUID()},access.user.id);if(!handle)return;bonus.handle=handle;bonus.confirmText=(bonus.target.display_name||bonus.target.email||bonus.target.user_id)+' ('+bonus.target.user_id+') · +'+bonusFormat(minor,row.minor_units)+' '+row.currency_code+' · '+bonus.reason;render()};
 $('bonus-confirm-panel').hidden=!bonus.handle;$('bonus-confirm-text').textContent=bonus.confirmText;$('bonus-confirm').disabled=!live||!bonus.handle;$('bonus-confirm').onclick=()=>bonusSubmit();$('bonus-cancel').disabled=!live;$('bonus-cancel').onclick=()=>{bonusClear();render()};
 $('bonus-receipt').textContent=bonus.receipt;
}
async function bonusLoadTargets(){
 if(!bonusCanUse()||bonus.busy||route()!=='finance')return;
 const mark=++generation,actor=access.user.id;bonus.busy=true;bonusClear();bonus.target=null;bonus.currencies=[];bonus.currency='';bonus.amount='';bonus.reason='';bonus.uncertain=false;render();
 const r=await authController.bonusTargets(bonus.page,actor);
 if(suspended||mark!==generation||route()!=='finance'||access.user?.id!==actor)return;
 bonus.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 bonus.rows=r.state==='ok'?r.rows:[];bonus.next=r.state==='ok'&&r.hasNext;bonus.message=r.state==='ok'?'':roleMsg(r.state);render();
}
async function bonusLoadDetails(){
 if(!bonusCanUse()||bonus.busy||!bonus.target||route()!=='finance')return;
 const mark=++generation,actor=access.user.id,target=bonus.target.user_id;bonus.busy=true;render();
 const r=await authController.bonusDetails(target,actor);
 if(suspended||mark!==generation||route()!=='finance'||access.user?.id!==actor||bonus.target?.user_id!==target)return;
 bonus.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 bonus.currencies=r.state==='ok'?r.rows:[];bonus.message=r.state==='ok'?'':roleMsg(r.state);render();
}
async function bonusSubmit(){
 if(!bonusCanUse()||bonus.busy||!bonus.handle||!bonus.target)return;
 const mark=++generation,actor=access.user.id,handle=bonus.handle,row=bonus.currencies.find(x=>x.currency_code===bonus.currency);
 bonusClear();bonus.busy=true;render();
 const r=await authController.confirmBonus(handle,actor);
 if(suspended||mark!==generation||route()!=='finance'||access.user?.id!==actor)return;
 bonus.busy=false;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){bonus.uncertain=true;bonus.message=t('Начисление не подтверждено. Не повторяйте: обновите список и проверьте баланс и журнал.','Grant not confirmed. Do not retry: reload and check the balance and audit.');render();return}
 bonus.receipt=t('Начислено: ','Granted: ')+bonusFormat(r.receipt.amount_minor,row.minor_units)+' '+row.currency_code+' · '+t('Бонусный остаток после начисления: ','Bonus balance after grant: ')+bonusFormat(r.receipt.bonus_after_minor,row.minor_units)+' · '+r.receipt.adjustment_id;
 bonus.amount='';bonus.reason='';render();await bonusLoadDetails();
}


let notificationAdmin={rows:[],busy:false,message:''};
function notificationAdminCanUse(){return NOTIFICATIONS_BACKEND_VERIFIED&&!suspended&&access.state==='authorized'&&access.keys.has('roles.manage')&&access.keys.has('audit.read')&&Boolean(authController)}
function bindNotificationAdmin(){
 const status=$('notice-admin-status');if(!status)return;
 const allowed=notificationAdminCanUse();status.textContent=!allowed?t('Доступно только владельцу с 2FA.','Owner with 2FA only.'):notificationAdmin.busy?t('Загрузка…','Loading…'):notificationAdmin.message||t('Реальные события.','Actual events.');
 $('notice-admin-reload').disabled=!allowed||notificationAdmin.busy;$('notice-admin-reload').onclick=()=>loadNotificationAdmin();
 const labels={support_reply:t('Ответ поддержки','Support reply'),support_resolved:t('Закрытие обращения','Ticket closure'),bonus_grant:t('Начисление бонусов','Bonus grant'),product_access:t('Изменение доступа','Product access change'),admin_message:t('Сообщение администрации','Administration message'),user_dialogue_reply:t('Ответ пользователя','User reply')};
 const body=$('notice-admin-rows');body.replaceChildren();for(const row of notificationAdmin.rows){const tr=document.createElement('tr');for(const v of [labels[row.kind],row.total,row.unread]){const td=document.createElement('td');td.textContent=v;tr.append(td)}body.append(tr)}
}
async function loadNotificationAdmin(){
 if(!notificationAdminCanUse()||notificationAdmin.busy||route()!=='notifications')return;
 const mark=++generation,actor=access.user.id;notificationAdmin.busy=true;render();
 const r=await authController.notificationOverview(actor);if(suspended||mark!==generation||route()!=='notifications'||access.user?.id!==actor)return;
 notificationAdmin.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 notificationAdmin.rows=r.state==='ok'?r.rows:[];notificationAdmin.message=r.state==='ok'?t('Данные обновлены.','Data refreshed.'):t('Данные недоступны.','Data unavailable.');render();
}


const financeReadInitial=()=>({snapshot:null,rows:[],kind:'wallets',page:0,next:false,busy:false,message:''});
let financeReadState=financeReadInitial(),financeGeneration=0;
function financeReadCanUse(){return FINANCE_READ_BACKEND_VERIFIED&&!suspended&&access.state==='authorized'&&['roles.manage','finance.reports_read','finance.wallets_read','finance.ledger_read','finance.payments_read'].every(k=>access.keys.has(k))&&Boolean(authController)}
function financeAmount(raw,units){if(raw===null)return '—';const v=String(raw),negative=v.startsWith('-');return (negative?'-':'')+bonusFormat(negative?v.slice(1):v,units)}
function financeStateLabel(value){
 if(lang!=='ru')return value.replaceAll('_',' ');
 const [s,detail]=value.split(':');const names={wallet:'Кошелёк',adjustment:'Бонусная корректировка',deposit:'Пополнение',charge:'Списание',refund:'Возврат',chargeback:'Чарджбэк',deposit_refund:'Возврат пополнения',debt_repayment:'Погашение задолженности',succeeded:'Успешно',pending:'Ожидает',failed:'Ошибка',cancelled:'Отменено',active:'Активно',released:'Снято',outstanding:'Не погашено',closed:'Закрыто',approved:'Одобрено',completed:'Завершено',reconciliation_required:'Требуется сверка',expired:'Истекло',captured:'Списано'};
 const detailLabel={spending:'Расходование',deposit:'Пополнение',withdrawal:'Вывод'};
 return (names[s]||s)+(detail?' · '+(detailLabel[detail]||detail):'');
}
function financeCheckLabel(k){
 if(lang!=='ru')return k.replaceAll('_',' ');
 const labels={balance_errors:'Сверка балансов',reserve_errors:'Сверка резервов',payment_credit_errors:'Платежи и зачисления',payment_refund_errors:'Возвраты платежей',refund_limit_errors:'Лимиты возвратов',debt_amount_errors:'Размер задолженности',debt_ledger_errors:'Долги и журнал',debt_restriction_errors:'Ограничения задолженности',fund_ledger_errors:'Бонусные/денежные записи',fund_balance_errors:'Раздельные остатки',fund_reserve_errors:'Раздельные резервы',fund_identity_errors:'Принадлежность средств',fund_allocation_errors:'Распределение средств',chargeback_debt_errors:'Долги по чарджбэкам',chargeback_ledger_errors:'Чарджбэки и журнал',chargeback_identity_errors:'Принадлежность чарджбэков',hold_fund_amount_errors:'Суммы резервов',hold_fund_identity_errors:'Принадлежность резервов',fund_refund_limit_errors:'Лимиты возврата средств',fund_refund_amount_errors:'Суммы возвратов',fund_refund_source_errors:'Источники возвратов',payment_loss_limit_errors:'Лимиты потерь по платежам',debt_recovery_count_errors:'Количество погашений',fund_capture_amount_errors:'Суммы списания резервов',fund_capture_source_errors:'Источники списания резервов',fund_reserve_detail_errors:'Детализация резервов',debt_recovery_amount_errors:'Суммы погашений',debt_recovery_identity_errors:'Принадлежность погашений',events_requiring_reconciliation:'События требуют сверки',refunds_requiring_reconciliation:'Возвраты требуют сверки',disputes_requiring_reconciliation:'Споры требуют сверки',dispute_events_requiring_reconciliation:'События споров требуют сверки'};
 return labels[k]||k;
}

function financeBind(){
 const status=$('finance-read-status');if(!status)return;
 const allowed=financeReadCanUse(),live=allowed&&!financeReadState.busy,s=financeReadState.snapshot;
 status.textContent=!allowed?t('Доступно только владельцу с 2FA.','Owner with 2FA only.'):financeReadState.busy?t('Загрузка…','Loading…'):financeReadState.message||t('Данные финансового контура.','Financial data.');
 $('finance-read-reload').disabled=!live;$('finance-read-reload').onclick=()=>financeLoad(true);
 const counts=$('finance-counts');counts.replaceChildren();
 const labels={wallets:t('Кошельки','Wallets'),ledger:t('Операции','Ledger'),payments:t('Платежи','Payments'),refunds:t('Возвраты','Refunds'),active_holds:t('Активные резервы','Active holds'),outstanding_debts:t('Непогашенные долги','Outstanding debts'),active_restrictions:t('Активные ограничения','Active restrictions'),deposit_currencies:t('Валюты с пополнением','Deposit currencies'),spend_currencies:t('Валюты с расходованием','Spending currencies'),enabled_providers:t('Активные провайдеры','Enabled providers')};
 if(s){for(const [k,label] of Object.entries(labels)){const line=document.createElement('p');line.textContent=label+': '+s.counts[k];counts.append(line)}}
 function appendRow(body,values){const tr=document.createElement('tr');for(const v of values){const td=document.createElement('td');td.textContent=v==null?'—':String(v);tr.append(td)}body.append(tr)}
 const curr=$('finance-currencies');curr.replaceChildren();if(s)for(const r of s.currencies)appendRow(curr,[r.currency_code,...['cash_minor','bonus_minor','cash_reserved_minor','bonus_reserved_minor'].map(k=>financeAmount(r[k],r.minor_units))]);
 const errors=$('finance-errors');errors.replaceChildren();
 if(s){const entries=Object.entries(s.checks),nonzero=entries.filter(([,v])=>v!=='0');$('finance-health').textContent=t('Проверок сверки: ','Reconciliation counters: ')+entries.length+' · '+t('Ненулевых счётчиков: ','Nonzero counters: ')+nonzero.length+' · '+new Date(s.as_of).toLocaleString(lang==='ru'?'ru-RU':'en-GB');for(const [k,v] of nonzero){const p=document.createElement('p');p.textContent=financeCheckLabel(k)+': '+v;errors.append(p)}}else $('finance-health').textContent='';
 const kind=$('finance-kind');kind.value=financeReadState.kind;kind.disabled=!live;kind.onchange=()=>{financeReadState.kind=kind.value;financeReadState.page=0;financeReadState.rows=[];render();return financeLoad(false)};
 const labelsByKind={wallets:[t('Деньги','Cash'),t('Бонусы','Bonus'),t('Всего резервов','Total reserved')],ledger:[t('Сумма','Amount'),t('Бонусы','Bonus'),t('Деньги','Cash')],payments:[t('Сумма','Amount'),t('Возвращено','Refunded'),'—'],refunds:[t('Сумма','Amount'),t('Резерв','Reserved'),'—'],holds:[t('Резерв','Hold'),t('Списано','Captured'),'—'],debts:[t('Первоначально','Original'),t('Остаток','Outstanding'),'—'],restrictions:['—','—','—']};
 labelsByKind[financeReadState.kind].forEach((v,i)=>$('finance-amount'+(i+1)).textContent=v);
 $('finance-prev').disabled=!live||financeReadState.page===0;$('finance-prev').onclick=()=>{financeReadState.page--;return financeLoad(false)};
 $('finance-next').disabled=!live||!financeReadState.next;$('finance-next').onclick=()=>{financeReadState.page++;return financeLoad(false)};
 const body=$('finance-records');body.replaceChildren();
 for(const r of financeReadState.rows)appendRow(body,[r.record_id,r.user_id,r.currency_code,financeStateLabel(r.state),financeAmount(r.amount_minor,r.minor_units),financeAmount(r.secondary_minor,r.minor_units),financeAmount(r.third_minor,r.minor_units),new Date(r.occurred_at).toLocaleString(lang==='ru'?'ru-RU':'en-GB')]);
 if(!financeReadState.rows.length&&allowed&&!financeReadState.busy){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=8;td.textContent=financeReadState.message===t('Данные недоступны.','Data unavailable.')?'—':t('Нет записей.','No records.');tr.append(td);body.append(tr)}
}
async function financeLoad(withSnapshot){
 if(!financeReadCanUse()||financeReadState.busy||route()!=='finance')return;
 const mark=++financeGeneration,actor=access.user.id;financeReadState.busy=true;financeReadState.message='';render();
 if(withSnapshot){const r=await authController.financeSnapshot(actor);if(suspended||mark!==financeGeneration||route()!=='finance'||access.user?.id!==actor)return;
 if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}financeReadState.snapshot=r.state==='ok'?r.data:null;if(r.state!=='ok')financeReadState.message=t('Данные недоступны.','Data unavailable.');}
 const r=await authController.financeRows(financeReadState.kind,financeReadState.page,actor);
 if(suspended||mark!==financeGeneration||route()!=='finance'||access.user?.id!==actor)return;
 financeReadState.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 financeReadState.rows=r.state==='ok'?r.rows:[];financeReadState.next=r.state==='ok'&&r.hasNext;if(r.state!=='ok')financeReadState.message=t('Данные недоступны.','Data unavailable.');render();
}



// Isolated AI catalog admin interface. The server flag is false by default.
const aiInitial=()=>({rows:[],routes:[],target:null,form:null,selectedNew:'',handle:null,review:'',busy:false,uncertain:false,message:''});
let aiCatalog=aiInitial(),aiGeneration=0;
function aiCatalogCanUse(){return AI_CATALOG_BACKEND_VERIFIED&&!STAFF_CONSOLE&&!suspended&&access.state==='authorized'&&access.keys.has('ai_catalog.read')&&Boolean(authController);}
function aiCatalogCanManage(){return aiCatalogCanUse()&&access.keys.has('ai_catalog.manage');}
function aiPick(row){aiCatalog.target=row||null;aiCatalog.form=row?{action:'update',product:row.product,id:row.id,routeKey:row.routeKey,name:row.name,descriptionRu:row.descriptionRu,descriptionEn:row.descriptionEn,sortOrder:row.sortOrder,state:row.state,mobileEnabled:row.mobileEnabled,webEnabled:row.webEnabled}:null;aiCatalog.handle=null;aiCatalog.review='';}
function aiOptions(el,rows,key,label,chosen){el.replaceChildren();let v=document.createElement('option');v.value='';v.textContent=t('Выберите','Choose');el.append(v);for(const row of rows){v=document.createElement('option');v.value=key(row);v.textContent=label(row);el.append(v);}el.value=chosen||'';}
function aiBind(){
 const status=$('ai-catalog-status');if(!status)return;
 const available=aiCatalogCanUse()&&!aiCatalog.busy,editable=available&&aiCatalogCanManage()&&!aiCatalog.uncertain&&!aiCatalog.handle,target=aiCatalog.target,form=aiCatalog.form;
 status.textContent=aiCatalog.busy?t('Загрузка…','Loading…'):aiCatalog.message||t('Генерация из этого каталога отключена.','Dispatch from this catalog is disabled.');
 const reload=$('ai-catalog-reload');reload.disabled=!available||Boolean(aiCatalog.handle);reload.onclick=()=>aiLoad();
 const select=$('ai-catalog-model');aiOptions(select,aiCatalog.rows,r=>r.id,r=>r.name+' · '+r.family+' · '+r.state,target?.id);select.disabled=!available||Boolean(aiCatalog.handle);select.onchange=()=>{aiPick(aiCatalog.rows.find(r=>r.id===select.value));render();};
 $('ai-catalog-meta').textContent=target?target.id+' · '+t('Контекст','Context')+': '+(target.contextTokens??'—')+' · '+t('Выход','Output')+': '+(target.maxOutputTokens??'—')+' · '+t('Ревизия','Revision')+': '+target.revision+' · '+(target.billingBindingValid?t('Привязка есть; цена требует проверки','Binding exists; price needs verification'):t('Нет проверенной привязки тарифа','No verified billing binding')):'';
 const routeSel=$('ai-catalog-route');aiOptions(routeSel,aiCatalog.routes.filter(r=>r.id===target?.id&&r.product===target?.product),r=>r.routeKey,r=>r.routeKey,form?.routeKey);routeSel.disabled=!editable||!form;routeSel.onchange=()=>{if(form){form.routeKey=routeSel.value;if(form.routeKey!==target.routeKey){form.state='disabled';form.mobileEnabled=false;form.webEnabled=false;render();}}};
 const fields={name:$('ai-catalog-name'),descriptionRu:$('ai-catalog-ru'),descriptionEn:$('ai-catalog-en'),sortOrder:$('ai-catalog-order'),state:$('ai-catalog-state')};
 for(const [k,el] of Object.entries(fields)){el.value=form?.[k]??'';el.disabled=!editable||!form;el.oninput=()=>{if(!form)return;form[k]=k==='sortOrder'?(el.value.trim()===''?NaN:Number(el.value)):el.value;if(k==='state'&&form.state!=='configured'){form.mobileEnabled=false;form.webEnabled=false;render();}};el.onchange=el.oninput;}
 for(const [k,id] of [['mobileEnabled','ai-catalog-mobile'],['webEnabled','ai-catalog-web']]){const e=$(id);e.checked=form?.[k]===true;e.disabled=!editable||!form||form.state!=='configured'||!target.billingBindingValid||form.routeKey!==target.routeKey;e.onchange=()=>{if(form)form[k]=e.checked;};}
 const review=$('ai-catalog-review');review.disabled=!editable||!form;review.onclick=()=>{if(!editable||!form)return;const h=authController.prepareAiCatalog(form,access.user.id);if(!h){aiCatalog.message=t('Проверьте поля и допустимое состояние; нет подтверждённого изменения.','Check fields and allowed state; no confirmed change.');render();return;}aiCatalog.handle=h;aiCatalog.review=target.id+' · '+target.name+' → '+form.name+' · '+target.state+' → '+form.state+' · '+form.routeKey+' · '+t('Приложение / сайт','Mobile / web')+': '+form.mobileEnabled+' / '+form.webEnabled+' · '+t('Порядок','Order')+': '+form.sortOrder+' · RU: '+form.descriptionRu+' · EN: '+form.descriptionEn;render();};
 const create=$('ai-catalog-new-route');aiOptions(create,aiCatalog.routes.filter(r=>!aiCatalog.rows.some(row=>row.id===r.id&&row.product===r.product)),r=>r.routeKey,r=>r.id+' · '+r.routeKey,aiCatalog.selectedNew);create.disabled=!editable;create.onchange=()=>{aiCatalog.selectedNew=create.value;$('ai-catalog-create').disabled=!editable||!create.value;};
 const add=$('ai-catalog-create');add.disabled=!editable||!create.value;add.onclick=()=>{if(!editable||!create.value)return;const h=authController.prepareAiCatalog({action:'create',routeKey:create.value},access.user.id);if(!h)return;aiCatalog.handle=h;aiCatalog.review=t('Добавить отключённую модель: ','Add a disabled model: ')+create.value;render();};
 $('ai-catalog-confirm-panel').hidden=!aiCatalog.handle;$('ai-catalog-confirm-text').textContent=aiCatalog.review;
 $('ai-catalog-confirm').disabled=!available||!aiCatalogCanManage()||!aiCatalog.handle;$('ai-catalog-confirm').onclick=()=>aiSubmit();
 $('ai-catalog-cancel').disabled=!available;$('ai-catalog-cancel').onclick=()=>{aiCatalog.handle=null;aiCatalog.review='';render();};
}
async function aiLoad(preserve=''){if(!aiCatalogCanUse()||aiCatalog.busy||route()!=='products')return;priceReset();const mark=++aiGeneration,actor=access.user.id,current=aiCatalog.target?.id;aiCatalog.busy=true;aiCatalog.handle=null;aiCatalog.review='';aiCatalog.rows=[];aiCatalog.routes=[];render();const r=await authController.aiCatalogRead(actor);if(suspended||mark!==aiGeneration||route()!=='products'||access.user?.id!==actor)return;aiCatalog.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return;}aiCatalog.rows=r.state==='ok'?r.data.models:[];aiCatalog.routes=r.state==='ok'?r.data.routeChoices:[];aiCatalog.uncertain=false;aiPick(aiCatalog.rows.find(x=>x.id===current));aiCatalog.message=r.state==='ok'?preserve:t('Источник недоступен.','Source unavailable.');render();}
async function aiSubmit(){if(!aiCatalogCanManage()||aiCatalog.busy||aiCatalog.uncertain||!aiCatalog.handle||route()!=='products')return;const mark=++aiGeneration,actor=access.user.id,h=aiCatalog.handle;aiCatalog.busy=true;aiCatalog.handle=null;render();const r=await authController.confirmAiCatalog(h,actor);if(suspended||mark!==aiGeneration||route()!=='products'||access.user?.id!==actor)return;aiCatalog.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return;}if(r.state!=='ok'){aiCatalog.uncertain=true;aiCatalog.message=t('Изменение не подтверждено. Обновите каталог перед повтором.','Change not confirmed. Reload before retrying.');render();return;}await aiLoad(r.changed?t('Кандидат каталога обновлён.','Catalog candidate updated.'):t('Изменений нет.','No changes.'));}


const aiPriceInitial=()=>({route:'',unit:'input_token',kind:'public_index',url:'https://gen-api.ru/pricing',variant:'',cost:'',summary:null,handle:null,review:'',message:'',busy:false});
let aiPrice=aiPriceInitial(),priceGeneration=0;
function aiPricingCanUse(){return AI_PRICING_BACKEND_VERIFIED&&aiCatalogCanUse()&&access.keys.has('finance.pricing_manage');}
function priceReset(){priceGeneration++;aiPrice=aiPriceInitial();proposalReset();mediaModeReset();}
function priceRate(v){if(v===null)return '—';const n=BigInt(v),sign=n<0n?'-':'',a=n<0n?-n:n;return sign+(a/1000000n).toString()+'.'+(a%1000000n).toString().padStart(6,'0');}
function priceSummaryText(x){if(!x)return '';const states={needs_sources:t('Не хватает источников','Missing sources'),conflict:t('Источники противоречат','Sources disagree'),variant_unconfirmed:t('Вариант не подтверждён','Unconfirmed variant'),stale_observation:t('Устаревшее наблюдение','Stale observation'),matching_public_unverified:t('Публичные цены совпадают, но не подтверждены','Matching public prices, unverified')};let lines=[states[x.status],t('Единица: ₽ / 1000 токенов. Публикация отключена.','Unit: RUB / 1000 tokens. Publication disabled.')];for(const [label,row] of [[t('Таблица','Index'),x.publicIndex],[t('Карточка','Card'),x.modelCard]]){lines.push(label+': '+(row?row.source+' · '+row.variant+' · '+row.recordedAt+'\n'+t('Было / стало / разница / кандидат цены','Previous / current / delta / proposed sale')+': '+[row.previousCostCalculation,row.costCalculation,row.deltaCalculation,row.proposedSaleCalculation].map(priceRate).join(' / '):'—'));}return lines.join('\n');}
function aiPricingBind(){
 const status=$('ai-price-status');if(!status)return;
 const available=aiPricingCanUse()&&!aiPrice.busy&&!aiCatalog.busy,editable=available&&Boolean(aiPrice.summary)&&!aiPrice.handle;
 status.textContent=aiPrice.busy?t('Загрузка…','Loading…'):aiPrice.message;
 const sel=$('ai-price-route'),unit=$('ai-price-unit'),kind=$('ai-price-kind');
 aiOptions(sel,aiCatalog.routes.filter(r=>r.category==='text'&&r.routeKey.endsWith('.genapi-v1')),r=>r.routeKey,r=>r.id+' · '+r.routeKey,aiPrice.route);
 sel.disabled=!available||Boolean(aiPrice.handle);unit.value=aiPrice.unit;unit.disabled=sel.disabled;
 function choose(){aiPrice.route=sel.value;aiPrice.unit=unit.value;aiPrice.summary=null;aiPrice.handle=null;aiPrice.message='';render();}
 sel.onchange=choose;unit.onchange=choose;
 $('ai-price-read').disabled=!available||!sel.value||Boolean(aiPrice.handle);$('ai-price-read').onclick=()=>priceLoad();
 $('ai-price-summary').textContent=priceSummaryText(aiPrice.summary);
 // Public observations are display/prefill only; the existing AAL2 review and confirm still apply.
 let pub=$('ai-price-public-card');if(pub)pub.replaceChildren();
 const observed=AI_PUBLIC_PRICE_SNAPSHOT_ENABLED&&aiPricingCanUse()?window.RAVDICPublicTariffs?.cardObservation(sel.value,unit.value):null;
 if(observed){if(!pub){pub=document.createElement('section');pub.id='ai-price-public-card';$('ai-price-summary').after(pub);}const p=document.createElement('p');p.textContent=t('Публичное наблюдение (не тариф аккаунта): ','Public observation (not account tariff): ')+observed.cost+' ₽ / 1000 · '+observed.variant+' · '+observed.observedAt+' · '+observed.url+' · '+(observed.mcpCorroborated===true?t('Каталог MCP совпадает.','MCP catalog agrees.'):t('MCP не подтверждает точный вариант.','MCP does not confirm the exact variant.'))+' '+observed.note;pub.append(p);
 const use=document.createElement('button');use.type='button';use.textContent=t('Подставить публичную карточку для проверки','Use public card for review');use.disabled=!editable||aiPrice.route!==observed.route||aiPrice.unit!==observed.unit;use.onclick=()=>{if(!editable||!aiPricingCanUse()||aiPrice.route!==observed.route||aiPrice.unit!==observed.unit)return;aiPrice.kind=observed.kind;aiPrice.url=observed.url;aiPrice.variant=observed.variant;aiPrice.cost=observed.cost;aiPrice.message=t('Поля заполнены из публичного источника. Тариф не изменён.','Fields filled from a public source. Tariff unchanged.');render();};pub.append(use);}
 kind.value=aiPrice.kind;kind.disabled=!editable;kind.onchange=()=>{aiPrice.kind=kind.value;aiPrice.url=kind.value==='public_index'?'https://gen-api.ru/pricing':'';render();};
 for(const [k,id] of [['url','ai-price-url'],['variant','ai-price-variant'],['cost','ai-price-cost']]){const el=$(id);el.value=aiPrice[k];el.disabled=!editable||(k==='url'&&aiPrice.kind==='public_index');el.oninput=()=>{aiPrice[k]=el.value;};}
 $('ai-price-review').disabled=!editable;
 $('ai-price-review').onclick=()=>{if(!editable||!globalThis.crypto?.randomUUID)return;const observation=globalThis.crypto.randomUUID();const h=authController.prepareAiPriceEvidence({...aiPrice,observation},access.user.id);if(!h){aiPrice.message=t('Проверьте маршрут, вариант, источник и точную десятичную стоимость.','Check route, variant, source and exact decimal cost.');render();return;}aiPrice.handle=h;aiPrice.review=aiPrice.route+' · '+aiPrice.unit+' · '+aiPrice.kind+' · '+aiPrice.url+' · '+aiPrice.variant+' · '+aiPrice.cost+' ₽ / 1000 · '+observation;render();};
 $('ai-price-confirm-panel').hidden=!aiPrice.handle;$('ai-price-confirm-text').textContent=aiPrice.review;
 $('ai-price-confirm').disabled=!available||!aiPrice.handle;$('ai-price-confirm').onclick=()=>priceSubmit();
 $('ai-price-cancel').disabled=!available;$('ai-price-cancel').onclick=()=>{aiPrice.handle=null;aiPrice.review='';render();};
}
async function priceLoad(message=''){
 if(!aiPricingCanUse()||aiPrice.busy||!aiPrice.route||route()!=='products')return;
 const mark=++priceGeneration,actor=access.user.id,selected=aiPrice.route,unit=aiPrice.unit;aiPrice.busy=true;aiPrice.summary=null;aiPrice.handle=null;aiPrice.review='';render();
 const r=await authController.aiPriceEvidenceRead(selected,unit,actor);
 if(suspended||mark!==priceGeneration||route()!=='products'||access.user?.id!==actor)return;
 aiPrice.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return;}
 aiPrice.summary=r.state==='ok'?r.data:null;aiPrice.message=r.state==='ok'?message:t('Наблюдения недоступны.','Observations unavailable.');render();
}
async function priceSubmit(){
 if(!aiPricingCanUse()||aiPrice.busy||!aiPrice.handle||route()!=='products')return;
 const mark=++priceGeneration,actor=access.user.id,h=aiPrice.handle,review=aiPrice.review;aiPrice.busy=true;aiPrice.handle=null;aiPrice.summary=null;render();
 const r=await authController.confirmAiPriceEvidence(h,actor);
 if(suspended||mark!==priceGeneration||route()!=='products'||access.user?.id!==actor)return;
 aiPrice.busy=false;aiPrice.review='';if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return;}
 if(r.state!=='ok'){aiPrice.message=t('Запись не подтверждена. Проверьте источник и историю, не повторяйте автоматически: ','Record not confirmed. Check source and history, do not retry automatically: ')+review;render();return;}
 aiPrice.cost='';await priceLoad(r.changed?t('Наблюдение записано; тариф не изменён.','Observation recorded; tariff unchanged.'):t('Наблюдение уже записано.','Observation already recorded.'));
}



const proposalInitial=()=>({model:'',proof:'',proofs:null,list:null,selected:'',effective:'',override:'',reason:'',handle:null,review:'',busy:false,uncertain:false,message:''});
let aiProposal=proposalInitial(),proposalGeneration=0;
function proposalReset(){proposalGeneration++;aiProposal=proposalInitial();}
function aiProposalCanUse(){return AI_PROPOSAL_BACKEND_VERIFIED&&aiCatalogCanUse()&&access.keys.has('finance.pricing_manage');}
function proposalMicros(value){if(value==='')return null;if(!/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,6})?$/.test(value))return undefined;const [a,b='']=value.split('.');const n=BigInt(a)*1000000n+BigInt(b.padEnd(6,'0'));return n<=9223372036854775807n?n.toString():undefined;}
function proposalPriceText(x){
 if(!x)return '—';return priceRate(x.costCalculation)+' + '+priceRate(x.markupCalculation)+' = '+priceRate((BigInt(x.costCalculation)+BigInt(x.markupCalculation)).toString())+' ₽ / '+x.quantityPerRate;
}
function proposalSummary(x){
 if(!x)return '';return [x.modelId+' · '+x.unit,t('Предыдущая цена','Previous rate')+': '+proposalPriceText(x.previousPrice),t('Предлагаемая цена','Proposed rate')+': '+proposalPriceText(x),t('Наценка','Markup')+': '+x.markupKind+(x.overrideReason?' · '+x.overrideReason:''),t('Вступает в силу (UTC)','Effective (UTC)')+': '+new Date(x.effectiveFrom).toISOString(),t('Статус','State')+': '+x.state,t('Публикация отключена','Publication disabled')].join('\n');
}
function aiProposalBind(){
 const status=$('ai-proposal-status');if(!status)return;
 const available=aiProposalCanUse()&&!aiProposal.busy&&!aiCatalog.busy,editable=available&&!aiProposal.handle&&!aiProposal.uncertain;
 status.textContent=aiProposal.busy?t('Загрузка…','Loading…'):aiProposal.message||t('Публикация отключена.','Publication disabled.');
 const model=$('ai-proposal-model');aiOptions(model,aiCatalog.rows,r=>r.id,r=>r.name,aiProposal.model);model.disabled=!editable;
 model.onchange=()=>{aiProposal.model=model.value;aiProposal.proofs=null;aiProposal.proof='';aiProposal.handle=null;aiProposal.review='';render();};
 const proof=$('ai-proposal-proof'),proofs=aiProposal.proofs?.rows||[];
 aiOptions(proof,proofs,r=>r.proofId,r=>r.unit+' · '+priceRate(r.costCalculation)+' ₽ / '+r.quantityPerRate+(r.fresh?'':' · '+t('устарело','stale')),aiProposal.proof);proof.disabled=!editable;
 proof.onchange=()=>{aiProposal.proof=proof.value;render();};
 const selectedProof=proofs.find(x=>x.proofId===aiProposal.proof);
 $('ai-proposal-proof-summary').textContent=selectedProof?t('Проверенная себестоимость','Verified cost')+': '+priceRate(selectedProof.costCalculation)+' ₽ / '+selectedProof.quantityPerRate+'\n'+t('Предыдущая цена','Previous rate')+': '+proposalPriceText(selectedProof.previousPrice)+'\n'+t('Срок доказательства','Evidence until')+': '+selectedProof.verifiedUntil:aiProposal.proofs?.state==='binding_required'?t('Сначала необходимо точное подключение сервиса тарификации.','Exact billing service binding required first.'):aiProposal.proofs?t('Нет подтверждённых единиц тарификации.','No verified tariff units.'):'';
 for(const [id,key] of [['ai-proposal-effective','effective'],['ai-proposal-override','override'],['ai-proposal-reason','reason']]){const e=$(id);e.value=aiProposal[key];e.disabled=!editable;e.oninput=()=>{aiProposal[key]=e.value;};}
 $('ai-proposal-proof-read').disabled=!available||!aiProposal.model||Boolean(aiProposal.handle);$('ai-proposal-proof-read').onclick=()=>proposalLoad(true);
 $('ai-proposal-list-read').disabled=!available||Boolean(aiProposal.handle);$('ai-proposal-list-read').onclick=()=>proposalLoad(false);
 $('ai-proposal-prepare').disabled=!editable||!selectedProof?.fresh;
 $('ai-proposal-prepare').onclick=()=>{
  if(!editable||!selectedProof?.fresh||!globalThis.crypto?.randomUUID)return;
  const effective=new Date(aiProposal.effective+'Z'),override=proposalMicros(aiProposal.override);
  if(!Number.isFinite(effective.getTime())||override===undefined){aiProposal.message=t('Проверьте дату UTC и точную сумму наценки.','Check UTC date and exact markup.');render();return;}
  const handle=authController.prepareAiPriceProposal({proposalId:crypto.randomUUID(),proofId:selectedProof.proofId,effectiveFrom:effective.toISOString(),override,reason:override===null?null:aiProposal.reason.trim()},access.user.id);
  if(!handle){aiProposal.message=t('Предложение не прошло проверку. Обновите тарифы.','Proposal validation failed. Reload tariffs.');render();return;}
  aiProposal.handle=handle;aiProposal.review=[aiProposal.model+' · '+selectedProof.unit,t('Себестоимость','Cost')+': '+priceRate(selectedProof.costCalculation)+' ₽ / '+selectedProof.quantityPerRate,t('Наценка','Markup')+': '+(override===null?t('Правило ТЗ','Specification default'):priceRate(override)+' ₽ · '+aiProposal.reason),t('Дата UTC','UTC date')+': '+effective.toISOString(),t('Создаётся только предложение. Списаний и публикации нет.','Only a proposal is created. No charges or publication.')].join('\n');render();
 };
 const rows=aiProposal.list?.rows||[],list=$('ai-proposal-list');aiOptions(list,rows,r=>r.proposalId,r=>r.modelId+' · '+r.unit+' · '+r.state,aiProposal.selected);list.disabled=!editable;list.onchange=()=>{aiProposal.selected=list.value;render();};
 const selected=rows.find(x=>x.proposalId===aiProposal.selected);$('ai-proposal-summary').textContent=proposalSummary(selected);
 for(const [id,decision] of [['ai-proposal-approve','approve'],['ai-proposal-reject','reject']]){
  const el=$(id);el.disabled=!editable||aiProposal.list?.canApprove!==true||selected?.state!=='proposed'||decision==='approve'&&!selected.fresh;
  el.onclick=()=>{if(el.disabled)return;const h=authController.prepareAiPriceDecision(selected.proposalId,decision,access.user.id);if(!h)return;aiProposal.handle=h;aiProposal.review=t(decision==='approve'?'Согласовать предложение, без публикации':'Отклонить предложение',decision==='approve'?'Approve proposal, no publication':'Reject proposal')+'\n'+proposalSummary(selected);render();};
 }
 $('ai-proposal-confirm-panel').hidden=!aiProposal.handle;$('ai-proposal-confirm-text').textContent=aiProposal.review;
 $('ai-proposal-confirm').disabled=!available||!aiProposal.handle;$('ai-proposal-confirm').onclick=()=>proposalSubmit();
 $('ai-proposal-cancel').disabled=!available;$('ai-proposal-cancel').onclick=()=>{aiProposal.handle=null;aiProposal.review='';render();};
}
async function proposalLoad(proofs,message=''){
 if(!aiProposalCanUse()||aiProposal.busy||route()!=='products'||proofs&&!aiProposal.model)return;
 const mark=++proposalGeneration,actor=access.user.id,model=aiProposal.model;aiProposal.busy=true;aiProposal.handle=null;aiProposal.review='';if(proofs){aiProposal.proofs=null;aiProposal.proof='';}aiProposal.list=null;render();
 let a=null;if(proofs)a=await authController.aiPriceProofsRead('ai_studio',model,actor);
 if(suspended||mark!==proposalGeneration||route()!=='products'||access.user?.id!==actor)return;
 if(a&&['forbidden','stale'].includes(a.state)){aiProposal.busy=false;await refresh(false);return;}
 const b=await authController.aiPriceProposalsRead(actor);
 if(suspended||mark!==proposalGeneration||route()!=='products'||access.user?.id!==actor)return;
 aiProposal.busy=false;if(['forbidden','stale'].includes(b.state)){await refresh(false);return;}
 if(proofs)aiProposal.proofs=a?.state==='ok'?a.data:null;aiProposal.list=b.state==='ok'?b.data:null;
 aiProposal.uncertain=b.state!=='ok'||proofs&&a?.state!=='ok';aiProposal.message=aiProposal.uncertain?t('Источник недоступен.','Source unavailable.'):message;render();
}
async function proposalSubmit(){
 if(!aiProposalCanUse()||aiProposal.busy||!aiProposal.handle||route()!=='products')return;
 const mark=++proposalGeneration,actor=access.user.id,h=aiProposal.handle;aiProposal.busy=true;aiProposal.handle=null;render();
 const r=await authController.confirmAiPriceProposal(h,actor);
 if(suspended||mark!==proposalGeneration||route()!=='products'||access.user?.id!==actor)return;
 aiProposal.busy=false;if(['forbidden','stale'].includes(r.state)){await refresh(false);return;}
 if(r.state!=='ok'){aiProposal.uncertain=true;aiProposal.message=t('Результат не подтверждён. Обновите данные, автоматического повтора нет.','Result not confirmed. Reload; no automatic retry.');render();return;}
 aiProposal.proof='';await proposalLoad(Boolean(aiProposal.model),t('Предложение обновлено. Тариф не опубликован.','Proposal updated. No price published.'));
}


const mediaModeInitial=()=>({rows:[],target:null,form:null,services:null,selectedService:'',busy:false,uncertain:false,handle:null,review:'',message:''});
let aiMedia=mediaModeInitial(),mediaModeGeneration=0;
function mediaModeReset(){mediaModeGeneration++;aiMedia=mediaModeInitial();}
function aiMediaCanUse(){return AI_MEDIA_BACKEND_VERIFIED&&aiCatalogCanUse();}
function mediaModePick(m){aiMedia.target=m||null;aiMedia.form=m?{action:'update',modeKey:m.modeKey,name:m.name,sortOrder:m.sortOrder,state:m.state,mobileEnabled:m.mobileEnabled,webEnabled:m.webEnabled}:null;aiMedia.services=null;aiMedia.selectedService='';aiMedia.handle=null;aiMedia.review='';}
function aiMediaBind(){
 const status=$('ai-media-status');if(!status)return;
 const available=aiMediaCanUse()&&!aiMedia.busy,editable=available&&access.keys.has('ai_catalog.manage')&&!aiMedia.uncertain&&!aiMedia.handle,target=aiMedia.target,form=aiMedia.form;
 status.textContent=aiMedia.busy?t('Загрузка…','Loading…'):aiMedia.message||t('Генерация из этого каталога отключена.','Dispatch from this catalog is disabled.');
 $('ai-media-reload').disabled=!available||Boolean(aiMedia.handle);$('ai-media-reload').onclick=()=>mediaModeLoad();
 const select=$('ai-media-mode');aiOptions(select,aiMedia.rows,r=>r.modeKey,r=>r.name+' · '+r.variant+' · '+r.state,target?.modeKey);select.disabled=!available||Boolean(aiMedia.handle);select.onchange=()=>{mediaModePick(aiMedia.rows.find(x=>x.modeKey===select.value));render();};
 $('ai-media-summary').textContent=target?[target.provider+' / '+target.providerSlug+' · '+target.variant,t('Статус проверки','Evidence state')+': '+target.sourceState,t('Отдельная идентичность тарификации','Separate billing identity')+': '+target.billingIdentity,t('Единицы (кандидат)','Candidate units')+': '+(target.requiredUnits.join(', ')||t('не подтверждены','unverified')),t('Тариф подтверждён','Tariff verified')+': '+(target.priceProofValid?t('Да','Yes'):t('Нет','No')),JSON.stringify(target.contract,null,2)].join('\n'):'';
 const publicMedia=AI_PUBLIC_PRICE_SNAPSHOT_ENABLED&&aiMediaCanUse()&&access.keys.has('finance.pricing_manage')&&target?window.RAVDICPublicTariffs?.mediaObservation(target.modeKey):null;
 if(publicMedia)$('ai-media-summary').textContent+='\n'+t('Публичное наблюдение, не тариф аккаунта: ','Public observation, not account tariff: ')+(publicMedia.rate??'—')+' '+publicMedia.currency+' / '+publicMedia.quantity+' '+publicMedia.unit+' · '+publicMedia.source+' · '+publicMedia.note;
 for(const [id,key] of [['ai-media-name','name'],['ai-media-order','sortOrder']]){const e=$(id);e.value=form?.[key]??'';e.disabled=!editable||!form;e.oninput=()=>{if(form)form[key]=key==='sortOrder'?(e.value===''?NaN:Number(e.value)):e.value;};}
 const state=$('ai-media-state');state.value=form?.state||'disabled';state.disabled=!editable||!form;for(const opt of state.options)if(opt.value==='configured')opt.disabled=!(target?.priceProofValid&&target?.bindingValid);
 state.onchange=()=>{if(form){form.state=state.value;if(form.state!=='configured'){form.mobileEnabled=false;form.webEnabled=false;}render();}};
 for(const [id,k] of [['ai-media-mobile','mobileEnabled'],['ai-media-web','webEnabled']]){const e=$(id);e.checked=form?.[k]===true;e.disabled=!editable||!form||form.state!=='configured';e.onchange=()=>{if(form)form[k]=e.checked;};}
 $('ai-media-review').disabled=!editable||!form;$('ai-media-review').onclick=()=>{if(!editable||!form)return;const h=authController.prepareAiMediaMode(form,access.user.id);if(!h){aiMedia.message=t('Проверьте параметры и подтверждение тарифа.','Check parameters and tariff proof.');render();return;}aiMedia.handle=h;aiMedia.review=target.modeKey+'\n'+target.name+' → '+form.name+'\n'+target.state+' → '+form.state+'\n'+t('Приложение / сайт','Mobile / web')+': '+form.mobileEnabled+' / '+form.webEnabled;render();};
 const finance=available&&access.keys.has('finance.pricing_manage')&&!aiMedia.uncertain&&!aiMedia.handle;
 $('ai-media-services').disabled=!finance||!target;$('ai-media-services').onclick=()=>mediaModeServices();
 const svc=$('ai-media-service'),rows=aiMedia.services?.state==='ok'?aiMedia.services.rows:[];aiOptions(svc,rows,r=>r.serviceId,r=>r.serviceId+(r.enabled?'':' · '+t('отключён','disabled')),aiMedia.selectedService);if(aiMedia.services?.state==='ok'&&target?.billingServiceId){const opt=document.createElement('option');opt.value='__unbind';opt.textContent=t('Снять привязку','Remove binding');svc.append(opt);svc.value=aiMedia.selectedService;}
 svc.disabled=!finance||aiMedia.services?.state!=='ok';svc.onchange=()=>{aiMedia.selectedService=svc.value;$('ai-media-bind').disabled=!finance||!svc.value;};
 $('ai-media-bind').disabled=!finance||!aiMedia.selectedService;$('ai-media-bind').onclick=()=>{if(!finance||!target||!aiMedia.selectedService)return;const v=aiMedia.selectedService==='__unbind'?null:aiMedia.selectedService,h=authController.prepareAiMediaMode({action:'bind',modeKey:target.modeKey,serviceId:v},access.user.id);if(!h)return;aiMedia.handle=h;aiMedia.review=target.billingIdentity+'\n'+(target.billingServiceId||'—')+' → '+(v||'—')+'\n'+t('Привязка не включает генерацию или списания.','Binding does not enable generation or spending.');render();};
 $('ai-media-confirm-panel').hidden=!aiMedia.handle;$('ai-media-confirm-text').textContent=aiMedia.review;$('ai-media-confirm').disabled=!available||!aiMedia.handle;$('ai-media-confirm').onclick=()=>mediaModeSubmit();$('ai-media-cancel').disabled=!available;$('ai-media-cancel').onclick=()=>{aiMedia.handle=null;aiMedia.review='';render();};
}
async function mediaModeLoad(message=''){
 if(!aiMediaCanUse()||aiMedia.busy||route()!=='products')return;
 const mark=++mediaModeGeneration,actor=access.user.id,current=aiMedia.target?.modeKey;aiMedia.busy=true;aiMedia.handle=null;aiMedia.rows=[];render();
 const r=await authController.aiMediaModesRead(actor);
 if(suspended||mark!==mediaModeGeneration||route()!=='products'||access.user?.id!==actor)return;
 aiMedia.busy=false;if(['forbidden','stale'].includes(r.state)){await refresh(false);return;}
 aiMedia.rows=r.state==='ok'?r.data.rows:[];aiMedia.uncertain=r.state!=='ok';mediaModePick(aiMedia.rows.find(x=>x.modeKey===current));aiMedia.message=r.state==='ok'?message:t('Каталог режимов недоступен.','Mode catalog unavailable.');render();
}
async function mediaModeServices(){
 if(!aiMediaCanUse()||aiMedia.busy||!aiMedia.target||route()!=='products')return;
 const mark=++mediaModeGeneration,actor=access.user.id,mode=aiMedia.target.modeKey;aiMedia.busy=true;aiMedia.services=null;aiMedia.selectedService='';render();
 const r=await authController.aiMediaServicesRead(mode,actor);
 if(suspended||mark!==mediaModeGeneration||route()!=='products'||access.user?.id!==actor)return;
 aiMedia.busy=false;if(['forbidden','stale'].includes(r.state)){await refresh(false);return;}
 aiMedia.services=r.state==='ok'?r.data:null;aiMedia.message=aiMedia.services?.rows?.length?'':t('Нет доступного сервиса для точного варианта.','No available service for exact variant.');render();
}
async function mediaModeSubmit(){
 if(!aiMediaCanUse()||aiMedia.busy||!aiMedia.handle||route()!=='products')return;
 const mark=++mediaModeGeneration,actor=access.user.id,h=aiMedia.handle;aiMedia.busy=true;aiMedia.handle=null;render();
 const r=await authController.confirmAiMediaMode(h,actor);
 if(suspended||mark!==mediaModeGeneration||route()!=='products'||access.user?.id!==actor)return;
 aiMedia.busy=false;if(['forbidden','stale'].includes(r.state)){await refresh(false);return;}
 if(r.state!=='ok'){aiMedia.uncertain=true;aiMedia.message=t('Результат не подтверждён. Обновите список.','Result not confirmed. Reload list.');render();return;}
 await mediaModeLoad(t('Кандидат режима обновлён; запуск отключён.','Mode candidate updated; dispatch disabled.'));
}


const ledgerAnalyticsInitial=()=>({filters:{from:new Date(Date.now()-7*86400000).toISOString().slice(0,10),until:new Date(Date.now()+86400000).toISOString().slice(0,10),product:'ai_studio',provider:'',model:'',family:'',category:''},data:null,busy:false,message:''});
let ledgerAnalytics=ledgerAnalyticsInitial(),ledgerAnalyticsGeneration=0;
function ledgerAnalyticsReset(){ledgerAnalyticsGeneration++;ledgerAnalytics=ledgerAnalyticsInitial();}
function aiLedgerAnalyticsCanUse(){return AI_LEDGER_ANALYTICS_BACKEND_VERIFIED&&AI_CATALOG_BACKEND_VERIFIED&&!STAFF_CONSOLE&&!suspended&&access.state==='authorized'&&access.keys.has('finance.reports_read')&&access.keys.has('ai_catalog.read')&&Boolean(authController);}
function ledgerRub(value,decimals){if(value===null)return '—';const v=BigInt(value),base=10n**BigInt(decimals),s=(v%base).toString().padStart(decimals,'0');return (v/base).toString()+'.'+s;}
function ledgerMetricLines(m){
 return [
  t('Запросы / разные пользователи / начатые','Requests / distinct users / started')+': '+[m.requests,m.uniqueUsers,m.startedRequests].join(' / '),
  t('Согласовано с учётом / на проверке','Ledger reconciled / review required')+': '+m.ledgerSettled+' / '+m.reviewRequired,
  t('Отменено / выполняется / резерв без запуска / не начато','Cancelled / pending / reserved not started / not started')+': '+[m.cancelled,m.pending,m.reservedNotStarted,m.notStarted].join(' / '),
  t('Расхождения кошелька / внутреннего расчёта','Wallet / internal discrepancies')+': '+m.ledgerDiscrepancies+' / '+m.internalDiscrepancies,
  t('Списания кошелька (не выручка)','Wallet debits (not revenue)')+': '+ledgerRub(m.recordedWalletChargeMinor,2)+' ₽',
  t('Расчётная себестоимость / наценка по учёту (не подтверждение провайдера)','Calculated ledger cost / markup (not provider verification)')+': '+ledgerRub(m.recordedCalculatedCostAtoms,15)+' / '+ledgerRub(m.recordedCalculatedMarkupAtoms,15)+' ₽',
  t('Записано: вход / выход / кэш токенов','Recorded: input / output / cached tokens')+': '+[m.recordedInputTokens,m.recordedOutputTokens,m.recordedCachedTokens].map(v=>v??'—').join(' / '),
  t('Записано: изображения / секунды видео / символы / секунды аудио / запросы','Recorded: images / video seconds / characters / audio seconds / request units')+': '+[m.recordedImages,m.recordedVideoSeconds,m.recordedCharacters,m.recordedAudioSeconds,m.recordedRequestUnits].map(v=>v??'—').join(' / '),
  t('Среднее время завершения расчёта (не ответ модели)','Average settlement latency (not provider response)')+': '+(m.averageSettlementMillis??'—')+' ms',
  t('Фактическая себестоимость провайдера, его время ответа, выручка и чистая прибыль: не подтверждены.','Actual provider cost, provider response time, cash revenue and net profit: unverified.')
 ].join('\n');
}
function aiLedgerAnalyticsBind(){
 const status=$('ai-ledger-status');if(!status)return;const available=aiLedgerAnalyticsCanUse()&&!ledgerAnalytics.busy;
 status.textContent=ledgerAnalytics.busy?t('Загрузка…','Loading…'):ledgerAnalytics.message||t('Показатели провайдера могут быть неизвестны.','Provider metrics may be unknown.');
 for(const k of Object.keys(ledgerAnalytics.filters)){const el=$('ai-ledger-'+k);el.value=ledgerAnalytics.filters[k];el.disabled=!available;el.oninput=()=>{ledgerAnalytics.filters[k]=el.value;ledgerAnalytics.data=null;};}
 $('ai-ledger-load').disabled=!available;$('ai-ledger-load').onclick=()=>ledgerAnalyticsLoad();
 const x=ledgerAnalytics.data,body=$('ai-ledger-groups');body.replaceChildren();$('ai-ledger-total').textContent=x?.reviewEnabled?t('Подтверждённые зарегистрированные аккаунты (всё время)','Confirmed registered accounts (all time)')+': '+(x.registeredAccounts??'—')+'\n'+ledgerMetricLines(x.total):x?t('Просмотр отключён.','Review disabled.'):'';
 if(x?.reviewEnabled)for(const g of x.groups){const tr=document.createElement('tr');for(const v of [g.product+' / '+g.provider+' / '+g.model+' · '+g.identityStatus,g.metrics.requests,ledgerRub(g.metrics.recordedWalletChargeMinor,2),ledgerRub(g.metrics.recordedCalculatedCostAtoms,15)+' / '+ledgerRub(g.metrics.recordedCalculatedMarkupAtoms,15),g.metrics.reviewRequired,g.metrics.providerCostUnknownRequests]){const td=document.createElement('td');td.textContent=v;tr.append(td);}body.append(tr);}
 $('ai-ledger-legacy').textContent=x?.legacyJobs?[t('Отдельно: старые записи задач (не складываются с кошельком; это задачи, не количество файлов)','Separate: legacy job records (not additive to wallet requests; jobs, not file count)'),...x.legacyJobs.media.map(m=>m.kind+': '+t('задачи / успех / ошибка / неизвестно / активные / результат недоступен','jobs / success / failed / unknown / active / result unavailable')+' = '+[m.jobs,m.successful,m.failed,m.unknown,m.active,m.resultUnavailable].join(' / ')),...x.legacyJobs.research.map(j=>j.mode+': '+t('исследования / готовы / ошибки / отмены / неизвестно / активные / записи вызовов','jobs / ready / failed / cancelled / unknown / active / recorded calls')+' = '+[j.jobs,j.ready,j.failed,j.cancelled,j.unknown,j.active,j.recordedCalls].join(' / ')),t('Точное количество поисковых операций и фактическая стоимость провайдера неизвестны.','Exact search operations and provider cost are unknown.')].join('\n'):'';
}
async function ledgerAnalyticsLoad(){
 if(!aiLedgerAnalyticsCanUse()||ledgerAnalytics.busy||route()!=='analytics')return;
 const mark=++ledgerAnalyticsGeneration,actor=access.user.id,filter={...ledgerAnalytics.filters};
 const from=new Date(filter.from+'T00:00:00Z'),until=new Date(filter.until+'T00:00:00Z');
 if(!Number.isFinite(from.getTime())||!Number.isFinite(until.getTime())||from.toISOString().slice(0,10)!==filter.from||until.toISOString().slice(0,10)!==filter.until){ledgerAnalytics.message=t('Проверьте даты.','Check dates.');render();return;}
 ledgerAnalytics.busy=true;ledgerAnalytics.data=null;render();
 const r=await authController.aiLedgerAnalyticsRead({from:from.toISOString(),until:until.toISOString(),product:filter.product.trim()||null,provider:filter.provider.trim()||null,model:filter.model.trim()||null,family:filter.family||null,category:filter.category||null},actor);
 if(suspended||mark!==ledgerAnalyticsGeneration||route()!=='analytics'||access.user?.id!==actor)return;
 ledgerAnalytics.busy=false;if(['forbidden','stale'].includes(r.state)){await refresh(false);return;}
 ledgerAnalytics.data=r.state==='ok'?r.data:null;ledgerAnalytics.message=r.state==='ok'?'':t('Не удалось подтвердить отчёт. Уточните период и фильтры.','Report not confirmed. Narrow period and filters.');render();
}

const aiAnalyticsInitial=()=>({filters:{from:new Date(Date.now()-7*86400000).toISOString().slice(0,10),until:new Date(Date.now()+86400000).toISOString().slice(0,10),product:'ai_studio',provider:'',model:'',family:'',category:''},selection:'',data:null,busy:false,message:''});
let aiAnalytics=aiAnalyticsInitial(),aiAnalyticsGeneration=0;
function aiAnalyticsCanUse(){return AI_ANALYTICS_BACKEND_VERIFIED&&!STAFF_CONSOLE&&!suspended&&access.state==='authorized'&&access.keys.has('finance.reports_read')&&access.keys.has('ai_catalog.read')&&Boolean(authController);}
function analyticsDecimal(v,digits){if(v===null)return t('Нет подтверждённых данных','Not verified');const n=BigInt(v),scale=10n**BigInt(digits),frac=(n%scale).toString().padStart(digits,'0');return (n/scale).toString()+'.'+frac+' ₽';}
const aiMetricLabels={
 requests:['Запросы','Requests'],uniqueUsers:['Уникальные пользователи','Unique users'],startedRequests:['Начатые операции','Started operations'],verifiedSettled:['Подтверждённые расчёты','Verified settlements'],legacySettled:['Прежние расчёты без подтверждённого чека','Legacy settlements without proof'],reviewRequired:['Требуют проверки','Require review'],cancelled:['Отменены','Cancelled'],pending:['В ожидании','Pending'],notStarted:['Не запущены','Not started'],settledRequests:['Всего расчётов','Settled requests'],settledLedgerDiscrepancies:['Расхождения с кошельком','Ledger discrepancies'],settledProofDiscrepancies:['Расхождения подтверждений','Proof discrepancies'],reviewedSettlements:['Спорные расчёты','Disputed settlements'],unknownCostRequests:['Начатые операции без проверенной цены','Started operations without verified cost'],verifiedInputTokens:['Подтверждённые входные токены','Verified input tokens'],verifiedOutputTokens:['Подтверждённые выходные токены','Verified output tokens'],verifiedImages:['Подтверждённые изображения','Verified images'],verifiedVideoOperations:['Подтверждённые видеооперации','Verified video operations'],verifiedVideoSeconds:['Подтверждённые секунды видео','Verified video seconds'],verifiedAudioOperations:['Подтверждённые аудиооперации','Verified audio operations'],verifiedAudioCharacters:['Подтверждённые символы аудио','Verified audio characters'],verifiedResearchOperations:['Подтверждённые исследования','Verified research operations'],verifiedSearchOperations:['Подтверждённые поиски','Verified search operations'],verifiedCostAtoms:['Проверенная себестоимость','Verified cost'],verifiedMarkupAtoms:['Проверенная наценка (не прибыль)','Verified markup (not profit)'],recordedWalletChargeMinor:['Списания кошелька (не выручка)','Wallet charges (not revenue)'],recordedCompensationAtoms:['Компенсации','Compensations'],recordedFailedTasks:['Зафиксированные сбои задач','Recorded task failures'],averageSettlementMillis:['Среднее время расчёта, мс','Mean settlement age, ms'],averageProviderResponseMillis:['Среднее время ответа провайдера, мс','Mean provider response, ms'],providerErrorCount:['Ошибки провайдера','Provider errors'],cashRevenueMinor:['Денежная выручка','Cash revenue'],netProfitMinor:['Чистая прибыль','Net profit']};
function analyticsShowMetric(host,metric){
 host.replaceChildren();if(!metric)return;
 const table=document.createElement('table'),body=document.createElement('tbody');table.append(body);host.append(table);
 for(const [k,labels] of Object.entries(aiMetricLabels)){const row=document.createElement('tr'),label=document.createElement('th'),value=document.createElement('td');label.scope='row';label.textContent=t(...labels);const v=metric[k];value.textContent=v===null?t('Нет подтверждённых данных','Not verified'):k.endsWith('Atoms')?analyticsDecimal(v,15):k.endsWith('Minor')?analyticsDecimal(v,2):v;row.append(label,value);body.append(row);}
}
function aiAnalyticsBind(){
 const status=$('ai-analytics-status');if(!status)return;const enabled=aiAnalyticsCanUse()&&!aiAnalytics.busy;
 status.textContent=aiAnalytics.busy?t('Загрузка…','Loading…'):aiAnalytics.message;
 for(const [key,v] of Object.entries(aiAnalytics.filters)){const e=$('ai-analytics-'+key);e.value=v;e.disabled=!enabled;e.oninput=()=>{aiAnalytics.filters[key]=e.value;aiAnalytics.data=null;aiAnalytics.selection='';$('ai-analytics-metrics').replaceChildren();$('ai-analytics-group').replaceChildren();status.textContent=t('Фильтр изменён. Получите новый отчёт.','Filter changed. Get a new report.');};e.onchange=e.oninput;}
 $('ai-analytics-read').disabled=!enabled;$('ai-analytics-read').onclick=()=>aiAnalyticsLoad();
 const group=$('ai-analytics-group'),host=$('ai-analytics-metrics');group.replaceChildren();group.disabled=!enabled||!aiAnalytics.data;
 const option=document.createElement('option');option.value='';option.textContent=t('Общая сводка','Overall');group.append(option);
 (aiAnalytics.data?.groups||[]).forEach((g,i)=>{const o=document.createElement('option');o.value=String(i+1);o.textContent=[g.product,g.provider,g.model,g.family,g.category,g.service].join(' · ');group.append(o);});
 group.value=aiAnalytics.selection;group.onchange=()=>{aiAnalytics.selection=group.value;analyticsShowMetric(host,aiAnalytics.selection?aiAnalytics.data?.groups[Number(aiAnalytics.selection)-1]?.metrics:aiAnalytics.data?.total);};
 analyticsShowMetric(host,aiAnalytics.selection?aiAnalytics.data?.groups[Number(aiAnalytics.selection)-1]?.metrics:aiAnalytics.data?.total);
}
async function aiAnalyticsLoad(){
 if(!aiAnalyticsCanUse()||aiAnalytics.busy||route()!=='analytics')return;
 const mark=++aiAnalyticsGeneration,actor=access.user.id,filters=Object.fromEntries(Object.entries(aiAnalytics.filters).map(([k,v])=>[k,v===''?null:v]));aiAnalytics.busy=true;aiAnalytics.data=null;aiAnalytics.selection='';aiAnalytics.message='';render();
 const r=await authController.aiAnalyticsRead(filters,actor);
 if(suspended||mark!==aiAnalyticsGeneration||route()!=='analytics'||access.user?.id!==actor)return;
 aiAnalytics.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return;}
 aiAnalytics.data=r.state==='ok'?r.data:null;aiAnalytics.message=r.state==='ok'?t('Изолированный проверочный отчёт; рабочие цены не изменены.','Isolated preview report; live prices unchanged.'):r.state==='invalid'?t('Проверьте даты (до 93 дней) и ключи фильтров.','Check dates (up to 93 days) and filter keys.'):t('Отчёт недоступен.','Report unavailable.');render();
}

const catalogInitial=()=>({rows:[],target:null,name:'',ru:'',en:'',status:'development',public:false,handle:null,text:'',warning:'',busy:false,uncertain:false,message:''});
let catalog=catalogInitial(),catalogGeneration=0;
function catalogCanUse(){return CATALOG_BACKEND_VERIFIED&&!suspended&&access.state==='authorized'&&access.keys.has('roles.manage')&&access.keys.has('products.manage')&&Boolean(authController)}
const catalogStatus=k=>({planned:t('Запланирован','Planned'),development:t('В разработке','Development'),alpha:t('Альфа','Alpha'),beta:t('Бета','Beta'),released:t('Выпущен','Released'),maintenance:t('Обслуживание','Maintenance'),archived:t('Архив','Archived')})[k]||k;
function catalogSelect(row){catalog.target=row||null;catalog.name=row?.name||'';catalog.ru=row?.description_ru||'';catalog.en=row?.description_en||'';catalog.status=row?.status||'development';catalog.public=row?.is_public??false;catalog.handle=null;catalog.text='';catalog.warning=''}
function catalogBind(){
 const status=$('catalog-status');if(!status)return;
 const allowed=catalogCanUse(),live=allowed&&!catalog.busy,editable=live&&!catalog.uncertain&&!catalog.handle&&catalog.target?.editable;
 status.textContent=!allowed?t('Доступно только владельцу с 2FA.','Owner with 2FA only.'):catalog.busy?t('Загрузка…','Loading…'):catalog.message||t('Выберите продукт.','Choose a product.');
 const target=$('catalog-target');target.replaceChildren();let opt=document.createElement('option');opt.value='';opt.textContent=t('Выберите продукт','Choose a product');target.append(opt);
 for(const row of catalog.rows){opt=document.createElement('option');opt.value=row.product_key;opt.textContent=row.name+' · '+catalogStatus(row.status)+(row.editable?'':t(' · защищён',' · protected'));target.append(opt)}
 target.value=catalog.target?.product_key||'';target.disabled=!live||catalog.uncertain||Boolean(catalog.handle);target.onchange=()=>{catalogSelect(catalog.rows.find(r=>r.product_key===target.value));catalog.message='';render()};
 $('catalog-current').textContent=catalog.target?catalog.target.product_key+' · '+catalogStatus(catalog.target.status)+' · '+(catalog.target.is_public?t('Публичный','Public'):t('Скрытый','Hidden'))+(!catalog.target.editable?t(' · Ядро аккаунта защищено',' · Core account protected'):''):'';
 const controls={name:$('catalog-name'),ru:$('catalog-ru'),en:$('catalog-en'),status:$('catalog-state')};
 for(const [k,el] of Object.entries(controls)){el.value=catalog[k];el.disabled=!editable;el.oninput=()=>{catalog[k]=el.value;update()};el.onchange=el.oninput}
 const visibility=$('catalog-public');visibility.checked=catalog.public;visibility.disabled=!editable;visibility.onchange=()=>{catalog.public=visibility.checked;update()};
 function update(){const row=catalog.target;$('catalog-prepare').disabled=!editable||!row||!catalog.name.trim()||catalog.name.length>100||catalog.ru.length>2000||catalog.en.length>2000||/[<>]/.test(catalog.name+catalog.ru+catalog.en)||(row.name===catalog.name.trim()&&row.description_ru===catalog.ru&&row.description_en===catalog.en&&row.status===catalog.status&&row.is_public===catalog.public)}
 update();$('catalog-reload').disabled=!live||Boolean(catalog.handle);$('catalog-reload').onclick=()=>catalogLoad();
 $('catalog-prepare').onclick=()=>{if(!editable||!catalog.target)return;const input={product_key:catalog.target.product_key,name:catalog.name,description_ru:catalog.ru,description_en:catalog.en,status:catalog.status,is_public:catalog.public};const h=authController.prepareCatalog(input,access.user.id);if(!h)return;catalog.handle=h;catalog.text=catalog.target.product_key+' · '+catalog.target.name+' → '+catalog.name.trim()+' · '+catalogStatus(catalog.target.status)+' → '+catalogStatus(catalog.status)+' · '+(catalog.public?t('Публичный','Public'):t('Скрытый','Hidden'));catalog.warning=catalog.status==='archived'?t('Архивирование может прекратить доступ проверяющих этот статус продуктов.','Archiving may revoke access in products enforcing this status.'):!catalog.public?t('Запись скроется из публичного API каталога.','The record will be hidden from the public catalog API.'):'';render()};
 $('catalog-confirm-panel').hidden=!catalog.handle;$('catalog-confirm-text').textContent=catalog.text;$('catalog-warning').textContent=catalog.warning;
 $('catalog-confirm').disabled=!live||!catalog.handle;$('catalog-confirm').onclick=()=>catalogSubmit();$('catalog-cancel').disabled=!live;$('catalog-cancel').onclick=()=>{catalog.handle=null;catalog.text='';catalog.warning='';render()};
}
async function catalogLoad(preserve=''){
 if(!catalogCanUse()||catalog.busy||route()!=='products')return;
 const mark=++catalogGeneration,actor=access.user.id,target=catalog.target?.product_key;catalog.busy=true;catalog.handle=null;catalog.text='';catalog.warning='';render();
 const r=await authController.catalogRead(actor);if(suspended||mark!==catalogGeneration||route()!=='products'||access.user?.id!==actor)return;
 catalog.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 catalog.rows=r.state==='ok'?r.rows:[];catalog.uncertain=false;catalogSelect(catalog.rows.find(r=>r.product_key===target));catalog.message=r.state==='ok'?preserve:t('Данные недоступны.','Data unavailable.');render();
}
async function catalogSubmit(){
 if(!catalogCanUse()||catalog.busy||catalog.uncertain||!catalog.handle)return;
 const mark=++catalogGeneration,actor=access.user.id,h=catalog.handle;catalog.busy=true;catalog.handle=null;render();
 const r=await authController.confirmCatalog(h,actor);if(suspended||mark!==catalogGeneration||route()!=='products'||access.user?.id!==actor)return;
 catalog.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 if(r.state!=='ok'){catalog.uncertain=true;catalog.message=t('Изменение не подтверждено. Обновите каталог перед повтором.','Change not confirmed. Reload before retrying.');render();return}
 roles=roleInitial();render();await catalogLoad(r.changed?t('Каталог обновлён.','Catalog updated.'):t('Изменений нет.','No changes.'));await loadRoleTargets();await loadOverview();
}


const userSearchInitial=()=>({query:'',draft:'',rows:[],page:0,next:false,busy:false,message:'',detail:null,selected:null});
let userSearch=userSearchInitial(),userSearchGeneration=0;
function userSearchCanUse(){return USER_SEARCH_BACKEND_VERIFIED&&!suspended&&access.state==='authorized'&&access.keys.has('users.read')&&Boolean(authController)}
function userDetailCanUse(){return userSearchCanUse()&&access.keys.has('roles.manage')&&access.keys.has('products.access_manage')}
function userSearchBind(){
 const status=$('user-search-status');if(!status)return;
 const allowed=userSearchCanUse(),live=allowed&&!userSearch.busy;
 status.textContent=!allowed?t('Недостаточно прав.','Insufficient permissions.'):userSearch.busy?t('Загрузка…','Loading…'):userSearch.message||t('Данные пользователей.','User records.');
 const q=$('user-search-query');q.value=userSearch.draft;q.disabled=!live;q.oninput=()=>{userSearch.draft=q.value;$('user-search-submit').disabled=!live||q.value.trim().length===1};$('user-search-submit').disabled=!live||userSearch.draft.trim().length===1;
 $('user-search-form').onsubmit=e=>{e.preventDefault();if(!live||userSearch.draft.trim().length===1)return;userSearch.query=userSearch.draft;userSearch.page=0;return userSearchLoad()};
 $('user-search-reset').disabled=!live;$('user-search-reset').onclick=()=>{userSearch.query=userSearch.draft='';userSearch.page=0;return userSearchLoad()};
 $('user-search-reload').disabled=!live;$('user-search-reload').onclick=()=>userSearchLoad();
 $('user-search-prev').disabled=!live||userSearch.page===0;$('user-search-prev').onclick=()=>{userSearch.page--;return userSearchLoad()};
 $('user-search-next').disabled=!live||!userSearch.next;$('user-search-next').onclick=()=>{userSearch.page++;return userSearchLoad()};
 const body=$('user-search-rows');body.replaceChildren();
 for(const user of userSearch.rows){const tr=document.createElement('tr');for(const v of [(user.display_name||'—')+' · '+user.user_id,user.username,user.email,user.assigned_roles.map(readableRole).join(', '),user.email_verified?t('Подтверждена','Verified'):t('Не подтверждена','Unverified'),new Date(user.registered_at).toLocaleString(lang==='ru'?'ru-RU':'en-GB')]){const td=document.createElement('td');td.textContent=v??'—';tr.append(td)}const td=document.createElement('td');if(userDetailCanUse()){const b=document.createElement('button');b.type='button';b.textContent=t('Профиль','Profile');b.disabled=!live;b.onclick=()=>loadUserDetail(user.user_id);td.append(b)}if(dialogueCanUse()&&user.user_id!==access.user?.id){const b=document.createElement('button');b.type='button';b.textContent=t('Написать','Message');b.disabled=!live;b.onclick=()=>{dialogueTarget=user;location.hash='#dialogues'};td.append(b)}tr.append(td);body.append(tr)}
 if(!userSearch.rows.length&&allowed&&!userSearch.busy&&userSearch.message===t('Данные обновлены.','Data refreshed.')){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=7;td.textContent=t('Пользователи не найдены.','No matching users.');tr.append(td);body.append(tr)}
 const detail=$('user-detail-panel'),x=userSearch.detail;detail.hidden=!x||!userDetailCanUse();if(detail.hidden)return;
 const fields=$('user-detail-fields');fields.replaceChildren();
 const values=[[t('UUID','UUID'),x.user_id],[t('Имя','Name'),x.profile?.display_name],[t('Никнейм','Username'),x.profile?.username],['Email',x.email],[t('О себе','Bio'),x.profile?.bio],[t('Язык','Language'),x.profile?.language],[t('Часовой пояс','Timezone'),x.profile?.timezone],[t('Роли','Roles'),x.assigned_roles.map(readableRole).join(', ')]];
 for(const [label,value] of values){const p=document.createElement('p');p.textContent=label+': '+(value??'—');fields.append(p)}
 const products=$('user-detail-products');products.replaceChildren();if(!x.products.length){const p=document.createElement('p');p.textContent=t('Назначенных доступов нет.','No assigned access.');products.append(p)}
 for(const p of x.products){const line=document.createElement('p');line.textContent=p.product_name+' · '+productAccessLabel(p.access_status)+' · '+(p.expires_at?new Date(p.expires_at).toLocaleString(lang==='ru'?'ru-RU':'en-GB'):t('Без срока','No expiry'));products.append(line)}
 $('user-detail-close').onclick=()=>{userSearch.detail=null;userSearch.selected=null;render()};
}
async function userSearchLoad(){
 if(!userSearchCanUse()||userSearch.busy||route()!=='users')return;
 const mark=++userSearchGeneration,actor=access.user.id;userSearch.busy=true;userSearch.detail=null;userSearch.selected=null;userSearch.rows=[];render();
 const r=await authController.searchUsers(userSearch.query,userSearch.page,actor);
 if(suspended||mark!==userSearchGeneration||route()!=='users'||access.user?.id!==actor)return;
 userSearch.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 userSearch.rows=r.state==='ok'?r.rows:[];userSearch.next=r.state==='ok'&&r.hasNext;userSearch.message=r.state==='ok'?t('Данные обновлены.','Data refreshed.'):t('Данные недоступны.','Data unavailable.');render();
}
async function loadUserDetail(id){
 if(!userDetailCanUse()||userSearch.busy||!userSearch.rows.some(r=>r.user_id===id)||route()!=='users')return;
 const mark=++userSearchGeneration,actor=access.user.id;userSearch.busy=true;userSearch.selected=id;userSearch.detail=null;render();
 const r=await authController.userDetail(id,actor);
 if(suspended||mark!==userSearchGeneration||route()!=='users'||access.user?.id!==actor)return;
 userSearch.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}
 userSearch.detail=r.state==='ok'?r.data:null;userSearch.message=r.state==='ok'?t('Данные обновлены.','Data refreshed.'):t('Профиль недоступен.','Profile unavailable.');render();
}

const diagInitial=()=>({busy:false,data:null,latency:null,message:''});let diag=diagInitial(),diagGeneration=0;
const diagCanUse=()=>DIAGNOSTICS_BACKEND_VERIFIED&&!suspended&&access.state==='authorized'&&access.keys.has('diagnostics.read')&&Boolean(authController);
function diagBind(){const status=$('diag-status');if(!status)return;status.textContent=!diagCanUse()?t('Недостаточно прав.','Insufficient permissions.'):diag.busy?t('Проверяю…','Checking…'):diag.message||t('Нажмите «Обновить показатели».','Refresh to check metrics.');$('diag-reload').disabled=!diagCanUse()||diag.busy;$('diag-reload').onclick=diagLoad;const x=diag.data;if(!x)return;
 const elapsed=Math.max(0,Math.floor((Date.parse(x.checked_at)-Date.parse(x.db_started_at))/3600000));const vals={'diag-db':t('Запрос выполнен','Query succeeded'),'diag-size':(Number(x.db_bytes)/1048576).toFixed(1)+' MiB','diag-uptime':Math.floor(elapsed/24)+' '+t('дн.','d')+' '+(elapsed%24)+' '+t('ч.','h'),'diag-connections':x.active_connections+' / '+x.client_connections,'diag-rls':x.rls_tables+' / '+x.public_tables,'diag-storage':x.storage_buckets+' / '+x.storage_objects,'diag-latency':diag.latency+' ms','diag-checked':new Date(x.checked_at).toLocaleString(lang==='ru'?'ru-RU':'en-GB')};for(const [id,v] of Object.entries(vals))$(id).textContent=v;}
async function diagLoad(){if(!diagCanUse()||diag.busy||route()!=='infrastructure')return;const mark=++diagGeneration,actor=access.user.id,start=performance.now();diag.busy=true;diag.data=null;render();const r=await authController.diagnosticsRead(actor);if(suspended||mark!==diagGeneration||route()!=='infrastructure'||access.user?.id!==actor)return;diag.busy=false;if(r.state==='forbidden'||r.state==='stale'){await refresh(false);return}diag.data=r.state==='ok'?r.data:null;diag.latency=Math.round(performance.now()-start);diag.message=r.state==='ok'?t('Данные получены непосредственно из PostgreSQL.','Metrics retrieved directly from PostgreSQL.'):t('Источник недоступен.','Source unavailable.');render()}
function render(){
 document.documentElement.lang=lang;
 const authorized=access.state==='authorized', id=authorized?route():'home', section=sections.find(s=>s[0]===id);
 document.body.classList.toggle('admin-authorized',authorized);
 document.body.classList.toggle('staff-console',STAFF_CONSOLE);$('sidebar').hidden=!authorized||STAFF_CONSOLE;$('menu').hidden=!authorized||STAFF_CONSOLE;if(!authorized||STAFF_CONSOLE)closeMenu();
 $('sidebar').innerHTML=authorized&&!STAFF_CONSOLE?`<a class="brand" href="#home"><img src="assets/logo.png" alt=""><div><b>RAVDIC</b><small>ADMINISTRATION</small></div></a><p class="tagline">${t('Центр управления корпорацией','Corporate control center')}</p><nav>${sections.filter(s=>s[0]!=='dialogues'||dialogueCanUse()).map(s=>`<a href="#${s[0]}" ${id===s[0]?'class="active" aria-current="page"':''}><span>${s[1]}</span>${t(s[2],s[3])}</a>`).join('')}</nav><section class="panel ecosystem"><h2>${t('Экосистема RAVDIC','RAVDIC ecosystem')}</h2>${[['RAVDIC Corporation','../'],...products.map(p=>[p[0],p[3]])].map(p=>`<a href="${p[1]}"><span>◇ ${p[0]}</span><small>↗</small></a>`).join('')}</section>`:'';
 $('header').innerHTML=STAFF_CONSOLE?`<div class="welcome"><img src="../admin/assets/logo.png" alt=""><div><h1>RAVDIC SUPPORT</h1><small>${t('Рабочий кабинет службы поддержки','Support staff workspace')}</small></div></div><div class="tools">${authorized?`<a href="../account/profile/">${t('Мой профиль','My profile')}</a><button type="button" id="staff-signout">${t('Выйти','Sign out')}</button>`:''}<button id="language">◎ ${lang.toUpperCase()} ▾</button><a class="profile" id="admin-profile" href="../auth/login/"><span class="avatar">♙</span><div>${authorized?t('Сессия подтверждена','Session verified'):t('Войти','Sign in')}<small>${authorized?'AAL2':t('Доступ не проверен','Access not verified')}</small></div></a></div>`:`<div class="welcome"><img src="assets/logo.png" alt=""><div><h1>${id==='home'?t('Центр управления RAVDIC','RAVDIC control center'):t(section[2],section[3])}</h1><small>${t('Единый центр управления экосистемой','Unified ecosystem management')}</small></div></div><div class="tools">${authorized?`<a href="#notifications" aria-label="${t('Уведомления','Notifications')}">♧</a><a href="#support" aria-label="${t('Поддержка','Support')}">ⓘ</a>`:''}<button id="language">◎ ${lang.toUpperCase()} ▾</button><a class="profile" id="admin-profile" href="../auth/login/"><span class="avatar">♙</span><div>${access.state==='authorized'?t('Сессия подтверждена','Session verified'):t('Войти','Sign in')}<small>${access.state==='authorized'?'AAL2':t('Доступ не проверен','Access not verified')}</small></div></a></div>`;
 $('admin-profile').href=loginUrl();
 if(STAFF_CONSOLE&&$('staff-signout'))$('staff-signout').onclick=async()=>{if(access.state!=='authorized')return;try{const binding=await window.RAVDICCloud.captureSessionBinding();await window.RAVDICCloud.signOut(binding);clearGate();location.replace(loginUrl())}catch{await refresh(false)}};
 $('view').innerHTML=statusNotice()+(access.state==='authorized'?((id==='home'?home():detail(id))+(overviewRoute(id)&&id!=='home'?overviewPanel():'')):`<section class="panel"><a id="admin-signin" href="../auth/login/">${t('Перейти ко входу','Go to sign in')}</a> <button id="admin-retry">${t('Повторить проверку','Retry access check')}</button></section>`);
 if($('admin-signin'))$('admin-signin').href=loginUrl();
 if($('admin-retry'))$('admin-retry').onclick=refresh;
 $('language').onclick=()=>{lang=lang==='ru'?'en':'ru';try{localStorage.setItem('ravdic-admin-language',lang)}catch{}render()};
 document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{period=b.dataset.period;render()});
 if(access.state==='authorized'&&id==='dialogues'&&dialogueCanUse()&&window.RAVDICDialogues){const host=$('admin-dialogues-host'),actor=access.user.id,tag=generation;window.RAVDICDialogues.mount(host,{mode:'admin',t,initialTarget:dialogueTarget,onSelection:()=>{dialogueTarget=null},isCurrent:()=>!suspended&&route()==='dialogues'&&access.user?.id===actor&&generation===tag,call:async(name,params)=>{const r=await authController.dialogueCall(name,params,actor);if(r.state!=='ok')throw Error('dialogue');return r.data}})}
 if(access.state==='authorized'&&id==='infrastructure'&&DIAGNOSTICS_BACKEND_VERIFIED)diagBind();
 if(access.state==='authorized'&&id==='users'&&USER_SEARCH_BACKEND_VERIFIED)userSearchBind();
 if(access.state==='authorized'&&['users','audit'].includes(id)&&!(id==='users'&&USER_SEARCH_BACKEND_VERIFIED)){
  const status=$('read-status'), reload=$('read-reload'), permission=id==='users'?'users.read':'audit.read';
  const canRead=VERIFIED_BACKEND&&access.keys.has(permission);
  const result=currentRows?.kind===id?currentRows:null;
  status.textContent=!canRead?t('Недостаточно прав для просмотра.','Insufficient read permissions.'):!result?t('Загрузка данных...','Loading data...'):result.state==='ok'?t('Данные получены.','Data loaded.'):t('Не удалось получить данные. Повторите проверку.','Unable to load data. Retry the check.');
  reload.disabled=!canRead;reload.onclick=()=>loadRows();
  if(result?.state==='ok')renderRows(id,result);
 }
 if(access.state==='authorized'&&cmsRoute(id))bindCms();
 if(access.state==='authorized'&&id==='support'){if(STAFF_CONSOLE)$('quality-panel')?.remove();bindSupport();}
 if(access.state==='authorized'&&id==='finance'&&BONUS_BACKEND_VERIFIED)bonusBind();
 if(access.state==='authorized'&&id==='finance'&&FINANCE_READ_BACKEND_VERIFIED)financeBind();
 if(access.state==='authorized'&&id==='notifications'&&NOTIFICATIONS_BACKEND_VERIFIED)bindNotificationAdmin();
 if(access.state==='authorized'&&id==='roles')bindRoles();
 if(access.state==='authorized'&&id==='products'){bindProductEditor();if(CATALOG_BACKEND_VERIFIED)catalogBind();if(AI_CATALOG_BACKEND_VERIFIED)aiBind();if(AI_PRICING_BACKEND_VERIFIED)aiPricingBind();if(AI_PROPOSAL_BACKEND_VERIFIED)aiProposalBind();if(AI_MEDIA_BACKEND_VERIFIED)aiMediaBind();}
 if(access.state==='authorized'&&overviewRoute(id))bindOverview();if(access.state==='authorized'&&id==='analytics'&&AI_ANALYTICS_BACKEND_VERIFIED)aiAnalyticsBind();if(access.state==='authorized'&&id==='analytics'&&AI_LEDGER_ANALYTICS_BACKEND_VERIFIED)aiLedgerAnalyticsBind();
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
 access={state:'checking',user:null,keys:new Set()};dialogueTarget=null;currentRows=null;cms=cmsInitial();support=supportInitial();roles=roleInitial();overview=overviewInitial();bonus=bonusInitial();notificationAdmin={rows:[],busy:false,message:''};financeGeneration++;financeReadState=financeReadInitial();catalogGeneration++;catalog=catalogInitial();aiGeneration++;aiCatalog=aiInitial();priceReset();aiAnalyticsGeneration++;aiAnalytics=aiAnalyticsInitial();ledgerAnalyticsReset();userSearchGeneration++;userSearch=userSearchInitial();diagGeneration++;diag=diagInitial();render();
}
async function loadRows(){
 const kind=route(), who=access.user?.id;
 currentRows=null;render();
 if(suspended||access.state!=='authorized')return;
 if(cmsRoute(kind)){await loadCms(false,null);return;}
 if(kind==='support'){await loadSupport();return;}
 if(kind==='finance'&&(BONUS_BACKEND_VERIFIED||FINANCE_READ_BACKEND_VERIFIED)){if(BONUS_BACKEND_VERIFIED)await bonusLoadTargets();if(FINANCE_READ_BACKEND_VERIFIED)await financeLoad(true);return;}
 if(kind==='notifications'&&NOTIFICATIONS_BACKEND_VERIFIED){await loadNotificationAdmin();return;}
 if(kind==='users'&&USER_SEARCH_BACKEND_VERIFIED){await userSearchLoad();return;}
 if(kind==='dialogues'&&DIALOGUES_BACKEND_VERIFIED)return;
 if(kind==='infrastructure'&&DIAGNOSTICS_BACKEND_VERIFIED){await diagLoad();return;}
 if(roleRoute(kind)){await loadRoleTargets();if(kind==='products'){await loadOverview();if(CATALOG_BACKEND_VERIFIED)await catalogLoad();if(AI_CATALOG_BACKEND_VERIFIED)await aiLoad();}return;}
 if(overviewRoute(kind)){await loadOverview();return;}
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
 access={state:'checking',user:null,keys:new Set()};dialogueTarget=null;
 currentRows=null;cms=cmsInitial();support=supportInitial();roles=roleInitial();overview=overviewInitial();bonus=bonusInitial();notificationAdmin={rows:[],busy:false,message:''};financeGeneration++;financeReadState=financeReadInitial();catalogGeneration++;catalog=catalogInitial();aiGeneration++;aiCatalog=aiInitial();priceReset();aiAnalyticsGeneration++;aiAnalytics=aiAnalyticsInitial();ledgerAnalyticsReset();userSearchGeneration++;userSearch=userSearchInitial();diagGeneration++;diag=diagInitial();render();
 try{
   if(!window.RAVDICCloud || !window.RAVDICAdmin)throw new Error('SDK unavailable');
   await window.RAVDICCloud.init();
   if(suspended||run!==generation)return;
   if(!authController)authController=window.RAVDICAdmin.controller(window.RAVDICCloud,{verifiedBackend:VERIFIED_BACKEND,verifiedCmsBackend:CMS_BACKEND_VERIFIED,verifiedCmsMediaBackend:CMS_MEDIA_BACKEND_VERIFIED,verifiedSupportBackend:SUPPORT_BACKEND_VERIFIED,verifiedSupportQualityBackend:QUALITY_BACKEND_VERIFIED,verifiedSupportMessagesBackend:MESSAGES_BACKEND_VERIFIED,verifiedBonusBackend:BONUS_BACKEND_VERIFIED,verifiedNotificationsBackend:NOTIFICATIONS_BACKEND_VERIFIED,verifiedFinanceReadBackend:FINANCE_READ_BACKEND_VERIFIED,verifiedCatalogBackend:CATALOG_BACKEND_VERIFIED,verifiedAiCatalogBackend:AI_CATALOG_BACKEND_VERIFIED,verifiedAiPricingEvidenceBackend:AI_PRICING_BACKEND_VERIFIED,verifiedAiPriceProposalBackend:AI_PROPOSAL_BACKEND_VERIFIED,verifiedAiMediaCatalogBackend:AI_MEDIA_BACKEND_VERIFIED,verifiedAiAnalyticsBackend:AI_ANALYTICS_BACKEND_VERIFIED,verifiedAiLedgerAnalyticsBackend:AI_LEDGER_ANALYTICS_BACKEND_VERIFIED,verifiedUserSearchBackend:USER_SEARCH_BACKEND_VERIFIED,verifiedDialoguesBackend:DIALOGUES_BACKEND_VERIFIED,verifiedDiagnosticsBackend:DIAGNOSTICS_BACKEND_VERIFIED,verifiedRoleBackend:ROLE_BACKEND_VERIFIED,verifiedProductBackend:PRODUCT_MANAGEMENT_VERIFIED,verifiedProductAccessBackend:PRODUCT_MANAGEMENT_VERIFIED,verifiedOverviewBackend:OVERVIEW_BACKEND_VERIFIED,verifiedGrantTermSafety:false,roleKeys:verifiedRoleKeys,productKeys:verifiedProductKeys});
   const next=await authController.check();
   if(suspended||run!==generation)return;
   if(next.state==='authorized'&&STAFF_CONSOLE&&(!STAFF_CONSOLE_VERIFIED||!next.keys.has('support.manage'))){access={state:'forbidden',user:null,keys:new Set()};render();return;}
   if(next.state==='authorized'&&!STAFF_CONSOLE&&STAFF_CONSOLE_VERIFIED&&window.RAVDICAdmin.supportOnly(next.keys)){location.replace(new URL('../support-staff/',location.href).href);return;}
   access=next;render();if(access.state==='authorized'&&reloadRows!==false)loadRows();
 }catch{if(!suspended&&run===generation){access={state:'unavailable',user:null,keys:new Set()};render()}}
}
function closeMenu(){document.body.classList.remove('menu-open');$('menu').setAttribute('aria-expanded','false')}
$('menu').onclick=()=>{if(access.state!=='authorized'){closeMenu();return;}$('menu').setAttribute('aria-expanded',String(document.body.classList.toggle('menu-open')))};
window.addEventListener('hashchange',()=>{if(location.hash!=='#dialogues')dialogueTarget=null;closeMenu();pageIndex=0;cms=cmsInitial();support=supportInitial();roles=roleInitial();overview=overviewInitial();bonus=bonusInitial();notificationAdmin={rows:[],busy:false,message:''};financeGeneration++;financeReadState=financeReadInitial();catalogGeneration++;catalog=catalogInitial();aiGeneration++;aiCatalog=aiInitial();priceReset();aiAnalyticsGeneration++;aiAnalytics=aiAnalyticsInitial();ledgerAnalyticsReset();userSearchGeneration++;userSearch=userSearchInitial();diagGeneration++;diag=diagInitial();authController?.invalidate();loadRows();window.scrollTo(0,0)});
window.addEventListener('pagehide',()=>{suspended=true;clearGate()});
window.addEventListener('pageshow',e=>{if(e.persisted||suspended){suspended=false;clearGate();void refresh()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()});
render();
(async()=>{try{if(!window.RAVDICCloud)throw new Error('SDK unavailable');await window.RAVDICCloud.init();await window.RAVDICCloud.onAuthStateChange(()=>{clearGate();if(!suspended)setTimeout(()=>{if(!suspended)void refresh()},0)});if(!suspended)await refresh()}catch{if(!suspended){access={state:'unavailable',user:null,keys:new Set()};render()}}})();