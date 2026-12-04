(function () {
  const U = window.PU, D = U.D, el = U.el, PA = window.PA;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const content = $('content'), toolbar = $('toolbar'), nav = $('nav');

  let state = null;
  let pendingOpen = null;
  const ui = { view: 'today', mode: 'month', anchor: D.todayKey(), search: '', kinds: new Set(), tags: new Set(), doneToday: false };
  try { const s = JSON.parse(localStorage.getItem('planner-ui') || '{}'); if (['today', 'upcoming', 'calendar', 'done', 'trash'].includes(s.view)) ui.view = s.view; if (['month', 'week'].includes(s.mode)) ui.mode = s.mode; } catch { /* no storage */ }
  const remember = () => { try { localStorage.setItem('planner-ui', JSON.stringify({ view: ui.view, mode: ui.mode })); } catch { /* ignore */ } };

  U.applyTheme(api.theme);
  api.onTheme((t) => U.applyTheme(t));

  const ICON = {
    today: '<path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6L18 18M6 18l1.4-1.4M16.6 7.4L18 6"/><circle cx="12" cy="12" r="3.6"/>',
    upcoming: '<path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20M4 6.5h.01M4 12h.01M4 17.5h.01"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    done: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.8 2.8L16 9.5"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5"/>',
  };
  const svg = (p) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;

  // ------------------------------------------------------------ helpers
  const now = () => Date.now();
  const firstDow = () => ({ sun: 0, mon: 1, sat: 6 }[state.settings.weekStart] ?? 1);
  const shortTime = (t) => D.timeLabel(t).replace(':00 ', ' ').replace(' AM', 'a').replace(' PM', 'p').replace(/^(\d+)(a|p)$/, '$1$2');

  function visible(items) {
    const q = ui.search.trim().toLowerCase();
    return items.filter((it) => {
      if (ui.kinds.size && !ui.kinds.has(it.kind)) return false;
      if (ui.tags.size && !it.tags.some((t) => ui.tags.has(t))) return false;
      if (q && !(`${it.title} ${it.notes} ${it.tags.join(' ')} ${U.KIND[it.kind]}`.toLowerCase().includes(q))) return false;
      return true;
    });
  }

  function toggle(it, done) {
    api.invoke('setDone', it.id, done).then((r) => {
      if (done && r) U.toast(r.advanced ? `Done · next on ${D.dayLabel(r.nextDate, now())}` : 'Done, nice', { label: 'Undo', fn: () => api.invoke('undoDone') });
    });
  }
  const openItem = (it) => PA.editor.open(it);
  function newItem(extra = {}) {
    const k = ui.kinds.size === 1 ? [...ui.kinds][0] : null;
    PA.editor.open({ ...(k ? { kind: k } : {}), ...extra });
  }

  // ------------------------------------------------------------ quick add (kept alive between renders)
  const qa = (() => {
    const input = el('input', { class: 'field', type: 'text', placeholder: 'Add something, e.g. “Physics quiz friday 3pm !!”', maxlength: '300', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Quick add' });
    const chips = el('div', { class: 'chips' });
    const more = el('button', { class: 'btn sm', type: 'button', title: 'Open the full form with what was understood' }, 'Details');
    const addBtn = el('button', { class: 'btn primary sm', type: 'button' }, 'Add');
    const box = el('div', { class: 'qa' }, input, el('div', { class: 'btns' }, more, addBtn), chips,
      el('div', { class: 'tip' }, 'Understands “tomorrow 5pm”, “in 3 days”, “dec 12”, “every monday”, #tags and !!! for priority.'));
    const preview = () => {
      const text = input.value.trim(); chips.textContent = '';
      if (!text) return;
      for (const c of U.P.parse(text, now()).chips) chips.append(el('span', { class: 'chip' + (c.kind === 'kind' ? ' k' : ''), style: c.kind === 'kind' ? { '--kc': U.kindColor(c.label) } : null }, c.kind === 'kind' ? (U.KIND[c.label] || c.label) : c.label));
    };
    const submit = async () => {
      const text = input.value.trim(); if (!text) return;
      input.value = ''; chips.textContent = '';
      const it = await api.invoke('quickAdd', text);
      if (it) U.toast(`Added “${it.title}”${it.date ? ' · ' + D.dayLabel(it.date, now()) : ''}`);
    };
    const details = () => {
      const text = input.value.trim(); const p = text ? U.P.parse(text, now()) : null;
      input.value = ''; chips.textContent = '';
      newItem(p ? { title: p.title, kind: p.kind || 'task', date: p.date, time: p.time, priority: p.priority, tags: p.tags, repeat: p.repeat } : {});
    };
    input.addEventListener('input', preview);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.ctrlKey ? details() : submit(); } });
    addBtn.addEventListener('click', submit);
    more.addEventListener('click', details);
    return { box, input };
  })();

  // ------------------------------------------------------------ sidebar
  function renderSide() {
    const sm = state.summary;
    const open = state.items.filter((i) => !i.done);
    const counts = { today: sm.todayOpen, upcoming: open.length, calendar: 0, done: state.items.filter((i) => i.done).length, trash: state.trash.length };
    nav.textContent = '';
    for (const [id, label] of [['today', 'Today'], ['upcoming', 'Upcoming'], ['calendar', 'Calendar'], ['done', 'Done'], ['trash', 'Trash']]) {
      const n = counts[id];
      nav.append(el('button', { class: 'nv' + (ui.view === id ? ' on' : ''), type: 'button', onclick: () => { ui.view = id; remember(); render(); } },
        el('span', { html: svg(ICON[id]) }), label, n ? el('span', { class: 'n' + (id === 'today' && sm.overdue ? ' crit' : '') }, String(n)) : null));
    }
    const kinds = $('kinds'); kinds.textContent = '';
    const byKind = {}; for (const i of open) byKind[i.kind] = (byKind[i.kind] || 0) + 1;
    for (const k of state.kinds) {
      if (!byKind[k] && !ui.kinds.has(k)) continue;
      kinds.append(el('button', { class: 'fl-b' + (ui.kinds.has(k) ? ' on' : ''), type: 'button', style: { '--kc': U.kindColor(k) }, onclick: () => { ui.kinds.has(k) ? ui.kinds.delete(k) : ui.kinds.add(k); render(); } }, el('i'), U.KIND[k], el('span', { class: 'n' }, byKind[k] || '')));
    }
    if (!kinds.children.length) kinds.append(el('div', { class: 'hint', style: { padding: '2px 12px' } }, 'Types you use show up here.'));
    const tags = {}; for (const i of state.items) for (const t of i.tags) tags[t] = (tags[t] || 0) + 1;
    const tl = $('tagsList'); tl.textContent = '';
    const names = Object.keys(tags).sort((a, b) => tags[b] - tags[a] || a.localeCompare(b));
    $('tagsWrap').hidden = !names.length;
    for (const t of names.slice(0, 14)) tl.append(el('button', { class: 'fl-b' + (ui.tags.has(t) ? ' on' : ''), type: 'button', onclick: () => { ui.tags.has(t) ? ui.tags.delete(t) : ui.tags.add(t); render(); } }, '#' + t, el('span', { class: 'n' }, tags[t])));
  }

  // ------------------------------------------------------------ toolbar
  const searchBox = (() => {
    const input = el('input', { class: 'field', type: 'text', placeholder: 'Search', 'aria-label': 'Search', spellcheck: 'false' });
    input.addEventListener('input', () => { ui.search = input.value; renderContent(); });
    return { input, node: el('div', { class: 'search' }, el('span', { html: '<svg viewBox="0 0 20 20"><circle cx="8.5" cy="8.5" r="5.5"/><path d="M13 13l4 4"/></svg>' }), input) };
  })();

  function weekTitle(start) {
    const a = D.parseKey(start), b = D.parseKey(D.addDays(start, 6));
    const m = (d) => d.toLocaleDateString([], { month: 'short' });
    return a.getMonth() === b.getMonth() ? `${m(a)} ${a.getDate()} – ${b.getDate()}, ${b.getFullYear()}` : `${m(a)} ${a.getDate()} – ${m(b)} ${b.getDate()}, ${b.getFullYear()}`;
  }

  function renderToolbar() {
    const hadFocus = document.activeElement === searchBox.input;
    toolbar.textContent = '';
    const sm = state.summary;
    if (ui.view === 'calendar') {
      const step = (n) => { const a = D.parseKey(ui.anchor); if (ui.mode === 'month') ui.anchor = D.dayKey(new Date(a.getFullYear(), a.getMonth() + n, 1)); else ui.anchor = D.addDays(ui.anchor, 7 * n); render(); };
      const a = D.parseKey(ui.anchor);
      toolbar.append(el('h1', {}, ui.mode === 'month' ? a.toLocaleDateString([], { month: 'long', year: 'numeric' }) : weekTitle(D.weekStart(ui.anchor, firstDow()))),
        el('div', { class: 'cal-nav' },
          el('button', { class: 'ib', type: 'button', 'aria-label': 'Previous', onclick: () => step(-1), html: '<svg viewBox="0 0 20 20"><path d="M12 4.5L6.5 10l5.5 5.5"/></svg>' }),
          el('button', { class: 'btn sm', type: 'button', onclick: () => { ui.anchor = D.todayKey(); render(); } }, 'Today'),
          el('button', { class: 'ib', type: 'button', 'aria-label': 'Next', onclick: () => step(1), html: '<svg viewBox="0 0 20 20"><path d="M8 4.5l5.5 5.5L8 15.5"/></svg>' })),
        el('span', { class: 'sp' }),
        el('div', { class: 'seg' }, ...[['month', 'Month'], ['week', 'Week']].map(([v, l]) => el('button', { class: 'sg' + (ui.mode === v ? ' on' : ''), type: 'button', onclick: () => { ui.mode = v; remember(); render(); } }, l))));
    } else {
      const h = ui.view === 'today' ? { t: 'Today', s: new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }) } : ui.view === 'upcoming' ? { t: 'Upcoming', s: `${state.items.filter((i) => !i.done).length} open` }
        : ui.view === 'done' ? { t: 'Done', s: `${state.items.filter((i) => i.done).length} finished` } : { t: 'Trash', s: state.trash.length ? 'Nothing is deleted until you delete it forever' : '' };
      toolbar.append(el('h1', {}, h.t), el('span', { class: 'sub' }, h.s), el('span', { class: 'sp' }));
    }
    toolbar.append(searchBox.node);
    if (hadFocus) searchBox.input.focus();
  }

  // ------------------------------------------------------------ list views
  const group = (title, list, o = {}) => {
    if (!list.length) return null;
    const g = el('section', { class: 'grp' + (o.cls ? ' ' + o.cls : '') }, el('h3', {}, title, el('span', { class: 'c' }, String(list.length)), o.action ? el('button', { type: 'button', onclick: o.action.fn }, o.action.label) : null));
    const box = el('div', { class: 'list' });
    for (const it of list) box.append(o.render ? o.render(it) : U.itemRow(it, now(), { onToggle: toggle, onOpen: openItem, showDate: o.showDate !== false }));
    g.append(box);
    return g;
  };

  function emptyState(title, text) {
    return el('div', { class: 'empty' }, el('span', { html: svg(ICON.done) }), el('b', {}, title), text);
  }

  function todayView() {
    const t = now(), today = D.todayKey(t);
    const open = visible(state.items.filter((i) => !i.done));
    const g = U.group(open, t);
    const sm = state.summary;
    const hr = new Date(t).getHours();
    const pct = sm.inner ? sm.inner.pct : 0;
    const stats = el('div', { class: 'hello' },
      el('div', { class: 'stat' + (sm.overdue ? ' crit' : '') }, el('div', { class: 'v num' }, String(sm.overdue)), el('div', { class: 'l' }, 'Overdue')),
      el('div', { class: 'stat' }, el('div', { class: 'v num' }, String(sm.dueToday)), el('div', { class: 'l' }, 'Due today')),
      el('div', { class: 'stat ok' }, el('div', { class: 'v num' }, String(sm.doneToday)), el('div', { class: 'l' }, 'Done today'), sm.inner ? el('div', { class: 'prog', title: `${Math.round(pct)}% of today's list` }, el('i', { style: { width: `${pct}%` } })) : null),
      el('div', { class: 'stat' }, el('div', { class: 'v num' }, sm.next ? D.rel(sm.next.due, t).replace(/^in /, '') : '–'), el('div', { class: 'l' }, sm.next ? `until ${sm.next.title.slice(0, 26)}${sm.next.title.length > 26 ? '…' : ''}` : 'No upcoming deadline')));
    content.append(stats, qa.box);
    const parts = [group('Overdue', g.overdue, { cls: 'crit' }), group('Today', g.today, { showDate: false })];
    const soon = [...g.tomorrow, ...g.week].slice(0, 6);
    const doneToday = visible(state.items.filter((i) => i.done && i.doneAt && D.todayKey(i.doneAt) === today));
    if (!g.overdue.length && !g.today.length) parts.push(el('div', { class: 'empty', style: { padding: '30px 20px' } }, el('b', {}, doneToday.length || sm.doneToday ? 'All done for today' : (hr < 12 ? 'A clear morning' : 'Nothing due today')), sm.next ? `Next up: ${sm.next.title}, ${D.rel(sm.next.due, t)}.` : 'Add something above to get started.'));
    parts.push(group('Coming up', soon, { action: { label: 'See everything', fn: () => { ui.view = 'upcoming'; remember(); render(); } } }));
    if (doneToday.length) parts.push(group('Done today', doneToday, { showDate: false }));
    content.append(...parts.filter(Boolean));
  }

  function upcomingView() {
    const t = now();
    const g = U.group(visible(state.items.filter((i) => !i.done)), t);
    content.append(qa.box);
    const parts = [group('Overdue', g.overdue, { cls: 'crit' }), group('Today', g.today, { showDate: false }), group('Tomorrow', g.tomorrow, { showDate: false }), group('Next 7 days', g.week), group('Later', g.later), group('No date', g.none)].filter(Boolean);
    if (!parts.length) content.append(emptyState('Nothing here', ui.search || ui.kinds.size || ui.tags.size ? 'No open item matches your search or filters.' : 'Add a quiz, a presentation, an assignment or any task above.'));
    else content.append(...parts);
  }

  function doneView() {
    const list = visible(state.items.filter((i) => i.done)).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
    if (!list.length) return content.append(emptyState('Nothing finished yet', 'Items you tick off show up here, and stay here.'));
    const byDay = new Map();
    for (const it of list) { const k = it.doneAt ? D.todayKey(it.doneAt) : '0000-00-00'; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(it); }
    for (const [k, items] of byDay) content.append(group(k === '0000-00-00' ? 'Earlier' : D.dayLabel(k, now()), items));
  }

  function trashView() {
    const list = state.trash.slice().sort((a, b) => (b.deleted || 0) - (a.deleted || 0));
    if (!list.length) return content.append(emptyState('The trash is empty', 'Deleted items wait here until you delete them forever.'));
    content.append(group('Deleted items', list, {
      action: { label: 'Delete all forever', fn: () => api.invoke('deleteForever', list.map((i) => i.id)) },
      render: (it) => el('div', { class: 'row' }, el('div', { class: 'main' }, el('div', { class: 'ttl' }, it.title), el('div', { class: 'sub' }, `${U.KIND[it.kind]} · ${it.date ? D.whenLabel(it, now()) : 'No date'} · deleted ${D.dayLabel(D.todayKey(it.deleted), now()).toLowerCase()}`)),
        el('div', { class: 'tools' }, el('button', { class: 'btn sm', type: 'button', onclick: () => api.invoke('restore', it.id).then(() => U.toast('Restored')) }, 'Restore'), el('button', { class: 'btn sm danger', type: 'button', onclick: () => api.invoke('deleteForever', [it.id]) }, 'Delete forever'))),
    }));
  }

  // ------------------------------------------------------------ calendar
  let dragId = null;
  function chip(it, t) {
    const due = D.dueMs(it);
    const b = el('button', { class: 'cc' + (it.done ? ' done' : '') + (!it.done && due < t ? ' late' : ''), type: 'button', draggable: 'true', style: { '--kc': U.kindColor(it.kind) }, title: `${it.title}${it.time ? ' · ' + D.timeLabel(it.time) : ''}`, onclick: (e) => { e.stopPropagation(); openItem(it); } },
      it.time ? el('span', { class: 'tm' }, shortTime(it.time)) : null, el('span', { class: 'tt' }, it.title));
    b.addEventListener('dragstart', (e) => { dragId = it.id; try { e.dataTransfer.setData('text/plain', it.id); e.dataTransfer.effectAllowed = 'move'; } catch { /* ignore */ } });
    b.addEventListener('dragend', () => { dragId = null; document.querySelectorAll('.cell.drop').forEach((c) => c.classList.remove('drop')); });
    return b;
  }

  function cell(key, items, { other = false, limit = 3 } = {}) {
    const t = now(), today = D.todayKey(t);
    const d = D.parseKey(key);
    const c = el('div', { class: 'cell' + (other ? ' other' : '') + (key === today ? ' today' : ''), 'data-date': key });
    c.append(el('div', { class: 'dn' }, el('span', {}, d.getDate() === 1 && ui.mode === 'month' ? d.toLocaleDateString([], { month: 'short', day: 'numeric' }) : ui.mode === 'week' ? d.toLocaleDateString([], { weekday: 'short', day: 'numeric' }) : String(d.getDate())),
      el('button', { class: 'add', type: 'button', title: 'Add to this day', 'aria-label': 'Add to this day', onclick: (e) => { e.stopPropagation(); newItem({ date: key }); } }, '+')));
    const list = items.slice().sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99')) || a.title.localeCompare(b.title));
    const shown = limit ? list.slice(0, list.length > limit ? limit - 1 : limit) : list;
    for (const it of shown) c.append(chip(it, t));
    if (limit && list.length > shown.length) c.append(el('button', { class: 'more', type: 'button', onclick: (e) => { e.stopPropagation(); ui.mode = 'week'; ui.anchor = key; render(); } }, `+${list.length - shown.length} more`));
    c.addEventListener('dragover', (e) => { if (dragId) { e.preventDefault(); c.classList.add('drop'); } });
    c.addEventListener('dragleave', () => c.classList.remove('drop'));
    c.addEventListener('drop', (e) => {
      e.preventDefault(); c.classList.remove('drop');
      const it = state.items.find((i) => i.id === dragId); dragId = null;
      if (it && it.date !== key) api.invoke('save', { ...it, date: key }).then(() => U.toast(`Moved to ${D.dayLabel(key, now())}`));
    });
    c.addEventListener('dblclick', () => newItem({ date: key }));
    return c;
  }

  function calendarView() {
    const items = visible(state.items).filter((i) => i.date);
    const byDate = {}; for (const i of items) (byDate[i.date] = byDate[i.date] || []).push(i);
    const f = firstDow();
    const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + ((f + i) % 7)).toLocaleDateString([], { weekday: 'short' }));
    const wrap = el('div', { class: 'cal' });
    if (ui.mode === 'month') {
      const a = D.parseKey(ui.anchor);
      wrap.append(el('div', { class: 'cal-head' }, ...names.map((n) => el('div', {}, n))));
      const grid = el('div', { class: 'cal-grid' });
      for (const k of D.monthGrid(a.getFullYear(), a.getMonth(), f)) grid.append(cell(k, byDate[k] || [], { other: D.parseKey(k).getMonth() !== a.getMonth() }));
      wrap.append(grid);
    } else {
      const start = D.weekStart(ui.anchor, f);
      const grid = el('div', { class: 'wk' });
      for (let i = 0; i < 7; i++) { const k = D.addDays(start, i); grid.append(cell(k, byDate[k] || [], { limit: 0 })); }
      wrap.append(grid);
    }
    content.append(wrap);
    const nodate = visible(state.items.filter((i) => !i.date && !i.done));
    if (nodate.length) content.append(group('No date', nodate));
  }

  // ------------------------------------------------------------ render
  function renderContent() {
    if (!state) return;
    const hadQa = document.activeElement === qa.input;
    const sel = hadQa ? [qa.input.selectionStart, qa.input.selectionEnd] : null;
    const top = content.scrollTop;
    content.textContent = '';
    ({ today: todayView, upcoming: upcomingView, calendar: calendarView, done: doneView, trash: trashView }[ui.view] || todayView)();
    content.scrollTop = top;
    if (hadQa) { qa.input.focus(); try { qa.input.setSelectionRange(sel[0], sel[1]); } catch { /* ignore */ } }
  }

  function render() {
    if (!state) return;
    renderSide(); renderToolbar(); renderContent();
  }

  // ------------------------------------------------------------ wiring
  PA.editor.init({ host: $('drawer'), api, state: () => state });
  $('btnNew').addEventListener('click', () => newItem(ui.view === 'today' ? { date: D.todayKey() } : {}));
  $('btnSettings').addEventListener('click', () => api.invoke('openSettings'));

  function applyOpen(o) {
    if (!o) return;
    if (o.view) { ui.view = o.view; remember(); }
    if (o.itemId) {
      const it = state.items.find((i) => i.id === o.itemId) || state.trash.find((i) => i.id === o.itemId);
      if (it) { render(); PA.editor.open(it); } else pendingOpen = o;
    } else if (o.newItem) { render(); newItem(o.newItem); }
    else render();
  }

  api.on('state', (s) => {
    state = s;
    if (s.theme) U.applyTheme(s.theme);
    if (pendingOpen) { const p = pendingOpen; pendingOpen = null; applyOpen(p); return; }
    // keep what the user is typing in the editor: only the lists behind it refresh
    render();
    // the item being edited was changed or removed elsewhere (ticked off from a reminder, say)
  });
  api.on('open', (o) => { if (state) applyOpen(o); else pendingOpen = o; });
  api.invoke('getState').then((s) => { if (s && !state) { state = s; U.applyTheme(s.theme); if (pendingOpen) { const p = pendingOpen; pendingOpen = null; applyOpen(p); } else render(); } });

  document.addEventListener('keydown', (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA';
    if (e.key === 'Escape') {
      if (PA.editor.isOpen()) PA.editor.close();
      else if (ui.search) { ui.search = ''; searchBox.input.value = ''; renderContent(); }
      else if (typing) document.activeElement.blur();
      return;
    }
    if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'n') { e.preventDefault(); newItem(ui.view === 'today' ? { date: D.todayKey() } : {}); }
    else if (e.key === '/') { e.preventDefault(); searchBox.input.focus(); }
    else if (e.key === 't') { ui.view = 'today'; remember(); render(); }
  });

  setInterval(() => { if (state && !PA.editor.isOpen() && !/INPUT|TEXTAREA/.test((document.activeElement || {}).tagName || '')) render(); }, 60_000);
})();
