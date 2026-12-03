'use strict';
// Reads Claude Code's local session logs (~/.claude/projects/**/*.jsonl) to
// build token charts and the "running now" list. Files are read incrementally:
// we remember a byte offset per file and only parse what was appended.
//
// Note: these logs only cover Claude Code. Chats on claude.ai or in the Claude
// desktop app are not stored locally, so they never appear in these numbers.

const fs = require('fs');
const path = require('path');
const { existingDirs } = require('./claude-paths');

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const KEEP_MS = 8 * DAY;
const MAX_FILES = 4000;
const CHUNK = 1 << 20; // 1 MB

function hourKey(t) { return Math.floor(t / HOUR) * HOUR; }

function shortModel(m) {
  if (!m) return 'unknown';
  const s = String(m).toLowerCase().replace(/\[.*?\]/g, '').replace(/-\d{8}$/, '');
  const famMatch = s.match(/opus|sonnet|haiku|fable/);
  if (!famMatch) return m;
  const fam = famMatch[0][0].toUpperCase() + famMatch[0].slice(1);
  // New style: claude-opus-4-5   Old style: claude-3-5-sonnet
  const v = s.match(new RegExp(`${famMatch[0]}-(\\d+)(?:-(\\d{1,2}))?(?!\\d)`)) ||
            s.match(new RegExp(`(\\d+)(?:-(\\d{1,2}))?-${famMatch[0]}`));
  return v ? `${fam} ${v[1]}${v[2] ? '.' + v[2] : ''}` : fam;
}

function extractPrompt(content) {
  let text = null;
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    if (content.some((c) => c && c.type === 'tool_result')) return null;
    const t = content.find((c) => c && c.type === 'text' && c.text);
    text = t ? t.text : null;
  }
  if (!text) return null;
  text = text.trim();
  if (!text || /^<(command-|local-command|system-reminder|bash-)/.test(text) || text.startsWith('Caveat:')) return null;
  text = text.replace(/\s+/g, ' ');
  return text.length > 160 ? text.slice(0, 157) + '…' : text;
}

class LocalLogs {
  constructor() {
    this.files = new Map();     // file -> { offset, size, mtimeMs, partial }
    this.hours = new Map();     // hourKey -> { input, output, cacheWrite, cacheRead, models: {name: tokens} }
    this.seen = new Map();      // messageId:requestId -> ts (dedupe streamed duplicates)
    this.sessions = new Map();  // sessionId -> { id, cwd, project, prompt, model, tokens, firstAt, lastAt, file, lastType, stop }
    this.roots = [];
    this.lastScan = 0;
  }

  _walk(dir, depth, out) {
    if (depth < 0 || out.length >= MAX_FILES) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) this._walk(p, depth - 1, out);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
    }
  }

  scan(claudeDirOverride) {
    const now = Date.now();
    this.roots = existingDirs(claudeDirOverride).map((d) => path.join(d, 'projects')).filter((d) => {
      try { return fs.statSync(d).isDirectory(); } catch { return false; }
    });
    const files = [];
    for (const r of this.roots) this._walk(r, 4, files);
    for (const f of files) {
      let st;
      try { st = fs.statSync(f); } catch { continue; }
      let s = this.files.get(f);
      if (!s) {
        if (now - st.mtimeMs > KEEP_MS) continue; // untouched for >8 days, nothing to chart
        s = { offset: 0, size: 0, mtimeMs: 0, partial: '' };
        this.files.set(f, s);
      }
      if (st.size < s.offset) { s.offset = 0; s.partial = ''; } // file was rewritten
      if (st.size === s.offset && st.mtimeMs === s.mtimeMs) continue;
      this._readFrom(f, s, st.size);
      s.size = st.size;
      s.mtimeMs = st.mtimeMs;
    }
    this._prune(now);
    this.lastScan = now;
  }

  _readFrom(file, s, size) {
    let fd;
    try { fd = fs.openSync(file, 'r'); } catch { return; }
    try {
      const buf = Buffer.alloc(CHUNK);
      while (s.offset < size) {
        const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - s.offset), s.offset);
        if (n <= 0) break;
        s.offset += n;
        const text = s.partial + buf.toString('utf8', 0, n);
        const lines = text.split('\n');
        s.partial = lines.pop();
        for (const line of lines) if (line) this._line(line, file);
      }
      // A complete last line without trailing newline is still valid JSON.
      if (s.partial && s.partial.trim().endsWith('}')) {
        try { JSON.parse(s.partial); this._line(s.partial, file); s.partial = ''; } catch { /* still being written */ }
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  _line(line, file) {
    let e;
    try { e = JSON.parse(line); } catch { return; }
    const ts = e.timestamp ? Date.parse(e.timestamp) : NaN;
    if (!Number.isFinite(ts) || Date.now() - ts > KEEP_MS) return;
    const sid = e.sessionId || path.basename(file, '.jsonl');
    let sess = this.sessions.get(sid);
    if (!sess) {
      sess = { id: sid, cwd: null, project: null, prompt: null, model: null, tokens: 0, firstAt: ts, lastAt: ts, file, lastType: null, stop: null, sidechain: false };
      this.sessions.set(sid, sess);
    }
    if (e.cwd) { sess.cwd = e.cwd; sess.project = String(e.cwd).split(/[\\/]/).filter(Boolean).pop() || e.cwd; }
    if (ts > sess.lastAt) sess.lastAt = ts;
    if (ts < sess.firstAt) sess.firstAt = ts;
    if (e.type === 'user' || e.type === 'assistant') {
      sess.lastType = e.type;
      if (e.isSidechain) sess.sidechain = true;
    }

    if (e.type === 'user' && e.message && !e.isMeta && !e.isSidechain) {
      const p = extractPrompt(e.message.content);
      if (p) sess.prompt = p;
    }

    const m = e.message;
    if (e.type === 'assistant' && m && m.usage) {
      sess.stop = m.stop_reason || null;
      const key = `${m.id || e.uuid}:${e.requestId || ''}`;
      if (this.seen.has(key)) return;
      this.seen.set(key, ts);
      const u = m.usage;
      const input = u.input_tokens || 0;
      const output = u.output_tokens || 0;
      const cacheWrite = u.cache_creation_input_tokens || 0;
      const cacheRead = u.cache_read_input_tokens || 0;
      const model = shortModel(m.model);
      if (m.model === '<synthetic>') return;
      const h = hourKey(ts);
      let b = this.hours.get(h);
      if (!b) { b = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, models: {} }; this.hours.set(h, b); }
      b.input += input; b.output += output; b.cacheWrite += cacheWrite; b.cacheRead += cacheRead;
      const counted = input + output + cacheWrite;
      b.models[model] = (b.models[model] || 0) + counted;
      sess.tokens += counted;
      sess.model = model;
    }
  }

  _prune(now) {
    for (const [k, t] of this.seen) if (now - t > KEEP_MS) this.seen.delete(k);
    for (const k of this.hours.keys()) if (now - k > KEEP_MS) this.hours.delete(k);
    for (const [k, s] of this.sessions) if (now - s.lastAt > KEEP_MS) this.sessions.delete(k);
  }

  /** Summary for the UI. activeMinutes: how recent counts as "running". */
  summary(activeMinutes = 3) {
    const now = Date.now();
    const sum = (b) => b.input + b.output + b.cacheWrite;
    const curHour = hourKey(now);

    // Last 24 hours, hourly (oldest first).
    const hourly = [];
    for (let i = 23; i >= 0; i--) {
      const k = curHour - i * HOUR;
      const b = this.hours.get(k);
      hourly.push({ t: k, input: b ? b.input : 0, output: b ? b.output : 0, cacheWrite: b ? b.cacheWrite : 0, cacheRead: b ? b.cacheRead : 0 });
    }

    // Last 7 local days, daily.
    const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const today = startOfDay(now);
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today); d.setDate(d.getDate() - i);
      days.push({ t: d.getTime(), input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
    }
    const models = {};
    let weekTotal = 0;
    for (const [k, b] of this.hours) {
      const day = startOfDay(k);
      const slot = days.find((d) => d.t === day);
      if (!slot) continue;
      slot.input += b.input; slot.output += b.output; slot.cacheWrite += b.cacheWrite; slot.cacheRead += b.cacheRead;
      weekTotal += sum(b);
      for (const [m, n] of Object.entries(b.models)) models[m] = (models[m] || 0) + n;
    }
    const byModel = Object.entries(models).map(([name, tokens]) => ({ name, tokens })).sort((a, b) => b.tokens - a.tokens);

    // Estimated 5-hour block (same idea ccusage uses): a block starts at the
    // hour of the first activity and lasts 5 hours.
    const active = [...this.hours.keys()].filter((k) => sum(this.hours.get(k)) > 0).sort((a, b) => a - b);
    let blockStart = null;
    for (const k of active) if (blockStart === null || k >= blockStart + 5 * HOUR) blockStart = k;
    let block = null;
    if (blockStart !== null && now < blockStart + 5 * HOUR) {
      let tokens = 0;
      for (const k of active) if (k >= blockStart) tokens += sum(this.hours.get(k));
      block = { start: blockStart, end: blockStart + 5 * HOUR, tokens };
    }

    const sessions = [...this.sessions.values()]
      .filter((s) => now - s.lastAt < 60 * 60_000 && (s.tokens > 0 || s.prompt))
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, 8)
      .map((s) => {
        const idleMs = now - s.lastAt;
        // Running = touched in the last N minutes and not cleanly finished,
        // or touched in the last 45 s (a fresh tool call or reply in flight).
        const finished = s.lastType === 'assistant' && s.stop === 'end_turn';
        const running = idleMs < 45_000 || (idleMs < activeMinutes * 60_000 && !finished);
        return {
          id: s.id, project: s.project || 'Unknown project', cwd: s.cwd, prompt: s.prompt,
          model: s.model, tokens: s.tokens, lastAt: s.lastAt, startedAt: s.firstAt,
          status: running ? 'running' : finished ? 'idle' : 'paused',
        };
      });

    const todayTotal = days[days.length - 1];
    return {
      available: this.roots.length > 0,
      roots: this.roots,
      hourly,
      daily: days,
      byModel,
      weekTotal,
      today: todayTotal ? sum(todayTotal) : 0,
      todayCacheRead: todayTotal ? todayTotal.cacheRead : 0,
      block,
      sessions,
      runningCount: sessions.filter((s) => s.status === 'running').length,
      scannedAt: this.lastScan,
    };
  }
}

module.exports = { LocalLogs, shortModel, extractPrompt };
