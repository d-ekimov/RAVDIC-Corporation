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
    return {check:()=>check(cloud),invalidate,read};
  }
  return Object.freeze({controller,check});
});
