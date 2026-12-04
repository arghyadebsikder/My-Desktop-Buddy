(function () {
  const U = window.CU;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const w = $('w');
  let state = null;

  U.applyTheme(api.theme);
  api.onTheme((t) => U.applyTheme(t));

  // Two rings, both filling clockwise from the top: the outer one is the weekly limit, the inner one is
  // the 5-hour limit. A small dot on each ring shows how far through its window time has got, so a ring
  // that is ahead of its dot means you are using it faster than the clock.
  const ring = window.Rings.make($('ringWrap'), { size: 38, rings: [{ r: 16.6, w: 3.2 }, { r: 11.4, w: 3.2 }] });
  const live = document.createElement('span');
  live.id = 'live'; live.className = 'live'; live.hidden = true;
  ring.el.append(live);
  const FIVE_H = 5 * 3600e3, WEEK = 7 * 86400e3;
  const elapsed = (lim, span, now) => (lim && lim.resetsAt ? Math.min(1, Math.max(0, 1 - (lim.resetsAt - now) / span)) : null);

  function render() {
    if (!state) return;
    const now = Date.now();
    const L = state.limits;
    const show = (state.settings && state.settings.widgetShows) || 'both';
    live.hidden = !(state.local && state.local.runningCount > 0);

    let resetsAt = null, label;
    if (L && (L.fiveHour || L.sevenDay)) {
      const main = show === 'week' ? (L.sevenDay || L.fiveHour) : (L.fiveHour || L.sevenDay);
      const pct = main.pct;
      resetsAt = main.resetsAt;
      label = pct >= 100 ? `Limit · ${U.fmtLeft(resetsAt - now)}` : U.fmtLeft(resetsAt - now);
      $('icon').textContent = '↻';
      $('icon').hidden = pct >= 100;
      ring.center.textContent = Math.round(pct);
      ring.center.classList.toggle('small', Math.round(pct) >= 100);
      w.dataset.level = U.level(pct);
      if (L.fiveHour && L.sevenDay) {
        ring.hide(1, false);
        ring.set(0, { pct: L.sevenDay.pct, level: U.level(L.sevenDay.pct), mark: elapsed(L.sevenDay, WEEK, now) });
        ring.set(1, { pct: L.fiveHour.pct, level: U.level(L.fiveHour.pct), mark: elapsed(L.fiveHour, FIVE_H, now) });
      } else {
        // Only one limit is known: use the big ring for it.
        const one = L.fiveHour || L.sevenDay;
        ring.hide(1, true);
        ring.set(0, { pct: one.pct, level: U.level(one.pct), mark: elapsed(one, L.fiveHour ? FIVE_H : WEEK, now) });
      }
      const wk = show === 'both' && L.fiveHour && L.sevenDay ? L.sevenDay : null;
      w.classList.toggle('single', !wk);
      if (wk) $('l2').textContent = `Week ${Math.round(wk.pct)}% · ${U.fmtLeft(wk.resetsAt - now)}`;
      $('l1').textContent = resetsAt ? label : `${Math.round(pct)}% used`;
    } else if (state.local && state.local.available && state.local.block) {
      // No live limits: show the estimated 5-hour block from local logs.
      const b = state.local.block;
      w.dataset.level = 'none';
      ring.hide(1, true);
      ring.set(0, { pct: Math.min(100, ((now - b.start) / (b.end - b.start)) * 100), level: 'none' });
      ring.center.textContent = U.fmtTokens(b.tokens);
      ring.center.classList.add('small');
      $('icon').textContent = '≈'; $('icon').hidden = false;
      $('l1').textContent = U.fmtLeft(b.end - now);
      w.classList.remove('single');
      $('l2').textContent = 'est. block';
    } else {
      w.dataset.level = 'none';
      ring.hide(1, true);
      ring.set(0, { pct: 0, level: 'none' });
      ring.center.textContent = '·';
      ring.center.classList.remove('small');
      $('icon').textContent = state.busy ? '↻' : '⚙'; $('icon').hidden = false;
      $('l1').textContent = state.busy ? 'Checking' : 'Set up';
      w.classList.remove('single');
      $('l2').textContent = 'Claude usage';
    }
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
