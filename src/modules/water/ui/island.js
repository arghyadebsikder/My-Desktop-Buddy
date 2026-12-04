const { fmtDur, fmtTime, secretTaps, drip, pauseSheet } = window.water;
const island = document.getElementById('island');
const $ = id => document.getElementById(id);
let snap = null, pill = { x: 20, width: 110, height: 36 }, closing = null, mode = 'taskbar';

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
  island.style.height = (sheet.open ? 250 : 214) + 'px';
  island.style.borderRadius = '28px';
}

function open({ edge, mode: m, pill: p, snap: s }) {
  clearTimeout(closing);
  mode = m || 'taskbar';
  document.body.classList.toggle('bottom', edge === 'bottom');
  pill = p || pill;
  sheet.hide();
  fill(s);
  island.style.transition = 'none';
  island.classList.remove('expanded');
  island.style.transform = '';
  island.style.left = pill.x + 'px';
  island.style.top = edge === 'bottom' ? 'auto' : '4px';
  island.style.bottom = edge === 'bottom' ? '4px' : 'auto';
  if (mode === 'center') {
    // In the middle of the screen it fades and settles in at full size.
    fit();
    island.style.transform = 'scale(.9)';
    island.classList.remove('open');
  } else {
    // Under the taskbar it starts as a pill over the drop, then grows.
    island.style.width = pill.width + 'px';
    island.style.height = pill.height + 'px';
    island.style.borderRadius = pill.height / 2 + 'px';
  }
  island.getBoundingClientRect();
  island.style.transition = '';
  // restart the glass animation
  const liq = document.querySelector('.glass .liquid');
  liq.style.animation = 'none'; liq.getBoundingClientRect(); liq.style.animation = '';
  requestAnimationFrame(() => {
    island.classList.add('open');
    island.style.transform = '';
    fit();
    island.classList.add('expanded');
    if (s.settings.sound) drip();
  });
}

function close() {
  sheet.hide();
  island.classList.remove('expanded');
  if (mode === 'center') {
    island.style.transform = 'scale(.94)';
  } else {
    island.style.width = pill.width + 'px';
    island.style.height = pill.height + 'px';
    island.style.borderRadius = pill.height / 2 + 'px';
  }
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

// Tell the main process where the black island is, so clicks outside it fall through to the taskbar/desktop.
function reportRect() {
  const r = island.getBoundingClientRect();
  window.app.send('water:islandRect', island.classList.contains('open') ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
}
island.addEventListener('transitionend', reportRect);
new ResizeObserver(reportRect).observe(island);
