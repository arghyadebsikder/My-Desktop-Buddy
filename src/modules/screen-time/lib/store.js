'use strict';
// Screen time history, kept in its own file (%APPDATA%\My Desktop Buddy\screen-time.json).
//
//   days: { 'YYYY-MM-DD': { t, h[24], a{exe: sec}, s, m, f, l } }
//     t  seconds of screen time in the day
//     h  seconds per hour of the day (index 0 = the first hour after the day starts)
//     a  seconds per app (the exe name, lower case)
//     s  how many sessions (stretches without a break) began that day
//     m  longest session, in seconds
//     f / l  first and last time the PC was in use that day (ms)
//   apps: { exe: { name, path } }   what to call an app, and where its icon comes from
//
// A "day" starts at the hour chosen in Settings (midnight by default), so a night owl's 1 AM
// still belongs to the evening before.

const fs = require('fs');
const path = require('path');

const DAY = 86400_000;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const round1 = (n) => Math.round(n * 10) / 10;
const emptyDay = () => ({ t: 0, h: new Array(24).fill(0), a: {}, s: 0, m: 0, f: 0, l: 0 });

// The "day" a moment belongs to, as a key, plus the hour slot inside that day.
const slotOf = (ts, startHour = 0) => {
  const d = new Date(ts - startHour * 3600_000);
  return { key: dayKey(d), hour: d.getHours() };
};

function startOfWeek(d, weekStart) {
  const first = { sun: 0, mon: 1, sat: 6 }[weekStart] ?? 1;
  const back = (d.getDay() - first + 7) % 7;
  return addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -back);
}

class ScreenStore {
  constructor(dir) {
    this.file = path.join(dir, 'screen-time.json');
    this.data = { version: 1, created: Date.now(), days: {}, apps: {} };
    this.dirty = false;
    this.load();
  }

  load() {
    for (const f of [this.file, this.file + '.bak']) {
      try {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (d && d.days) {
          this.data = { version: 1, created: Date.now(), apps: {}, ...d };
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
    } catch (e) { console.error('[screen-time] save failed', e); }
  }

  // The record for a day, created when it is first written to.
  day(key, create = false) {
    let d = this.data.days[key];
    if (!d && create) { d = this.data.days[key] = emptyDay(); }
    if (d && (!d.h || d.h.length !== 24)) { d.h = (d.h || []).concat(new Array(24).fill(0)).slice(0, 24); }
    if (d && !d.a) d.a = {};
    return d || null;
  }

  setApp(exe, meta) {
    const cur = this.data.apps[exe];
    if (!cur || cur.name !== meta.name || (meta.path && cur.path !== meta.path)) {
      this.data.apps[exe] = { name: meta.name, path: meta.path || (cur && cur.path) || '' };
      this.dirty = true;
    }
  }

  appName(exe) {
    if (exe === '_other') return 'Other apps';
    const a = this.data.apps[exe];
    return a ? a.name : exe;
  }

  // Adds `sec` seconds of use, ending at time `ts`, to the day, the hour and the app.
  add(ts, sec, exe, startHour = 0) {
    if (!(sec > 0)) return null;
    const { key, hour } = slotOf(ts, startHour);
    const d = this.day(key, true);
    d.t = round1(d.t + sec);
    d.h[hour] = round1(d.h[hour] + sec);
    if (exe) d.a[exe] = round1((d.a[exe] || 0) + sec);
    const startedAt = ts - sec * 1000;
    if (!d.f || startedAt < d.f) d.f = Math.round(startedAt);
    d.l = Math.max(d.l || 0, ts);
    this.dirty = true;
    return d;
  }

  noteSession(key, started, longestSec) {
    const d = this.day(key, true);
    if (started) d.s = (d.s || 0) + 1;
    if (longestSec > (d.m || 0)) d.m = Math.round(longestSec);
    this.dirty = true;
  }

  // ---- queries ----

  total(key) { const d = this.data.days[key]; return d ? d.t : 0; }

  // Seconds used yesterday up to the same time of day, to compare "so far" fairly.
  yesterdaySoFar(ts, startHour = 0) {
    const { key, hour } = slotOf(ts, startHour);
    const y = this.day(dayKey(addDays(parseDay(key), -1)));
    if (!y) return null;
    const d = new Date(ts - startHour * 3600_000);
    const frac = (d.getMinutes() * 60 + d.getSeconds()) / 3600;
    let s = 0;
    for (let i = 0; i < hour; i++) s += y.h[i] || 0;
    s += (y.h[hour] || 0) * frac;
    return s;
  }

  // Average of the previous `n` days that have data (today is not included).
  recentAverage(todayKey, n = 7) {
    let sum = 0, cnt = 0;
    for (let i = 1; i <= n; i++) {
      const d = this.data.days[dayKey(addDays(parseDay(todayKey), -i))];
      if (d && d.t >= 60) { sum += d.t; cnt++; }
    }
    return cnt ? { avg: sum / cnt, days: cnt } : null;
  }

  // Days in a row, ending yesterday, that stayed within the limit.
  streakUnder(todayKey, limitSec) {
    if (!(limitSec > 0)) return 0;
    let n = 0;
    for (let i = 1; i < 400; i++) {
      const d = this.data.days[dayKey(addDays(parseDay(todayKey), -i))];
      if (!d || d.t < 60 || d.t > limitSec) break;
      n++;
    }
    return n;
  }

  weekTotal(todayKey, weekStart, weeksBack = 0) {
    const start = addDays(startOfWeek(parseDay(todayKey), weekStart), -7 * weeksBack);
    let s = 0;
    for (let i = 0; i < 7; i++) { const d = this.data.days[dayKey(addDays(start, i))]; if (d) s += d.t; }
    return s;
  }

  // What the popup draws. view: 'day' | 'week' | 'month' | 'year'.
  series(view, anchorTs, o = {}) {
    const startHour = o.startHour || 0;
    const weekStart = o.weekStart || 'mon';
    const { key: todayKey } = slotOf(o.now || Date.now(), startHour);
    const anchor = parseDay(slotOf(anchorTs || Date.now(), startHour).key);
    const out = { view, todayKey, startHour, weekStart, bars: [], total: 0, daysWithData: 0 };

    if (view === 'day') {
      const key = dayKey(anchor);
      const d = this.day(key) || emptyDay();
      Object.assign(out, {
        key, t: anchor.getTime(), isToday: key === todayKey, future: key > todayKey,
        rec: { t: d.t, h: d.h.slice(), s: d.s || 0, m: d.m || 0, f: d.f || 0, l: d.l || 0 },
        total: d.t, daysWithData: d.t >= 60 ? 1 : 0,
        apps: this.topApps([d]),
        earliest: this.earliestKey(),
      });
      return out;
    }

    const days = [];
    if (view === 'week') {
      const start = startOfWeek(anchor, weekStart);
      for (let i = 0; i < 7; i++) days.push(addDays(start, i));
      out.start = start.getTime(); out.end = addDays(start, 6).getTime();
    } else if (view === 'month') {
      const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const n = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
      for (let i = 0; i < n; i++) days.push(addDays(first, i));
      out.start = first.getTime(); out.end = days[n - 1].getTime();
    }

    const recs = [];
    if (view === 'year') {
      const y = anchor.getFullYear();
      for (let m = 0; m < 12; m++) {
        let secs = 0, cnt = 0;
        const n = new Date(y, m + 1, 0).getDate();
        for (let i = 1; i <= n; i++) {
          const k = dayKey(new Date(y, m, i));
          const d = this.data.days[k];
          if (d) { secs += d.t; if (d.t >= 60) cnt++; recs.push(d); }
        }
        const first = new Date(y, m, 1);
        out.bars.push({
          key: dayKey(first), t: first.getTime(), secs, days: cnt, avg: cnt ? secs / cnt : 0,
          future: dayKey(first) > todayKey, today: todayKey.startsWith(`${y}-${pad(m + 1)}`),
        });
      }
      out.start = new Date(y, 0, 1).getTime(); out.end = new Date(y, 11, 31).getTime();
      out.total = out.bars.reduce((a, b) => a + b.secs, 0);
      out.daysWithData = out.bars.reduce((a, b) => a + b.days, 0);
    } else {
      for (const dd of days) {
        const k = dayKey(dd);
        const d = this.data.days[k];
        if (d) recs.push(d);
        out.bars.push({ key: k, t: dd.getTime(), secs: d ? d.t : 0, sessions: d ? d.s || 0 : 0, future: k > todayKey, today: k === todayKey });
      }
      out.total = out.bars.reduce((a, b) => a + b.secs, 0);
      out.daysWithData = out.bars.filter((b) => b.secs >= 60).length;
    }

    out.avgPerDay = out.daysWithData ? out.total / out.daysWithData : 0;
    // Busiest and quietest tracked days (today is still going, so it only counts for "busiest").
    const tracked = view === 'year' ? [] : out.bars.filter((b) => b.secs >= 60);
    if (view === 'year') {
      const m = out.bars.filter((b) => b.days > 0);
      if (m.length) { out.high = m.reduce((a, b) => (b.avg > a.avg ? b : a)); out.low = m.reduce((a, b) => (b.avg < a.avg ? b : a)); }
    } else if (tracked.length) {
      out.high = tracked.reduce((a, b) => (b.secs > a.secs ? b : a));
      const done = tracked.filter((b) => !b.today);
      if (done.length) out.low = done.reduce((a, b) => (b.secs < a.secs ? b : a));
    }
    out.apps = this.topApps(recs);
    out.earliest = this.earliestKey();
    return out;
  }

  earliestKey() {
    let min = null;
    for (const k of Object.keys(this.data.days)) if (!min || k < min) min = k;
    return min;
  }

  topApps(recs, limit = 8) {
    const sum = {};
    let total = 0;
    for (const d of recs) for (const [exe, s] of Object.entries(d.a || {})) { sum[exe] = (sum[exe] || 0) + s; total += s; }
    const all = Object.entries(sum).sort((a, b) => b[1] - a[1]);
    const top = all.slice(0, limit).map(([exe, secs]) => ({ exe, name: this.appName(exe), secs }));
    const rest = all.slice(limit).reduce((a, [, s]) => a + s, 0);
    return { list: top, restSecs: rest, restCount: Math.max(0, all.length - limit), total };
  }

  // Busiest hour of a day record: { hour, secs } or null.
  static busiestHour(rec) {
    let best = -1, secs = 0;
    rec.h.forEach((v, i) => { if (v > secs) { secs = v; best = i; } });
    return best < 0 ? null : { hour: best, secs };
  }

  // Past days: fold app entries under a minute into "Other apps" and drop what is past retention.
  prune(years, todayKey) {
    const cutoff = dayKey(addDays(parseDay(todayKey), -Math.round(365.25 * Math.max(1, years))));
    let changed = false;
    for (const k of Object.keys(this.data.days)) {
      if (k < cutoff) { delete this.data.days[k]; changed = true; continue; }
      if (k === todayKey) continue;
      const a = this.data.days[k].a || {};
      let other = a._other || 0, folded = false;
      for (const [exe, s] of Object.entries(a)) if (exe !== '_other' && s < 60) { other += s; delete a[exe]; folded = true; }
      if (folded) { a._other = round1(other); changed = true; }
    }
    // Forget names of apps that no day mentions any more.
    const used = new Set();
    for (const d of Object.values(this.data.days)) for (const e of Object.keys(d.a || {})) used.add(e);
    for (const e of Object.keys(this.data.apps)) if (!used.has(e)) { delete this.data.apps[e]; changed = true; }
    if (changed) this.dirty = true;
  }

  clear() {
    this.data = { version: 1, created: Date.now(), days: {}, apps: {} };
    this.dirty = true;
    this.flush();
  }

  toCsv() {
    const fmtT = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
    const rows = ['Date,Screen time (h:mm),Seconds,Sessions,Longest session (min),First active,Last active,Most used app'];
    for (const k of Object.keys(this.data.days).sort()) {
      const d = this.data.days[k];
      const top = Object.entries(d.a || {}).sort((a, b) => b[1] - a[1])[0];
      const h = Math.floor(d.t / 3600), m = Math.floor((d.t % 3600) / 60);
      const name = top ? `"${this.appName(top[0]).replace(/"/g, '""')}"` : '';
      rows.push([k, `${h}:${pad(m)}`, Math.round(d.t), d.s || 0, Math.round((d.m || 0) / 60), fmtT(d.f), fmtT(d.l), name].join(','));
    }
    return rows.join('\r\n') + '\r\n';
  }
}

module.exports = { ScreenStore, dayKey, parseDay, addDays, slotOf, startOfWeek };
