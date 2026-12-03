// Tiny JSON-backed settings + state store, namespaced per module.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

class JsonStore extends EventEmitter {
  constructor(file) {
    super();
    this.file = file;
    this.data = {};
    this.timer = null;
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { this.data = {}; }
  }
  ns(id, defaults = {}) {
    this.data[id] = { ...defaults, ...(this.data[id] || {}) };
    return this.data[id];
  }
  get(id) { return this.data[id] || {}; }
  set(id, patch) {
    const before = this.data[id] || {};
    const after = { ...before, ...patch };
    this.data[id] = after;
    this.save();
    const changed = Object.keys(patch).filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    if (changed.length) this.emit('change', id, after, changed);
    return after;
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 250);
  }
  flush() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('[store] save failed', this.file, e); }
  }
}

const dir = () => app.getPath('userData');
let settings, state;
module.exports = {
  init() {
    settings = new JsonStore(path.join(dir(), 'settings.json'));
    state = new JsonStore(path.join(dir(), 'state.json'));
    return { settings, state };
  },
  get settings() { return settings; },
  get state() { return state; },
  flushAll() { settings && settings.flush(); state && state.flush(); },
};
