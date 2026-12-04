(function () {
  const U = window.ST;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const w = $('w');
  let state = null;

  // Two rings, filling clockwise from the top: the outer one is today's screen time against the daily limit,
  // the inner one is how long you have been going without a break. Whichever is not set up is left out.
  const ring = window.Rings.make($('ringWrap'), { size: 38, rings: [{ r: 16.6, w: 3.2 }, { r: 11.4, w: 3.2 }] });
  ring.center.append(document.querySelector('.mon'));
  ring.el.append($('dot'));

  U.applyTheme(api.theme);
  api.onTheme((t) => U.applyTheme(t));

  const level = (r, warnAt) => (r >= 1 ? 'crit' : r >= warnAt ? 'warn' : 'ok');

  function render() {
    if (!state) return;
    const s = state.settings || {};
    const line = s.widgetSecondLine || 'break';
    const st = state.state;
    w.dataset.state = st;
    w.dataset.line = line;
    $('today').textContent = U.dur(state.todaySec);
    w.dataset.levelTop = s.limitSec && state.todaySec >= s.limitSec ? 'crit' : '';

    let ratio = 0, text = '', lvl = 'ok';
    const off = st === 'paused' || st === 'locked' || st === 'asleep' || st === 'idle';
    if (st === 'paused') { text = 'Paused'; lvl = 'none'; }
    else if (st === 'locked') { text = 'Locked'; lvl = 'none'; }
    else if (st === 'asleep') { text = 'Asleep'; lvl = 'none'; }
    else if (st === 'idle') { text = 'Away'; lvl = 'none'; }
    if (line === 'limit' && s.limitSec) {
      ratio = state.todaySec / s.limitSec;
      if (!text) { text = ratio >= 1 ? 'Over limit' : `${U.dur(s.limitSec - state.todaySec)} left`; lvl = level(ratio, (s.limitWarnPct || 80) / 100); }
    } else if (line === 'limit' || line === 'break') {
      if (s.breakEnabled && s.breakSec) {
        ratio = state.sessionSec / s.breakSec;
        if (!text) { text = state.sessionSec < 60 ? 'Fresh start' : ratio >= 1 ? 'Break due' : `${U.dur(state.sessionSec)} nonstop`; lvl = level(ratio, 0.75); }
      } else if (!text) { text = `${U.dur(state.sessionSec)} in a row`; ratio = 0; }
    }
    w.dataset.level = lvl;
    $('l2').textContent = text;

    const series = [];
    if (s.limitSec) { const r = state.todaySec / s.limitSec; series.push({ pct: r * 100, level: off ? 'none' : level(r, (s.limitWarnPct || 80) / 100) }); }
    if (s.breakEnabled && s.breakSec) { const r = state.sessionSec / s.breakSec; series.push({ pct: r * 100, level: off ? 'none' : level(r, 0.75) }); }
    ring.set(0, series[0] || { pct: 0, level: 'none' });
    if (series[1]) { ring.hide(1, false); ring.set(1, series[1]); } else ring.hide(1, true);
  }

  api.on('state', (s) => { state = s; if (s && s.theme) U.applyTheme(s.theme); render(); });
  api.invoke('getState').then((s) => { if (s) { state = s; render(); } });
  setInterval(render, 15_000);

  if (window.app && window.app.on) window.app.on('core:hover', (on) => w.classList.toggle('hovered', !!on));
  w.addEventListener('mouseenter', () => api.send('hover', 'widget', true));
  w.addEventListener('mouseleave', () => api.send('hover', 'widget', false));
  w.addEventListener('click', () => api.send('click'));
  w.addEventListener('contextmenu', (e) => { e.preventDefault(); api.invoke('openSettings'); });
})();
