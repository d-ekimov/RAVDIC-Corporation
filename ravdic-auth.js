(() => {
    'use strict';

    const root = new URL('./', document.currentScript.src);

    function openAuth() {
        const language =
            document.documentElement.lang === 'en'
                ? 'en'
                : 'ru';

        try {
            localStorage.setItem(
                'ravdic-ui-lang',
                language
            );
        } catch {}

        window.location.href =
            new URL('auth/login/', root).href;
    }

    function init() {
        let button = document.getElementById('login');

        if (!button) {
            const actions =
                document.querySelector('.header-actions');

            if (!actions) return;

            button = document.createElement('button');
            button.id = 'login';
            button.type = 'button';

            button.style.cssText = `
                display: inline-flex;
                align-items: center;
                justify-content: center;
                flex-shrink: 0;
                width: 38px;
                height: 38px;
                padding: 8px;
                border: 1px solid rgba(188,101,255,.35);
                border-radius: 9px;
                background: #181322;
                color: #BC65FF;
                cursor: pointer;
            `;

            button.innerHTML = `
                <svg viewBox="0 0 24 24"
                     width="22" height="22"
                     fill="none"
                     stroke="currentColor"
                     stroke-width="1.8"
                     aria-hidden="true">
                    <circle cx="12" cy="8" r="4"/>
                    <path d="M4 21v-2a8 8 0 0 1 16 0v2"/>
                </svg>
            `;

            actions.insertBefore(
                button,
                document.getElementById('menuToggle')
            );
        }

        function updateLanguage() {
            const label =
                document.documentElement.lang === 'en'
                    ? 'Sign in'
                    : 'Войти';

            button.title = label;
            button.setAttribute('aria-label', label);
        }

        button.onclick = openAuth;

        updateLanguage();

        new MutationObserver(updateLanguage).observe(
            document.documentElement,
            {
                attributes: true,
                attributeFilter: ['lang']
            }
        );
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
