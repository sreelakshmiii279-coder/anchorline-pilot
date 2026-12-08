// Risk rules as pure functions: sizing, the entry gate, exits. No model is involved in any of this.
import { entryCapPct } from './rules.js';
import { hhmm } from './time.js';
import { trustWeight } from './trust.js';

const num = (x, name) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`${name} must be a number, got ${JSON.stringify(x)}`);
  return x;
};
const pos = (x, name) => { num(x, name); if (x <= 0) throw new Error(`${name} must be above zero, got ${x}`); return x; };
export const round2 = (x) => Math.round(x * 100) / 100;

/** Conviction score in [0, ~1.5]: confidence × materiality/5 × source trust weight × event trust weight. */
export function score({ confidence, materiality, sourceTrust, eventTrust }) {
  num(confidence, 'confidence'); num(materiality, 'materiality'); num(sourceTrust, 'sourceTrust'); num(eventTrust, 'eventTrust');
  if (confidence < 0 || confidence > 1) throw new Error(`confidence must be 0..1, got ${confidence}`);
  if (materiality < 1 || materiality > 5) throw new Error(`materiality must be 1..5, got ${materiality}`);
  return round2(confidence * (materiality / 5) * trustWeight(sourceTrust) * trustWeight(eventTrust) * 100) / 100;
}

/**
 * Threshold after pace: if we are behind the 20-completed-trade pace the bar may drop a little, never below 0.40
 * (or the rule itself if Karthik set it lower). A trade without a good reason is worse than no trade.
 */
export function effectiveThreshold(rules, { completedOrOpen, tradingDaysLeft, target = 20 }) {
  const base = rules.scoreThreshold;
  if (tradingDaysLeft <= 0) return base;
  const needPerDay = Math.max(0, target - completedOrOpen) / tradingDaysLeft;
  if (needPerDay <= 4) return base;
  return Math.max(Math.min(base, 0.4), round2(base - 0.05));
}

/** Is the move since the news too late (chasing) or contradicting (market disagrees)? */
export function marketCheck(movePct) {
  if (movePct === null || movePct === undefined) return { ok: true, note: 'no price reaction measured yet' };
  num(movePct, 'movePct');
  if (movePct > 10) return { ok: false, why: `already up ${movePct.toFixed(1)}% since the news: chasing, not reacting` };
  if (movePct < -3) return { ok: false, why: `down ${movePct.toFixed(1)}% since the "good" news: the market disagrees` };
  return { ok: true, note: `moved ${movePct >= 0 ? '+' : ''}${movePct.toFixed(1)}% since the news` };
}

/**
 * Whether a new entry is allowed right now, and if not, why. All inputs are explicit so this is testable.
 */
export function entryGate(rules, s) {
  const why = [];
  if (!s.pilotActive) why.push('the pilot window is not open');
  if (rules.paused) why.push('new trades are paused by Karthik');
  if (s.killed) why.push(`pilot stop: portfolio down more than ${rules.killDrawdownPct}% from $100,000`);
  if (s.dayPnlPct <= -rules.dailyLossBrakePct) why.push(`daily brake: portfolio down ${(-s.dayPnlPct).toFixed(2)}% today`);
  const start = hhmm(rules.entryStartET);
  const end = Math.min(hhmm(rules.entryEndET), s.isLastDay ? hhmm('14:30') : 24 * 60, s.closeMinutes - 30);
  if (s.minutesET < start || s.minutesET > end) why.push(`outside the entry window (${rules.entryStartET} to ${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')} ET)`);
  if (s.openCount >= rules.maxOpenPositions) why.push(`already ${s.openCount} open positions (max ${rules.maxOpenPositions})`);
  if (s.newToday >= rules.maxNewTradesPerDay) why.push(`already ${s.newToday} new trades today (max ${rules.maxNewTradesPerDay})`);
  return { ok: why.length === 0, why };
}

/** Per-candidate checks that depend on the stock. */
export function candidateGate(rules, c) {
  const why = [];
  if (c.held) why.push(`${c.symbol} is already held`);
  if (rules.blockedSymbols.includes(c.symbol)) why.push(`${c.symbol} is blocked by Karthik`);
  if (c.sector && rules.blockedSectors.includes(c.sector)) why.push(`sector ${c.sector} is blocked by Karthik`);
  if (rules.blockedSources.includes(c.source)) why.push(`source ${c.source} is ignored by Karthik`);
  if (typeof c.price === 'number' && c.price < rules.minPrice) why.push(`price $${c.price} below $${rules.minPrice}`);
  if (typeof c.avgVolume === 'number' && c.avgVolume < rules.minAvgVolume) why.push(`avg volume ${Math.round(c.avgVolume).toLocaleString('en-US')} below ${rules.minAvgVolume.toLocaleString('en-US')}`);
  return { ok: why.length === 0, why };
}

/**
 * Size a buy. Cash floor and position cap are hard limits; conviction scales the size between half and full.
 * Returns { ok, qty, notional, weightPct } or { ok: false, why }.
 */
export function sizeEntry(rules, { equity, cash, reservedCash = 0, price, score: sc, threshold }) {
  pos(equity, 'equity'); num(cash, 'cash'); num(reservedCash, 'reservedCash'); pos(price, 'price'); num(sc, 'score'); pos(threshold, 'threshold');
  if (reservedCash < 0) throw new Error('reservedCash cannot be negative');
  const cap = entryCapPct(rules);
  const wanted = Math.min(cap, rules.targetPositionPct * Math.min(1.6, Math.max(0.5, sc / threshold)));
  const spendable = cash - reservedCash - (rules.minCashPct / 100) * equity;
  const notional = Math.min((wanted / 100) * equity, spendable);
  if (notional < Math.max(price, 500)) return { ok: false, why: `not enough cash above the ${rules.minCashPct}% floor (spendable $${Math.max(0, spendable).toFixed(0)})` };
  const qty = Math.floor(notional / price);
  if (qty < 1) return { ok: false, why: 'one share costs more than the allowed size' };
  const weightPct = (qty * price / equity) * 100;
  if (weightPct > rules.maxPositionPct) return { ok: false, why: `would be ${weightPct.toFixed(1)}% of the portfolio (cap ${rules.maxPositionPct}%)` };
  return { ok: true, qty, notional: round2(qty * price), weightPct: round2(weightPct) };
}

/** Stop-loss and take-profit prices for a long entry at `price`. */
export function bracket(rules, price) {
  pos(price, 'price');
  const stop = round2(price * (1 - rules.stopLossPct / 100));
  const target = round2(price * (1 + rules.takeProfitPct / 100));
  return { stop: Math.min(stop, round2(price - 0.01)), target: Math.max(target, round2(price + 0.01)) };
}

/**
 * Which open positions must be (partly) sold now.
 * trades: [{ id, symbol, deadline }]; weights: { SYMBOL: pct of equity }; now: { day, minutes } in ET.
 * closeMinutesOf(day) → minutes of that day's close (390 + 570 = 960 normally, 780 on half days).
 */
export function exitsDue(rules, { trades, weights = {}, now, closeMinutesOf, pilotEnd }) {
  const out = [];
  for (const t of trades) {
    const close = closeMinutesOf(t.deadline);
    if (now.day > t.deadline || (now.day === t.deadline && now.minutes >= close - 15)) {
      out.push({ id: t.id, symbol: t.symbol, action: 'close', reason: now.day === pilotEnd && t.deadline === pilotEnd ? 'pilot ends today: every trade is completed' : `holding limit: sell by ${t.deadline} (${rules.maxHoldDays} trading days)` });
      continue;
    }
    const w = weights[t.symbol];
    if (typeof w === 'number' && w > rules.maxPositionPct) {
      out.push({ id: t.id, symbol: t.symbol, action: 'trim', toPct: entryCapPct(rules), reason: `grew to ${w.toFixed(1)}% of the portfolio, above the ${rules.maxPositionPct}% cap` });
    }
  }
  return out;
}
