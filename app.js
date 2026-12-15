/*!
 * Kéo Qua: kéo ảnh liền mạch giữa hai điện thoại.
 * Tác giả: Phước (https://github.com/vuuminhphuoc · https://vuuminhphuoc-portfolio.netlify.app)
 * MIT License.
 */
'use strict';
(() => {
  // ───────────────────────── Hằng số & tiện ích ─────────────────────────
  const PREFIX = 'keoqua-phuoc-v1-';
  const PAL = ['#2f7bff', '#38d9ff', '#9a6bff', '#ff4fa0', '#ff9a3c'];
  const PAL_RGB = PAL.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
  const OPP = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
  const SIDE_VI = { left: 'bên trái', right: 'bên phải', top: 'phía trên', bottom: 'phía dưới' };
  const CHUNK = 16 * 1024 - 8;
  const isAndroid = /Android/i.test(navigator.userAgent);

  const $ = (s, r = document) => r.querySelector(s);
  const now = () => performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rgba = (k, a) => { const c = PAL_RGB[((k % 5) + 5) % 5]; return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
  const vibrate = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (_) {} };
  const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
  const isHorizontal = side => side === 'left' || side === 'right';

  // ───────────────────────── Trạng thái ─────────────────────────
  const S = {
    screen: 'home',
    peer: null, conn: null, isHost: false, code: null,
    me: { w: innerWidth, h: innerHeight },
    nb: null,            // kích thước màn hình máy kia
    layout: null,        // { side: cạnh của máy này đang kề máy kia, s: độ lệch dọc theo cạnh }
    rtt: 60,
    items: [], nextId: 1,
    xferBase: Math.floor(Math.random() * 4e5) * 1000, xferSeq: 0,
    received: new Map(),
    drag: null,          // phiên kéo hiện tại
    card: { cx: 0, cy: 0, sc: 1, rot: 0, tcx: 0, tcy: 0, tsc: 1, trot: 0, vis: false, k: .5 },
    finger: null, lastFinger: null, vx: 0,
    glow: { i: 0, a: 0, ti: 0, ta: 0 },
    flash: 0, flashSide: null,
    ripples: [], trails: [],
    cal: { local: [], remote: [], lock: 0, timer: 0 },
  };

  // ───────────────────────── DOM ─────────────────────────
  const fx = $('#fx'), ctx = fx.getContext('2d');
  const cardEl = $('#card'), cardImg = $('#card img');
  const hintEl = $('#hint'), toastEl = $('#toast');
  const gallery = $('#gallery'), trayList = $('#trayList');

  function show(name) {
    document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === name));
    S.screen = name;
    if (name === 'calib') {
      $('#calib').classList.remove('done');
      $('#calibTitle').textContent = 'Cho hai máy “thấy” nhau';
      $('#manualPad').hidden = true;
      S.cal.local = []; S.cal.remote = [];
    }
    if (name === 'main') updatePill();
  }

  let toastT = 0;
  function toast(msg, ms = 2200) {
    toastEl.textContent = msg; toastEl.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  function lobbyStatus(text, kind = '') {
    const el = $('#lobbyStatus');
    el.className = 'status ' + kind;
    el.querySelector('span').textContent = text;
  }

  function updatePill() {
    const pill = $('#pill'), span = pill.querySelector('span');
    const ok = S.conn && S.conn.open;
    pill.classList.toggle('off', !ok);
    span.textContent = !ok ? 'Mất kết nối' : (S.layout ? `Máy kia ở ${SIDE_VI[S.layout.side]}` : 'Đã nối, chưa căn vị trí') + (S.conn.kind === 'relay' ? ' · qua máy chủ' : '');
  }

  // ───────────────────────── Kết nối (WebRTC, hai đường bắt tay dự phòng) ─────────────────────────
  // Hai máy bắt tay qua hai đường cùng lúc: máy chủ PeerJS và mạng relay Nostr (Trystero).
  // Đường nào nối được trước thì dùng đường đó; dữ liệu sau đó đi thẳng giữa hai máy.
  // Mã phòng không phụ thuộc tên miền, nên hai máy mở hai bản (Netlify, Vercel, GitHub Pages) vẫn nối được.
  const APP_ID = 'keoqua-phuoc-v1';
  // Máy chủ STUN/TURN. TURN là máy chủ chuyển tiếp, giúp hai máy nối được khi mạng (4G, Wi‑Fi chặn
  // máy với máy) không cho nối thẳng. Máy chủ TURN công cộng miễn phí không đáng tin, nên app lấy
  // tài khoản TURN tạm thời từ hàm /api/turn (Cloudflare hoặc Metered, cài trong biến môi trường).
  const BASE_ICE = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
    { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
  ];
  let ICE = BASE_ICE.slice(), turnSource = null;
  const TURN_APIS = (() => {
    const list = [];
    if (/\.(netlify|vercel)\.app$/.test(location.hostname)) list.push(location.origin + '/api/turn');
    for (const u of ['https://keoqua.netlify.app/api/turn', 'https://keoqua.vercel.app/api/turn']) if (!list.includes(u)) list.push(u);
    return list;
  })();
  async function loadTurn() {
    try {
      const c = JSON.parse(sessionStorage.getItem('keoqua-turn') || 'null');
      if (c && c.exp > Date.now()) { ICE = BASE_ICE.concat(c.iceServers); turnSource = c.source; return; }
    } catch (_) {}
    for (const url of TURN_APIS) {
      try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
        const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' }); clearTimeout(t);
        if (!r.ok) continue;
        const j = await r.json();
        if (!Array.isArray(j.iceServers) || !j.iceServers.length) continue;
        ICE = BASE_ICE.concat(j.iceServers); turnSource = j.source || 'turn';
        try { sessionStorage.setItem('keoqua-turn', JSON.stringify({ iceServers: j.iceServers, source: turnSource, exp: Date.now() + 3 * 3600e3 })); } catch (_) {}
        return;
      } catch (_) {}
    }
  }
  const turnReady = loadTurn();
  window.__keoquaIce = () => ({ source: turnSource, ice: ICE });
  // Chờ lấy TURN tối đa 4 giây rồi mới mở phòng, để cả hai máy cùng có máy chủ chuyển tiếp.
  const waitTurn = () => Promise.race([turnReady, new Promise(r => setTimeout(r, 4000))]);
  // Trạng thái từng đường bắt tay, hiện cho người dùng thấy đang kẹt ở đâu.
  const sig = { peerjs: 'wait', nostr: 'wait' };
  const SIG_VI = {
    wait: 'đang kết nối…', ok: 'sẵn sàng', noroom: 'chưa thấy phòng', found: 'đã thấy máy kia, đang nối…',
    ice: 'thấy máy kia nhưng mạng chặn kết nối', fail: 'không tới được máy chủ',
  };
  let cands = [], room = null, roomT = null, pjRetry = null, wake = null;

  function resetPeer() {
    clearTimeout(pjRetry);
    for (const T of cands) { try { T.close(); } catch (_) {} }
    cands = [];
    try { S.peer && S.peer.destroy(); } catch (_) {}
    try { room && room.leave(); } catch (_) {}
    room = null; roomT = null;
    S.conn = null; S.peer = null; S.layout = null; S.nb = null; S.redial = null;
    foundAt = 0;
    stopRelayTimer(); relayT = null; relayNote = '';
    sig.peerjs = sig.nostr = 'wait';
  }

  function sigText() {
    const t = `PeerJS: ${SIG_VI[sig.peerjs]} · Nostr: ${SIG_VI[sig.nostr]}`;
    return relayNote ? `${t}\nĐường dự phòng qua máy chủ: ${relayNote}` : t;
  }
  let lobbyBase = '';
  function lobbyWaiting(base) {
    if (base) lobbyBase = base;
    if (S.conn) return;
    const bad = sig.peerjs === 'fail' && sig.nostr === 'fail';
    lobbyStatus(bad ? 'Không tới được máy chủ bắt tay nào. Kiểm tra mạng rồi thử lại.' : `${lobbyBase}\n${sigText()}`, bad ? 'err' : '');
    const box = $('#lanBox');
    const stuck = foundAt && Date.now() - foundAt > 10000;
    if (box) box.hidden = lanOpen || !(sig.peerjs === 'ice' || sig.nostr === 'ice' || stuck);
    showDiag();
  }
  // Dòng chi tiết nhỏ dưới cùng màn hình chờ, để chụp gửi khi báo lỗi.
  const APP_VER = 'v8';
  function showDiag() {
    const el = $('#rtcDiag');
    if (!el || S.screen !== 'lobby') return;
    el.textContent = `Bản ${APP_VER} · micro ${lanOpen ? 'có' : 'chưa'} · TURN ${turnSource || 'không'} · dự phòng ${relayNote || 'chưa dùng'}` + (window.__kqDiag ? '\n' + window.__kqDiag() : '');
  }
  window.addEventListener('keoqua-rtc', () => showDiag());

  // Thấy máy kia mà hơn 10 giây chưa nối được cũng coi như mạng chặn, để hiện nút nối trong Wi‑Fi sớm.
  let foundAt = 0;
  function setSig(k, v) {
    if (sig[k] === v) return;
    sig[k] = v;
    if (v === 'found' && !foundAt) { foundAt = Date.now(); setTimeout(lobbyWaiting, 10500); scheduleRelay(7000); }
    if (v === 'ice') scheduleRelay(1000);
    lobbyWaiting();
  }

  // ── Nối trong cùng Wi‑Fi ──
  // Safari và Chrome thay địa chỉ của máy trong mạng nhà bằng một tên ẩn (.local). Nhiều modem không
  // chuyển tên đó giữa các máy, và cũng không cho đi vòng ra Internet rồi quay về, nên hai máy cùng
  // Wi‑Fi vẫn không tìm được đường. Khi trang đã được quyền micro hoặc camera, trình duyệt dùng địa
  // chỉ thật, nên nối thẳng được. App xin quyền một lần rồi tắt micro ngay.
  let lanOpen = false;
  async function grabMic() {
    const st = await navigator.mediaDevices.getUserMedia({ audio: true });
    st.getTracks().forEach(t => t.stop());
    lanOpen = true;
  }
  // Nếu máy đã cho quyền từ trước thì mở luôn, không hiện hộp hỏi.
  async function quietLan() {
    if (lanOpen || !navigator.mediaDevices || !navigator.permissions) return;
    try {
      const p = await navigator.permissions.query({ name: 'microphone' });
      if (p.state === 'granted') await grabMic();
    } catch (_) {}
  }
  // Thử nối lại trong cùng phòng, giữ nguyên mã và vai trò.
  function retrySameRoom() {
    const code = S.code;
    if (!code || S.conn) return;
    for (const T of cands) { try { T.close(); } catch (_) {} }
    cands = [];
    try { room && room.leave(); } catch (_) {}
    room = null; roomT = null;
    if (sig.peerjs !== 'fail') sig.peerjs = S.peer && S.peer.open ? 'ok' : 'wait';
    sig.nostr = 'wait';
    lobbyWaiting();
    if (!S.isHost && S.redial) S.redial(true);
    startNostr(code);
    scheduleRelay(8000);
  }
  $('#lanBtn').addEventListener('click', async () => {
    try { await grabMic(); }
    catch (_) { lobbyStatus('Chưa có quyền micro, nên chưa nối thẳng trong Wi‑Fi được. Mở lại trang và chọn Cho phép.', 'err'); return; }
    vibrate(15);
    retrySameRoom();
  });

  // Giữ màn hình sáng khi đang chờ hoặc đang nối, để máy tạo phòng không ngủ mất phòng.
  async function keepAwake(on) {
    try {
      if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      if (!on && wake) { await wake.release(); wake = null; }
    } catch (_) { wake = null; }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (S.code && (S.screen === 'lobby' || S.conn)) keepAwake(true);
    // Quay lại trang: nối lại máy chủ PeerJS nếu bị ngắt khi màn hình tắt.
    if (S.peer && S.peer.disconnected && !S.peer.destroyed) { try { S.peer.reconnect(); } catch (_) {} }
  });

  function wrapPeerJS(c) {
    const T = {
      kind: 'peerjs', isOpen: false,
      get open() { return T.isOpen && c.open; },
      send: x => c.send(x),
      backlog: () => (c.dataChannel ? c.dataChannel.bufferedAmount : 0) + (c.bufferSize || 0) * 16384,
      close: () => { try { c.close(); } catch (_) {} },
    };
    cands.push(T);
    // Theo dõi ICE để biết khi nào mạng chặn kết nối.
    const watchIce = () => {
      const pc = c.peerConnection;
      if (!pc) return setTimeout(watchIce, 200);
      pc.addEventListener('iceconnectionstatechange', () => {
        if (S.conn) return;
        if (pc.iceConnectionState === 'checking') setSig('peerjs', 'found');
        if (pc.iceConnectionState === 'failed') { setSig('peerjs', 'ice'); if (!S.isHost && S.redial) S.redial(); }
      });
    };
    watchIce();
    c.on('open', () => { T.isOpen = true; onTransportOpen(T); });
    c.on('data', d => onTransportData(T, d));
    c.on('close', () => { T.isOpen = false; onTransportClose(T); });
    c.on('error', e => { console.warn('peerjs conn', e); if (!S.conn && sig.peerjs === 'found') { setSig('peerjs', 'ice'); if (!S.isHost && S.redial) S.redial(); } });
    return T;
  }

  function loadScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector(`script[src="${src}"]`)) return res();
      const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }

  async function startNostr(code) {
    try {
      await loadScript('vendor/trystero-nostr.min.js');
      if (S.code !== code || S.conn) return;
      const r = TrysteroNostr.joinRoom({ appId: APP_ID, rtcConfig: { iceServers: ICE } }, 'room-' + code);
      room = r;
      const act = r.makeAction('m');
      Promise.resolve(r.ready).then(() => { if (room === r && sig.nostr === 'wait') setSig('nostr', 'ok'); }, () => { if (room === r) setSig('nostr', 'fail'); });
      r.onError(e => {
        console.warn('nostr', e);
        if (room !== r || S.conn) return;
        if (e.code === 'relay-failed' || e.code === 'identity-failed') setSig('nostr', 'fail');
        if (e.code === 'peer-connect-failed' || e.code === 'handshake-failed') setSig('nostr', 'ice');
      });
      r.onPeerJoin(({ peerId }) => {
        if (roomT && roomT.isOpen) return;
        let pending = 0;
        const T = {
          kind: 'nostr', peerId, isOpen: true,
          get open() { return T.isOpen; },
          send: x => { pending++; act.send(x, { target: peerId }).catch(() => {}).finally(() => pending--); },
          backlog: () => pending * 16384,
          close: () => { T.isOpen = false; },
        };
        roomT = T; cands.push(T);
        onTransportOpen(T);
      });
      act.onMessage((d, ctx) => { if (roomT && ctx.peerId === roomT.peerId) onTransportData(roomT, d); });
      r.onPeerLeave(({ peerId }) => { if (roomT && roomT.peerId === peerId) { roomT.isOpen = false; onTransportClose(roomT); roomT = null; } });
    } catch (e) {
      console.warn('nostr failed', e);
      setSig('nostr', 'fail');
    }
  }

  // ── Đường dự phòng qua máy chủ Kéo Qua ──
  // Khi hai máy thấy nhau mà mạng chặn nối thẳng (Wi‑Fi chặn máy với máy, 4G, máy tự chuyển giữa
  // Wi‑Fi và 4G), dữ liệu đi qua hàm /api/relay trên Netlify: mỗi máy có một hộp thư, máy kia gửi
  // vào, máy này lấy ra rồi thư bị xoá. Chậm hơn nối thẳng nhưng không cần cài gì thêm.
  const RELAY = /\.netlify\.app$/.test(location.hostname) ? location.origin + '/api/relay' : 'https://keoqua.netlify.app/api/relay';
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('');
  const b64 = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
  let relayT = null, relayTimer = null, relayDue = 0, relayNote = '';
  function setRelayNote(t) { if (relayNote !== t) { relayNote = t; lobbyWaiting(); } }
  function scheduleRelay(ms) {
    if (relayT || S.conn || !S.code) return;
    const due = Date.now() + ms;
    if (relayDue && relayDue <= due) return;
    clearTimeout(relayTimer); relayDue = due;
    const code = S.code;
    relayTimer = setTimeout(() => { relayDue = 0; if (S.code === code && !S.conn && !relayT && S.screen === 'lobby') startRelay(code); }, ms);
  }
  function stopRelayTimer() { clearTimeout(relayTimer); relayDue = 0; }

  function startRelay(code) {
    const me = rid(), started = Date.now(), seen = new Set();
    let inbox = `${code}-${S.isHost ? 'host' : me}`, outbox = S.isHost ? null : `${code}-host`;
    let alive = true, peerTok = null, lastRx = Date.now(), lastTx = 0, fails = 0, bulkWant = 0;
    // Hai làn: làn "a" cho tin nhỏ (kéo, căn vị trí) đi ngay; làn "b" cho dữ liệu ảnh, để ảnh lớn
    // không chặn hiệu ứng kéo.
    const lanes = { a: { q: [], bytes: 0, seq: 0, busy: false }, b: { q: [], bytes: 0, seq: 0, busy: false } };
    const T = {
      kind: 'relay', isOpen: false,
      get open() { return T.isOpen && alive; },
      send: x => {
        if (typeof x !== 'string') return push('b', 'B' + b64(x instanceof ArrayBuffer ? x : x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength)));
        push(/^\{"t":"f(end|data)"/.test(x) ? 'b' : 'a', 'S' + x);
      },
      backlog: () => lanes.b.bytes,
      close: () => {
        if (!alive) return;
        alive = false; T.isOpen = false; clearInterval(timer);
        if (outbox && peerTok) { try { navigator.sendBeacon(`${RELAY}?box=${outbox}&from=${me}&s=a${++lanes.a.seq}`, JSON.stringify(['Cbye'])); } catch (_) {} }
        if (relayT === T) relayT = null;
      },
    };
    relayT = T; cands.push(T);
    setRelayNote('đang thử');
    const lost = () => { if (!alive) return; T.close(); onTransportClose(T); };
    function push(lane, e) {
      if (!alive) return;
      const L = lanes[lane];
      // Chỉ cần vị trí kéo mới nhất; bỏ các vị trí cũ chưa gửi đi.
      if (e.startsWith('S{"t":"pos"')) for (let i = L.q.length - 1; i >= 0; i--) if (L.q[i].startsWith('S{"t":"pos"')) { L.bytes -= L.q[i].length; L.q.splice(i, 1); }
      L.q.push(e); L.bytes += e.length; flush(lane);
    }
    async function flush(lane) {
      const L = lanes[lane];
      if (L.busy || !outbox) return;
      L.busy = true;
      while (alive && L.q.length && outbox) {
        let n = 0, size = 0;
        const cap = lane === 'a' ? 2e5 : 1.2e6;
        while (n < L.q.length && (n === 0 || size + L.q[n].length < cap)) size += L.q[n++].length;
        const batch = L.q.splice(0, n), s = lane + (++L.seq);   // tách khỏi hàng chờ trước khi gửi
        let ok = false;
        for (let tries = 0; alive && !ok && tries < 8; tries++) {
          try {
            const r = await fetch(`${RELAY}?box=${outbox}&from=${me}&s=${s}`, { method: 'POST', body: JSON.stringify(batch), cache: 'no-store' });
            ok = r.ok;
          } catch (_) {}
          if (!ok) await sleep(600 + tries * 600);
        }
        L.bytes -= size;
        if (!ok) { setRelayNote('không tới được máy chủ'); lost(); break; }
        lastTx = Date.now();
      }
      L.busy = false;
    }
    function take(e) {
      const k = e[0], v = e.slice(1);
      if (k === 'C') {
        if (v.startsWith('hi:') && S.isHost) {
          const g = v.slice(3);
          if (peerTok || !/^[a-z0-9]{8,24}$/.test(g)) return;
          peerTok = g; outbox = `${code}-${g}`; inbox = `${code}-${me}`;
          push('a', 'Cok:' + me);
          T.isOpen = true; setRelayNote('đã thấy máy kia'); onTransportOpen(T); loops();
        } else if (v.startsWith('ok:') && !S.isHost && !T.isOpen) {
          const h = v.slice(3);
          if (!/^[a-z0-9]{8,24}$/.test(h)) return;
          peerTok = h; outbox = `${code}-${h}`;
          T.isOpen = true; setRelayNote('đã nối'); onTransportOpen(T); loops();
        } else if (v === 'bye') lost();
        else if (v === 'bulk') bulkWant = Date.now() + 20000;
        return;
      }
      if (!T.isOpen) return;
      if (k === 'S') {
        // Có ảnh sắp tới: bắt đầu lấy làn dữ liệu ảnh.
        if (v.startsWith('{"t":"fstart"')) bulkWant = Date.now() + 20000;
        onTransportData(T, v);
      } else if (k === 'B') { bulkWant = Date.now() + 20000; onTransportData(T, unb64(v)); }
    }
    async function get(lane, wait) {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), wait + 8000);
      try {
        const r = await fetch(`${RELAY}?box=${inbox}${lane ? '&lane=' + lane : ''}${wait ? '&wait=' + wait : ''}`, { cache: 'no-store', signal: ctl.signal });
        if (!r.ok) throw new Error('relay ' + r.status);
        const j = await r.json();
        fails = 0;
        let got = false;
        for (const b of j.b || []) {
          if (seen.has(b.k)) continue;
          seen.add(b.k); got = true;
          for (const e of b.m) if (alive && typeof e === 'string') take(e);
        }
        if (got) lastRx = Date.now();
        return got;
      } finally { clearTimeout(tm); }
    }
    // Trước khi nối: hỏi hộp thư vài giây một lần.
    (async () => {
      while (alive && !T.isOpen) {
        try { await get('', 0); } catch (_) { if (++fails >= 4) setRelayNote('không tới được máy chủ'); }
        if (!alive || T.isOpen) return;
        if (Date.now() - started > 10 * 60e3) { lost(); return; }
        await sleep(1200);
      }
    })();
    // Khi đã nối: máy chủ giữ yêu cầu tới khi có thư (tối đa vài giây), nên thư tới gần như ngay.
    let looping = false;
    function loops() {
      if (looping) return;
      looping = true;
      (async () => {
        while (alive) {
          try { await get('a', 6000); } catch (_) { if (++fails >= 4) setRelayNote('không tới được máy chủ'); await sleep(1000); }
          if (alive && Date.now() - lastRx > 30000) { lost(); return; }
        }
      })();
      (async () => {
        while (alive) {
          if (Date.now() > bulkWant) { await sleep(150); continue; }
          try { await get('b', 4000); } catch (_) { await sleep(1000); }
        }
      })();
    }
    // Máy vào phòng chào máy tạo phòng vài giây một lần cho tới khi được trả lời.
    // Khi đã nối: gửi tín hiệu còn sống, để biết máy kia đóng trang.
    const timer = setInterval(() => {
      if (!alive) return;
      if (!T.isOpen && !S.isHost) push('a', 'Chi:' + me);
      if (T.isOpen && Date.now() - lastTx > 5000) push('a', 'Ck');
    }, 4000);
    if (!S.isHost) push('a', 'Chi:' + me);
    return T;
  }
  addEventListener('pagehide', () => { if (S.conn && S.conn.kind === 'relay') S.conn.close(); });

  function newPeer(id) {
    const opts = { debug: 1, config: { iceServers: ICE } };
    return id ? new Peer(id, opts) : new Peer(opts);
  }

  function hostRoom() {
    resetPeer();
    S.isHost = true;
    const code = S.code = String(1000 + Math.floor(Math.random() * 9000));
    show('lobby'); $('#lobby').className = 'screen active host';
    $('#code').textContent = code;
    const url = location.origin + location.pathname + '?join=' + code;
    try {
      const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
      $('#qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch (_) {}
    keepAwake(true);
    lobbyWaiting('Đang chờ máy kia vào phòng. Giữ màn hình máy này sáng.');
    Promise.all([waitTurn(), quietLan()]).then(() => { if (S.code === code && S.isHost && !S.conn) openHost(code); });
  }

  function openHost(code) {
    if (typeof Peer !== 'undefined') {
      const peer = newPeer(PREFIX + code);
      S.peer = peer;
      peer.on('open', () => setSig('peerjs', 'ok'));
      peer.on('connection', c => { if (S.conn) { c.on('open', () => c.close()); return; } setSig('peerjs', 'found'); wrapPeerJS(c); });
      peer.on('disconnected', () => { if (!peer.destroyed && !S.conn) setTimeout(() => !peer.destroyed && peer.disconnected && peer.reconnect(), 1500); });
      peer.on('error', err => {
        console.warn('peerjs', err.type, err);
        if (err.type === 'unavailable-id' && !S.conn) { hostRoom(); return; }
        if (S.conn) return;
        if (['network', 'server-error', 'socket-error', 'socket-closed', 'browser-incompatible'].includes(err.type)) setSig('peerjs', 'fail');
      });
    } else setSig('peerjs', 'fail');
    startNostr(code);
    scheduleRelay(15000);
  }

  function joinRoom(code) {
    resetPeer();
    S.isHost = false; S.code = code;
    show('lobby'); $('#lobby').className = 'screen active join';
    $('#joinInput').value = code;
    keepAwake(true);
    lobbyWaiting('Đang tìm phòng ' + code);
    Promise.all([waitTurn(), quietLan()]).then(() => { if (S.code === code && !S.isHost && !S.conn && !S.peer && !room) openJoin(code); });
  }

  function openJoin(code) {
    const started = Date.now();
    setTimeout(() => {
      if (S.conn || S.code !== code) return;
      lobbyStatus(`Chưa nối được phòng ${code}.\n${sigText()}\nMáy tạo phòng cần mở sẵn mã ${code} và giữ màn hình sáng. Bấm Vào phòng để thử lại.`, 'err');
    }, 60000);
    if (typeof Peer !== 'undefined') {
      const peer = newPeer();
      S.peer = peer;
      const dial = () => {
        if (S.conn || S.code !== code || peer.destroyed) return;
        if (peer.disconnected) { try { peer.reconnect(); } catch (_) {} return; }
        wrapPeerJS(peer.connect(PREFIX + code, { reliable: true, serialization: 'raw' }));
      };
      // Nối thẳng hỏng (mạng chặn): tự gọi lại vài lần, để khi máy kia vừa cho quyền nối trong Wi‑Fi thì nối được ngay.
      let iceTries = 0;
      S.redial = now => {
        if (S.conn || S.code !== code || peer.destroyed) return;
        clearTimeout(pjRetry);
        if (now) iceTries = 0;
        if (iceTries++ < 12) pjRetry = setTimeout(dial, now ? 300 : 8000);
      };
      peer.on('open', () => { if (sig.peerjs === 'wait') setSig('peerjs', 'ok'); dial(); });
      peer.on('error', err => {
        console.warn('peerjs', err.type, err);
        if (S.conn) return;
        if (err.type === 'peer-unavailable') {
          // Phòng chưa có (máy kia chưa tạo xong, hoặc vừa mất mạng): thử lại vài lần.
          setSig('peerjs', 'noroom');
          if (Date.now() - started < 60000) { clearTimeout(pjRetry); pjRetry = setTimeout(dial, 2500); }
          return;
        }
        if (['network', 'server-error', 'socket-error', 'socket-closed', 'browser-incompatible'].includes(err.type)) setSig('peerjs', 'fail');
      });
    } else setSig('peerjs', 'fail');
    startNostr(code);
    scheduleRelay(15000);
  }

  // Chọn một đường, đóng các đường còn lại.
  function choose(T) {
    clearTimeout(pjRetry);
    S.conn = T;
    for (const o of cands) if (o !== T) o.close();
    cands = [T];
    stopRelayTimer();
    if (T.kind !== 'nostr') { try { room && room.leave(); } catch (_) {} room = null; }
    if (T.kind !== 'peerjs') { const p = S.peer; S.peer = null; try { p && p.destroy(); } catch (_) {} }
  }

  function onTransportOpen(T) {
    if (S.conn) { if (T !== S.conn) T.close(); return; }
    // Máy vào phòng quyết định đường dùng; máy tạo phòng đi theo khi nhận được lời chào.
    if (!S.isHost) { choose(T); sendHello(); connected(); }
  }

  function onTransportData(T, d) {
    if (!S.conn) {
      if (!S.isHost || typeof d !== 'string') return;
      let m; try { m = JSON.parse(d); } catch (_) { return; }
      if (m.t !== 'hello') return;
      choose(T); sendHello(); connected();
    }
    if (T !== S.conn) return;
    onData(d);
  }

  function onTransportClose(T) {
    cands = cands.filter(o => o !== T);
    if (T === S.conn) onClose();
  }

  function sendHello() { send({ t: 'hello', w: S.me.w, h: S.me.h, via: S.conn.kind }); }

  function connected() {
    lobbyStatus('Đã kết nối', 'ok');
    if (S.conn.kind === 'relay') toast('Mạng chặn nối thẳng, nên ảnh đi qua máy chủ Kéo Qua. Kéo sẽ trễ hơn một chút.', 4500);
    for (let i = 0; i < 4; i++) setTimeout(() => send({ t: 'ping', a: now() }), 150 + i * 250);
    vibrate(20);
    history.replaceState(null, '', location.pathname);
    show('calib');
    if (isAndroid) guardHistory();
  }

  function onClose() {
    toast('Máy kia đã ngắt kết nối');
    S.conn = null;
    S.layout = null;
    if (S.drag) endDrag(true);
    updatePill();
    if (S.screen === 'calib' || S.screen === 'lobby') show('home');
  }

  function send(o) {
    if (S.conn && S.conn.open) { try { S.conn.send(JSON.stringify(o)); } catch (_) {} }
  }

  function onData(d) {
    if (typeof d === 'string') {
      let m; try { m = JSON.parse(d); } catch (_) { return; }
      handle(m);
    } else if (d instanceof ArrayBuffer) onChunk(d);
    else if (d && d.buffer instanceof ArrayBuffer) onChunk(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
  }

  function handle(m) {
    switch (m.t) {
      case 'hello': case 'size': S.nb = { w: m.w, h: m.h }; updatePill(); break;
      case 'ping': send({ t: 'pong', a: m.a }); break;
      case 'pong': S.rtt = lerp(S.rtt, now() - m.a, .5); break;
      case 'edge': if (S.isHost && S.screen === 'calib') addCal('remote', m); break;
      case 'layout': applyLayout({ side: m.side, s: m.s }, false); break;
      case 'lift': onRemoteLift(m); break;
      case 'pos': onRemotePos(m); break;
      case 'hang': onRemoteHang(m); break;
      case 'capture': onRemoteCapture(m); break;
      case 'timeout': dropPending(m.id); if (S.drag && S.drag.id === m.id) onDragTimeout(false); break;
      case 'cancel': dropPending(m.id); if (S.drag && S.drag.id === m.id) { hideCard(); S.drag = null; setHint(false); S.glow.ti = 0; } break;
      case 'fabort': dropPending(m.id); break;
      case 'drop': onRemoteDrop(m); break;
      case 'fstart': onFileStart(m); break;
      case 'fend': onFileEnd(m); break;
    }
  }

  // Android: cử chỉ vuốt từ mép màn hình là "quay lại". Giữ một mục lịch sử để không rời trang.
  function guardHistory() {
    history.pushState({ keoqua: 1 }, '');
  }
  addEventListener('popstate', () => {
    if (!(S.conn && S.conn.open)) return;
    // Ngón tay trượt từ máy kia sang có thể bị hệ thống hiểu là cử chỉ quay lại.
    // Nếu đang chờ bắt ảnh thì coi như ảnh đã được kéo sang máy này.
    if (S.drag && S.drag.role === 'wait') captureFallback();
    guardHistory();
  });

  // ───────────────────────── Hệ toạ độ chung ─────────────────────────
  // Đổi một điểm trên màn hình này sang toạ độ màn hình máy kia.
  function toNb(x, y) {
    const L = S.layout, nb = S.nb || S.me;
    switch (L.side) {
      case 'right': return [x - S.me.w, y + L.s];
      case 'left': return [x + nb.w, y + L.s];
      case 'bottom': return [x + L.s, y - S.me.h];
      default: return [x + L.s, y + nb.h];
    }
  }
  const alongOf = (side, x, y) => isHorizontal(side) ? y : x;

  // Khoảng cách từ một điểm tới cạnh đang kề máy kia (âm nếu đã vượt ra ngoài).
  function distToEdge(side, x, y) {
    switch (side) {
      case 'right': return S.me.w - x;
      case 'left': return x;
      case 'bottom': return S.me.h - y;
      default: return y;
    }
  }

  function applyLayout(l, broadcast) {
    S.layout = { side: l.side, s: Math.round(l.s) };
    if (broadcast) send({ t: 'layout', side: OPP[l.side], s: -l.s });
    S.flash = 1; S.flashSide = l.side;
    vibrate([15, 40, 15]);
    updatePill();
    if (S.screen === 'calib') {
      $('#calib').classList.add('done');
      $('#calibTitle').textContent = `Máy kia ở ${SIDE_VI[l.side]}`;
      $('#calibSub').innerHTML = 'Đã căn xong. Đang mở thư viện ảnh…';
      setTimeout(() => {
        if (S.screen === 'calib') show('main');
        $('#calibSub').innerHTML = 'Đặt hai máy sát nhau. Vuốt một đường liền từ màn hình máy này sang màn hình máy kia.<br><span class="dim">Hoặc chạm cùng lúc một ngón vào mỗi máy, gần hai cạnh đang kề nhau.</span>';
      }, 1300);
    }
  }

  // ───────────────────────── Căn vị trí bằng một đường vuốt ─────────────────────────
  function edgeCands(p) {
    const fx_ = p.x / S.me.w, fy = p.y / S.me.h, out = [];
    if (fx_ < .34) out.push({ e: 'left', a: p.y, d: Math.max(0, fx_) });
    if (fx_ > .66) out.push({ e: 'right', a: p.y, d: Math.max(0, 1 - fx_) });
    if (fy < .24) out.push({ e: 'top', a: p.x, d: Math.max(0, fy) });
    if (fy > .76) out.push({ e: 'bottom', a: p.x, d: Math.max(0, 1 - fy) });
    return out;
  }

  function calEvent(kind, p) {
    const cands = edgeCands(p);
    if (!cands.length) return;
    if (S.isHost) addCal('local', { kind, cands });
    else send({ t: 'edge', kind, cands });
  }

  function addCal(where, ev) {
    if (now() < S.cal.lock) return;
    ev.time = where === 'remote' ? now() - S.rtt / 2 : now();
    S.cal[where].push(ev);
    clearTimeout(S.cal.timer);
    S.cal.timer = setTimeout(matchCal, 180);
  }

  function matchCal() {
    const t = now();
    S.cal.local = S.cal.local.filter(e => t - e.time < 1600);
    S.cal.remote = S.cal.remote.filter(e => t - e.time < 1600);
    let best = null;
    for (const L of S.cal.local) for (const R of S.cal.remote) {
      const dt = Math.abs(L.time - R.time);
      if (dt > 800) continue;
      for (const cl of L.cands) for (const cr of R.cands) {
        if (OPP[cl.e] !== cr.e) continue;
        const score = cl.d + cr.d + dt / 1600 + (L.kind === 'end' || R.kind === 'end' ? 0 : .05);
        if (!best || score < best.score) best = { score, cl, cr };
      }
    }
    if (!best) return;
    S.cal.local = []; S.cal.remote = []; S.cal.lock = now() + 1500;
    applyLayout({ side: best.cl.e, s: best.cr.a - best.cl.a }, true);
  }

  // ───────────────────────── Ảnh trong thư viện ─────────────────────────
  function loadImg(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im); im.onerror = rej; im.src = src;
    });
  }

  function scaled(img, max, q, asData) {
    const r = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * r));
    c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * r));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    if (asData) return c.toDataURL('image/jpeg', q);
    return new Promise(res => c.toBlob(res, 'image/jpeg', q));
  }

  async function addItem(blob, name) {
    const src = URL.createObjectURL(blob);
    let img;
    try { img = await loadImg(src); } catch (_) { URL.revokeObjectURL(src); toast('Không đọc được ảnh ' + name); return; }
    const aspect = (img.naturalWidth || 1) / (img.naturalHeight || 1);
    const tb = await scaled(img, 480, .82);
    let thumbData = scaled(img, 220, .72, true);
    if (thumbData.length > 46000) thumbData = scaled(img, 160, .6, true);
    URL.revokeObjectURL(src);
    const item = {
      id: S.nextId++, name: name || ('anh-' + Date.now() + '.jpg'), type: blob.type || 'image/jpeg',
      size: blob.size, blob, aspect, thumbURL: URL.createObjectURL(tb), thumbData,
    };
    S.items.push(item);
    const tile = document.createElement('div');
    tile.className = 'tile'; tile.dataset.id = item.id;
    tile.innerHTML = `<img alt="" draggable="false" src="${item.thumbURL}">`;
    $('#addTile').after(tile);
    return item;
  }

  $('#fileInput').addEventListener('change', async e => {
    const files = [...e.target.files];
    for (const f of files) await addItem(f, f.name);
    e.target.value = '';
    if (files.length) toast(`Đã thêm ${files.length} ảnh`);
  });

  // Vài tấm ảnh mẫu vẽ bằng code (generative art) để thử ngay khi chưa chọn ảnh.
  function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
  function demoArt(k, W = 720, H = 960) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), R = rng(k * 7919 + 17);
    const bg = g.createLinearGradient(0, 0, W, H);
    const pal = [...PAL].sort(() => R() - .5);
    if (k === 0) { // Dòng chảy
      g.fillStyle = '#0b0b18'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter'; g.lineWidth = 1.4;
      for (let i = 0; i < 900; i++) {
        let x = R() * W, y = R() * H; g.strokeStyle = rgba(Math.floor(y / H * 5), .16); g.beginPath(); g.moveTo(x, y);
        for (let s = 0; s < 60; s++) { const a = Math.sin(x * .006) * 2 + Math.cos(y * .005) * 2; x += Math.cos(a) * 4; y += Math.sin(a) * 4; g.lineTo(x, y); }
        g.stroke();
      }
    } else if (k === 1) { // Hoàng hôn
      bg.addColorStop(0, '#2b1055'); bg.addColorStop(.55, '#ff4fa0'); bg.addColorStop(1, '#ff9a3c');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      g.fillStyle = '#ffe3b0'; g.beginPath(); g.arc(W / 2, H * .55, W * .22, 0, 7); g.fill();
      for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(43,16,85,${.35 + i * .07})`; g.fillRect(0, H * .55 + i * 22 + i * i * 3, W, 8 + i * 2); }
      g.fillStyle = '#1a0a33'; g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 20) g.lineTo(x, H * .78 + Math.sin(x * .01) * 40 + Math.sin(x * .031) * 18);
      g.lineTo(W, H); g.fill();
    } else if (k === 2) { // Vòng tròn
      g.fillStyle = '#f3efe6'; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 26; i++) {
        const x = R() * W, y = R() * H, r = 20 + R() * 150;
        g.strokeStyle = pal[i % 5]; g.lineWidth = 3 + R() * 10;
        for (let j = 0; j < 4; j++) { g.globalAlpha = .9 - j * .2; g.beginPath(); g.arc(x, y, r + j * 18, 0, 7); g.stroke(); }
      }
      g.globalAlpha = 1;
    } else if (k === 3) { // Sóng
      g.fillStyle = '#081226'; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 14; i++) {
        const y0 = H * .15 + i * H * .06;
        const lg = g.createLinearGradient(0, 0, W, 0);
        lg.addColorStop(0, rgba(i, .9)); lg.addColorStop(1, rgba(i + 2, .9));
        g.fillStyle = lg; g.globalAlpha = .55; g.beginPath(); g.moveTo(0, H);
        for (let x = 0; x <= W; x += 10) g.lineTo(x, y0 + Math.sin(x * .012 + i) * 30 + Math.sin(x * .004 + i * 2) * 50);
        g.lineTo(W, H); g.fill();
      }
      g.globalAlpha = 1;
    } else if (k === 4) { // Lưới xoay
      g.fillStyle = '#111'; g.fillRect(0, 0, W, H);
      const n = 9, s = W / n;
      for (let y = 0; y < H / s; y++) for (let x = 0; x < n; x++) {
        g.save(); g.translate(x * s + s / 2, y * s + s / 2); g.rotate((x + y) * .18 + R() * .3);
        g.fillStyle = pal[(x + y) % 5]; g.globalAlpha = .85; g.fillRect(-s * .32, -s * .32, s * .64, s * .64); g.restore();
      }
      g.globalAlpha = 1;
    } else { // Tinh vân
      g.fillStyle = '#05050c'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 7; i++) {
        const x = W * (.2 + R() * .6), y = H * (.2 + R() * .6), r = 160 + R() * 260;
        const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, rgba(i, .55)); rg.addColorStop(1, rgba(i, 0));
        g.fillStyle = rg; g.fillRect(0, 0, W, H);
      }
      for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(255,255,255,${R() * .9})`; g.fillRect(R() * W, R() * H, R() * 2.2, R() * 2.2); }
    }
    return new Promise(res => c.toBlob(res, 'image/jpeg', .9));
  }

  async function makeDemos() {
    const names = ['dong-chay', 'hoang-hon', 'vong-tron', 'song', 'luoi-xoay', 'tinh-van'];
    for (let k = names.length - 1; k >= 0; k--) {
      const b = await demoArt(k);
      if (b) await addItem(b, `keoqua-${names[k]}.jpg`);
    }
  }

  // ───────────────────────── Ảnh nhận được ─────────────────────────
  // Ảnh có thể tới trước khi thả (máy kia gửi sớm lúc đang kéo), nên bản ghi có trước, ô trong khay có sau.
  function recEntry(id) {
    let r = S.received.get(id);
    if (!r) { r = { id, parts: null, got: 0, size: 0, n: 0, name: 'anh.jpg', type: 'image/jpeg', done: false, el: null }; S.received.set(id, r); }
    return r;
  }
  function trayProgress(r) {
    if (!r.el) return;
    const pct = r.done ? 100 : Math.min(100, Math.round(r.got / Math.max(1, r.size) * 100));
    r.el.querySelector('.bar').style.width = pct + '%';
    r.el.querySelector('.pct').textContent = pct + '%';
  }
  function trayEnsure(id, thumb) {
    const r = recEntry(id);
    if (!r.el) {
      const el = document.createElement('button');
      el.className = 'ritem';
      el.innerHTML = `<img alt="" draggable="false"><i class="bar"></i><span class="pct">0%</span>`;
      if (r.done) { el.classList.add('done'); el.querySelector('img').src = r.url; }
      else if (thumb) el.querySelector('img').src = thumb;
      const empty = trayList.querySelector('.tray-empty'); if (empty) empty.remove();
      trayList.prepend(el);
      el.addEventListener('click', () => r.done && openViewer(r));
      r.el = el;
      $('#trayCount').textContent = trayList.querySelectorAll('.ritem').length;
      trayProgress(r);
      if (r.done) setTimeout(() => { vibrate(25); toast(`Đã nhận ${r.name} (${fmtSize(r.size)})`); }, 400);
    }
    return r;
  }
  // Bỏ ảnh gửi sớm khi người kéo đổi ý.
  function dropPending(id) { const r = S.received.get(id); if (r && !r.el) { if (r.url) URL.revokeObjectURL(r.url); S.received.delete(id); } }

  function onFileStart(m) {
    const r = recEntry(m.id);
    if (r.done) return;
    Object.assign(r, { name: m.name, type: m.type, size: m.size, n: m.n, parts: new Array(m.n), got: 0 });
  }

  function onChunk(buf) {
    if (buf.byteLength < 8) return;
    const dv = new DataView(buf);
    const id = dv.getUint32(0), seq = dv.getUint32(4);
    const r = S.received.get(id);
    if (!r || !r.parts) return;
    r.parts[seq] = new Uint8Array(buf, 8);
    r.got += buf.byteLength - 8;
    trayProgress(r);
    if (r.ended && r.got >= r.size) onFileEnd({ id });
  }

  function onFileEnd(m) {
    const r = S.received.get(m.id);
    if (!r || !r.parts) return;
    r.ended = true;
    if (r.got < r.size) return; // chờ nốt các mảnh còn lại
    r.blob = new Blob(r.parts.filter(Boolean), { type: r.type });
    r.url = URL.createObjectURL(r.blob);
    r.parts = null; r.done = true;
    if (!r.el) return;   // chưa thả: chờ tới khi thả mới hiện
    r.el.classList.add('done');
    r.el.querySelector('img').src = r.url;
    trayProgress(r);
    vibrate(25);
    toast(`Đã nhận ${r.name} (${fmtSize(r.size)})`);
  }

  // Gửi ảnh sớm khi thẻ đã sát mép máy kia, để lúc thả ảnh tới gần như ngay.
  const sending = new Map(), aborted = new Set();
  function startSend(item, id) {
    if (!sending.has(id)) sending.set(id, sendFile(item, id).finally(() => setTimeout(() => sending.delete(id), 60000)));
    return sending.get(id);
  }
  function abortSend(id) { if (sending.has(id)) { aborted.add(id); send({ t: 'fabort', id }); } }
  async function sendFile(item, id) {
    const buf = await item.blob.arrayBuffer();
    const n = Math.max(1, Math.ceil(buf.byteLength / CHUNK));
    send({ t: 'fstart', id, name: item.name, type: item.type, size: buf.byteLength, n });
    for (let i = 0; i < n; i++) {
      if (!(S.conn && S.conn.open)) throw new Error('closed');
      if (aborted.has(id)) return;
      const part = new Uint8Array(buf, i * CHUNK, Math.min(CHUNK, buf.byteLength - i * CHUNK));
      const frame = new Uint8Array(8 + part.byteLength);
      const dv = new DataView(frame.buffer); dv.setUint32(0, id); dv.setUint32(4, i);
      frame.set(part, 8);
      S.conn.send(frame.buffer);
      if (i % 8 === 7) {
        while (S.conn && S.conn.open && !aborted.has(id) && S.conn.backlog() > 1.5e6) await sleep(12);
      }
    }
    send({ t: 'fend', id });
  }

  let viewing = null;
  function openViewer(r) {
    viewing = r;
    $('#viewerImg').src = r.url;
    $('#viewerName').textContent = `${r.name} · ${fmtSize(r.size)}`;
    $('#viewer').hidden = false;
  }
  $('#btnClose').addEventListener('click', () => { $('#viewer').hidden = true; viewing = null; });
  $('#btnSave').addEventListener('click', () => {
    if (!viewing) return;
    const file = new File([viewing.blob], viewing.name, { type: viewing.type });
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
    if (mobile && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') download(viewing); });
    } else download(viewing);
  });
  function download(r) {
    const a = document.createElement('a'); a.href = r.url; a.download = r.name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ───────────────────────── Thẻ ảnh nổi ─────────────────────────
  // Thẻ được mô tả bằng tâm (cx, cy), tỉ lệ sc và góc xoay rot. Máy đang giữ ngón tay "lái" thẻ,
  // máy kia vẽ lại phần thẻ lòi sang màn hình của mình theo toạ độ được gửi sang.
  function setCardImage(src, cw, ch) {
    cardImg.src = src;
    cardEl.style.width = cw + 'px'; cardEl.style.height = ch + 'px';
  }
  function showCard(at) {
    const C = S.card;
    if (at) Object.assign(C, at, { tcx: at.cx, tcy: at.cy, tsc: at.sc, trot: at.rot || 0 });
    C.vis = true; cardEl.classList.add('on');
  }
  function hideCard() {
    S.card.vis = false; cardEl.classList.remove('on', 'waiting');
  }
  function cardRect() { // hình chữ nhật hiện tại của thẻ (đích)
    const d = S.drag, C = S.card;
    const w = d.cw * C.tsc, h = d.ch * C.tsc;
    return { x: C.tcx - w / 2, y: C.tcy - h / 2, w, h };
  }
  function setHint(on, text) {
    hintEl.hidden = !on;
    if (text) hintEl.textContent = text;
  }

  function cardSizeFor(aspect) {
    const base = clamp(Math.min(S.me.w, S.me.h) * .38, 112, 168);
    let cw = base, ch = base / clamp(aspect, .62, 1.6);
    if (ch > base * 1.45) { ch = base * 1.45; cw = ch * clamp(aspect, .62, 1.6); }
    return [Math.round(cw), Math.round(ch)];
  }

  // Bắt đầu kéo một ảnh của máy này
  function lift(item, tile, p) {
    if (S.drag) return;
    const r = tile.getBoundingClientRect();
    const [cw, ch] = cardSizeFor(item.aspect);
    const id = S.xferBase + (++S.xferSeq);
    const gx = clamp((p.x - r.left) / r.width, .15, .85) * cw;
    const gy = clamp((p.y - r.top) / r.height, .15, .85) * ch;
    S.drag = { id, owner: true, item, tile, cw, ch, gx, gy, role: 'drive', t0: now() };
    setCardImage(item.thumbURL, cw, ch);
    showCard({ cx: r.left + r.width / 2, cy: r.top + r.height / 2, sc: r.width / cw, rot: 0 });
    S.card.k = .28;
    S.finger = p; S.lastFinger = p; S.vx = 0;
    tile.classList.remove('pressing'); tile.classList.add('lifted');
    document.body.classList.add('dragging');
    vibrate(12);
    send({ t: 'lift', id, cw, ch, gx, gy, thumb: item.thumbData, name: item.name });
  }

  function onRemoteLift(m) {
    if (S.drag && S.drag.owner) return; // đang tự kéo ảnh của mình
    S.drag = { id: m.id, owner: false, cw: m.cw, ch: m.ch, gx: m.gx, gy: m.gy, thumb: m.thumb, role: 'ghost' };
    setCardImage(m.thumb, m.cw, m.ch);
    hideCard();
  }

  function onRemotePos(m) {
    const d = S.drag;
    if (!d || d.id !== m.id || d.role === 'drive') return;
    const C = S.card;
    C.tcx = m.x; C.tcy = m.y; C.tsc = m.sc; C.trot = m.r; C.k = .55;
    if (!C.vis) { showCard({ cx: m.x, cy: m.y, sc: m.sc, rot: m.r }); C.k = .55; }
    S.glow.ti = m.gi; S.glow.ta = m.ga;
  }

  // Máy kia nhả tay ngay mép: thẻ đang vắt ngang hai màn hình, chờ ngón tay trên máy này.
  function onRemoteHang(m) {
    const d = S.drag;
    if (!d || d.id !== m.id) return;
    d.role = 'wait'; d.gx = m.gx; d.gy = m.gy;
    d.waitUntil = now() + 3600;
    cardEl.classList.add('waiting');
    setHint(true, d.owner ? 'Chạm vào ảnh để kéo về' : 'Chạm vào ảnh để kéo tiếp');
    vibrate(8);
  }

  function onRemoteCapture(m) {
    const d = S.drag;
    if (!d || d.id !== m.id) return;
    d.role = 'ghost';
    cardEl.classList.remove('waiting');
    S.card.k = .55;
  }

  function inCaptureZone(p) {
    if (!S.layout || !S.card.vis) return false;
    const r = cardRect(), pad = 56;
    if (p.x > r.x - pad && p.x < r.x + r.w + pad && p.y > r.y - pad && p.y < r.y + r.h + pad) return true;
    // dải gần mép, quanh vị trí của thẻ
    const side = S.layout.side;
    const a = alongOf(side, p.x, p.y), ca = alongOf(side, S.card.tcx, S.card.tcy);
    const span = (isHorizontal(side) ? r.h : r.w) / 2 + 90;
    return distToEdge(side, p.x, p.y) < 150 && Math.abs(a - ca) < span;
  }

  function capture(p) {
    const d = S.drag;
    d.role = 'drive';
    cardEl.classList.remove('waiting');
    setHint(false);
    S.finger = p; S.lastFinger = p; S.vx = 0;
    S.card.k = .3;
    document.body.classList.add('dragging');
    send({ t: 'capture', id: d.id });
    vibrate(10);
  }

  // Dự phòng cho Android: cử chỉ "quay lại" nuốt mất lần chạm, coi như ảnh đã sang máy này.
  function captureFallback() {
    const d = S.drag;
    send({ t: 'capture', id: d.id });
    cardEl.classList.remove('waiting');
    setHint(false);
    if (d.owner) { send({ t: 'cancel', id: d.id }); abortSend(d.id); flyHome(); }
    else {
      const side = S.layout.side;
      const a = clamp(alongOf(side, S.card.tcx, S.card.tcy), 80, (isHorizontal(side) ? S.me.h : S.me.w) - 80);
      const inset = (isHorizontal(side) ? S.me.w : S.me.h) * .3;
      const p = side === 'right' ? { x: S.me.w - inset, y: a } : side === 'left' ? { x: inset, y: a }
        : side === 'bottom' ? { x: a, y: S.me.h - inset } : { x: a, y: inset };
      S.card.tcx = p.x; S.card.tcy = p.y;
      dropHere(p);
    }
  }

  // Nhả tay trên máy đang lái thẻ
  function release(p) {
    const d = S.drag;
    document.body.classList.remove('dragging');
    S.glow.ti = 0;
    if (S.layout && S.conn && S.conn.open) {
      const side = S.layout.side, r = cardRect();
      const fingerD = distToEdge(side, p.x, p.y);
      const across = isHorizontal(side) ? r.w : r.h;
      const cardD = side === 'right' ? S.me.w - (r.x + r.w) : side === 'left' ? r.x : side === 'bottom' ? S.me.h - (r.y + r.h) : r.y;
      if (fingerD < 40 || -cardD > across * .3) { hang(); return; }
    }
    if (d.owner) { send({ t: 'cancel', id: d.id }); abortSend(d.id); flyHome(); }
    else dropHere(p);
  }

  function hang() {
    const d = S.drag;
    d.role = 'hang';
    d.hangUntil = now() + 4600;
    send({ t: 'hang', id: d.id, gx: d.gx, gy: d.gy });
    cardEl.classList.add('waiting');
  }

  function onDragTimeout(notify) {
    const d = S.drag;
    if (!d) return;
    if (notify) send({ t: 'timeout', id: d.id });
    setHint(false); S.glow.ti = 0;
    cardEl.classList.remove('waiting');
    document.body.classList.remove('dragging');
    if (d.owner) flyHome();
    else { hideCard(); S.drag = null; }
  }

  function flyHome() {
    const d = S.drag;
    if (d.owner) abortSend(d.id);
    d.role = 'home';
    S.glow.ti = 0;
    const tile = d.tile && document.contains(d.tile) ? d.tile : null;
    const C = S.card;
    C.k = .2; C.trot = 0;
    if (tile) {
      const r = tile.getBoundingClientRect();
      C.tcx = r.left + r.width / 2; C.tcy = r.top + r.height / 2; C.tsc = r.width / d.cw;
    } else C.tsc = .01;
    d.endAt = now() + 520;
  }

  function dropHere(p) {
    const d = S.drag;
    d.role = 'drop';
    S.ripples.push({ x: p.x, y: p.y, t0: now() });
    S.glow.ti = 0;
    vibrate([10, 30, 20]);
    const r = trayEnsure(d.id, d.thumb);
    if (S.screen !== 'main') show('main');
    requestAnimationFrame(() => {
      const rr = r.el.getBoundingClientRect();
      const C = S.card;
      C.k = .16; C.trot = 0;
      C.tcx = rr.left + rr.width / 2; C.tcy = rr.top + rr.height / 2; C.tsc = rr.width / d.cw;
    });
    d.endAt = now() + 560;
    send({ t: 'drop', id: d.id });
  }

  function onRemoteDrop(m) {
    const d = S.drag;
    if (!d || d.id !== m.id || !d.owner) return;
    const item = d.item;
    hideCard();
    if (d.tile) d.tile.classList.remove('lifted');
    S.drag = null; S.glow.ti = 0;
    S.flash = 1; S.flashSide = S.layout && S.layout.side;
    setHint(false);
    aborted.delete(m.id);
    startSend(item, m.id).then(() => toast('Đã gửi ' + item.name)).catch(() => toast('Gửi ảnh bị lỗi'));
  }

  function endDrag(silent) {
    const d = S.drag;
    if (!d) return;
    if (d.tile) d.tile.classList.remove('lifted');
    hideCard(); setHint(false);
    document.body.classList.remove('dragging');
    S.drag = null; S.glow.ti = 0;
  }

  // ───────────────────────── Nhập liệu: chạm & chuột ─────────────────────────
  let press = null, lastTouch = 0;

  function onDown(p, target, e) {
    if (S.screen === 'calib') {
      S.trails.push({ pts: [{ ...p, t: now() }], live: true });
      S.calStart = p; S.calMoved = 0;
      calEvent('start', p);
      return;
    }
    if (S.screen !== 'main' || !$('#viewer').hidden) return;
    const d = S.drag;
    if (d && d.role === 'wait' && inCaptureZone(p)) { e && e.cancelable && e.preventDefault(); capture(p); return; }
    if (d) return;
    const tile = target && target.closest && target.closest('.tile[data-id]');
    if (!tile) return;
    const item = S.items.find(i => i.id === +tile.dataset.id);
    if (!item) return;
    tile.classList.add('pressing');
    press = { p, tile, item, timer: setTimeout(() => { const pr = press; press = null; if (pr) lift(pr.item, pr.tile, pr.cur || pr.p); }, 300) };
  }

  function onMove(p, e) {
    if (S.screen === 'calib') {
      const tr = S.trails[S.trails.length - 1];
      if (tr && tr.live) { tr.pts.push({ ...p, t: now() }); if (S.calStart) S.calMoved = Math.max(S.calMoved, Math.hypot(p.x - S.calStart.x, p.y - S.calStart.y)); }
      S.calLast = p;
      e && e.cancelable && e.preventDefault();
      return;
    }
    if (press) {
      press.cur = p;
      if (Math.hypot(p.x - press.p.x, p.y - press.p.y) > 10) { clearTimeout(press.timer); press.tile.classList.remove('pressing'); press = null; }
      return;
    }
    if (S.drag && S.drag.role === 'drive') {
      e && e.cancelable && e.preventDefault();
      S.finger = p;
    }
  }

  function onUp(p) {
    if (S.screen === 'calib') {
      const tr = S.trails[S.trails.length - 1]; if (tr) tr.live = false;
      const last = S.calLast || p;
      if (S.calMoved > 40) calEvent('end', last);
      S.calStart = null; S.calLast = null;
      return;
    }
    if (press) { clearTimeout(press.timer); press.tile.classList.remove('pressing'); press = null; return; }
    if (S.drag && S.drag.role === 'drive') release(S.finger || p);
  }

  const pt = t => ({ x: t.clientX, y: t.clientY });
  addEventListener('touchstart', e => {
    lastTouch = now();
    if (e.touches.length > 1 && S.screen !== 'calib') return;
    const t = e.changedTouches[0];
    onDown(pt(t), e.target, e);
  }, { passive: false });
  addEventListener('touchmove', e => {
    lastTouch = now();
    const t = e.touches[0]; if (!t) return;
    onMove(pt(t), e);
    if (S.drag && S.drag.role === 'drive' && e.cancelable) e.preventDefault();
  }, { passive: false });
  addEventListener('touchend', e => {
    lastTouch = now();
    if (e.touches.length) return;
    onUp(pt(e.changedTouches[0]));
  }, { passive: false });
  addEventListener('touchcancel', e => {
    lastTouch = now();
    if (press) { clearTimeout(press.timer); press.tile.classList.remove('pressing'); press = null; }
    if (S.drag && S.drag.role === 'drive') release(S.finger || pt(e.changedTouches[0]));
    const tr = S.trails[S.trails.length - 1]; if (tr) tr.live = false;
  }, { passive: false });

  let mouseDown = false;
  addEventListener('mousedown', e => { if (now() - lastTouch < 900 || e.button !== 0) return; mouseDown = true; onDown(pt(e), e.target, e); });
  addEventListener('mousemove', e => { if (now() - lastTouch < 900 || !mouseDown) return; onMove(pt(e), e); });
  addEventListener('mouseup', e => { if (now() - lastTouch < 900 || !mouseDown) return; mouseDown = false; onUp(pt(e)); });
  addEventListener('contextmenu', e => { if (S.screen === 'main' || S.screen === 'calib') e.preventDefault(); });
  addEventListener('dragstart', e => e.preventDefault());
  // iOS: chặn phóng to bằng hai ngón
  document.addEventListener('gesturestart', e => e.preventDefault());

  addEventListener('resize', () => {
    S.me = { w: innerWidth, h: innerHeight };
    send({ t: 'size', w: S.me.w, h: S.me.h });
  });

  // ───────────────────────── Vòng lặp vẽ ─────────────────────────
  let dpr = 1, last = now();

  function fitCanvas() {
    dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
    if (fx.width !== w || fx.height !== h) { fx.width = w; fx.height = h; }
  }

  // Vệt sáng chuyển màu loang ra ở một cạnh màn hình.
  function edgeGlow(side, a, I, t, spanOverride) {
    if (I < .01) return;
    const W = S.me.w, H = S.me.h;
    const len = spanOverride || (170 + 280 * I);
    const th = 10 + 64 * I;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 5; k++) {
      const off = ((k - 2) / 2) * len * .42 + Math.sin(t * .0021 + k * 1.9) * 22 * I;
      const al = a + off;
      const x = side === 'right' ? W : side === 'left' ? 0 : al;
      const y = side === 'bottom' ? H : side === 'top' ? 0 : al;
      const r = len * .4;
      ctx.save(); ctx.translate(x, y);
      if (isHorizontal(side)) ctx.scale(th / r, 1); else ctx.scale(1, th / r);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      const ci = k + Math.floor(t / 1400);
      g.addColorStop(0, rgba(ci, .9 * I)); g.addColorStop(.4, rgba(ci, .38 * I)); g.addColorStop(1, rgba(ci, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    // lõi sáng mảnh sát mép
    const a0 = a - len / 2, a1 = a + len / 2;
    const lg = isHorizontal(side) ? ctx.createLinearGradient(0, a0, 0, a1) : ctx.createLinearGradient(a0, 0, a1, 0);
    lg.addColorStop(0, rgba(0, 0)); lg.addColorStop(.25, rgba(1, I)); lg.addColorStop(.5, rgba(3, I)); lg.addColorStop(.75, rgba(4, I)); lg.addColorStop(1, rgba(4, 0));
    ctx.fillStyle = lg;
    const c = 2 + 3 * I;
    if (side === 'right') ctx.fillRect(W - c, a0, c, len);
    else if (side === 'left') ctx.fillRect(0, a0, c, len);
    else if (side === 'top') ctx.fillRect(a0, 0, len, c);
    else ctx.fillRect(a0, H - c, len, c);
    ctx.restore();
  }

  // Vòng sáng cầu vồng lan ra khi thả ảnh.
  function drawRipple(rp, t) {
    const p = (t - rp.t0) / 1000;
    if (p >= 1) return false;
    const e = 1 - Math.pow(1 - p, 3);
    const R = Math.max(S.me.w, S.me.h) * .75;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(rp.x, rp.y, 0, rp.x, rp.y, R * e * .9 + 1);
    glow.addColorStop(0, `rgba(255,255,255,${.25 * (1 - p)})`); glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, S.me.w, S.me.h);
    for (let ring = 0; ring < 2; ring++) {
      const pp = clamp((p - ring * .14) / (1 - ring * .14), 0, 1);
      if (pp <= 0) continue;
      const ee = 1 - Math.pow(1 - pp, 3);
      const r = 10 + R * ee * (ring ? .8 : 1);
      ctx.lineWidth = lerp(18, 2, pp) * (ring ? .6 : 1);
      const segs = 60;
      for (let i = 0; i < segs; i++) {
        const a0 = i / segs * Math.PI * 2 + t * .0015, a1 = a0 + Math.PI * 2 / segs + .01;
        const f = i / segs * 5;
        const k = Math.floor(f), m = f - k;
        const c0 = PAL_RGB[k % 5], c1 = PAL_RGB[(k + 1) % 5];
        ctx.strokeStyle = `rgba(${lerp(c0[0], c1[0], m) | 0},${lerp(c0[1], c1[1], m) | 0},${lerp(c0[2], c1[2], m) | 0},${(1 - pp) * .95})`;
        ctx.beginPath(); ctx.arc(rp.x, rp.y, r, a0, a1); ctx.stroke();
      }
    }
    ctx.restore();
    return true;
  }

  function drawAurora(t, alpha) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const W = S.me.w, H = S.me.h;
    for (let k = 0; k < 5; k++) {
      const x = W * (.5 + .42 * Math.sin(t * .00011 * (k + 1) + k * 2.1));
      const y = H * (.5 + .45 * Math.cos(t * .00009 * (k + 2) + k));
      const r = Math.max(W, H) * (.35 + .1 * Math.sin(t * .0003 + k));
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(k, .18 * alpha)); g.addColorStop(1, rgba(k, 0));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  function drawTrails(t) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    S.trails = S.trails.filter(tr => tr.live || t - tr.pts[tr.pts.length - 1].t < 900);
    for (const tr of S.trails) {
      const pts = tr.pts;
      for (let i = 1; i < pts.length; i++) {
        const age = t - pts[i].t;
        const al = clamp(1 - age / 900, 0, 1);
        if (al <= 0) continue;
        ctx.strokeStyle = rgba(Math.floor(i / 6), .85 * al);
        ctx.lineWidth = 3 + 10 * al;
        ctx.beginPath(); ctx.moveTo(pts[i - 1].x, pts[i - 1].y); ctx.lineTo(pts[i].x, pts[i].y); ctx.stroke();
      }
    }
    ctx.restore();
  }

  function updateDrive(dt) {
    const d = S.drag, C = S.card, f = S.finger;
    if (!f) return;
    // xoay nhẹ theo vận tốc ngang
    const lf = S.lastFinger || f;
    S.vx = lerp(S.vx, (f.x - lf.x) / Math.max(dt, 1) * 16, .25);
    S.lastFinger = f;
    C.tcx = f.x - d.gx + d.cw / 2;
    C.tcy = f.y - d.gy + d.ch / 2;
    C.tsc = 1.04;
    C.trot = clamp(S.vx * .6, -9, 9);
    if (C.k < .5) C.k = Math.min(.5, C.k + .02);

    if (!S.layout) return;
    const side = S.layout.side, r = cardRect();
    const cardD = side === 'right' ? S.me.w - (r.x + r.w) : side === 'left' ? r.x : side === 'bottom' ? S.me.h - (r.y + r.h) : r.y;
    const I = clamp(1 - cardD / 150, 0, 1);
    const a = alongOf(side, C.tcx, C.tcy);
    S.glow.ti = I; S.glow.ta = a;
    if (I > .2 && !d.early) { d.early = true; aborted.delete(d.id); startSend(d.item, d.id).catch(() => {}); }
    const [nx, ny] = toNb(C.tcx, C.tcy);
    send({ t: 'pos', id: d.id, x: Math.round(nx * 10) / 10, y: Math.round(ny * 10) / 10, sc: C.tsc, r: Math.round(C.trot * 10) / 10, gi: Math.round(I * 100) / 100, ga: Math.round(alongOf(OPP[side], nx, ny)) });
  }

  function frame() {
    const t = now(), dt = Math.min(64, t - last); last = t;
    fitCanvas();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S.me.w, S.me.h);

    if (S.screen === 'home' || S.screen === 'lobby') drawAurora(t, 1);
    if (S.screen === 'calib') { drawAurora(t, .45); drawTrails(t); }

    const L = S.layout;
    if (L && (S.screen === 'main' || S.screen === 'calib')) {
      const along = isHorizontal(L.side) ? S.me.h : S.me.w;
      // vệt sáng mờ thường trực ở cạnh kề máy kia
      edgeGlow(L.side, along / 2, .16 + .06 * Math.sin(t * .003), t, along * 1.1);
      if (S.flash > .01) { edgeGlow(L.side, along / 2, S.flash, t, along * 1.2); S.flash *= Math.pow(.965, dt / 16.7); }
    }

    // Thẻ ảnh
    const d = S.drag;
    if (d) {
      if (d.role === 'drive') updateDrive(dt);
      if (d.role === 'wait' && t > d.waitUntil) onDragTimeout(true);
      else if (d.role === 'hang' && t > d.hangUntil) onDragTimeout(false);
    }
    const dd = S.drag;
    if (dd && dd.endAt && t > dd.endAt) {
      if (dd.role === 'home' && dd.tile) dd.tile.classList.remove('lifted');
      hideCard(); S.drag = null;
    }

    // glow theo thẻ
    const G = S.glow;
    G.i = lerp(G.i, G.ti, 1 - Math.pow(.7, dt / 16.7));
    G.a = G.i < .02 ? G.ta : lerp(G.a, G.ta, 1 - Math.pow(.5, dt / 16.7));
    if (L && G.i > .01 && S.screen === 'main') edgeGlow(L.side, G.a, G.i, t);

    for (let i = S.ripples.length - 1; i >= 0; i--) if (!drawRipple(S.ripples[i], t)) S.ripples.splice(i, 1);

    const C = S.card;
    if (C.vis && S.drag) {
      const k = 1 - Math.pow(1 - C.k, dt / 16.7);
      C.cx = lerp(C.cx, C.tcx, k); C.cy = lerp(C.cy, C.tcy, k);
      C.sc = lerp(C.sc, C.tsc, k); C.rot = lerp(C.rot, C.trot, k * .7);
      const dr = S.drag;
      cardEl.style.transform = `translate3d(${(C.cx - dr.cw / 2).toFixed(1)}px,${(C.cy - dr.ch / 2).toFixed(1)}px,0) rotate(${C.rot.toFixed(2)}deg) scale(${C.sc.toFixed(3)})`;
    }
    requestAnimationFrame(frame);
  }

  // ───────────────────────── Nút bấm ─────────────────────────
  $('#btnHost').addEventListener('click', hostRoom);
  $('#btnJoin').addEventListener('click', () => {
    resetPeer();
    show('lobby'); $('#lobby').className = 'screen active join';
    lobbyStatus('Nhập 4 số đang hiện trên máy kia', 'ok');
    setTimeout(() => $('#joinInput').focus(), 60);
  });
  $('#joinForm').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('#joinInput').value.replace(/\D/g, '');
    if (v.length !== 4) { lobbyStatus('Mã phòng gồm 4 chữ số', 'err'); return; }
    $('#joinInput').blur();
    joinRoom(v);
  });
  $('#joinInput').addEventListener('input', e => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
    if (e.target.value.length === 4) $('#joinForm').requestSubmit ? $('#joinForm').requestSubmit() : null;
  });
  document.querySelector('[data-back]').addEventListener('click', () => { resetPeer(); S.code = null; keepAwake(false); show('home'); });
  $('#btnManual').addEventListener('click', () => { $('#manualPad').hidden = !$('#manualPad').hidden; });
  document.querySelectorAll('#manualPad [data-side]').forEach(b => b.addEventListener('click', () => {
    applyLayout({ side: b.dataset.side, s: 0 }, true);
  }));
  $('#btnRecal').addEventListener('click', () => show('calib'));

  // ───────────────────────── Khởi động ─────────────────────────
  if (typeof Peer === 'undefined') toast('Không tải được thư viện kết nối', 5000);
  makeDemos();
  requestAnimationFrame(frame);
  const j = new URLSearchParams(location.search).get('join');
  if (j && /^\d{4}$/.test(j)) joinRoom(j);

  // Dùng khi thử nghiệm
  window.__keoqua = S;
})();
