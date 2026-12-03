'use strict';
// Reads the Claude Code login (OAuth token) that Claude Code itself saved.
// We only ever READ this file. We never refresh or rewrite the token, because
// refreshing would rotate Claude Code's own login and could sign it out.

const fs = require('fs');
const path = require('path');
const { existingDirs } = require('./claude-paths');

function readCredentials(claudeDirOverride) {
  for (const dir of existingDirs(claudeDirOverride)) {
    const file = path.join(dir, '.credentials.json');
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { continue; }
    try {
      const json = JSON.parse(raw);
      const o = json.claudeAiOauth || json.claude_ai_oauth || null;
      if (!o || !o.accessToken) continue;
      const expiresAt = typeof o.expiresAt === 'number' ? o.expiresAt : Date.parse(o.expiresAt) || null;
      return {
        file,
        accessToken: o.accessToken,
        expiresAt,
        expired: expiresAt ? Date.now() > expiresAt - 30_000 : false,
        plan: normalisePlan(o.subscriptionType || o.subscription_type || null),
        rateLimitTier: o.rateLimitTier || null,
      };
    } catch {
      continue;
    }
  }
  return null;
}

function normalisePlan(p) {
  if (!p) return null;
  const s = String(p).toLowerCase();
  if (s.includes('max')) return 'Max';
  if (s.includes('pro')) return 'Pro';
  if (s.includes('team')) return 'Team';
  if (s.includes('enterprise')) return 'Enterprise';
  if (s.includes('free')) return 'Free';
  return p;
}

module.exports = { readCredentials, normalisePlan };
