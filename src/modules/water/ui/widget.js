const { fmtDur, fmtTime } = window.water;
const liquid = document.getElementById('liquid'), mainEl = document.getElementById('main'), subEl = document.getElementById('sub');
let snap = null;

function render() {
  if (!snap) return;
  const t = Date.now();
  const cls = document.body.classList;
  cls.toggle('compact', !snap.settings.showCountdown);
  const paused = snap.pausedUntil && snap.pausedUntil > t;
  const span = Math.max(60000, snap.nextAt - snap.nextFrom);
  let frac = Math.min(1, Math.max(0, (snap.nextAt - t) / span));
  const due = !paused && snap.enabled && snap.nextAt <= t;
  cls.toggle('due', due);
  cls.toggle('paused', !!paused || !snap.enabled);
  if (paused) frac = 0.55;
  // liquid surface y: 28 (empty) .. 3 (full)
  liquid.style.transform = `translateY(${(3 + (1 - frac) * 25).toFixed(2)}px)`;

  let main, sub = `${snap.today}/${snap.goal} today`;
  if (!snap.enabled) { main = 'Off'; }
  else if (paused) { main = 'Paused'; sub = `until ${fmtTime(snap.pausedUntil)}`; }
  else if (due) { main = 'Drink'; }
  else if (snap.quiet) { main = 'Quiet'; }
  else { main = fmtDur(snap.nextAt - t).replace(' min', 'm').replace(' h ', 'h ').replace(/ h$/, 'h'); }
  mainEl.textContent = main; subEl.textContent = sub;
  const title = paused ? `Water reminders paused until ${fmtTime(snap.pausedUntil)}`
    : due ? 'Time to drink water' : `Next water reminder at ${fmtTime(snap.nextAt)}. ${snap.today} of ${snap.goal} glasses today.`;
  document.getElementById('w').setAttribute('aria-label', title);
}

window.app.on('water:state', s => { snap = s; render(); });
window.app.invoke('water:getState').then(s => { snap = s; render(); });
setInterval(render, 15000);
// Core tracks hover from the cursor position, which works even when the taskbar takes the mouse.
window.app.on('core:hover', on => document.body.classList.toggle('hovered', on));
