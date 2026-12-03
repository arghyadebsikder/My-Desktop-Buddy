'use strict';
// Small pure helpers: usage history and burn-rate projection.

const HOUR = 3600_000;
const KEEP_MS = 8 * 24 * HOUR;

/** Add a sample, collapsing samples closer than 60 s together. */
function addSample(history, limits, now = Date.now()) {
  if (!limits) return history;
  const s = {
    t: now,
    five: limits.fiveHour ? round1(limits.fiveHour.pct) : null,
    fiveReset: limits.fiveHour ? limits.fiveHour.resetsAt : null,
    week: limits.sevenDay ? round1(limits.sevenDay.pct) : null,
  };
  const out = history.filter((h) => now - h.t < KEEP_MS);
  const last = out[out.length - 1];
  if (last && now - last.t < 60_000) out[out.length - 1] = s;
  else out.push(s);
  return out;
}

function round1(n) { return Math.round(n * 10) / 10; }

/**
 * Projects when the 5-hour limit hits 100 % from the recent slope inside the
 * current window. Returns null when there is not enough signal.
 */
function projectFiveHour(history, limits, now = Date.now()) {
  const f = limits && limits.fiveHour;
  if (!f || f.pct >= 100) return f && f.pct >= 100 ? { limited: true } : null;
  const windowSamples = history.filter((h) => h.five != null && h.fiveReset && f.resetsAt &&
    Math.abs(h.fiveReset - f.resetsAt) < 120_000 && now - h.t <= 90 * 60_000);
  if (windowSamples.length < 2) return null;
  const first = windowSamples[0];
  const last = windowSamples[windowSamples.length - 1];
  const dt = last.t - first.t;
  const dp = last.five - first.five;
  if (dt < 8 * 60_000 || dp <= 0.5) return { idle: dp <= 0.5 && dt >= 8 * 60_000, ratePerHour: 0 };
  const ratePerMs = dp / dt;
  const hitAt = now + (100 - f.pct) / ratePerMs;
  return {
    ratePerHour: ratePerMs * HOUR,
    hitAt,
    beforeReset: f.resetsAt ? hitAt < f.resetsAt : true,
  };
}

module.exports = { addSample, projectFiveHour };
