const { fmtDur, fmtTime, secretTaps, pauseSheet } = window.water;
const $ = id => document.getElementById(id);
const panel = $('panel');
let snap = null;

const sheet = pauseSheet(panel, {
  onPick: m => { window.app.send('water:pause', m); sheet.hide(); },
  onResume: () => { window.app.send('water:resume'); sheet.hide(); },
});

const PIP = '<svg class="pip" viewBox="0 0 22 28"><path d="M11 1.6C11 1.6 2.2 11.6 2.2 17.6a8.8 8.8 0 0 0 17.6 0C19.8 11.6 11 1.6 11 1.6Z"/></svg>';

function render() {
  if (!snap) return;
  const s = snap, t = Date.now();
  $('today').textContent = s.today;
  $('ofgoal').textContent = `of ${s.goal} glasses`;
  const ml = s.today * s.glassMl;
  const litres = ml >= 1000 ? `${(ml / 1000).toFixed(ml % 1000 ? 2 : 0).replace(/0$/, '')} L` : `${ml} ml`;
  let meta = `${litres} so far today.`;
  if (s.streak > 1) meta += ` ${s.streak}-day streak.`;
  else if (s.today >= s.goal) meta += ' Goal reached.';
  $('meta').textContent = meta;

  const n = Math.max(s.goal, s.today);
  $('pips').innerHTML = Array.from({ length: Math.min(n, 24) }, (_, i) => PIP.replace('class="pip"', `class="pip${i < s.today ? ' full' : ''}"`)).join('');

  const st = $('status');
  st.classList.toggle('paused', !!s.pausedUntil);
  let text, btn = null;
  if (!s.enabled) { text = 'Water reminders are off.'; btn = ['Turn on', () => window.app.send('water:openSettings')]; }
  else if (s.pausedUntil) { text = `Paused until ${fmtTime(s.pausedUntil)}.`; btn = ['Resume', () => window.app.send('water:resume')]; }
  else if (s.due) text = 'A glass is due now.';
  else if (s.quiet) text = `Outside your reminder hours. Next one at ${fmtTime(s.nextAt)}.`;
  else text = `Next reminder at ${fmtTime(s.nextAt)}, in ${fmtDur(s.nextAt - t)}.`;
  st.replaceChildren(Object.assign(document.createElement('span'), { textContent: text }));
  if (btn) { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = btn[0]; b.onclick = btn[1]; st.append(b); }

  const max = Math.max(s.goal, ...s.history.map(h => h.count), 1);
  const week = $('week');
  week.innerHTML = '';
  const todayKey = s.history[s.history.length - 1].day;
  for (const h of s.history) {
    const d = document.createElement('div');
    d.className = 'bar' + (h.count >= s.goal ? ' hit' : '') + (h.day === todayKey ? ' today' : '');
    d.title = `${h.label}: ${h.count} glass${h.count === 1 ? '' : 'es'}`;
    const i = document.createElement('i'); i.style.height = `${Math.max(4, (h.count / max) * 56)}px`;
    const l = document.createElement('small'); l.textContent = h.label.slice(0, 2);
    d.append(i, l); week.append(d);
  }
  const line = document.createElement('div'); line.className = 'goal-line';
  line.style.bottom = `${(s.goal / max) * 56 + 20}px`; line.title = `Goal: ${s.goal}`;
  week.append(line);
}

window.app.on('water:state', s => { snap = s; render(); });
window.app.on('water:opened', ({ edge }) => {
  document.body.classList.toggle('bottom', edge === 'bottom');
  sheet.hide();
  document.body.classList.remove('shown'); panel.getBoundingClientRect();
  requestAnimationFrame(() => document.body.classList.add('shown'));
});
$('log').addEventListener('click', () => window.app.send('water:logNow'));
$('now').addEventListener('click', () => window.app.send('water:remindNow'));
$('gear').addEventListener('click', () => window.app.send('water:openSettings'));
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (sheet.open) sheet.hide(); else window.app.send('water:hidePanel'); } });
secretTaps(panel, () => (snap && snap.settings.secretTaps) || 10, () => sheet.show(snap && snap.pausedUntil), $('hint'));
setInterval(render, 20000);
