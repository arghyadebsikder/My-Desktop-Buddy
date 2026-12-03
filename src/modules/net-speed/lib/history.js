'use strict';
// Data usage history, kept per adapter in its own file (%APPDATA%\My Desktop Buddy\net-usage.json).
//
//   days:  { 'YYYY-MM-DD':    { <adapterId>: [rx, tx] } }   kept for up to 10 years
//   hours: { 'YYYY-MM-DD HH': { <adapterId>: [rx, tx] } }   kept for 8 days (for the "Day" chart)
//   adapters: { <adapterId>: { name, desc, kind, hw, firstSeen, lastSeen } }
//
// Byte totals for "Automatic" add up the adapters marked hw (physical), so a VPN
// riding on top of Wi-Fi is not counted twice.

const fs = require('fs');
const path = require('path');

const HOUR_DAYS = 8;
const DAY = 86400_000;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hourKey = (d) => `${dayKey(d)} ${pad(d.getHours())}`;
const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

class UsageHistory {
  constructor(dir) {
    this.file = path.join(dir, 'net-usage.json');
    this.data = { version: 1, created: Date.now(), adapters: {}, days: {}, hours: {} };
    this.dirty = false;
    this.load();
  }

  load() {
    for (const f of [this.file, this.file + '.bak']) {
      try {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (d && d.days) {
          this.data = { version: 1, adapters: {}, days: {}, hours: {}, ...d };
          if (f === this.file) this.backup();
          return;
        }
      } catch { /* try the next one */ }
    }
  }

  backup() {
    try {
      const bak = this.file + '.bak';
      let old = 0;
      try { old = fs.statSync(bak).mtimeMs; } catch { /* none yet */ }
      if (Date.now() - old > DAY) fs.copyFileSync(this.file, bak);
    } catch { /* ignore */ }
  }

  flush() {
    if (!this.dirty) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
      this.dirty = false;
    } catch (e) { console.error('[net-speed] history save failed', e); }
  }

  noteAdapter(row, now = Date.now()) {
    const a = this.data.adapters[row.id];
    if (!a) {
      this.data.adapters[row.id] = { name: row.name, desc: row.desc, kind: row.kind, hw: !!row.hw, firstSeen: now, lastSeen: now };
      this.dirty = true;
    } else if (a.name !== row.name || a.hw !== !!row.hw || now - a.lastSeen > 3600_000) {
      Object.assign(a, { name: row.name, desc: row.desc, kind: row.kind, hw: !!row.hw, lastSeen: now });
      this.dirty = true;
    }
  }

  add(id, rx, tx, now = Date.now()) {
    if (!(rx > 0 || tx > 0)) return;
    const d = new Date(now);
    for (const [bucket, key] of [[this.data.days, dayKey(d)], [this.data.hours, hourKey(d)]]) {
      const b = bucket[key] || (bucket[key] = {});
      const v = b[id] || (b[id] = [0, 0]);
      v[0] += rx; v[1] += tx;
    }
    this.dirty = true;
  }

  prune(retentionYears = 10, now = Date.now()) {
    const cutDay = dayKey(addDays(new Date(now), -Math.round(retentionYears * 365.25)));
    for (const k of Object.keys(this.data.days)) if (k < cutDay) { delete this.data.days[k]; this.dirty = true; }
    const cutHour = hourKey(addDays(new Date(now), -HOUR_DAYS));
    for (const k of Object.keys(this.data.hours)) if (k < cutHour) { delete this.data.hours[k]; this.dirty = true; }
  }

  clear() {
    this.data = { version: 1, created: Date.now(), adapters: this.data.adapters, days: {}, hours: {} };
    this.dirty = true;
    this.flush();
  }

  // Which adapter ids a selection covers: 'auto', 'all' or a specific id.
  matcher(sel) {
    const ads = this.data.adapters;
    if (sel === 'all') return () => true;
    if (sel === 'auto' || !sel) return (id) => !ads[id] || ads[id].hw;
    return (id) => id === sel;
  }

  sumBucket(b, match) {
    let rx = 0, tx = 0;
    if (b) for (const [id, v] of Object.entries(b)) if (match(id)) { rx += v[0]; tx += v[1]; }
    return { rx, tx };
  }

  day(key, sel) { return this.sumBucket(this.data.days[key], this.matcher(sel)); }

  // Inclusive date range, Date objects.
  range(from, to, sel) {
    const match = this.matcher(sel);
    const a = dayKey(from), b = dayKey(to);
    let rx = 0, tx = 0;
    for (const [k, bucket] of Object.entries(this.data.days)) {
      if (k < a || k > b) continue;
      const s = this.sumBucket(bucket, match);
      rx += s.rx; tx += s.tx;
    }
    return { rx, tx };
  }

  firstDay() {
    const keys = Object.keys(this.data.days).sort();
    return keys.length ? parseDay(keys[0]) : null;
  }

  // Chart series. view: 'day' | 'month' | 'year' | 'years'. anchor: a timestamp inside the period.
  series(view, anchor, sel, opts = {}) {
    const match = this.matcher(sel);
    const at = new Date(anchor || Date.now());
    const now = new Date();
    const bars = [];
    if (view === 'day') {
      const day = startOfDay(at);
      for (let h = 0; h < 24; h++) {
        const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h);
        const s = this.sumBucket(this.data.hours[hourKey(t)], match);
        bars.push({ t: t.getTime(), label: String(h), ...s, future: t > now });
      }
      const hasHourly = Date.now() - day.getTime() < HOUR_DAYS * DAY;
      return { view, start: day.getTime(), bars, hourly: hasHourly, total: this.day(dayKey(day), sel) };
    }
    if (view === 'month') {
      const y = at.getFullYear(), m = at.getMonth();
      const n = new Date(y, m + 1, 0).getDate();
      for (let d = 1; d <= n; d++) {
        const t = new Date(y, m, d);
        bars.push({ t: t.getTime(), label: String(d), ...this.sumBucket(this.data.days[dayKey(t)], match), future: t > now });
      }
      return { view, start: new Date(y, m, 1).getTime(), bars, total: sum(bars) };
    }
    if (view === 'year') {
      const y = at.getFullYear();
      for (let m = 0; m < 12; m++) {
        const from = new Date(y, m, 1), to = new Date(y, m + 1, 0);
        bars.push({ t: from.getTime(), label: from.toLocaleDateString([], { month: 'short' }), ...this.range(from, to, sel), future: from > now });
      }
      return { view, start: new Date(y, 0, 1).getTime(), bars, total: sum(bars) };
    }
    // years: the last 10 calendar years ending with the anchor year
    const endY = at.getFullYear();
    const years = opts.years || 10;
    for (let y = endY - years + 1; y <= endY; y++) {
      const from = new Date(y, 0, 1), to = new Date(y, 11, 31);
      bars.push({ t: from.getTime(), label: String(y), ...this.range(from, to, sel), future: from > now });
    }
    return { view: 'years', start: new Date(endY - years + 1, 0, 1).getTime(), bars, total: sum(bars) };
  }

  busiestDay(sel, sinceDays = 0) {
    const match = this.matcher(sel);
    const cut = sinceDays ? dayKey(addDays(new Date(), -sinceDays)) : '';
    let best = null;
    for (const [k, b] of Object.entries(this.data.days)) {
      if (k < cut) continue;
      const s = this.sumBucket(b, match);
      if (!best || s.rx + s.tx > best.rx + best.tx) best = { day: parseDay(k).getTime(), ...s };
    }
    return best && best.rx + best.tx > 0 ? best : null;
  }

  toCsv() {
    const used = new Set();
    for (const b of Object.values(this.data.days)) for (const id of Object.keys(b)) used.add(id);
    const ids = [...used];
    const names = ids.map((id) => ((this.data.adapters[id] && this.data.adapters[id].name) || id).replace(/"/g, "'"));
    const head = ['Date', '"Download bytes (Automatic)"', '"Upload bytes (Automatic)"',
      ...names.flatMap((n) => [`"${n} download bytes"`, `"${n} upload bytes"`])];
    const lines = [head.join(',')];
    for (const k of Object.keys(this.data.days).sort()) {
      const b = this.data.days[k];
      const auto = this.sumBucket(b, this.matcher('auto'));
      lines.push([k, auto.rx, auto.tx, ...ids.flatMap((id) => (b[id] ? [b[id][0], b[id][1]] : [0, 0]))].join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }
}

function sum(bars) {
  return bars.reduce((a, b) => ({ rx: a.rx + b.rx, tx: a.tx + b.tx }), { rx: 0, tx: 0 });
}

module.exports = { UsageHistory, dayKey, hourKey, parseDay, addDays, startOfDay };
