// Round progress rings for the widgets: every ring starts at the top and runs clockwise.
//   const r = Rings.make(host, { size: 36, rings: [{ r: 16, w: 3 }, { r: 11, w: 3 }] });
//   r.set(0, { pct: 62, level: 'warn', mark: 0.4 });   // ring 0 = outer; mark = a small dot at 40% of the way round
//   r.center.textContent = '62';
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };

  function make(host, opts) {
    const size = opts.size || 36, c = size / 2;
    const wrap = document.createElement('span');
    wrap.className = 'rings';
    wrap.style.width = wrap.style.height = size + 'px';
    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' });
    const parts = (opts.rings || []).map(g => {
      const track = svgEl('circle', { class: 'rt', cx: c, cy: c, r: g.r, 'stroke-width': g.w });
      const arc = svgEl('circle', { class: 'ra', cx: c, cy: c, r: g.r, 'stroke-width': g.w, pathLength: 100, 'stroke-dasharray': '0 100' });
      arc.style.opacity = 0;
      const mark = svgEl('circle', { class: 'rm', cx: c, cy: c - g.r, r: Math.max(1.4, g.w * 0.5) });
      mark.style.display = 'none';
      svg.append(track, arc, mark);
      return { g, track, arc, mark };
    });
    const center = document.createElement('span');
    center.className = 'rc';
    wrap.append(svg, center);
    if (host) host.append(wrap);
    return {
      el: wrap,
      center,
      set(i, v) {
        const p = parts[i]; if (!p) return;
        const pct = Math.max(0, Math.min(100, Number(v.pct) || 0));
        p.arc.setAttribute('stroke-dasharray', `${pct} ${100 - pct}`);
        p.arc.style.opacity = pct > 0.4 ? 1 : 0;
        p.arc.dataset.level = v.level || 'ok';
        if (v.mark == null || !isFinite(v.mark)) { p.mark.style.display = 'none'; return; }
        const a = Math.max(0, Math.min(1, v.mark)) * Math.PI * 2;
        p.mark.setAttribute('cx', (c + p.g.r * Math.cos(a)).toFixed(2));
        p.mark.setAttribute('cy', (c + p.g.r * Math.sin(a)).toFixed(2));
        p.mark.style.display = '';
      },
      hide(i, on) { const p = parts[i]; if (p) { p.track.style.display = on ? 'none' : ''; p.arc.style.display = on ? 'none' : ''; if (on) p.mark.style.display = 'none'; } },
    };
  }

  window.Rings = { make };
})();
