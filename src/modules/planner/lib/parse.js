'use strict';
// Quick add: turns a sentence into an item.
//   "Physics quiz friday 3pm !!"      -> quiz, next Friday, 15:00, priority 2
//   "Submit report in 3 days #uni"    -> task, 3 days from now (all day), tag uni
//   "Gym every monday 6:30pm"         -> repeats every week on Monday
// Everything it understood is listed in `chips` so the UI can show it before saving.
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? { D: require('./dates'), R: require('./recur') } : { D: root.PlannerDates, R: root.PlannerRecur });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlannerParse = api;
})(typeof self !== 'undefined' ? self : this, function ({ D, R }) {
  const WEEKDAYS = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
  const KINDS = [
    ['quiz', /\b(quiz|quizzes)\b/i], ['exam', /\b(exam|exams|midterm|final exam|test)\b/i], ['presentation', /\b(presentation|present|slides|demo)\b/i],
    ['assignment', /\b(assignment|homework|hw|lab report|essay|report)\b/i], ['project', /\b(project)\b/i], ['meeting', /\b(meeting|call|interview|appointment)\b/i],
  ];
  const wdRe = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
  const moRe = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const weekday = (s) => { const k = s.toLowerCase(); return WEEKDAYS[k] != null ? WEEKDAYS[k] : WEEKDAYS[k.slice(0, 3)]; };
  const month = (s) => { const k = s.toLowerCase(); return MONTHS[k] != null ? MONTHS[k] : MONTHS[k.slice(0, 3)]; };
  const hhmm = (h, m) => `${D.pad(h)}:${D.pad(m)}`;

  function parse(text, now = Date.now()) {
    const original = String(text || '');
    let s = ' ' + original + ' ';
    const out = { title: '', date: null, time: null, kind: null, priority: 0, tags: [], repeat: null, chips: [] };
    const today = D.todayKey(now);
    const nowDate = new Date(now);
    // Finds the first match, removes it from the text and returns the match.
    const take = (re) => { const m = re.exec(s); if (!m) return null; s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); return m; };
    const chip = (kind, label) => out.chips.push({ kind, label });

    // tags and priority
    let m;
    while ((m = take(/\s#([\w-]{1,30})(?=\s)/))) out.tags.push(m[1].toLowerCase());
    if ((m = take(/\s!(high|urgent|med|medium|low)(?=\s)/i))) out.priority = { high: 3, urgent: 3, med: 2, medium: 2, low: 1 }[m[1].toLowerCase()];
    else if ((m = take(/\s(!{1,3})(?=\s)/))) out.priority = m[1].length;

    // repeat
    if ((m = take(new RegExp(`\\severy\\s+(\\d+)\\s*(day|week|month|year)s?(?=\\s)`, 'i')))) out.repeat = { freq: { day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' }[m[2].toLowerCase()], every: Number(m[1]) };
    else if ((m = take(new RegExp(`\\severy\\s+${wdRe}(?=\\s)`, 'i')))) out.repeat = { freq: 'weekly', every: 1, days: [weekday(m[1])] };
    else if ((m = take(/\severy\s+weekday(?=\s)/i))) out.repeat = { freq: 'weekly', every: 1, days: [1, 2, 3, 4, 5] };
    else if ((m = take(/\s(?:every\s+(day|week|month|year)|(daily|weekly|monthly|yearly))(?=\s)/i))) {
      const w = (m[1] || m[2]).toLowerCase();
      out.repeat = { freq: { day: 'daily', daily: 'daily', week: 'weekly', weekly: 'weekly', month: 'monthly', monthly: 'monthly', year: 'yearly', yearly: 'yearly' }[w], every: 1 };
    }

    // "in 2 hours", "in 30 min": a moment from now
    let rel = null;
    if ((m = take(/\sin\s+(\d{1,3})\s*(minutes?|mins?|hours?|hrs?|h)(?=\s)/i))) {
      const n = Number(m[1]);
      const ms = /^(m)/i.test(m[2]) ? n * D.MIN : n * D.HOUR;
      rel = new Date(now + ms);
    }

    // time of day
    let time = null;
    if (!rel) {
      if ((m = take(/\s(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?=\s|$|[,.])/i))) {
        let h = Number(m[1]) % 12; if (/p/i.test(m[3])) h += 12;
        if (Number(m[1]) >= 1 && Number(m[1]) <= 12) time = hhmm(h, Number(m[2] || 0));
      } else if ((m = take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s|[,.])/))) time = hhmm(Number(m[1]), Number(m[2]));
      else if ((m = take(/\s(noon|midday)(?=\s)/i))) time = '12:00';
      else if ((m = take(/\s(midnight)(?=\s)/i))) time = '23:59';
      else if ((m = take(/\s(eod|end of day)(?=\s)/i))) time = '17:00';
      else if ((m = take(/\s(tonight)(?=\s)/i))) { time = '20:00'; out.date = today; }
      else if ((m = take(/\sat\s+(\d{1,2})(?=\s)/i))) { const h = Number(m[1]); if (h >= 1 && h <= 23) time = hhmm(h >= 1 && h <= 6 ? h + 12 : h, 0); }
    }

    // date
    if (rel) { out.date = D.dayKey(rel); out.time = hhmm(rel.getHours(), rel.getMinutes()); }
    else if (!out.date) {
      if ((m = take(/\s(\d{4}-\d{2}-\d{2})(?=\s)/)) && D.isKey(m[1])) out.date = m[1];
      else if ((m = take(/\s(?:the\s+)?day\s+after\s+tomorrow(?=\s)/i))) out.date = D.addDays(today, 2);
      else if ((m = take(/\s(tomorrow|tmrw|tmr)(?=\s)/i))) out.date = D.addDays(today, 1);
      else if ((m = take(/\s(today|tod)(?=\s)/i))) out.date = today;
      else if ((m = take(/\snext\s+week(?=\s)/i))) out.date = D.addDays(D.weekStart(today, 1), 7);
      else if ((m = take(/\snext\s+month(?=\s)/i))) { const d = new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, Math.min(nowDate.getDate(), 28)); out.date = D.dayKey(d); }
      else if ((m = take(/\sin\s+(\d{1,3})\s*(days?|weeks?|months?)(?=\s)/i))) {
        const n = Number(m[1]), u = m[2].toLowerCase();
        if (u.startsWith('day')) out.date = D.addDays(today, n);
        else if (u.startsWith('week')) out.date = D.addDays(today, n * 7);
        else out.date = D.dayKey(new Date(nowDate.getFullYear(), nowDate.getMonth() + n, nowDate.getDate()));
      } else if ((m = take(new RegExp(`\\s(?:(next|this|on)\\s+)?${wdRe}(?=\\s)`, 'i')))) {
        const w = weekday(m[2]);
        const dow = nowDate.getDay();
        if (m[1] && m[1].toLowerCase() === 'next') out.date = D.addDays(D.weekStart(today, 1), 7 + ((w - 1 + 7) % 7));
        else out.date = D.addDays(today, ((w - dow + 7) % 7) || (m[1] && m[1].toLowerCase() === 'this' ? 0 : 7));
      } else {
        let mo = null, day = null, year = null;
        if ((m = take(new RegExp(`\\s(?:on\\s+)?${moRe}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?=\\s)`, 'i')))) { mo = month(m[1]); day = Number(m[2]); year = m[3] ? Number(m[3]) : null; }
        else if ((m = take(new RegExp(`\\s(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${moRe}\\.?(?:,?\\s+(\\d{4}))?(?=\\s)`, 'i')))) { day = Number(m[1]); mo = month(m[2]); year = m[3] ? Number(m[3]) : null; }
        if (mo != null && day >= 1 && day <= 31) {
          let y = year || nowDate.getFullYear();
          let d = new Date(y, mo, day);
          if (!year && D.dayKey(d) < today) d = new Date(y + 1, mo, day);
          out.date = D.dayKey(d);
        }
      }
    }
    if (time) out.time = time;
    const nowHm = hhmm(nowDate.getHours(), nowDate.getMinutes());
    if (out.repeat && !out.date) {
      // "every monday": starts on the next Monday; "every day": starts today (or tomorrow when the time has passed)
      const days = out.repeat.freq === 'weekly' && out.repeat.days;
      for (let i = 0; i <= 7; i++) {
        const k = D.addDays(today, i);
        if ((!days || days.includes(D.parseKey(k).getDay())) && (i > 0 || !out.time || out.time > nowHm)) { out.date = k; break; }
      }
    }
    if (out.time && !out.date) out.date = nowHm < out.time ? today : D.addDays(today, 1);

    // kind from keywords (the word stays in the title: "Physics quiz")
    for (const [k, re] of KINDS) if (re.test(original)) { out.kind = k; break; }

    // title
    let title = s.replace(/\s+/g, ' ').trim();
    for (let i = 0; i < 3; i++) title = title.replace(/\s+(on|at|by|due|for|until|from|every|in|next|this|the)$/i, '').replace(/^(due|by)\s+/i, '');
    title = title.replace(/^[\s,;:\-–]+|[\s,;:\-–]+$/g, '');
    out.title = title || original.trim();

    if (out.kind) chip('kind', out.kind);
    if (out.date) chip('date', D.dayLabel(out.date, now));
    if (out.time) chip('time', D.timeLabel(out.time));
    if (out.repeat) chip('repeat', R.describe(R.clean(out.repeat)));
    if (out.priority) chip('priority', ['', 'Low', 'Medium', 'High'][out.priority] + ' priority');
    for (const t of out.tags) chip('tag', '#' + t);
    return out;
  }

  return { parse };
});
