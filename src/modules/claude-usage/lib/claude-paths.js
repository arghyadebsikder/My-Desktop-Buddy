'use strict';
// Where Claude Code keeps its data on this machine.
// Claude Code uses %USERPROFILE%\.claude on Windows (and ~/.claude elsewhere).
// Newer builds may also use ~/.config/claude, and CLAUDE_CONFIG_DIR overrides both.

const fs = require('fs');
const os = require('os');
const path = require('path');

function candidateDirs(override) {
  const dirs = [];
  if (override && override.trim()) {
    for (const p of override.split(/[;,]/)) if (p.trim()) dirs.push(p.trim());
  }
  if (process.env.CLAUDE_CONFIG_DIR) {
    for (const p of process.env.CLAUDE_CONFIG_DIR.split(/[;,]/)) if (p.trim()) dirs.push(p.trim());
  }
  dirs.push(path.join(os.homedir(), '.claude'));
  dirs.push(path.join(os.homedir(), '.config', 'claude'));
  return [...new Set(dirs.map((d) => path.resolve(d.replace(/^~(?=$|[\\/])/, os.homedir()))))];
}

function existingDirs(override) {
  return candidateDirs(override).filter((d) => {
    try { return fs.statSync(d).isDirectory(); } catch { return false; }
  });
}

module.exports = { candidateDirs, existingDirs };
