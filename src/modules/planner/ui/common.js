// Shared by the planner's pages (no Node access here).
(function () {
  const D = window.PlannerDates, Rm = window.PlannerReminders;
  const U = { D, Rm, R: window.PlannerRecur, E: window.PlannerEngine, P: window.PlannerParse };

  U.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  U.applyTheme = (t) => { document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark'; };
  U.KIND = { task: 'Task', quiz: 'Quiz', exam: 'Exam', presentation: 'Presentation', assignment: 'Assignment', project: 'Project', meeting: 'Meeting', event: 'Event', other: 'Other' };
  U.PRIO = ['No priority', 'Low', 'Medium', 'High'];
  U.kindColor = (k) => `var(--k-${U.KIND[k] ? k : 'other'})`;

  // Small DOM helper: el('div', { class: 'x', onclick: fn }, child, 'text')
  U.el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style' && typeof v === 'object') { for (const p in v) { if (p.startsWith('--')) n.style.setProperty(p, v[p]); else n.style[p] = v[p]; } }
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
    return n;
  };

  U.bridge = () => {
    const a = window.app || {};
    return {
      invoke: (ch, ...args) => (a.invoke ? a.invoke('planner:' + ch, ...args) : Promise.resolve(null)),
      send: (ch, ...args) => a.send && a.send('planner:' + ch, ...args),
      on: (ch, cb) => a.on && a.on('planner:' + ch, cb),
      onTheme: (cb) => a.on && a.on('core:theme', cb),
      theme: a.theme,
    };
  };

  // "Due" line for an item: "Today · 3:00 PM · in 2h 10m"
  U.dueText = (it, now) => {
    if (!it.date) return 'No date';
    const due = D.dueMs(it);
    const parts = [D.dayLabel(it.date, now)];
    if (it.time) parts.push(D.timeLabel(it.time));
    parts.push(D.rel(due, now));
    return parts.join(' · ');
  };
  U.level = (it, now) => {
    if (it.done) return 'done';
    const due = D.dueMs(it);
    if (due == null) return 'none';
    const left = due - now;
    return left < 0 ? 'crit' : left <= D.HOUR ? 'crit' : left <= D.DAY ? 'warn' : 'ok';
  };

  window.PU = U;
})();

// ---- shared pieces used by the agenda pop-up and the planner window
(function () {
  const U = window.PU, D = U.D, el = U.el;
  const CHECK_SVG = '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>';

  U.checkButton = (it, onToggle) => {
    const b = el('button', { class: 'chk' + (it.done ? ' on' : ''), type: 'button', style: { '--kc': U.kindColor(it.kind) }, 'aria-label': it.done ? 'Mark as not done' : 'Mark as done', title: it.done ? 'Mark as not done' : 'Mark as done', html: CHECK_SVG });
    b.addEventListener('click', (e) => { e.stopPropagation(); onToggle(it, !it.done, b); });
    return b;
  };

  U.prioMark = (p) => (p > 0 ? el('span', { class: `prio p${p}`, title: `${U.PRIO[p]} priority` }, el('i'), el('i'), el('i')) : null);

  // One line of a list: check circle, title, due text, markers.
  U.itemRow = (it, now, { onToggle, onOpen, showDate = true } = {}) => {
    const lv = U.level(it, now);
    const sub = [];
    if (showDate && it.date) sub.push(el('span', { class: lv === 'crit' ? 'lv-crit' : lv === 'warn' ? 'lv-warn' : '' }, U.dueText(it, now)));
    else if (it.time) sub.push(el('span', { class: lv === 'crit' ? 'lv-crit' : lv === 'warn' ? 'lv-warn' : '' }, `${D.timeLabel(it.time)} · ${D.rel(D.dueMs(it), now)}`));
    else if (it.date) sub.push('All day');
    if (!it.date) sub.push('No date');
    if (it.repeat) sub.push(' · ' + U.R.describe(it.repeat));
    const ndone = it.subtasks.filter((s) => s.done).length;
    const meta = [];
    if (it.subtasks.length) meta.push(el('span', { class: 'num', title: 'Subtasks' }, `${ndone}/${it.subtasks.length}`));
    if (it.reminders.length) meta.push(el('span', { title: `${it.reminders.length} reminder${it.reminders.length === 1 ? '' : 's'}` }, '🔔 ' + it.reminders.length));
    if (it.kind !== 'task') meta.push(el('span', { class: 'chip k', style: { '--kc': U.kindColor(it.kind) } }, U.KIND[it.kind] || 'Task'));
    const pm = U.prioMark(it.priority);
    if (pm) meta.push(pm);
    const row = el('div', { class: 'row' + (it.done ? ' done' : ''), role: 'button', tabindex: '0' },
      U.checkButton(it, onToggle),
      el('div', { class: 'main' }, el('div', { class: 'ttl', title: it.title }, it.title), el('div', { class: 'sub' }, ...sub)),
      meta.length ? el('div', { class: 'meta' }, ...meta) : null);
    row.addEventListener('click', () => onOpen && onOpen(it));
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') onOpen && onOpen(it); });
    return row;
  };

  // A toast at the bottom: U.toast('Done', { label: 'Undo', fn })
  let toastTimer;
  U.toast = (text, action) => {
    let t = document.getElementById('toast');
    if (!t) { t = el('div', { class: 'toast', id: 'toast', role: 'status' }); document.body.append(t); }
    t.textContent = '';
    t.append(el('span', {}, text));
    if (action) t.append(el('button', { type: 'button', onclick: () => { t.classList.remove('show'); action.fn(); } }, action.label));
    requestAnimationFrame(() => t.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), action ? 6500 : 2600);
  };

  // Groups open items into Overdue / Today / Tomorrow / This week / Later / No date.
  U.group = (items, now) => {
    const today = D.todayKey(now), tom = D.addDays(today, 1), wk = D.addDays(today, 7);
    const g = { overdue: [], today: [], tomorrow: [], week: [], later: [], none: [] };
    for (const it of items.slice().sort(U.E.byDue)) {
      if (!it.date) g.none.push(it);
      else if (D.dueMs(it) < now && it.date <= today) g.overdue.push(it);
      else if (it.date === today) g.today.push(it);
      else if (it.date === tom) g.tomorrow.push(it);
      else if (it.date < wk) g.week.push(it);
      else g.later.push(it);
    }
    return g;
  };
})();
