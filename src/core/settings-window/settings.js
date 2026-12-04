const $ = s => document.querySelector(s);
const tabsEl = $('#tabs'), panel = $('#panel');
let tabs = [], current = new URLSearchParams(location.search).get('tab') || 'core';

function applyTheme(t) { document.documentElement.dataset.theme = t; }
applyTheme(window.app.theme);
window.app.on('core:theme', applyTheme);
window.app.on('core:selectTab', id => { current = id; render(); });

let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), Math.min(15000, 1400 + String(msg).length * 60));
}

async function load() { tabs = await window.app.invoke('core:getTabs'); render(); }

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k);
  return n;
}

async function save(tabId, key, value) {
  const tab = tabs.find(t => t.id === tabId);
  tab.values = await window.app.invoke('core:setSetting', tabId, key, value);
  toast('Saved');
  // Rows that only show while another setting has a given value (showIf) appear or disappear right away.
  if (current === tabId && (tab.schema || []).some(f => f.showIf && key in f.showIf)) render();
}

// A themed dropdown: a button plus a list that opens under it (the native <select> list is old-style Windows).
let openMenu = null;
function closeMenu() { if (openMenu) { openMenu.close(); openMenu = null; } }
document.addEventListener('pointerdown', e => { if (openMenu && !openMenu.root.contains(e.target) && !openMenu.list.contains(e.target)) closeMenu(); }, true);
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);
document.addEventListener('scroll', closeMenu, true);

function dropdown(tab, f, uid, commit) {
  const norm = o => (typeof o === 'object' ? o : { value: o, label: String(o) });
  let opts = (f.options || []).map(norm);
  let value = tab.values[f.key];
  const label = el('span', { class: 'dd-label' });
  const btn = el('button', { type: 'button', class: 'dd', id: uid, role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' },
    label, el('span', { class: 'chev', 'aria-hidden': 'true' }));
  const root = el('span', { class: 'dd-wrap' }, btn);
  const list = el('div', { class: 'dd-list', role: 'listbox', tabindex: '-1' });
  let active = -1;

  const idx = () => opts.findIndex(o => String(o.value) === String(value));
  const paint = () => { const o = opts[idx()]; label.textContent = o ? o.label : String(value ?? ''); };
  const mark = i => {
    active = i;
    [...list.children].forEach((n, k) => n.classList.toggle('active', k === i));
    const n = list.children[i]; if (n) n.scrollIntoView({ block: 'nearest' });
  };
  const pick = i => { const o = opts[i]; if (!o) return; value = o.value; paint(); close(); btn.focus(); if (String(o.value) !== String(tab.values[f.key])) commit(o.value); };
  const build = () => {
    list.replaceChildren(...opts.map((o, i) => {
      const n = el('div', { class: 'dd-opt', role: 'option', 'aria-selected': String(String(o.value) === String(value)) }, el('span', { class: 'tick' }), o.label);
      n.addEventListener('pointerdown', e => { e.preventDefault(); pick(i); });
      n.addEventListener('pointermove', () => { if (active !== i) mark(i); });
      return n;
    }));
  };
  function close() {
    if (!list.isConnected) return;
    list.remove(); btn.setAttribute('aria-expanded', 'false'); root.classList.remove('open');
    if (openMenu && openMenu.root === root) openMenu = null;
  }
  function open() {
    closeMenu(); build();
    document.body.append(list);
    const r = btn.getBoundingClientRect();
    const w = Math.max(r.width, 200);
    list.style.minWidth = w + 'px';
    list.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    const room = innerHeight - r.bottom - 12, h = Math.min(list.scrollHeight, 320);
    if (room < h && r.top > room) { list.style.top = 'auto'; list.style.bottom = (innerHeight - r.top + 6) + 'px'; list.style.maxHeight = Math.min(320, r.top - 12) + 'px'; }
    else { list.style.bottom = 'auto'; list.style.top = (r.bottom + 6) + 'px'; list.style.maxHeight = Math.min(320, Math.max(120, room)) + 'px'; }
    btn.setAttribute('aria-expanded', 'true'); root.classList.add('open');
    openMenu = { root, list, close };
    mark(Math.max(0, idx()));
  }
  btn.addEventListener('click', () => { if (root.classList.contains('open')) close(); else open(); });
  btn.addEventListener('keydown', e => {
    const isOpen = root.classList.contains('open');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) { open(); return; }
      mark(Math.min(opts.length - 1, Math.max(0, active + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (isOpen) pick(active); else open();
    } else if (e.key === 'Escape' && isOpen) { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close();
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      const i = opts.findIndex((o, k) => k !== idx() && o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) { if (isOpen) mark(i); else pick(i); }
    }
  });
  btn.addEventListener('blur', () => setTimeout(() => { if (!list.contains(document.activeElement)) close(); }, 0));
  paint();
  // optionsFrom: '<handler>' fills the list at open time from window.app.invoke('<module>:<handler>').
  if (f.optionsFrom) {
    window.app.invoke(`${tab.id}:${f.optionsFrom}`).then(l => {
      if (!Array.isArray(l) || !l.length) return;
      opts = l.map(norm); value = tab.values[f.key]; paint();
    }).catch(() => {});
  }
  return root;
}

function control(tab, f, uid, commitOverride) {
  const v = tab.values[f.key];
  const commit = commitOverride || (val => save(tab.id, f.key, val));
  switch (f.type) {
    case 'boolean': {
      const input = el('input', { type: 'checkbox', id: uid, role: 'switch' });
      input.checked = !!v;
      input.addEventListener('change', () => commit(input.checked));
      return el('span', { class: 'switch' }, input, el('span', { class: 'track' }, el('span', { class: 'knob' })));
    }
    case 'number': {
      const step = Number(f.step) || 1;
      const dec = (String(step).split('.')[1] || '').length;
      const clamp = n => {
        if (f.min != null) n = Math.max(f.min, n);
        if (f.max != null) n = Math.min(f.max, n);
        return Number(n.toFixed(dec));
      };
      const input = el('input', { type: 'text', inputmode: dec ? 'decimal' : 'numeric', id: uid, autocomplete: 'off', spellcheck: 'false' });
      input.value = v ?? '';
      let saved = Number(v) || 0;
      const set = n => { n = clamp(n); input.value = n; if (n !== saved) { saved = n; commit(n); } };
      input.addEventListener('change', () => {
        let n = Number(String(input.value).replace(',', '.'));
        if (Number.isNaN(n) || input.value.trim() === '') n = saved;
        set(n);
      });
      input.addEventListener('keydown', e => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const cur = Number(input.value); set((Number.isNaN(cur) ? saved : cur) + (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1));
        }
      });
      // Hold a button to keep stepping; the first repeat waits a moment so a click is one step.
      const stepper = (dir, label, glyph) => {
        const b = el('button', { type: 'button', class: 'step', tabindex: '-1', 'aria-label': label }, glyph);
        let t1, t2;
        const stop = () => { clearTimeout(t1); clearInterval(t2); };
        const go = () => { const cur = Number(input.value); set((Number.isNaN(cur) ? saved : cur) + dir * step); };
        b.addEventListener('pointerdown', e => {
          if (e.button !== 0) return; e.preventDefault(); input.focus(); go();
          t1 = setTimeout(() => { t2 = setInterval(go, 70); }, 380);
        });
        for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, stop);
        return b;
      };
      const box = el('span', { class: 'num' }, stepper(-1, 'Decrease', '−'), input, stepper(1, 'Increase', '+'));
      return el('span', { class: 'ctl' }, box, f.unit ? el('span', { class: 'unit' }, f.unit) : null);
    }
    case 'select': return dropdown(tab, f, uid, commit);
    case 'range': {
      const min = Number(f.min ?? 0), max = Number(f.max ?? 100), step = Number(f.step) || 1;
      const input = el('input', { type: 'range', id: uid, min, max, step, class: 'range' });
      input.value = v ?? min;
      const out = el('span', { class: 'unit range-val' }, `${input.value}${f.unit || ''}`);
      const paint = () => { input.style.setProperty('--pct', `${((input.value - min) / (max - min)) * 100}%`); out.textContent = `${input.value}${f.unit || ''}`; };
      paint();
      input.addEventListener('input', paint);
      input.addEventListener('change', () => commit(Number(input.value)));
      return el('span', { class: 'ctl' }, input, out);
    }
    case 'color': {
      const input = el('input', { type: 'color', id: uid });
      input.value = /^#[0-9a-f]{6}$/i.test(v || '') ? v : '#000000';
      const hex = el('span', { class: 'unit mono' }, input.value.toUpperCase());
      input.addEventListener('input', () => { hex.textContent = input.value.toUpperCase(); });
      input.addEventListener('change', () => commit(input.value));
      return el('span', { class: 'ctl' }, hex, input);
    }
    case 'time': case 'text': case 'password': {
      const input = el('input', { type: f.type, id: uid, placeholder: f.placeholder || '', spellcheck: 'false', autocomplete: 'off' });
      input.value = v ?? '';
      input.addEventListener('change', () => commit(input.value));
      return input;
    }
    case 'action': {
      return el('button', { class: 'btn' + (f.primary ? ' primary' : ''), id: uid, onclick: async () => {
        try { const r = await window.app.invoke(`${tab.id}:${f.action}`); toast(typeof r === 'string' ? r : 'Done'); }
        catch (e) { toast('That did not work: ' + (e.message || e)); }
      } }, f.button || f.label);
    }
    default: return el('span', { class: 'unit' }, String(v ?? ''));
  }
}

// Settings > General > Features: one card per module with an on/off switch and a
// Taskbar / Desktop choice for where its widget lives.
const ICONS = {
  taskbar: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="M2.5 7.5h15"/><path d="M5 5.5h3"/></svg>',
  both: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="2.5" width="15" height="11" rx="2"/><path d="M2.5 6h15"/><rect x="9.5" y="9.5" width="8" height="7" rx="1.6"/></svg>',
  desktop: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="10" rx="2"/><path d="M7.5 16.5h5M10 13.5v3"/><rect x="10.5" y="5.8" width="5" height="3" rx="1"/></svg>',
};
function svg(name) { const s = el('span', { class: 'ico' }); s.innerHTML = ICONS[name]; return s; }

// Per-widget size and look (core setting widgetStyle[id]), shown under a feature's Customize button.
const openStyle = new Set();
const CORNERS = [['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right']];

function stylePanel(tab, f, place, title) {
  const box = el('div', { class: 'f-style' });
  const desk = place === 'desktop';
  const skey = desk ? `${f.id}@desktop` : f.id;
  const sprop = desk ? 'styleDesktop' : 'style';
  const build = () => {
    const commit = async (key, val) => {
      f[sprop] = { ...f[sprop], [key]: val };
      const all = { ...(tab.values.widgetStyle || {}) };
      all[skey] = { ...(all[skey] || {}), [key]: val };
      await save(tab.id, 'widgetStyle', all);
      if (['card', 'bgMode'].includes(key)) build();
    };
    const fake = { id: tab.id, values: f[sprop] };
    const row = (field, label, help) => {
      const uid = `st-${skey}-${field.key}`;
      return el('div', { class: 's-row' },
        el('div', { class: 's-text' }, el('label', { for: uid }, label), help ? el('div', { class: 'help' }, help) : null),
        control(fake, field, uid, val => commit(field.key, val)));
    };
    const rows = [];
    if (title) rows.push(el('div', { class: 's-title' }, title));
    rows.push(row({ key: 'scale', type: 'range', min: 50, max: desk ? 160 : 125, step: 5, unit: '%' }, 'Size',
      'Make the widget smaller to save room, or bigger to read it more easily. You can also hold Ctrl and drag the widget sideways.'));
    if (!desk && f.compactable) {
      const cur = ['icon', 'text'].includes(f[sprop].mode) ? f[sprop].mode : (f[sprop].compact ? 'icon' : 'both');
      const pick = async mode => {
        const patch = { mode, compact: mode === 'icon' };
        f[sprop] = { ...f[sprop], ...patch };
        const all = { ...(tab.values.widgetStyle || {}) };
        all[skey] = { ...(all[skey] || {}), ...patch };
        await save(tab.id, 'widgetStyle', all);
        build();
      };
      const modes = el('div', { class: 'seg nowrap', role: 'radiogroup', 'aria-label': 'What to show on the taskbar' },
        [['both', 'Both'], ['icon', 'Icon only'], ['text', 'Text only']].map(([m, label]) =>
          el('button', { type: 'button', role: 'radio', 'aria-checked': String(cur === m), class: cur === m ? 'on' : '', onclick: () => { if (m !== cur) pick(m); } }, label)));
      rows.push(el('div', { class: 's-row' },
        el('div', { class: 's-text' }, el('label', {}, 'What to show'), el('div', { class: 'help' }, 'Both the round icon and the text, only the icon (takes very little room), or only the text.')),
        modes));
    }
    if (desk) {
      rows.push(row({ key: 'card', type: 'select', options: [{ value: 'card', label: 'Card' }, { value: 'plain', label: 'No background' }] }, 'Background', 'A card behind the widget, or just the widget floating on your wallpaper.'));
      rows.push(row({ key: 'theme', type: 'select', options: [{ value: 'auto', label: 'Automatic' }, { value: 'dark', label: 'Light text (for dark backgrounds)' }, { value: 'light', label: 'Dark text (for light backgrounds)' }] }, 'Text colors'));
      if (f[sprop].card === 'card') {
        rows.push(row({ key: 'bgMode', type: 'select', options: [{ value: 'auto', label: 'Match the theme' }, { value: 'custom', label: 'My own color' }] }, 'Card color'));
        if (f[sprop].bgMode === 'custom') rows.push(row({ key: 'bg', type: 'color' }, 'Pick the color'));
        rows.push(row({ key: 'opacity', type: 'range', min: 0, max: 100, step: 5, unit: '%' }, 'Card opacity', 'Lower it to let the wallpaper show through.'));
        rows.push(row({ key: 'radius', type: 'range', min: 0, max: 30, step: 1, unit: 'px' }, 'Rounded corners'));
        rows.push(row({ key: 'border', type: 'boolean' }, 'Thin outline'));
      }
      rows.push(row({ key: 'locked', type: 'boolean' }, 'Lock this widget in place', 'Stops this one widget from being dragged by accident.'));
      const corner = el('div', { class: 'seg', role: 'group', 'aria-label': 'Move to a corner' },
        CORNERS.map(([c, label]) => el('button', { type: 'button', onclick: async () => { await window.app.invoke('core:snapDesktopWidget', f.id, c); toast('Moved'); } }, label)));
      rows.push(el('div', { class: 's-row' }, el('div', { class: 's-text' }, el('label', {}, 'Move to a corner'), el('div', { class: 'help' }, 'Or drag the widget anywhere you like.')), corner));
    }
    rows.push(el('div', { class: 's-foot' }, el('button', { type: 'button', class: 'btn', onclick: async () => {
      const all = await window.app.invoke('core:resetWidgetStyle', f.id);
      tab.values.widgetStyle = all;
      await load(); toast('Back to the standard look');
    } }, 'Reset the look of this feature\'s widgets')));
    box.replaceChildren(...rows);
  };
  build();
  return box;
}

function featureList(tab, field) {
  const wrap = el('div', { class: 'features' });
  if (field.help) wrap.append(el('p', { class: 'lead' }, field.help));
  const current = () => ({ ...(tab.values.features || {}) });
  const commit = async (id, patch) => {
    const all = current();
    const f = (field.items || []).find(x => x.id === id) || {};
    all[id] = { enabled: f.enabled !== false, place: f.place || 'taskbar', ...(all[id] || {}), ...patch };
    // Choosing "Both" for the first time: the taskbar copy starts as just the round icon, to save room.
    const st0 = (tab.values.widgetStyle || {})[id];
    if (patch.place === 'both' && f.compactable && !(st0 && ('compact' in st0 || 'mode' in st0))) {
      await save(tab.id, 'widgetStyle', { ...(tab.values.widgetStyle || {}), [id]: { ...((tab.values.widgetStyle || {})[id] || {}), mode: 'icon', compact: true } });
    }
    await save(tab.id, 'features', all);
    await load(); // the feature's own tab appears or disappears
  };
  const items = field.items || [];
  const move = async (from, to) => {
    if (to < 0 || to >= items.length || from === to) return;
    const ids = items.map(x => x.id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    await save(tab.id, 'order', ids);
    await load();
  };
  items.forEach((f, pos) => {
    const uid = `feat-${f.id}`;
    const input = el('input', { type: 'checkbox', id: uid, role: 'switch' });
    input.checked = f.enabled;
    input.addEventListener('change', () => commit(f.id, { enabled: input.checked }));
    const seg = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': `Where ${f.name} shows` },
      ['taskbar', 'desktop', 'both'].map(place => {
        const on = f.place === place;
        const b = el('button', {
          role: 'radio', 'aria-checked': String(on), class: on ? 'on' : '', disabled: !f.enabled,
          onclick: () => { if (!on) commit(f.id, { place }); },
        }, svg(place), place === 'taskbar' ? 'Taskbar' : place === 'desktop' ? 'Desktop' : 'Both');
        return b;
      }));
    const status = !f.enabled ? 'Off. It does not run until you turn it back on.'
      : f.place === 'desktop' ? 'On the desktop. Drag it to move it.'
      : f.place === 'both' ? 'A small one on the taskbar and the full widget on the desktop.' : 'On the taskbar.';
    const arrow = (dir, label) => el('button', {
      type: 'button', class: 'mv', 'aria-label': `${label} ${f.name}`, disabled: dir < 0 ? pos === 0 : pos === items.length - 1,
      onclick: () => move(pos, pos + dir),
    }, el('span', { class: 'ar ' + (dir < 0 ? 'up' : 'down'), 'aria-hidden': 'true' }));
    const grip = el('span', { class: 'grip', draggable: 'true', 'aria-hidden': 'true' });
    const showStyle = openStyle.has(f.id) && f.enabled;
    const custom = el('button', { type: 'button', class: 'btn s-toggle', disabled: !f.enabled, 'aria-expanded': String(showStyle),
      onclick: () => { if (openStyle.has(f.id)) openStyle.delete(f.id); else openStyle.add(f.id); render(); } },
      showStyle ? 'Hide customize' : 'Customize size and look');
    const card = el('div', { class: 'feature' + (f.enabled ? '' : ' off'), 'data-pos': pos },
      el('div', { class: 'f-head' },
        el('div', { class: 'order' }, grip, el('div', { class: 'mvs' }, arrow(-1, 'Move up'), arrow(1, 'Move down'))),
        el('div', { class: 'text' },
          el('label', { for: uid, class: 'f-name' }, f.name),
          f.description ? el('div', { class: 'help' }, f.description) : null),
        el('span', { class: 'switch' }, input, el('span', { class: 'track' }, el('span', { class: 'knob' })))),
      el('div', { class: 'f-foot' }, seg, el('span', { class: 'f-status' }, status), custom),
      showStyle ? (f.place === 'both' ? el('div', { class: 'f-styles' }, stylePanel(tab, f, 'taskbar', 'On the taskbar'), stylePanel(tab, f, 'desktop', 'On the desktop')) : stylePanel(tab, f, f.place)) : null);
    // Drag the grip to move the card; the order is also the order on the taskbar.
    grip.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', String(pos)); e.dataTransfer.effectAllowed = 'move'; card.classList.add('dragging'); e.dataTransfer.setDragImage(card, 24, 24); });
    grip.addEventListener('dragend', () => { card.classList.remove('dragging'); wrap.querySelectorAll('.drop-before,.drop-after').forEach(n => n.classList.remove('drop-before', 'drop-after')); });
    card.addEventListener('dragover', e => {
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      const r = card.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
      card.classList.toggle('drop-after', after); card.classList.toggle('drop-before', !after);
    });
    card.addEventListener('dragleave', () => card.classList.remove('drop-before', 'drop-after'));
    card.addEventListener('drop', e => {
      e.preventDefault();
      const from = Number(e.dataTransfer.getData('text/plain'));
      const r = card.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
      let to = pos + (after ? 1 : 0); if (from < to) to--;
      move(from, to);
    });
    wrap.append(card);
  });
  return wrap;
}

function render() {
  closeMenu();
  if (!tabs.find(t => t.id === current)) current = 'core';
  tabsEl.replaceChildren(...tabs.map(t => el('button', {
    role: 'tab', 'aria-selected': String(t.id === current),
    onclick: () => { current = t.id; render(); panel.focus(); },
  }, t.name)));
  const tab = tabs.find(t => t.id === current);
  const rows = [el('h1', {}, tab.name)];
  tab.schema.forEach((f, i) => {
    if (f.type === 'section') { rows.push(el('h2', {}, f.label)); return; }
    if (f.type === 'features') { rows.push(featureList(tab, f)); return; }
    if (f.showIf && !Object.entries(f.showIf).every(([k, val]) => tab.values[k] === val)) return;
    const uid = `f-${tab.id}-${i}`;
    const isAction = f.type === 'action';
    rows.push(el('div', { class: 'row' },
      el('div', { class: 'text' },
        el(isAction ? 'div' : 'label', isAction ? {} : { for: uid }, isAction ? (f.description || f.label) : f.label),
        f.help ? el('div', { class: 'help' }, f.help) : null),
      control(tab, f, uid)));
  });
  rows.push(el('div', { class: 'footer' },
    el('button', { class: 'btn', onclick: async () => {
      tab.values = await window.app.invoke('core:resetModule', tab.id); render(); toast('Back to defaults');
    } }, 'Restore defaults')));
  panel.replaceChildren(...rows);
}

// Re-render if something changes a value elsewhere (e.g. pausing from the taskbar).
window.app.on('core:settingsChanged', () => load());
load();
