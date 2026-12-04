'use strict';
// What is due, what is next and what the taskbar ring shows. Pure functions, no Electron.
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? { D: require('./dates'), Rm: require('./reminders') } : { D: root.PlannerDates, Rm: root.PlannerReminders });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlannerEngine = api;
})(typeof self !== 'undefined' ? self : this, function ({ D, Rm }) {
  const isOpen = (it) => !it.done && !it.deleted;

  // Reminders that should go off now (or went off while the app was closed). Each: { item, rem, at, late }
  function dueAlerts(items, now) {
    const out = [];
    for (const item of items) {
      if (!isOpen(item)) continue;
      for (const rem of item.reminders || []) {
        const snooze = item.snoozes && item.snoozes[rem.id];
        if (snooze) { if (snooze <= now) out.push({ item, rem, at: snooze, late: now - snooze, snoozed: true }); continue; }
        const at = Rm.fireAt(item, rem);
        if (at == null || at > now) continue;
        if (item.fired && item.fired[rem.id] === at) continue;
        out.push({ item, rem, at, late: now - at, snoozed: false });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }

  const byDue = (a, b) => (D.dueMs(a) ?? Infinity) - (D.dueMs(b) ?? Infinity) || (b.priority || 0) - (a.priority || 0) || String(a.title).localeCompare(String(b.title));

  // Counts, the next deadline and the two rings for the widget.
  function summary(items, now, { horizonDays = 7 } = {}) {
    const today = D.todayKey(now);
    const open = items.filter(isOpen);
    const dated = open.filter((i) => i.date).sort(byDue);
    const overdue = dated.filter((i) => D.dueMs(i) < now);
    const upcoming = dated.filter((i) => D.dueMs(i) >= now);
    const tomorrow = D.addDays(today, 1);
    const weekEnd = D.addDays(today, 6);
    const doneToday = items.reduce((n, i) => n + (i.deleted ? 0 : (i.completions || []).filter((t) => D.todayKey(t) === today).length), 0);
    const todayOpen = dated.filter((i) => i.date <= today).length; // today's and everything overdue
    const out = {
      now, today, open: open.length, overdue: overdue.length,
      dueToday: dated.filter((i) => i.date === today).length,
      dueTomorrow: dated.filter((i) => i.date === tomorrow).length,
      dueWeek: dated.filter((i) => i.date >= today && i.date <= weekEnd).length,
      undated: open.length - dated.length,
      doneToday, todayOpen,
      next: null, oldestOverdue: null, ring: { pct: 0, level: 'none' }, inner: null,
    };
    const brief = (i) => ({ id: i.id, title: i.title, kind: i.kind, date: i.date, time: i.time, due: D.dueMs(i), priority: i.priority, created: i.created });
    if (overdue.length) {
      out.oldestOverdue = brief(overdue[0]);
      out.ring = { pct: 100, level: 'crit' };
    }
    if (upcoming.length) {
      const n = upcoming[0];
      out.next = brief(n);
      if (!overdue.length) {
        const due = D.dueMs(n), left = due - now;
        const horizon = Math.max(1, horizonDays) * D.DAY;
        const span = Math.min(horizon, Math.max(6 * D.HOUR, due - (n.created || now)));
        out.ring = { pct: Math.max(0, Math.min(100, (1 - left / span) * 100)), level: left <= D.HOUR ? 'crit' : left <= D.DAY ? 'warn' : 'ok' };
      }
    }
    const total = doneToday + todayOpen;
    if (total > 0) out.inner = { pct: (doneToday / total) * 100, done: doneToday, total };
    return out;
  }

  return { isOpen, dueAlerts, byDue, summary };
});
