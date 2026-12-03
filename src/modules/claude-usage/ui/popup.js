(function () {
  const U = window.CU;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  const HOUR = 3600_000;
  let state = null;
  let tab = 'history';
  try { tab = localStorage.getItem('cu.tab') || 'history'; } catch { /* ignore */ }

  U.applyTheme(api.theme);
  api.onTheme((t) => U.applyTheme(t));

  // ------------------------------------------------------------- render
  function render() {
    if (!state) return;
    const now = Date.now();
    const L = state.limits;
    if (state.theme) U.applyTheme(state.theme);

    $('plan').hidden = !state.plan;
    $('plan').textContent = state.plan || '';
    $('btnPin').classList.toggle('on', !!state.pinned);
    $('btnRefresh').classList.toggle('spin', !!state.busy);

    renderNotice();
    renderHero(L, now);
    renderLimits(L, now);
    renderChart();
    renderSessions(now);
    renderFooter(now);
    fit();
  }

  function renderNotice() {
    const n = $('notice');
    const acts = $('noticeActs');
    acts.innerHTML = '';
    const msg = state.error || state.hint;
    if (!msg) { n.hidden = true; return; }
    n.hidden = false;
    n.classList.toggle('info', !state.error);
    const extra = state.error && state.hint ? `<div class="m">${U.esc(state.hint)}</div>` : '';
    $('noticeText').innerHTML = `<b>${U.esc(msg)}</b>${extra}`;
    const src = state.settings && state.settings.source;
    if (state.error && src !== 'claude-code' && src !== 'local') {
      acts.append(button('Sign in to claude.ai', 'primary', () => api.invoke('signIn')));
    }
    if (state.error) acts.append(button('Settings', '', () => api.invoke('openSettings')));
  }

  function button(label, cls, fn) {
    const b = document.createElement('button');
    b.className = 'btn ' + cls;
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  }

  function setDial(usePct, timePct, level) {
    $('hero').dataset.level = level;
    $('dialKey').dataset.level = level;
    const u = Math.max(0, Math.min(100, usePct || 0));
    const t = Math.max(0, Math.min(100, timePct || 0));
    $('dialUse').setAttribute('stroke-dasharray', `${u} ${100 - u}`);
    $('dialUse').style.opacity = u > 0 ? 1 : 0;
    $('dialTime').style.opacity = t > 0 ? 1 : 0;
    $('dialTime').setAttribute('stroke-dasharray', `${t} ${100 - t}`);
  }

  function renderHero(L, now) {
    const pace = $('heroPace');
    pace.className = 'pace';
    pace.innerHTML = '';
    $('dialKey').hidden = false;
    $('heroPctUnit').hidden = false;

    const main = L && (L.fiveHour || L.sevenDay);
    if (main) {
      const isFive = !!L.fiveHour;
      const span = isFive ? 5 * HOUR : 7 * 24 * HOUR;
      const left = main.resetsAt ? main.resetsAt - now : null;
      const timePct = left != null ? (1 - left / span) * 100 : 0;
      const pct = main.pct;
      setDial(pct, timePct, U.level(pct));
      $('heroLabel').textContent = isFive ? '5-hour session' : 'Weekly limit';
      $('heroPct').textContent = Math.round(pct);
      $('heroBig').textContent = pct >= 100 ? 'Limit reached' : `${Math.round(100 - pct)}% left`;
      $('heroSub').textContent = main.resetsAt ? `Resets ${U.fmtWhen(main.resetsAt, now)} · in ${U.fmtLeft(left)}` : 'No active window yet';

      const p = state.projection;
      let text = null, lvl = 'ok';
      if (pct >= 100) { text = `You're at the limit. Back at ${U.fmtClock(main.resetsAt)}.`; lvl = 'crit'; }
      else if (isFive && p && p.hitAt && p.beforeReset) {
        const mins = (p.hitAt - now) / 60000;
        text = `At this pace you'll hit the limit around ${U.fmtClock(p.hitAt)}`;
        lvl = mins < 60 ? 'crit' : 'warn';
      } else if (isFive && p && p.ratePerHour > 0 && main.resetsAt) {
        const end = Math.min(100, pct + p.ratePerHour * ((main.resetsAt - now) / HOUR));
        text = `On pace to finish this window near ${Math.round(end)}%`;
        lvl = end >= 90 ? 'warn' : 'ok';
      } else if (isFive && p && p.idle) {
        text = 'Quiet for a while. Plenty of room.';
      } else if (main.resetsAt && pct > timePct + 20) {
        text = 'Using it faster than the clock is moving'; lvl = 'warn';
      } else if (main.resetsAt && pct > 0) {
        text = 'Comfortable pace';
      }
      if (text) { pace.classList.add(lvl); pace.innerHTML = `<span class="dot"></span><span>${U.esc(text)}</span>`; }
      return;
    }

    const local = state.local;
    if (local && local.available && local.block) {
      const b = local.block;
      setDial(0, ((now - b.start) / (b.end - b.start)) * 100, 'none');
      $('dialKey').hidden = true;
      $('heroLabel').textContent = 'Estimated 5-hour block';
      $('heroPct').textContent = U.fmtTokens(b.tokens);
      $('heroPctUnit').hidden = true;
      $('heroBig').textContent = `${U.fmtTokens(b.tokens)} tokens`;
      $('heroSub').textContent = `Block ends ${U.fmtClock(b.end)} · in ${U.fmtLeft(b.end - now)}`;
      pace.innerHTML = '<span class="dot"></span><span>From Claude Code logs. Connect for real limits.</span>';
      pace.classList.add('warn');
      return;
    }
    setDial(0, 0, 'none');
    $('dialKey').hidden = true;
    $('heroLabel').textContent = state.busy ? 'Checking' : 'Not connected';
    $('heroPct').textContent = '–';
    $('heroPctUnit').hidden = true;
    $('heroBig').textContent = state.busy ? 'Fetching your limits…' : 'No live data yet';
    $('heroSub').textContent = state.busy ? '' : 'Use Claude Code on this PC, or sign in to claude.ai.';
  }

  function renderLimits(L, now) {
    const box = $('limits');
    box.innerHTML = '';
    if (!L) return;
    const rows = [];
    const week = 7 * 24 * HOUR;
    if (L.fiveHour && L.sevenDay) rows.push(['Weekly · all models', L.sevenDay, week]);
    if (L.sevenDaySonnet) rows.push(['Weekly · Sonnet', L.sevenDaySonnet, week]);
    if (L.sevenDayOpus) rows.push(['Weekly · Opus', L.sevenDayOpus, week]);
    for (const [name, w, span] of rows) {
      const tick = w.resetsAt ? Math.max(0, Math.min(100, (1 - (w.resetsAt - now) / span) * 100)) : null;
      const lvl = U.level(w.pct);
      box.insertAdjacentHTML('beforeend', `
        <div class="lim">
          <div class="lim-top"><span class="lim-name">${U.esc(name)}</span><span class="lim-pct">${Math.round(w.pct)}%</span></div>
          <div class="lim-bar"><div class="lim-fill ${lvl === 'ok' ? '' : lvl}" style="width:${Math.min(100, w.pct)}%"></div>${tick != null ? `<span class="lim-tick" style="left:calc(${tick}% - 1px)" title="Time passed in this week"></span>` : ''}</div>
          <div class="lim-meta">${w.resetsAt ? `Resets ${U.fmtWhen(w.resetsAt, now)} · in ${U.fmtLeft(w.resetsAt - now)}` : 'Not started'}</div>
        </div>`);
    }
    if (L.extra && L.extra.enabled) {
      const e = L.extra;
      const money = (v) => { try { return new Intl.NumberFormat([], { style: 'currency', currency: e.currency || 'USD' }).format(v); } catch { return '$' + v.toFixed(2); } };
      const pct = e.pct != null ? e.pct : e.limit ? (e.used / e.limit) * 100 : 0;
      box.insertAdjacentHTML('beforeend', `
        <div class="lim">
          <div class="lim-top"><span class="lim-name">Extra usage this month</span><span class="lim-pct">${money(e.used)}${e.limit ? ` <span class="lim-meta">of ${money(e.limit)}</span>` : ''}</span></div>
          <div class="lim-bar"><div class="lim-fill extra" style="width:${Math.min(100, pct)}%"></div></div>
        </div>`);
    }
  }

  function renderSessions(now) {
    const ul = $('sessions');
    const local = state.local || {};
    const list = local.sessions || [];
    $('runCount').hidden = !local.runningCount;
    $('runCount').textContent = local.runningCount === 1 ? '1 running' : `${local.runningCount} running`;
    if (!local.available) {
      ul.innerHTML = '<li class="s-empty">Claude Code logs were not found on this PC, so running sessions and token charts are off.</li>';
      return;
    }
    if (!list.length) {
      ul.innerHTML = '<li class="s-empty">No Claude Code sessions in the last hour.</li>';
      return;
    }
    ul.innerHTML = list.slice(0, 5).map((s) => `
      <li class="s-item ${s.status}" data-cwd="${U.esc(s.cwd || '')}" title="${U.esc(s.cwd || '')}">
        <span class="s-dot"></span>
        <div class="s-main">
          <div class="s-top"><span class="s-proj">${U.esc(s.project)}</span>${s.model ? `<span class="s-model">${U.esc(s.model)}</span>` : ''}</div>
          <div class="s-prompt">${s.prompt ? U.esc(s.prompt) : '<i>No prompt yet</i>'}</div>
        </div>
        <div class="s-side">
          <div class="s-tok">${U.fmtTokens(s.tokens)}</div>
          <div class="s-ago">${s.status === 'running' ? 'working' : U.fmtAgo(s.lastAt, now)}</div>
        </div>
      </li>`).join('');
  }

  function renderFooter(now) {
    const labels = {
      'claude-code': 'Live via Claude Code login',
      'claude-web': 'Live via claude.ai',
      local: 'Local Claude Code logs',
      none: 'Not connected',
    };
    let src = labels[state.source] || '';
    if (state.fetchedAt && state.limits) src += ` · ${U.fmtAgo(state.fetchedAt, now)}`;
    $('src').textContent = src;
    const l = state.local || {};
    $('today').innerHTML = l.available ? `Today <b>${U.fmtTokens(l.today)}</b> tokens` : '';
  }

  // -------------------------------------------------------------- chart
  const W = 360, H = 132, PL = 30, PR = 4, PT = 6, PB = 18;
  const IW = W - PL - PR, IH = H - PT - PB;

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  function renderChart() {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const svg = $('chart');
    svg.innerHTML = '';
    $('tip').hidden = true;
    $('chartEmpty').hidden = true;
    const legend = $('legend');
    legend.innerHTML = '';
    svg.onmousemove = null;
    svg.onmouseleave = () => { $('tip').hidden = true; const g = svg.querySelector('.hover'); if (g) g.remove(); };
    if (tab === 'history') return chartHistory(svg, legend);
    return chartTokens(svg, legend, tab === 'hours');
  }

  function empty(msg) { $('chartEmpty').hidden = false; $('chartEmpty').innerHTML = `<span>${U.esc(msg)}</span>`; }

  function chartHistory(svg, legend) {
    const now = Date.now();
    const t0 = now - 24 * HOUR;
    const hist = (state.history || []).filter((h) => h.t >= t0);
    legend.innerHTML = `<span><i class="sw" style="background:${css('--accent')}"></i>5-hour</span><span><i class="sw dash"></i>Weekly</span><span class="r">last 24 hours</span>`;
    drawGrid(svg, [0, 50, 100], (v) => v + '%', 100);
    const x = (t) => PL + ((t - t0) / (24 * HOUR)) * IW;
    const y = (v) => PT + IH - (Math.min(100, v) / 100) * IH;
    for (let i = 0; i <= 4; i++) {
      const t = t0 + i * 6 * HOUR;
      const tx = el('text', { x: x(t), y: H - 4, 'text-anchor': i === 0 ? 'start' : i === 4 ? 'end' : 'middle' }, svg);
      tx.textContent = i === 4 ? 'now' : U.fmtClock(t).replace(':00', '');
    }
    if (hist.length < 2) return empty(state.limits ? 'Collecting history. The chart fills in as the app runs.' : 'Connect a live source to chart your limit over time.');

    const defs = el('defs', {}, svg);
    const g = el('linearGradient', { id: 'gFive', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: '0%', 'stop-color': css('--accent'), 'stop-opacity': 0.38 }, g);
    el('stop', { offset: '100%', 'stop-color': css('--accent'), 'stop-opacity': 0.02 }, g);

    const segs = (key) => {
      const out = []; let cur = [];
      for (const h of hist) {
        if (h[key] == null) continue;
        const prev = cur[cur.length - 1];
        // Break the line across gaps (PC asleep) and across 5-hour resets.
        if (prev && (h.t - prev.t > 25 * 60_000 || (key === 'five' && h.fiveReset !== prev.fiveReset && h[key] < prev[key]))) { out.push(cur); cur = []; }
        cur.push(h);
      }
      if (cur.length) out.push(cur);
      return out;
    };
    for (const s of segs('five')) {
      if (s.length === 1) { el('circle', { cx: x(s[0].t), cy: y(s[0].five), r: 2, fill: css('--accent') }, svg); continue; }
      const line = s.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.five).toFixed(1)}`).join('');
      el('path', { d: `${line}L${x(s[s.length - 1].t).toFixed(1)},${PT + IH}L${x(s[0].t).toFixed(1)},${PT + IH}Z`, fill: 'url(#gFive)' }, svg);
      el('path', { d: line, fill: 'none', stroke: css('--accent'), 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
    }
    for (const s of segs('week')) {
      if (s.length < 2) continue;
      const line = s.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.week).toFixed(1)}`).join('');
      el('path', { d: line, fill: 'none', stroke: css('--muted'), 'stroke-width': 1.4, 'stroke-dasharray': '4 3' }, svg);
    }
    svg.onmousemove = (ev) => {
      const r = svg.getBoundingClientRect();
      const mx = ev.clientX - r.left;
      const t = t0 + ((mx - PL) / IW) * 24 * HOUR;
      let best = null;
      for (const h of hist) if (!best || Math.abs(h.t - t) < Math.abs(best.t - t)) best = h;
      if (!best || Math.abs(best.t - t) > 40 * 60_000) { svg.onmouseleave(); return; }
      hover(svg, x(best.t), best.five != null ? y(best.five) : null);
      tip(x(best.t), `<b>${U.fmtClock(best.t)}</b><br>${best.five != null ? `<span class="sw" style="background:${css('--accent')}"></span>5-hour ${Math.round(best.five)}%<br>` : ''}${best.week != null ? `<span class="sw" style="background:${css('--muted')}"></span>Weekly ${Math.round(best.week)}%` : ''}`);
    };
  }

  function chartTokens(svg, legend, hourly) {
    const local = state.local || {};
    const data = (hourly ? local.hourly : local.daily) || [];
    const series = [
      ['output', 'Output', css('--s-out')],
      ['input', 'Input', css('--s-in')],
      ['cacheWrite', 'Cache write', css('--s-cw')],
    ];
    const total = (d) => d.input + d.output + d.cacheWrite;
    const sum = data.reduce((a, d) => a + total(d), 0);
    legend.innerHTML = series.map(([, n, c]) => `<span><i class="sw" style="background:${c}"></i>${n}</span>`).join('') +
      `<span class="r">${U.fmtTokens(sum)} total</span>`;
    if (!local.available) { drawGrid(svg, [0], () => '', 1); return empty('Claude Code logs not found on this PC.'); }
    const max = niceMax(Math.max(...data.map(total), 0));
    drawGrid(svg, [0, max / 2, max], (v) => (v ? U.fmtTokens(v) : '0'), max);
    if (!sum) return empty(hourly ? 'No Claude Code activity in the last 24 hours.' : 'No Claude Code activity this week.');

    const n = data.length;
    const slot = IW / n;
    const bw = Math.max(3, Math.min(hourly ? 10 : 30, slot * 0.68));
    const y = (v) => (v / max) * IH;
    data.forEach((d, i) => {
      const cx = PL + slot * i + slot / 2;
      let acc = 0;
      series.forEach(([k, , c], si) => {
        const v = d[k];
        if (!v) return;
        const hgt = Math.max(1, y(v));
        const top = PT + IH - y(acc) - hgt;
        const isTop = series.slice(si + 1).every(([k2]) => !d[k2]);
        el('rect', { x: cx - bw / 2, y: top, width: bw, height: hgt, rx: isTop ? 2 : 0, fill: c }, svg);
        acc += v;
      });
      const showLabel = hourly ? (i % 6 === 0 || i === n - 1) : true;
      if (showLabel) {
        const tx = el('text', { x: cx, y: H - 4, 'text-anchor': 'middle' }, svg);
        tx.textContent = hourly ? (i === n - 1 ? 'now' : U.fmtClock(d.t).replace(':00', '')) :
          (i === n - 1 ? 'Today' : new Date(d.t).toLocaleDateString([], { weekday: 'short' }));
      }
    });
    svg.onmousemove = (ev) => {
      const r = svg.getBoundingClientRect();
      const i = Math.floor((ev.clientX - r.left - PL) / slot);
      const d = data[i];
      if (!d) { svg.onmouseleave(); return; }
      const cx = PL + slot * i + slot / 2;
      hover(svg, cx, null);
      const when = hourly ? `${U.fmtClock(d.t)}–${U.fmtClock(d.t + HOUR)}` : new Date(d.t).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
      tip(cx, `<b>${when}</b> · ${U.fmtTokens(total(d))}<br>` + series.map(([k, nm, c]) => `<span class="sw" style="background:${c}"></span>${nm} ${U.fmtTokens(d[k])}`).join('<br>') +
        `<br><span class="sw" style="background:transparent;border:1px solid ${css('--faint')}"></span>Cache read ${U.fmtTokens(d.cacheRead)}`);
    };
  }

  function drawGrid(svg, ticks, fmt, max) {
    for (const v of ticks) {
      const yy = PT + IH - (v / max) * IH;
      el('line', { x1: PL, x2: W - PR, y1: yy, y2: yy, class: 'grid' }, svg);
      const tx = el('text', { x: PL - 6, y: yy + 3, 'text-anchor': 'end' }, svg);
      tx.textContent = fmt(v);
    }
  }

  function hover(svg, x, y) {
    let g = svg.querySelector('.hover');
    if (g) g.remove();
    g = el('g', { class: 'hover' }, svg);
    el('line', { x1: x, x2: x, y1: PT, y2: PT + IH, class: 'hl' }, g);
    if (y != null) el('circle', { cx: x, cy: y, r: 3.5, fill: css('--bg'), stroke: css('--accent'), 'stroke-width': 2 }, g);
  }

  function tip(x, html) {
    const t = $('tip');
    t.innerHTML = html;
    t.hidden = false;
    const w = t.offsetWidth;
    const left = x + 10 + w > W ? x - w - 10 : x + 10;
    t.style.left = Math.max(0, left) + 'px';
    t.style.top = '4px';
  }

  // ------------------------------------------------------------- sizing
  let lastH = 0;
  function fit() {
    requestAnimationFrame(() => {
      const h = Math.ceil($('card').getBoundingClientRect().height + 18);
      if (Math.abs(h - lastH) > 1) { lastH = h; api.send('resize', h); }
    });
  }

  // ------------------------------------------------------------- events
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    try { localStorage.setItem('cu.tab', tab); } catch { /* ignore */ }
    renderChart();
  }));
  $('btnRefresh').addEventListener('click', () => { $('btnRefresh').classList.add('spin'); api.invoke('refresh').then((s) => { if (s) { state = s; render(); } }); });
  $('btnPin').addEventListener('click', () => { const on = !(state && state.pinned); if (state) state.pinned = on; api.send('pin', on); render(); });
  $('btnSettings').addEventListener('click', () => api.invoke('openSettings'));
  $('sessions').addEventListener('dblclick', (e) => {
    const li = e.target.closest('.s-item');
    if (li && li.dataset.cwd) api.invoke('openFolder', li.dataset.cwd);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.send('close'); });
  // Clicking inside pins the popup so it does not vanish while you read.
  document.addEventListener('mousedown', () => { if (state && !state.pinned) { state.pinned = true; api.send('pin', true); render(); } });

  function enter() { $('card').classList.add('in'); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') enter(); });
  api.on('closing', () => $('card').classList.remove('in'));
  api.on('opening', () => requestAnimationFrame(enter));

  api.on('state', (s) => {
    const firstShow = !state;
    state = s;
    render();
    if (firstShow || document.visibilityState === 'visible') enter();
  });
  api.invoke('getState').then((s) => { if (s) { state = s; render(); enter(); } });
  setInterval(() => { if (document.visibilityState === 'visible') render(); }, 20_000);
})();
