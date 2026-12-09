// Small, safe status read for the page chrome: pilot day strip, market state, latest decisions for the ticker.
// Never throws: the header must render even if the database is unreachable.
import { closeMinutes, PILOT_START, PILOT_END } from './store';
import { recentDecisions } from './data';
import { et, fmtDay } from './time';

/** ET wall-clock (day + minutes) → Date, working out the New York offset for that day (handles EST/EDT). */
function etToDate(day, minutes) {
  let guess = new Date(Date.parse(`${day}T00:00:00Z`) + (minutes + 300) * 60_000); // assume UTC-5
  const p = et(guess);
  const diff = (Date.parse(`${p.day}T00:00:00Z`) / 60_000 + p.minutes) - (Date.parse(`${day}T00:00:00Z`) / 60_000 + minutes);
  return new Date(guess.getTime() - diff * 60_000);
}
const istTime = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const addDay = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export async function pulse() {
  try {
    const [cal, recent] = await Promise.all([closeMinutes(), recentDecisions(24)]);
    const t = et();
    const start = PILOT_START(), end = PILOT_END();
    const days = [];
    for (let d = start; d <= end; d = addDay(d, 1)) {
      const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
      if (cal.size ? cal.has(d) : wd > 0 && wd < 6) days.push({ day: d, label: fmtDay(d), state: d < t.day ? 'past' : d === t.day ? 'today' : 'next' });
    }
    const s = cal.get(t.day);
    const open = !!s && t.minutes >= s.open && t.minutes < s.close;
    let nextOpen = null;
    if (!open) {
      const keys = [...cal.keys()].sort();
      const nd = keys.find((d) => d > t.day || (d === t.day && t.minutes < cal.get(d).open));
      if (nd) nextOpen = { day: nd, ist: istTime(etToDate(nd, cal.get(nd).open)), label: fmtDay(nd) };
    }
    const phase = t.day < start ? 'before' : t.day > end ? 'done' : 'live';
    const dayNo = days.findIndex((d) => d.day === t.day) + 1;
    const daysToStart = phase === 'before' ? Math.round((Date.parse(`${start}T00:00:00Z`) - Date.parse(`${t.day}T00:00:00Z`)) / 86_400_000) : 0;
    const ticker = recent.filter((r) => r.symbol && r.stage !== 'filter').slice(0, 16).map((r) => ({
      id: r.id, symbol: r.symbol, outcome: r.outcome, score: r.score === null ? null : Number(r.score),
      headline: String(r.headline || '').slice(0, 70),
    }));
    return { phase, days, dayNo, daysToStart, open, nextOpen, ticker };
  } catch {
    return null;
  }
}
