'use strict';
// node test/planner.test.js  (plain Node, no Electron)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const D = require('../src/modules/planner/lib/dates');
const R = require('../src/modules/planner/lib/recur');
const Rm = require('../src/modules/planner/lib/reminders');
const { parse } = require('../src/modules/planner/lib/parse');
const E = require('../src/modules/planner/lib/engine');
const { PlannerStore } = require('../src/modules/planner/lib/store');

let n = 0;
const t = (name, fn) => { try { fn(); n++; } catch (e) { console.error('FAIL', name, '\n', e.message); process.exitCode = 1; } };
const at = (key, hhmm = '12:00') => D.atMs(key, hhmm);

// A fixed "now": Wednesday 2026-12-02 10:00 local.
const NOW = new Date(2026, 11, 2, 10, 0).getTime();

t('dates', () => {
  assert.strictEqual(D.addDays('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(D.daysBetween('2026-03-01', '2026-04-01'), 31);
  assert.strictEqual(D.dueMs({ date: '2026-12-05', time: '15:30' }), new Date(2026, 11, 5, 15, 30).getTime());
  assert.strictEqual(D.dueMs({ date: '2026-12-05' }), new Date(2026, 11, 5, 23, 59).getTime());
  assert.strictEqual(D.dueMs({}), null);
  assert.strictEqual(D.weekStart('2026-12-02', 1), '2026-11-30');
  assert.strictEqual(D.monthGrid(2026, 11, 1).length, 42);
  assert.strictEqual(D.rel(NOW + 2 * D.HOUR + 5 * D.MIN, NOW), 'in 2h 5m');
  assert.strictEqual(D.rel(NOW - 3 * D.DAY, NOW), '3d overdue');
  assert.strictEqual(D.dayLabel('2026-12-03', NOW), 'Tomorrow');
});

t('recurrence', () => {
  assert.strictEqual(R.next({ freq: 'daily', every: 2 }, '2026-12-30'), '2027-01-01');
  assert.strictEqual(R.next({ freq: 'weekly', every: 1, days: [1, 4] }, '2026-12-02'), '2026-12-03'); // Wed -> Thu
  assert.strictEqual(R.next({ freq: 'weekly', every: 1, days: [1, 4] }, '2026-12-03'), '2026-12-07'); // Thu -> Mon
  assert.strictEqual(R.next({ freq: 'weekly', every: 2, days: [1] }, '2026-12-07'), '2026-12-21');
  assert.strictEqual(R.next({ freq: 'weekly', every: 1 }, '2026-12-02'), '2026-12-09');
  assert.strictEqual(R.next({ freq: 'monthly', every: 1, dom: 31 }, '2026-01-31'), '2026-02-28');
  assert.strictEqual(R.next({ freq: 'monthly', every: 1, dom: 31 }, '2026-02-28'), '2026-03-31');
  assert.strictEqual(R.next({ freq: 'yearly', every: 1 }, '2028-02-29'), '2029-02-28');
  assert.strictEqual(R.next({ freq: 'daily', every: 1, until: '2026-12-02' }, '2026-12-02'), null);
  assert.strictEqual(R.nextFrom({ freq: 'daily', every: 1 }, '2026-11-20', '2026-12-02'), '2026-12-02');
  assert.strictEqual(R.clean({ freq: 'nope' }), null);
});

t('reminder timing', () => {
  const item = { date: '2026-12-05', time: '15:00' };
  assert.strictEqual(Rm.fireAt(item, Rm.clean({ type: 'before', amount: 10, unit: 'min' })), at('2026-12-05', '14:50'));
  assert.strictEqual(Rm.fireAt(item, Rm.clean({ type: 'before', amount: 0 })), at('2026-12-05', '15:00'));
  assert.strictEqual(Rm.fireAt(item, Rm.clean({ type: 'before', amount: 2, unit: 'day' })), at('2026-12-03', '15:00'));
  assert.strictEqual(Rm.fireAt(item, Rm.clean({ type: 'onDay', days: 1, at: '09:00' })), at('2026-12-04', '09:00'));
  assert.strictEqual(Rm.fireAt(item, Rm.clean({ type: 'absolute', at: 12345 })), 12345);
  assert.strictEqual(Rm.fireAt({}, Rm.clean({ type: 'before', amount: 1, unit: 'hour' })), null);
  assert.strictEqual(Rm.describe(Rm.clean({ type: 'before', amount: 1, unit: 'hour' })), '1 hour before');
  assert.strictEqual(Rm.clean({ type: 'bogus' }), null);
  assert.ok(Rm.preset('standard', true).length === 3 && Rm.preset('none').length === 0);
  assert.ok(Rm.preset('thorough', false).every((r) => r.type === 'onDay'));
});

t('quick add', () => {
  let p = parse('Physics quiz friday 3pm !!', NOW);
  assert.deepStrictEqual([p.title, p.kind, p.date, p.time, p.priority], ['Physics quiz', 'quiz', '2026-12-04', '15:00', 2]);
  p = parse('Submit report in 3 days #uni #cs', NOW);
  assert.deepStrictEqual([p.title, p.date, p.time, p.tags.join()], ['Submit report', '2026-12-05', null, 'uni,cs']);
  p = parse('Gym every monday 6:30pm', NOW);
  assert.deepStrictEqual([p.title, p.repeat.freq, p.repeat.days.join(), p.time, p.date], ['Gym', 'weekly', '1', '18:30', '2026-12-07']);
  p = parse('call mom tomorrow at 9am', NOW);
  assert.deepStrictEqual([p.title, p.date, p.time], ['call mom', '2026-12-03', '09:00']);
  p = parse('presentation dec 12', NOW);
  assert.deepStrictEqual([p.kind, p.date, p.time], ['presentation', '2026-12-12', null]);
  p = parse('assignment 3 on 5 january 17:00', NOW);
  assert.deepStrictEqual([p.title, p.date, p.time], ['assignment 3', '2027-01-05', '17:00']);
  p = parse('stretch in 45 min', NOW);
  assert.deepStrictEqual([p.title, p.date, p.time], ['stretch', '2026-12-02', '10:45']);
  p = parse('lab 9am', NOW); // already past today -> tomorrow
  assert.deepStrictEqual([p.date, p.time], ['2026-12-03', '09:00']);
  p = parse('buy milk', NOW);
  assert.deepStrictEqual([p.title, p.date, p.kind], ['buy milk', null, null]);
  p = parse('exam next friday !high', NOW);
  assert.deepStrictEqual([p.date, p.priority, p.kind], ['2026-12-11', 3, 'exam']);
  p = parse('tomorrow', NOW);
  assert.strictEqual(p.title, 'tomorrow'); // never an empty title
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'planner-'));

t('store: arm, fire once, persist', () => {
  const dir = tmp();
  let s = new PlannerStore(dir);
  const it = s.upsert({ title: 'Quiz', kind: 'quiz', date: '2026-12-02', time: '11:00', reminders: [
    { type: 'before', amount: 1, unit: 'day', style: 'popup' },   // already past at save time: stays silent
    { type: 'before', amount: 30, unit: 'min', style: 'both' },    // 10:30, in the future
    { type: 'before', amount: 0, unit: 'min', style: 'popup' }] }, NOW);
  assert.strictEqual(Object.keys(it.fired).length, 1);
  assert.strictEqual(E.dueAlerts(s.all(), NOW).length, 0);
  let alerts = E.dueAlerts(s.all(), NOW + 31 * D.MIN);
  assert.strictEqual(alerts.length, 1);
  s.markFired(it.id, alerts[0].rem.id, alerts[0].at);
  assert.strictEqual(E.dueAlerts(s.all(), NOW + 31 * D.MIN).length, 0);
  alerts = E.dueAlerts(s.all(), NOW + 61 * D.MIN); // app was closed through the deadline: the missed one shows up once
  assert.strictEqual(alerts.length, 1);
  // snooze
  s.snooze(it.id, alerts[0].rem.id, NOW + 70 * D.MIN);
  assert.strictEqual(E.dueAlerts(s.all(), NOW + 65 * D.MIN).length, 0);
  assert.strictEqual(E.dueAlerts(s.all(), NOW + 71 * D.MIN).length, 1);
  // moving the deadline to tomorrow re-arms: "1 day before" is now today 11:00, and the snooze stays
  s.upsert({ ...s.get(it.id), date: '2026-12-03' }, NOW);
  assert.strictEqual(E.dueAlerts(s.all(), NOW + 30 * D.MIN).length, 0);
  assert.strictEqual(E.dueAlerts(s.all(), NOW + 61 * D.MIN).length, 1);
  s.flush();
  s = new PlannerStore(dir);
  assert.strictEqual(s.all().length, 1);
  assert.strictEqual(s.get(it.id).title, 'Quiz');
});

t('store: done, repeat, trash, undo', () => {
  const dir = tmp();
  const s = new PlannerStore(dir);
  const a = s.upsert({ title: 'One', date: '2026-12-02' }, NOW);
  let r = s.setDone(a.id, true, NOW);
  assert.ok(s.get(a.id).done && !r.advanced);
  s.setDone(a.id, false, NOW);
  assert.ok(!s.get(a.id).done && s.get(a.id).completions.length === 0);
  const b = s.upsert({ title: 'Gym', date: '2026-12-02', repeat: { freq: 'daily', every: 1 }, subtasks: [{ title: 'warm up', done: true }] }, NOW);
  r = s.setDone(b.id, true, NOW);
  assert.ok(r.advanced && s.get(b.id).date === '2026-12-03' && !s.get(b.id).done && !s.get(b.id).subtasks[0].done);
  s.restoreSnapshot(r.before);
  assert.strictEqual(s.get(b.id).date, '2026-12-02');
  s.trashItem(b.id, NOW);
  assert.strictEqual(s.all().length, 1);
  assert.strictEqual(s.trash().length, 1);
  assert.strictEqual(s.deleteForever([a.id]), 0); // not in the trash: refuses
  s.restoreItem(b.id);
  assert.strictEqual(s.all().length, 2);
  assert.ok(s.toCsv().includes('Gym'));
  const ics = s.toIcs(NOW);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR') && ics.includes('RRULE:FREQ=DAILY') && ics.trim().endsWith('END:VCALENDAR'));
});

t('summary and rings', () => {
  const s = new PlannerStore(tmp());
  s.upsert({ title: 'Late', date: '2026-12-01' }, NOW - 2 * D.DAY);
  s.upsert({ title: 'Soon', date: '2026-12-02', time: '10:30', created: NOW - 2 * D.DAY }, NOW - 2 * D.DAY);
  const x = s.upsert({ title: 'Done today', date: '2026-12-02' }, NOW);
  s.setDone(x.id, true, NOW);
  let sm = E.summary(s.all(), NOW);
  assert.strictEqual(sm.overdue, 1);
  assert.strictEqual(sm.ring.level, 'crit');
  assert.strictEqual(sm.next.title, 'Soon');
  assert.deepStrictEqual([sm.inner.done, sm.inner.total], [1, 3]);
  s.setDone(s.all().find((i) => i.title === 'Late').id, true, NOW);
  sm = E.summary(s.all(), NOW);
  assert.strictEqual(sm.overdue, 0);
  assert.strictEqual(sm.ring.level, 'crit'); // 30 minutes left
  assert.ok(sm.ring.pct > 90 && sm.ring.pct < 100);
});

console.log(`planner tests: ${n} groups passed${process.exitCode ? ' (with failures)' : ''}`);
