// Per-widget look and size, chosen in Settings > General > Features > Customize (or by Ctrl+dragging a
// widget). Stored in the core settings as widgetStyle[featureId]. Every widget is scaled the same way:
// its page is laid out at its normal size and then scaled, so no module has to know about it.
const theme = require('./theme');

const PAD_X = 6;        // must match desktop.js
const DESK_H = 58;      // must match desktop.js

// Widgets that can shrink to just their icon / ring. Value = the window width (px) in that mode.
const COMPACT = { water: 52, 'claude-usage': 54, 'screen-time': 54, 'net-speed': 54, planner: 54 };
// For "Text only": the round icon of each widget (CSS selector) and how much width it takes up (icon + gap).
const ICON_SEL = { water: '.rings, .drop', 'claude-usage': '#ringWrap', 'screen-time': '#ringWrap', planner: '#ringWrap', 'net-speed': '.rings' };
const ICON_W = { water: 44, 'claude-usage': 49, 'screen-time': 49, planner: 49, 'net-speed': 46 };
const MODES = ['both', 'icon', 'text'];

const DEFAULTS = {
  scale: 100,            // % of the normal size (taskbar and desktop)
  mode: 'both',          // taskbar: 'both' (icon and text) | 'icon' (icon only) | 'text' (text only), where supported
  compact: false,        // older setting, the same as mode 'icon'
  card: 'card',          // desktop: 'card' | 'plain' (no background, just the widget on the wallpaper)
  theme: 'auto',         // desktop: 'auto' | 'dark' | 'light' (text and icon colors)
  bgMode: 'auto',        // desktop: 'auto' | 'custom'
  bg: '#1e2125',         // desktop: custom card color
  opacity: 85,           // desktop: card opacity, %
  radius: 12,            // desktop: corner roundness, px
  border: true,          // desktop: thin outline around the card
  locked: false,         // desktop: this widget cannot be dragged
};
const MIN_SCALE = 50, MAX_SCALE = 160;
const MAX_TASKBAR = 125; // a taller widget would not fit the height of the taskbar
const maxFor = place => (place === 'desktop' ? MAX_SCALE : MAX_TASKBAR);

let core = {};
let barH = 48;

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const hex = v => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : DEFAULTS.bg);

function get(id) {
  const o = ((core.widgetStyle || {})[id]) || {};
  const s = { ...DEFAULTS, ...o };
  s.scale = clamp(Math.round(Number(s.scale)) || 100, MIN_SCALE, MAX_SCALE);
  s.opacity = clamp(Math.round(Number(s.opacity)), 0, 100);
  if (Number.isNaN(s.opacity)) s.opacity = DEFAULTS.opacity;
  s.radius = clamp(Math.round(Number(s.radius)), 0, 30);
  if (Number.isNaN(s.radius)) s.radius = DEFAULTS.radius;
  s.bg = hex(s.bg);
  s.mode = MODES.includes(o.mode) ? o.mode : (o.compact ? 'icon' : 'both');
  s.compact = s.mode === 'icon';
  return s;
}

// The settings of one copy of a widget: the taskbar copy uses the feature id, the desktop copy 'id@desktop',
// so a feature shown in both places can have a different size and look in each.
const keyOf = w => (w.place === 'desktop' ? `${w.id}@desktop` : w.id);
const scaleOf = w => Math.min(get(keyOf(w)).scale, maxFor(w.place)) / 100;
// 'both' | 'icon' | 'text' for this copy of the widget. Only taskbar copies of widgets that have a ring icon change.
function modeOf(w) {
  if (w.place === 'desktop' || !COMPACT[w.id]) return 'both';
  const m = get(keyOf(w)).mode;
  if (m === 'text' && w.width - ICON_W[w.id] < 40) return 'both'; // no text to show (for example water without a countdown)
  return m;
}
const compactOn = w => modeOf(w) === 'icon';
// Unscaled width of the widget itself (what the module asked for, the icon-only width, or the width without the icon).
const baseWidth = w => {
  const m = modeOf(w);
  return Math.max(16, m === 'icon' ? COMPACT[w.id] : m === 'text' ? w.width - ICON_W[w.id] : w.width);
};
// Window width on the taskbar.
const px = w => Math.max(16, Math.round(baseWidth(w) * scaleOf(w)));
// Window size on the desktop (the card adds a little room around the widget).
const deskSize = w => ({ width: Math.round((baseWidth(w) + PAD_X * 2) * scaleOf(w)), height: Math.round(DESK_H * scaleOf(w)) });

function luminance(h) {
  const n = parseInt(hex(h).slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const rgb = h => { const n = parseInt(hex(h).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

// 'dark' or 'light': which text/icon colors the widget page should use on the desktop.
function themeFor(s) {
  if (s.theme === 'dark' || s.theme === 'light') return s.theme;
  if (s.card === 'card' && s.bgMode === 'custom') return luminance(s.bg) > 0.4 ? 'light' : 'dark';
  return theme.current();
}

function css(w, s, desktop, vw, vh, th) {
  const z = scaleOf(w);
  const out = [];
  if (z !== 1) {
    out.push(`html { width: ${vw}px !important; height: ${vh}px !important; overflow: hidden !important; transform: scale(${z}); transform-origin: 0 0; }`);
  }
  if (!desktop && modeOf(w) === 'text') {
    out.push(`html[data-mode="text"] ${ICON_SEL[w.id].split(',').map(x => x.trim()).join(', html[data-mode="text"] ')} { display: none !important; }`);
    out.push(`html[data-mode="text"] #w { padding-left: 12px !important; }`);
  }
  if (!desktop && compactOn(w)) {
    out.push(`html[data-compact="1"] .txt, html[data-compact="1"] .rows, html[data-compact="1"] .spark { display: none !important; }`);
    out.push(`html[data-compact="1"] #w { justify-content: center !important; padding-left: 0 !important; padding-right: 0 !important; }`);
  }
  if (desktop) {
    const [r, g, b] = s.bgMode === 'custom' ? rgb(s.bg) : (th === 'light' ? [250, 251, 252] : [30, 33, 37]);
    const a = (s.opacity / 100).toFixed(2);
    const line = th === 'light' ? 'rgba(0,0,0,.09)' : 'rgba(255,255,255,.09)';
    const plain = s.card === 'plain';
    out.push(`html:root[data-place="desktop"] { --sk-card: rgba(${r},${g},${b},${a}); --sk-card-line: ${line}; }`);
    out.push(`html:root[data-place="desktop"] body { background: transparent !important; box-shadow: none !important; border-radius: 0 !important; }`);
    out.push(`html:root[data-place="desktop"]::before { background: ${plain ? 'transparent' : 'var(--sk-card)'}; border-radius: ${s.radius}px; box-shadow: ${(!plain && s.border) ? 'inset 0 0 0 1px var(--sk-card-line)' : 'none'}; }`);
    if (plain) out.push(`html:root[data-place="desktop"] body * { text-shadow: 0 1px 4px ${th === 'light' ? 'rgba(255,255,255,.7)' : 'rgba(0,0,0,.65)'}; }`);
  }
  return out.join('\n');
}

// Pushes the widget's current style into its page. Cheap when nothing changed.
function apply(w, force) {
  if (!w || !w.win || w.win.isDestroyed()) return;
  const s = get(keyOf(w));
  const desktop = w.place === 'desktop';
  const base = baseWidth(w);
  const vw = desktop ? base + PAD_X * 2 : base;
  const vh = desktop ? DESK_H : barH;
  const th = desktop ? themeFor(s) : '';
  const mode = desktop ? 'both' : modeOf(w);
  const compact = mode === 'icon' ? '1' : '0';
  const sig = JSON.stringify([w.place, scaleOf(w), vw, vh, mode, th, desktop ? [s.card, s.bgMode, s.bg, s.opacity, s.radius, s.border] : 0]);
  if (!force && sig === w.styleSig) return;
  w.styleSig = sig;
  const wc = w.win.webContents;
  if (wc.isDestroyed() || wc.isLoading()) return; // did-finish-load applies it
  const text = css(w, s, desktop, vw, vh, th);
  const old = w.styleKey;
  w.styleKey = null;
  if (text) wc.insertCSS(text).then(key => { w.styleKey = key; if (old) wc.removeInsertedCSS(old).catch(() => {}); }).catch(() => {});
  else if (old) wc.removeInsertedCSS(old).catch(() => {});
  const setTheme = desktop ? `d.dataset.theme = '${th}';` : '';
  wc.executeJavaScript(`(() => { const d = document.documentElement; d.dataset.compact = '${compact}'; d.dataset.mode = '${mode}'; ${setTheme} })(); void 0`).catch(() => {});
}

module.exports = {
  PAD_X, DESK_H, COMPACT, DEFAULTS, MIN_SCALE, MAX_SCALE, MAX_TASKBAR, maxFor,
  setCore(c) { core = c || {}; },
  setBarHeight(h) { barH = h; },
  get,
  keyOf,
  scaleOf,
  px,
  deskSize,
  supportsCompact: id => !!COMPACT[id],
  apply,
  // After the page reloads or the theme flips, everything must be applied again.
  reset(w) { w.styleSig = ''; w.styleKey = null; },
};
