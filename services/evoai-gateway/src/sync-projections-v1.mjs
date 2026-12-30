// Derived, deliberately closed server projection policy for the 12 v1 categories.
// The client can read some less constrained legacy objects; unknown fields fail closed,
// never get dropped or rewritten. This is a review candidate, not production activation.
const actors=['robot','waifu'];
const maxText=12*1024*1024;
const plain=v=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const shape=(v,req,opt=[])=>plain(v)&&req.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>req.includes(k)||opt.includes(k));
const exact=(v,k)=>shape(v,k);
const has=(v,k)=>Object.hasOwn(v,k);
const opt=(v,k,f)=>!has(v,k)||f(v[k]);
const nullable=f=>v=>v===null||f(v);
const enumOf=(...values)=>v=>values.includes(v);
const bool=v=>typeof v==='boolean';
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const date=v=>finite(v)&&Math.abs(v)<=8640000000000000;
const int=v=>Number.isSafeInteger(v);
const int0=v=>int(v)&&v>=0;
const range=(min,max)=>v=>finite(v)&&v>=min&&v<=max;
const irange=(min,max)=>v=>int(v)&&v>=min&&v<=max;
const id=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(v)&&!['constructor','prototype'].includes(v);
const raw=(max=maxText)=>v=>typeof v==='string'&&v.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const K=max=>v=>raw(max)(v)&&!!v.trim();
const T=max=>v=>typeof v==='string'&&!!v.trim()&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const list=(max,f)=>v=>Array.isArray(v)&&v.length<=max&&v.every(f);
const optional=(v,fields)=>Object.entries(fields).every(([k,f])=>opt(v,k,f));
const record=(v,recordId)=>typeof v.id==='string'&&v.id===recordId;
const nameKeys=['kindness','friendliness','care','patience','directness','confidence','independence','curiosity','initiative','calm','humor','sarcasm','irony','trolling','provocation','boldness','playfulness','darkHumor','jokeFrequency','teasing','emotion','expression','enthusiasm','empathy','encouragement','jealousy','ownEmotions','sociability','talkativeness','detail','brevity','formality','informality','questions','addressing','topics','continuation','profanity','colloquial','slang','speechEmotion','metaphors','emoji','unusual','ideas','projectInitiative','alternatives','disagreement','closeness','support','attention','trust','compliments'];
const ruleKeys=['noProfanity','noEmoji','noAnglicisms','noRepeatedPhrases','honesty','noAutoAgree','correctMistakes','offerAlternatives','initiative','rememberStyle','noRepeatedJokes','notAlwaysJoking','seriousExplanations','noCrisisSarcasm','noDistressTrolling','roastThenHelp'];
const emotions=['neutral','joy','interest','focus','surprise','irritation','boredom','playful','concern','tired'];
const statuses=['Proposed','Approved','Pending','In progress','Paused','Blocked','Completed','Failed','Cancelled'];
const memoryTypes=['user','project','agreement','preference','knowledge','relationship','people','event'];
const knowledgeTypes=['short','long','episode','semantic','user','project','task','preference','procedure','error','interaction'];
const forbiddenKey=/^(?:__proto__|constructor|prototype|password|passwd|authorization|cookie|secret|api[_-]?key|(?:refresh|access|session|id)?[_-]?token|private[_-]?key|client[_-]?secret|recovery[_-]?code)$/i;
const credentialText=/(?:-----BEGIN [^\n]*PRIVATE KEY|\bBearer\s+\S+|(?:api[_ -]?key|password|пароль|access[_ -]?token|refresh[_ -]?token|secret|секрет|токен|token|recovery code|код(?:ы)? восстановления|секретный ответ)\s*[:=]\s*\S+|\b(?:sk|ghp|github_pat|mocktoken)[-_][\w.-]{10,}|\bAIza[\w-]{20,}|\b\d{16}\b|\b(?:\d{4}[ -]){3}\d{4}\b)/i;
const looseCredential=/(?:пароль|токен|api[_ -]?key|password|ключ (?:api|openrouter|genapi|elevenlabs))\s+(?:(?:это|is)\s+)?["']?[^\s,;]{6,}/i;
export function privacyScan(root){const stack=[[root,0]];let count=0;while(stack.length){const [v,d]=stack.pop();if(++count>250000||d>32)throw Error('PROJECTION_LIMIT');
 if(typeof v==='string'){if(credentialText.test(v)||looseCredential.test(v)||/data:[^,\s]+;base64,/i.test(v))throw Error('PRIVATE_DATA');if(/^\s*[\[{]/.test(v)){let embedded;try{embedded=JSON.parse(v);}catch{}if(embedded&&typeof embedded==='object')stack.push([embedded,d+1]);}}
 else if(v&&typeof v==='object'){if(!Array.isArray(v)&&!plain(v))throw Error('PROJECTION_INVALID');const entries=Object.entries(v);if(count+stack.length+entries.length>250000)throw Error('PROJECTION_LIMIT');for(const [k,x] of entries){if(forbiddenKey.test(k)||credentialText.test(k)||looseCredential.test(k))throw Error('PRIVATE_DATA');stack.push([x,d+1]);}}
 else if(typeof v==='number'&&!Number.isFinite(v))throw Error('PROJECTION_INVALID');}}
const settingsKeys=['uiTheme','uiLanguage','uiAccent','uiScale','reduceMotion','showInterfacePortraits','responseLength','allowQuestions','allowTopics','autoScroll','ttsPlaybackRate'];
function localProfile(v){return exact(v,['version','revision','values'])&&v.version===1&&int0(v.revision)&&v.revision>0&&exact(v.values,['displayName','currency'])&&typeof v.values.displayName==='string'&&v.values.displayName.length<=80&&!/[\u0000-\u001f\u007f]/.test(v.values.displayName)&&['','UAH','USD','EUR'].includes(v.values.currency);}
function settings(v){return exact(v,settingsKeys)&&['dark','light'].includes(v.uiTheme)&&['ru','en'].includes(v.uiLanguage)&&['purple','blue','teal'].includes(v.uiAccent)&&[90,100,110,125].includes(v.uiScale)&&['short','normal','detailed','adaptive'].includes(v.responseLength)&&[0.75,1,1.25,1.5].includes(v.ttsPlaybackRate)&&['reduceMotion','showInterfacePortraits','allowQuestions','allowTopics','autoScroll'].every(k=>bool(v[k]));}
function attachment(v,owner,chatId,message){
 if(!exact(v,['version','characterId','chatId','requestId','originalsAvailable','items'])||v.version!==1||v.characterId!==owner||v.chatId!==chatId||v.requestId!==message.id||!T(300)(v.requestId)||v.originalsAvailable!==false||message.role!=='user'||!Array.isArray(v.items)||v.items.length<1||v.items.length>4)return false;
 const seen=new Set();let total=0;for(const x of v.items){if(!exact(x,['id','name','type','size','parseStatus'])||typeof x.id!=='string'||!/^upload_[a-z0-9_]{1,100}$/i.test(x.id)||seen.has(x.id)||!T(255)(x.name)||/[\/\\]/.test(x.name)||!int0(x.size)||(total+=x.size)>12582912)return false;seen.add(x.id);
 const expected=['image/png','image/jpeg','image/webp','image/gif'].includes(x.type)?'image_ready':x.type==='text/plain'?'text_ready':['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(x.type)?'document_text_extracted':null;if(!expected||x.parseStatus!==expected)return false;}
 return true;
}
function conversation(v,owner,rid){if(!shape(v,['id','messages'],['characterId','title','createdAt','updatedAt','manualTitle','titleRevision','mode'])||!record(v,rid)||!optional(v,{characterId:x=>x===owner,title:raw(),createdAt:date,updatedAt:date,manualTitle:bool,titleRevision:int0,mode:T(64)}))return false;
 return list(50000,m=>shape(m,['role','content'],['characterId','chatId','id','createdAt','estimatedTime','attachmentManifest'])&&['user','assistant'].includes(m.role)&&raw()(m.content)&&optional(m,{characterId:x=>x===owner,chatId:x=>x===rid,id:T(300),createdAt:date,estimatedTime:bool,attachmentManifest:x=>attachment(x,owner,rid,m)}))(v.messages);}
function history(v,owner,rid){return shape(v,['id','characterId','type','title','description','createdAt'],['important','origin','chatId','projectId','sourceKey'])&&record(v,rid)&&v.characterId===owner&&['conversation','event','action','project','milestone','personal'].includes(v.type)&&raw()(v.title)&&raw()(v.description)&&date(v.createdAt)&&optional(v,{important:bool,origin:enumOf('manual','automatic'),chatId:T(300),projectId:T(300),sourceKey:T(600)});}
function profileChange(v){return exact(v,['dimension','value'])&&((nameKeys.includes(v.dimension)&&irange(0,100)(v.value))||(ruleKeys.includes(v.dimension)&&bool(v.value)));}
function memory(v,owner,rid){
 const optionalFields={scope:enumOf('private','shared'),entityIds:list(24,T(160)),relatedIds:list(24,T(160)),source:raw(300),confidence:range(0,1),pinned:bool,origin:enumOf('manual','legacy','automatic'),confirmation:raw(64),evidence:raw(64),sourceAt:date,chatId:T(300),historyId:T(300),messageIndex:int,sourceMessageId:T(300),state:enumOf('active','superseded'),collisionReason:raw(160),conflictTargetIds:list(100,T(200)),targetId:T(200),targetSnapshot:raw(500000),profileChange,replacesId:T(200),supersededBy:T(200),supersedes:T(200),archivedAt:date,archivedOriginalId:T(200),archiveReason:raw(100),manualEditedAt:date,revisionKind:raw(100)};
 if(!shape(v,['id','characterId','category','title','content','key','createdAt','updatedAt','status'],Object.keys(optionalFields))||!record(v,rid)||!T(200)(v.id)||v.characterId!==owner||!memoryTypes.includes(v.category)||!raw(500)(v.title)||!raw(20000)(v.content)||!raw()(v.key)||!date(v.createdAt)||!date(v.updatedAt)||!['pending','confirmed'].includes(v.status)||!optional(v,optionalFields))return false;
 if(has(v,'targetSnapshot')){try{const snap=JSON.parse(v.targetSnapshot);if(!Array.isArray(snap)||snap.length!==22||snap[0]!==v.targetId||snap[1]!==owner||snap[2]!==v.category)return false;}catch{return false;}}
 return true;
}
function knowledge(v,owner,rid){return shape(v,['id','owner','access','category','key','value','confirmed','links','importance'],['source','created','updated','confidence','expires'])&&record(v,rid)&&K(128)(v.id)&&actors.includes(v.owner)&&(owner==='shared'?v.access==='shared':v.owner===owner&&v.access==='private')&&knowledgeTypes.includes(v.category)&&K(100)(v.key)&&K(800)(v.value)&&bool(v.confirmed)&&list(1000,K(128))(v.links)&&irange(1,5)(v.importance)&&optional(v,{source:raw(300),created:date,updated:date,confidence:range(0,1),expires:nullable(date)});}
function goal(v,owner,rid,category){const fields={source:enumOf('user','character','local'),parent:nullable(id),due:nullable(irange(1,8640000000000000)),priority:irange(1,3),created:date,updated:date,reason:raw(200)};
 return shape(v,['id','owner','kind','title','deps','progress','status','history'],Object.keys(fields))&&record(v,rid)&&v.owner===owner&&(category==='reminders'?v.kind==='reminder':['task','long','review'].includes(v.kind))&&K(180)(v.title)&&list(12,id)(v.deps)&&irange(0,100)(v.progress)&&statuses.includes(v.status)&&list(1000,x=>shape(x,['at','status'],['progress','reason'])&&date(x.at)&&statuses.includes(x.status)&&optional(x,{progress:irange(0,100),reason:raw(200)}))(v.history)&&optional(v,fields);}
function experience(v,owner,rid){const fields={workspace:x=>x===null,at:date,type:enumOf('procedure','error','interaction'),confidence:range(0,1),verified:bool,achieved:bool,result:enumOf('failure','preview','success','unknown'),error:enumOf('timeout','cancelled','operation',''),needsUser:bool,sequence:list(6,T(120)),goalId:nullable(id)};
 return shape(v,['id','owner','tool','next','count'],Object.keys(fields))&&record(v,rid)&&v.owner===owner&&T(120)(v.tool)&&T(500)(v.next)&&int0(v.count)&&optional(v,fields);}
function room(v,rid){return shape(v,['id','question','answers'],['debate','at'])&&record(v,rid)&&T(2000)(v.question)&&Array.isArray(v.answers)&&v.answers.length===2&&v.answers.every((a,i)=>exact(a,['owner','text'])&&a.owner===actors[i]&&T(16000)(a.text))&&optional(v,{debate:bool,at:date});}
function personalityProfile(v){return shape(v,[],['values','rules','explicit'])&&optional(v,{values:x=>plain(x)&&Object.entries(x).every(([k,val])=>nameKeys.includes(k)&&irange(0,100)(val)),rules:x=>plain(x)&&Object.entries(x).every(([k,val])=>ruleKeys.includes(k)&&bool(val)),explicit:list(1000,x=>nameKeys.includes(x))});}
function personality(v,owner){return exact(v,['version','characterId','revision','profile','presets'])&&v.version===1&&v.characterId===owner&&int(v.revision)&&personalityProfile(v.profile)&&list(1000,p=>exact(p,['id','name','profile'])&&T(300)(p.id)&&K(60)(p.name)&&personalityProfile(p.profile))(v.presets);}
export function validateProjection(category,owner,recordId,deleted,value){
 if(typeof deleted!=='boolean'||deleted!==(value===null))throw Error('PROJECTION_INVALID');
 if(deleted)return;privacyScan(value);
 let ok=false;
 switch(category){
 case 'profile':ok=localProfile(value);break;
 case 'settings':ok=settings(value);break;
 case 'emotion':ok=exact(value,['name','level','at'])&&emotions.includes(value.name)&&finite(value.level)&&int0(value.at);break;
 case 'conversations':ok=conversation(value,owner,recordId);break;
 case 'history':ok=history(value,owner,recordId);break;
 case 'memory':ok=memory(value,owner,recordId);break;
 case 'knowledge':ok=knowledge(value,owner,recordId);break;
 case 'goals':case 'reminders':ok=goal(value,owner,recordId,category);break;
 case 'experience':ok=experience(value,owner,recordId);break;
 case 'room':ok=room(value,recordId);break;
 case 'personality':ok=personality(value,owner);break;
 }
 if(!ok)throw Error('PROJECTION_INVALID');
}
