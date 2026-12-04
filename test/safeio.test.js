'use strict';
// Plain Node test: node test/safeio.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const io = require('../src/core/safeio');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdb-safeio-'));
const f = path.join(dir, 'x.json');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

t('fresh start returns null', () => {
  const r = io.readJson(f);
  assert.strictEqual(r.data, null); assert.strictEqual(r.source, null);
});
t('write then read', () => {
  io.writeJson(f, { a: 1 });
  assert.deepStrictEqual(io.readJson(f).data, { a: 1 });
  assert.ok(!fs.existsSync(f + '.tmp'));
});
t('second write keeps a backup and a daily snapshot', () => {
  io.writeJson(f, { a: 2 });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(f + '.bak', 'utf8')), { a: 1 });
  assert.strictEqual(io.snapshots(f).length, 1);
});
t('truncated main file is restored from backup and kept as .corrupt', () => {
  fs.writeFileSync(f, '');
  const r = io.readJson(f);
  assert.strictEqual(r.recovered, true); assert.strictEqual(r.source, 'bak');
  assert.deepStrictEqual(r.data, { a: 1 });
  assert.ok(fs.readdirSync(dir).some((x) => x.startsWith('x.json.corrupt-')));
});
t('garbage main file never gets overwritten by a fresh start', () => {
  fs.rmSync(f + '.bak'); for (const s of io.snapshots(f)) fs.rmSync(s);
  fs.writeFileSync(f, '{"a":');
  const r = io.readJson(f);
  assert.strictEqual(r.data, null);
  assert.ok(!fs.existsSync(f));
  assert.ok(fs.readdirSync(dir).filter((x) => x.startsWith('x.json.corrupt-')).length >= 1);
});
t('finished .tmp newer than main (died before rename) is used', () => {
  io.writeJson(f, { v: 'old' });
  const old = new Date(Date.now() - 5000); fs.utimesSync(f, old, old);
  fs.writeFileSync(f + '.tmp', JSON.stringify({ v: 'new' }));
  const r = io.readJson(f);
  assert.strictEqual(r.source, 'tmp'); assert.deepStrictEqual(r.data, { v: 'new' });
  assert.deepStrictEqual(io.readJson(f).data, { v: 'new' });
});
t('half-written .tmp is ignored when main is fine', () => {
  fs.writeFileSync(f + '.tmp', '{"v":');
  assert.deepStrictEqual(io.readJson(f).data, { v: 'new' });
});
t('missing main file comes back from the snapshot', () => {
  io.writeJson(f, { keep: 'me' }); io.writeJson(f, { keep: 'me2' });
  fs.rmSync(f); fs.rmSync(f + '.bak');
  const r = io.readJson(f);
  assert.strictEqual(r.recovered, true); assert.strictEqual(r.source, 'snapshot');
});
t('validate callback rejects the wrong shape', () => {
  fs.writeFileSync(f, JSON.stringify({ nope: 1 }));
  const r = io.readJson(f, { validate: (d) => d && d.days });
  assert.strictEqual(r.source === 'main', false);
});
t('a broken main file never replaces a good backup', () => {
  const g = path.join(dir, 'g.json');
  io.writeJson(g, { good: 1 }); io.writeJson(g, { good: 2 });
  const bakBefore = fs.readFileSync(g + '.bak', 'utf8');
  fs.writeFileSync(g, '{broken'); fs.utimesSync(g + '.bak', new Date(0), new Date(0));
  io.writeJson(g, { good: 3 });
  assert.strictEqual(fs.readFileSync(g + '.bak', 'utf8'), bakBefore);
});
t('purgeBackups removes copies', () => {
  const g = path.join(dir, 'g.json');
  io.purgeBackups(g);
  assert.ok(!fs.existsSync(g + '.bak')); assert.strictEqual(io.snapshots(g).length, 0);
});
t('backupFolder copies only json', () => {
  fs.writeFileSync(path.join(dir, 'a.txt'), 'x');
  const r = io.backupFolder(dir, 'pre-install-test');
  assert.ok(r.count >= 1); assert.ok(!fs.existsSync(path.join(r.dest, 'a.txt')));
});
console.log(`${n} passed`);
fs.rmSync(dir, { recursive: true, force: true });
