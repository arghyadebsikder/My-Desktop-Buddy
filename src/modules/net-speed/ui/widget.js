(function () {
  const F = window.NS;
  const api = F.bridge();
  const $ = (id) => document.getElementById(id);
  const w = $('w');
  const canvas = $('spark');
  const SPARK_N = 40;
  let set = null; // widget settings
  let online = true;
  const pts = []; // [down, up]
  let lastSentWidth = 0;

  F.applyTheme(api.theme);
  api.onTheme((t) => { F.applyTheme(t); drawSpark(); });

  function applySettings(s) {
    const prevKey = set && JSON.stringify(set);
    set = s;
    if (prevKey === JSON.stringify(s)) return;
    const root = document.documentElement.style;
    root.setProperty('--down', s.downColor || '#3d9bf5');
    root.setProperty('--up', s.upColor || '#d9843a');
    const fs = Math.max(10, Math.min(16, Number(s.widgetFontSize) || 12));
    const single = s.widgetLayout === 'down' || s.widgetLayout === 'up' || s.widgetLayout === 'total';
    root.setProperty('--fs', (single ? fs + 1 : fs) + 'px');
    w.dataset.layout = s.widgetLayout || 'stacked';
    w.dataset.graph = s.widgetGraph || 'behind';
    w.dataset.color = s.widgetColorMode || 'icons';
    w.dataset.labels = s.widgetLabels || 'arrows';
    const L = w.dataset.layout;
    $('rowDown').hidden = !(L === 'stacked' || L === 'inline' || L === 'down');
    $('rowUp').hidden = !(L === 'stacked' || L === 'inline' || L === 'up');
    $('rowTotal').hidden = L !== 'total';
    sizeColumns();
  }

  // Fixed column widths so the widget never jitters as the numbers change.
  function sizeColumns() {
    const c = document.createElement('canvas').getContext('2d');
    const fs = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fs')) || 12;
    const family = '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
    c.font = `600 ${fs}px ${family}`;
    const numW = Math.ceil(c.measureText(F.widestSpeed(set)).width) + 1;
    c.font = `400 ${fs * 0.84}px ${family}`;
    const unitW = Math.ceil(Math.max(...F.speedUnits(set).slice(1).map((u) => c.measureText(u).width))) + 1;
    for (const el of document.querySelectorAll('.num')) el.style.minWidth = numW + 'px';
    for (const el of document.querySelectorAll('.unit')) el.style.minWidth = unitW + 'px';
    requestAnimationFrame(() => {
      const rows = $('rows').getBoundingClientRect().width;
      const side = set.widgetGraph === 'side' ? 40 + 10 : 0;
      const width = Math.ceil(rows + side + 10 + 12 + 4); // padding + body margin
      if (Math.abs(width - lastSentWidth) > 1) { lastSentWidth = width; api.send('setWidth', width); }
      resizeCanvas();
    });
  }

  function setRow(key, bytesPerSec) {
    const v = F.speed(bytesPerSec, set);
    $('num' + key).textContent = v.num;
    $('unit' + key).textContent = v.unit;
    const idle = (Number(set.idleKB) || 0) > 0 && bytesPerSec < Number(set.idleKB) * 1024;
    $('row' + key).classList.toggle('idle', idle);
  }

  function render(cur) {
    if (!set) return;
    setRow('Down', cur.down);
    setRow('Up', cur.up);
    setRow('Total', cur.down + cur.up);
    w.classList.toggle('offline', online === false);
    const d = F.speed(cur.down, set).text, u = F.speed(cur.up, set).text;
    w.setAttribute('aria-label', `Internet speed: download ${d}, upload ${u}`);
  }

  function resizeCanvas() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    drawSpark();
  }

  function drawSpark() {
    if (!set || set.widgetGraph === 'off') return;
    const g = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    g.clearRect(0, 0, W, H);
    if (pts.length < 2) return;
    const L = set.widgetLayout;
    const useDown = L !== 'up', useUp = L !== 'down';
    let max = 10 * 1024;
    for (const p of pts) max = Math.max(max, L === 'total' ? p[0] + p[1] : Math.max(useDown ? p[0] : 0, useUp ? p[1] : 0));
    const step = W / (SPARK_N - 1);
    const x0 = W - (pts.length - 1) * step;
    const y = (v) => H - 1 - (v / max) * (H - 3);
    const css = getComputedStyle(document.documentElement);
    const down = css.getPropertyValue('--down').trim();
    const up = css.getPropertyValue('--up').trim();
    const dpr = window.devicePixelRatio || 1;
    const series = L === 'total' ? [[(p) => p[0] + p[1], down, true]] : [
      ...(useDown ? [[(p) => p[0], down, true]] : []),
      ...(useUp ? [[(p) => p[1], up, !useDown]] : []),
    ];
    for (const [val, color, fill] of series) {
      g.beginPath();
      pts.forEach((p, i) => { const X = x0 + i * step, Y = y(val(p)); if (i) g.lineTo(X, Y); else g.moveTo(X, Y); });
      g.lineWidth = 1.5 * dpr;
      g.lineJoin = 'round';
      g.strokeStyle = color;
      g.globalAlpha = set.widgetGraph === 'behind' ? 0.55 : 0.95;
      g.stroke();
      if (fill) {
        g.lineTo(W, H); g.lineTo(x0, H); g.closePath();
        g.globalAlpha = set.widgetGraph === 'behind' ? 0.16 : 0.22;
        g.fillStyle = color;
        g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  api.on('tick', (cur) => {
    pts.push([cur.down, cur.up]);
    while (pts.length > SPARK_N) pts.shift();
    render(cur);
    drawSpark();
  });
  api.on('state', (s) => {
    if (!s) return;
    if (s.theme) F.applyTheme(s.theme);
    online = s.online;
    applySettings(s.settings);
    if (s.current) render(s.current);
    drawSpark();
  });
  api.invoke('getState').then((s) => {
    if (!s) return;
    online = s.online;
    applySettings(s.settings);
    render(s.current || { down: 0, up: 0 });
  });
  window.addEventListener('resize', resizeCanvas);
  document.fonts && document.fonts.ready.then(() => set && sizeColumns());

  w.addEventListener('mouseenter', () => api.send('hover', 'widget', true));
  w.addEventListener('mouseleave', () => api.send('hover', 'widget', false));
  w.addEventListener('click', () => api.send('click'));
  w.addEventListener('contextmenu', (e) => { e.preventDefault(); api.invoke('openSettings'); });
})();
