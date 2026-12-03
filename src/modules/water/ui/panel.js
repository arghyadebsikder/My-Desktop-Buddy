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

  // One row only, so the buttons below never get pushed out: past 11 drops the rest become "+N".
  const total = Math.max(s.goal, s.today), CAP = 11;
  const shown = total > CAP ? CAP - 1 : total, extra = total - shown;
  $('pips').innerHTML = Array.from({ length: shown }, (_, i) => PIP.replace('class="pip"', `class="pip${i < s.today ? ' full' : ''}"`)).join('')
    + (extra > 0 ? `<span class="more num">+${extra}</span>` : '');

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

  drawTimeline(s, t);
  $('lastAgo').textContent = s.lastDrinkAt && t - s.lastDrinkAt < 20 * 3600e3 ? `Last glass ${fmtDur(t - s.lastDrinkAt)} ago` : 'No glass yet today';
  const avg = s.history.reduce((a, h) => a + h.count, 0) / s.history.length;
  $('avg').textContent = `${avg.toFixed(1).replace(/\.0$/, '')} a day on average`;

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

const NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs, parent) { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); parent.appendChild(n); return n; }
const DROP = 'M0 -9C0 -9 -5 -3.3 -5 0.1a5 5 0 0 0 10 0C5 -3.3 0 -9 0 -9Z';

// A line from the start of your day to midnight, with a drop for every glass, a tick for now
// and an amber ring where the next reminder lands.
function drawTimeline(s, t) {
  const svg = $('timeline'); svg.replaceChildren();
  const day0 = new Date(t); day0.setHours(0, 0, 0, 0);
  const H = 3600e3;
  let startH = 6;
  if (s.settings.activeHours) startH = Math.min(startH, Number(String(s.settings.activeStart).split(':')[0]) || 0);
  const times = s.todayTimes || [];
  if (times.length) startH = Math.min(startH, new Date(times[0]).getHours());
  const t0 = day0.getTime() + startH * H, t1 = day0.getTime() + 24 * H;
  const W = 304, L = 6, R = W - 6, Y = 22;
  const x = v => L + (Math.min(t1, Math.max(t0, v)) - t0) / (t1 - t0) * (R - L);
  svgEl('line', { x1: L, x2: R, y1: Y, y2: Y, class: 'axis' }, svg);
  svgEl('line', { x1: L, x2: x(t), y1: Y, y2: Y, class: 'past' }, svg);
  for (const h of [startH, 12, 18, 24]) {
    if (h < startH || (h !== startH && h - startH < 3)) continue;
    const lbl = h === 24 ? '12 AM' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`;
    const tx = svgEl('text', { x: x(day0.getTime() + h * H), y: Y + 20, class: 'tick', 'text-anchor': h === startH ? 'start' : h === 24 ? 'end' : 'middle' }, svg);
    tx.textContent = lbl;
  }
  if (s.nextAt && !s.pausedUntil && s.enabled && s.nextAt > t && s.nextAt < t1) {
    const c = svgEl('circle', { cx: x(s.nextAt), cy: Y, r: 5, class: 'next' }, svg);
    svgEl('title', {}, c).textContent = `Next reminder ${fmtTime(s.nextAt)}`;
  }
  svgEl('line', { x1: x(t), x2: x(t), y1: Y - 12, y2: Y + 8, class: 'now' }, svg);
  for (const tt of times) {
    const g = svgEl('g', { transform: `translate(${x(tt).toFixed(1)} ${Y - 2})` }, svg);
    svgEl('path', { d: DROP, fill: 'url(#pipg)', stroke: '#000', 'stroke-width': 1.2 }, g);
    svgEl('title', {}, g).textContent = `Glass at ${fmtTime(tt)}`;
  }
}

window.app.on('water:state', s => { snap = s; render(); });
window.app.on('water:mode', m => document.body.dataset.mode = m);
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
