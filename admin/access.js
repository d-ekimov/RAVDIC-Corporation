(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RAVDICAdmin = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const adminKeys = new Set([
    'audit.read','users.read','roles.manage','products.access_manage','products.manage',
    'news.publish','support.manage','developer.tools','diagnostics.read',
    'finance.adjustments_manage','finance.currencies_manage','finance.ledger_read',
    'finance.payments_read','finance.pricing_manage','finance.refunds_manage',
    'finance.reports_read','finance.wallets_read','ai_catalog.read','ai_catalog.manage'
  ]);
  const supportOnly=keys=>keys instanceof Set&&keys.has('support.manage')&&![...keys].some(k=>k!=='support.manage'&&adminKeys.has(k));
  const readers = Object.freeze({
    users: { permission: 'users.read', rpc: 'ravdic_get_users', fields: ['display_name','user_id','email','assigned_roles','email_verified'] },
    audit: { permission: 'audit.read', rpc: 'ravdic_get_audit_log', fields: ['created_at','actor_user_id','action_key','event_status'] }
  });
  const cmsSites = Object.freeze(['corporation','games','robotics','apps','web']);
  const uuid = value => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const revision = value => Number.isSafeInteger(value) && value>=0;
  const plain = (value,max) => typeof value==='string' && value.trim().length>0 && value.length<=max && !/[<>]/.test(value);
  const mediaKey=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(v);
  const mediaMime={'jpg':'image/jpeg','png':'image/png','webp':'image/webp'};
  async function cmsImage(file){
    if(!file||!Number.isInteger(file.size)||file.size<12||file.size>5242880||!Object.values(mediaMime).includes(file.type)||typeof file.slice!=='function')return null;
    const b=new Uint8Array(await file.slice(0,12).arrayBuffer());
    if(file.type==='image/png'&&b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71&&b[4]===13&&b[5]===10&&b[6]===26&&b[7]===10)return 'png';
    if(file.type==='image/jpeg'&&b[0]===255&&b[1]===216&&b[2]===255)return 'jpg';
    if(file.type==='image/webp'&&String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP')return 'webp';
    return null;
  }
  function cmsParams(input,mediaEnabled=false){
    if(!input || !['save_draft','publish','unpublish'].includes(input.action) || !revision(input.revision) || input.media_key!=null&&(!mediaEnabled||!mediaKey(input.media_key)) || input.remove_media===true&&(!mediaEnabled||input.action!=='save_draft'||input.media_key!=null)) return null;
    const id=input.article_id??null;
    if(id===null ? input.action!=='save_draft'||input.revision!==0 : !uuid(id)||input.revision===0) return null;
    const out={p_action:input.action,p_article_id:id,p_expected_revision:input.revision,p_title_ru:null,p_title_en:null,p_body_ru:null,p_body_en:null,p_sites:null,p_media_key:null,p_publish_at:null};
    if(input.action==='save_draft'){
      if(!plain(input.title_ru,160)||!plain(input.title_en,160)||!plain(input.body_ru,20000)||!plain(input.body_en,20000)||!Array.isArray(input.sites)||input.sites.length<1||input.sites.length>5||new Set(input.sites).size!==input.sites.length||input.sites.some(site=>!cmsSites.includes(site)))return null;
      Object.assign(out,{p_title_ru:input.title_ru,p_title_en:input.title_en,p_body_ru:input.body_ru,p_body_en:input.body_en,p_sites:input.sites.slice(),p_media_key:input.remove_media===true?'remove':input.media_key??null});
    }else if(input.action==='publish'&&input.publish_at!=null){
      if(typeof input.publish_at!=='string'||!Number.isFinite(Date.parse(input.publish_at)))return null;
      out.p_publish_at=new Date(input.publish_at).toISOString();
    }
    return out;
  }

  const denied = state => ({ state, user: null, keys: new Set() });
  async function check(cloud) {
    try {
      const user = await cloud.getVerifiedUser();
      if (!user || typeof user.id !== 'string' || !user.id) return denied('signed-out');
      const aal = await cloud.getAssuranceLevel();
      if (!aal || aal.currentLevel !== 'aal2') return denied('mfa');
      const rows = await cloud.getPermissions();
      if (!Array.isArray(rows)) return denied('unavailable');
      const keys = new Set(rows.filter(r => r && typeof r.permission_key === 'string').map(r => r.permission_key));
      if (![...keys].some(k => adminKeys.has(k))) return denied('forbidden');
      const again = await cloud.getVerifiedUser();
      if (!again || again.id !== user.id) return denied('signed-out');
      return {state:'authorized', user:{id:user.id}, keys};
    } catch { return denied('unavailable'); }
  }
  function controller(cloud, options={}) {
    const allowAdminReads = options.verifiedBackend === true;
    let version = 0;
    function invalidate() { version++; }
    async function read(kind, page=0, expectedUser) {
      const marker = version, spec = Object.hasOwn(readers,kind) ? readers[kind] : null;
      if (!spec || !allowAdminReads) return {state:'unavailable'};
      if (!Number.isInteger(page) || page<0 || page>199) return {state:'unavailable'};
      const access = await check(cloud);
      if (marker!==version || access.state !== 'authorized' || access.user.id!==expectedUser || !access.keys.has(spec.permission)) return {state:'forbidden'};
      try {
        const client = await cloud.getClient();
        if (marker!==version) return {state:'stale'};
        const {data,error} = await client.rpc(spec.rpc,{p_limit:50,p_offset:page*50});
        const later = await check(cloud);
        if (marker!==version || later.state!=='authorized' || later.user.id!==expectedUser || !later.keys.has(spec.permission)) return {state:'stale'};
        if (error || !Array.isArray(data) || data.length>50) return {state:'unavailable'};
        const rows = data.map(record => Object.fromEntries(spec.fields.map(k=>[k,record?.[k] ?? null])));
        return {state:'ok',rows,hasNext:rows.length===50};
      } catch { return {state:'unavailable'}; }
    }
    const allowCms = options.verifiedCmsBackend===true;
    async function scopedCall(allowed, permission, name, params, expectedUser, mutation){
      if(!allowed)return {state:'unavailable'};
      const marker=version, permitted=keys=>(Array.isArray(permission)?permission:[permission]).every(k=>keys.has(k));
      const access=await check(cloud);
      if(marker!==version||access.state!=='authorized'||access.user.id!==expectedUser||!permitted(access.keys))return {state:'forbidden'};
      let started=false;
      try{
        const client=await cloud.getClient(), binding=await cloud.captureSessionBinding();
        const bound=await cloud.assertSessionBinding(binding);
        if(marker!==version||bound?.id!==expectedUser)return {state:'stale'};
        // Verify current permission and AAL2 AGAIN; the binding then checks the identical session before RPC.
        const current=await check(cloud);
        if(marker!==version||current.state!=='authorized'||current.user.id!==expectedUser||!permitted(current.keys))return {state:'forbidden'};
        const result=await cloud.withVerifiedSession(binding,()=>{
          if(marker!==version)throw new Error('stale operation');
          started=true;
          return client.rpc(name,params);
        });
        const later=await check(cloud);
        if(marker!==version||later.state!=='authorized'||later.user.id!==expectedUser||!permitted(later.keys))return {state:'stale'};
        if(result?.error)return {state:['40001','22023'].includes(result.error.code)?'conflict':mutation?'uncertain':'unavailable'};
        return {state:'ok',data:result?.data};
      }catch{return {state:mutation&&started?'uncertain':'unavailable'};}
    }
    async function cmsRead(articleId,history,page,expectedUser){
      if((articleId!==null&&!uuid(articleId))||typeof history!=='boolean'||(history&&articleId===null)||!Number.isInteger(page)||page<0||page>199)return {state:'invalid'};
      const r=await scopedCall(allowCms,'news.publish','ravdic_cms_admin_read',{p_article_id:articleId,p_history:history,p_limit:50,p_offset:page*50},expectedUser,false);
      if(r.state!=='ok')return r;
      if(!Array.isArray(r.data)||r.data.length>50||r.data.some(x=>!x||!uuid(x.article_id)||!revision(x.revision)||history&&!['save_draft','publish','unpublish'].includes(x.action)))return {state:'unavailable'};
      const fields=history?['article_id','revision','action','occurred_at','snapshot']:['article_id','revision','title_ru','title_en','body_ru','body_en','sites','media_key','publish_at','published_revision','updated_at'];
      return {state:'ok',rows:r.data.map(x=>Object.fromEntries(fields.map(k=>[k,x[k]??null]))),hasNext:r.data.length===50};
    }
    let cmsBusy=false;
    async function cmsChange(input,expectedUser){
      const params=cmsParams(input,options.verifiedCmsMediaBackend===true);
      if(!params)return {state:'invalid'};
      if(cmsBusy)return {state:'busy'};
      cmsBusy=true;
      try {
        const r=await scopedCall(allowCms,'news.publish','ravdic_cms_change',params,expectedUser,true);
        if(r.state!=='ok')return r;
        if(!r.data||!uuid(r.data.article_id)||!revision(r.data.revision))return {state:'uncertain'};
        return {state:'ok',article_id:r.data.article_id,revision:r.data.revision,publish_at:r.data.publish_at??null};
      } finally{cmsBusy=false;}
    }

    async function cmsMediaUpload(file,actor){
      if(options.verifiedCmsMediaBackend!==true||!allowCms)return {state:'unavailable'};
      const marker=version;let started=false;try{
        const ext=await cmsImage(file);if(!ext)return {state:'invalid'};const a=await check(cloud);if(marker!==version||a.state!=='authorized'||a.user.id!==actor||!a.keys.has('news.publish'))return {state:'forbidden'};
        const c=await cloud.getClient(),binding=await cloud.captureSessionBinding();if((await cloud.assertSessionBinding(binding))?.id!==actor||marker!==version)return {state:'stale'};
        const key=actor+'/'+crypto.randomUUID()+'.'+ext;
        const r=await cloud.withVerifiedSession(binding,()=>{if(marker!==version)throw Error('stale');started=true;return c.storage.from('ravdic-cms-media').upload(key,file,{contentType:mediaMime[ext],cacheControl:'0',upsert:false})});
        const later=await check(cloud);if(marker!==version||later.state!=='authorized'||later.user.id!==actor||!later.keys.has('news.publish'))return {state:'stale'};
        if(r?.error||r?.data?.path!==key)return {state:'uncertain'};return {state:'ok',key};
      }catch{return {state:started?'uncertain':'unavailable'}}
    }
    async function cmsMediaDownload(key,actor){
      if(options.verifiedCmsMediaBackend!==true||!mediaKey(key))return {state:'invalid'};
      const marker=version;try{const a=await check(cloud);if(marker!==version||a.state!=='authorized'||a.user.id!==actor||!a.keys.has('news.publish'))return {state:'forbidden'};const c=await cloud.getClient(),binding=await cloud.captureSessionBinding();
      if((await cloud.assertSessionBinding(binding))?.id!==actor||marker!==version)return {state:'stale'};
      const r=await c.storage.from('ravdic-cms-media').download(key),later=await check(cloud);
      if(marker!==version||later.state!=='authorized'||later.user.id!==actor||!later.keys.has('news.publish')||(await cloud.assertSessionBinding(binding))?.id!==actor)return {state:'stale'};
      if(r?.error||!r?.data||await cmsImage(r.data)!==key.split('.').at(-1))return {state:'unavailable'};return {state:'ok',blob:r.data};
      }catch{return {state:'unavailable'}}
    }
    const allowSupport=options.verifiedSupportBackend===true;
    const supportStates=['open','in_progress','resolved'];
    let supportBusy=false;
    async function supportRead(status,page,expectedUser){
      if((status!==null&&!supportStates.includes(status))||!Number.isInteger(page)||page<0||page>400)return {state:'invalid'};
      const r=await scopedCall(allowSupport,'support.manage','ravdic_get_support_tickets',{p_status:status,p_limit:25,p_offset:page*25},expectedUser,false);
      if(r.state!=='ok')return r;
      if(!Array.isArray(r.data)||r.data.length>25||r.data.some(x=>!x||!uuid(x.ticket_id)||!supportStates.includes(x.status)||!supportTimestamp(x.updated_at)))return {state:'unavailable'};
      const fields=['ticket_id','user_id','subject','body','status','staff_reply','created_at','updated_at','resolved_at'];
      return {state:'ok',rows:r.data.map(x=>Object.fromEntries(fields.map(k=>[k,x[k]??null]))),hasNext:r.data.length===25};
    }
    function supportTimestamp(value){
      // Keep PostgreSQL fractional seconds intact for CAS; Date.parse is validation only.
      return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/.test(value)&&Number.isFinite(Date.parse(value));
    }
    async function supportUpdate(input,expectedUser){
      if(!input||!uuid(input.ticket_id)||!['open','in_progress'].includes(input.expected_status)||!supportTimestamp(input.expected_updated_at)||!['in_progress','resolved'].includes(input.new_status)||(input.staff_reply!=null&&(typeof input.staff_reply!=='string'||input.staff_reply.length>4000||!input.staff_reply.trim())))return {state:'invalid'};
      if(supportBusy)return {state:'busy'};
      supportBusy=true;
      try{
        const r=await scopedCall(allowSupport,'support.manage','ravdic_update_support_ticket',{p_ticket_id:input.ticket_id,p_expected_status:input.expected_status,p_expected_updated_at:input.expected_updated_at,p_new_status:input.new_status,p_staff_reply:input.staff_reply??null},expectedUser,true);
        if(r.state!=='ok')return r;
        if(typeof r.data!=='boolean')return {state:'uncertain'};
        return {state:'ok',changed:r.data};
      }finally{supportBusy=false;}
    }



    async function supportMessages(ticket,page,actor){
      if(!uuid(ticket)||!Number.isInteger(page)||page<0||page>4000)return {state:'invalid'};
      const r=await scopedCall(options.verifiedSupportMessagesBackend===true,'support.manage','ravdic_get_support_messages',{p_ticket_id:ticket,p_limit:25,p_offset:page*25},actor,false);
      if(r.state!=='ok')return r;
      if(!Array.isArray(r.data)||r.data.length>25||r.data.some(x=>!x||!uuid(x.message_id)||!['user','staff'].includes(x.sender)||typeof x.body!=='string'||x.body.length>4000||!supportTimestamp(x.sent_at)||x.actor_id!==null&&!uuid(x.actor_id)||x.actor_name!==null&&typeof x.actor_name!=='string'))return {state:'unavailable'};
      return {state:'ok',rows:r.data,hasNext:r.data.length===25};
    }
    const allowQuality=options.verifiedSupportQualityBackend===true;
    let qualityTicket=null,qualityVersion=-1,qualityBusy=false;
    async function supportQualityRead(ticket,page,actor){
      qualityTicket=null;qualityVersion=-1;
      if(!uuid(ticket)||!Number.isInteger(page)||page<0||page>4000)return {state:'invalid'};
      const marker=version;
      const r=await scopedCall(allowQuality,'roles.manage','ravdic_admin_support_quality_read',{p_ticket_id:ticket,p_limit:25,p_offset:page*25},actor,false);
      if(r.state!=='ok')return r;
      const x=r.data;
      if(marker!==version||!x||x.ticket_id!==ticket||!supportTimestamp(x.resolved_at)||x.resolver_id!==null&&!uuid(x.resolver_id)||x.resolver_name!==null&&typeof x.resolver_name!=='string'||!Number.isSafeInteger(x.total)||x.total<0||!Array.isArray(x.history)||x.history.length>25||x.history.some(h=>!h||!uuid(h.event_id)||h.actor_id!==null&&!uuid(h.actor_id)||h.actor_name!==null&&typeof h.actor_name!=='string'||!supportTimestamp(h.occurred_at)||!supportStates.includes(h.old_status)||!supportStates.includes(h.new_status)||h.reply!==null&&typeof h.reply!=='string'||h.previous_reply!==null&&typeof h.previous_reply!=='string')||x.evaluation!==null&&(!x.evaluation||!Number.isInteger(x.evaluation.score)||x.evaluation.score<1||x.evaluation.score>5||!supportTimestamp(x.evaluation.reviewed_at)||x.evaluation.note!==null&&typeof x.evaluation.note!=='string'))return {state:'unavailable'};
      if(x.evaluation===null){qualityTicket=ticket;qualityVersion=marker;}
      return {state:'ok',data:x};
    }
    async function supportQualityRate(ticket,score,note,actor){
      if(!allowQuality||qualityBusy||qualityTicket!==ticket||qualityVersion!==version||!uuid(ticket)||!Number.isInteger(score)||score<1||score>5||typeof note!=='string'||note.length>1000)return {state:'invalid'};
      qualityTicket=null;qualityVersion=-1;qualityBusy=true;
      try{const r=await scopedCall(true,'roles.manage','ravdic_admin_support_quality_rate',{p_ticket_id:ticket,p_score:score,p_note:note.trim()||null},actor,true);
      if(r.state!=='ok')return r;return r.data===true?{state:'ok'}:{state:'uncertain'};}finally{qualityBusy=false;}
    }
    const allowRoles=options.verifiedRoleBackend===true;
    const allowProducts=options.verifiedProductBackend===true;
    const allowProductAccess=options.verifiedProductAccessBackend===true;
    const grantTermSafe=options.verifiedGrantTermSafety===true;
    const roleKeys=new Set(Array.isArray(options.roleKeys)?options.roleKeys.filter(k=>typeof k==='string'&&k!=='owner'&&/^[a-z0-9_]{1,60}$/.test(k)):[]);
    const productKeys=new Set(Array.isArray(options.productKeys)?options.productKeys.filter(k=>typeof k==='string'&&/^[a-z0-9_-]{1,80}$/.test(k)):[]);
    const roleActions={assign:['roles.manage','ravdic_assign_role'],revoke:['roles.manage','ravdic_revoke_role'],grant:['products.access_manage','ravdic_grant_product_access'],restrict:['products.access_manage','ravdic_restrict_product_access']};
    let targets=new Map(),targetOwner=null,targetPage=0,targetGeneration=-1,targetSection=null,roleBusy=false;
    const confirmations=new WeakMap();
    function safeRoleRow(row,expectedUser){
      return row&&uuid(row.user_id)&&row.user_id!==expectedUser&&Array.isArray(row.assigned_roles)&&row.assigned_roles.every(k=>typeof k==='string')&&!row.assigned_roles.includes('owner');
    }
    async function roleRead(page,section,expectedUser){
      targets.clear();targetOwner=null;targetGeneration=-1;
      if(!(section==='roles'?allowRoles:allowProducts))return {state:'unavailable'};
      if(!Number.isInteger(page)||page<0||page>199||!['roles','products'].includes(section))return {state:'invalid'};
      const permission=section==='roles'?'roles.manage':'products.access_manage', marker=version;
      const access=await check(cloud);
      if(marker!==version||access.state!=='authorized'||access.user.id!==expectedUser||!access.keys.has(permission)||!access.keys.has('users.read'))return {state:'forbidden'};
      const r=await scopedCall(section==='roles'?allowRoles:allowProducts,'users.read','ravdic_get_users',{p_limit:50,p_offset:page*50},expectedUser,false);
      if(r.state!=='ok')return r;
      if(marker!==version||!Array.isArray(r.data)||r.data.length>50)return {state:'stale'};
      const rows=r.data.filter(row=>safeRoleRow(row,expectedUser)).map(row=>({user_id:row.user_id,display_name:typeof row.display_name==='string'?row.display_name:'',assigned_roles:row.assigned_roles.slice()}));
      targets=new Map(rows.map(row=>[row.user_id,row]));targetOwner=expectedUser;targetPage=page;targetGeneration=marker;targetSection=section;
      return {state:'ok',rows,hasNext:r.data.length===50};
    }
    function prepareRoleAction(input,expectedUser){
      if(targetOwner!==expectedUser||targetGeneration!==version||!input||typeof input.action!=='string'||!Object.hasOwn(roleActions,input.action)||!targets.has(input.user_id))return null;
      const selected=targets.get(input.user_id),action=input.action;
      if(action==='assign'||action==='revoke'){if(!allowRoles||targetSection!=='roles')return null;}else if(!allowProducts||allowProductAccess||targetSection!=='products')return null;
      if(!safeRoleRow(selected,expectedUser))return null;
      const args={p_user_id:input.user_id};
      if(action==='assign'||action==='revoke'){
        const key=input.role_key;
        if(!roleKeys.has(key)||key==='owner'||(action==='revoke'&&(key==='user'||!selected.assigned_roles.includes(key)))||(action==='assign'&&selected.assigned_roles.includes(key)))return null;
        args.p_role_key=key;
      }else{
        if(!productKeys.has(input.product_key))return null;
        if(action==='grant'){
          // Current grant routine can overwrite a finite term with NULL. No verified term-preserving server guard exists.
          if(!grantTermSafe||!['active','early_access'].includes(input.access_status))return null;
          args.p_expires_at=null;
        }else if(!['suspended','revoked'].includes(input.access_status))return null;
        args.p_product_key=input.product_key;args.p_access_status=input.access_status;
      }
      const opaque=Object.freeze(Object.create(null)), [permission,rpc]=roleActions[action];
      confirmations.set(opaque,{expectedUser,marker:version,expires:Date.now()+60000,page:targetPage,args,permission,rpc,roles:selected.assigned_roles.join('\u0000')});
      return opaque;
    }
    async function confirmRoleAction(confirmation,expectedUser){
      if(roleBusy)return {state:'unavailable'};
      const info=confirmations.get(confirmation);if(!info)return {state:'invalid'};
      confirmations.delete(confirmation);
      const allowed=info.permission==='roles.manage'?allowRoles:allowProducts;if(!allowed)return {state:'unavailable'};
      if(info.expectedUser!==expectedUser||info.marker!==version||Date.now()>=info.expires)return {state:'stale'};
      roleBusy=true;
      try{
        const checkList=await scopedCall(allowed,'users.read','ravdic_get_users',{p_limit:50,p_offset:info.page*50},expectedUser,false);
        if(checkList.state!=='ok')return checkList;
        if(info.marker!==version||Date.now()>=info.expires||!Array.isArray(checkList.data))return {state:'stale'};
        const current=checkList.data.find(row=>row?.user_id===info.args.p_user_id);
        if(!safeRoleRow(current,expectedUser)||current.assigned_roles.join('\u0000')!==info.roles)return {state:'conflict'};
        const r=await scopedCall(allowed,info.permission,info.rpc,info.args,expectedUser,true);
        targets.clear();targetOwner=null;
        if(r.state!=='ok')return r;
        if(typeof r.data!=='boolean')return {state:'uncertain'};
        return {state:'ok',changed:r.data};
      }finally{roleBusy=false;}
    }

    let productTarget=null,productRows=new Map(),productGeneration=-1,productBusy=false;
    const productConfirmations=new WeakMap();
    async function productDetails(userId,actor){
      productTarget=null;productRows.clear();productGeneration=-1;
      if(!allowProductAccess||targetSection!=='products'||targetOwner!==actor||targetGeneration!==version||!targets.has(userId))return {state:'unavailable'};
      const marker=version;
      const r=await scopedCall(true,'products.access_manage','ravdic_admin_product_access_details',{p_user_id:userId},actor,false);
      if(r.state!=='ok')return r;
      if(marker!==version||targetOwner!==actor||!Array.isArray(r.data)||r.data.length>productKeys.size||r.data.some(x=>!x||!productKeys.has(x.product_key)||typeof x.product_name!=='string'||typeof x.product_status!=='string'||x.access_status!==null&&!['active','early_access','suspended','revoked'].includes(x.access_status)||x.updated_at!==null&&!supportTimestamp(x.updated_at)||(x.access_status===null)!==(x.updated_at===null)||x.expires_at!==null&&!supportTimestamp(x.expires_at)||x.access_status===null&&x.expires_at!==null))return {state:'unavailable'};
      const fields=['product_key','product_name','product_status','access_status','expires_at','updated_at'];
      const rows=r.data.map(x=>Object.fromEntries(fields.map(k=>[k,x[k]])));
      if(new Set(rows.map(x=>x.product_key)).size!==rows.length)return {state:'unavailable'};
      productTarget=userId;productRows=new Map(rows.map(x=>[x.product_key,x]));productGeneration=version;
      return {state:'ok',rows};
    }
    function prepareProductAction(input,actor){
      if(!allowProductAccess||targetSection!=='products'||targetOwner!==actor||targetGeneration!==version||productGeneration!==version||!input||productTarget!==input.user_id||!targets.has(input.user_id))return null;
      const row=productRows.get(input.product_key),action=input.action;
      if(!row||!['grant_until','grant_permanent','restrict'].includes(action))return null;
      let expiry=null;
      if(action==='restrict'){
        if(!row.access_status||!['suspended','revoked'].includes(input.access_status)||row.access_status==='revoked'&&input.access_status==='suspended'||input.expires_at!=null)return null;
      }else{
        if(row.product_status==='archived'||!['active','early_access'].includes(input.access_status))return null;
        if(action==='grant_until'){if(!supportTimestamp(input.expires_at)||Date.parse(input.expires_at)<=Date.now())return null;expiry=input.expires_at;}
        else if(input.expires_at!=null)return null;
      }
      const handle=Object.freeze(Object.create(null)),args={p_user_id:input.user_id,p_product_key:input.product_key,p_action:action,p_expected_updated_at:row.updated_at,p_access_status:input.access_status,p_expires_at:expiry};
      productConfirmations.set(handle,{actor,marker:version,expires:Date.now()+60000,args});return handle;
    }
    async function confirmProductAction(handle,actor){
      if(!allowProductAccess||productBusy)return {state:'unavailable'};
      const info=productConfirmations.get(handle);if(!info)return {state:'invalid'};productConfirmations.delete(handle);
      if(info.actor!==actor||info.marker!==version||Date.now()>=info.expires||productTarget!==info.args.p_user_id)return {state:'stale'};
      productBusy=true;try{
        const r=await scopedCall(true,'products.access_manage','ravdic_admin_product_access_change',info.args,actor,true);
        productTarget=null;productRows.clear();productGeneration=-1;
        if(r.state!=='ok')return r;if(typeof r.data!=='boolean')return {state:'uncertain'};
        return {state:'ok',changed:r.data};
      }finally{productBusy=false}
    }

    const allowBonus=options.verifiedBonusBackend===true;
    let bonusTargetsMap=new Map(),bonusActor=null,bonusMarker=-1,bonusTarget=null,bonusRows=new Map(),bonusBusy=false;
    const bonusConfirmations=new WeakMap();
    const bonusAmount=value=>typeof value==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(value)&&BigInt(value)<=9223372036854775807n;
    async function bonusTargets(page,actor){
      bonusTargetsMap.clear();bonusActor=null;bonusTarget=null;bonusRows.clear();bonusMarker=-1;
      if(!allowBonus||!Number.isInteger(page)||page<0||page>199)return {state:'unavailable'};
      const marker=version,auth=await check(cloud);
      if(marker!==version||auth.state!=='authorized'||auth.user.id!==actor||!auth.keys.has('finance.adjustments_manage')||!auth.keys.has('finance.wallets_read')||!auth.keys.has('users.read'))return {state:'forbidden'};
      const r=await scopedCall(true,'users.read','ravdic_get_users',{p_limit:50,p_offset:page*50},actor,false);
      if(r.state!=='ok')return r;
      if(marker!==version||!Array.isArray(r.data)||r.data.length>50)return {state:'stale'};
      const rows=r.data.filter(row=>safeRoleRow(row,actor)).map(row=>({user_id:row.user_id,display_name:typeof row.display_name==='string'?row.display_name:'',email:typeof row.email==='string'?row.email:''}));
      bonusTargetsMap=new Map(rows.map(row=>[row.user_id,row]));bonusActor=actor;bonusMarker=marker;
      return {state:'ok',rows,hasNext:r.data.length===50};
    }
    async function bonusDetails(user,actor){
      bonusTarget=null;bonusRows.clear();
      if(!allowBonus||bonusActor!==actor||bonusMarker!==version||!bonusTargetsMap.has(user))return {state:'invalid'};
      const marker=version;
      const r=await scopedCall(true,'finance.wallets_read','ravdic_admin_bonus_read',{p_user:user},actor,false);
      if(r.state!=='ok')return r;
      if(marker!==version||!Array.isArray(r.data)||r.data.length>100||r.data.some(x=>!x||typeof x.currency_code!=='string'||!/^[A-Z]{3}$/.test(x.currency_code)||!Number.isInteger(x.minor_units)||x.minor_units<0||x.minor_units>4||!['bonus_minor','bonus_reserved_minor','cash_minor','cash_reserved_minor'].every(k=>bonusAmount(x[k]))))return {state:'unavailable'};
      if(new Set(r.data.map(x=>x.currency_code)).size!==r.data.length)return {state:'unavailable'};
      bonusTarget=user;bonusRows=new Map(r.data.map(row=>[row.currency_code,row]));return {state:'ok',rows:r.data};
    }
    function prepareBonus(input,actor){
      if(!allowBonus||bonusActor!==actor||bonusMarker!==version||!input||input.user_id!==bonusTarget||!bonusTargetsMap.has(input.user_id))return null;
      const currency=bonusRows.get(input.currency_code);
      if(!currency||!bonusAmount(input.amount_minor)||input.amount_minor==='0'||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500||!uuid(input.request_id))return null;
      const handle=Object.freeze(Object.create(null)),args={p_user:input.user_id,p_currency:input.currency_code,p_amount_minor:input.amount_minor,p_request:input.request_id,p_reason:input.reason.trim()};
      bonusConfirmations.set(handle,{actor,marker:version,expires:Date.now()+60000,args});return handle;
    }
    async function confirmBonus(handle,actor){
      if(!allowBonus||bonusBusy)return {state:'unavailable'};
      const info=bonusConfirmations.get(handle);if(!info)return {state:'invalid'};bonusConfirmations.delete(handle);
      if(info.actor!==actor||info.marker!==version||Date.now()>=info.expires||bonusTarget!==info.args.p_user)return {state:'stale'};
      bonusBusy=true;try{
        const r=await scopedCall(true,'finance.adjustments_manage','ravdic_admin_bonus_grant',info.args,actor,true);
        bonusTarget=null;bonusRows.clear();
        if(r.state!=='ok')return r;
        const x=r.data;
        if(!x||!uuid(x.adjustment_id)||x.currency_code!==info.args.p_currency||x.amount_minor!==info.args.p_amount_minor||!bonusAmount(x.bonus_after_minor)||typeof x.already_applied!=='boolean')return {state:'uncertain'};
        return {state:'ok',receipt:x};
      }finally{bonusBusy=false}
    }


    async function notificationOverview(actor){
      const r=await scopedCall(options.verifiedNotificationsBackend===true,'audit.read','ravdic_admin_notification_overview',{},actor,false);
      if(r.state!=='ok')return r;
      const kinds=['support_reply','support_resolved','bonus_grant','product_access','admin_message','user_dialogue_reply'],number=x=>typeof x==='string'&&/^(0|[1-9][0-9]*)$/.test(x);
      if(!Array.isArray(r.data)||![4,6].includes(r.data.length)||new Set(r.data.map(x=>x?.kind)).size!==r.data.length||r.data.some(x=>!x||!kinds.includes(x.kind)||!number(x.total)||!number(x.unread)))return {state:'unavailable'};
      return {state:'ok',rows:r.data};
    }


    const financeKinds=['wallets','ledger','payments','refunds','holds','debts','restrictions'];
    const financeInt=v=>typeof v==='string'&&/^-?(0|[1-9][0-9]*)$/.test(v);
    const financePositive=v=>financeInt(v)&&!v.startsWith('-');
    const currencyFormat=x=>x&&typeof x.currency_code==='string'&&/^[A-Z]{3}$/.test(x.currency_code)&&Number.isInteger(x.minor_units)&&x.minor_units>=0&&x.minor_units<=4;
    async function financeSnapshot(actor){
      const r=await scopedCall(options.verifiedFinanceReadBackend===true,'finance.reports_read','ravdic_admin_finance_snapshot',{},actor,false);
      if(r.state!=='ok')return r;
      const x=r.data,keys=['wallets','ledger','payments','refunds','active_holds','outstanding_debts','active_restrictions','deposit_currencies','spend_currencies','enabled_providers'];
      if(!x||!supportTimestamp(x.as_of)||!x.counts||!keys.every(k=>financePositive(x.counts[k]))||!x.checks||typeof x.checks!=='object'||Array.isArray(x.checks)||Object.keys(x.checks).length===0||Object.keys(x.checks).length>100||Object.entries(x.checks).some(([k,v])=>!/^[a-z_]+$/.test(k)||!financePositive(v))||!Array.isArray(x.currencies)||x.currencies.length>100||x.currencies.some(c=>!currencyFormat(c)||!['cash_minor','bonus_minor','cash_reserved_minor','bonus_reserved_minor'].every(k=>financePositive(c[k]))))return {state:'unavailable'};
      return {state:'ok',data:x};
    }
    async function financeRows(kind,page,actor){
      if(!financeKinds.includes(kind)||!Number.isInteger(page)||page<0||page>2000)return {state:'invalid'};
      const r=await scopedCall(options.verifiedFinanceReadBackend===true,'finance.reports_read','ravdic_admin_finance_rows',{p_kind:kind,p_limit:50,p_offset:page*50},actor,false);
      if(r.state!=='ok')return r;
      if(!Array.isArray(r.data)||r.data.length>50||r.data.some(x=>!currencyFormat(x)||typeof x.record_id!=='string'||x.record_id.length>100||!uuid(x.user_id)||typeof x.state!=='string'||!supportTimestamp(x.occurred_at)||!['amount_minor','secondary_minor','third_minor'].every(k=>x[k]===null||financeInt(x[k]))))return {state:'unavailable'};
      return {state:'ok',rows:r.data,hasNext:r.data.length===50};
    }


    const catalogStatuses=['planned','development','alpha','beta','released','maintenance','archived'];
    const catalogKeys=new Set(['ai_studio','evo_robotics','evoai','ravdic_games','ravdic_labs','ravdic_account']);
    let catalogRows=new Map(),catalogActor=null,catalogMarker=-1,catalogBusy=false;
    const catalogConfirmations=new WeakMap();
    async function catalogRead(actor){
      catalogRows.clear();catalogActor=null;catalogMarker=-1;
      const marker=version,r=await scopedCall(options.verifiedCatalogBackend===true,'products.manage','ravdic_admin_catalog_read',{},actor,false);
      if(r.state!=='ok')return r;
      if(marker!==version||!Array.isArray(r.data)||r.data.length>6||new Set(r.data.map(x=>x?.product_key)).size!==r.data.length||r.data.some(x=>!x||!catalogKeys.has(x.product_key)||typeof x.name!=='string'||typeof x.description_ru!=='string'||typeof x.description_en!=='string'||!catalogStatuses.includes(x.status)||typeof x.is_public!=='boolean'||x.editable!==(x.product_key!=='ravdic_account')))return {state:'unavailable'};
      catalogRows=new Map(r.data.map(x=>[x.product_key,x]));catalogActor=actor;catalogMarker=marker;return {state:'ok',rows:r.data};
    }
    function prepareCatalog(input,actor){
      if(options.verifiedCatalogBackend!==true||catalogActor!==actor||catalogMarker!==version||!input)return null;
      const old=catalogRows.get(input.product_key);
      if(!old?.editable||!plain(input.name,100)||typeof input.description_ru!=='string'||input.description_ru.length>2000||/[<>]/.test(input.description_ru)||typeof input.description_en!=='string'||input.description_en.length>2000||/[<>]/.test(input.description_en)||!catalogStatuses.includes(input.status)||typeof input.is_public!=='boolean')return null;
      const expected=Object.fromEntries(['name','description_ru','description_en','status','is_public'].map(k=>[k,old[k]]));
      const args={p_key:old.product_key,p_expected:expected,p_name:input.name.trim(),p_description_ru:input.description_ru,p_description_en:input.description_en,p_status:input.status,p_is_public:input.is_public};
      if(expected.name===args.p_name&&expected.description_ru===args.p_description_ru&&expected.description_en===args.p_description_en&&expected.status===args.p_status&&expected.is_public===args.p_is_public)return null;
      const handle=Object.freeze(Object.create(null));catalogConfirmations.set(handle,{actor,marker:version,expires:Date.now()+60000,args});return handle;
    }
    async function confirmCatalog(handle,actor){
      if(options.verifiedCatalogBackend!==true||catalogBusy)return {state:'unavailable'};
      const info=catalogConfirmations.get(handle);if(!info)return {state:'invalid'};catalogConfirmations.delete(handle);
      if(info.actor!==actor||info.marker!==version||Date.now()>=info.expires)return {state:'stale'};
      catalogBusy=true;try{const r=await scopedCall(true,'products.manage','ravdic_admin_catalog_change',info.args,actor,true);catalogRows.clear();catalogActor=null;catalogMarker=-1;if(r.state!=='ok')return r;return typeof r.data==='boolean'?{state:'ok',changed:r.data}:{state:'uncertain'};}finally{catalogBusy=false}
    }


    // AI catalogue preview: disabled until exact server RPC/ACL rollout is approved.
    // Model metadata does not authorize actual generation or pricing.
    const aiStates=new Set(['draft','disabled','configured','archived']);
    const aiFamilies=new Set(['openai','deepseek','gemini','grok','other']);
    const aiCategories=new Set(['text','image','video','audio','research','search']);
    const aiId=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{1,79}$/.test(v);
    const aiRoute=v=>typeof v==='string'&&/^[a-z][a-z0-9.-]{1,99}$/.test(v);
    const aiDesc=v=>typeof v==='string'&&v.length<=2000&&!/[<>]/.test(v);
    const aiLimit=v=>v===null||Number.isSafeInteger(v)&&v>0;
    const aiOrder=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000;
    const aiKey=(product,id)=>product+':'+id;
    const aiRowFields=['name','descriptionRu','descriptionEn','routeKey','sortOrder','state','mobileEnabled','webEnabled','billingServiceId','revision','id','product','family','category','contextTokens','maxOutputTokens','billingBindingValid'];
    const aiRouteFields=['routeKey','id','product','family','category'];
    const exactFields=(x,fields)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
    const validChoice=x=>exactFields(x,aiRouteFields)&&x.product==='ai_studio'&&aiId(x.id)&&aiRoute(x.routeKey)&&aiFamilies.has(x.family)&&aiCategories.has(x.category);
    const validAiRow=x=>exactFields(x,aiRowFields)&&x.product==='ai_studio'&&aiId(x.id)&&aiRoute(x.routeKey)&&aiFamilies.has(x.family)&&aiCategories.has(x.category)&&plain(x.name,100)&&aiDesc(x.descriptionRu)&&aiDesc(x.descriptionEn)&&aiOrder(x.sortOrder)&&aiStates.has(x.state)&&typeof x.mobileEnabled==='boolean'&&typeof x.webEnabled==='boolean'&&(x.state==='configured'?(x.mobileEnabled||x.webEnabled)&&uuid(x.billingServiceId):!x.mobileEnabled&&!x.webEnabled)&&(x.billingServiceId===null||uuid(x.billingServiceId))&&Number.isSafeInteger(x.revision)&&x.revision>0&&aiLimit(x.contextTokens)&&aiLimit(x.maxOutputTokens)&&typeof x.billingBindingValid==='boolean';
    let aiRows=new Map(),aiRoutes=new Map(),aiActor=null,aiMarker=-1,aiEpoch=0,aiBusy=false;
    const aiConfirmations=new WeakMap();
    function clearAiCatalog(){aiRows.clear();aiRoutes.clear();aiActor=null;aiMarker=-1;aiEpoch++;}
    async function aiCatalogRead(actor){
      if(options.verifiedAiCatalogBackend!==true)return {state:'unavailable'};
      if(aiBusy)return {state:'busy'};
      clearAiCatalog();const marker=version,epoch=aiEpoch;
      const r=await scopedCall(true,'ai_catalog.read','ravdic_ai_catalog_admin_read',{},actor,false);
      if(r.state!=='ok')return r;
      const data=r.data;
      if(marker!==version||epoch!==aiEpoch)return {state:'stale'};
      if(!exactFields(data,['catalogVersion','runtimeEnabled','models','routeChoices'])||data.catalogVersion!==1||data.runtimeEnabled!==false||!Array.isArray(data.models)||!Array.isArray(data.routeChoices)||data.models.length>500||data.routeChoices.length>1000||data.models.some(x=>!validAiRow(x))||data.routeChoices.some(x=>!validChoice(x)))return {state:'unavailable'};
      const rows=new Map(data.models.map(x=>[aiKey(x.product,x.id),Object.freeze({...x})])),routes=new Map(data.routeChoices.map(x=>[x.routeKey,Object.freeze({...x})]));
      if(rows.size!==data.models.length||routes.size!==data.routeChoices.length||[...rows.values()].some(x=>{const r=routes.get(x.routeKey);return !r||r.id!==x.id||r.product!==x.product||r.family!==x.family||r.category!==x.category;}))return {state:'unavailable'};
      aiRows=rows;aiRoutes=routes;aiActor=actor;aiMarker=marker;
      return {state:'ok',data:{catalogVersion:1,runtimeEnabled:false,models:[...rows.values()],routeChoices:[...routes.values()]}};
    }
    function prepareAiCatalog(input,actor){
      if(options.verifiedAiCatalogBackend!==true||aiBusy||aiActor!==actor||aiMarker!==version||!input)return null;
      const choice=aiRoutes.get(input.routeKey);if(!choice)return null;
      let name,args,permission='ai_catalog.manage',expectedId;
      if(input.action==='create'){
        expectedId=choice.id;if(aiRows.has(aiKey(choice.product,choice.id)))return null;
        name='ravdic_ai_catalog_admin_create';args={p_route:choice.routeKey};
      }else if(input.action==='update'){
        const old=aiRows.get(aiKey(input.product,input.id));
        if(!old||choice.id!==old.id||choice.product!==old.product||!plain(input.name,100)||!aiDesc(input.descriptionRu)||!aiDesc(input.descriptionEn)||!aiOrder(input.sortOrder)||!aiStates.has(input.state)||typeof input.mobileEnabled!=='boolean'||typeof input.webEnabled!=='boolean'||(input.state!=='configured'&&(input.mobileEnabled||input.webEnabled))||(input.state==='configured'&&(!(input.mobileEnabled||input.webEnabled)||!old.billingBindingValid||!old.billingServiceId))||(choice.routeKey!==old.routeKey&&(input.state!=='disabled'||input.mobileEnabled||input.webEnabled)))return null;
        name='ravdic_ai_catalog_admin_update';args={p_product:old.product,p_model:old.id,p_expected_revision:old.revision,p_route:choice.routeKey,p_name:input.name.trim(),p_description_ru:input.descriptionRu,p_description_en:input.descriptionEn,p_order:input.sortOrder,p_state:input.state,p_mobile:input.mobileEnabled,p_web:input.webEnabled};
        if(old.routeKey===args.p_route&&old.name===args.p_name&&old.descriptionRu===args.p_description_ru&&old.descriptionEn===args.p_description_en&&old.sortOrder===args.p_order&&old.state===args.p_state&&old.mobileEnabled===args.p_mobile&&old.webEnabled===args.p_web)return null;
      }else return null;
      const handle=Object.freeze(Object.create(null));aiConfirmations.set(handle,{actor,marker:version,epoch:aiEpoch,expires:Date.now()+60000,name,args:Object.freeze(args),permission,expectedId});
      return handle;
    }
    async function confirmAiCatalog(handle,actor){
      if(options.verifiedAiCatalogBackend!==true||aiBusy)return {state:'unavailable'};
      const info=aiConfirmations.get(handle);if(!info)return {state:'invalid'};aiConfirmations.delete(handle);
      if(info.actor!==actor||info.marker!==version||info.epoch!==aiEpoch||Date.now()>=info.expires)return {state:'stale'};
      aiBusy=true;
      try{
        const access=await check(cloud);
        if(info.marker!==version||info.epoch!==aiEpoch||access.state!=='authorized'||access.user.id!==actor||!access.keys.has('ai_catalog.read')||!access.keys.has(info.permission))return {state:'forbidden'};
        const r=await scopedCall(true,info.permission,info.name,info.args,actor,true);
        if(r.state!=='ok')return r;
        if(info.name==='ravdic_ai_catalog_admin_create')return r.data===info.expectedId?{state:'ok',changed:true}:{state:'uncertain'};
        return typeof r.data==='boolean'?{state:'ok',changed:r.data}:{state:'uncertain'};
      }finally{clearAiCatalog();aiBusy=false;}
    }


    // Public tariff evidence only, never changes a price or dispatch state.
    const pricePermissions=['finance.pricing_manage','ai_catalog.read'];
    const priceUnits=new Set(['input_token','output_token']);
    const priceStates=new Set(['needs_sources','conflict','variant_unconfirmed','stale_observation','matching_public_unverified']);
    const priceVariant=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(v);
    const priceCost=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,6})?$/.test(v);
    const priceInt=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v);
    const priceDelta=v=>typeof v==='string'&&/^(0|-?[1-9][0-9]{0,18})$/.test(v);
    const priceUrl=(kind,v)=>typeof v==='string'&&(kind==='public_index'?v==='https://gen-api.ru/pricing':kind==='model_card'&&/^https:\/\/gen-api\.ru\/model\/[A-Za-z0-9._-]{1,200}$/.test(v));
    const priceFields=['source','variant','recordedAt','costCalculation','proposedSaleCalculation','previousCostCalculation','deltaCalculation'];
    const priceRecord=(kind,x)=>x===null||exactFields(x,priceFields)&&priceUrl(kind,x.source)&&priceVariant(x.variant)&&supportTimestamp(x.recordedAt)&&priceInt(x.costCalculation)&&priceInt(x.proposedSaleCalculation)&&BigInt(x.proposedSaleCalculation)===BigInt(x.costCalculation)+5000n&&(x.previousCostCalculation===null?x.deltaCalculation===null:priceInt(x.previousCostCalculation)&&priceDelta(x.deltaCalculation)&&BigInt(x.deltaCalculation)===BigInt(x.costCalculation)-BigInt(x.previousCostCalculation));
    const priceSummaryFields=['status','publishable','runtimeEnabled','routeKey','unit','currency','quantityPerRate','publicIndex','modelCard'];
    let priceEpoch=0,priceRead=null,priceBusy=false;
    const priceConfirmations=new WeakMap();
    const pricingAllowed=()=>options.verifiedAiPricingEvidenceBackend===true&&options.verifiedAiCatalogBackend===true;
    const validPriceSelection=(route,unit,actor)=>pricingAllowed()&&aiActor===actor&&aiMarker===version&&priceUnits.has(unit)&&aiRoutes.get(route)?.category==='text'&&route.endsWith('.genapi-v1');
    function clearPriceEvidence(){priceEpoch++;priceRead=null;}
    async function aiPriceEvidenceRead(route,unit,actor){
      if(!pricingAllowed())return {state:'unavailable'};
      if(priceBusy)return {state:'busy'};
      clearPriceEvidence();
      if(!validPriceSelection(route,unit,actor))return {state:'invalid'};
      const marker=version,epoch=priceEpoch,catalogEpoch=aiEpoch;
      const r=await scopedCall(true,pricePermissions,'ravdic_ai_price_evidence_summary',{p_route:route,p_unit:unit},actor,false);
      if(r.state!=='ok')return r;
      if(marker!==version||epoch!==priceEpoch||catalogEpoch!==aiEpoch)return {state:'stale'};
      const x=r.data;
      if(!exactFields(x,priceSummaryFields)||!priceStates.has(x.status)||x.publishable!==false||x.runtimeEnabled!==false||x.routeKey!==route||x.unit!==unit||x.currency!=='RUB'||x.quantityPerRate!==1000||!priceRecord('public_index',x.publicIndex)||!priceRecord('model_card',x.modelCard)||((x.publicIndex===null||x.modelCard===null)!==(x.status==='needs_sources'))||(x.publicIndex&&x.modelCard&&((x.publicIndex.costCalculation!==x.modelCard.costCalculation)!==(x.status==='conflict'))))return {state:'unavailable'};
      priceRead={route,unit,actor,marker,epoch,catalogEpoch};
      return {state:'ok',data:x};
    }
    function prepareAiPriceEvidence(input,actor){
      if(!input||priceBusy||!priceRead||priceRead.actor!==actor||priceRead.marker!==version||priceRead.epoch!==priceEpoch||priceRead.catalogEpoch!==aiEpoch||!validPriceSelection(input.route,input.unit,actor)||input.route!==priceRead.route||input.unit!==priceRead.unit||!uuid(input.observation)||!priceUrl(input.kind,input.url)||!priceVariant(input.variant)||!priceCost(input.cost))return null;
      const args=Object.freeze({p_observation:input.observation,p_route:input.route,p_unit:input.unit,p_kind:input.kind,p_url:input.url,p_variant:input.variant,p_cost:input.cost});
      const handle=Object.freeze(Object.create(null));priceConfirmations.set(handle,{actor,marker:version,epoch:priceEpoch,catalogEpoch:aiEpoch,expires:Date.now()+60000,args});return handle;
    }
    async function confirmAiPriceEvidence(handle,actor){
      if(!pricingAllowed()||priceBusy)return {state:'unavailable'};
      const info=priceConfirmations.get(handle);if(!info)return {state:'invalid'};priceConfirmations.delete(handle);
      if(info.actor!==actor||info.marker!==version||info.epoch!==priceEpoch||info.catalogEpoch!==aiEpoch||Date.now()>=info.expires)return {state:'stale'};
      priceBusy=true;
      try{
        const r=await scopedCall(true,pricePermissions,'ravdic_ai_record_price_evidence',info.args,actor,true);
        return r.state==='ok'?(typeof r.data==='boolean'?{state:'ok',changed:r.data}:{state:'uncertain'}):r;
      }finally{clearPriceEvidence();priceBusy=false;}
    }



    // Verified account tariff proposals, never a publication route.
    const proposalAllowed=()=>options.verifiedAiPriceProposalBackend===true&&options.verifiedAiCatalogBackend===true;
    const proposalUnit=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,79}$/.test(v);
    const proposalDigest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
    const proposalQty=v=>Number.isSafeInteger(v)&&v>0&&v<=1000000000&&1000000000%v===0;
    const proposalMoney=v=>priceInt(v)&&BigInt(v)<=9223372036854775807n;
    const proposalBase=x=>x===null||exactFields(x,['priceId','version','quantityPerRate','costCalculation','markupCalculation','effectiveFrom'])&&uuid(x.priceId)&&Number.isSafeInteger(x.version)&&x.version>0&&proposalQty(x.quantityPerRate)&&proposalMoney(x.costCalculation)&&proposalMoney(x.markupCalculation)&&supportTimestamp(x.effectiveFrom);
    const proofRow=x=>exactFields(x,['proofId','unit','quantityPerRate','costCalculation','verifiedAt','verifiedUntil','fresh','previousPrice'])&&uuid(x.proofId)&&proposalUnit(x.unit)&&proposalQty(x.quantityPerRate)&&proposalMoney(x.costCalculation)&&supportTimestamp(x.verifiedAt)&&supportTimestamp(x.verifiedUntil)&&Date.parse(x.verifiedUntil)>Date.parse(x.verifiedAt)&&typeof x.fresh==='boolean'&&proposalBase(x.previousPrice);
    const proposalFields=['proposalId','product','modelId','revision','routeKey','serviceId','proofId','unit','currency','previousPrice','quantityPerRate','costCalculation','markupCalculation','saleCalculation','markupKind','overrideReason','effectiveFrom','createdBy','createdAt','state','digest'];
    const proposalRow=(x,list=false)=>exactFields(x,[...proposalFields,...(list?['fresh','approvedAt','publishedPriceId']:['publicationEnabled'])])&&uuid(x.proposalId)&&x.product==='ai_studio'&&aiId(x.modelId)&&Number.isSafeInteger(x.revision)&&x.revision>0&&aiRoute(x.routeKey)&&uuid(x.serviceId)&&uuid(x.proofId)&&proposalUnit(x.unit)&&x.currency==='RUB'&&proposalBase(x.previousPrice)&&proposalQty(x.quantityPerRate)&&proposalMoney(x.costCalculation)&&proposalMoney(x.markupCalculation)&&typeof x.saleCalculation==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x.saleCalculation)&&BigInt(x.saleCalculation)===BigInt(x.costCalculation)+BigInt(x.markupCalculation)&&['token_default','non_token_default','explicit_override'].includes(x.markupKind)&&(x.markupKind==='explicit_override'?plain(x.overrideReason,500):x.overrideReason===null)&&(x.markupKind!=='token_default'||x.quantityPerRate===1000&&x.markupCalculation==='5000')&&(x.markupKind!=='non_token_default'||BigInt(x.markupCalculation)*20n===BigInt(x.costCalculation))&&supportTimestamp(x.effectiveFrom)&&uuid(x.createdBy)&&supportTimestamp(x.createdAt)&&['proposed','approved','rejected','published'].includes(x.state)&&proposalDigest(x.digest)&&(list?typeof x.fresh==='boolean'&&(x.approvedAt===null||supportTimestamp(x.approvedAt))&&(x.publishedPriceId===null||uuid(x.publishedPriceId)):(x.publicationEnabled===false));
    let proposalEpoch=0,proofRead=null,proposalList=null,proposalBusy=false;
    const proposalConfirmations=new WeakMap();
    function clearProposal(){proposalEpoch++;proofRead=null;proposalList=null;}
    function proposalScope(actor){return proposalAllowed()&&aiActor===actor&&aiMarker===version;}
    async function aiPriceProofsRead(product,model,actor){
      if(!proposalScope(actor)||proposalBusy)return {state:'unavailable'};
      clearProposal();const row=aiRows.get(aiKey(product,model));if(!row)return {state:'invalid'};
      const marker=version,epoch=proposalEpoch,catalogEpoch=aiEpoch;
      const r=await scopedCall(true,pricePermissions,'ravdic_ai_price_proofs_read_v1',{p_product:product,p_model:model},actor,false);
      if(r.state!=='ok')return r;if(marker!==version||epoch!==proposalEpoch||catalogEpoch!==aiEpoch)return {state:'stale'};
      const x=r.data;
      if(exactFields(x,['state','rows'])&&['disabled','unavailable','binding_required'].includes(x.state)&&Array.isArray(x.rows)&&x.rows.length===0)return {state:'ok',data:x};
      if(!exactFields(x,['state','product','modelId','revision','routeKey','rows'])||x.state!=='ok'||x.product!==product||x.modelId!==model||x.revision!==row.revision||x.routeKey!==row.routeKey||!Array.isArray(x.rows)||x.rows.length>20||x.rows.some(v=>!proofRow(v))||new Set(x.rows.map(v=>v.proofId)).size!==x.rows.length||new Set(x.rows.map(v=>v.unit)).size!==x.rows.length)return {state:'unavailable'};
      proofRead={actor,marker,epoch,catalogEpoch,product,model,revision:row.revision,rows:new Map(x.rows.map(v=>[v.proofId,Object.freeze({...v})]))};
      return {state:'ok',data:x};
    }
    async function aiPriceProposalsRead(actor){
      if(!proposalScope(actor)||proposalBusy)return {state:'unavailable'};
      const marker=version,epoch=proposalEpoch,catalogEpoch=aiEpoch;
      const r=await scopedCall(true,pricePermissions,'ravdic_ai_price_proposals_read_v1',{p_limit:50},actor,false);
      if(r.state!=='ok')return r;if(marker!==version||epoch!==proposalEpoch||catalogEpoch!==aiEpoch)return {state:'stale'};
      const x=r.data;
      if(!exactFields(x,['version','reviewEnabled','publicationEnabled','canApprove','rows'])||x.version!==1||typeof x.reviewEnabled!=='boolean'||x.publicationEnabled!==false||typeof x.canApprove!=='boolean'||!Array.isArray(x.rows)||x.rows.length>50||!x.reviewEnabled&&(x.rows.length||x.canApprove)||x.rows.some(v=>!proposalRow(v,true))||new Set(x.rows.map(v=>v.proposalId)).size!==x.rows.length)return {state:'unavailable'};
      proposalList={actor,marker,epoch,catalogEpoch,canApprove:x.canApprove,rows:new Map(x.rows.map(v=>[v.proposalId,Object.freeze({...v})]))};
      return {state:'ok',data:x};
    }
    function prepareAiPriceProposal(input,actor){
      if(!proposalScope(actor)||proposalBusy||!proofRead||proofRead.actor!==actor||proofRead.marker!==version||proofRead.epoch!==proposalEpoch||proofRead.catalogEpoch!==aiEpoch||!input||!uuid(input.proposalId)||!supportTimestamp(input.effectiveFrom))return null;
      const proof=proofRead.rows.get(input.proofId),time=Date.parse(input.effectiveFrom);if(!proof?.fresh||time<=Date.now()||time>Date.now()+90*86400000||input.override!==null&&!proposalMoney(input.override)||input.override!==null&&!plain(input.reason,500)||input.override===null&&input.reason!==null)return null;
      const args=Object.freeze({p_proposal:input.proposalId,p_product:proofRead.product,p_model:proofRead.model,p_revision:proofRead.revision,p_proof:proof.proofId,p_effective:input.effectiveFrom,p_override:input.override,p_reason:input.reason});
      const handle=Object.freeze(Object.create(null));proposalConfirmations.set(handle,{actor,marker:version,epoch:proposalEpoch,catalogEpoch:aiEpoch,expires:Date.now()+60000,name:'ravdic_ai_price_propose_v1',args});return handle;
    }
    function prepareAiPriceDecision(proposalId,decision,actor){
      if(!proposalScope(actor)||proposalBusy||!proposalList?.canApprove||proposalList.actor!==actor||proposalList.marker!==version||proposalList.epoch!==proposalEpoch||proposalList.catalogEpoch!==aiEpoch||!['approve','reject'].includes(decision))return null;
      const p=proposalList.rows.get(proposalId);if(!p||p.state!=='proposed'||decision==='approve'&&!p.fresh)return null;
      const args=Object.freeze({p_proposal:p.proposalId,p_digest:p.digest,p_decision:decision,p_confirmed:true});
      const handle=Object.freeze(Object.create(null));proposalConfirmations.set(handle,{actor,marker:version,epoch:proposalEpoch,catalogEpoch:aiEpoch,expires:Date.now()+60000,name:'ravdic_ai_price_decide_v1',args});return handle;
    }
    async function confirmAiPriceProposal(handle,actor){
      if(!proposalAllowed()||proposalBusy)return {state:'unavailable'};
      const info=proposalConfirmations.get(handle);if(!info)return {state:'invalid'};proposalConfirmations.delete(handle);
      if(info.actor!==actor||info.marker!==version||info.epoch!==proposalEpoch||info.catalogEpoch!==aiEpoch||Date.now()>=info.expires)return {state:'stale'};
      proposalBusy=true;
      try{const r=await scopedCall(true,pricePermissions,info.name,info.args,actor,true);if(r.state!=='ok')return r;
        if(info.name==='ravdic_ai_price_propose_v1')return proposalRow(r.data)&&r.data.proposalId===info.args.p_proposal&&r.data.proofId===info.args.p_proof&&r.data.modelId===info.args.p_model&&r.data.revision===info.args.p_revision&&Date.parse(r.data.effectiveFrom)===Date.parse(info.args.p_effective)?{state:'ok',data:r.data}:{state:'uncertain'};
        return exactFields(r.data,['state','publicationEnabled'])&&r.data.publicationEnabled===false&&['approved','rejected'].includes(r.data.state)?{state:'ok',data:r.data}:{state:'uncertain'};
      }finally{clearProposal();proposalBusy=false;}
    }


    const mediaModeAllowed=()=>options.verifiedAiMediaCatalogBackend===true&&options.verifiedAiCatalogBackend===true;
    const modeId=v=>typeof v==='string'&&/^[a-z][a-z0-9._-]{1,119}$/.test(v);
    function validContract(v,depth=0){if(depth>3)return false;if(typeof v==='boolean'||v===null)return true;if(typeof v==='string')return v.length<=120&&!/[<>]/.test(v);if(typeof v==='number')return Number.isSafeInteger(v)&&v>=0&&v<=1000000000;if(Array.isArray(v))return v.length<=30&&v.every(x=>validContract(x,depth+1));return v&&typeof v==='object'&&Object.keys(v).length<=20&&Object.entries(v).every(([k,x])=>/^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(k)&&validContract(x,depth+1));}
    const mediaFields=['modeKey','name','sortOrder','state','mobileEnabled','webEnabled','billingServiceId','revision','modelId','category','provider','providerSlug','variant','sourceState','billingIdentity','requiredUnits','contract','bindingValid','priceProofValid'];
    const validMode=x=>exactFields(x,mediaFields)&&modeId(x.modeKey)&&aiId(x.modelId)&&['image','video','audio','research','search'].includes(x.category)&&plain(x.name,100)&&aiOrder(x.sortOrder)&&aiStates.has(x.state)&&typeof x.mobileEnabled==='boolean'&&typeof x.webEnabled==='boolean'&&(x.state==='configured'?uuid(x.billingServiceId)&&(x.mobileEnabled||x.webEnabled):!x.mobileEnabled&&!x.webEnabled)&&(x.billingServiceId===null||uuid(x.billingServiceId))&&Number.isSafeInteger(x.revision)&&x.revision>0&&plain(x.provider,80)&&plain(x.providerSlug,120)&&plain(x.variant,120)&&['pipeline_tested','metadata_only','unverified','provider_unavailable','voice_unverified','account_unit_unverified'].includes(x.sourceState)&&x.billingIdentity==='variant:'+x.modeKey&&Array.isArray(x.requiredUnits)&&x.requiredUnits.length<=20&&x.requiredUnits.every(proposalUnit)&&new Set(x.requiredUnits).size===x.requiredUnits.length&&validContract(x.contract)&&JSON.stringify(x.contract).length<=4096&&typeof x.bindingValid==='boolean'&&typeof x.priceProofValid==='boolean';
    let modeEpoch=0,modeData=null,modeServices=null,modeBusy=false;
    const modeConfirmations=new WeakMap();
    function clearModes(){modeEpoch++;modeData=null;modeServices=null;}
    async function aiMediaModesRead(actor){
      if(!mediaModeAllowed()||modeBusy)return {state:'unavailable'};
      clearModes();const marker=version,epoch=modeEpoch;
      const r=await scopedCall(true,'ai_catalog.read','ravdic_ai_media_catalog_read_v1',{},actor,false);
      if(r.state!=='ok')return r;if(marker!==version||epoch!==modeEpoch)return {state:'stale'};
      const x=r.data;if(!exactFields(x,['version','reviewEnabled','runtimeEnabled','rows'])||x.version!==1||typeof x.reviewEnabled!=='boolean'||x.runtimeEnabled!==false||!Array.isArray(x.rows)||x.rows.length>200||!x.reviewEnabled&&x.rows.length||x.rows.some(v=>!validMode(v))||new Set(x.rows.map(v=>v.modeKey)).size!==x.rows.length)return {state:'unavailable'};
      modeData={actor,marker,epoch,rows:new Map(x.rows.map(v=>[v.modeKey,Object.freeze({...v})]))};return {state:'ok',data:x};
    }
    async function aiMediaServicesRead(mode,actor){
      if(!mediaModeAllowed()||modeBusy||modeData?.actor!==actor||modeData.marker!==version)return {state:'unavailable'};
      modeServices=null;const m=modeData.rows.get(mode),marker=version,epoch=modeEpoch;if(!m)return {state:'invalid'};
      const r=await scopedCall(true,pricePermissions,'ravdic_ai_media_catalog_services_v1',{p_mode:mode,p_revision:m.revision},actor,false);
      if(r.state!=='ok')return r;if(marker!==version||epoch!==modeEpoch)return {state:'stale'};
      const x=r.data;if(exactFields(x,['state','rows'])&&['disabled','unavailable'].includes(x.state)&&Array.isArray(x.rows)&&!x.rows.length)return {state:'ok',data:x};
      if(!exactFields(x,['state','modeKey','revision','rows'])||x.state!=='ok'||x.modeKey!==mode||x.revision!==m.revision||!Array.isArray(x.rows)||x.rows.length>20||x.rows.some(v=>!exactFields(v,['serviceId','enabled'])||!uuid(v.serviceId)||typeof v.enabled!=='boolean')||new Set(x.rows.map(v=>v.serviceId)).size!==x.rows.length)return {state:'unavailable'};
      modeServices={actor,marker,epoch,mode,revision:m.revision,ids:new Set(x.rows.map(v=>v.serviceId))};return {state:'ok',data:x};
    }
    function prepareAiMediaMode(input,actor){
      if(!mediaModeAllowed()||modeBusy||modeData?.actor!==actor||modeData.marker!==version||!input)return null;
      const m=modeData.rows.get(input.modeKey);if(!m)return null;let name,args,permission;
      if(input.action==='bind'){
        if(!modeServices||modeServices.actor!==actor||modeServices.marker!==version||modeServices.epoch!==modeEpoch||modeServices.mode!==m.modeKey||modeServices.revision!==m.revision||input.serviceId!==null&&!modeServices.ids.has(input.serviceId))return null;
        name='ravdic_ai_media_catalog_bind_v1';permission=pricePermissions;args={p_mode:m.modeKey,p_revision:m.revision,p_service:input.serviceId};
      }else if(input.action==='update'){
        if(!plain(input.name,100)||!aiOrder(input.sortOrder)||!aiStates.has(input.state)||typeof input.mobileEnabled!=='boolean'||typeof input.webEnabled!=='boolean'||input.state==='configured'&&(!m.bindingValid||!m.priceProofValid||!input.mobileEnabled&&!input.webEnabled)||input.state!=='configured'&&(input.mobileEnabled||input.webEnabled))return null;
        name='ravdic_ai_media_catalog_update_v1';permission=['ai_catalog.manage','ai_catalog.read'];args={p_mode:m.modeKey,p_revision:m.revision,p_name:input.name.trim(),p_order:input.sortOrder,p_state:input.state,p_mobile:input.mobileEnabled,p_web:input.webEnabled};
      }else return null;
      const h=Object.freeze(Object.create(null));modeConfirmations.set(h,{actor,marker:version,epoch:modeEpoch,expires:Date.now()+60000,name,args:Object.freeze(args),permission});return h;
    }
    async function confirmAiMediaMode(handle,actor){
      if(!mediaModeAllowed()||modeBusy)return {state:'unavailable'};const x=modeConfirmations.get(handle);if(!x)return {state:'invalid'};modeConfirmations.delete(handle);
      if(x.actor!==actor||x.marker!==version||x.epoch!==modeEpoch||Date.now()>=x.expires)return {state:'stale'};
      modeBusy=true;try{const r=await scopedCall(true,x.permission,x.name,x.args,actor,true);return r.state==='ok'?(typeof r.data==='boolean'?{state:'ok',changed:r.data}:{state:'uncertain'}):r;}finally{clearModes();modeBusy=false;}
    }

    // Read-only aggregate contract. Runtime and public RPC stay disabled pending deployment review.
    const analyticsCounts=['requests','uniqueUsers','startedRequests','verifiedSettled','legacySettled','reviewRequired','cancelled','pending','notStarted','settledRequests','settledLedgerDiscrepancies','settledProofDiscrepancies','reviewedSettlements','unknownCostRequests','verifiedVideoOperations','verifiedAudioOperations','verifiedResearchOperations','verifiedSearchOperations','recordedFailedTasks'];
    const analyticsSums=['verifiedInputTokens','verifiedOutputTokens','verifiedImages','verifiedVideoSeconds','verifiedAudioCharacters','verifiedCostAtoms','verifiedMarkupAtoms','recordedWalletChargeMinor','recordedCompensationAtoms'];
    const analyticsUnknown=['averageProviderResponseMillis','providerErrorCount','cashRevenueMinor','netProfitMinor'];
    const analyticsFields=[...analyticsCounts,...analyticsSums,...analyticsUnknown,'averageSettlementMillis'];
    const aggNumber=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,39})$/.test(v);
    const aggFilter=v=>v===null||typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(v);
    const aggCategory=v=>['text','image','video','audio','research','search','unknown'].includes(v);
    const aggMetric=x=>exactFields(x,analyticsFields)&&analyticsCounts.every(k=>aggNumber(x[k]))&&analyticsSums.every(k=>x[k]===null||aggNumber(x[k]))&&analyticsUnknown.every(k=>x[k]===null)&&(x.averageSettlementMillis===null||typeof x.averageSettlementMillis==='string'&&/^(0|[1-9][0-9]{0,18})(\.[0-9]{1,3})?$/.test(x.averageSettlementMillis))&&BigInt(x.requests)===['verifiedSettled','legacySettled','reviewRequired','cancelled','pending','notStarted'].reduce((n,k)=>n+BigInt(x[k]),0n)&&['uniqueUsers','startedRequests','settledRequests','recordedFailedTasks'].every(k=>BigInt(x[k])<=BigInt(x.requests))&&['settledLedgerDiscrepancies','settledProofDiscrepancies','reviewedSettlements','verifiedSettled','legacySettled'].every(k=>BigInt(x[k])<=BigInt(x.settledRequests))&&BigInt(x.unknownCostRequests)<=BigInt(x.startedRequests)&&BigInt(x.verifiedSettled)<=BigInt(x.startedRequests)&&((x.verifiedSettled==='0')===(x.verifiedCostAtoms===null))&&((x.verifiedSettled==='0')===(x.verifiedMarkupAtoms===null))&&(['verifiedInputTokens','verifiedOutputTokens','verifiedImages','verifiedVideoSeconds','verifiedAudioCharacters'].every(k=>x.verifiedSettled!=='0'||x[k]===null));
    const aggTop=['currency','atomsPerRub','minorPerRub','cohort','verification','runtimeEnabled','total','groups'];
    const aggGroup=['product','provider','model','family','category','service','metrics'];
    function checkAnalytics(x,filter){
      if(!exactFields(x,aggTop)||x.currency!=='RUB'||x.atomsPerRub!=='1000000000000000'||x.minorPerRub!=='100'||x.cohort!=='request_created_at_half_open'||x.verification!=='synthetic_receipts_only'||x.runtimeEnabled!==false||!aggMetric(x.total)||!Array.isArray(x.groups)||x.groups.length>500)return false;
      const seen=new Set();
      for(const g of x.groups){
        if(!exactFields(g,aggGroup)||!['product','provider','model','family','service'].every(k=>g[k]!==null&&aggFilter(g[k]))||!aggCategory(g.category)||!aggMetric(g.metrics)||g.metrics.requests==='0'||['product','provider','model','family','category'].some(k=>filter[k]!==null&&g[k]!==filter[k]))return false;
        const key=JSON.stringify([g.product,g.provider,g.model,g.family,g.category,g.service]);if(seen.has(key))return false;seen.add(key);
        if(BigInt(g.metrics.uniqueUsers)>BigInt(x.total.uniqueUsers))return false;
      }
      for(const k of analyticsCounts.filter(k=>k!=='uniqueUsers'))if(x.groups.reduce((n,g)=>n+BigInt(g.metrics[k]),0n)!==BigInt(x.total[k]))return false;
      for(const k of analyticsSums){const v=x.groups.map(g=>g.metrics[k]).filter(v=>v!==null);if(v.length===0?x.total[k]!==null:x.total[k]===null||v.reduce((n,m)=>n+BigInt(m),0n)!==BigInt(x.total[k]))return false;}
      return true;
    }
    async function aiAnalyticsRead(input,actor){
      if(options.verifiedAiAnalyticsBackend!==true)return {state:'unavailable'};
      if(!input||typeof input.from!=='string'||typeof input.until!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(input.from)||!/^\d{4}-\d{2}-\d{2}$/.test(input.until))return {state:'invalid'};
      const from=Date.parse(input.from+'T00:00:00Z'),until=Date.parse(input.until+'T00:00:00Z');
      if(!Number.isFinite(from)||!Number.isFinite(until)||new Date(from).toISOString().slice(0,10)!==input.from||new Date(until).toISOString().slice(0,10)!==input.until||until<=from||until-from>93*86400000)return {state:'invalid'};
      const filter=Object.fromEntries(['product','provider','model','family','category'].map(k=>[k,input[k]??null]));
      if(!Object.values(filter).every(aggFilter)||(filter.category!==null&&!aggCategory(filter.category)))return {state:'invalid'};
      const r=await scopedCall(true,['finance.reports_read','ai_catalog.read'],'ravdic_ai_admin_usage_summary_v1',{p_from:new Date(from).toISOString(),p_until:new Date(until).toISOString(),p_product:filter.product,p_provider:filter.provider,p_model:filter.model,p_family:filter.family,p_category:filter.category},actor,false);
      if(r.state!=='ok')return r;
      return checkAnalytics(r.data,filter)?{state:'ok',data:r.data}:{state:'unavailable'};
    }
    const ledgerAllowed=()=>options.verifiedAiLedgerAnalyticsBackend===true&&options.verifiedAiCatalogBackend===true;
    const ledgerCounts=['requests','uniqueUsers','startedRequests','ledgerSettled','reviewRequired','cancelled','pending','reservedNotStarted','notStarted','settledRequests','ledgerDiscrepancies','internalDiscrepancies','providerCostUnknownRequests'];
    const ledgerSums=['recordedWalletChargeMinor','recordedCalculatedCostAtoms','recordedCalculatedMarkupAtoms','recordedCompensationAtoms','recordedInputTokens','recordedOutputTokens','recordedCachedTokens','recordedImages','recordedVideoSeconds','recordedCharacters','recordedAudioSeconds','recordedRequestUnits'];
    const ledgerUnknown=['verifiedProviderCostAtoms','verifiedProviderUsage','verifiedSearchOperations','providerErrorCount','averageProviderResponseMillis','cashRevenueMinor','netProfitMinor'];
    const ledgerMetrics=x=>exactFields(x,[...ledgerCounts,...ledgerSums,'averageSettlementMillis',...ledgerUnknown])&&ledgerCounts.every(k=>aggNumber(x[k]))&&ledgerSums.every(k=>x[k]===null||aggNumber(x[k]))&&ledgerUnknown.every(k=>x[k]===null)&&(x.averageSettlementMillis===null||typeof x.averageSettlementMillis==='string'&&/^(0|[1-9][0-9]{0,18})(\.[0-9]{1,3})?$/.test(x.averageSettlementMillis))&&BigInt(x.requests)===['ledgerSettled','reviewRequired','cancelled','pending','reservedNotStarted','notStarted'].reduce((n,k)=>n+BigInt(x[k]),0n)&&['uniqueUsers','startedRequests','settledRequests','providerCostUnknownRequests'].every(k=>BigInt(x[k])<=BigInt(x.requests))&&['ledgerSettled','ledgerDiscrepancies','internalDiscrepancies'].every(k=>BigInt(x[k])<=BigInt(x.settledRequests))&&(x.ledgerSettled!=='0'||['recordedCalculatedCostAtoms','recordedCalculatedMarkupAtoms','recordedInputTokens','recordedOutputTokens','recordedCachedTokens','recordedImages','recordedVideoSeconds','recordedCharacters','recordedAudioSeconds','recordedRequestUnits','averageSettlementMillis'].every(k=>x[k]===null));
    const legacyMediaFields=['kind','jobs','successful','failed','unknown','active','resultUnavailable','archived'];
    const legacyResearchFields=['mode','jobs','ready','failed','cancelled','unknown','active','recordedCalls','successfulCalls','failedCalls','unknownCalls','pendingCalls'];
    const legacyMediaRow=x=>exactFields(x,legacyMediaFields)&&['image','video','audio'].includes(x.kind)&&legacyMediaFields.slice(1).every(k=>aggNumber(x[k]))&&BigInt(x.jobs)===['successful','failed','unknown','active','resultUnavailable'].reduce((n,k)=>n+BigInt(x[k]),0n)&&BigInt(x.archived)<=BigInt(x.jobs);
    const legacyResearchRow=x=>exactFields(x,legacyResearchFields)&&['web','deep'].includes(x.mode)&&legacyResearchFields.slice(1).every(k=>aggNumber(x[k]))&&BigInt(x.jobs)===['ready','failed','cancelled','unknown','active'].reduce((n,k)=>n+BigInt(x[k]),0n)&&BigInt(x.recordedCalls)===['successfulCalls','failedCalls','unknownCalls','pendingCalls'].reduce((n,k)=>n+BigInt(x[k]),0n);
    function validLegacyJobs(x,filter){
      const eligible=(filter.product===null||filter.product==='ai_studio')&&['provider','model','family','category'].every(k=>filter[k]===null);
      if(!eligible)return x===null;
      return exactFields(x,['cohort','notAdditiveToWallet','verifiedProviderCostAtoms','verifiedSearchOperations','media','research'])&&x.cohort==='job_created_at_half_open'&&x.notAdditiveToWallet===true&&x.verifiedProviderCostAtoms===null&&x.verifiedSearchOperations===null&&Array.isArray(x.media)&&x.media.length===3&&x.media.every(legacyMediaRow)&&new Set(x.media.map(y=>y.kind)).size===3&&Array.isArray(x.research)&&x.research.length===2&&x.research.every(legacyResearchRow)&&new Set(x.research.map(y=>y.mode)).size===2;
    }
    function checkLedgerAnalytics(x,filter){
      if(!exactFields(x,['version','reviewEnabled','runtimeEnabled','verification','currency','cohort','registeredAccounts','total','groups','legacyJobs'])||x.version!==2||typeof x.reviewEnabled!=='boolean'||x.runtimeEnabled!==false||x.verification!=='ledger_only_provider_unverified'||x.currency!=='RUB'||x.cohort!=='request_created_at_half_open'||!Array.isArray(x.groups)||x.groups.length>500)return false;
      if(!x.reviewEnabled)return x.total===null&&x.registeredAccounts===null&&x.groups.length===0&&x.legacyJobs===null;
      if(!(x.registeredAccounts===null||aggNumber(x.registeredAccounts))||!ledgerMetrics(x.total)||!validLegacyJobs(x.legacyJobs,filter))return false;
      const seen=new Set(),fields=['product','provider','model','family','category','serviceId','service','identityStatus','metrics'];
      for(const g of x.groups){if(!exactFields(g,fields)||!['product','provider','model','family','service'].every(k=>g[k]!==null&&aggFilter(g[k]))||!aggCategory(g.category)||!uuid(g.serviceId)||!['exact_registry','ambiguous','unmapped'].includes(g.identityStatus)||g.identityStatus!=='exact_registry'&&(g.family!=='unknown'||g.category!=='unknown')||!ledgerMetrics(g.metrics)||g.metrics.requests==='0'||['product','provider','model','family','category'].some(k=>filter[k]!==null&&g[k]!==filter[k])||seen.has(g.serviceId))return false;seen.add(g.serviceId);}
      const sum=k=>x.groups.reduce((n,g)=>n+BigInt(g.metrics[k]??'0'),0n);
      if(ledgerCounts.filter(k=>k!=='uniqueUsers').some(k=>BigInt(x.total[k])!==sum(k))||BigInt(x.total.uniqueUsers)>sum('uniqueUsers'))return false;
      for(const k of ledgerSums){const known=x.groups.some(g=>g.metrics[k]!==null);if(known?(x.total[k]===null||BigInt(x.total[k])!==sum(k)):x.total[k]!==null)return false;}
      return true;
    }
    async function aiLedgerAnalyticsRead(input,actor){
      if(!ledgerAllowed())return {state:'unavailable'};
      if(!input||!supportTimestamp(input.from)||!supportTimestamp(input.until))return {state:'invalid'};
      const from=Date.parse(input.from),until=Date.parse(input.until);
      if(until<=from||until-from>93*86400000)return {state:'invalid'};
      const f={};for(const k of ['product','provider','model','family','category']){const v=input[k]??null;if(!aggFilter(v)||k==='category'&&v!==null&&!aggCategory(v)||k==='family'&&v!==null&&!['openai','deepseek','gemini','grok','other','unknown'].includes(v))return {state:'invalid'};f[k]=v;}
      const r=await scopedCall(true,['finance.reports_read','ai_catalog.read'],'ravdic_ai_admin_ledger_summary_v2',{p_from:input.from,p_until:input.until,p_product:f.product,p_provider:f.provider,p_model:f.model,p_family:f.family,p_category:f.category},actor,false);
      if(r.state!=='ok')return r;return checkLedgerAnalytics(r.data,f)?{state:'ok',data:r.data}:{state:'unavailable'};
    }



    let searchedUsers=new Map(),searchedActor=null,searchedMarker=-1;
    async function searchUsers(term,page,actor){
      searchedUsers.clear();searchedActor=null;searchedMarker=-1;
      if(typeof term!=='string'||term.trim().length===1||term.length>120||!Number.isInteger(page)||page<0||page>200)return {state:'invalid'};
      const marker=version,r=await scopedCall(options.verifiedUserSearchBackend===true,'users.read','ravdic_admin_user_search',{p_query:term.trim(),p_limit:50,p_offset:page*50},actor,false);
      if(r.state!=='ok')return r;
      if(marker!==version||!Array.isArray(r.data)||r.data.length>50||r.data.some(x=>!x||!uuid(x.user_id)||x.email!==null&&typeof x.email!=='string'||x.username!==null&&typeof x.username!=='string'||x.display_name!==null&&typeof x.display_name!=='string'||typeof x.email_verified!=='boolean'||!supportTimestamp(x.registered_at)||!Array.isArray(x.assigned_roles)||x.assigned_roles.some(k=>typeof k!=='string')))return {state:'unavailable'};
      const fields=['user_id','email','username','display_name','email_verified','registered_at','assigned_roles'],rows=r.data.map(x=>Object.fromEntries(fields.map(k=>[k,x[k]])));
      searchedUsers=new Map(rows.map(x=>[x.user_id,x]));searchedActor=actor;searchedMarker=marker;return {state:'ok',rows,hasNext:rows.length===50};
    }
    async function userDetail(id,actor){
      if(options.verifiedUserSearchBackend!==true||searchedActor!==actor||searchedMarker!==version||!searchedUsers.has(id))return {state:'invalid'};
      const marker=version,rights=await check(cloud);if(marker!==version||rights.user?.id!==actor||rights.state!=='authorized'||!rights.keys.has('roles.manage')||!rights.keys.has('products.access_manage'))return {state:'forbidden'};
      const r=await scopedCall(true,'users.read','ravdic_admin_user_detail',{p_user_id:id},actor,false);
      if(r.state!=='ok')return r;
      const x=r.data;
      if(marker!==version||!x||x.user_id!==id||x.email!==null&&typeof x.email!=='string'||typeof x.email_verified!=='boolean'||!supportTimestamp(x.registered_at)||!Array.isArray(x.assigned_roles)||x.assigned_roles.some(k=>typeof k!=='string')||x.profile!==null&&(!x.profile||!['username','display_name','bio','language','timezone'].every(k=>x.profile[k]===null||typeof x.profile[k]==='string'))||!Array.isArray(x.products)||x.products.length>100||x.products.some(p=>!p||typeof p.product_name!=='string'||typeof p.product_key!=='string'||typeof p.access_status!=='string'||p.expires_at!==null&&!supportTimestamp(p.expires_at)))return {state:'unavailable'};
      return {state:'ok',data:x};
    }

    async function overviewRead(kind,page,expectedUser){
      const enable=options.verifiedOverviewBackend===true;
      if(!['users','products'].includes(kind)||!Number.isInteger(page)||page<0||page>199)return {state:'invalid'};
      const isUsers=kind==='users';
      const r=await scopedCall(enable,isUsers?'users.read':'products.access_manage',isUsers?'ravdic_admin_user_overview':'ravdic_admin_product_access_overview',isUsers?{p_days:30}:{p_limit:50,p_offset:page*50},expectedUser,false);
      if(r.state!=='ok')return r;
      const count=x=>typeof x==='string'&&/^(0|[1-9]\d*)$/.test(x)?x:Number.isSafeInteger(x)&&x>=0?String(x):null;
      if(!Array.isArray(r.data)||r.data.length>(isUsers?1:50)||r.data.some(x=>!x))return {state:'unavailable'};
      if(isUsers){
        if(r.data.length!==1)return {state:'unavailable'};
        const x=r.data[0],total=count(x.total_accounts),newCount=count(x.new_registrations);
        if(total===null||newCount===null)return {state:'unavailable'};
        return {state:'ok',rows:[{total_accounts:total,new_registrations:newCount,window_start:x.window_start,window_end:x.window_end}],hasNext:false}
      }
      const rows=r.data.map(x=>({product_key:x.product_key,product_name:x.product_name,product_status:x.product_status,eligible_assigned_accounts:count(x.eligible_assigned_accounts),as_of:x.as_of}));
      if(rows.some(x=>x.eligible_assigned_accounts===null))return {state:'unavailable'};
      return {state:'ok',rows,hasNext:rows.length===50};
    }

    async function dialogueCall(name,params,actor){
      if(options.verifiedDialoguesBackend!==true||!['ravdic_dialogue_list','ravdic_dialogue_history','ravdic_dialogue_send'].includes(name)||params?.p_mode!=='admin')return {state:'unavailable'};
      return scopedCall(true,'users.read',name,params,actor,name==='ravdic_dialogue_send');
    }
    async function diagnosticsRead(actor){
      const r=await scopedCall(options.verifiedDiagnosticsBackend===true,'diagnostics.read','ravdic_admin_diagnostics',{},actor,false);if(r.state!=='ok')return r;const x=r.data,fields=['db_bytes','client_connections','active_connections','public_tables','rls_tables','storage_buckets','storage_objects'];
      if(!x||!fields.every(k=>typeof x[k]==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x[k]))||!supportTimestamp(x.checked_at)||!supportTimestamp(x.db_started_at)||Date.parse(x.db_started_at)>Date.parse(x.checked_at)||BigInt(x.active_connections)>BigInt(x.client_connections)||BigInt(x.rls_tables)>BigInt(x.public_tables)||BigInt(x.db_bytes)<=0n)return {state:'unavailable'};
      return {state:'ok',data:Object.fromEntries([...fields,'checked_at','db_started_at'].map(k=>[k,x[k]]))};
    }
    return {check:()=>check(cloud),invalidate,read,dialogueCall,diagnosticsRead,cmsRead,cmsChange,cmsMediaUpload,cmsMediaDownload,supportRead,supportUpdate,supportMessages,supportQualityRead,supportQualityRate,roleRead,prepareRoleAction,confirmRoleAction,productDetails,prepareProductAction,confirmProductAction,bonusTargets,bonusDetails,prepareBonus,confirmBonus,notificationOverview,financeSnapshot,financeRows,catalogRead,prepareCatalog,confirmCatalog,aiCatalogRead,prepareAiCatalog,confirmAiCatalog,aiPriceEvidenceRead,prepareAiPriceEvidence,confirmAiPriceEvidence,aiPriceProofsRead,aiPriceProposalsRead,prepareAiPriceProposal,prepareAiPriceDecision,confirmAiPriceProposal,aiMediaModesRead,aiMediaServicesRead,prepareAiMediaMode,confirmAiMediaMode,aiAnalyticsRead,aiLedgerAnalyticsRead,searchUsers,userDetail,overviewRead};
  }
  return Object.freeze({controller,check,cmsSites,cmsParams,cmsImage,mediaKey,supportOnly});
});
