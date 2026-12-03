const $ = id => document.getElementById(id);
let data = null, start = 0, raf = 0, finished = false;

function begin(d) {
  data = d;
  document.body.classList.toggle('secondary', !d.primary);
  if (d.image) $('shot').src = d.image; else document.body.classList.add('fallback');
  $('tally').textContent = `${d.today} of ${d.goal} glasses today`;
  const blurred = () => {
    $('shot').style.filter = `blur(${d.blur}px) brightness(${1 - d.dim / 100}) saturate(1.15)`;
    $('shot').style.transform = `scale(${1 + Math.min(0.08, d.blur / 400)})`;
  };
  if (d.preBlurred) {
    // Taking over from the blurred reminder: start already blurred (no animation) so nothing changes on screen,
    // tell the main process, and wait for 'reveal' to bring the break card in.
    const pre = () => {
      $('shot').style.transition = 'none';
      blurred();
      $('shot').getBoundingClientRect();
      $('shot').style.transition = '';
      window.app.send('water:focusReady');
    };
    if (d.image) $('shot').decode().then(pre, pre); else pre();
    return;
  }
  const go = () => requestAnimationFrame(() => { blurred(); reveal(); });
  if (d.image) $('shot').decode().then(go, go); else go();
}

function reveal() {
  requestAnimationFrame(() => {
    $('veil').style.opacity = '1';
    document.body.classList.add('on');
    if (data.primary) { start = performance.now(); raf = requestAnimationFrame(frame); $('confirm').focus(); }
  });
}

function frame(t) {
  const total = data.seconds * 1000;
  const p = Math.min(1, (t - start) / total);
  // The glass empties while you drink: 22 = full, 168 = a last sip left
  $('level').style.transform = `translateY(${22 + p * 146}px)`;
  $('bar').style.transform = `scaleX(${p})`;
  const left = Math.ceil((total - (t - start)) / 1000);
  if (p < 1) {
    $('msg').textContent = `Slow sips. The button unlocks in ${left} s.`;
    raf = requestAnimationFrame(frame);
  } else {
    $('confirm').disabled = false;
    $('msg').textContent = 'All done? Tap the button to get your screen back.';
    $('confirm').focus();
  }
}

$('confirm').addEventListener('click', () => {
  if ($('confirm').disabled || finished) return;
  finished = true;
  document.body.classList.add('done');
  $('h').textContent = 'Nice one';
  $('msg').textContent = `That's ${data.today + 1} of ${data.goal} today.`;
  $('tally').textContent = '';
  $('confirm').disabled = true; $('label').textContent = 'Logged';
  setTimeout(() => window.app.send('water:drunk'), 650);
});

window.app.on('water:start', begin);
window.app.on('water:reveal', reveal);
window.app.on('water:end', () => {
  cancelAnimationFrame(raf);
  $('shot').style.filter = 'blur(0) brightness(1) saturate(1)';
  $('shot').style.transform = 'scale(1)';
  $('veil').style.opacity = '0';
  document.body.classList.remove('on');
});
// Keep the break intact: swallow Escape and the context menu.
document.addEventListener('keydown', e => { if (e.key === 'Escape') e.preventDefault(); });
document.addEventListener('contextmenu', e => e.preventDefault());
