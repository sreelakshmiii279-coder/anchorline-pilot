// Time helpers. Everything market-related is in US Eastern time (ET); reports also show India time (IST).
const ET = 'America/New_York';
const IST = 'Asia/Kolkata';

function parts(date, timeZone) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hh: Number(p.hour), mm: Number(p.minute), minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** { day: 'YYYY-MM-DD', hh, mm, minutes } in New York time */
export const et = (date = new Date()) => parts(date, ET);
export const ist = (date = new Date()) => parts(date, IST);

/** 'HH:MM' → minutes since midnight. Throws on anything else. */
export function hhmm(s) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(s ?? '').trim());
  if (!m) throw new Error(`not a time (HH:MM, 24-hour): ${s}`);
  return Number(m[1]) * 60 + Number(m[2]);
}
export const fmtHHMM = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

const fmt = (date, timeZone, opts) => new Intl.DateTimeFormat('en-GB', { timeZone, ...opts }).format(date);
export const fmtET = (d) => `${fmt(new Date(d), ET, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} ET`;
export const fmtIST = (d) => `${fmt(new Date(d), IST, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} IST`;
export const fmtDay = (day) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${day}T12:00:00Z`));

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s) => DAY_RE.test(String(s)) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/**
 * Trading-day arithmetic over a sorted list of trading days ('YYYY-MM-DD').
 * addTradingDays(cal, '2026-12-14', 2) → '2026-12-16'. If `day` is not a trading day, counting starts from the next one.
 */
export function addTradingDays(calendar, day, n) {
  if (!isDay(day)) throw new Error(`bad day: ${day}`);
  if (!Number.isInteger(n) || n < 0) throw new Error(`bad trading-day count: ${n}`);
  const days = [...calendar].sort();
  let i = days.findIndex((d) => d >= day);
  if (i < 0) throw new Error(`calendar does not reach ${day}`);
  i += n;
  if (i >= days.length) throw new Error(`calendar too short for ${day} + ${n}`);
  return days[i];
}

/** Number of trading days from a to b, counting both ends (a=b → 1). */
export function tradingDaysBetween(calendar, a, b) {
  return calendar.filter((d) => d >= a && d <= b).length;
}

/**
 * Last trading day a position opened on `entryDay` may be held. "Within N trading days" is read conservatively:
 * the entry day counts as day 1, so N=3 bought Monday → sell by Wednesday. Never later than the pilot's last day.
 */
export function exitDeadline(calendar, entryDay, maxHoldDays, pilotEnd) {
  const d = addTradingDays(calendar, entryDay, Math.max(0, maxHoldDays - 1));
  return pilotEnd && d > pilotEnd ? pilotEnd : d;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
