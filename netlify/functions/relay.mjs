// Đường dự phòng của Kéo Qua: khi hai máy thấy nhau mà mạng chặn nối thẳng (WebRTC),
// dữ liệu đi qua hàm này. Mỗi máy có một hộp thư riêng; máy kia gửi vào, máy này lấy ra.
// Thư được xoá ngay khi lấy, và hàm relay-clean xoá thư bỏ quên sau 10 phút.
import { getStore } from '@netlify/blobs';

const ORIGINS = ['https://keoqua.netlify.app', 'https://keoqua.vercel.app', 'https://vuuminhphuoc.github.io'];
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const BOX = /^\d{4}-(host|[a-z0-9]{8,24})$/;
const MAX_BODY = 4.6e6;     // dưới giới hạn 6 MB của hàm
const MAX_OUT = 4e6;
const MAX_AGE = 10 * 60e3;

const store = () => getStore({ name: 'keoqua-relay', consistency: 'strong' });

function headers(origin) {
  const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (origin && (ORIGINS.includes(origin) || LOCAL.test(origin))) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  return h;
}
const reply = (status, body, h) => new Response(JSON.stringify(body), { status, headers: h });

export default async (req) => {
  const origin = req.headers.get('origin');
  const h = headers(origin);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  if (origin && !ORIGINS.includes(origin) && !LOCAL.test(origin)) return reply(403, { error: 'origin' }, h);
  const url = new URL(req.url);
  const box = url.searchParams.get('box') || '';
  if (!BOX.test(box)) return reply(400, { error: 'box' }, h);
  const st = store();

  if (req.method === 'POST') {
    const seq = url.searchParams.get('s') || '';
    const from = url.searchParams.get('from') || '';
    const sm = /^([ab])(\d{1,9})$/.exec(seq);
    if (!sm || !/^[a-z0-9]{8,24}$/.test(from)) return reply(400, { error: 'seq' }, h);
    const text = await req.text();
    if (text.length > MAX_BODY) return reply(413, { error: 'size' }, h);
    let list;
    try { list = JSON.parse(text); } catch (_) { return reply(400, { error: 'json' }, h); }
    if (!Array.isArray(list) || !list.every(x => typeof x === 'string')) return reply(400, { error: 'json' }, h);
    // Khoá theo thứ tự gửi. Gửi lại cùng số thứ tự thì ghi đè, không nhân đôi. Giờ gửi để dọn thư cũ.
    // Làn a: tin nhỏ (kéo, căn vị trí). Làn b: dữ liệu ảnh.
    await st.setJSON(`${box}/${sm[1]}${sm[2].padStart(9, '0')}-${from}`, list, { metadata: { t: Date.now() } });
    return reply(200, { ok: true }, h);
  }

  if (req.method === 'GET') {
    const lane = url.searchParams.get('lane') || '';
    if (lane && !/^[ab]$/.test(lane)) return reply(400, { error: 'lane' }, h);
    // wait: giữ yêu cầu tối đa vài giây cho tới khi có thư, để thư tới gần như ngay mà ít lượt gọi.
    const wait = Math.min(6000, Math.max(0, parseInt(url.searchParams.get('wait') || '0', 10) || 0));
    const cap = lane === 'a' ? 5e5 : MAX_OUT;
    const until = Date.now() + wait;
    let keys = [];
    for (;;) {
      const { blobs } = await st.list({ prefix: box + '/' + lane });
      keys = blobs.map(b => b.key).sort().slice(0, lane === 'a' ? 60 : 4);
      if (keys.length || Date.now() >= until) break;
      await new Promise(r => setTimeout(r, 120));
    }
    const got = await Promise.all(keys.map(k => st.getWithMetadata(k, { type: 'json' }).catch(() => null)));
    const out = [], done = [];
    let size = 0;
    for (let i = 0; i < keys.length; i++) {
      const e = got[i];
      const fresh = e && e.metadata && Date.now() - e.metadata.t < MAX_AGE;
      if (fresh && Array.isArray(e.data)) {
        const n = e.data.reduce((a, x) => a + x.length, 0);
        if (out.length && size + n > cap) break;   // phần còn lại để lần lấy sau
        out.push({ k: keys[i].slice(box.length + 1), m: e.data }); size += n;
      }
      done.push(keys[i]);
    }
    await Promise.all(done.map(k => st.delete(k)));
    return reply(200, { b: out }, h);
  }
  return reply(405, { error: 'method' }, h);
};

export const config = { path: '/api/relay' };
