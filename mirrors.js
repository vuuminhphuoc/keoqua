// Kéo Qua · danh sách bản dự phòng và kiểm tra tình trạng. Tác giả: Phước.
(function () {
  'use strict';
  const MIRRORS = [
    { name: 'Netlify', url: 'https://keoqua.netlify.app/' },
    { name: 'Vercel', url: 'https://keoqua.vercel.app/' },
    { name: 'GitHub Pages', url: 'https://vuuminhphuoc.github.io/keoqua/' },
  ];
  const here = location.origin + location.pathname.replace(/[^/]*$/, '');
  const isHere = m => m.url === here;

  function check(url, ms = 5000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    return fetch(url + 'health.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal, mode: 'cors' })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(j => j && j.app === 'keoqua')
      .catch(() => false)
      .finally(() => clearTimeout(t));
  }

  function render(state) {
    const ul = document.getElementById('mirrorList');
    if (!ul) return;
    ul.innerHTML = '';
    for (const m of MIRRORS) {
      const li = document.createElement('li');
      const st = state.get(m.url);
      const dot = st === true ? 'ok' : st === false ? 'bad' : 'wait';
      li.innerHTML = `<span class="dot ${dot}"></span>`;
      if (isHere(m)) { li.append(m.name + ' (đang dùng)'); }
      else { const a = document.createElement('a'); a.href = m.url; a.textContent = m.name; li.append(a); }
      ul.append(li);
    }
  }

  function banner(html) {
    const b = document.getElementById('mirrorBanner');
    if (!b) return;
    b.innerHTML = html; b.hidden = !html;
  }

  async function run() {
    const state = new Map();
    render(state);
    if (!navigator.onLine) {
      banner('Đang ngoại tuyến, bạn đang dùng bản đã lưu trên máy. Cần có mạng để nối hai máy.');
      return;
    }
    const results = await Promise.all(MIRRORS.map(async m => { const ok = await check(m.url); state.set(m.url, ok); render(state); return ok; }));
    const self = MIRRORS.find(isHere);
    // Trang này đang chạy từ bộ nhớ đệm mà máy chủ của nó không trả lời: gợi ý bản khác.
    const selfOk = self ? state.get(self.url) : await check(here);
    if (!selfOk) {
      const alt = MIRRORS.find((m, i) => results[i] && !isHere(m));
      if (alt) banner(`Máy chủ của bản này đang trục trặc. <a href="${alt.url}${location.search}">Mở bản ${alt.name}</a>`);
    } else banner('');
  }

  window.addEventListener('online', run);
  window.addEventListener('offline', run);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    // Có bản mới: tải lại trang một lần (trừ khi đang nối với máy kia).
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const s = window.__keoqua;
      if (!hadController || reloaded || (s && (s.conn || s.code))) return;
      reloaded = true; location.reload();
    });
    navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  }
  window.KEOQUA_MIRRORS = MIRRORS;
})();
