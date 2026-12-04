(function () {
  const U = window.PU, D = U.D, el = U.el;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const card = $('card'), body = $('body'), add = $('add'), chips = $('chips');
  let state = null;
  const expanded = new Set();
  const LIMIT = 5;

  U.applyTheme(api.theme);
  api.onTheme((t) => U.applyTheme(t));

  function toggle(it, done) {
    api.invoke('setDone', it.id, done).then((r) => {
      if (done && r) U.toast(r.advanced ? `Done · next on ${D.dayLabel(r.nextDate, Date.now())}` : 'Done', { label: 'Undo', fn: () => api.invoke('undoDone') });
    });
  }
  const open = (it) => api.invoke('openApp', { itemId: it.id });

  function section(key, title, list, now, cls = '') {
    if (!list.length) return null;
    const show = expanded.has(key) ? list : list.slice(0, LIMIT);
    const s = el('section', { class: 'sec ' + cls }, el('h3', {}, title, el('span', { class: 'c' }, String(list.length))));
    for (const it of show) s.append(U.itemRow(it, now, { onToggle: toggle, onOpen: open, showDate: key !== 'today' }));
    if (list.length > show.length) s.append(el('div', { class: 'more' }, el('button', { type: 'button', onclick: () => { expanded.add(key); render(); } }, `Show ${list.length - show.length} more`)));
    return s;
  }

  function waiting(now) {
    const w = (state.waiting || []);
    if (!w.length) return null;
    const box = el('div', { class: 'wait' }, el('h3', {}, 'Waiting for you'));
    for (const a of w.slice(0, 4)) {
      box.append(el('div', { class: 'w' },
        el('div', { class: 't' }, el('b', { title: a.title }, a.title), el('span', {}, `${a.label} · ${U.dueText(a, now)}`)),
        el('button', { class: 'btn sm primary', onclick: () => api.invoke('setDone', a.itemId, true) }, 'Done'),
        el('button', { class: 'btn sm', onclick: () => api.invoke('snooze', a.itemId, a.remId, state.settings.snoozeMinutes) }, `Snooze ${state.settings.snoozeMinutes}m`),
        el('button', { class: 'ib', title: 'Dismiss', 'aria-label': 'Dismiss', onclick: () => api.invoke('dismiss', a.key), html: '<svg viewBox="0 0 20 20"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>' })));
    }
    return box;
  }

  function render() {
    if (!state) return;
    const now = Date.now();
    const open_ = state.items.filter((i) => !i.done);
    const g = U.group(open_, now);
    const sm = state.summary;
    const badge = $('badge');
    if (sm.overdue) { badge.textContent = `${sm.overdue} overdue`; badge.className = 'badge crit'; }
    else if (sm.todayOpen) { badge.textContent = `${sm.todayOpen} to do today`; badge.className = 'badge'; }
    else { badge.textContent = sm.doneToday ? 'All done today' : 'All clear'; badge.className = 'badge ok'; }

    body.textContent = '';
    const w = waiting(now); if (w) body.append(w);
    const parts = [
      section('overdue', 'Overdue', g.overdue, now, 'crit'), section('today', 'Today', g.today, now),
      section('tomorrow', 'Tomorrow', g.tomorrow, now), section('week', 'Next 7 days', g.week, now),
      section('later', 'Later', g.later, now), section('none', 'No date', g.none, now),
    ].filter(Boolean);
    if (!parts.length) body.append(el('div', { class: 'empty' }, el('b', {}, 'Nothing planned'), 'Type above to add a quiz, a presentation, an assignment or any task.'));
    else body.append(...parts);
    $('hint').textContent = sm.next ? `Next: ${D.rel(sm.next.due, now)}` : (state.settings.hotkey ? 'Ctrl + Alt + P adds from anywhere' : '');
    requestAnimationFrame(() => api.send('resizePopup', Math.ceil(card.getBoundingClientRect().height) + 18));
  }

  // quick add with a live preview of what was understood
  let parseSeq = 0;
  add.addEventListener('input', () => {
    const text = add.value.trim();
    if (!text) { chips.textContent = ''; return; }
    const seq = ++parseSeq;
    const p = U.P.parse(text, Date.now());
    if (seq !== parseSeq) return;
    chips.textContent = '';
    for (const c of p.chips) chips.append(el('span', { class: 'chip' + (c.kind === 'kind' ? ' k' : ''), style: c.kind === 'kind' ? { '--kc': U.kindColor(c.label) } : null }, c.kind === 'kind' ? (U.KIND[c.label] || c.label) : c.label));
    api.send('resizePopup', Math.ceil(card.getBoundingClientRect().height) + 18);
  });
  add.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && add.value.trim()) {
      const text = add.value.trim();
      add.value = ''; chips.textContent = '';
      api.invoke('quickAdd', text).then((it) => { if (it) U.toast(`Added “${it.title}”${it.date ? ' · ' + D.dayLabel(it.date, Date.now()) : ''}`); });
    } else if (e.key === 'Escape') { add.blur(); api.send('closePopup'); }
  });
  add.addEventListener('focus', () => api.send('pin', true));

  $('btnOpen').addEventListener('click', () => api.invoke('openApp', {}));
  $('btnOpen2').addEventListener('click', () => api.invoke('openApp', {}));
  $('btnSettings').addEventListener('click', () => api.invoke('openSettings'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.send('closePopup'); });

  api.on('state', (s) => { state = s; if (s && s.theme) U.applyTheme(s.theme); render(); });
  api.on('opening', (o) => { card.classList.add('in'); if (o && o.focusAdd) setTimeout(() => add.focus(), 60); });
  api.on('closing', () => card.classList.remove('in'));
  api.invoke('getState').then((s) => { if (s) { state = s; render(); } });
  setInterval(() => { if (document.visibilityState !== 'hidden') render(); }, 30_000);
})();
