// The pilot's rules. Defaults come from the committee's brief; Karthik can change them by email, but only inside
// hard bounds. Some things can never be changed by email (no margin, no shorting, a news reason for every buy,
// a stop-loss on every position, paper account only).
import { hhmm } from './time.js';

export const SECTORS = ['technology', 'healthcare', 'financials', 'energy', 'consumer_discretionary', 'consumer_staples',
  'industrials', 'materials', 'utilities', 'real_estate', 'communication_services', 'crypto_related', 'other'];
export const SOURCES = ['sec_8k', 'benzinga', 'globenewswire', 'prnewswire'];

export const DEFAULT_RULES = Object.freeze({
  maxPositionPct: 10,        // no single stock above this share of equity
  targetPositionPct: 5,      // normal entry size; scaled by conviction, never above entryCapPct()
  maxHoldDays: 3,            // trading days, entry day counts as day 1
  minCashPct: 10,            // cash floor: never spend below this share of equity
  maxNewTradesPerDay: 8,
  maxOpenPositions: 12,
  stopLossPct: 4,
  takeProfitPct: 8,
  entryStartET: '09:45',
  entryEndET: '15:30',
  minPrice: 5,
  minAvgVolume: 500000,
  scoreThreshold: 0.45,
  dailyLossBrakePct: 3,
  killDrawdownPct: 8,
  blockedSymbols: [],
  blockedSectors: [],
  blockedSources: [],
  paused: false,
  guidance: [],              // free-text conditions from Karthik that do not map to a number; given to the judge
});

// [min, max] for numbers; validators for the rest. Anything outside → not applied, and the reply says why.
const NUM_BOUNDS = {
  maxPositionPct: [1, 20], targetPositionPct: [0.5, 20], maxHoldDays: [1, 3], minCashPct: [5, 100],
  maxNewTradesPerDay: [0, 15], maxOpenPositions: [0, 20], stopLossPct: [1, 15], takeProfitPct: [1, 30],
  minPrice: [1, 1000], minAvgVolume: [0, 50_000_000], scoreThreshold: [0.3, 0.95],
  dailyLossBrakePct: [0.5, 10], killDrawdownPct: [1, 20],
};
const INTEGER_KEYS = new Set(['maxHoldDays', 'maxNewTradesPerDay', 'maxOpenPositions', 'minAvgVolume']);
const WHY = {
  maxHoldDays: 'the committee requires every position to be sold within three trading days',
  minCashPct: 'the account must never run out of cash, so at least 5% always stays in cash',
  maxPositionPct: 'a single stock above 20% would bring back the single-bad-decision risk the committee fears',
};

export const RULE_LABELS = {
  maxPositionPct: 'Max position (% of portfolio)', targetPositionPct: 'Normal trade size (% of portfolio)',
  maxHoldDays: 'Max holding (trading days)', minCashPct: 'Cash floor (% of portfolio)',
  maxNewTradesPerDay: 'New trades per day (max)', maxOpenPositions: 'Open positions (max)',
  stopLossPct: 'Stop-loss (%)', takeProfitPct: 'Take-profit (%)', entryStartET: 'First entry (ET)', entryEndET: 'Last entry (ET)',
  minPrice: 'Min share price ($)', minAvgVolume: 'Min avg daily volume', scoreThreshold: 'Conviction threshold',
  dailyLossBrakePct: 'Daily loss brake (%)', killDrawdownPct: 'Pilot stop (drawdown %)', blockedSymbols: 'Blocked tickers',
  blockedSectors: 'Blocked sectors', blockedSources: 'Ignored sources', paused: 'New trades paused', guidance: 'Other conditions',
};

/** The largest single entry: below the cap so normal price drift cannot push a holding over it. */
export const entryCapPct = (r) => Math.min(8, r.maxPositionPct * 0.8);

const SYMBOL_RE = /^[A-Z]{1,5}([.-][A-Z])?$/;

function checkValue(key, value, current) {
  const name = RULE_LABELS[key] || key;
  if (key in NUM_BOUNDS) {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value.replace(/[%$,\s]/g, '')) : value;
    if (typeof n !== 'number' || !Number.isFinite(n)) return { error: `${name} must be a number, got ${JSON.stringify(value)}` };
    if (n < 0) return { error: `${name} cannot be negative (${n})` };
    if (INTEGER_KEYS.has(key) && !Number.isInteger(n)) return { error: `${name} must be a whole number (${n})` };
    const [lo, hi] = NUM_BOUNDS[key];
    if (n < lo || n > hi) return { error: `${name} must be between ${lo} and ${hi} (asked: ${n})${WHY[key] ? `: ${WHY[key]}` : ''}` };
    return { value: n };
  }
  if (key === 'entryStartET' || key === 'entryEndET') {
    let m;
    try { m = hhmm(value); } catch (e) { return { error: e.message }; }
    if (m < hhmm('09:30') || m > hhmm('16:00')) return { error: `${name} must be inside US market hours, 09:30 to 16:00 ET (asked: ${value})` };
    return { value: String(value).trim() };
  }
  if (key === 'paused') {
    if (typeof value !== 'boolean') return { error: `paused must be true or false, got ${JSON.stringify(value)}` };
    return { value };
  }
  if (key === 'blockedSymbols') {
    if (!Array.isArray(value)) return { error: 'blockedSymbols must be a list of tickers' };
    const up = [...new Set(value.map((s) => String(s).trim().toUpperCase()))];
    const bad = up.filter((s) => !SYMBOL_RE.test(s));
    if (bad.length) return { error: `not valid tickers: ${bad.join(', ')}` };
    return { value: up };
  }
  if (key === 'blockedSectors') {
    if (!Array.isArray(value)) return { error: 'blockedSectors must be a list' };
    const v = [...new Set(value.map((s) => String(s).trim().toLowerCase()))];
    const bad = v.filter((s) => !SECTORS.includes(s));
    if (bad.length) return { error: `unknown sectors: ${bad.join(', ')} (known: ${SECTORS.join(', ')})` };
    return { value: v };
  }
  if (key === 'blockedSources') {
    if (!Array.isArray(value)) return { error: 'blockedSources must be a list' };
    const v = [...new Set(value.map((s) => String(s).trim().toLowerCase()))];
    const bad = v.filter((s) => !SOURCES.includes(s));
    if (bad.length) return { error: `unknown sources: ${bad.join(', ')} (known: ${SOURCES.join(', ')})` };
    if (v.length >= SOURCES.length) return { error: 'cannot ignore every news source: no trade could have a news reason' };
    return { value: v };
  }
  if (key === 'guidance') {
    if (!Array.isArray(value) || value.some((g) => typeof g !== 'string' || !g.trim())) return { error: 'guidance must be a list of sentences' };
    return { value: [...(current.guidance || []), ...value.map((g) => g.trim().slice(0, 300))].slice(-10) };
  }
  return { error: `unknown rule: ${name}` };
}

/**
 * Validate a patch against the current rules. Never throws for bad values: returns what was applied and
 * what was refused (with the reason), so the reply email can say both. Throws only if `patch` is not an object.
 */
export function applyPatch(current, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('patch must be an object');
  const next = { ...current };
  const applied = {};
  const refused = [];
  for (const [key, raw] of Object.entries(patch)) {
    if (raw === undefined || raw === null) continue;
    if (!(key in DEFAULT_RULES)) { refused.push({ key, value: raw, why: `unknown rule: ${key}` }); continue; }
    const r = checkValue(key, raw, current);
    if (r.error) { refused.push({ key, value: raw, why: r.error }); continue; }
    if (JSON.stringify(current[key]) === JSON.stringify(r.value)) continue;
    next[key] = r.value;
    applied[key] = { from: current[key], to: r.value };
  }
  // Cross-field checks: the combined result must still be coherent.
  const cross = [];
  if (next.targetPositionPct > next.maxPositionPct) cross.push(['targetPositionPct', `normal trade size (${next.targetPositionPct}%) cannot exceed the max position (${next.maxPositionPct}%)`]);
  if (hhmm(next.entryStartET) >= hhmm(next.entryEndET)) cross.push(['entryEndET', `the last entry time (${next.entryEndET}) must be after the first (${next.entryStartET})`]);
  for (const [key, why] of cross) {
    if (applied[key]) { next[key] = current[key]; delete applied[key]; refused.push({ key, value: patch[key], why }); }
    else if (key === 'targetPositionPct' && applied.maxPositionPct) {
      // Cap shrank below the normal size: bring the size down with it rather than refusing the cap.
      next.targetPositionPct = Math.max(0.5, +(next.maxPositionPct * 0.6).toFixed(2));
      applied.targetPositionPct = { from: current.targetPositionPct, to: next.targetPositionPct };
    } else if (key === 'entryEndET') {
      const k = applied.entryStartET ? 'entryStartET' : 'entryEndET';
      next[k] = current[k]; delete applied[k]; refused.push({ key: k, value: patch[k], why });
    }
  }
  return { rules: next, applied, refused };
}

/** Human wording for a rule value. */
export function showRule(key, v) {
  if (Array.isArray(v)) return v.length ? v.join(', ') : 'none';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (/Pct$/.test(key)) return `${v}%`;
  if (key === 'minPrice') return `$${v}`;
  if (key === 'minAvgVolume') return Number(v).toLocaleString('en-US');
  return String(v);
}
