// Formatting shared by the main process (notifications) and the renderers.
// Loaded with <script> in the UI and require() in main.
(function (root) {
  const F = {};

  // opts: { unitSystem: 'bytes'|'bits', unitBase: 1000|1024, unitScale: 'auto'|'K'|'M'|'G', decimals: 'auto'|0|1|2 }
  F.speedUnits = (o) => (o.unitSystem === 'bits' ? ['bps', 'Kbps', 'Mbps', 'Gbps'] : ['B/s', 'KB/s', 'MB/s', 'GB/s']);

  function digits(v, decimals) {
    if (decimals !== 'auto' && decimals != null && decimals !== '') return v.toFixed(Number(decimals));
    if (v === 0) return '0';
    if (v < 10) return v.toFixed(1);
    if (v < 100) return v.toFixed(1);
    return v.toFixed(0);
  }

  // 'auto': bits use 1000 (like ISPs and speed tests), bytes use 1024 (like Windows).
  F.base = (o) => (Number(o.unitBase) === 1000 ? 1000 : Number(o.unitBase) === 1024 ? 1024 : o.unitSystem === 'bits' ? 1000 : 1024);

  // bytesPerSec -> { num, unit, text }
  F.speed = (bytesPerSec, o = {}) => {
    const bits = o.unitSystem === 'bits';
    const base = F.base(o);
    let v = Math.max(0, Number(bytesPerSec) || 0) * (bits ? 8 : 1);
    const units = F.speedUnits(o);
    let i;
    const scale = o.unitScale || 'auto';
    if (scale === 'auto') {
      i = 1; v /= base;
      while (v >= (base === 1024 ? 1000 : base) && i < 3) { v /= base; i++; }
    } else {
      i = { B: 0, K: 1, M: 2, G: 3 }[scale] ?? 1;
      v /= base ** i;
    }
    const num = digits(v, o.decimals ?? 'auto');
    return { num, unit: units[i], text: `${num} ${units[i]}` };
  };

  // The widest number string the current settings can produce, for sizing the widget.
  F.widestSpeed = (o = {}) => {
    const scale = o.unitScale || 'auto';
    const dec = o.decimals ?? 'auto';
    const intDigits = scale === 'auto' ? 3 : scale === 'K' ? (o.unitSystem === 'bits' ? 7 : 6) : scale === 'M' ? (o.unitSystem === 'bits' ? 5 : 4) : scale === 'B' ? 9 : 2;
    if (dec === 'auto') return scale === 'auto' ? '88.8' + (intDigits > 3 ? '8' : '') : '8'.repeat(intDigits);
    const d = Number(dec);
    return '8'.repeat(intDigits) + (d ? '.' + '8'.repeat(d) : '');
  };

  // Totals (bytes) -> "1.24 GB"
  F.bytes = (n, o = {}) => {
    const base = Number(o.unitBase) === 1000 ? 1000 : 1024;
    let v = Math.max(0, Number(n) || 0);
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let i = 0;
    while (v >= (base === 1024 ? 1000 : base) && i < units.length - 1) { v /= base; i++; }
    const num = i === 0 ? String(Math.round(v)) : v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : v.toFixed(0);
    return `${num} ${units[i]}`;
  };
  F.bytesParts = (n, o) => { const s = F.bytes(n, o); const i = s.lastIndexOf(' '); return { num: s.slice(0, i), unit: s.slice(i + 1) }; };

  F.mbps = (v) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));

  F.linkSpeed = (bitsPerSec) => {
    const v = Number(bitsPerSec) || 0;
    if (!v) return '–';
    if (v >= 1e9) return `${+(v / 1e9).toFixed(1)} Gbps`;
    if (v >= 1e6) return `${Math.round(v / 1e6)} Mbps`;
    return `${Math.round(v / 1e3)} Kbps`;
  };

  F.clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  F.date = (t, o = { day: 'numeric', month: 'short', year: 'numeric' }) => new Date(t).toLocaleDateString([], o);

  F.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  F.kindLabel = (k) => ({ wifi: 'Wi-Fi', ethernet: 'Ethernet', cellular: 'Mobile broadband', bluetooth: 'Bluetooth', ppp: 'Dial-up / PPP', virtual: 'Virtual / VPN' }[k] || 'Network');

  F.applyTheme = (t) => { if (typeof document !== 'undefined') document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark'; };

  F.bridge = () => {
    const a = (typeof window !== 'undefined' && window.app) || {};
    return {
      invoke: (ch, ...args) => (a.invoke ? a.invoke('net-speed:' + ch, ...args) : Promise.resolve(null)),
      send: (ch, ...args) => a.send && a.send('net-speed:' + ch, ...args),
      on: (ch, cb) => a.on && a.on('net-speed:' + ch, cb),
      onTheme: (cb) => a.on && a.on('core:theme', cb),
      theme: a.theme,
    };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = F;
  else root.NS = F;
})(typeof window !== 'undefined' ? window : globalThis);
