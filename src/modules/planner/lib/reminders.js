'use strict';
// Reminders of a planner item. One item can have many, each with its own timing and style.
//   { id, type: 'before',   amount: 10, unit: 'min'|'hour'|'day'|'week', style, nag }   10 minutes before the deadline (0 = at the deadline)
//   { id, type: 'onDay',    days: 1, at: '09:00', style, nag }                          1 day before the deadline, at 9:00 (0 = on the day)
//   { id, type: 'absolute', at: <ms>, style, nag }                                      at one exact date and time
//   style: 'popup' (card on the screen), 'notification' (Windows notification) or 'both'
//   nag:   minutes; asks again every so often until you answer (0 = once)
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./dates') : root.PlannerDates);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlannerReminders = api;
})(typeof self !== 'undefined' ? self : this, function (D) {
  const UNIT_MS = { min: D.MIN, hour: D.HOUR, day: D.DAY, week: 7 * D.DAY };
  const UNITS = Object.keys(UNIT_MS);
  const STYLES = ['popup', 'notification', 'both'];
  const TYPES = ['before', 'onDay', 'absolute'];
  const MAX_REMINDERS = 30;

  let seq = 0;
  const uid = (p = 'r') => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  function clean(r) {
    if (!r || !TYPES.includes(r.type)) return null;
    const out = { id: typeof r.id === 'string' && r.id ? r.id.slice(0, 40) : uid(), type: r.type, style: STYLES.includes(r.style) ? r.style : 'both', nag: Math.min(240, Math.max(0, Math.round(Number(r.nag)) || 0)) };
    if (r.type === 'before') {
      out.amount = Math.min(9999, Math.max(0, Math.round(Number(r.amount)) || 0));
      out.unit = UNITS.includes(r.unit) ? r.unit : 'min';
    } else if (r.type === 'onDay') {
      out.days = Math.min(365, Math.max(0, Math.round(Number(r.days)) || 0));
      out.at = D.isTime(r.at) ? r.at : '09:00';
    } else {
      const at = Number(r.at);
      if (!Number.isFinite(at) || at <= 0) return null;
      out.at = Math.round(at);
    }
    return out;
  }
  const cleanList = (list) => (Array.isArray(list) ? list : []).map(clean).filter(Boolean).slice(0, MAX_REMINDERS);

  // When a reminder goes off for this item (ms), or null when it cannot (a relative reminder on an item without a date).
  function fireAt(item, rem) {
    if (rem.type === 'absolute') return rem.at;
    if (!item.date || !D.isKey(item.date)) return null;
    if (rem.type === 'before') {
      const due = D.dueMs(item);
      return due == null ? null : due - rem.amount * UNIT_MS[rem.unit];
    }
    return D.atMs(D.addDays(item.date, -rem.days), rem.at);
  }

  const UNIT_WORD = { min: 'minute', hour: 'hour', day: 'day', week: 'week' };
  function describe(rem) {
    if (rem.type === 'before') {
      if (!rem.amount) return 'At the deadline';
      return `${rem.amount} ${UNIT_WORD[rem.unit]}${rem.amount === 1 ? '' : 's'} before`;
    }
    if (rem.type === 'onDay') {
      const t = D.timeLabel(rem.at);
      return rem.days === 0 ? `On the day at ${t}` : `${rem.days} day${rem.days === 1 ? '' : 's'} before at ${t}`;
    }
    const d = new Date(rem.at);
    return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }
  const styleLabel = (s) => ({ popup: 'Pop-up', notification: 'Notification', both: 'Pop-up + notification' }[s] || 'Pop-up + notification');

  // Ready-made sets for a new item. `hasTime` false means an all-day deadline.
  const PRESETS = ['none', 'basic', 'standard', 'thorough'];
  const PRESET_LABEL = { none: 'No reminders', basic: 'At the deadline', standard: 'Day before, 1 hour and 10 minutes before', thorough: 'Several days ahead, then closer and closer' };
  function preset(name, hasTime = true) {
    const b = (amount, unit, style, nag = 0) => ({ type: 'before', amount, unit, style, nag });
    const o = (days, at, style, nag = 0) => ({ type: 'onDay', days, at, style, nag });
    let list = [];
    if (hasTime) {
      if (name === 'basic') list = [b(0, 'min', 'both')];
      else if (name === 'standard') list = [o(1, '09:00', 'notification'), b(1, 'hour', 'both'), b(10, 'min', 'popup')];
      else if (name === 'thorough') list = [o(3, '09:00', 'notification'), o(1, '18:00', 'notification'), o(0, '08:00', 'both'), b(1, 'hour', 'both', 10), b(10, 'min', 'popup', 5), b(0, 'min', 'popup', 5)];
    } else if (name === 'basic') list = [o(0, '09:00', 'both')];
    else if (name === 'standard') list = [o(1, '18:00', 'notification'), o(0, '09:00', 'both')];
    else if (name === 'thorough') list = [o(3, '09:00', 'notification'), o(1, '18:00', 'both'), o(0, '08:00', 'both'), o(0, '18:00', 'popup', 15)];
    return cleanList(list);
  }

  return { UNIT_MS, UNITS, STYLES, TYPES, MAX_REMINDERS, PRESETS, PRESET_LABEL, uid, clean, cleanList, fireAt, describe, styleLabel, preset };
});
