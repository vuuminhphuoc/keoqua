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
    if (!/^\d{1,9}$/.test(seq) || !/^[a-z0-9]{8,24}$/.test(from)) return reply(400, { error: 'seq' }, h);
    const text = await req.text();
    if (text.length > MAX_BODY) return reply(413, { error: 'size' }, h);
    let list;
    try { list = JSON.parse(text); } catch (_) { return reply(400, { error: 'json' }, h); }
    if (!Array.isArray(list) || !list.every(x => typeof x === 'string')) return reply(400, { error: 'json' }, h);
    // Khoá theo thứ tự gửi. Gửi lại cùng số thứ tự thì ghi đè, không nhân đôi. Giờ gửi để dọn thư cũ.
    await st.setJSON(`${box}/${seq.padStart(9, '0')}-${from}`, list, { metadata: { t: Date.now() } });
    return reply(200, { ok: true }, h);
  }

  if (req.method === 'GET') {
    const { blobs } = await st.list({ prefix: box + '/' });
    const keys = blobs.map(b => b.key).sort();
    const out = [];
    let size = 0;
    for (const key of keys) {
      const e = await st.getWithMetadata(key, { type: 'json' });
      const fresh = e && e.metadata && Date.now() - e.metadata.t < MAX_AGE;
      if (fresh && Array.isArray(e.data)) {
        const n = e.data.reduce((a, x) => a + x.length, 0);
        if (out.length && size + n > MAX_OUT) break;   // phần còn lại để lần lấy sau
        out.push({ k: key.slice(box.length + 1), m: e.data }); size += n;
      }
      await st.delete(key);
    }
    return reply(200, { b: out }, h);
  }
  return reply(405, { error: 'method' }, h);
};

export const config = { path: '/api/relay' };
