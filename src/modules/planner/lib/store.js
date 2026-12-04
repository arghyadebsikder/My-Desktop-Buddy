'use strict';
// The planner's data (%APPDATA%\My Desktop Buddy\planner.json), saved through core/safeio so it survives
// crashes, shutdowns and updates. Nothing is ever deleted behind your back: "delete" moves an item to the
// trash, finished items stay in the file, and only "Delete forever" removes anything.
//
// item = {
//   id, title, notes, kind, date: 'YYYY-MM-DD'|null, time: 'HH:MM'|null (null = all day), durationMin,
//   priority 0..3, tags[], subtasks[{id,title,done}], repeat (see recur.js), reminders[] (see reminders.js),
//   done, doneAt, completions[ms], fired{reminderId: fireAtMs}, snoozes{reminderId: untilMs},
//   created, updated, deleted (ms, when it is in the trash)
// }

const path = require('path');
const safeio = require('../../../core/safeio');
const D = require('./dates');
const R = require('./recur');
const Rm = require('./reminders');

const KINDS = ['task', 'quiz', 'exam', 'presentation', 'assignment', 'project', 'meeting', 'event', 'other'];
const VALID = (d) => d && typeof d === 'object' && d.items && typeof d.items === 'object';
const str = (v, max) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').slice(0, max);
const clone = (o) => JSON.parse(JSON.stringify(o));

function normalize(raw, prev, now) {
  raw = raw || {};
  prev = prev || null;
  const it = {};
  it.id = prev ? prev.id : (typeof raw.id === 'string' && /^[\w-]{3,60}$/.test(raw.id) ? raw.id : Rm.uid('i'));
  it.title = str(raw.title, 300).trim() || 'Untitled';
  it.notes = str(raw.notes, 8000);
  it.kind = KINDS.includes(raw.kind) ? raw.kind : 'task';
  it.date = D.isKey(raw.date) ? raw.date : null;
  it.time = it.date && D.isTime(raw.time) ? raw.time : null;
  it.durationMin = it.time ? Math.min(1440, Math.max(0, Math.round(Number(raw.durationMin)) || 0)) : 0;
  it.priority = Math.min(3, Math.max(0, Math.round(Number(raw.priority)) || 0));
  it.tags = [...new Set((Array.isArray(raw.tags) ? raw.tags : []).map((t) => str(t, 30).trim().toLowerCase().replace(/^#/, '')).filter(Boolean))].slice(0, 12);
  it.subtasks = (Array.isArray(raw.subtasks) ? raw.subtasks : []).slice(0, 100).map((s) => ({
    id: typeof s.id === 'string' && s.id ? s.id.slice(0, 40) : Rm.uid('s'), title: str(s.title, 200).trim(), done: !!s.done,
  })).filter((s) => s.title);
  it.repeat = it.date ? R.clean(raw.repeat) : null;
  it.reminders = Rm.cleanList(raw.reminders);
  // bookkeeping the page never edits
  it.done = prev ? !!prev.done : false;
  it.doneAt = prev ? prev.doneAt || null : null;
  it.completions = prev && Array.isArray(prev.completions) ? prev.completions.slice() : [];
  it.created = prev ? prev.created : (Number(raw.created) || now);
  it.updated = now;
  if (prev && prev.deleted) it.deleted = prev.deleted;
  // timing bookkeeping: forget what belongs to reminders that no longer exist; a reminder whose moment has
  // already passed when you save is treated as past (so adding "1 day before" to a quiz tomorrow morning does not fire at once)
  const ids = new Set(it.reminders.map((r) => r.id));
  it.fired = {}; it.snoozes = {};
  for (const r of it.reminders) {
    const at = Rm.fireAt(it, r);
    const was = prev && prev.fired ? prev.fired[r.id] : undefined;
    if (was !== undefined && was === at) it.fired[r.id] = was;
    else if (at != null && at <= now) it.fired[r.id] = at;
    if (prev && prev.snoozes && prev.snoozes[r.id] && ids.has(r.id)) it.snoozes[r.id] = prev.snoozes[r.id];
  }
  return it;
}

class PlannerStore {
  constructor(dir) {
    this.file = path.join(dir, 'planner.json');
    this.data = { version: 1, created: Date.now(), items: {} };
    this.dirty = false;
    this.timer = null;
    this.load();
  }

  load() {
    const r = safeio.readJson(this.file, { validate: VALID });
    if (r.data) {
      this.data = { version: 1, created: Date.now(), ...r.data };
      if (r.recovered) { this.dirty = true; this.flush(); }
    }
  }

  touch() {
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 400);
    if (this.timer.unref) this.timer.unref();
  }

  flush() {
    clearTimeout(this.timer); this.timer = null;
    if (!this.dirty) return;
    try { safeio.writeJson(this.file, JSON.stringify(this.data), { validate: VALID }); this.dirty = false; }
    catch (e) { console.error('[planner] save failed', e); this.timer = setTimeout(() => this.flush(), 5000); }
  }

  all(includeTrash = false) { return Object.values(this.data.items).filter((i) => includeTrash || !i.deleted); }
  trash() { return Object.values(this.data.items).filter((i) => i.deleted); }
  get(id) { return this.data.items[id] || null; }

  upsert(raw, now = Date.now()) {
    const prev = raw && raw.id ? this.data.items[raw.id] : null;
    const it = normalize(raw, prev, now);
    this.data.items[it.id] = it;
    this.touch();
    return it;
  }

  // Replaces an item exactly as it was (used by undo).
  restoreSnapshot(snap) { if (!snap || !snap.id) return null; this.data.items[snap.id] = clone(snap); this.touch(); return this.data.items[snap.id]; }

  // Marks an item done or open. A repeating item jumps to its next date instead and starts over.
  setDone(id, done, now = Date.now()) {
    const it = this.data.items[id];
    if (!it) return null;
    const before = clone(it);
    let advanced = false;
    if (done && !it.done) {
      it.completions.push(now);
      const nextDate = it.repeat && it.date ? R.nextFrom(it.repeat, it.date, D.todayKey(now)) : null;
      if (nextDate) {
        it.date = nextDate; advanced = true;
        it.subtasks = it.subtasks.map((s) => ({ ...s, done: false }));
        it.fired = {}; it.snoozes = {};
        for (const r of it.reminders) { const at = Rm.fireAt(it, r); if (at != null && at <= now) it.fired[r.id] = at; }
      } else { it.done = true; it.doneAt = now; }
    } else if (!done && it.done) {
      it.done = false; it.doneAt = null; it.completions.pop();
    }
    it.updated = now;
    this.touch();
    return { item: it, before, advanced };
  }

  toggleSubtask(id, subId, done, now = Date.now()) {
    const it = this.data.items[id];
    if (!it) return null;
    const s = it.subtasks.find((x) => x.id === subId);
    if (s) { s.done = !!done; it.updated = now; this.touch(); }
    return it;
  }

  // A reminder went off: remember its moment so it does not go off again. Returns false when it is already known.
  markFired(id, remId, at) {
    const it = this.data.items[id];
    if (!it) return false;
    if (it.snoozes && it.snoozes[remId]) delete it.snoozes[remId];
    it.fired = it.fired || {};
    it.fired[remId] = at;
    this.touch();
    return true;
  }

  snooze(id, remId, until) {
    const it = this.data.items[id];
    if (!it || !it.reminders.some((r) => r.id === remId)) return null;
    it.snoozes = it.snoozes || {};
    it.snoozes[remId] = Math.round(until);
    this.touch();
    return it;
  }

  trashItem(id, now = Date.now()) { const it = this.data.items[id]; if (!it) return null; it.deleted = now; this.touch(); return it; }
  restoreItem(id) { const it = this.data.items[id]; if (!it) return null; delete it.deleted; this.touch(); return it; }
  deleteForever(ids) { let n = 0; for (const id of ids) if (this.data.items[id] && this.data.items[id].deleted) { delete this.data.items[id]; n++; } if (n) this.touch(); return n; }
  deleteDone(now = Date.now()) { let n = 0; for (const it of this.all()) if (it.done && !it.repeat) { it.deleted = now; n++; } if (n) this.touch(); return n; }

  clear() {
    this.data = { version: 1, created: Date.now(), items: {} };
    this.dirty = true;
    this.flush();
    safeio.purgeBackups(this.file);
  }

  // ---------------------------------------------------------------- export
  toCsv() {
    const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const rows = [['Title', 'Type', 'Date', 'Time', 'Priority', 'Done', 'Repeat', 'Tags', 'Reminders', 'Notes'].map(q).join(',')];
    for (const it of this.all().sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999')) || String(a.time || '').localeCompare(String(b.time || '')))) {
      rows.push([it.title, it.kind, it.date || '', it.time || '', ['', 'Low', 'Medium', 'High'][it.priority], it.done ? 'yes' : 'no', it.repeat ? R.describe(it.repeat) : '', it.tags.join(' '),
        it.reminders.map((r) => `${Rm.describe(r)} (${Rm.styleLabel(r.style)})`).join('; '), it.notes].map(q).join(','));
    }
    return rows.join('\r\n') + '\r\n';
  }

  toIcs(now = Date.now()) {
    const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const fold = (line) => { const out = []; let l = line; while (l.length > 74) { out.push(l.slice(0, 74)); l = ' ' + l.slice(74); } out.push(l); return out.join('\r\n'); };
    const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const local = (key, hhmm) => key.replace(/-/g, '') + 'T' + (hhmm || '00:00').replace(':', '') + '00';
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My Desktop Buddy//Planner//EN', 'CALSCALE:GREGORIAN'];
    for (const it of this.all()) {
      if (!it.date) continue;
      L.push('BEGIN:VEVENT', `UID:${it.id}@my-desktop-buddy`, `DTSTAMP:${stamp(now)}`);
      L.push(fold(`SUMMARY:${esc((it.done ? '✓ ' : '') + (it.kind !== 'task' && it.kind !== 'event' && it.kind !== 'other' ? `[${it.kind[0].toUpperCase() + it.kind.slice(1)}] ` : '') + it.title)}`));
      let desc = it.notes || '';
      if (it.subtasks.length) desc += `${desc ? '\n\n' : ''}${it.subtasks.map((s) => `${s.done ? '[x]' : '[ ]'} ${s.title}`).join('\n')}`;
      if (desc) L.push(fold(`DESCRIPTION:${esc(desc)}`));
      if (it.tags.length) L.push(fold(`CATEGORIES:${it.tags.map(esc).join(',')}`));
      let startMs;
      if (it.time) {
        startMs = D.dueMs(it);
        const end = new Date(startMs + (it.durationMin || 30) * D.MIN);
        L.push(`DTSTART:${local(it.date, it.time)}`, `DTEND:${local(D.dayKey(end), `${D.pad(end.getHours())}:${D.pad(end.getMinutes())}`)}`);
      } else {
        startMs = D.atMs(it.date, '00:00');
        L.push(`DTSTART;VALUE=DATE:${it.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${D.addDays(it.date, 1).replace(/-/g, '')}`);
      }
      if (it.repeat) {
        const r = it.repeat;
        const parts = [`FREQ=${r.freq.toUpperCase()}`, `INTERVAL=${r.every}`];
        if (r.freq === 'weekly' && r.days && r.days.length) parts.push(`BYDAY=${r.days.map((d) => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][d]).join(',')}`);
        if (r.until) parts.push(`UNTIL=${r.until.replace(/-/g, '')}`);
        L.push(`RRULE:${parts.join(';')}`);
      }
      if (it.priority) L.push(`PRIORITY:${[0, 9, 5, 1][it.priority]}`);
      for (const r of it.reminders) {
        const at = Rm.fireAt(it, r);
        if (at == null) continue;
        L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(it.title)}`);
        if (r.type === 'absolute') L.push(`TRIGGER;VALUE=DATE-TIME:${stamp(at)}`);
        else { const mins = Math.round((startMs - at) / D.MIN); L.push(`TRIGGER:${mins >= 0 ? '-' : ''}PT${Math.abs(mins)}M`); }
        L.push('END:VALARM');
      }
      L.push('END:VEVENT');
    }
    L.push('END:VCALENDAR');
    return L.join('\r\n') + '\r\n';
  }
}

module.exports = { PlannerStore, normalize, KINDS, clone };
