'use strict';
// Repeating items: "every 2 weeks on Mon and Thu", "every month", ...
//   repeat = { freq: 'daily'|'weekly'|'monthly'|'yearly', every: 1, days: [0..6] (weekly, 0 = Sunday), dom: 31 (monthly), until: 'YYYY-MM-DD' | null }
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./dates') : root.PlannerDates);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlannerRecur = api;
})(typeof self !== 'undefined' ? self : this, function (D) {
  const FREQS = ['daily', 'weekly', 'monthly', 'yearly'];

  function clean(r) {
    if (!r || !FREQS.includes(r.freq)) return null;
    const out = { freq: r.freq, every: Math.min(365, Math.max(1, Math.round(Number(r.every)) || 1)), until: D.isKey(r.until) ? r.until : null };
    if (r.freq === 'weekly') out.days = [...new Set((Array.isArray(r.days) ? r.days : []).map(Number).filter((n) => n >= 0 && n <= 6))].sort();
    if (r.freq === 'monthly' && Number(r.dom) >= 1 && Number(r.dom) <= 31) out.dom = Math.round(Number(r.dom));
    return out;
  }

  const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();

  // The next date after `key`, or null when the repeat has ended.
  function next(repeat, key) {
    const r = clean(repeat);
    if (!r || !D.isKey(key)) return null;
    let out = null;
    const d = D.parseKey(key);
    if (r.freq === 'daily') out = D.addDays(key, r.every);
    else if (r.freq === 'weekly') {
      const days = r.days && r.days.length ? r.days : [d.getDay()];
      const ws = D.weekStart(key, 1);
      for (let i = 1; i <= 7 * r.every + 7; i++) {
        const cand = D.addDays(key, i);
        const weeks = Math.floor(D.daysBetween(ws, D.weekStart(cand, 1)) / 7);
        if (weeks % r.every === 0 && days.includes(D.parseKey(cand).getDay())) { out = cand; break; }
      }
    } else if (r.freq === 'monthly') {
      const dom = r.dom || d.getDate();
      const t = new Date(d.getFullYear(), d.getMonth() + r.every, 1);
      out = D.dayKey(new Date(t.getFullYear(), t.getMonth(), Math.min(dom, daysInMonth(t.getFullYear(), t.getMonth()))));
    } else if (r.freq === 'yearly') {
      const y = d.getFullYear() + r.every;
      out = D.dayKey(new Date(y, d.getMonth(), Math.min(d.getDate(), daysInMonth(y, d.getMonth()))));
    }
    if (out && r.until && out > r.until) return null;
    return out;
  }

  // The next occurrence after `key` that is not before `floorKey` (a repeat that was missed for a while skips ahead).
  function nextFrom(repeat, key, floorKey) {
    let k = next(repeat, key), guard = 0;
    while (k && floorKey && k < floorKey && guard++ < 5000) k = next(repeat, k);
    return k;
  }

  const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function describe(repeat) {
    const r = clean(repeat);
    if (!r) return 'Does not repeat';
    const n = r.every;
    let s;
    if (r.freq === 'daily') s = n === 1 ? 'Every day' : `Every ${n} days`;
    else if (r.freq === 'weekly') {
      const days = (r.days || []).map((x) => WD[x].slice(0, 3));
      s = (n === 1 ? 'Every week' : `Every ${n} weeks`) + (days.length ? ` on ${days.join(', ')}` : '');
    } else if (r.freq === 'monthly') s = n === 1 ? 'Every month' : `Every ${n} months`;
    else s = n === 1 ? 'Every year' : `Every ${n} years`;
    if (r.until) s += ` until ${D.parseKey(r.until).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
    return s;
  }

  return { FREQS, clean, next, nextFrom, describe };
});
