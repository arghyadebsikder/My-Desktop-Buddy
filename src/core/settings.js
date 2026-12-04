// Tiny JSON-backed settings + state store, namespaced per module.
// Saves go through core/safeio (fsync, backups, recovery), so a power cut or a forced close never costs data.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const safeio = require('./safeio');

const DEBOUNCE_MS = 250;
const MAX_WAIT_MS = 2000; // a busy writer still reaches the disk at least this often

class JsonStore extends EventEmitter {
  constructor(file) {
    super();
    this.file = file;
    this.data = {};
    this.timer = null;
    this.firstDirty = 0;
    this.dirty = false;
    const r = safeio.readJson(file);
    this.data = (r.data && typeof r.data === 'object') ? r.data : {};
    this.loadedFrom = r.source;
    // Data came back from a backup: write it straight into the main file again.
    if (r.recovered) { this.dirty = true; this.flush(); }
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
    this.dirty = true;
    const t = Date.now();
    if (!this.firstDirty) this.firstDirty = t;
    clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, this.firstDirty + MAX_WAIT_MS - t));
    this.timer = setTimeout(() => this.flush(), wait);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    this.firstDirty = 0;
    if (!this.dirty) return;
    try {
      safeio.writeJson(this.file, JSON.stringify(this.data, null, 2));
      this.dirty = false;
    } catch (e) {
      console.error('[store] save failed', this.file, e);
      this.timer = setTimeout(() => this.flush(), 5000); // try again; the data stays in memory meanwhile
    }
  }
}

const dir = () => require('electron').app.getPath('userData');
let settings, state;
module.exports = {
  JsonStore,
  init() {
    settings = new JsonStore(path.join(dir(), 'settings.json'));
    state = new JsonStore(path.join(dir(), 'state.json'));
    return { settings, state };
  },
  get settings() { return settings; },
  get state() { return state; },
  flushAll() { settings && settings.flush(); state && state.flush(); },
};
