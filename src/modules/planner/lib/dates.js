'use strict';
// Date helpers for the planner. Works in Node (main process) and in the pages (loaded with a <script> tag).
// Dates are kept as local 'YYYY-MM-DD' strings and times as local 'HH:MM' strings, so a deadline never
// shifts with time zones or daylight saving, and the JSON file stays readable.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlannerDates = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
  const pad = (n) => String(n).padStart(2, '0');

  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const isKey = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseKey(s).getTime());
  const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  function parseKey(k) { const [y, m, d] = String(k).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); }
  const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dayKey(d); };
  const daysBetween = (a, b) => Math.round((parseKey(b).getTime() - parseKey(a).getTime()) / DAY); // b - a, DST safe
  const todayKey = (now = Date.now()) => dayKey(new Date(now));
  const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

  // The moment an item is due: its time, or the end of the day for an all-day item.
  function dueMs(item) {
    if (!item || !item.date || !isKey(item.date)) return null;
    const [y, m, d] = item.date.split('-').map(Number);
    if (item.time && isTime(item.time)) { const [hh, mm] = item.time.split(':').map(Number); return new Date(y, m - 1, d, hh, mm, 0, 0).getTime(); }
    return new Date(y, m - 1, d, 23, 59, 0, 0).getTime();
  }
  const atMs = (key, hhmm) => { const [y, m, d] = key.split('-').map(Number); const [hh, mm] = hhmm.split(':').map(Number); return new Date(y, m - 1, d, hh, mm, 0, 0).getTime(); };

  // "5h 20m", "3d 4h", "12m", "<1m"
  function span(ms, parts = 2) {
    ms = Math.max(0, Math.abs(ms));
    if (ms < MIN) return '<1m';
    const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / HOUR), m = Math.floor((ms % HOUR) / MIN);
    const out = [];
    if (d) out.push(`${d}d`);
    if (h || (d && m && parts > 1)) out.push(`${h}h`);
    if (!d && m) out.push(`${m}m`);
    else if (d && m && parts > 2) out.push(`${m}m`);
    return out.slice(0, parts).join(' ') || '0m';
  }

  // Short "in 3h 20m" / "2d overdue" for a deadline.
  function rel(ms, now) {
    if (ms == null) return '';
    const diff = ms - now;
    if (diff < 0) return `${span(diff, 1)} overdue`;
    if (diff < MIN) return 'now';
    return `in ${span(diff, diff >= 2 * DAY ? 1 : 2)}`;
  }

  function dayLabel(key, now = Date.now(), long = false) {
    const t = todayKey(now);
    const diff = daysBetween(t, key);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    const d = parseKey(key);
    if (diff > 1 && diff < 7) return d.toLocaleDateString([], { weekday: 'long' });
    const o = { weekday: 'short', month: 'short', day: 'numeric' };
    if (d.getFullYear() !== new Date(now).getFullYear()) o.year = 'numeric';
    return long ? d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(o.year ? { year: 'numeric' } : {}) }) : d.toLocaleDateString([], o);
  }
  function timeLabel(hhmm) {
    if (!isTime(hhmm)) return '';
    const [h, m] = hhmm.split(':').map(Number);
    return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const whenLabel = (item, now) => {
    if (!item.date) return 'No date';
    return `${dayLabel(item.date, now)}${item.time ? ' · ' + timeLabel(item.time) : ''}`;
  };

  // The Monday-based (or other) start of the week that holds `key`.
  function weekStart(key, first = 1) { const d = parseKey(key); return addDays(key, -((d.getDay() - first + 7) % 7)); }

  // 6 rows of 7 day keys that cover a month, for the calendar grid.
  function monthGrid(year, month, first = 1) {
    const start = weekStart(dayKey(new Date(year, month, 1)), first);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }

  return { MIN, HOUR, DAY, pad, dayKey, isKey, isTime, parseKey, addDays, daysBetween, todayKey, startOfDay, dueMs, atMs, span, rel, dayLabel, timeLabel, whenLabel, weekStart, monthGrid };
});
