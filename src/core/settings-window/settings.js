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
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1400);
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
}

function control(tab, f, uid) {
  const v = tab.values[f.key];
  const commit = val => save(tab.id, f.key, val);
  switch (f.type) {
    case 'boolean': {
      const input = el('input', { type: 'checkbox', id: uid, role: 'switch' });
      input.checked = !!v;
      input.addEventListener('change', () => commit(input.checked));
      return el('span', { class: 'switch' }, input, el('span', { class: 'track' }, el('span', { class: 'knob' })));
    }
    case 'number': {
      const input = el('input', { type: 'number', id: uid, min: f.min, max: f.max, step: f.step || 1 });
      input.value = v ?? '';
      input.addEventListener('change', () => {
        let n = Number(input.value);
        if (Number.isNaN(n)) n = Number(v) || 0;
        if (f.min != null) n = Math.max(f.min, n);
        if (f.max != null) n = Math.min(f.max, n);
        input.value = n; commit(n);
      });
      return el('span', { class: 'ctl' }, input, f.unit ? el('span', { class: 'unit' }, f.unit) : null);
    }
    case 'select': {
      const s = el('select', { id: uid }, (f.options || []).map(o => {
        const opt = typeof o === 'object' ? o : { value: o, label: String(o) };
        const n = el('option', { value: opt.value }, opt.label); if (String(opt.value) === String(v)) n.selected = true; return n;
      }));
      s.addEventListener('change', () => {
        const raw = (f.options || []).find(o => String(typeof o === 'object' ? o.value : o) === s.value);
        commit(raw == null ? s.value : (typeof raw === 'object' ? raw.value : raw));
      });
      return s;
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

function render() {
  if (!tabs.find(t => t.id === current)) current = 'core';
  tabsEl.replaceChildren(...tabs.map(t => el('button', {
    role: 'tab', 'aria-selected': String(t.id === current),
    onclick: () => { current = t.id; render(); panel.focus(); },
  }, t.name)));
  const tab = tabs.find(t => t.id === current);
  const rows = [el('h1', {}, tab.name)];
  tab.schema.forEach((f, i) => {
    if (f.type === 'section') { rows.push(el('h2', {}, f.label)); return; }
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
