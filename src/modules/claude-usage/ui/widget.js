(function () {
  const U = window.CU;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const w = $('w');
  let state = null;

  U.applyTheme(api.theme);
  api.onTheme((t) => U.applyTheme(t));

  function render() {
    if (!state) return;
    const now = Date.now();
    const L = state.limits;
    const show = (state.settings && state.settings.widgetShows) || 'both';
    $('live').hidden = !(state.local && state.local.runningCount > 0);

    let pct = null, resetsAt = null, label;
    if (L && (L.fiveHour || L.sevenDay)) {
      const main = show === 'week' ? (L.sevenDay || L.fiveHour) : (L.fiveHour || L.sevenDay);
      pct = main.pct;
      resetsAt = main.resetsAt;
      label = pct >= 100 ? `Limit · ${U.fmtLeft(resetsAt - now)}` : U.fmtLeft(resetsAt - now);
      $('icon').textContent = '↻';
      $('icon').hidden = pct >= 100;
      $('pct').textContent = Math.round(pct);
      $('pct').classList.toggle('small', Math.round(pct) >= 100);
      w.dataset.level = U.level(pct);
      setArc(pct);

      const wk = show === 'both' && L.fiveHour && L.sevenDay ? L.sevenDay : null;
      w.classList.toggle('single', !wk);
      if (wk) {
        $('wk').style.width = Math.min(100, wk.pct) + '%';
        $('wk').className = 'mini-fill ' + (U.level(wk.pct) === 'ok' ? '' : U.level(wk.pct));
        $('l2').textContent = `Week ${Math.round(wk.pct)}%`;
      }
      $('l1').textContent = resetsAt ? label : `${Math.round(pct)}% used`;
    } else if (state.local && state.local.available && state.local.block) {
      // No live limits: show the estimated 5-hour block from local logs.
      const b = state.local.block;
      w.dataset.level = 'none';
      setArc(Math.min(100, ((now - b.start) / (b.end - b.start)) * 100));
      $('pct').textContent = U.fmtTokens(b.tokens);
      $('pct').classList.add('small');
      $('icon').textContent = '≈'; $('icon').hidden = false;
      $('l1').textContent = U.fmtLeft(b.end - now);
      w.classList.remove('single');
      $('wk').style.width = '0%';
      $('l2').textContent = 'est. block';
    } else {
      w.dataset.level = 'none';
      setArc(0);
      $('pct').textContent = '·';
      $('icon').textContent = state.busy ? '↻' : '⚙'; $('icon').hidden = false;
      $('l1').textContent = state.busy ? 'Checking' : 'Set up';
      w.classList.remove('single');
      $('wk').style.width = '0%';
      $('l2').textContent = 'Claude usage';
    }
  }

  function setArc(p) {
    const v = Math.max(0, Math.min(100, p || 0));
    $('arc').setAttribute('stroke-dasharray', `${v} ${100 - v}`);
    $('arc').style.opacity = v > 0 ? 1 : 0;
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
