// Shared renderer helpers for the widget and popup (no Node access here).
(function () {
  const U = {};

  // 5400 -> "1h 30m", 90 -> "1m", 20 -> "<1m", 0 -> "0m"
  U.dur = (sec) => {
    sec = Math.max(0, Number(sec) || 0);
    if (sec > 0 && sec < 60) return '<1m';
    const m = Math.floor(sec / 60);
    const h = Math.floor(m / 60);
    return h > 0 ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
  };
  // Spelled out for the big number: { n: '3', u: 'h', n2: '24', u2: 'm' }
  U.durParts = (sec) => {
    sec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(sec / 60), h = Math.floor(m / 60);
    return h > 0 ? [[String(h), 'h'], [String(m % 60).padStart(2, '0'), 'm']] : [[String(m), 'm']];
  };
  U.durLong = (sec) => {
    const m = Math.round(Math.max(0, sec) / 60), h = Math.floor(m / 60);
    if (h > 0) return `${h} h ${m % 60} min`;
    return `${m} min`;
  };
  // Axis labels: 0, 30m, 1h, 1h 30m
  U.axis = (sec) => {
    if (sec <= 0) return '0';
    const m = Math.round(sec / 60), h = Math.floor(m / 60);
    if (h > 0) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
    return `${m}m`;
  };
  U.clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  U.hourLabel = (h) => { h = ((h % 24) + 24) % 24; return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`; };
  U.date = (t, o) => new Date(t).toLocaleDateString([], o);
  U.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  U.applyTheme = (t) => { document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark'; };

  U.bridge = () => {
    const a = window.app || {};
    return {
      invoke: (ch, ...args) => (a.invoke ? a.invoke('screen-time:' + ch, ...args) : Promise.resolve(null)),
      send: (ch, ...args) => a.send && a.send('screen-time:' + ch, ...args),
      on: (ch, cb) => a.on && a.on('screen-time:' + ch, cb),
      onTheme: (cb) => a.on && a.on('core:theme', cb),
      theme: a.theme,
    };
  };

  window.ST = U;
})();
