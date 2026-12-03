'use strict';
// Live plan limits (5-hour session and weekly). Anthropic has no public,
// documented API for subscription limits. Two endpoints are known to work and
// are what Claude Code's own /usage screen and claude.ai's Settings > Usage
// page read. Both are undocumented and may change without notice.
//
//  A) Claude Code login:   GET https://api.anthropic.com/api/oauth/usage
//                          Authorization: Bearer <Claude Code OAuth token>
//                          anthropic-beta: oauth-2025-04-20
//  B) claude.ai login:     GET https://claude.ai/api/organizations
//                          GET https://claude.ai/api/organizations/<org>/usage
//                          (cookie session inside this app's own partition)
//
// Both return the same shape:
//  { five_hour: { utilization: 42.0, resets_at: "2026-12-03T15:00:00+00:00" },
//    seven_day: {...}, seven_day_opus: {...}|null, seven_day_sonnet: {...}|null,
//    extra_usage: { is_enabled, monthly_limit, used_credits, utilization, currency } }

const OAUTH_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const WEB_BASE = 'https://claude.ai';
const UA = 'PersonalDesktopApp/1.0 (claude-usage widget)';

class HttpError extends Error {
  constructor(status, message, retryAfterMs) {
    super(message || `HTTP ${status}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs || null;
  }
}

function retryAfter(res) {
  const h = res.headers.get('retry-after');
  if (!h) return null;
  const secs = Number(h);
  if (Number.isFinite(secs)) return secs * 1000;
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, d - Date.now()) : null;
}

function win(w) {
  if (!w || w.utilization == null) return null;
  let pct = Number(w.utilization);
  if (!Number.isFinite(pct)) return null;
  const resetsAt = w.resets_at ? Date.parse(w.resets_at) : null;
  return { pct: Math.max(0, pct), resetsAt: Number.isFinite(resetsAt) ? resetsAt : null };
}

function normaliseUsage(json) {
  if (!json || typeof json !== 'object') throw new Error('Unexpected usage response');
  const extra = json.extra_usage && json.extra_usage.is_enabled
    ? {
        enabled: true,
        // The API reports these in minor units (cents).
        used: Number(json.extra_usage.used_credits || 0) / 100,
        limit: json.extra_usage.monthly_limit != null ? Number(json.extra_usage.monthly_limit) / 100 : null,
        pct: json.extra_usage.utilization != null ? Number(json.extra_usage.utilization) : null,
        currency: json.extra_usage.currency || 'USD',
      }
    : null;
  const out = {
    fiveHour: win(json.five_hour),
    sevenDay: win(json.seven_day),
    sevenDaySonnet: win(json.seven_day_sonnet),
    sevenDayOpus: win(json.seven_day_opus),
    extra,
  };
  if (!out.fiveHour && !out.sevenDay && !out.extra) {
    throw new Error('Your plan did not return any limit data');
  }
  return out;
}

async function fetchOAuthUsage(accessToken, fetchImpl = fetch) {
  const res = await fetchImpl(OAUTH_USAGE_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'anthropic-beta': 'oauth-2025-04-20',
      Accept: 'application/json',
      'User-Agent': UA,
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    const msg = res.status === 401 ? 'Claude Code login expired' :
      res.status === 429 ? 'Rate limited by Anthropic, backing off' : `Usage request failed (${res.status})`;
    throw new HttpError(res.status, msg, retryAfter(res));
  }
  return normaliseUsage(await res.json());
}

// ---- claude.ai (web) ---------------------------------------------------

function pickOrg(orgs) {
  if (!Array.isArray(orgs) || !orgs.length) return null;
  const score = (o) => {
    const caps = (o.capabilities || []).map(String);
    let s = 0;
    if (caps.some((c) => /max/i.test(c))) s += 4;
    if (caps.some((c) => /pro/i.test(c))) s += 3;
    if (caps.includes('chat')) s += 2;
    if (/api/i.test(o.billing_type || '') ) s -= 2;
    return s;
  };
  return [...orgs].sort((a, b) => score(b) - score(a))[0];
}

function planFromOrg(org) {
  const caps = (org && org.capabilities || []).map(String).join(' ').toLowerCase();
  if (caps.includes('max')) return 'Max';
  if (caps.includes('pro')) return 'Pro';
  if (caps.includes('raven') || caps.includes('team')) return 'Team';
  return null;
}

/**
 * @param {(path:string)=>Promise<{status:number, retryAfter:string|null, contentType:string, body:string}>} pageFetch
 *   same-origin fetch run inside a real claude.ai page (so cookies and Cloudflare behave like a browser)
 * @param {string|null} cachedOrgId
 */
async function fetchWebUsage(pageFetch, cachedOrgId) {
  const get = async (p) => {
    const r = await pageFetch(p);
    if (r.status >= 200 && r.status < 300) {
      try { return JSON.parse(r.body); } catch { throw new HttpError(502, 'claude.ai sent something unexpected'); }
    }
    const html = /html/i.test(r.contentType || '') || /^\s*</.test(r.body || '');
    if ((r.status === 403 || r.status === 503) && html) {
      const e = new HttpError(r.status, 'claude.ai wants a quick security check. Open Sign in and complete it once.');
      e.challenge = true;
      throw e;
    }
    const msg = r.status === 401 || r.status === 403 ? 'claude.ai sign-in needed' :
      r.status === 429 ? 'Rate limited by claude.ai, backing off' : `claude.ai request failed (${r.status})`;
    const ra = r.retryAfter ? (Number(r.retryAfter) * 1000 || null) : null;
    throw new HttpError(r.status, msg, ra);
  };
  let orgId = cachedOrgId;
  let plan = null;
  if (!orgId) {
    const org = pickOrg(await get('/api/organizations'));
    if (!org) throw new HttpError(401, 'claude.ai sign-in needed');
    orgId = org.uuid || org.id;
    plan = planFromOrg(org);
  }
  const usage = normaliseUsage(await get(`/api/organizations/${encodeURIComponent(orgId)}/usage`));
  return { usage, orgId, plan };
}

module.exports = { fetchOAuthUsage, fetchWebUsage, normaliseUsage, HttpError, pickOrg };
