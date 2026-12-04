// The item editor: a drawer on the right of the planner window.
(function () {
  const U = window.PU, D = U.D, Rm = U.Rm, R = U.R, el = U.el;
  const PA = window.PA = window.PA || {};
  const KINDS = ['task', 'quiz', 'exam', 'presentation', 'assignment', 'project', 'meeting', 'event', 'other'];
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const X_SVG = '<svg viewBox="0 0 20 20"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>';

  let host, ctx, draft, orig, isNew, auto, dom = {};

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = (p) => Rm.uid(p);

  // ---------- small controls
  function seg(options, value, onChange, cls = '') {
    const box = el('div', { class: 'seg ' + cls, role: 'group' });
    for (const [v, label, color] of options) {
      box.append(el('button', { type: 'button', class: 'sg' + (v === value ? ' on' : ''), style: color ? { '--kc': color } : null, onclick: () => onChange(v) }, label));
    }
    return box;
  }
  function stepper(value, { min = 0, max = 999, step = 1 }, onChange) {
    const input = el('input', { class: 'num-in', type: 'text', inputmode: 'numeric', value: String(value), 'aria-label': 'Amount' });
    const set = (n) => { n = Math.min(max, Math.max(min, Math.round(Number(n)))); if (Number.isNaN(n)) n = value; input.value = String(n); value = n; onChange(n); };
    input.addEventListener('change', () => set(Number(input.value.replace(/[^\d-]/g, ''))));
    input.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp') { e.preventDefault(); set(value + step); } else if (e.key === 'ArrowDown') { e.preventDefault(); set(value - step); } });
    const b = (d, g) => el('button', { type: 'button', class: 'stp', tabindex: '-1', 'aria-label': d > 0 ? 'More' : 'Less', onclick: () => set(value + d * step) }, g);
    return el('span', { class: 'stepper' }, b(-1, '−'), input, b(1, '+'));
  }
  const field = (label, ...kids) => el('div', { class: 'f' }, el('label', { class: 'fl' }, label), ...kids);

  // ---------- date + time
  function renderWhen() {
    const box = dom.when; box.textContent = '';
    const now = Date.now();
    const dateIn = el('input', { class: 'field date', type: 'date', value: draft.date || '', 'aria-label': 'Deadline date' });
    dateIn.addEventListener('change', () => { draft.date = D.isKey(dateIn.value) ? dateIn.value : null; if (!draft.date) { draft.time = null; draft.repeat = null; } applyAuto(); renderWhen(); renderRepeat(); renderReminders(); });
    const today = D.todayKey(now);
    const quick = (label, key) => el('button', { type: 'button', class: 'q' + (draft.date === key ? ' on' : ''), onclick: () => { draft.date = key; if (!key) { draft.time = null; draft.repeat = null; } applyAuto(); renderWhen(); renderRepeat(); renderReminders(); } }, label);
    box.append(
      field('Deadline', el('div', { class: 'row2' }, dateIn),
        el('div', { class: 'quick' }, quick('Today', today), quick('Tomorrow', D.addDays(today, 1)), quick('In a week', D.addDays(today, 7)), quick('No date', null))));
    if (draft.date) {
      const timeIn = el('input', { class: 'field time', type: 'time', value: draft.time || '', 'aria-label': 'Deadline time' });
      timeIn.addEventListener('change', () => { draft.time = D.isTime(timeIn.value) ? timeIn.value : null; applyAuto(); renderWhen(); renderReminders(); });
      const qt = (label, t) => el('button', { type: 'button', class: 'q' + (draft.time === t ? ' on' : ''), onclick: () => { draft.time = t; if (!t) draft.durationMin = 0; applyAuto(); renderWhen(); renderReminders(); } }, label);
      box.append(field('Time', el('div', { class: 'row2' }, draft.time ? timeIn : el('span', { class: 'allday' }, 'All day: due at the end of the day')),
        el('div', { class: 'quick' }, qt('All day', null), qt('9 AM', '09:00'), qt('12 PM', '12:00'), qt('3 PM', '15:00'), qt('6 PM', '18:00'), qt('11:59 PM', '23:59'))));
      if (draft.time) {
        box.append(field('How long (optional)', seg([[0, 'Just a deadline'], [30, '30 min'], [60, '1 hour'], [120, '2 hours'], [180, '3 hours']], draft.durationMin || 0, (v) => { draft.durationMin = v; renderWhen(); }, 'wrap')));
      }
    }
  }

  // ---------- repeat
  function renderRepeat() {
    const box = dom.repeat; box.textContent = '';
    if (!draft.date) { box.append(field('Repeat', el('div', { class: 'hint' }, 'Pick a deadline date to make this repeat.'))); return; }
    const r = draft.repeat;
    box.append(field('Repeat', seg([['none', 'Never'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']], r ? r.freq : 'none', (v) => {
      if (v === 'none') draft.repeat = null;
      else { const d = D.parseKey(draft.date).getDay(); draft.repeat = { freq: v, every: r ? r.every : 1, days: v === 'weekly' ? [d] : undefined, until: r ? r.until : null }; }
      renderRepeat();
    }, 'wrap')));
    if (!r) return;
    const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r.freq];
    box.append(field('Every', el('div', { class: 'row2' }, stepper(r.every, { min: 1, max: 99 }, (n) => { r.every = n; renderRepeatNote(); }), el('span', { class: 'unit' }, `${unit}${r.every === 1 ? '' : 's'}`))));
    if (r.freq === 'weekly') {
      const days = el('div', { class: 'days' });
      for (let i = 0; i < 7; i++) {
        const d = (i + 1) % 7; // Monday first
        days.append(el('button', { type: 'button', class: 'dayb' + ((r.days || []).includes(d) ? ' on' : ''), onclick: () => {
          const set = new Set(r.days || []); set.has(d) ? set.delete(d) : set.add(d); if (!set.size) set.add(d); r.days = [...set].sort(); renderRepeat();
        } }, WD[d]));
      }
      box.append(field('On', days));
    }
    const until = el('input', { class: 'field date', type: 'date', value: r.until || '', 'aria-label': 'Repeat until' });
    until.addEventListener('change', () => { r.until = D.isKey(until.value) ? until.value : null; renderRepeatNote(); });
    box.append(field('Until (optional)', el('div', { class: 'row2' }, until)));
    dom.repeatNote = el('div', { class: 'hint' }); box.append(dom.repeatNote); renderRepeatNote();
  }
  function renderRepeatNote() { if (dom.repeatNote && draft.repeat) dom.repeatNote.textContent = `${R.describe(draft.repeat)}. When you tick it off, it moves to the next date by itself.`; }

  // ---------- reminders
  function applyAuto() { if (auto) draft.reminders = clone(Rm.preset(ctx.state().settings.defaultReminders, !!draft.time)).map((r) => ({ ...r, id: uid('r') })).filter(() => !!draft.date); }

  function fireText(rem) {
    const at = Rm.fireAt(draft, rem);
    if (at == null) return rem.type === 'absolute' ? '' : 'Needs a deadline';
    const d = new Date(at), now = Date.now();
    const when = `${D.dayLabel(D.dayKey(d), now)} · ${D.timeLabel(`${D.pad(d.getHours())}:${D.pad(d.getMinutes())}`)}`;
    return at <= now ? `Already passed (${when})` : `Goes off ${when}`;
  }

  function reminderCard(rem, i) {
    const touch = () => { auto = false; };
    const redo = () => { touch(); renderReminders(); };
    const card = el('div', { class: 'rem' });
    const title = el('div', { class: 'rem-t' }, el('b', {}, Rm.describe(rem)), el('span', { class: 'sty' }, Rm.styleLabel(rem.style) + (rem.nag ? ` · again every ${rem.nag} min` : '')),
      el('button', { class: 'ib', type: 'button', title: 'Remove this reminder', 'aria-label': 'Remove this reminder', html: X_SVG, onclick: () => { draft.reminders.splice(i, 1); redo(); } }));
    card.append(title, el('div', { class: 'rem-when' }, fireText(rem)));

    const typeOpts = [['before', 'Before deadline'], ['onDay', 'Day + time'], ['absolute', 'Exact time']];
    card.append(seg(typeOpts, rem.type, (v) => {
      touch();
      if (v === rem.type) return;
      const base = { id: rem.id, style: rem.style, nag: rem.nag };
      if (v === 'before') Object.assign(rem, base, { type: 'before', amount: 30, unit: 'min' });
      else if (v === 'onDay') Object.assign(rem, base, { type: 'onDay', days: 1, at: '09:00' });
      else { const t = draft.date ? D.dueMs(draft) - D.DAY : Date.now() + D.HOUR; Object.assign(rem, base, { type: 'absolute', at: Math.max(Date.now() + 5 * D.MIN, t) }); }
      redo();
    }, 'rem-seg wrap'));

    if (rem.type === 'before') {
      card.append(el('div', { class: 'row2 rem-row' }, stepper(rem.amount, { min: 0, max: 999 }, (n) => { touch(); rem.amount = n; refreshRem(card, rem, i); }),
        seg([['min', 'min'], ['hour', 'hours'], ['day', 'days'], ['week', 'weeks']], rem.unit, (v) => { touch(); rem.unit = v; redo(); }, 'tiny')));
    } else if (rem.type === 'onDay') {
      const t = el('input', { class: 'field time', type: 'time', value: rem.at, 'aria-label': 'Time of day' });
      t.addEventListener('change', () => { if (D.isTime(t.value)) { touch(); rem.at = t.value; refreshRem(card, rem, i); } });
      card.append(el('div', { class: 'row2 rem-row' }, stepper(rem.days, { min: 0, max: 365 }, (n) => { touch(); rem.days = n; refreshRem(card, rem, i); }),
        el('span', { class: 'unit' }, rem.days === 1 ? 'day before, at' : rem.days === 0 ? 'days before = the day itself, at' : 'days before, at'), t));
    } else {
      const d = new Date(rem.at);
      const di = el('input', { class: 'field date', type: 'date', value: D.dayKey(d), 'aria-label': 'Date' });
      const ti = el('input', { class: 'field time', type: 'time', value: `${D.pad(d.getHours())}:${D.pad(d.getMinutes())}`, 'aria-label': 'Time' });
      const upd = () => { if (D.isKey(di.value) && D.isTime(ti.value)) { touch(); rem.at = D.atMs(di.value, ti.value); refreshRem(card, rem, i); } };
      di.addEventListener('change', upd); ti.addEventListener('change', upd);
      card.append(el('div', { class: 'row2 rem-row' }, di, ti));
    }

    card.append(seg([['popup', 'Pop-up'], ['notification', 'Notification'], ['both', 'Both']], rem.style, (v) => { touch(); rem.style = v; redo(); }, 'rem-seg'));
    const nagOn = rem.nag > 0;
    const nagRow = el('div', { class: 'nag' },
      el('label', { class: 'chkl' }, el('input', { type: 'checkbox', checked: nagOn ? true : null, onchange: (e) => { touch(); rem.nag = e.target.checked ? 10 : 0; redo(); } }), el('span', {}, 'Ask me again until I answer')),
      nagOn ? el('div', { class: 'row2' }, el('span', { class: 'unit' }, 'every'), stepper(rem.nag, { min: 1, max: 240 }, (n) => { touch(); rem.nag = n; refreshRem(card, rem, i); }), el('span', { class: 'unit' }, 'minutes')) : null);
    card.append(nagRow);
    return card;
  }
  // updates the title and the "goes off" line without rebuilding the card (keeps typing focus)
  function refreshRem(card, rem) {
    card.querySelector('.rem-t b').textContent = Rm.describe(rem);
    card.querySelector('.sty').textContent = Rm.styleLabel(rem.style) + (rem.nag ? ` · again every ${rem.nag} min` : '');
    card.querySelector('.rem-when').textContent = fireText(rem);
  }

  function renderReminders() {
    const box = dom.reminders; box.textContent = '';
    const s = ctx.state().settings;
    const head = el('div', { class: 'sec-h' }, el('h4', {}, 'Reminders'), el('span', { class: 'hint' }, draft.reminders.length ? `${draft.reminders.length} set` : 'None yet'));
    box.append(head);
    if (!draft.date) box.append(el('div', { class: 'hint pad' }, 'Pick a deadline to set reminders that follow it, or add one for an exact time.'));
    for (let i = 0; i < draft.reminders.length; i++) box.append(reminderCard(draft.reminders[i], i));
    const add = (rem) => { auto = false; draft.reminders.push(Rm.clean({ ...rem, style: rem.style || 'both', nag: rem.nag || 0 })); renderReminders(); };
    const noDate = !draft.date;
    const q = (label, rem, needsDate = true) => el('button', { type: 'button', class: 'q', disabled: needsDate && noDate ? true : null, onclick: () => add(rem) }, label);
    box.append(el('div', { class: 'add-rem' },
      el('div', { class: 'fl' }, 'Add a reminder'),
      el('div', { class: 'quick' },
        q('At the deadline', { type: 'before', amount: 0, unit: 'min' }), q('10 min before', { type: 'before', amount: 10, unit: 'min', style: 'popup' }), q('1 hour before', { type: 'before', amount: 1, unit: 'hour' }),
        q('1 day before', { type: 'onDay', days: 1, at: '09:00', style: 'notification' }), q('1 week before', { type: 'onDay', days: 7, at: '09:00', style: 'notification' }),
        q('Exact time…', { type: 'absolute', at: Math.max(Date.now() + 10 * D.MIN, draft.date ? D.dueMs(draft) - D.DAY : Date.now() + D.HOUR) }, false)),
      el('div', { class: 'fl sets' }, 'Or start from a set'),
      el('div', { class: 'quick' }, ...Rm.PRESETS.map((p) => el('button', { type: 'button', class: 'q', disabled: p !== 'none' && noDate ? true : null, title: Rm.PRESET_LABEL[p], onclick: () => { auto = false; draft.reminders = Rm.preset(p, !!draft.time); renderReminders(); U.toast(p === 'none' ? 'Reminders cleared' : `Applied: ${Rm.PRESET_LABEL[p]}`); } }, { none: 'None', basic: 'Basic', standard: 'Standard', thorough: 'Thorough' }[p]))),
      el('div', { class: 'hint' }, 'Pop-up shows a card on the screen. Notification is a Windows notification. Both does both.')));
  }

  // ---------- subtasks + tags
  function renderSubtasks() {
    const box = dom.subtasks; box.textContent = '';
    box.append(el('div', { class: 'sec-h' }, el('h4', {}, 'Subtasks'), draft.subtasks.length ? el('span', { class: 'hint' }, `${draft.subtasks.filter((s) => s.done).length}/${draft.subtasks.length}`) : null));
    draft.subtasks.forEach((s, i) => {
      const t = el('input', { class: 'sub-in', type: 'text', value: s.title, maxlength: '200', 'aria-label': 'Subtask' });
      t.addEventListener('change', () => { s.title = t.value.trim(); if (!s.title) { draft.subtasks.splice(i, 1); renderSubtasks(); } });
      box.append(el('div', { class: 'sub' }, el('button', { type: 'button', class: 'chk' + (s.done ? ' on' : ''), style: { '--kc': U.kindColor(draft.kind) }, onclick: () => { s.done = !s.done; renderSubtasks(); }, html: '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>', 'aria-label': 'Toggle subtask' }), t,
        el('button', { class: 'ib', type: 'button', html: X_SVG, 'aria-label': 'Remove subtask', onclick: () => { draft.subtasks.splice(i, 1); renderSubtasks(); } })));
    });
    const add = el('input', { class: 'field', type: 'text', placeholder: 'Add a subtask and press Enter', maxlength: '200' });
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter' && add.value.trim()) { draft.subtasks.push({ id: uid('s'), title: add.value.trim(), done: false }); renderSubtasks(); dom.subtasks.querySelector('input.field').focus(); } });
    box.append(add);
  }

  function renderTags() {
    const box = dom.tags; box.textContent = '';
    const wrap = el('div', { class: 'tagbox' });
    draft.tags.forEach((t, i) => wrap.append(el('span', { class: 'chip tag' }, '#' + t, el('button', { type: 'button', class: 'x', 'aria-label': 'Remove tag', onclick: () => { draft.tags.splice(i, 1); renderTags(); } }, '×'))));
    const inp = el('input', { class: 'tag-in', type: 'text', placeholder: draft.tags.length ? 'Add tag' : 'Add tags: uni, physics…', maxlength: '30' });
    const commit = () => { const v = inp.value.trim().toLowerCase().replace(/^#/, '').replace(/[,\s]+/g, '-'); if (v && !draft.tags.includes(v) && draft.tags.length < 12) { draft.tags.push(v); renderTags(); dom.tags.querySelector('input').focus(); } else inp.value = ''; };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); } else if (e.key === 'Backspace' && !inp.value && draft.tags.length) { draft.tags.pop(); renderTags(); dom.tags.querySelector('input').focus(); } });
    inp.addEventListener('blur', commit);
    wrap.append(inp);
    box.append(field('Tags', wrap));
  }

  // ---------- the whole drawer
  function build() {
    host.textContent = '';
    dom = {};
    const state = ctx.state();
    const isDone = !isNew && orig && orig.done;

    const title = el('input', { class: 'title-in', type: 'text', placeholder: 'What needs doing?', value: draft.title, maxlength: '300', 'aria-label': 'Title' });
    title.addEventListener('input', () => { draft.title = title.value; dom.save.disabled = !draft.title.trim(); });

    dom.kind = el('div', {});
    const kindSeg = () => { dom.kind.textContent = ''; dom.kind.append(field('Type', seg(KINDS.map((k) => [k, U.KIND[k], U.kindColor(k)]), draft.kind, (v) => { draft.kind = v; kindSeg(); }, 'wrap kinds'))); };
    kindSeg();
    dom.when = el('div', {}); dom.repeat = el('div', {}); dom.reminders = el('div', { class: 'block' }); dom.subtasks = el('div', { class: 'block' }); dom.tags = el('div', {});
    const prio = el('div', {}); const prioSeg = () => { prio.textContent = ''; prio.append(field('Priority', seg([[0, 'None'], [1, 'Low'], [2, 'Medium'], [3, 'High']], draft.priority, (v) => { draft.priority = v; prioSeg(); }))); }; prioSeg();
    const notes = el('textarea', { class: 'field', placeholder: 'Notes, links, what to prepare…', maxlength: '8000', 'aria-label': 'Notes' }); notes.value = draft.notes;
    notes.addEventListener('input', () => { draft.notes = notes.value; });

    dom.save = el('button', { class: 'btn primary', type: 'button', onclick: save }, isNew ? 'Add' : 'Save');
    dom.save.disabled = !draft.title.trim();
    const foot = el('div', { class: 'ed-foot' },
      !isNew && !orig.deleted ? el('button', { class: 'btn ghost danger', type: 'button', onclick: remove }, 'Delete') : el('span'),
      el('span', { class: 'sp' }),
      el('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), dom.save);

    host.append(
      el('div', { class: 'ed-head' },
        el('span', { class: 'ed-label' }, isNew ? 'New item' : 'Edit item'),
        !isNew ? el('button', { class: 'btn sm' + (isDone ? '' : ' ok'), type: 'button', onclick: toggleDone }, isDone ? 'Reopen' : (orig.repeat ? 'Done for now' : 'Mark as done')) : null,
        el('button', { class: 'ib', type: 'button', html: X_SVG, onclick: close, 'aria-label': 'Close', title: 'Close (Esc)' })),
      el('div', { class: 'ed-body scroll' },
        isDone ? el('div', { class: 'banner' }, `Done ${D.dayLabel(D.dayKey(new Date(orig.doneAt || Date.now())), Date.now()).toLowerCase()}. Reopen it to change the deadline.`) : null,
        title, dom.kind, dom.when, dom.repeat, prio,
        el('hr'), dom.reminders, el('hr'), el('div', { class: 'f' }, el('label', { class: 'fl' }, 'Notes'), notes), dom.subtasks, dom.tags,
        orig && orig.completions && orig.completions.length > 1 ? el('div', { class: 'hint pad' }, `Completed ${orig.completions.length} times so far.`) : null),
      foot);
    renderWhen(); renderRepeat(); renderReminders(); renderSubtasks(); renderTags();
    host.addEventListener('keydown', onKey);
    setTimeout(() => { if (isNew) title.focus(); }, 80);
  }

  function onKey(e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
    else if (e.key === 'Enter' && e.target && e.target.classList && e.target.classList.contains('title-in')) { e.preventDefault(); save(); }
  }

  function raw() {
    const d = draft;
    return { id: d.id, title: d.title.trim(), notes: d.notes, kind: d.kind, date: d.date, time: d.time, durationMin: d.durationMin, priority: d.priority, tags: d.tags, subtasks: d.subtasks.filter((s) => s.title.trim()), repeat: d.repeat, reminders: d.reminders };
  }

  async function save() {
    if (!draft.title.trim()) return;
    dom.save.disabled = true;
    const it = await ctx.api.invoke('save', raw());
    if (it) { U.toast(isNew ? 'Added' : 'Saved'); close(true); ctx.saved && ctx.saved(it); }
  }
  async function remove() {
    await ctx.api.invoke('trash', draft.id);
    close(true);
    U.toast('Moved to the trash', { label: 'Undo', fn: () => ctx.api.invoke('restore', orig.id) });
  }
  async function toggleDone() {
    const r = await ctx.api.invoke('setDone', orig.id, !orig.done);
    close(true);
    if (r && !orig.done) U.toast(r.advanced ? `Done · next on ${D.dayLabel(r.nextDate, Date.now())}` : 'Done', { label: 'Undo', fn: () => ctx.api.invoke('undoDone') });
  }

  function close() {
    host.classList.remove('open');
    host.removeEventListener('keydown', onKey);
    draft = null;
    document.body.classList.remove('editing');
    if (ctx && ctx.closed) ctx.closed();
  }

  PA.editor = {
    // context: { host, api, state(), saved(it), closed() }
    init(c) { ctx = c; host = c.host; },
    isOpen: () => !!draft,
    // item: an existing item, or a partial for a new one ({ date, kind, title })
    open(item) {
      isNew = !item || !item.id;
      orig = isNew ? null : item;
      draft = clone(isNew ? { title: '', notes: '', kind: 'task', date: null, time: null, durationMin: 0, priority: 0, tags: [], subtasks: [], repeat: null, reminders: [], ...(item || {}) } : item);
      draft.durationMin = draft.durationMin || 0;
      draft.reminders = (draft.reminders || []).map((r) => ({ ...r }));
      auto = isNew && !(item && item.reminders && item.reminders.length);
      if (auto) applyAuto();
      build();
      document.body.classList.add('editing');
      host.classList.add('open');
    },
    close,
  };
})();
