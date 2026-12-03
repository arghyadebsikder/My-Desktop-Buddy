(function () {
  const U = window.ST;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const NS_SVG = 'http://www.w3.org/2000/svg';
  const local = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

  let state = null;
  let series = null;
  let view = local('st.view', 'day');
  if (!['day', 'week', 'month', 'year'].includes(view)) view = 'day';
  let anchor = Date.now();
  let lastLoad = 0;
  let loading = false;

  U.applyTheme(api.theme);
  api.onTheme((t) => { U.applyTheme(t); renderAll(); });

  const S = () => (state && state.settings) || {};

  // ------------------------------------------------------------------ helpers
  function svgEl(name, attrs, parent) {
    const n = document.createElementNS(NS_SVG, name);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  }
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const level = (r, warnAt) => (r >= 1 ? 'crit' : r >= warnAt ? 'warn' : '');

  // A tidy time axis: steps of 15 min ... 6 h, about 3 to 5 lines.
  function niceScale(peakSec, minMax) {
    const steps = [900, 1800, 3600, 7200, 10800, 14400, 21600, 28800, 43200];
    const peak = Math.max(peakSec, minMax);
    const step = steps.find((s) => peak / s <= 4.2) || 43200;
    const n = Math.max(1, Math.ceil(peak / step - 1e-9));
    return { max: step * n, step, n };
  }
  function tipAt(tip, body, x, w) {
    tip.innerHTML = body;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    const left = Math.max(0, Math.min(w - tw, x + 14 > w - tw ? x - tw - 14 : x + 14));
    tip.style.left = left + 'px';
  }
  function roundTop(x, y, w, h, r) {
    if (h <= 0) return '';
    r = Math.min(r, h, w / 2);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  const shortHour = (h) => { h = ((h % 24) + 24) % 24; return `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`; };
  const pctChange = (now, before) => (before > 0 ? Math.round((now - before) / before * 100) : null);
  function chip(change, label) {
    if (change == null) return '';
    if (Math.abs(change) < 3) return `<span class="chip">About the same ${label}</span>`;
    const up = change > 0;
    const tri = up ? '<svg viewBox="0 0 10 10"><path d="M5 1.5l4 7H1z"/></svg>' : '<svg viewBox="0 0 10 10"><path d="M5 8.5l4-7H1z"/></svg>';
    return `<span class="chip ${up ? 'more' : 'good'}">${tri}${Math.abs(change)}% ${up ? 'more' : 'less'} ${label}</span>`;
  }

  // -------------------------------------------------------------------- data
  async function load(force) {
    if (loading && !force) return;
    loading = true;
    try {
      const s = await api.invoke('series', view, anchor);
      if (s && s.view === view) { series = s; lastLoad = Date.now(); }
    } finally { loading = false; }
    renderAll();
  }
  function currentPeriod() {
    if (!series) return true;
    if (series.view === 'day') return series.isToday;
    return series.bars.some((b) => b.today);
  }
  function shift(dir) {
    const d = new Date(anchor);
    if (view === 'day') d.setDate(d.getDate() + dir);
    else if (view === 'week') d.setDate(d.getDate() + dir * 7);
    else if (view === 'month') d.setMonth(d.getMonth() + dir, 1);
    else d.setFullYear(d.getFullYear() + dir, 5, 15);
    anchor = d.getTime();
    series = null;
    renderAll();
    load(true);
  }
  function canNext() {
    if (!series) return false;
    if (series.view === 'day') return !series.isToday && !series.future;
    return !series.bars.some((b) => b.today) && series.end < Date.now();
  }
  function canPrev() {
    if (!series || !series.earliest) return false;
    const first = new Date(...series.earliest.split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x)))).getTime();
    return series.view === 'day' ? series.t > first : series.start > first;
  }

  // ------------------------------------------------------------------ render
  function renderAll() {
    if (!state) return;
    if (state.theme) U.applyTheme(state.theme);
    $('btnPin').classList.toggle('on', !!state.pinned);
    renderHeader();
    document.querySelectorAll('.seg-b').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    $('vDay').hidden = view !== 'day';
    $('vRange').hidden = view === 'day';
    renderPeriod();
    if (series && series.view === view) {
      if (view === 'day') renderDay(); else renderRange();
    }
    renderFooter();
    fit();
  }

  function renderHeader() {
    const b = $('badge');
    const st = state.state;
    const map = { active: ['Counting', 'active'], idle: ['Away', ''], locked: ['Locked', ''], asleep: ['Asleep', ''], paused: ['Paused', 'paused'], ignored: ['Not counted', ''] };
    const [text, cls] = map[st] || ['', ''];
    b.className = 'badge ' + cls;
    b.innerHTML = `<i></i>${U.esc(text)}`;
    const paused = !!state.paused;
    $('btnPause').classList.toggle('on', paused);
    $('btnPause').dataset.tip = paused ? 'Resume counting' : 'Pause counting';
    $('icPause').hidden = paused;
    $('icPlay').hidden = !paused;
    const n = $('notice');
    if (paused) {
      n.hidden = false;
      n.innerHTML = '<span>Counting is paused. Time away is not added.</span><button class="link" id="btnResume">Resume</button>';
      $('btnResume').addEventListener('click', () => api.invoke('togglePause'));
    } else n.hidden = true;
  }

  function renderPeriod() {
    let title = '', sub = '';
    const s = series && series.view === view ? series : null;
    const t = s ? (s.view === 'day' ? s.t : s.start) : anchor;
    if (view === 'day') {
      let yk = '';
      if (s) { const [yy, mm, dd] = s.todayKey.split('-').map(Number); yk = dayStr(new Date(yy, mm - 1, dd - 1)); }
      title = s && s.isToday ? 'Today' : s && s.key === yk ? 'Yesterday' : U.date(t, { weekday: 'long' });
      sub = U.date(t, { day: 'numeric', month: 'long', year: 'numeric' });
    } else if (view === 'week') {
      title = s ? `${U.date(s.start, { day: 'numeric', month: 'short' })} – ${U.date(s.end, { day: 'numeric', month: 'short' })}` : '';
      sub = s && s.bars.some((b) => b.today) ? 'This week' : s ? U.date(s.start, { year: 'numeric' }) : '';
    } else if (view === 'month') {
      title = U.date(t, { month: 'long', year: 'numeric' });
      sub = s && s.bars.some((b) => b.today) ? 'This month' : '';
    } else {
      title = U.date(t, { year: 'numeric' });
      sub = s && s.bars.some((b) => b.today) ? 'This year' : '';
    }
    $('pTitle').textContent = title; $('pSub').textContent = sub;
    $('prevP').disabled = !canPrev(); $('nextP').disabled = !canNext();
  }
  function dayStr(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

  // ---- Day ----
  function renderDay() {
    const s = series;
    const rec = s.rec;
    const live = s.isToday;
    const total = live ? state.todaySec : rec.t;
    $('dayBig').innerHTML = U.durParts(total).map(([n, u]) => `${U.esc(n)}<small>${u}</small>`).join('');

    // comparison chips
    const sub = [];
    if (live) {
      if (s.yesterdaySoFar != null && s.yesterdaySoFar >= 300) sub.push(chip(pctChange(total, s.yesterdaySoFar), 'than yesterday so far'));
      if (s.avg7) sub.push(`<span>${U.esc(U.dur(s.avg7.avg))} daily average, last ${s.avg7.days} days</span>`);
    } else if (s.prevDay >= 300 && total >= 60) {
      sub.push(chip(pctChange(total, s.prevDay), 'than the day before'));
    }
    if (!sub.length) sub.push(`<span>${total < 60 ? (s.future ? 'This day has not happened yet.' : 'Nothing recorded for this day yet.') : 'Time you were actually using the PC.'}</span>`);
    $('daySub').innerHTML = sub.join('');

    // meters: daily limit, time since last break
    const meters = [];
    const lim = S().limitSec;
    if (lim && !s.future) {
      const r = total / lim;
      const lv = level(r, (S().limitWarnPct || 80) / 100);
      meters.push(`<div class="meter"><div class="meter-top"><span class="k">Daily limit · ${U.esc(U.dur(lim))}</span><span class="v">${r >= 1 ? U.esc(U.dur(total - lim)) + ' over' : U.esc(U.dur(lim - total)) + ' left'}</span></div>
        <div class="meter-bar"><div class="meter-fill ${lv}" style="width:${Math.min(100, r * 100)}%"></div></div></div>`);
    }
    if (live && S().breakEnabled && S().breakSec) {
      const r = state.sessionSec / S().breakSec;
      const lv = level(r, 0.75);
      const txt = state.sessionSec < 60 ? 'Fresh start' : `${U.dur(state.sessionSec)} nonstop`;
      meters.push(`<div class="meter"><div class="meter-top"><span class="k">Since your last break</span><span class="v">${U.esc(txt)}${r >= 1 ? ' · break due' : ' · break at ' + U.esc(U.dur(S().breakSec))}</span></div>
        <div class="meter-bar"><div class="meter-fill ${lv || 'st'}" style="width:${Math.min(100, r * 100)}%"></div></div></div>`);
    }
    $('meters').innerHTML = meters.join('');

    // tiles
    const longest = live ? Math.max(rec.m, state.sessionSec) : rec.m;
    $('dayTiles').innerHTML = [
      tile('Longest stretch', longest ? U.dur(longest) : '–', 'without a break'),
      tile('Stretches', rec.s || '–', rec.s ? 'separated by breaks' : ''),
      tile('First on', rec.f ? U.clock(rec.f) : '–', rec.l ? 'last at ' + U.clock(rec.l) : ''),
    ].join('');

    renderHours();

    // apps
    $('dayAppsNote').textContent = '';
    renderApps($('dayAppList'), s.apps, s.icons, total);
    $('dayApps').hidden = false;

    // tips (today only)
    $('tipsBlock').hidden = !live || !(state.insights && state.insights.length);
    $('tips').innerHTML = ((state.insights) || []).map((t) => `<li class="tip-i ${U.esc(t.tone)}"><i></i><span>${U.esc(t.text)}</span></li>`).join('');
  }

  function tile(k, v, s, cls) {
    return `<div class="tile"><div class="k">${U.esc(k)}</div><div class="v">${U.esc(v)}</div><div class="s ${cls || ''}">${s == null ? '' : s}</div></div>`;
  }

  function renderHours() {
    const s = series, rec = s.rec;
    const svg = $('hourChart');
    const W = svg.clientWidth || 400, H = 150;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = '';
    const tip = $('hourTip'); tip.hidden = true;
    const empty = $('hourEmpty');
    const hours = rec.h.slice();
    if (s.isToday) { /* the live total can be a few seconds ahead of the series */ }
    const left = 0, right = W - 34, top = 8, bottom = H - 22;
    const y = (v) => bottom - (Math.min(v, 3600) / 3600) * (bottom - top);
    [[0, ''], [1200, '20m'], [2400, '40m'], [3600, '1h']].forEach(([v, label], i) => {
      const yy = y(v);
      svgEl('line', { x1: left, x2: right, y1: yy, y2: yy, class: i === 0 ? 'base' : 'grid' }, svg);
      if (label) { const tx = svgEl('text', { x: right + 7, y: yy + 3.5 }, svg); tx.textContent = label; }
    });
    const sh = S().startHour || 0;
    const slot = (right - left) / 24;
    const bw = Math.max(4, Math.min(16, slot * 0.66));
    const nowH = s.isToday ? ((new Date(Date.now() - sh * 3600_000)).getHours()) : -1;
    const color = css('--st');
    const hasData = hours.some((v) => v >= 1);
    empty.hidden = hasData;
    if (!hasData) empty.innerHTML = `<span>${s.future ? 'This day has not happened yet.' : 'No screen time recorded for this day.'}</span>`;
    hours.forEach((v, i) => {
      const cx = left + slot * i + slot / 2, bx = cx - bw / 2;
      const hl = svgEl('rect', { x: left + slot * i + 1, y: top - 4, width: slot - 2, height: bottom - top + 4, rx: 4, class: 'bar-hl', opacity: 0 }, svg);
      const h = v >= 1 ? Math.max(3, bottom - y(v)) : 0;
      if (h) svgEl('path', { d: roundTop(bx, bottom - h, bw, h, Math.min(4, bw / 2)), fill: color, opacity: i === nowH ? 1 : 0.88 }, svg);
      if (i % 3 === 0) { const tx = svgEl('text', { x: cx, y: H - 6, 'text-anchor': 'middle' }, svg); tx.textContent = shortHour(sh + i); }
      if (i === nowH) svgEl('circle', { cx, cy: bottom + 4.5, r: 1.8, class: 'now-dot' }, svg);
      const hit = svgEl('rect', { x: left + slot * i, y: 0, width: slot, height: H, class: 'hit' }, svg);
      hit.addEventListener('mouseenter', () => {
        hl.setAttribute('opacity', 1);
        tipAt(tip, `<div class="h">${U.esc(U.hourLabel(sh + i))} – ${U.esc(U.hourLabel(sh + i + 1))}</div><div><span class="sw"></span>${U.esc(U.dur(v))} of screen time</div>`, cx, W);
      });
      hit.addEventListener('mouseleave', () => { hl.setAttribute('opacity', 0); tip.hidden = true; });
    });
    const peak = hours.indexOf(Math.max(...hours));
    $('hourNote').textContent = hasData && hours[peak] >= 600 ? `Busiest: ${U.hourLabel(sh + peak)}` : '';
  }

  function renderApps(ul, apps, icons, total) {
    icons = icons || {};
    const list = (apps && apps.list) || [];
    if (!S().trackApps && !list.length) { ul.innerHTML = '<li class="apps-empty">App tracking is turned off in Settings.</li>'; return; }
    if (!list.length) {
      ul.innerHTML = `<li class="apps-empty">${state.appsAvailable ? 'No apps recorded yet. They appear here as you use the PC.' : 'Windows did not allow reading which app is in front, so only the total is counted.'}</li>`;
      return;
    }
    const max = list[0].secs || 1;
    const sum = apps.total || total || 1;
    ul.innerHTML = list.map((a) => {
      const ic = icons[a.exe] ? `<img alt="" src="${U.esc(icons[a.exe])}">` : U.esc((a.name || '?').trim().charAt(0).toUpperCase());
      return `<li class="app"><span class="a-ico">${ic}</span><span class="a-name">${U.esc(a.name)}</span>
        <span class="a-time">${U.esc(U.dur(a.secs))}<em>${Math.round(a.secs / sum * 100)}%</em></span>
        <span class="a-bar"><i style="width:${Math.max(2, a.secs / max * 100)}%"></i></span></li>`;
    }).join('') + (apps.restCount > 0 ? `<li class="more">+ ${apps.restCount} more apps · ${U.esc(U.dur(apps.restSecs))}</li>` : '');
  }

  // ---- Week / Month / Year ----
  function renderRange() {
    const s = series;
    const lim = S().limitSec;
    const isYear = s.view === 'year';
    $('rangeTitle').textContent = isYear ? 'Screen time per month' : 'Screen time per day';
    $('rangeTotal').innerHTML = s.total >= 60 ? `Total <b style="color:var(--fg)">${U.esc(U.dur(s.total))}</b>` : '';

    const svg = $('barChart');
    const W = svg.clientWidth || 400, H = 170;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = '';
    const tip = $('barTip'); tip.hidden = true;
    const empty = $('barEmpty');
    const bars = s.bars;
    const vals = bars.map((b) => (isYear ? b.avg : b.secs));
    // Year bars show the daily average of each month, so months with different lengths compare fairly.
    const peak = Math.max(0, ...vals, !isYear && lim ? lim : 0);
    const sc = niceScale(peak, 3600);
    const left = 0, right = W - 40, top = 8, bottom = H - 22;
    const y = (v) => bottom - (v / sc.max) * (bottom - top);
    for (let i = 0; i <= sc.n; i++) {
      const v = sc.step * i, yy = y(v);
      svgEl('line', { x1: left, x2: right, y1: yy, y2: yy, class: i === 0 ? 'base' : 'grid' }, svg);
      if (i > 0) { const tx = svgEl('text', { x: right + 7, y: yy + 3.5 }, svg); tx.textContent = U.axis(v); }
    }
    const has = vals.some((v) => v >= 60);
    empty.hidden = has;
    if (!has) empty.innerHTML = `<span>${bars.some((b) => !b.future) ? 'No screen time recorded in this period.' : 'This period has not started yet.'}</span>`;

    const n = bars.length;
    const slot = (right - left) / n;
    const bw = Math.max(4, Math.min(isYear ? 22 : view === 'week' ? 30 : 12, slot * 0.66));
    const color = css('--st'), crit = css('--crit');
    bars.forEach((b, i) => {
      const cx = left + slot * i + slot / 2, bx = cx - bw / 2;
      const v = vals[i];
      const hl = svgEl('rect', { x: left + slot * i + 1, y: top - 4, width: slot - 2, height: bottom - top + 4, rx: 4, class: 'bar-hl', opacity: 0 }, svg);
      const h = v >= 60 ? Math.max(3, bottom - y(v)) : 0;
      const over = !isYear && lim && b.secs > lim;
      if (h) svgEl('path', { d: roundTop(bx, bottom - h, bw, h, Math.min(4, bw / 2)), fill: over ? crit : color, opacity: b.today ? 1 : 0.88 }, svg);
      let label = '';
      if (s.view === 'week') label = U.date(b.t, { weekday: 'short' });
      else if (s.view === 'month') label = (i === 0 || (i + 1) % 5 === 0) ? String(new Date(b.t).getDate()) : '';
      else label = U.date(b.t, { month: 'short' });
      if (label) { const tx = svgEl('text', { x: cx, y: H - 6, 'text-anchor': 'middle', class: b.today ? 'strong' : '' }, svg); tx.textContent = label; }
      const hit = svgEl('rect', { x: left + slot * i, y: 0, width: slot, height: H, class: 'hit' }, svg);
      hit.style.cursor = b.future ? 'default' : 'pointer';
      hit.addEventListener('mouseenter', () => {
        hl.setAttribute('opacity', 1);
        let body;
        if (isYear) body = `<div class="h">${U.esc(U.date(b.t, { month: 'long', year: 'numeric' }))}</div><div><span class="sw"></span>${U.esc(U.dur(b.secs))} in total</div><div class="muted">${b.days ? U.esc(U.dur(b.avg)) + ' a day over ' + b.days + ' days' : 'No data'}</div>`;
        else body = `<div class="h">${U.esc(U.date(b.t, { weekday: 'long', day: 'numeric', month: 'short' }))}</div><div><span class="sw" style="background:${over ? 'var(--crit)' : 'var(--st)'}"></span>${b.secs >= 60 ? U.esc(U.dur(b.secs)) : b.future ? 'Not yet' : 'No data'}</div>${b.sessions ? `<div class="muted">${b.sessions} stretch${b.sessions === 1 ? '' : 'es'}</div>` : ''}${over ? `<div class="muted">${U.esc(U.dur(b.secs - lim))} over the limit</div>` : ''}`;
        tipAt(tip, body, cx, W);
      });
      hit.addEventListener('mouseleave', () => { hl.setAttribute('opacity', 0); tip.hidden = true; });
      hit.addEventListener('click', () => {
        if (b.future) return;
        if (isYear) { view = 'month'; anchor = b.t + 14 * 86400_000; } else { view = 'day'; anchor = b.t + 12 * 3600_000; }
        save('st.view', view); series = null; renderAll(); load(true);
      });
    });
    if (!isYear && lim && lim <= sc.max) svgEl('line', { x1: left, x2: right, y1: y(lim), y2: y(lim), class: 'limit' }, svg);
    const avgV = isYear ? 0 : s.avgPerDay;
    if (avgV >= 60) svgEl('line', { x1: left, x2: right, y1: y(avgV), y2: y(avgV), class: 'avg' }, svg);

    const lg = [`<span><i class="sw"></i>${isYear ? 'Daily average in the month' : 'Screen time'}</span>`];
    if (!isYear && lim) lg.push(`<span><i class="ln"></i>Daily limit ${U.esc(U.dur(lim))}</span>`);
    if (avgV >= 60) lg.push(`<span><i class="ln avg"></i>Average <b>${U.esc(U.dur(avgV))}</b></span>`);
    $('rangeLegend').innerHTML = lg.join('');

    // tiles
    const word = { week: 'last week', month: 'last month', year: 'last year' }[s.view];
    const avgChange = s.prev && s.prev.avgPerDay >= 300 && s.avgPerDay >= 60 ? pctChange(s.avgPerDay, s.prev.avgPerDay) : null;
    const dayName = (b) => (b ? (isYear ? U.date(b.t, { month: 'long' }) : U.date(b.t, { weekday: 'short', day: 'numeric', month: 'short' })) : '');
    const tiles = [
      tile('Total', s.total >= 60 ? U.dur(s.total) : '–', `${s.daysWithData} day${s.daysWithData === 1 ? '' : 's'} tracked`),
      tile('Daily average', s.avgPerDay >= 60 ? U.dur(s.avgPerDay) : '–', avgChange == null ? '' : `${avgChange > 0 ? '▲' : avgChange < 0 ? '▼' : '='} ${Math.abs(avgChange)}% vs ${word}`, avgChange == null ? '' : avgChange > 2 ? 'more' : avgChange < -2 ? 'good' : ''),
      tile(isYear ? 'Busiest month' : 'Busiest day', s.high ? U.dur(isYear ? s.high.avg : s.high.secs) : '–', dayName(s.high)),
      tile(isYear ? 'Quietest month' : 'Quietest day', s.low ? U.dur(isYear ? s.low.avg : s.low.secs) : '–', dayName(s.low)),
    ];
    if (lim && !isYear) {
      const done = bars.filter((b) => b.secs >= 60 && !b.future);
      const over = done.filter((b) => b.secs > lim).length;
      tiles.push(tile('Within your limit', `${done.length - over} of ${done.length}`, over ? `${over} day${over === 1 ? '' : 's'} over` : done.length ? 'every day' : '', over ? 'more' : done.length ? 'good' : ''));
    } else {
      const top = s.apps && s.apps.list[0];
      tiles.push(tile('Most used app', top ? top.name : '–', top ? U.dur(top.secs) : ''));
    }
    if (isYear) tiles.push(tile('Months tracked', String(bars.filter((b) => b.days > 0).length), ''));
    else {
      const stretches = bars.reduce((a, b) => a + (b.sessions || 0), 0);
      tiles.push(tile('Stretches', stretches || '–', stretches && s.daysWithData ? `about ${Math.round(stretches / s.daysWithData)} a day` : ''));
    }
    $('rangeTiles').innerHTML = tiles.join('');

    $('rangeAppsT').textContent = { week: 'Apps this week', month: 'Apps this month', year: 'Apps this year' }[s.view];
    $('rangeAppsNote').textContent = '';
    renderApps($('rangeAppList'), s.apps, s.icons, s.total);
  }

  function renderFooter() {
    $('ftrL').textContent = 'Counts only while you are using the PC';
    const m = S().idleMinutes;
    $('ftrR').innerHTML = m ? `Away after <b>${m} min</b>` : '';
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
    if (view === b.dataset.view) return;
    view = b.dataset.view; save('st.view', view); anchor = Date.now(); series = null;
    renderAll(); load(true);
  }));
  $('prevP').addEventListener('click', () => shift(-1));
  $('nextP').addEventListener('click', () => shift(1));
  $('btnPause').addEventListener('click', () => api.invoke('togglePause'));
  $('btnPin').addEventListener('click', () => { const on = !(state && state.pinned); if (state) state.pinned = on; api.send('pin', on); renderAll(); });
  $('btnSettings').addEventListener('click', () => api.invoke('openSettings'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.send('close'); });
  document.addEventListener('mousedown', () => { if (state && !state.pinned) { state.pinned = true; api.send('pin', true); $('btnPin').classList.add('on'); } });

  function enter() { $('card').classList.add('in'); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') enter(); });
  api.on('closing', () => $('card').classList.remove('in'));
  api.on('opening', () => {
    anchor = Date.now();
    series = null;
    load(true);
    requestAnimationFrame(enter);
  });
  api.on('state', (s) => {
    const first = !state;
    state = s;
    renderAll();
    if (first) { enter(); load(true); }
    else if (currentPeriod() && Date.now() - lastLoad > 3500 && document.visibilityState === 'visible') load();
  });
  api.invoke('getState').then((s) => { if (s && !state) { state = s; renderAll(); load(true); enter(); } });
})();
