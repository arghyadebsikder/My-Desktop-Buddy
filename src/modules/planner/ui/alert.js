(function () {
  const U = window.PU, D = U.D, el = U.el;
  const api = U.bridge();
  const $ = (id) => document.getElementById(id);
  const card = $('card'), list = $('list');
  let data = { alerts: [], snoozeMinutes: 10 };
  const showOpts = new Set();

  U.applyTheme(api.theme);
  api.onTheme((t) => U.applyTheme(t));

  const snoozeLabel = (m) => (m >= 60 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`);

  function row(a, now) {
    const lv = U.level({ ...a, done: false }, now);
    const open = showOpts.has(a.key);
    const it = { date: a.date, time: a.time };
    const r = el('div', { class: 'al', style: { '--kc': U.kindColor(a.kind) } },
      el('div', { class: 'top' },
        el('div', { class: 'name' }, el('b', {}, a.title), el('span', { class: lv === 'crit' ? 'lv-crit' : lv === 'warn' ? 'lv-warn' : '' }, a.date ? `Due ${U.dueText(it, now)}` : 'No deadline')),
        el('button', { class: 'ib', title: 'Dismiss', 'aria-label': 'Dismiss', onclick: () => api.invoke('dismiss', a.key), html: '<svg viewBox="0 0 20 20"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>' })),
      el('div', { class: 'why' }, el('span', { class: 'chip k', style: { '--kc': U.kindColor(a.kind) } }, el('i', { class: 'd' }), U.KIND[a.kind] || 'Task'), el('span', { class: 'chip' }, '🔔 ' + a.label)),
      el('div', { class: 'acts' },
        el('button', { class: 'btn primary', onclick: () => api.invoke('setDone', a.itemId, true) }, 'Done'),
        el('div', { class: 'snz' },
          el('button', { class: 'btn', onclick: () => api.invoke('snooze', a.itemId, a.remId, data.snoozeMinutes) }, `Snooze ${snoozeLabel(data.snoozeMinutes)}`),
          el('button', { class: 'btn', 'aria-label': 'More snooze times', title: 'More snooze times', onclick: () => { open ? showOpts.delete(a.key) : showOpts.add(a.key); render(); }, html: '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5L6 8l3.5-3.5"/></svg>' })),
        el('span', { class: 'sp' }),
        el('button', { class: 'btn ghost', onclick: () => api.invoke('openApp', { itemId: a.itemId }).then(() => api.invoke('dismiss', a.key)) }, 'Open')),
      open ? el('div', { class: 'opts' }, ...[[5, '5 min'], [30, '30 min'], [60, '1 hour'], [180, '3 hours'], ['tonight', 'This evening'], ['tomorrow', 'Tomorrow 9 AM']].map(([v, l]) =>
        el('button', { type: 'button', onclick: () => api.invoke('snooze', a.itemId, a.remId, v) }, l))) : null);
    return r;
  }

  function render() {
    const now = data.now || Date.now();
    list.textContent = '';
    for (const a of data.alerts) list.append(row(a, now));
    $('count').textContent = data.alerts.length > 1 ? `${data.alerts.length} items` : '';
    $('all').hidden = data.alerts.length < 2;
    requestAnimationFrame(() => api.send('resizeAlert', Math.ceil(card.getBoundingClientRect().height) + 44));
  }

  $('all').addEventListener('click', () => api.invoke('dismissAll'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.invoke('dismissAll'); });

  api.on('alerts', (d) => { data = d || data; if (d && d.theme) U.applyTheme(d.theme); render(); });
  api.on('opening', () => { card.classList.add('in'); });
  api.on('closing', () => card.classList.remove('in'));
  api.on('nudge', () => { card.classList.remove('nudge'); void card.offsetWidth; card.classList.add('nudge'); });
})();
