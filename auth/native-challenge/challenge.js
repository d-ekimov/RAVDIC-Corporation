(() => {
  'use strict';
  const page = 'https://d-ekimov.github.io/RAVDIC-Corporation/auth/native-challenge/';
  // This is the existing PUBLIC frontend widget key, never the Siteverify secret.
  const key = '0x4AAAAAAFjpWgRYIgGwKivv';
  const status = document.getElementById('status');
  const box = document.getElementById('widget');
  if (window.top !== window || location.href !== page) return;
  const bridge = window.RavdicCaptcha;
  if (!bridge || typeof bridge.postMessage !== 'function') return;
  let closed = false, nonce = null, rendered = false, widget = null;
  let timer = null;
  const start = performance.now();
  const expired = () => performance.now() - start >= 120000;
  function post(payload) {
    // Bridge is AndroidX's origin-restricted injection, not window.postMessage.
    bridge.postMessage(JSON.stringify(payload));
  }
  function finish(ok, token) {
    if (closed) return;
    if (expired()) ok = false;
    if (typeof token !== 'string' || token.length === 0 || token.length > 2048 ||
        /[\s\x00-\x1f\x7f]/u.test(token)) ok = false;
    closed = true;
    clearTimeout(timer);
    bridge.onmessage = null;
    const id = nonce;
    nonce = null;
    // Remove the challenge and do not leave a form field or cached token.
    if (widget !== null) {
      try { window.turnstile.remove(widget); } catch {}
      widget = null;
    }
    status.textContent = ok ? 'Проверка завершена. Возвращаемся в приложение.' :
      'Не удалось завершить проверку. Закройте её и попробуйте снова.';
    if (id !== null) {
      try {
        post(ok ? {v:1,kind:'proof',nonce:id,token} :
          {v:1,kind:'failed',nonce:id});
      } catch {
        status.textContent = 'Закройте проверку и попробуйте снова.';
      }
    }
  }
  function mount() {
    if (closed || rendered) return;
    if (expired() || !window.turnstile) { finish(false); return; }
    rendered = true;
    try {
      const current = window.turnstile.render(box, {
        sitekey:key, theme:'dark', size:box.clientWidth < 300 ? 'compact' : 'normal',
        retry:'never', 'refresh-expired':'never', 'refresh-timeout':'never',
        'response-field':false,
        callback:token => finish(true, token),
        'expired-callback':() => finish(false),
        'timeout-callback':() => finish(false),
        'error-callback':() => { finish(false); return true; },
        'unsupported-callback':() => finish(false)
      });
      if (closed) { try { window.turnstile.remove(current); } catch {} }
      else widget = current;
    } catch { finish(false); }
  }
  bridge.onmessage = event => {
    if (closed || nonce !== null || expired()) { finish(false); return; }
    let body;
    try {
      if (typeof event.data !== 'string' || event.data.length > 160) throw Error();
      body = JSON.parse(event.data);
      if (!body || Object.keys(body).sort().join(',') !== 'kind,nonce,v' ||
          body.v !== 1 || body.kind !== 'begin' ||
          typeof body.nonce !== 'string' || !/^[0-9a-f]{64}$/.test(body.nonce)) throw Error();
    } catch { finish(false); return; }
    nonce = body.nonce;
    bridge.onmessage = null;
    status.textContent = 'Выполните проверку Cloudflare.';
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => {
      if (closed || expired()) { finish(false); return; }
      try { window.turnstile.ready(mount); } catch { finish(false); }
    };
    script.onerror = () => finish(false);
    document.head.append(script);
  };
  window.addEventListener('pagehide', () => finish(false), {once:true});
  timer = setTimeout(() => finish(false), 120000);
  status.textContent = 'Подготовка проверки…';
  try { post({v:1,kind:'ready'}); } catch { finish(false); }
})();
