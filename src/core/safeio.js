'use strict';
// Crash-safe JSON files for everything My Desktop Buddy remembers.
//
// Why this exists: a plain "write the file" can leave an empty or half-written file when Windows shuts
// down, restarts, loses power or an installer kills the app mid-write, and the old code then started
// from defaults and overwrote what was left. This layer makes that impossible:
//
//   write   text goes to <file>.tmp and is fsync'ed to the disk, the last good file is copied to
//           <file>.bak (at most every 10 min) and to backups\auto\<day>\ (once a day, 30 days kept),
//           then the new file is moved over the old one (retrying when antivirus holds it).
//   read    tries <file>, a finished <file>.tmp, <file>.bak and the daily snapshots, newest first.
//           A file that exists but cannot be read is renamed to <file>.corrupt-<time>, never overwritten.
//
// No Electron imports here, so it can be tested with plain Node.

const fs = require('fs');
const path = require('path');

const DAY = 86400_000;
const BAK_GAP_MS = 10 * 60_000;
const SNAP_KEEP_DAYS = 30;
const CORRUPT_KEEP = 5;

const pad = (n) => String(n).padStart(2, '0');
const dayStamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function sleepMs(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* ignore */ }
}

function logLine(dir, msg) {
  try {
    const f = path.join(dir, 'data-safety.log');
    try { if (fs.statSync(f).size > 200_000) fs.renameSync(f, f + '.old'); } catch { /* none yet */ }
    fs.appendFileSync(f, `${new Date().toISOString()} ${msg}\n`);
  } catch { /* ignore */ }
}

// Writes `text` to `file` and makes sure it reached the disk.
function writeSynced(file, text) {
  const fd = fs.openSync(file, 'w');
  try {
    fs.writeSync(fd, text, 0, 'utf8');
    try { fs.fsyncSync(fd); } catch { /* some file systems cannot fsync */ }
  } finally { fs.closeSync(fd); }
}

function isGood(file, validate) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return validate ? !!validate(d) : d != null && typeof d === 'object';
  } catch { return false; }
}

function snapDir(file) { return path.join(path.dirname(file), 'backups', 'auto'); }

function snapshots(file) {
  const root = snapDir(file);
  let days = [];
  try { days = fs.readdirSync(root).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort().reverse(); } catch { /* none */ }
  return days.map((d) => path.join(root, d, path.basename(file))).filter((f) => fs.existsSync(f));
}

// Copies the current (good) file to .bak and to today's snapshot before it gets replaced.
function backupCurrent(file, validate) {
  let exists = false;
  try { exists = fs.statSync(file).size > 0; } catch { /* nothing yet */ }
  if (!exists) return;
  const bak = file + '.bak';
  let bakAge = Infinity;
  try { bakAge = Date.now() - fs.statSync(bak).mtimeMs; } catch { /* none yet */ }
  const snap = path.join(snapDir(file), dayStamp(), path.basename(file));
  const needBak = bakAge > BAK_GAP_MS;
  const needSnap = !fs.existsSync(snap);
  if (!needBak && !needSnap) return;
  if (!isGood(file, validate)) return; // never copy a broken file over a good backup
  if (needBak) { try { fs.copyFileSync(file, bak); } catch { /* ignore */ } }
  if (needSnap) {
    try { fs.mkdirSync(path.dirname(snap), { recursive: true }); fs.copyFileSync(file, snap); pruneSnapshots(file); } catch { /* ignore */ }
  }
}

function pruneSnapshots(file) {
  const root = snapDir(file);
  try {
    const days = fs.readdirSync(root).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort();
    const keepFrom = dayStamp(new Date(Date.now() - SNAP_KEEP_DAYS * DAY));
    for (const d of days) {
      if (d >= keepFrom) continue;
      const dir = path.join(root, d);
      try { for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); fs.rmdirSync(dir); } catch { /* ignore */ }
    }
  } catch { /* none */ }
}

// Replaces `file` with `text` without ever leaving it half-written.
function writeText(file, text, { validate = null } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  writeSynced(tmp, text);
  backupCurrent(file, validate);
  let lastErr = null;
  for (let i = 0; i < 8; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) { lastErr = e; sleepMs(25 * (i + 1)); }
  }
  // The file stayed locked: copy over it instead of giving up.
  try { fs.copyFileSync(tmp, file); try { fs.unlinkSync(tmp); } catch { /* ignore */ } return; } catch { /* fall through */ }
  throw lastErr;
}

function writeJson(file, data, opts) {
  writeText(file, typeof data === 'string' ? data : JSON.stringify(data), opts);
}

// Reads JSON with recovery. Returns { data, source, recovered }:
//   source 'main' | 'tmp' | 'bak' | 'snapshot' | null (nothing usable: a fresh start)
//   recovered true when the main file was missing or unreadable and a copy was used.
function readJson(file, { validate = null } = {}) {
  const ok = (d) => (validate ? !!validate(d) : d != null && typeof d === 'object');
  const tryFile = (f) => { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); return ok(d) ? d : undefined; } catch { return undefined; } };
  const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

  const mainExists = fs.existsSync(file);
  const main = mainExists ? tryFile(file) : undefined;
  // A finished tmp file that is newer than the main one holds the last write (the app died between
  // writing it and moving it into place).
  const tmpFile = file + '.tmp';
  const tmp = fs.existsSync(tmpFile) ? tryFile(tmpFile) : undefined;
  if (tmp !== undefined && (main === undefined || mtime(tmpFile) > mtime(file))) {
    quarantine(file, mainExists && main === undefined);
    try { fs.renameSync(tmpFile, file); } catch { /* the data is still returned */ }
    logLine(path.dirname(file), `${path.basename(file)}: restored the last write from its .tmp file`);
    return { data: tmp, source: 'tmp', recovered: main === undefined };
  }
  if (main !== undefined) return { data: main, source: 'main', recovered: false };

  const candidates = [file + '.bak', ...snapshots(file)];
  for (const f of candidates) {
    if (!fs.existsSync(f)) continue;
    const d = tryFile(f);
    if (d === undefined) continue;
    quarantine(file, mainExists);
    const src = f.endsWith('.bak') ? 'bak' : 'snapshot';
    logLine(path.dirname(file), `${path.basename(file)}: ${mainExists ? 'was unreadable' : 'was missing'}, restored from ${f}`);
    return { data: d, source: src, recovered: true };
  }
  if (mainExists) {
    quarantine(file, true);
    logLine(path.dirname(file), `${path.basename(file)}: unreadable and no backup found; kept a copy as .corrupt`);
  }
  return { data: null, source: null, recovered: false };
}

// Moves an unreadable file aside so it is never overwritten.
function quarantine(file, doIt) {
  if (!doIt) return;
  try {
    fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    const dir = path.dirname(file), base = path.basename(file) + '.corrupt-';
    const old = fs.readdirSync(dir).filter((n) => n.startsWith(base)).sort();
    for (const n of old.slice(0, Math.max(0, old.length - CORRUPT_KEEP))) { try { fs.unlinkSync(path.join(dir, n)); } catch { /* ignore */ } }
  } catch { /* ignore */ }
}

// Removes every backup of one file (used when the user deletes a history on purpose).
function purgeBackups(file) {
  for (const f of [file + '.bak', file + '.tmp', ...snapshots(file)]) { try { fs.unlinkSync(f); } catch { /* ignore */ } }
}

// Copies every .json file of `dir` into backups\<name>\ (used by the installer and "Back up now").
function backupFolder(dir, name) {
  const dest = path.join(dir, 'backups', name);
  fs.mkdirSync(dest, { recursive: true });
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!/\.json$/i.test(f)) continue;
    try { fs.copyFileSync(path.join(dir, f), path.join(dest, f)); n++; } catch { /* ignore */ }
  }
  return { dest, count: n };
}

// Keeps only the newest `keep` folders in backups\ whose name starts with `prefix`.
function pruneFolders(dir, prefix, keep) {
  try {
    const root = path.join(dir, 'backups');
    const names = fs.readdirSync(root).filter((n) => n.startsWith(prefix)).sort();
    for (const n of names.slice(0, Math.max(0, names.length - keep))) fs.rmSync(path.join(root, n), { recursive: true, force: true });
  } catch { /* none */ }
}

module.exports = { writeText, writeJson, readJson, purgeBackups, backupFolder, pruneFolders, logLine, dayStamp, snapshots };
