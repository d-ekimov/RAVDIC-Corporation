
let lang = 'ru';

try {
    lang = localStorage.getItem('ravdic-apps-lang') === 'en' ? 'en' : 'ru';
} catch {}

const $ = id => document.getElementById(id);

const routes = [
    'home',
    'apps',
    'development',
    'news',
    'about'
];

const tile = a => `
    <article class="tile">
        <h3>${a[0]}</h3>
        <p>${a[1]}</p>
    </article>
`;

function render() {
    const t = COPY[lang];
    let r = location.hash.slice(1) || 'home';

    if (![...routes, 'evoai'].includes(r)) {
        r = 'home';
    }

    document.documentElement.lang = lang;

    document.title = 'RAVDIC Apps — ' +
        (r === 'evoai' ? 'EvoAI' : t.nav[routes.indexOf(r)]);

    $('nav').innerHTML = routes.map((v, i) => `
        <a href="#${v}"
            ${r === v || (r === 'evoai' && v === 'apps')
                ? 'aria-current="page"' : ''}>
            ${t.nav[i]}
        </a>
    `).join('');

    $('lang').textContent = lang === 'ru' ? 'EN' : 'RU';
    $('login').textContent = t.login;

    const catalog = `
        <section class="section">
            <h2>${t.catalog}</h2>

            <div class="grid">
                <article class="tile product">
                    <img src="assets/evoai.png" alt="EvoAI">

                    <div>
                        <span class="status">${t.status}</span>
                        <h3>EvoAI</h3>
                        <p>${t.desc}</p>

                        <a class="btn primary" href="#evoai">
                            ${t.more}
                        </a>
                    </div>
                </article>

                <article class="tile empty">
                    <h3>${t.future}</h3>
                    <p>${t.futureText}</p>
                </article>
            </div>
        </section>
    `;

    let html = '';

    if (r === 'home') {
        html = `
            <section class="hero">
                <div>
                    <h1>RAVDIC <span>APPS</span></h1>
                    <h3>${t.slogan}</h3>
                    <p>${t.intro}</p>

                    <div class="actions">
                        <a class="btn primary" href="#apps">
                            ${t.catalog}
                        </a>

                        <a class="btn" href="#about">
                            ${t.about}
                        </a>
                    </div>
                </div>

                <img src="assets/hero.webp" alt="${t.concept}">
            </section>

            ${catalog}

            <section class="section">
                <div class="grid features">
                    ${t.areas.map(tile).join('')}
                </div>
            </section>
        `;

    } else if (r === 'apps') {
        html = catalog;

    } else if (r === 'evoai') {
        html = `
            <section class="hero">
                <div>
                    <span class="status">${t.status}</span>

                    <h1>Evo<span>AI</span></h1>

                    <p>${t.desc}</p>
                    <p class="muted">${t.unavailable}</p>

                    <a class="btn primary"
                       href="#evoai"
                       data-download>
                        ${t.download}
                    </a>
                </div>

                <img src="assets/evo-hero.webp"
                     alt="Evo & Vexa — ${t.concept}">
            </section>

            <section class="section">
                <h2>${t.characters}</h2>

                <div class="grid">
                    ${[
                        ['evo', 'Evo', t.evo],
                        ['vexa', 'Vexa', t.vexa]
                    ].map(a => `
                        <article class="tile character">
                            <img src="assets/${a[0]}.webp"
                                 alt="${a[1]}">

                            <div>
                                <h3>${a[1]}</h3>
                                <p>${a[2]}</p>
                            </div>
                        </article>
                    `).join('')}
                </div>
            </section>

            <section class="section">
                <h2>${t.cap}</h2>
                <p class="status">${t.planned}</p>

                <div class="grid features">
                    ${t.features.map(tile).join('')}
                </div>
            </section>

            <section class="section">
                <h2>${t.editions}</h2>

                <div class="grid">
                    ${[
                        ['Free', t.free],
                        ['Plus', t.plus]
                    ].map(tile).join('')}
                </div>
            </section>

            <section class="section" id="download">
                <h2>${t.download}</h2>
                <p>${t.unavailable}</p>

                <h2>${t.versions}</h2>
                <p>${t.empty}</p>
            </section>
        `;

    } else {
        html = `
            <section class="section page">
                <h2>
                    ${r === 'about'
                        ? t.aboutTitle
                        : r === 'news'
                            ? t.news
                            : t.dev}
                </h2>

                <p ${r==='news'?'data-ravdic-cms-placeholder':''}>
                    ${r === 'about' ? t.aboutText : t.empty}
                </p>

                ${r === 'development' ? `
                    <a class="btn" href="#evoai">
                        EvoAI — ${t.status}
                    </a>
                ` : ''}
            </section>
        `;
    }

    $('main').innerHTML = html;

    const d = document.querySelector('[data-download]');

    if (d) {
        d.onclick = e => {
            e.preventDefault();

            document.getElementById('download').scrollIntoView({
                behavior: 'smooth'
            });
        };
    }
}

$('lang').onclick = () => {
    lang = lang === 'ru' ? 'en' : 'ru';

    try {
        localStorage.setItem('ravdic-apps-lang', lang);
    } catch {}

    render();
};

$('login').onclick = () => {
    $('noticeText').textContent = COPY[lang].notice;
    $('notice').showModal();
};

window.addEventListener('hashchange', () => {
    render();
    window.scrollTo(0, 0);
});

render();
