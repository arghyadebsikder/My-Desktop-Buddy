'use strict';
// Speed test against Cloudflare's public speed servers (the ones speed.cloudflare.com uses).
// Only runs when you press the button.
//
// How it stays honest:
// - Plain Node https with its own connection pool, created for each test and destroyed after it,
//   so a finished test can never leave half-read downloads blocking the next one.
// - Several parallel connections, and request sizes that grow until each one takes about a second.
// - The first 2 seconds of each direction are ignored (TCP is still speeding up). The result is the
//   average over the steady part, and the test runs longer (up to 15 s) when the speed is unsteady.
// - A request that stops sending data for 4 seconds is dropped and retried. If the server keeps
//   stalling or refuses (rate limit), the test reports an error instead of a made-up number.
// - When the measured adapter carried the test, the result is capped by that adapter's own byte
//   counters: the test can't have moved more data than the adapter did.

const https = require('https');
const http = require('http');

const HOST = 'speed.cloudflare.com';
const WARM_MS = 2000;
const MIN_MS = 9000;
const MAX_MS = 15000;
const TICK_MS = 250;
const IDLE_MS = 4000;
const DOWN_STREAMS = 6;
const UP_STREAMS = 4;
const WRITE_CHUNK = 64 * 1024;

class TestError extends Error {}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// One HTTPS request with stall detection. Resolves { status, bytes, ms }.
function request(ctx, { method = 'GET', path, size = 0, onBytes }) {
  return new Promise((resolve, reject) => {
    if (ctx.signal.aborted) return reject(new TestError('aborted'));
    const t0 = performance.now();
    let idle = null;
    let settled = false;
    let got = 0;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(idle);
      ctx.live.delete(req);
      if (err) { try { req.destroy(); } catch { /* ignore */ } reject(err); } else resolve(val);
    };
    const kick = () => { clearTimeout(idle); idle = setTimeout(() => done(Object.assign(new Error('stalled'), { stalled: true })), IDLE_MS); };
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MyDesktopBuddy', Accept: '*/*', 'Cache-Control': 'no-store' };
    if (method === 'POST') { headers['Content-Type'] = 'application/octet-stream'; headers['Content-Length'] = size; }
    const req = ctx.mod.request({ host: ctx.host, port: ctx.port, path, method, agent: ctx.agent, headers });
    ctx.live.add(req);
    req.on('error', (e) => done(e));
    req.on('response', (res) => {
      kick();
      if (res.statusCode !== 200) {
        res.resume();
        return done(Object.assign(new Error(`HTTP ${res.statusCode}`), { status: res.statusCode }));
      }
      res.on('data', (c) => { kick(); if (method === 'GET') { got += c.length; onBytes && onBytes(c.length); } });
      res.on('end', () => { if (method === 'POST') onBytes && onBytes(size); done(null, { status: 200, bytes: method === 'GET' ? got : size, ms: performance.now() - t0 }); });
      res.on('error', (e) => done(e));
    });
    kick();
    if (method !== 'POST') { req.end(); return; }
    // Upload in small chunks. Bytes are counted when the server has answered, not when the socket
    // accepts them: the operating system buffers megabytes, which would make the speed look too high.
    const chunk = ctx.upChunk;
    let sent = 0;
    const pump = () => {
      while (sent < size && !settled) {
        const n = Math.min(WRITE_CHUNK, size - sent);
        sent += n;
        const ok = req.write(n === WRITE_CHUNK ? chunk : chunk.subarray(0, n), kick);
        if (!ok) { req.once('drain', pump); return; }
      }
      if (sent >= size && !settled) req.end();
    };
    pump();
  });
}

async function measureLatency(ctx, onProgress) {
  await request(ctx, { path: '/__down?bytes=0' }); // opens the connection (TLS handshake not counted)
  const times = [];
  for (let i = 0; i < 12; i++) {
    const r = await request(ctx, { path: `/__down?bytes=0&r=${Math.random()}` });
    times.push(r.ms);
    onProgress({ phase: 'ping', progress: (i + 1) / 12, ping: median(times) });
  }
  // Server processing time is tiny; the request round trip is the latency.
  let jitter = 0;
  for (let i = 1; i < times.length; i++) jitter += Math.abs(times[i] - times[i - 1]);
  jitter /= times.length - 1;
  return { ping: median(times), jitter };
}

// Runs one direction until the speed is steady. Returns { mbps, bytes, ms }.
async function measureThroughput(ctx, dir, onProgress, probe) {
  const streams = dir === 'down' ? DOWN_STREAMS : UP_STREAMS;
  let bytes = 0;
  let failures = 0;
  let refused = null;
  let finished = false;
  const marks = []; // [ms since start, total bytes]
  const t0 = performance.now();
  let warm = null; // { t, bytes, counter }
  const counterKey = dir === 'down' ? 'rx' : 'tx';
  const readCounter = async () => { try { const c = probe && (await probe()); return c ? c[counterKey] : null; } catch { return null; } };

  const rateBetween = (a, b) => (b[0] > a[0] ? ((b[1] - a[1]) * 8) / ((b[0] - a[0]) / 1000) / 1e6 : 0);
  const markAt = (ms) => { for (let i = marks.length - 1; i >= 0; i--) if (marks[i][0] <= ms) return marks[i]; return marks[0] || [0, 0]; };

  async function stream(i) {
    let size = dir === 'down' ? 1_000_000 : 64_000;
    const maxSize = dir === 'down' ? 100_000_000 : 6_000_000;
    await sleep(i * 40);
    while (!finished && !ctx.signal.aborted) {
      try {
        const path = dir === 'down' ? `/__down?bytes=${size}&r=${Math.random()}` : `/__up?r=${Math.random()}`;
        const r = await request(ctx, { method: dir === 'down' ? 'GET' : 'POST', path, size, onBytes: (n) => { bytes += n; } });
        // Grow the request until it takes about a second, so connection setup doesn't eat into the result.
        if (r.ms < 1000 && size < maxSize) size = Math.min(maxSize, size * 4);
      } catch (e) {
        if (finished || ctx.signal.aborted) return;
        if (e.status === 429 || e.status === 403) { refused = e.status; finished = true; return; }
        failures++;
        await sleep(300);
      }
    }
  }

  const runners = Array.from({ length: streams }, (_, i) => stream(i));
  let result = null;
  try {
    while (!finished && !ctx.signal.aborted) {
      await sleep(TICK_MS);
      const now = performance.now() - t0;
      marks.push([now, bytes]);
      if (!warm && now >= WARM_MS) warm = { t: now, bytes, counter: await readCounter() };
      // Live number: the last second.
      const liveWin = dir === 'down' ? 1000 : 2500;
      const live = rateBetween(markAt(now - liveWin), marks[marks.length - 1]);
      onProgress({ phase: dir === 'down' ? 'download' : 'upload', progress: Math.min(1, now / MIN_MS), mbps: live });
      if (failures >= 12) break;
      if (now >= MAX_MS) break;
      if (warm && now >= MIN_MS) {
        // Steady when the last 2 s and the 2 s before them agree within 10%.
        const sw = dir === 'down' ? 2000 : 3000;
        const a = rateBetween(markAt(now - 2 * sw), markAt(now - sw));
        const b = rateBetween(markAt(now - sw), marks[marks.length - 1]);
        if (b > 0 && Math.abs(a - b) / b < 0.1) break;
      }
    }
    if (ctx.signal.aborted) throw new TestError('aborted');
    const end = marks[marks.length - 1] || [0, 0];
    const counterEnd = await readCounter();
    if (refused) throw new TestError(`Cloudflare's speed server refused the test (HTTP ${refused}). This happens after several tests in a row. Try again in a few minutes.`);
    if (!warm || end[0] - warm.t < 1000) throw new TestError('The test ended too early to give a reliable result.');
    const steadyBytes = end[1] - warm.bytes;
    const secs = (end[0] - warm.t) / 1000;
    let mbps = (steadyBytes * 8) / secs / 1e6;
    if (steadyBytes < 64 * 1024 && failures > 0) {
      throw new TestError("The speed server stopped sending data, so there's no reliable result. Check your connection and try again.");
    }
    // Look at the steady part second by second. A healthy line is roughly level; a dropout, a stalled
    // server or another app hogging the line shows up as seconds far below the typical one.
    const L = dir === 'down' ? 1000 : 3000; // uploads arrive in whole requests, so look at longer windows
    const wins = [];
    for (let t = warm.t; t + L <= end[0] + 1; t += 1000) wins.push(rateBetween(markAt(t), markAt(t + L)));
    if (wins.length >= 3) {
      const med = median(wins);
      const dead = wins.filter((w) => w < med * 0.25).length;
      if (med <= 0 || dead / wins.length > 0.2) {
        throw new TestError(`The ${dir === 'down' ? 'download' : 'upload'} kept stopping and starting, so the number would be meaningless. Close anything else using the internet and try again.`);
      }
      // Dips (a lost packet burst) pull a plain average down: report the average of the normal seconds.
      const normal = wins.filter((w) => w >= med * 0.5);
      if (normal.length < wins.length) mbps = normal.reduce((a, b) => a + b, 0) / normal.length;
    }
    // The adapter must have moved at least as much as we counted (plus TLS overhead). If not, trust the adapter.
    let checked = false;
    if (warm.counter != null && counterEnd != null && counterEnd >= warm.counter) {
      const adapterMbps = ((counterEnd - warm.counter) * 8) / secs / 1e6;
      // Only when that adapter really carried the test (it moved at least half of what we counted).
      // If it moved far less, the traffic went another way (a VPN, say) and its counters can't tell us anything.
      if (adapterMbps >= mbps * 0.5) {
        checked = true;
        if (mbps > adapterMbps * 1.1) mbps = adapterMbps;
      }
    }
    result = { mbps, bytes, ms: end[0], failures, checked };
  } finally {
    finished = true;
    for (const r of ctx.live) { try { r.destroy(); } catch { /* ignore */ } }
    await Promise.allSettled(runners);
  }
  return result;
}

// Runs the whole test. onProgress gets { phase, progress, mbps?, ping?, down? }.
// probe (optional) resolves the adapter's cumulative { rx, tx } byte counters.
// opts (for tests only): { host, port, http: true } to use another server.
async function runSpeedTest(onProgress = () => {}, signal, probe, opts = {}) {
  const mod = opts.http ? http : https;
  const ctx = {
    signal,
    mod,
    host: opts.host || HOST,
    port: opts.port || 443,
    agent: new mod.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 8 }),
    live: new Set(),
    upChunk: Buffer.alloc(WRITE_CHUNK, 0x61),
  };
  const onAbort = () => { for (const r of ctx.live) { try { r.destroy(); } catch { /* ignore */ } } };
  signal.addEventListener('abort', onAbort);
  const at = Date.now();
  try {
    onProgress({ phase: 'connect', progress: 0 });
    const meta = await trace(ctx);
    const lat = await measureLatency(ctx, onProgress);
    onProgress({ phase: 'download', progress: 0, ping: lat.ping, mbps: 0 });
    const down = await measureThroughput(ctx, 'down', (p) => onProgress({ ...p, ping: lat.ping }), probe);
    onProgress({ phase: 'upload', progress: 0, ping: lat.ping, down: down.mbps, mbps: 0 });
    const up = await measureThroughput(ctx, 'up', (p) => onProgress({ ...p, ping: lat.ping, down: down.mbps }), probe);
    return {
      at,
      ping: Math.round(lat.ping * 10) / 10,
      jitter: Math.round(lat.jitter * 10) / 10,
      down: Math.round(down.mbps * 10) / 10,
      up: Math.round(up.mbps * 10) / 10,
      usedBytes: down.bytes + up.bytes,
      seconds: Math.round((down.ms + up.ms) / 1000),
      checked: down.checked && up.checked,
      server: meta.colo ? `Cloudflare ${meta.colo}` : 'Cloudflare',
      ip: meta.ip || null,
      loc: meta.loc || null,
    };
  } catch (e) {
    if (signal.aborted) throw new TestError('aborted');
    if (e instanceof TestError) throw e;
    if (e.stalled) throw new TestError("The speed server stopped responding. Check your connection and try again.");
    if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') throw new TestError("Can't reach the speed server. Are you online?");
    throw new TestError(`The test couldn't finish: ${e.message || e}`);
  } finally {
    signal.removeEventListener('abort', onAbort);
    onAbort();
    ctx.agent.destroy();
  }
}

async function trace(ctx) {
  return new Promise((resolve) => {
    const req = ctx.mod.get({ host: ctx.host, port: ctx.port, path: '/cdn-cgi/trace', agent: ctx.agent, headers: { 'Cache-Control': 'no-store' } }, (res) => {
      let txt = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { txt += c; });
      res.on('end', () => {
        const o = {};
        for (const line of txt.split('\n')) { const i = line.indexOf('='); if (i > 0) o[line.slice(0, i)] = line.slice(i + 1).trim(); }
        resolve({ ip: o.ip || null, colo: o.colo || null, loc: o.loc || null });
      });
    });
    req.setTimeout(6000, () => req.destroy());
    req.on('error', () => resolve({}));
  });
}

module.exports = { runSpeedTest, TestError };
