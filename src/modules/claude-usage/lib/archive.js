'use strict';
// Long-term memory for the Claude limit history.
//
// The live history in state.json only holds the last 8 days of samples (one per minute), because the
// charts and the burn-rate projection only need that. Instead of throwing older samples away they are
// rolled up into one record per hour (highest 5-hour % and weekly % seen that hour) and kept forever in
// %APPDATA%\My Desktop Buddy\claude-usage-history.json.

const path = require('path');
const safeio = require('../../../core/safeio');

const FILE = 'claude-usage-history.json';
const VALID = (d) => d && typeof d === 'object' && d.hours && typeof d.hours === 'object';
const pad = (n) => String(n).padStart(2, '0');
const hourKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}`; };

/** Adds samples ({ t, five, week }) to the archive. Throws when the file cannot be saved. */
function append(dir, samples) {
  if (!samples || !samples.length) return 0;
  const file = path.join(dir, FILE);
  const r = safeio.readJson(file, { validate: VALID });
  const data = r.data || { version: 1, hours: {} };
  for (const s of samples) {
    const k = hourKey(s.t);
    const h = data.hours[k] || (data.hours[k] = { t: s.t, five: null, week: null, n: 0 });
    if (s.five != null && (h.five == null || s.five > h.five)) h.five = s.five;
    if (s.week != null && (h.week == null || s.week > h.week)) h.week = s.week;
    h.n++;
  }
  safeio.writeJson(file, JSON.stringify(data), { validate: VALID });
  return samples.length;
}

module.exports = { append, FILE, hourKey };
