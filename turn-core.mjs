// Lấy tài khoản TURN tạm thời (máy chủ chuyển tiếp) cho Kéo Qua.
// Khoá bí mật nằm trong biến môi trường của Netlify/Vercel, không bao giờ gửi về trình duyệt.
//   Cloudflare:  CF_TURN_KEY_ID, CF_TURN_KEY_TOKEN   (miễn phí 1.000 GB)
//   Metered:     METERED_APP (vd. keoqua), METERED_API_KEY  (miễn phí 20 GB/tháng)
const ORIGINS = ['https://keoqua.netlify.app', 'https://keoqua.vercel.app', 'https://vuuminhphuoc.github.io'];

export function corsHeaders(origin) {
  const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (origin && (ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
  }
  return h;
}

export function originAllowed(origin) {
  return !origin || ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

export async function getIceServers(env) {
  const id = env.CF_TURN_KEY_ID, tok = env.CF_TURN_KEY_TOKEN;
  if (id && tok) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 4 * 3600 }),
      });
      if (r.ok) {
        const j = await r.json();
        // Bỏ cổng 53: trình duyệt hay chặn cổng này và làm chậm việc dò đường.
        const servers = (j.iceServers || []).map(s => ({ ...s, urls: [].concat(s.urls).filter(u => !/:53(\?|$)/.test(u)) })).filter(s => s.urls.length);
        if (servers.length) return { source: 'cloudflare', iceServers: servers };
      }
    } catch (_) {}
  }
  const app = env.METERED_APP, key = env.METERED_API_KEY;
  if (app && key && /^[a-z0-9-]+$/i.test(app)) {
    try {
      const r = await fetch(`https://${app}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`);
      if (r.ok) {
        const j = await r.json();
        if (Array.isArray(j) && j.length) return { source: 'metered', iceServers: j };
      }
    } catch (_) {}
  }
  return null;
}
