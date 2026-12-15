// Đường dự phòng của Kéo Qua: khi mạng chặn nối thẳng (WebRTC), dữ liệu đi qua đây.
// Chạy ở máy chủ biên gần người dùng (Việt Nam thường vào Singapore), thư lưu ở Singapore,
// nên mỗi lượt đi về nhanh hơn nhiều so với hàm ở Mỹ.
// Mỗi máy có một hộp thư riêng; máy kia gửi vào, máy này lấy ra. Thư xoá ngay khi lấy,
// và hàm relay-clean xoá thư bỏ quên sau 10 phút.
import { getStore } from '@netlify/blobs';

const ORIGINS = ['https://keoqua.netlify.app', 'https://keoqua.vercel.app', 'https://vuuminhphuoc.github.io'];
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const BOX = /^\d{4}-(host|[a-z0-9]{8,24})$/;
const MAX_BODY = 1.5e6;
const MAX_AGE = 10 * 60e3;
const POLL = 200;

const store = () => getStore({ name: 'keoqua-relay', consistency: 'strong', region: 'ap-southeast-1' });

function headers(origin, extra) {
  const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin', ...extra };
  if (origin && (ORIGINS.includes(origin) || LOCAL.test(origin))) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
    h['Access-Control-Expose-Headers'] = 'Server-Timing';
  }
  return h;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

export default async (req) => {
  const t0 = Date.now();
  const origin = req.headers.get('origin');
  const reply = (status, body, extra) => new Response(typeof body === 'string' ? body : JSON.stringify(body),
    { status, headers: headers(origin, { 'Server-Timing': `relay;dur=${Date.now() - t0}`, ...extra }) });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: headers(origin) });
  if (origin && !ORIGINS.includes(origin) && !LOCAL.test(origin)) return reply(403, { error: 'origin' });
  const url = new URL(req.url);
  const box = url.searchParams.get('box') || '';
  if (!BOX.test(box)) return reply(400, { error: 'box' });
  const st = store();

  if (req.method === 'POST') {
    const sm = /^([ab])(\d{1,9})$/.exec(url.searchParams.get('s') || '');
    const from = url.searchParams.get('from') || '';
    if (!sm || !/^[a-z0-9]{8,24}$/.test(from)) return reply(400, { error: 'seq' });
    const text = await req.text();
    if (text.length > MAX_BODY) return reply(413, { error: 'size' });
    let list;
    try { list = JSON.parse(text); } catch (_) { return reply(400, { error: 'json' }); }
    if (!Array.isArray(list) || !list.every(x => typeof x === 'string')) return reply(400, { error: 'json' });
    // Khoá theo thứ tự gửi; gửi lại cùng số thì ghi đè, không nhân đôi. Làn a: tin nhỏ. Làn b: dữ liệu ảnh.
    // Lưu nguyên văn bản đã kiểm tra, để lúc lấy ra khỏi phải phân tích lại.
    await st.set(`${box}/${sm[1]}${sm[2].padStart(9, '0')}-${from}`, text, { metadata: { t: Date.now() } });
    return reply(200, { ok: true });
  }

  if (req.method === 'GET') {
    const lane = url.searchParams.get('lane') || '';
    if (lane && !/^[ab]$/.test(lane)) return reply(400, { error: 'lane' });
    // wait: giữ yêu cầu tối đa vài giây cho tới khi có thư, để thư tới gần như ngay mà ít lượt gọi.
    const wait = Math.min(6000, Math.max(0, parseInt(url.searchParams.get('wait') || '0', 10) || 0));
    const cap = lane === 'a' ? 3e5 : 1.6e6;
    const until = Date.now() + wait;
    let keys = [], rounds = 0;
    for (;;) {
      rounds++;
      const { blobs } = await st.list({ prefix: box + '/' + lane });
      keys = blobs.map(b => b.key).sort().slice(0, lane === 'a' ? 60 : 3);
      if (keys.length || Date.now() + POLL >= until) break;
      await sleep(POLL);
    }
    const got = await Promise.all(keys.map(k => st.getWithMetadata(k, { type: 'text' }).then(v => v, () => undefined)));
    const parts = [], done = [];
    let size = 0;
    for (let i = 0; i < keys.length; i++) {
      const e = got[i];
      if (e === undefined) break;                 // đọc lỗi: giữ lại thư này và thư sau nó cho lần lấy sau
      if (e === null) { done.push(keys[i]); continue; }   // đã bị xoá
      const fresh = e.metadata && Date.now() - e.metadata.t < MAX_AGE;
      if (fresh) {
        if (parts.length && size + e.data.length > cap) break;   // phần còn lại để lần lấy sau
        parts.push(`{"k":${JSON.stringify(keys[i].slice(box.length + 1))},"m":${e.data}}`);
        size += e.data.length;
      }
      done.push(keys[i]);
    }
    await Promise.all(done.map(k => st.delete(k).catch(() => {})));
    return reply(200, `{"b":[${parts.join(',')}]}`, { 'X-Rounds': String(rounds) });
  }
  return reply(405, { error: 'method' });
};

export const config = { path: '/api/relay' };
