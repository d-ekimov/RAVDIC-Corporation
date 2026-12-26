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
    'finance.reports_read','finance.wallets_read'
  ]);
  const readers = Object.freeze({
    users: { permission: 'users.read', rpc: 'ravdic_get_users', fields: ['display_name','user_id','email','assigned_roles','email_verified'] },
    audit: { permission: 'audit.read', rpc: 'ravdic_get_audit_log', fields: ['created_at','actor_user_id','action_key','event_status'] }
  });
  const cmsSites = Object.freeze(['corporation','games','robotics','apps','web']);
  const uuid = value => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const revision = value => Number.isSafeInteger(value) && value>=0;
  const plain = (value,max) => typeof value==='string' && value.trim().length>0 && value.length<=max && !/[<>]/.test(value);
  function cmsParams(input){
    if(!input || !['save_draft','publish','unpublish'].includes(input.action) || !revision(input.revision) || input.media_key!=null) return null;
    const id=input.article_id??null;
    if(id===null ? input.action!=='save_draft'||input.revision!==0 : !uuid(id)||input.revision===0) return null;
    const out={p_action:input.action,p_article_id:id,p_expected_revision:input.revision,p_title_ru:null,p_title_en:null,p_body_ru:null,p_body_en:null,p_sites:null,p_media_key:null,p_publish_at:null};
    if(input.action==='save_draft'){
      if(!plain(input.title_ru,160)||!plain(input.title_en,160)||!plain(input.body_ru,20000)||!plain(input.body_en,20000)||!Array.isArray(input.sites)||input.sites.length<1||input.sites.length>5||new Set(input.sites).size!==input.sites.length||input.sites.some(site=>!cmsSites.includes(site)))return null;
      Object.assign(out,{p_title_ru:input.title_ru,p_title_en:input.title_en,p_body_ru:input.body_ru,p_body_en:input.body_en,p_sites:input.sites.slice()});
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
    async function cmsCall(name, params, expectedUser, mutation){
      if(!allowCms)return {state:'unavailable'};
      const marker=version;
      const access=await check(cloud);
      if(marker!==version||access.state!=='authorized'||access.user.id!==expectedUser||!access.keys.has('news.publish'))return {state:'forbidden'};
      let started=false;
      try{
        const client=await cloud.getClient(), binding=await cloud.captureSessionBinding();
        const bound=await cloud.assertSessionBinding(binding);
        if(marker!==version||bound?.id!==expectedUser)return {state:'stale'};
        // Verify current permission and AAL2 AGAIN; the binding then checks the identical session before RPC.
        const current=await check(cloud);
        if(marker!==version||current.state!=='authorized'||current.user.id!==expectedUser||!current.keys.has('news.publish'))return {state:'forbidden'};
        const result=await cloud.withVerifiedSession(binding,()=>{
          if(marker!==version)throw new Error('stale operation');
          started=true;
          return client.rpc(name,params);
        });
        const later=await check(cloud);
        if(marker!==version||later.state!=='authorized'||later.user.id!==expectedUser||!later.keys.has('news.publish'))return {state:'stale'};
        if(result?.error)return {state:result.error.code==='40001'?'conflict':mutation?'uncertain':'unavailable'};
        return {state:'ok',data:result?.data};
      }catch{return {state:mutation&&started?'uncertain':'unavailable'};}
    }
    async function cmsRead(articleId,history,page,expectedUser){
      if((articleId!==null&&!uuid(articleId))||typeof history!=='boolean'||(history&&articleId===null)||!Number.isInteger(page)||page<0||page>199)return {state:'invalid'};
      const r=await cmsCall('ravdic_cms_admin_read',{p_article_id:articleId,p_history:history,p_limit:50,p_offset:page*50},expectedUser,false);
      if(r.state!=='ok')return r;
      if(!Array.isArray(r.data)||r.data.length>50||r.data.some(x=>!x||!uuid(x.article_id)||!revision(x.revision)||history&&!['save_draft','publish','unpublish'].includes(x.action)))return {state:'unavailable'};
      const fields=history?['article_id','revision','action','occurred_at','snapshot']:['article_id','revision','title_ru','title_en','body_ru','body_en','sites','publish_at','published_revision','updated_at'];
      return {state:'ok',rows:r.data.map(x=>Object.fromEntries(fields.map(k=>[k,x[k]??null]))),hasNext:r.data.length===50};
    }
    let cmsBusy=false;
    async function cmsChange(input,expectedUser){
      const params=cmsParams(input);
      if(!params)return {state:'invalid'};
      if(cmsBusy)return {state:'busy'};
      cmsBusy=true;
      try {
        const r=await cmsCall('ravdic_cms_change',params,expectedUser,true);
        if(r.state!=='ok')return r;
        if(!r.data||!uuid(r.data.article_id)||!revision(r.data.revision))return {state:'uncertain'};
        return {state:'ok',article_id:r.data.article_id,revision:r.data.revision,publish_at:r.data.publish_at??null};
      } finally{cmsBusy=false;}
    }

    return {check:()=>check(cloud),invalidate,read,cmsRead,cmsChange};
  }
  return Object.freeze({controller,check,cmsSites,cmsParams});
});
