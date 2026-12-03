'use strict';
// Turns "what is the PC doing right now" into counted seconds, sessions, breaks and reminders.
// Pure logic (no Electron): the module feeds it one reading every couple of seconds, which also
// makes it easy to test with a fake clock.
//
// Counting rules
//   - Time counts only while you are using the PC: the last key press or mouse move was less than
//     "idle minutes" ago, the PC is not locked or asleep, and tracking is not paused.
//   - While a video or fullscreen app is on screen, time keeps counting without input (for up to
//     FULLSCREEN_IDLE_CAP, so a movie left paused overnight is not counted for hours).
//   - A "session" is a stretch of use without a break. Being away for the break length (5 minutes
//     by default) ends it, and the next use starts a new one.

const { slotOf, dayKey, addDays, parseDay } = require('./store');

const MAX_STEP = 10;                 // never count more than this for one reading
const GAP = 15;                      // a longer gap means the PC slept or the app was frozen
const FULLSCREEN_IDLE_CAP = 90 * 60; // seconds without input that a fullscreen video may last
const EYE_EVERY = 20 * 60;           // 20-20-20 rule: every 20 minutes ...
const EYE_RESET_AWAY = 120;          // ... unless you were away for 2 minutes

function parseList(s) {
  return String(s || '').split(/[,;\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean)
    .map((x) => (x.endsWith('.exe') ? x : x + '.exe'));
}

function minutesOf(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2])) : null;
}

class Tracker {
  constructor(store, getSettings, marks = {}) {
    this.store = store;
    this.getS = getSettings;
    this.marks = marks;         // persisted "already told you" notes: { limitWarn, limit, late }
    this.marksDirty = false;
    this.last = 0;
    this.sessionSec = 0;
    this.inSession = false;
    this.sessionKey = null;
    this.eyeSec = 0;
    this.nextBreak = null;
    this.awaySince = 0;
    this.lastBreakAt = 0;
    this.status = { state: 'active', away: 0 };
  }

  mark(name, value) { if (this.marks[name] !== value) { this.marks[name] = value; this.marksDirty = true; } }

  endSession(now, away) {
    if (!this.inSession && this.sessionSec === 0) return;
    this.inSession = false;
    this.sessionSec = 0;
    this.eyeSec = 0;
    this.nextBreak = null;
    this.lastBreakAt = now - away * 1000;
  }

  // inp: { idleSec, locked, suspended, paused, fullscreen, exe, name, path }
  // Returns { status, events }.
  step(now, inp) {
    const S = this.getS();
    const events = [];
    const dt = this.last ? (now - this.last) / 1000 : 0;
    this.last = now;
    const startHour = Number(S.dayStartHour) || 0;
    const slot = slotOf(now, startHour);

    const away0 = !!(inp.locked || inp.suspended);
    if (away0) { if (!this.awaySince) this.awaySince = now - Math.max(0, inp.idleSec) * 1000; } else this.awaySince = 0;
    const fsOk = !!(S.countFullscreen && inp.fullscreen && inp.idleSec < FULLSCREEN_IDLE_CAP);
    let away = away0 ? (now - this.awaySince) / 1000 : (fsOk ? 0 : Math.max(0, inp.idleSec));
    const slept = dt > GAP;
    if (slept) away = Math.max(away, dt);

    const breakSec = Math.max(1, Number(S.breakLengthMin) || 5) * 60;
    if (away >= breakSec) this.endSession(now, away);
    if (away >= EYE_RESET_AWAY) this.eyeSec = 0;

    const idleLimit = Math.max(30, (Number(S.idleMinutes) || 5) * 60);
    const ignored = inp.exe && parseList(S.ignoredApps).includes(String(inp.exe).toLowerCase());
    let state;
    if (inp.paused) state = 'paused';
    else if (inp.locked) state = 'locked';
    else if (inp.suspended || slept) state = 'asleep';
    else if (inp.idleSec >= idleLimit && !fsOk) state = 'idle';
    else if (ignored) state = 'ignored';
    else state = 'active';

    let counted = 0;
    if (state === 'active' && dt > 0) {
      counted = Math.min(dt, MAX_STEP);
      const exe = S.trackApps === false ? null : (inp.exe || null);
      if (exe && inp.name) this.store.setApp(exe, { name: inp.name, path: inp.path });
      const rec = this.store.add(now, counted, exe, startHour);
      if (!this.inSession) {
        this.inSession = true;
        this.sessionKey = slot.key;
        this.sessionSec = 0;
        this.store.noteSession(slot.key, true, 0);
        this.eyeSec = 0;
      }
      this.sessionSec += counted;
      this.eyeSec += counted;
      if (this.sessionSec > ((rec && rec.m) || 0)) this.store.noteSession(slot.key, false, this.sessionSec);
    }

    const today = this.store.total(slot.key);

    if (counted > 0) {
      // Break reminder.
      if (S.breakEnabled) {
        const first = Math.max(1, Number(S.breakEveryMin) || 60) * 60;
        if (this.nextBreak == null) this.nextBreak = first;
        if (this.sessionSec >= this.nextBreak) {
          events.push({ type: 'break', sessionSec: this.sessionSec });
          const again = Math.max(0, Number(S.breakRepeatMin) || 0) * 60;
          this.nextBreak = again > 0 ? this.sessionSec + again : Infinity;
        }
      }
      // 20-20-20 eye rest.
      if (S.eyeEnabled && this.eyeSec >= EYE_EVERY) { events.push({ type: 'eye' }); this.eyeSec = 0; }
      // Daily limit.
      if (S.limitEnabled && Number(S.limitHours) > 0) {
        const limit = Number(S.limitHours) * 3600;
        const warnAt = limit * Math.min(100, Math.max(10, Number(S.limitWarnPct) || 80)) / 100;
        if (today >= limit && this.marks.limit !== slot.key) {
          this.mark('limit', slot.key); this.mark('limitWarn', slot.key);
          events.push({ type: 'limit', todaySec: today, limitSec: limit });
        } else if (today >= warnAt && today < limit && this.marks.limitWarn !== slot.key) {
          this.mark('limitWarn', slot.key);
          events.push({ type: 'limitWarn', todaySec: today, limitSec: limit });
        }
      }
      // Still up late.
      if (S.lateEnabled && this.isLate(now, S.lateTime)) {
        const night = dayKey(new Date(now - 5 * 3600_000));
        if (this.marks.late !== night) { this.mark('late', night); events.push({ type: 'late', time: S.lateTime }); }
      }
    }

    this.status = {
      state, away, counted, todayKey: slot.key, todaySec: today,
      sessionSec: this.inSession ? this.sessionSec : 0,
      sinceBreak: this.inSession ? this.sessionSec : 0,
    };
    return { status: this.status, events };
  }

  // After the "late" time in the evening, or in the small hours of the night.
  isLate(now, hhmm) {
    const target = minutesOf(hhmm);
    if (target == null) return false;
    const d = new Date(now);
    const m = d.getHours() * 60 + d.getMinutes();
    return target >= 12 * 60 ? (m >= target || m < 5 * 60) : (m >= target && m < 6 * 60);
  }
}

module.exports = { Tracker, parseList, minutesOf, FULLSCREEN_IDLE_CAP };
