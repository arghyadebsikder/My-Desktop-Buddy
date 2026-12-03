// Shared renderer helpers for the widget and popup (no Node access here).
(function () {
  const U = {};

  U.fmtTokens = (n) => {
    n = Number(n) || 0;
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return String(Math.round(n));
  };

  U.fmtLeft = (ms, long = false) => {
    if (ms == null || !isFinite(ms)) return '–';
    if (ms <= 0) return 'now';
    const m = Math.ceil(ms / 60000);
    const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    if (d > 0) return long ? `${d}d ${h}h` : `${d}d ${h}h`;
    if (h > 0) return `${h}h ${String(mm).padStart(2, '0')}m`;
    return `${mm}m`;
  };

  U.fmtAgo = (t, now = Date.now()) => {
    const s = Math.max(0, Math.round((now - t) / 1000));
    if (s < 10) return 'just now';
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return `${h}h ago`;
  };

  U.fmtClock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  U.fmtWhen = (t, now = Date.now()) => {
    const d = new Date(t), n = new Date(now);
    const tomorrow = new Date(n); tomorrow.setDate(n.getDate() + 1);
    const same = (a, b) => a.toDateString() === b.toDateString();
    if (same(d, n)) return `today ${U.fmtClock(t)}`;
    if (same(d, tomorrow)) return `tomorrow ${U.fmtClock(t)}`;
    return `${d.toLocaleDateString([], { weekday: 'short' })} ${U.fmtClock(t)}`;
  };

  U.level = (pct) => (pct >= 85 ? 'crit' : pct >= 60 ? 'warn' : 'ok');

  U.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  U.applyTheme = (t) => { document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark'; };

  U.bridge = () => {
    const a = window.app || {};
    return {
      invoke: (ch, ...args) => (a.invoke ? a.invoke('claude-usage:' + ch, ...args) : Promise.resolve(null)),
      send: (ch, ...args) => a.send && a.send('claude-usage:' + ch, ...args),
      on: (ch, cb) => a.on && a.on('claude-usage:' + ch, cb),
      onTheme: (cb) => a.on && a.on('core:theme', cb),
      theme: a.theme,
    };
  };

  window.CU = U;
})();
