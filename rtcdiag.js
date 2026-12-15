// Ghi lại từng kết nối WebRTC (của PeerJS lẫn Trystero) để hiện ra màn hình chờ:
// mỗi máy có những địa chỉ loại nào, và trạng thái nối ra sao. Chụp màn hình là biết kẹt ở đâu.
//   h = địa chỉ thật trong nhà, m = địa chỉ bị giấu (.local), s = địa chỉ ngoài Internet (STUN),
//   r = qua máy chủ chuyển tiếp (TURN), p = địa chỉ máy kia tự phát hiện.
(() => {
  const Native = window.RTCPeerConnection;
  if (!Native) return;
  const list = [];
  const kind = c => {
    const typ = (c.match(/ typ (\w+)/) || [])[1];
    if (typ === 'host') return /\.local\b/.test(c) ? 'm' : 'h';
    return { srflx: 's', relay: 'r', prflx: 'p' }[typ] || '?';
  };
  const bump = (o, c) => { const k = kind(c); o[k] = (o[k] || 0) + 1; };
  const ping = () => window.dispatchEvent(new Event('keoqua-rtc'));
  class PC extends Native {
    constructor(...args) {
      super(...args);
      const info = { L: {}, R: {}, state: 'new', pair: '' };
      this.__kq = info;
      list.push(info);
      if (list.length > 6) list.shift();
      this.addEventListener('icecandidate', e => { if (e.candidate && e.candidate.candidate) { bump(info.L, e.candidate.candidate); ping(); } });
      this.addEventListener('iceconnectionstatechange', () => {
        info.state = this.iceConnectionState;
        if (info.state === 'connected' || info.state === 'completed') {
          this.getStats().then(st => {
            let pairId = null;
            st.forEach(r => { if (r.type === 'transport' && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId; });
            st.forEach(r => {
              if (r.type === 'candidate-pair' && (r.id === pairId || (!pairId && r.nominated && r.state === 'succeeded'))) {
                const l = st.get(r.localCandidateId), m = st.get(r.remoteCandidateId);
                info.pair = (l ? l.candidateType : '?') + '→' + (m ? m.candidateType : '?');
              }
            });
            ping();
          }).catch(() => {});
        }
        ping();
      });
    }
    addIceCandidate(c, ...a) {
      try { const s = c && (typeof c === 'string' ? c : c.candidate); if (s) bump(this.__kq.R, s); ping(); } catch (_) {}
      return super.addIceCandidate(c, ...a);
    }
    setRemoteDescription(d, ...a) {
      try { (d && d.sdp || '').split(/\r?\n/).forEach(l => { if (l.startsWith('a=candidate:')) bump(this.__kq.R, l); }); ping(); } catch (_) {}
      return super.setRemoteDescription(d, ...a);
    }
  }
  window.RTCPeerConnection = PC;
  const fmt = o => ['h', 'm', 's', 'r', 'p'].map(k => k + (o[k] || 0)).join(' ');
  window.__kqDiag = () => list.slice(-3).map((i, n) => `#${n + 1} máy này ${fmt(i.L)} | máy kia ${fmt(i.R)} | ${i.state}${i.pair ? ' ' + i.pair : ''}`).join('\n');
})();
