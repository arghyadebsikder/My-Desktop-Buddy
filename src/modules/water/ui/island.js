const { fmtDur, fmtTime, secretTaps, drip, pauseSheet } = window.water;
const island = document.getElementById('island');
const $ = id => document.getElementById(id);
let snap = null, pill = { x: 20, width: 110, height: 36 }, closing = null;

const sheet = pauseSheet(island, {
  onPick: m => window.app.send('water:pause', m),
  onResume: () => { window.app.send('water:resume'); sheet.hide(); },
  onBack: () => fit(),
});

function why(s) {
  const t = Date.now();
  const glasses = `${s.today} of ${s.goal} glasses today.`;
  if (s.lastDrinkAt) {
    const ago = t - s.lastDrinkAt;
    if (ago > 20 * 3600e3) return `First glass of the day. ${glasses}`;
    return `Your last glass was ${fmtDur(ago)} ago. ${glasses}`;
  }
  return `No glasses logged yet. ${glasses}`;
}

function fill(s) {
  snap = s;
  $('drink').textContent = s.settings.drinkLabel || "I'll drink, like a good boy";
  $('s1').textContent = `In ${s.settings.snoozeShort} min`;
  $('s2').textContent = `In ${s.settings.snoozeLong} min`;
  $('why').textContent = why(s);
}

function fit() {
  const width = Math.max(320, Math.min(560, (snap && snap.settings.islandWidth) || 400));
  island.style.width = width + 'px';
  island.style.height = (sheet.open ? 236 : 190) + 'px';
  island.style.borderRadius = '28px';
}

function open({ edge, pill: p, snap: s }) {
  clearTimeout(closing);
  document.body.classList.toggle('bottom', edge === 'bottom');
  pill = p || pill;
  sheet.hide();
  fill(s);
  // Start as a pill sitting exactly over the taskbar widget, then grow.
  island.style.transition = 'none';
  island.classList.remove('expanded');
  island.style.left = pill.x + 'px';
  island.style.width = pill.width + 'px';
  island.style.height = pill.height + 'px';
  island.style.borderRadius = pill.height / 2 + 'px';
  island.style.top = edge === 'bottom' ? 'auto' : '4px';
  island.style.bottom = edge === 'bottom' ? '4px' : 'auto';
  island.getBoundingClientRect();
  island.style.transition = '';
  // restart the glass animation
  const liq = document.querySelector('.glass .liquid');
  liq.style.animation = 'none'; liq.getBoundingClientRect(); liq.style.animation = '';
  requestAnimationFrame(() => {
    island.classList.add('open');
    fit();
    island.classList.add('expanded');
    if (s.settings.sound) drip();
  });
}

function close() {
  sheet.hide();
  island.classList.remove('expanded');
  island.style.width = pill.width + 'px';
  island.style.height = pill.height + 'px';
  island.style.borderRadius = pill.height / 2 + 'px';
  closing = setTimeout(() => island.classList.remove('open'), 260);
}

window.app.on('water:open', open);
window.app.on('water:close', close);
window.app.on('water:state', s => { if (island.classList.contains('open')) fill(s); });
window.app.on('water:nudge', () => {
  island.classList.remove('nudge'); island.getBoundingClientRect(); island.classList.add('nudge');
  if (snap && snap.settings.sound) drip(0.12);
});

$('drink').addEventListener('click', () => window.app.send('water:drink'));
$('s1').addEventListener('click', () => window.app.send('water:snooze', snap.settings.snoozeShort));
$('s2').addEventListener('click', () => window.app.send('water:snooze', snap.settings.snoozeLong));

secretTaps(island, () => (snap && snap.settings.secretTaps) || 10, () => { sheet.show(snap && snap.pausedUntil); fit(); }, $('hint'));

// Let clicks fall through the transparent part of this window to the taskbar/desktop.
let inside = null;
document.addEventListener('mousemove', e => {
  const r = island.getBoundingClientRect();
  const now = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  if (now !== inside) { inside = now; window.app.send('water:islandMouse', now); }
});
document.addEventListener('mouseleave', () => { inside = false; window.app.send('water:islandMouse', false); });
window.app.send('water:islandMouse', false);
