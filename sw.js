// Kéo Qua · service worker: lưu ứng dụng để mở được khi mạng hoặc máy chủ trục trặc.
const VERSION = 'keoqua-v7';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'mirrors.js', 'rtcdiag.js', 'icon.svg', 'manifest.webmanifest',
  'vendor/peerjs.min.js', 'vendor/qrcode.js', 'vendor/trystero-nostr.min.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function timeout(ms) { return new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)); }

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;           // không đụng tới máy chủ bắt tay
  if (url.pathname.endsWith('/health.json')) return;     // luôn hỏi thẳng máy chủ
  if (url.pathname.includes('/api/')) return;            // tài khoản TURN luôn lấy mới

  if (req.mode === 'navigate') {
    // Ưu tiên mạng (tối đa 4 giây), lỗi thì dùng bản đã lưu.
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      try {
        const res = await Promise.race([fetch(req), timeout(4000)]);
        if (res && res.ok) cache.put('index.html', res.clone());
        return res;
      } catch (_) {
        return (await cache.match('index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  // Tệp tĩnh: ưu tiên bản mới trên mạng (tối đa 4 giây), lỗi thì dùng bản đã lưu.
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const res = await Promise.race([fetch(req), timeout(4000)]);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch (_) {
      return (await cache.match(req, { ignoreSearch: true })) || Response.error();
    }
  })());
});
