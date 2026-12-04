(function () {
  const U = window.PU, D = U.D;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const w = $('w');
  let state = null;

  // Two rings, filling clockwise from the top: the outer one counts down to the next deadline (full = due),
  // the inner one is how much of today's list is done.
  const ring = window.Rings.make($('ringWrap'), { size: 38, rings: [{ r: 16.6, w: 3.2 }, { r: 11.4, w: 3.2 }] });
  ring.el.append($('dot'));
  U.applyTheme(api.theme);
  api.onTheme((t) => U.applyTheme(t));

  const CHECK = '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>';

  function render() {
    if (!state) return;
    const sm = state.summary, now = Date.now();
    const line = (state.settings || {}).widgetLine;
    let l1, l2, level = 'none';
    if (sm.overdue) {
      const o = sm.oldestOverdue;
      l1 = `${sm.overdue} overdue`;
      l2 = `${o.title} · ${D.span(now - o.due, 1)} late`;
      level = 'crit';
    } else if (line === 'today') {
      l1 = sm.dueToday ? `${sm.dueToday} due today` : 'Nothing due today';
      l2 = sm.next ? `${sm.next.title} ${D.rel(sm.next.due, now)}` : 'All clear';
      level = sm.ring.level === 'none' ? 'none' : sm.ring.level;
    } else if (sm.next) {
      l1 = sm.next.title;
      l2 = `${D.rel(sm.next.due, now)}${sm.dueToday > 1 ? ` · ${sm.dueToday} today` : ''}`;
      level = sm.ring.level;
    } else {
      l1 = sm.open ? 'No deadlines' : 'All clear';
      l2 = sm.open ? `${sm.open} to do, no date` : 'Nothing planned';
    }
    w.dataset.level = level === 'crit' ? 'crit' : 'ok';
    $('l1').textContent = l1;
    $('l2').textContent = l2;

    ring.set(0, sm.ring);
    if (sm.inner) { ring.hide(1, false); ring.set(1, { pct: sm.inner.pct, level: 'ok' }); } else ring.hide(1, true);
    const n = sm.todayOpen;
    ring.center.className = 'rc' + (sm.overdue ? ' bad' : !n ? ' zero' : '');
    if (n) ring.center.textContent = n > 99 ? '99+' : String(n); else ring.center.innerHTML = CHECK;
    $('dot').hidden = !state.waiting;
  }

  api.on('state', (s) => { state = s; if (s && s.theme) U.applyTheme(s.theme); render(); });
  api.invoke('getState').then((s) => { if (s) { state = { theme: s.theme, summary: s.summary, waiting: (s.waiting || []).length, settings: s.settings }; render(); } });
  setInterval(render, 15_000);

  if (window.app && window.app.on) window.app.on('core:hover', (on) => w.classList.toggle('hovered', !!on));
  w.addEventListener('mouseenter', () => api.send('hover', 'widget', true));
  w.addEventListener('mouseleave', () => api.send('hover', 'widget', false));
  w.addEventListener('click', () => api.send('click'));
  w.addEventListener('contextmenu', (e) => { e.preventDefault(); api.invoke('openSettings'); });
})();
