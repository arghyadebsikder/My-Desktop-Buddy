(function () {
  const F = window.NS;
  const api = F.bridge();
  const $ = (id) => document.getElementById(id);
  const NS_SVG = 'http://www.w3.org/2000/svg';
  let state = null;
  let live = []; // [t, down, up]
  const local = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
  let view = local('ns.view', 'live');
  let range = Number(local('ns.range', '60'));
  let uv = local('ns.uv', 'month');
  let anchor = Date.now();
  let series = null;

  F.applyTheme(api.theme);
  api.onTheme((t) => { F.applyTheme(t); renderAll(); });

  const U = () => (state && state.settings) || {};
  const spd = (v) => F.speed(v, U());
  const byt = (v) => F.bytes(v, U());

  // ------------------------------------------------------------------ helpers
  function el(name, attrs, parent) {
    const n = document.createElementNS(NS_SVG, name);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function setColors() {
    const s = U();
    document.documentElement.style.setProperty('--down', s.downColor || '#3d9bf5');
    document.documentElement.style.setProperty('--up', s.upColor || '#d9843a');
  }
  // A tidy axis: about three steps of 1, 2, 2.5 or 5 x 10^n in the display unit.
  function niceScale(peak, base = 1000) {
    if (!(peak > 0)) peak = 1;
    let unit = 1;
    while (peak / unit >= (base === 1024 ? 1000 : base)) unit *= base;
    const x = peak / unit;
    const raw = x / 3;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= raw);
    const n = Math.max(1, Math.ceil(x / step - 1e-9));
    return { max: step * n * unit, step: step * unit, n };
  }
  function tipAt(tip, body, x, w) {
    tip.innerHTML = body;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    const left = Math.max(0, Math.min(w - tw, x + 14 > w - tw ? x - tw - 14 : x + 14));
    tip.style.left = left + 'px';
  }

  // ------------------------------------------------------------------ render
  function renderAll() {
    if (!state) return;
    if (state.theme) F.applyTheme(state.theme);
    setColors();
    $('btnPin').classList.toggle('on', !!state.pinned);
    const sel = $('sel');
    sel.textContent = state.online === false ? 'Offline' : state.selection || '';
    sel.classList.toggle('off', state.online === false);
    document.querySelectorAll('.seg-b').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    $('vLive').hidden = view !== 'live';
    $('vUsage').hidden = view !== 'usage';
    $('vTest').hidden = view !== 'test';
    renderNotice();
    if (view === 'live') { renderNow(); renderLive(); renderUsed(); renderAdapters(); }
    if (view === 'usage') { renderUsage(); renderCap(); renderSummary(); }
    if (view === 'test') renderTest();
    renderFooter();
    fit();
  }

  function renderNotice() {
    const n = $('notice');
    if (state.error) {
      n.hidden = false;
      n.innerHTML = `<b>Can't read the network counters.</b><div class="muted">${F.esc(state.error)}</div>`;
    } else n.hidden = true;
  }

  function renderNow() {
    const c = state.current || { down: 0, up: 0 };
    const d = spd(c.down), u = spd(c.up);
    $('nowDown').textContent = d.num; $('nowDownU').textContent = d.unit;
    $('nowUp').textContent = u.num; $('nowUpU').textContent = u.unit;
    const ss = state.session;
    if (ss) {
      $('peakDown').textContent = `Peak ${spd(ss.peakDown).text}`;
      $('peakUp').textContent = `Peak ${spd(ss.peakUp).text}`;
    }
  }

  function renderLive() {
    document.querySelectorAll('#liveRange .pill-b').forEach((b) => b.classList.toggle('on', Number(b.dataset.range) === range));
    const svg = $('liveChart');
    const W = svg.clientWidth || 400, H = 150;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = '';
    const now = Date.now();
    const from = now - range * 1000;
    let pts = live.filter((p) => p[0] >= from);
    // Thin out long ranges to about one point per 2 px.
    const maxPts = Math.floor(W / 2);
    if (pts.length > maxPts) {
      const bucket = Math.ceil(pts.length / maxPts);
      const out = [];
      for (let i = 0; i < pts.length; i += bucket) {
        const g = pts.slice(i, i + bucket);
        out.push([g[g.length - 1][0], Math.max(...g.map((p) => p[1])), Math.max(...g.map((p) => p[2]))]);
      }
      pts = out;
    }
    const left = 0, right = W - 62, top = 8, bottom = H - 20;
    let peak = 0;
    for (const p of pts) peak = Math.max(peak, p[1], p[2]);
    const bits = U().unitSystem === 'bits';
    const base = F.base(U());
    const sc = niceScale(Math.max(peak * (bits ? 8 : 1), (bits ? 8 : 1) * 16 * 1024), base);
    const maxY = sc.max / (bits ? 8 : 1);
    const x = (t) => left + ((t - from) / (range * 1000)) * (right - left);
    const y = (v) => bottom - (v / maxY) * (bottom - top);
    // grid + y labels on the right
    for (let i = 0; i <= sc.n; i++) {
      const v = (sc.step / (bits ? 8 : 1)) * i;
      const yy = y(v);
      el('line', { x1: left, x2: right, y1: yy, y2: yy, class: i === 0 ? 'base' : 'grid' }, svg);
      if (i > 0) { const t = el('text', { x: right + 8, y: yy + 3.5 }, svg); t.textContent = spd(v).text.replace(/\.0+(?= )/, ''); }
    }
    // x labels
    const xl = range === 60 ? [['60s', from], ['30s', now - 30000], ['now', now]] : range === 300 ? [['5 min', from], ['2.5 min', now - 150000], ['now', now]] : [['1 h', from], ['30 min', now - 1800000], ['now', now]];
    for (const [label, t] of xl) {
      const tx = el('text', { x: x(t), y: H - 4, 'text-anchor': t === from ? 'start' : t === now ? 'end' : 'middle' }, svg);
      tx.textContent = label;
    }
    const tip = $('liveTip');
    if (pts.length < 2) {
      const t = el('text', { x: (right - left) / 2, y: (top + bottom) / 2, 'text-anchor': 'middle' }, svg);
      t.textContent = 'Collecting…';
      tip.hidden = true;
      $('liveAvg').textContent = '';
      return;
    }
    const down = css('--down'), up = css('--up');
    const line = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
    const area = `${line(1)}L${x(pts[pts.length - 1][0]).toFixed(1)},${bottom}L${x(pts[0][0]).toFixed(1)},${bottom}Z`;
    el('path', { d: area, fill: down, 'fill-opacity': 0.16 }, svg);
    el('path', { d: line(1), fill: 'none', stroke: down, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
    el('path', { d: line(2), fill: 'none', stroke: up, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
    // current-value markers with a surface ring
    const lp = pts[pts.length - 1];
    el('circle', { cx: x(lp[0]), cy: y(lp[1]), r: 4, fill: down, stroke: css('--bg'), 'stroke-width': 2 }, svg);
    el('circle', { cx: x(lp[0]), cy: y(lp[2]), r: 4, fill: up, stroke: css('--bg'), 'stroke-width': 2 }, svg);

    const avgD = pts.reduce((a, p) => a + p[1], 0) / pts.length, avgU = pts.reduce((a, p) => a + p[2], 0) / pts.length;
    $('liveAvg').innerHTML = `Average <b>${F.esc(spd(avgD).text)}</b> · <b>${F.esc(spd(avgU).text)}</b>`;

    // crosshair + tooltip
    const cross = el('line', { y1: top, y2: bottom, class: 'cross', visibility: 'hidden' }, svg);
    const hit = el('rect', { x: left, y: 0, width: right - left, height: H, class: 'hit' }, svg);
    hit.addEventListener('mousemove', (e) => {
      const r = svg.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const t = from + ((mx - left) / (right - left)) * range * 1000;
      let best = pts[0];
      for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
      const bx = x(best[0]);
      cross.setAttribute('x1', bx); cross.setAttribute('x2', bx); cross.setAttribute('visibility', 'visible');
      const ago = Math.round((Date.now() - best[0]) / 1000);
      tipAt(tip, `<div class="h">${ago < 2 ? 'Now' : F.clock(best[0]) + (range <= 300 ? ` · ${ago}s ago` : '')}</div>
        <div><span class="sw sw-d"></span>Download ${F.esc(spd(best[1]).text)}</div>
        <div><span class="sw sw-u"></span>Upload ${F.esc(spd(best[2]).text)}</div>`, bx, W);
    });
    hit.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  }

  function kvRow(label, rx, tx) {
    return `<div class="kv-row"><span class="k">${F.esc(label)}</span>
      <span class="v"><i style="background:var(--down)"></i>${F.esc(byt(rx))}</span>
      <span class="v"><i style="background:var(--up)"></i>${F.esc(byt(tx))}</span>
      <span class="v t">${F.esc(byt(rx + tx))}</span></div>`;
  }

  function renderUsed() {
    const s = state.summary, ss = state.session;
    if (!s || !ss) return;
    $('usedRows').innerHTML = kvRow('Today', s.today.rx, s.today.tx) + kvRow(`Since My Desktop Buddy started (${F.clock(ss.since)})`, ss.rx, ss.tx);
  }

  const ICONS = {
    wifi: '<path d="M2.5 7.5a11 11 0 0 1 15 0M5 10.3a7.2 7.2 0 0 1 10 0M7.6 13a3.4 3.4 0 0 1 4.8 0"/><circle cx="10" cy="15.6" r=".9"/>',
    ethernet: '<rect x="3" y="4" width="14" height="10" rx="1.5"/><path d="M6.5 14v2.5M10 14v2.5M13.5 14v2.5M6.5 8h7"/>',
    cellular: '<path d="M4 16v-2M8 16v-5M12 16V8M16 16V4"/>',
    other: '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2.2 2 2.2 12 0 14M10 3c-2.2 2-2.2 12 0 14"/>',
  };

  function renderAdapters() {
    const specific = !['auto', 'all'].includes(U().adapter || 'auto');
    const list = (state.adapters || []).filter((a) => a.counted && (a.up || specific));
    const others = (state.adapters || []).filter((a) => !a.counted && a.up);
    const box = $('adapters');
    if (!list.length) {
      box.innerHTML = `<div class="ad-more">${state.online === false ? 'No network adapter is connected.' : 'No adapter matches the one chosen in Settings.'}</div>`;
      return;
    }
    box.innerHTML = list.map((a) => {
      const rows = [
        ['Type', F.kindLabel(a.kind)],
        ['Link speed', F.linkSpeed(a.linkSpeed)],
        ...(a.v4 && a.v4.length ? [['IPv4', a.v4.join(', ')]] : []),
        ...(a.v6 && a.v6.length ? [['IPv6', a.v6[0]]] : []),
        ...(a.mac ? [['MAC', a.mac]] : []),
      ];
      return `<div class="ad">
        <div class="ad-top"><svg class="ad-ico" viewBox="0 0 20 20">${ICONS[a.kind] || ICONS.other}</svg>
          <span class="ad-name">${F.esc(a.name)}</span>
          <span class="ad-state ${a.up ? '' : 'down'}"><i></i>${a.up ? 'Connected' : 'Disconnected'}</span></div>
        <div class="ad-desc" title="${F.esc(a.desc)}">${F.esc(a.desc)}</div>
        <div class="ad-grid">${rows.map(([k, v]) => `<span class="k">${k}</span><span class="v">${F.esc(v)}</span>`).join('')}</div>
      </div>`;
    }).join('') + (others.length ? `<div class="ad-more">Not counted: ${others.map((a) => F.esc(a.name)).join(', ')}</div>` : '');
  }

  // ------------------------------------------------------------------ usage
  async function loadSeries() {
    series = await api.invoke('series', uv, anchor);
    renderUsage();
    fit();
  }

  function periodTitle() {
    const a = new Date(anchor);
    if (uv === 'day') {
      const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
      const t = a.toDateString() === today.toDateString() ? 'Today' : a.toDateString() === y.toDateString() ? 'Yesterday' : a.toLocaleDateString([], { weekday: 'long' });
      return [t, a.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })];
    }
    if (uv === 'month') return [a.toLocaleDateString([], { month: 'long', year: 'numeric' }), 'Each bar is one day'];
    if (uv === 'year') return [String(a.getFullYear()), 'Each bar is one month'];
    return [`${a.getFullYear() - 9} to ${a.getFullYear()}`, 'Each bar is one year'];
  }

  function shift(dir) {
    const a = new Date(anchor);
    if (uv === 'day') a.setDate(a.getDate() + dir);
    else if (uv === 'month') { a.setDate(1); a.setMonth(a.getMonth() + dir); }
    else if (uv === 'year') a.setFullYear(a.getFullYear() + dir);
    else a.setFullYear(a.getFullYear() + dir * 10);
    if (a.getTime() > Date.now()) return;
    anchor = a.getTime();
    loadSeries();
  }

  function canGoNext() {
    const a = new Date(anchor), n = new Date();
    if (uv === 'day') return a.toDateString() !== n.toDateString();
    if (uv === 'month') return a.getFullYear() * 12 + a.getMonth() < n.getFullYear() * 12 + n.getMonth();
    return a.getFullYear() < n.getFullYear();
  }

  function renderUsage() {
    document.querySelectorAll('#usageTabs .tab').forEach((b) => b.classList.toggle('on', b.dataset.uv === uv));
    const [t, sub] = periodTitle();
    $('pTitle').textContent = t; $('pSub').textContent = sub;
    $('nextP').disabled = !canGoNext();
    const svg = $('barChart');
    const W = svg.clientWidth || 400, H = 160;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = '';
    const tip = $('barTip'); tip.hidden = true;
    const empty = $('barEmpty'); empty.hidden = true;
    if (!series || series.view !== uv) { $('pTotal').textContent = ''; return; }
    const bars = series.bars;
    const tot = series.total || { rx: 0, tx: 0 };
    const nDays = bars.filter((b) => !b.future).length || 1;
    $('pTotal').innerHTML = `Total <b>${F.esc(byt(tot.rx + tot.tx))}</b>` + (uv === 'month' && tot.rx + tot.tx > 0 ? ` · ${F.esc(byt((tot.rx + tot.tx) / nDays))}/day` : '');

    const left = 0, right = W - 56, top = 8, bottom = H - 22;
    const peak = Math.max(0, ...bars.map((b) => b.rx + b.tx));
    const base = F.base({ unitBase: U().unitBase });
    const sc = niceScale(Math.max(peak, 1024 * 1024), base);
    const maxY = sc.max;
    const y = (v) => bottom - (v / maxY) * (bottom - top);
    for (let i = 0; i <= sc.n; i++) {
      const v = sc.step * i, yy = y(v);
      el('line', { x1: left, x2: right, y1: yy, y2: yy, class: i === 0 ? 'base' : 'grid' }, svg);
      if (i > 0) { const tx = el('text', { x: right + 8, y: yy + 3.5 }, svg); tx.textContent = byt(v).replace(/\.0+(?= )/, ''); }
    }
    if (uv === 'day' && !series.hourly) {
      empty.hidden = false;
      empty.innerHTML = `<span>Hour-by-hour detail is kept for the last 7 days.<br>This day used <b>${F.esc(byt(tot.rx + tot.tx))}</b> in total.</span>`;
      return;
    }
    if (peak <= 0) {
      empty.hidden = false;
      empty.innerHTML = `<span>${bars.some((b) => !b.future) ? 'No data recorded for this period yet.' : 'This period has not started yet.'}</span>`;
    }
    const n = bars.length;
    const slot = (right - left) / n;
    const bw = Math.max(3, Math.min(28, slot * 0.68));
    const down = css('--down'), up = css('--up');
    const labelEvery = uv === 'day' ? 3 : uv === 'month' ? 5 : 1;
    bars.forEach((b, i) => {
      const cx = left + slot * i + slot / 2;
      const bx = cx - bw / 2;
      const r = Math.min(4, bw / 2);
      const hd = b.rx > 0 ? Math.max(2, bottom - y(b.rx)) : 0;
      const hu = b.tx > 0 ? Math.max(2, bottom - y(b.tx)) : 0;
      const gap = hd && hu ? 2 : 0;
      const hl = el('rect', { x: left + slot * i + 1, y: top - 4, width: slot - 2, height: bottom - top + 4, rx: 4, class: 'bar-hl', opacity: 0 }, svg);
      // download segment sits on the baseline; upload is stacked on top with a 2px surface gap.
      if (hd) el('path', { d: roundTop(bx, bottom - hd, bw, hd, hu ? 0 : r), fill: down }, svg);
      if (hu) el('path', { d: roundTop(bx, bottom - hd - gap - hu, bw, hu, r), fill: up }, svg);
      const isLabel = uv === 'month' ? (i === 0 || (i + 1) % labelEvery === 0) : i % labelEvery === 0;
      if (isLabel) {
        const tx = el('text', { x: cx, y: H - 6, 'text-anchor': 'middle' }, svg);
        tx.textContent = b.label;
      }
      const hit = el('rect', { x: left + slot * i, y: 0, width: slot, height: H, class: 'hit' }, svg);
      hit.addEventListener('mouseenter', () => {
        hl.setAttribute('opacity', 1);
        const when = uv === 'day' ? `${String(b.label).padStart(2, '0')}:00 to ${String((Number(b.label) + 1) % 24).padStart(2, '0')}:00`
          : uv === 'month' ? F.date(b.t, { weekday: 'short', day: 'numeric', month: 'short' })
          : uv === 'year' ? F.date(b.t, { month: 'long', year: 'numeric' }) : String(b.label);
        tipAt(tip, `<div class="h">${F.esc(when)}</div>
          <div><span class="sw sw-d"></span>Download ${F.esc(byt(b.rx))}</div>
          <div><span class="sw sw-u"></span>Upload ${F.esc(byt(b.tx))}</div>
          <div class="muted">Total ${F.esc(byt(b.rx + b.tx))}</div>`, cx, W);
      });
      hit.addEventListener('mouseleave', () => { hl.setAttribute('opacity', 0); tip.hidden = true; });
      hit.addEventListener('click', () => {
        if (uv === 'year') { uv = 'month'; anchor = b.t; save('ns.uv', uv); loadSeries(); }
        else if (uv === 'years') { uv = 'year'; anchor = b.t; save('ns.uv', uv); loadSeries(); }
        else if (uv === 'month' && Date.now() - b.t < 8 * 86400_000 && !b.future) { uv = 'day'; anchor = b.t; save('ns.uv', uv); loadSeries(); }
      });
    });
  }

  function roundTop(x, y, w, h, r) {
    if (h <= 0) return '';
    r = Math.min(r, h, w / 2);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  function renderCap() {
    const c = state.cap;
    $('capBlock').hidden = !c;
    if (!c) return;
    const pct = Math.min(100, c.pct);
    $('capUsed').textContent = byt(c.used);
    $('capOf').textContent = `of ${byt(c.limit)} · ${Math.round(c.pct)}%`;
    const fill = $('capFill');
    fill.style.width = pct + '%';
    fill.className = 'cap-fill' + (c.pct >= 100 ? ' crit' : c.pct >= 80 ? ' warn' : '');
    const timePct = Math.min(100, ((Date.now() - c.start) / (c.next - c.start)) * 100);
    $('capTick').style.left = `calc(${timePct}% - 1px)`;
    $('capReset').textContent = `Resets ${F.date(c.next, { day: 'numeric', month: 'short' })} · ${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'} left`;
    const over = c.projected > c.limit;
    $('capMeta').innerHTML = `At this pace you'll use about <b>${F.esc(byt(c.projected))}</b> this cycle${over ? ', more than your limit' : ''}.` +
      (c.used < c.limit ? `<br>You can use ${F.esc(byt(c.perDayLeft))} a day and stay under it. The line marks how far through the month you are.` : '<br>You are over your limit for this cycle.');
  }

  function renderSummary() {
    const s = state.summary;
    if (!s) return;
    const tile = (k, v) => `<div class="g-tile"><div class="k">${F.esc(k)}</div><div class="v">${F.esc(byt(v.rx + v.tx))}</div>
      <div class="s">↓ ${F.esc(byt(v.rx))}</div><div class="s">↑ ${F.esc(byt(v.tx))}</div></div>`;
    $('sumGrid').innerHTML = tile('Today', s.today) + tile('Yesterday', s.yesterday) + tile('This week', s.week) +
      tile('This month', s.month) + tile('Last month', s.lastMonth) + tile('This year', s.year);
    const facts = [];
    facts.push(`Daily average this month: <b>${F.esc(byt(s.dailyAvgMonth))}</b>`);
    if (s.busiest30) facts.push(`Busiest day in the last 30 days: <b>${F.esc(F.date(s.busiest30.day, { weekday: 'short', day: 'numeric', month: 'short' }))}</b>, ${F.esc(byt(s.busiest30.rx + s.busiest30.tx))}`);
    facts.push(`All time since ${F.esc(F.date(s.since))}: <b>${F.esc(byt(s.all.rx + s.all.tx))}</b>`);
    $('facts').innerHTML = facts.map((f) => `<div>${f}</div>`).join('');
  }

  // ------------------------------------------------------------------ speed test
  const PHASE = { connect: 'Connecting', ping: 'Measuring ping', download: 'Testing download', upload: 'Testing upload', done: 'Done' };

  function renderTest() {
    const t = state.test || {};
    const last = (state.tests || [])[0];
    const failed = !t.running && t.error;
    const btn = $('btnTest');
    btn.textContent = t.running ? 'Stop' : last ? 'Test again' : 'Start test';
    btn.classList.toggle('stop', !!t.running);
    btn.classList.toggle('primary', !t.running);
    const fill = $('gFill');
    if (t.running) {
      const lv = t.live || {};
      $('gLab').textContent = PHASE[t.phase] || 'Working';
      const v = t.phase === 'ping' ? lv.ping : lv.mbps;
      $('gNum').textContent = v != null ? (t.phase === 'ping' ? Math.round(v) : F.mbps(v)) : '–';
      $('gUnit').textContent = t.phase === 'ping' ? 'ms' : 'Mbps';
      fill.className = 'g-fill' + (t.phase === 'download' ? ' down' : t.phase === 'upload' ? ' up' : '');
      const steps = { connect: 0, ping: 0, download: 1, upload: 2 };
      fill.style.width = `${(((steps[t.phase] || 0) + (t.progress || 0)) / 3) * 100}%`;
    } else if (last) {
      $('gLab').textContent = t.error ? 'Test failed' : `Last test · ${F.date(last.at, { day: 'numeric', month: 'short' })} ${F.clock(last.at)}`;
      $('gNum').textContent = t.error ? '–' : F.mbps(last.down); $('gUnit').textContent = t.error ? 'Mbps' : 'Mbps download';
      fill.className = 'g-fill down'; fill.style.width = t.error ? '0%' : '100%';
    } else {
      $('gLab').textContent = t.error ? 'Test failed' : 'Ready';
      $('gNum').textContent = '–'; $('gUnit').textContent = 'Mbps';
      fill.style.width = '0%';
    }
    const r = t.running || failed ? null : last;
    const lv = (t.running && t.live) || {};
    const tileR = (k, v, u, sw) => `<div class="r-tile"><div class="k">${sw ? `<i class="sw ${sw}"></i>` : ''}${k}</div><div class="v">${v}</div><div class="u">${u}</div></div>`;
    const dn = r ? r.down : lv.down != null ? lv.down : t.phase === 'download' ? lv.mbps : null;
    const upv = r ? r.up : t.phase === 'upload' ? lv.mbps : null;
    const ping = r ? r.ping : lv.ping;
    $('results').innerHTML =
      tileR('Download', dn != null ? F.mbps(dn) : '–', 'Mbps', 'sw-d') +
      tileR('Upload', upv != null ? F.mbps(upv) : '–', 'Mbps', 'sw-u') +
      tileR('Ping', ping != null ? Math.round(ping) : '–', 'ms') +
      tileR('Jitter', r ? (r.jitter < 10 ? r.jitter.toFixed(1) : Math.round(r.jitter)) : '–', 'ms');
    $('testMeta').innerHTML = t.error ? `<span class="err">${F.esc(t.error)}</span>`
      : r ? `${F.esc(r.server)}${r.loc ? ` (${F.esc(r.loc)})` : ''}${r.ip ? ` · Your public IP ${F.esc(r.ip)}` : ''} · Used ${F.esc(F.bytes(r.usedBytes, { unitBase: 1000 }))}${r.seconds ? ` in ${r.seconds} s` : ''}` : '';
    const hist = (state.tests || []).slice(t.running ? 0 : 1, 11);
    $('testHist').innerHTML = hist.length ? hist.map((h) => `<li><span class="when">${F.esc(F.date(h.at, { day: 'numeric', month: 'short' }))} ${F.esc(F.clock(h.at))}</span>
      <span>↓ ${F.mbps(h.down)}</span><span>↑ ${F.mbps(h.up)}</span><span class="muted">${Math.round(h.ping)} ms</span></li>`).join('')
      : '<li><span class="empty">Your past results will show here.</span></li>';
  }

  function renderFooter() {
    const s = U();
    const every = Number(s.refreshMs) >= 1000 ? `${Number(s.refreshMs) / 1000} s` : `${Number(s.refreshMs) / 1000} s`;
    $('ftrL').textContent = `Updates every ${every}`;
    const today = state.summary && state.summary.today;
    $('ftrR').innerHTML = today ? `Today <b>${F.esc(byt(today.rx + today.tx))}</b>` : '';
  }

  // ------------------------------------------------------------------ sizing
  let lastH = 0;
  function fit() {
    requestAnimationFrame(() => {
      const card = $('card');
      const h = Math.ceil(card.scrollHeight + 2 + 16);
      if (Math.abs(h - lastH) > 1) { lastH = h; api.send('resize', h); }
    });
  }

  // ------------------------------------------------------------------ events
  document.querySelectorAll('.seg-b').forEach((b) => b.addEventListener('click', () => {
    view = b.dataset.view; save('ns.view', view);
    if (view === 'usage') loadSeries();
    renderAll();
  }));
  document.querySelectorAll('#liveRange .pill-b').forEach((b) => b.addEventListener('click', () => {
    range = Number(b.dataset.range); save('ns.range', String(range)); renderLive();
  }));
  document.querySelectorAll('#usageTabs .tab').forEach((b) => b.addEventListener('click', () => {
    uv = b.dataset.uv; save('ns.uv', uv); anchor = Date.now(); loadSeries();
  }));
  $('prevP').addEventListener('click', () => shift(-1));
  $('nextP').addEventListener('click', () => shift(1));
  $('btnTest').addEventListener('click', () => {
    if (state && state.test && state.test.running) api.invoke('stopTest');
    else { if (state) state.test = { running: true, phase: 'connect', progress: 0 }; renderAll(); api.invoke('startTest'); }
  });
  $('btnPin').addEventListener('click', () => { const on = !(state && state.pinned); if (state) state.pinned = on; api.send('pin', on); renderAll(); });
  $('btnSettings').addEventListener('click', () => api.invoke('openSettings'));
  $('btnAdapters').addEventListener('click', () => api.invoke('openSettings'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.send('close'); });
  document.addEventListener('mousedown', () => { if (state && !state.pinned) { state.pinned = true; api.send('pin', true); $('btnPin').classList.add('on'); } });

  function enter() { $('card').classList.add('in'); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') enter(); });
  api.on('closing', () => $('card').classList.remove('in'));
  api.on('opening', async (o) => {
    if (o && o.view) { view = o.view; save('ns.view', view); }
    live = (await api.invoke('getLive')) || live;
    if (view === 'usage') loadSeries();
    renderAll();
    requestAnimationFrame(enter);
  });

  let lastLive = 0;
  api.on('tick', (c) => {
    if (!state) return;
    state.current = c;
    live.push([c.t, Math.round(c.down), Math.round(c.up)]);
    while (live.length && c.t - live[0][0] > 3600_000) live.shift();
    if (state.session) { state.session.peakDown = Math.max(state.session.peakDown, c.down); state.session.peakUp = Math.max(state.session.peakUp, c.up); }
    if (view === 'live' && document.visibilityState === 'visible') {
      renderNow();
      if (Date.now() - lastLive > 900 || range === 60) { lastLive = Date.now(); renderLive(); }
    }
  });
  api.on('state', (s) => {
    const firstShow = !state;
    const keepTest = state && state.test && state.test.running && !(s.test && s.test.running) ? null : null;
    state = s;
    void keepTest;
    renderAll();
    if (firstShow) enter();
  });
  api.on('test', (t) => {
    if (!state) return;
    state.test = { ...(state.test || {}), ...t };
    if (view === 'test') { renderTest(); }
  });

  Promise.all([api.invoke('getState'), api.invoke('getLive')]).then(([s, l]) => {
    if (l) live = l;
    if (s) { state = s; if (view === 'usage') loadSeries(); renderAll(); enter(); }
  });
  setInterval(() => { if (document.visibilityState === 'visible' && view === 'usage' && series) loadSeries(); }, 30_000);
})();
