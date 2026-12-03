// Bits shared by the water windows: theme, secret taps, the drip sound, pause sheet.
(function () {
  const root = document.documentElement;
  root.dataset.theme = window.app.theme;
  window.app.on('core:theme', t => { root.dataset.theme = t; });

  const fmtTime = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const fmtDur = ms => {
    const m = Math.max(0, Math.round(ms / 60000));
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  };

  // Tap empty space N times in a row (like unlocking developer options) to open the pause sheet.
  function secretTaps(zone, getNeeded, onUnlock, hintEl) {
    let count = 0, last = 0, hideT;
    zone.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (e.target.closest('button, input, select, a, [data-interactive]')) { count = 0; return; }
      const t = performance.now();
      count = t - last < 650 ? count + 1 : 1;
      last = t;
      const need = getNeeded();
      const left = need - count;
      if (left <= 0) { count = 0; hint(''); onUnlock(); return; }
      if (left <= 3 && count >= 2) hint(left === 1 ? 'One more tap for the pause menu' : `${left} more taps for the pause menu`);
    });
    function hint(text) {
      if (!hintEl) return;
      clearTimeout(hideT);
      if (!text) { hintEl.classList.remove('show'); return; }
      hintEl.textContent = text; hintEl.classList.add('show');
      hideT = setTimeout(() => hintEl.classList.remove('show'), 1100);
    }
  }

  // A soft two-note drip, synthesised so there is no audio file to ship.
  let actx;
  function drip(volume = 0.18) {
    try {
      actx = actx || new AudioContext();
      const t = actx.currentTime;
      [[880, 0], [1320, 0.13]].forEach(([f, d]) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(f, t + d);
        o.frequency.exponentialRampToValueAtTime(f * 0.55, t + d + 0.22);
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(volume, t + d + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.35);
        o.connect(g).connect(actx.destination);
        o.start(t + d); o.stop(t + d + 0.4);
      });
    } catch {}
  }

  // Builds the pause sheet inside `host`. onPick(minutes) | onResume().
  function pauseSheet(host, { onPick, onResume, onBack }) {
    const el = document.createElement('div');
    el.className = 'sheet';
    el.innerHTML = `
      <h3>Pause water reminders</h3>
      <p class="sub">No reminders until the time is up. The drop on the taskbar shows when they come back.</p>
      <div class="chips">
        <button class="btn" data-m="30">30 min</button>
        <button class="btn" data-m="60">1 hour</button>
        <button class="btn" data-m="120">2 hours</button>
      </div>
      <div class="custom">
        <input type="number" min="1" max="999" value="45" aria-label="Custom length">
        <select aria-label="Unit"><option value="1">minutes</option><option value="60">hours</option></select>
        <button class="btn water" data-custom>Pause</button>
      </div>
      <div class="row-end">
        <button class="linkish" data-back>Back</button>
        <button class="linkish" data-resume hidden>Resume reminders now</button>
      </div>`;
    host.appendChild(el);
    el.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => onPick(Number(b.dataset.m))));
    const input = el.querySelector('input'), unit = el.querySelector('select');
    const custom = () => { const n = Number(input.value); if (n > 0) onPick(n * Number(unit.value)); };
    el.querySelector('[data-custom]').addEventListener('click', custom);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') custom(); });
    el.querySelector('[data-back]').addEventListener('click', () => { api.hide(); onBack && onBack(); });
    el.querySelector('[data-resume]').addEventListener('click', () => onResume && onResume());
    const api = {
      el,
      show(pausedUntil) {
        const r = el.querySelector('[data-resume]');
        r.hidden = !pausedUntil;
        el.querySelector('.sub').textContent = pausedUntil
          ? `Paused until ${fmtTime(pausedUntil)}. Pick a new length or resume now.`
          : 'No reminders until the time is up. The drop on the taskbar shows when they come back.';
        el.classList.add('show');
      },
      hide() { el.classList.remove('show'); },
      get open() { return el.classList.contains('show'); },
    };
    return api;
  }

  window.water = { fmtTime, fmtDur, secretTaps, drip, pauseSheet };
})();
