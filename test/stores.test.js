'use strict';
// Plain Node test: node test/stores.test.js  (no Electron needed)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../src/core/settings');
const { ScreenStore } = require('../src/modules/screen-time/lib/store');
const { UsageHistory } = require('../src/modules/net-speed/lib/history');
const insights = require('../src/modules/claude-usage/lib/insights');
const archive = require('../src/modules/claude-usage/lib/archive');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdb-stores-'));
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

t('JsonStore survives a truncated settings.json (power cut) and keeps everything', () => {
  const f = path.join(dir, 'settings.json');
  const a = new JsonStore(f);
  a.set('water', { goal: 9 }); a.set('state', { log: [1, 2, 3] }); a.flush();
  a.set('water', { goal: 10 }); a.flush(); // second flush creates the .bak
  fs.writeFileSync(f, ''); // what a hard power cut can leave behind
  const b = new JsonStore(f);
  assert.ok(b.get('water').goal === 9 || b.get('water').goal === 10);
  assert.deepStrictEqual(b.get('state').log, [1, 2, 3]);
  assert.ok(JSON.parse(fs.readFileSync(f, 'utf8')).state, 'main file is rewritten from the backup');
});
t('JsonStore flush is a no-op when nothing changed and writes when it did', () => {
  const f = path.join(dir, 'a.json');
  const a = new JsonStore(f); a.flush(); assert.ok(!fs.existsSync(f));
  a.set('x', { v: 1 }); a.flush(); assert.ok(fs.existsSync(f));
});
t('ScreenStore: add, flush, reload; broken file recovers; no folding or pruning by default', () => {
  const s = new ScreenStore(dir);
  const old = new Date(2019, 0, 5, 10).getTime();
  s.add(old, 20, 'tiny.exe'); s.add(Date.now(), 500, 'code.exe'); s.flush();
  s.add(Date.now(), 5, 'code.exe'); s.flush();
  s.prune(0, day(new Date()));
  assert.ok(s.data.days['2019-01-05'], 'a 7-year-old day is kept');
  assert.strictEqual(s.data.days['2019-01-05'].a['tiny.exe'], 20, 'small apps are not folded away');
  s.flush();
  fs.writeFileSync(path.join(dir, 'screen-time.json'), '{"days":');
  const r = new ScreenStore(dir);
  assert.ok(r.data.days['2019-01-05'], 'recovered from backup');
});
t('ScreenStore.clear removes the history and its backups', () => {
  const s = new ScreenStore(dir); s.clear();
  assert.deepStrictEqual(s.data.days, {});
  assert.ok(!fs.existsSync(path.join(dir, 'screen-time.json.bak')));
  assert.deepStrictEqual(new ScreenStore(dir).data.days, {});
});
t('UsageHistory: keeps old days and hours with retention 0, prunes only when asked', () => {
  const h = new UsageHistory(dir);
  const old = new Date(2020, 2, 3, 4).getTime();
  h.add('eth', 100, 50, old); h.add('eth', 10, 5, Date.now()); h.flush();
  h.prune(0);
  assert.ok(h.data.days['2020-03-03'] && h.data.hours['2020-03-03 04']);
  h.prune(2);
  assert.ok(!h.data.days['2020-03-03']);
  h.flush();
  fs.writeFileSync(path.join(dir, 'net-usage.json'), '');
  const r = new UsageHistory(dir);
  assert.ok(Object.keys(r.data.days).length >= 1, 'recovered from backup');
});
t('Claude usage: addSample never drops, splitOld + archive keep old samples as hourly records', () => {
  const now = Date.now(), D = 86400_000;
  let hist = [];
  for (const age of [9 * D, 9 * D - 30_000, 9 * D - 90_000, 1000]) hist = insights.addSample(hist, { fiveHour: { pct: 40, resetsAt: now }, sevenDay: { pct: 10 } }, now - age);
  const { old, live } = insights.splitOld(hist, now);
  assert.ok(old.length >= 1 && live.length === 1);
  assert.strictEqual(archive.append(dir, old), old.length);
  const a = JSON.parse(fs.readFileSync(path.join(dir, archive.FILE), 'utf8'));
  assert.ok(Object.keys(a.hours).length >= 1);
});
console.log(`${n} passed`);
fs.rmSync(dir, { recursive: true, force: true });
