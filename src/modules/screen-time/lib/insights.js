'use strict';
// Short, plain-language observations for the popup ("recommended things"). Each is
// { tone: 'good' | 'warn' | 'info', text }. Only the most useful few are shown.

const { ScreenStore } = require('./store');

function dur(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}
const clock = (hour) => { const h = ((hour % 24) + 24) % 24; return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`; };
const pct = (a, b) => Math.round(Math.abs(a - b) / b * 100);

function build({ store, status, S, now, todayKey, startHour }) {
  const out = [];
  const rec = store.day(todayKey) || { t: 0, h: new Array(24).fill(0), a: {}, s: 0 };
  const today = rec.t;
  const sessionSec = status ? status.sessionSec : 0;
  const breakSec = (Number(S.breakEveryMin) || 60) * 60;

  if (S.breakEnabled !== false && sessionSec >= breakSec) {
    out.push({ tone: 'warn', text: `You have been at the screen for ${dur(sessionSec)} without a break. Stand up, stretch and look at something far away for a few minutes.` });
  } else if (sessionSec >= breakSec * 0.75 && S.breakEnabled !== false) {
    out.push({ tone: 'info', text: `A break is coming up: you have been going for ${dur(sessionSec)}.` });
  }

  if (S.limitEnabled && Number(S.limitHours) > 0) {
    const limit = Number(S.limitHours) * 3600;
    if (today >= limit) out.push({ tone: 'warn', text: `You are ${dur(today - limit)} over your daily limit of ${dur(limit)}. Time to wrap up.` });
    else if (today >= limit * 0.8) out.push({ tone: 'info', text: `${dur(limit - today)} left before your daily limit of ${dur(limit)}.` });
    const streak = store.streakUnder(todayKey, limit);
    if (streak >= 2) out.push({ tone: 'good', text: `${streak} days in a row within your limit. Keep it up.` });
  }

  if (today >= 300) {
    const y = store.yesterdaySoFar(now, startHour);
    if (y != null && y >= 600) {
      const p = pct(today, y);
      if (today > y * 1.15 && p >= 10) out.push({ tone: 'info', text: `${p}% more than yesterday at this time (${dur(today - y)} more).` });
      else if (today < y * 0.85 && p >= 10) out.push({ tone: 'good', text: `${p}% less than yesterday at this time (${dur(y - today)} less).` });
    }
    const avg = store.recentAverage(todayKey, 7);
    if (avg && avg.days >= 3 && today > avg.avg * 1.1 && today >= 3600) {
      out.push({ tone: 'info', text: `Already past your daily average of ${dur(avg.avg)} for the last ${avg.days} days.` });
    }
    const topApp = Object.entries(rec.a || {}).filter(([k]) => k !== '_other').sort((a, b) => b[1] - a[1])[0];
    if (topApp && today >= 1800) {
      const share = Math.round(topApp[1] / today * 100);
      if (share >= 40) out.push({ tone: 'info', text: `${store.appName(topApp[0])} takes ${share}% of your day so far (${dur(topApp[1])}).` });
    }
    const bh = ScreenStore.busiestHour(rec);
    if (bh && bh.secs >= 1500) out.push({ tone: 'info', text: `Your busiest hour today was ${clock(startHour + bh.hour)} to ${clock(startHour + bh.hour + 1)} (${dur(bh.secs)}).` });
  }

  const thisWeek = store.weekTotal(todayKey, S.weekStart || 'mon', 0);
  const lastWeek = store.weekTotal(todayKey, S.weekStart || 'mon', 1);
  if (lastWeek >= 3600 && thisWeek >= 3600) {
    // Compare the same number of days: only meaningful once the week is a few days old.
    const sinceMon = ((new Date(now).getDay() - ({ sun: 0, mon: 1, sat: 6 }[S.weekStart || 'mon'] ?? 1) + 7) % 7) + 1;
    if (sinceMon >= 4) {
      const projected = thisWeek / sinceMon * 7;
      const p = pct(projected, lastWeek);
      if (p >= 10) out.push({ tone: projected > lastWeek ? 'info' : 'good', text: `This week is on track to be ${p}% ${projected > lastWeek ? 'more' : 'less'} screen time than last week.` });
    }
  }

  if (!out.length) {
    out.push({ tone: 'info', text: today < 300 ? 'Tips and trends appear here once you have a few minutes of screen time.' : 'Nothing unusual today. A short break every hour keeps your eyes and back happy.' });
  }
  // Warnings first, then good news, then the rest.
  const rank = { warn: 0, good: 1, info: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]).slice(0, 4);
}

module.exports = { build, dur };
