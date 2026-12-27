(() => {
    'use strict';
    const root = new URL('./', document.currentScript.src);
    let button, menu, avatar, api, actor = null, permissions = new Set(), revision = 0;
    let pending = false, pageHidden = false;
    const label = (ru, en) => document.documentElement.lang === 'en' ? en : ru;
    const route = path => new URL(path, root).href;
    const adminPermissions = new Set(['audit.read','users.read','roles.manage','products.access_manage','products.manage','news.publish','support.manage','developer.tools','diagnostics.read','finance.adjustments_manage','finance.currencies_manage','finance.ledger_read','finance.payments_read','finance.pricing_manage','finance.refunds_manage','finance.reports_read','finance.wallets_read']);
    const hasAdminAccess = () => [...permissions].some(p => adminPermissions.has(p));
    const supportOnly = () => permissions.has('support.manage') && ![...permissions].some(p => p!=='support.manage' && adminPermissions.has(p));

    function openAuth() {
        try {
            localStorage.setItem('ravdic-ui-lang', document.documentElement.lang === 'en' ? 'en' : 'ru');
        } catch {}
        const login = new URL('auth/login/', root);
        let destination = root.href;
        try {
            const here = new URL(window.location.href);
            const allowed = new Set(['','games/','robotics/','apps/','web/'].map(path => new URL(path, root).pathname));
            if (here.origin === root.origin && allowed.has(here.pathname) && !here.username && !here.password) {
                here.search = ''; here.hash = ''; destination = here.href;
            }
            if (api) destination = api.safeReturnUrl(destination, root.href);
        } catch { destination = root.href; }
        login.searchParams.set('return', destination);
        window.location.assign(login.href);
    }

    function closeMenu() {
        if (menu) menu.hidden = true;
        if (button) button.setAttribute('aria-expanded', 'false');
    }
    function positionMenu() {
        if (!menu || menu.hidden) return;
        const rect = button.getBoundingClientRect();
        const width = Math.min(256, Math.max(160, window.innerWidth - 24));
        menu.style.width = width + 'px';
        menu.style.left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)) + 'px';
        menu.style.top = Math.min(window.innerHeight - 60, rect.bottom + 8) + 'px';
    }
    function makeLink(text, path) {
        const a = document.createElement('a');
        a.href = route(path);
        a.textContent = text;
        Object.assign(a.style,{display:'block',padding:'10px 12px',color:'#f4ecff',textDecoration:'none',borderRadius:'7px'});
        a.addEventListener('click', closeMenu);
        return a;
    }
    function verifiedAvatar(profile, id) {
        if (typeof profile?.avatar_url !== 'string' || typeof id !== 'string') return null;
        try {
            const u = new URL(profile.avatar_url);
            const base = new URL(api.config.url);
            const ownPrefix = '/storage/v1/object/public/avatars/' + encodeURIComponent(id) + '/';
            if (u.origin === base.origin && u.protocol === 'https:' &&
                u.pathname.startsWith(ownPrefix) && !u.username && !u.password && !u.search && !u.hash)
                return u.href;
        } catch {}
        return null;
    }
    function updateView(profile) {
        if (!button) return;
        avatar?.remove(); avatar = null;
        if (!actor) {
            button.title = label('Войти', 'Sign in');
            button.setAttribute('aria-label', button.title);
            if (button.dataset.ravdicCustom === '1') button.innerHTML = button.dataset.ravdicIcon;
            else button.textContent = label('Войти','Sign in');
            menu?.replaceChildren();
            closeMenu();
            return;
        }
        const text = label('Мой аккаунт', 'My account');
        button.title = text;
        button.setAttribute('aria-label', text);
        const src = verifiedAvatar(profile, actor.id);
        button.textContent = '';
        if (src) {
            avatar = document.createElement('img'); avatar.alt = ''; avatar.src = src;
            Object.assign(avatar.style,{width:'26px',height:'26px',borderRadius:'50%',objectFit:'cover'});
            const renderedAvatar = avatar;
            avatar.addEventListener('error', () => { if (avatar === renderedAvatar) { renderedAvatar.remove(); avatar = null; button.textContent = text; } }, {once:true});
            button.append(avatar);
        } else button.textContent = text;
        rebuildMenu();
    }
    function rebuildMenu() {
        if (!menu) return;
        menu.replaceChildren();
        const entries = [
            [label('Мой профиль','My profile'),'account/profile/'],
            ['RAVDIC Wallet','account/wallet/'],
            [label('Мои продукты','My products'),'account/products/'],
            [label('Настройки','Settings'),'account/settings/']
        ];
        if(api?.config?.staffConsoleEnabled===true&&supportOnly())entries.push([label('Рабочий кабинет поддержки','Support staff workspace'),'support-staff/']);
        else if (hasAdminAccess()) entries.push([label('Административная панель','Administration'),'admin/']);
        for (const [title,path] of entries) menu.append(makeLink(title,path));
        const logout = document.createElement('button');
        logout.type='button'; logout.textContent=label('Выход','Sign out');
        Object.assign(logout.style,{display:'block',width:'100%',padding:'10px 12px',textAlign:'left',color:'#f4ecff',background:'transparent',border:'0',cursor:'pointer'});
        logout.addEventListener('click', async () => {
            if (pending) return;
            pending = true; logout.disabled = true;
            const own = ++revision, expected = actor?.id;
            try {
                const binding = await api.captureSessionBinding();
                const verified = await api.assertSessionBinding(binding);
                if (!expected || own !== revision || verified?.id !== expected) return;
                await api.signOut(binding);
                if (own === revision) { actor = null; permissions.clear(); lastProfile = null; updateView(null); }
            } catch {
                if (own === revision) {
                    const status = document.createElement('p'); status.setAttribute('role','status');
                    status.textContent=label('Не удалось выйти. Попробуйте ещё раз.','Could not sign out. Try again.');
                    menu.append(status);
                }
            } finally { pending = false; logout.disabled = false; }
        });
        menu.append(logout);
    }
    let lastProfile = null;
    async function refresh() {
        if (pageHidden || !api) return;
        const own = ++revision;
        try {
            const user = await api.getVerifiedUser();
            if (own !== revision) return;
            if (!user || typeof user.id !== 'string') {
                actor = null; lastProfile = null; permissions.clear(); updateView(null); return;
            }
            // Never render previous account details while a session is changing.
            if (actor?.id !== user.id) { actor = {id:user.id}; lastProfile=null; permissions.clear(); updateView(null); }
            const [p, rows] = await Promise.allSettled([api.getProfile(), api.getPermissions()]);
            if (own !== revision) return;
            lastProfile = p.status === 'fulfilled' && p.value?.user_id === user.id ? p.value : null;
            permissions = new Set(rows.status === 'fulfilled' && Array.isArray(rows.value) ? rows.value.map(x=>x.permission_key).filter(x=>typeof x==='string') : []);
            updateView(lastProfile);
        } catch {
            if (own === revision) { actor=null; permissions.clear(); lastProfile=null; updateView(null); }
        }
    }
    async function loadApi() {
        if (!window.RAVDICCloud) {
            await new Promise((resolve,reject) => {
                const s = document.createElement('script'); s.src=route('shared/ravdic-cloud.js?v=cmsmedia1');
                s.addEventListener('load',resolve,{once:true}); s.addEventListener('error',reject,{once:true}); document.head.append(s);
            });
        }
        const client = window.RAVDICCloud;
        if (!client || typeof client.init !== 'function') return;
        await client.init(); api = client;
        if (api.config?.liveEnabled && api.config?.cmsEnabled === true) {
            void (async () => {
                if (!window.RAVDICNews) await new Promise((resolve,reject) => {
                    const s=document.createElement('script'); s.src=route('shared/ravdic-cms-public.js?v=cmsmedia1');
                    s.addEventListener('load',resolve,{once:true}); s.addEventListener('error',reject,{once:true}); document.head.append(s);
                });
                await window.RAVDICNews?.mountPublicNews(api,root.href);
            })().catch(()=>{});
        }
        await api.onAuthStateChange(() => {
            ++revision; actor=null; permissions.clear(); lastProfile=null; updateView(null);
            void refresh();
        });
        await refresh();
    }
    function init() {
        button = document.getElementById('login');
        if (!button) {
            const actions = document.querySelector('.header-actions');
            if (!actions) return;
            button = document.createElement('button');
            button.id='login'; button.type='button'; button.dataset.ravdicCustom='1';
            button.style.cssText='display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;min-width:38px;height:38px;padding:8px;border:1px solid rgba(188,101,255,.35);border-radius:9px;background:#181322;color:#BC65FF;cursor:pointer';
            button.dataset.ravdicIcon='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></svg>';
            actions.insertBefore(button,document.getElementById('menuToggle'));
        }
        menu=document.createElement('div'); menu.id='ravdic-account-menu'; menu.hidden=true;
        Object.assign(menu.style,{position:'fixed',zIndex:'12000',padding:'8px',borderRadius:'12px',background:'#181322',color:'#f4ecff',border:'1px solid rgba(188,101,255,.4)',boxShadow:'0 8px 26px rgba(0,0,0,.4)',maxHeight:'60vh',overflowY:'auto'});
        document.body.append(menu);
        button.setAttribute('aria-controls',menu.id);
        button.setAttribute('aria-expanded','false');
        button.onclick = () => {
            if (!actor) { openAuth(); return; }
            menu.hidden = !menu.hidden; button.setAttribute('aria-expanded', String(!menu.hidden)); positionMenu();
        };
        document.addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) closeMenu(); });
        document.addEventListener('keydown', e => { if (e.key==='Escape' && !menu.hidden) {closeMenu(); button.focus();} });
        window.addEventListener('resize',positionMenu);
        window.addEventListener('scroll',positionMenu,{passive:true});
        window.addEventListener('pagehide', () => {
            pageHidden = true; ++revision; actor = null; permissions.clear(); lastProfile = null; updateView(null);
        });
        window.addEventListener('pageshow', event => {
            pageHidden = false; if (event.persisted) void refresh();
        });
        new MutationObserver(() => updateView(lastProfile)).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
        updateView(null);
        void loadApi().catch(()=>{});
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
    else init();
})();
