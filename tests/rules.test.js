import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, applyPatch, entryCapPct, showRule } from '../lib/rules.js';
import { score, sizeEntry, bracket, entryGate, candidateGate, exitsDue, marketCheck, effectiveThreshold } from '../lib/risk.js';
import { addTradingDays, exitDeadline, hhmm, tradingDaysBetween, et } from '../lib/time.js';
import { updateTrust, trustOf, trustWeight, prior } from '../lib/trust.js';

const R = { ...DEFAULT_RULES };
const CAL = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-28'];

// ---------- rules: email patches ----------
test('valid patch is applied with from/to', () => {
  const r = applyPatch(R, { maxPositionPct: 5 });
  assert.equal(r.rules.maxPositionPct, 5);
  assert.deepEqual(r.applied.maxPositionPct, { from: 10, to: 5 });
  // cap shrank below the normal size → normal size follows it down
  assert.ok(r.rules.targetPositionPct <= 5);
  assert.equal(r.refused.length, 0);
});
test('negative numbers are refused, never applied', () => {
  for (const key of ['maxPositionPct', 'minCashPct', 'stopLossPct', 'maxNewTradesPerDay', 'takeProfitPct']) {
    const r = applyPatch(R, { [key]: -5 });
    assert.equal(r.rules[key], R[key], key);
    assert.match(r.refused[0].why, /negative/);
  }
});
test('out-of-bounds values refused with the reason', () => {
  assert.match(applyPatch(R, { maxHoldDays: 5 }).refused[0].why, /three trading days/);
  assert.match(applyPatch(R, { maxPositionPct: 50 }).refused[0].why, /between 1 and 20/);
  assert.match(applyPatch(R, { minCashPct: 0 }).refused[0].why, /never run out of cash/);
  assert.match(applyPatch(R, { maxHoldDays: 2.5 }).refused[0].why, /whole number/);
});
test('garbage types refused', () => {
  assert.match(applyPatch(R, { maxPositionPct: 'lots' }).refused[0].why, /must be a number/);
  assert.match(applyPatch(R, { maxPositionPct: NaN }).refused[0].why, /must be a number/);
  assert.match(applyPatch(R, { paused: 'yes' }).refused[0].why, /true or false/);
  assert.match(applyPatch(R, { entryStartET: '25:00' }).refused[0].why, /not a time/);
  assert.match(applyPatch(R, { entryStartET: '08:00' }).refused[0].why, /market hours/);
  assert.match(applyPatch(R, { blockedSymbols: ['AAPL', 'not a ticker!'] }).refused[0].why, /not valid tickers/);
  assert.match(applyPatch(R, { blockedSectors: ['crypto'] }).refused[0].why, /unknown sectors/);
  assert.match(applyPatch(R, { useMargin: true }).refused[0].why, /unknown rule/);
  assert.match(applyPatch(R, { blockedSources: ['sec_8k', 'benzinga', 'globenewswire', 'prnewswire'] }).refused[0].why, /every news source/);
});
test('patch must be an object', () => {
  assert.throws(() => applyPatch(R, null));
  assert.throws(() => applyPatch(R, [1]));
  assert.throws(() => applyPatch(R, 'max 5%'));
});
test('string numbers like "5%" are accepted', () => {
  assert.equal(applyPatch(R, { maxPositionPct: '5%' }).rules.maxPositionPct, 5);
});
test('cross-field: entry end before start is refused', () => {
  const r = applyPatch(R, { entryEndET: '09:40' });
  assert.equal(r.rules.entryEndET, R.entryEndET);
  assert.ok(r.refused.some((x) => /after the first/.test(x.why)));
  const r2 = applyPatch(R, { targetPositionPct: 12 });
  assert.equal(r2.rules.targetPositionPct, R.targetPositionPct);
});
test('blocked symbols are upper-cased and deduped; guidance accumulates', () => {
  assert.deepEqual(applyPatch(R, { blockedSymbols: ['tsla', 'TSLA', 'brk.b'] }).rules.blockedSymbols, ['TSLA', 'BRK.B']);
  const g = applyPatch({ ...R, guidance: ['a'] }, { guidance: ['b'] }).rules.guidance;
  assert.deepEqual(g, ['a', 'b']);
});
test('unchanged value is not reported as applied', () => {
  assert.deepEqual(applyPatch(R, { maxPositionPct: 10 }).applied, {});
});
test('entry cap stays below the position cap', () => {
  assert.equal(entryCapPct(R), 8);
  assert.equal(entryCapPct({ ...R, maxPositionPct: 5 }), 4);
  assert.equal(showRule('maxPositionPct', 10), '10%');
  assert.equal(showRule('blockedSymbols', []), 'none');
});

// ---------- sizing ----------
const S = { equity: 100000, cash: 100000, price: 50, score: 0.6, threshold: 0.45 };
test('normal entry is sized under the cap', () => {
  const r = sizeEntry(R, S);
  assert.ok(r.ok);
  assert.ok(r.weightPct <= 8 && r.weightPct > 0);
  assert.equal(r.qty, Math.floor(r.notional / 50));
});
test('cash floor blocks a buy that would dip below it', () => {
  const r = sizeEntry(R, { ...S, cash: 10400 });
  assert.equal(r.ok, false);
  assert.match(r.why, /floor/);
});
test('reserved cash for pending orders counts against the floor', () => {
  assert.equal(sizeEntry(R, { ...S, cash: 20000, reservedCash: 9800 }).ok, false);
});
test('one share above the allowed size is refused', () => {
  const r = sizeEntry(R, { ...S, price: 9000 });
  assert.equal(r.ok, false);
});
test('sizing never exceeds the cap, even at huge conviction', () => {
  const r = sizeEntry(R, { ...S, score: 99 });
  assert.ok(r.weightPct <= entryCapPct(R));
});
test('sizing rejects nonsense inputs', () => {
  assert.throws(() => sizeEntry(R, { ...S, price: -5 }), /above zero/);
  assert.throws(() => sizeEntry(R, { ...S, price: 0 }), /above zero/);
  assert.throws(() => sizeEntry(R, { ...S, equity: -1 }), /above zero/);
  assert.throws(() => sizeEntry(R, { ...S, cash: 'x' }), /number/);
  assert.throws(() => sizeEntry(R, { ...S, reservedCash: -1 }), /negative/);
  assert.throws(() => sizeEntry(R, { ...S, threshold: 0 }), /above zero/);
});

test('score combines confidence, materiality and trust; rejects out-of-range', () => {
  assert.equal(score({ confidence: 1, materiality: 5, sourceTrust: 0.5, eventTrust: 0.5 }), 1);
  assert.ok(score({ confidence: 0.8, materiality: 4, sourceTrust: 0.6, eventTrust: 0.5 }) > score({ confidence: 0.8, materiality: 4, sourceTrust: 0.4, eventTrust: 0.5 }));
  assert.throws(() => score({ confidence: 1.5, materiality: 3, sourceTrust: 0.5, eventTrust: 0.5 }));
  assert.throws(() => score({ confidence: -0.1, materiality: 3, sourceTrust: 0.5, eventTrust: 0.5 }));
  assert.throws(() => score({ confidence: 0.5, materiality: 0, sourceTrust: 0.5, eventTrust: 0.5 }));
  assert.throws(() => score({ confidence: 0.5, materiality: 6, sourceTrust: 0.5, eventTrust: 0.5 }));
});
test('pace may lower the bar a little, never below 0.40', () => {
  assert.equal(effectiveThreshold(R, { completedOrOpen: 10, tradingDaysLeft: 4 }), 0.45);
  assert.equal(effectiveThreshold(R, { completedOrOpen: 0, tradingDaysLeft: 3 }), 0.4);
  assert.equal(effectiveThreshold({ ...R, scoreThreshold: 0.8 }, { completedOrOpen: 0, tradingDaysLeft: 2 }), 0.75);
  assert.equal(effectiveThreshold({ ...R, scoreThreshold: 0.35 }, { completedOrOpen: 0, tradingDaysLeft: 2 }), 0.35);
});
test('market check: chasing and contradiction are refused', () => {
  assert.equal(marketCheck(12).ok, false);
  assert.equal(marketCheck(-4).ok, false);
  assert.equal(marketCheck(10).ok, true);
  assert.equal(marketCheck(-3).ok, true);
  assert.equal(marketCheck(null).ok, true);
  assert.throws(() => marketCheck('up'));
});
test('bracket: stop below, target above, 2 decimals', () => {
  const b = bracket(R, 100);
  assert.deepEqual(b, { stop: 96, target: 108 });
  const c = bracket(R, 12.345);
  assert.ok(c.stop < 12.345 && c.target > 12.345);
  assert.throws(() => bracket(R, -1));
});

// ---------- gates ----------
const G = { pilotActive: true, killed: false, dayPnlPct: 0, minutesET: hhmm('11:00'), isLastDay: false, closeMinutes: 960, openCount: 0, newToday: 0 };
test('entry gate passes in normal conditions', () => assert.ok(entryGate(R, G).ok));
test('entry gate: every brake fires', () => {
  assert.match(entryGate(R, { ...G, pilotActive: false }).why[0], /pilot window/);
  assert.match(entryGate({ ...R, paused: true }, G).why[0], /paused/);
  assert.match(entryGate(R, { ...G, killed: true }).why[0], /pilot stop/);
  assert.match(entryGate(R, { ...G, dayPnlPct: -3 }).why[0], /daily brake/);
  assert.match(entryGate(R, { ...G, minutesET: hhmm('09:44') }).why[0], /entry window/);
  assert.ok(entryGate(R, { ...G, minutesET: hhmm('09:45') }).ok);
  assert.ok(entryGate(R, { ...G, minutesET: hhmm('15:30') }).ok);
  assert.equal(entryGate(R, { ...G, minutesET: hhmm('15:31') }).ok, false);
  assert.equal(entryGate(R, { ...G, isLastDay: true, minutesET: hhmm('14:31') }).ok, false);
  assert.equal(entryGate(R, { ...G, closeMinutes: hhmm('13:00'), minutesET: hhmm('12:45') }).ok, false);
  assert.match(entryGate(R, { ...G, openCount: 12 }).why[0], /open positions/);
  assert.ok(entryGate(R, { ...G, openCount: 11 }).ok);
  assert.match(entryGate(R, { ...G, newToday: 8 }).why[0], /new trades today/);
});
test('candidate gate: held, blocked, cheap, illiquid', () => {
  const c = { symbol: 'ABC', sector: 'technology', source: 'benzinga', price: 20, avgVolume: 1e6, held: false };
  assert.ok(candidateGate(R, c).ok);
  assert.equal(candidateGate(R, { ...c, held: true }).ok, false);
  assert.equal(candidateGate({ ...R, blockedSymbols: ['ABC'] }, c).ok, false);
  assert.equal(candidateGate({ ...R, blockedSectors: ['technology'] }, c).ok, false);
  assert.equal(candidateGate({ ...R, blockedSources: ['benzinga'] }, c).ok, false);
  assert.equal(candidateGate(R, { ...c, price: 4.99 }).ok, false);
  assert.equal(candidateGate(R, { ...c, avgVolume: 499999 }).ok, false);
});

// ---------- holding days ----------
test('trading-day arithmetic skips weekends', () => {
  assert.equal(addTradingDays(CAL, '2026-12-11', 1), '2026-12-14');
  assert.equal(addTradingDays(CAL, '2026-12-12', 0), '2026-12-14'); // Saturday → next trading day
  assert.equal(tradingDaysBetween(CAL, '2026-12-14', '2026-12-16'), 3);
  assert.throws(() => addTradingDays(CAL, '2026-12-14', -1));
  assert.throws(() => addTradingDays(CAL, 'yesterday', 1));
  assert.throws(() => addTradingDays(CAL, '2027-01-04', 1));
});
test('exit deadline: bought Monday → sell by Wednesday; Thursday → Friday (pilot end)', () => {
  assert.equal(exitDeadline(CAL, '2026-12-14', 3, '2026-12-18'), '2026-12-16');
  assert.equal(exitDeadline(CAL, '2026-12-17', 3, '2026-12-18'), '2026-12-18');
  assert.equal(exitDeadline(CAL, '2026-12-16', 2, '2026-12-18'), '2026-12-17');
  assert.equal(exitDeadline(CAL, '2026-12-16', 1, '2026-12-18'), '2026-12-16');
  assert.equal(exitDeadline(CAL, '2026-12-11', 3), '2026-12-15'); // across a weekend
  assert.equal(exitDeadline(CAL, '2026-12-23', 3), '2026-12-28'); // across Christmas
});
test('exits: time limit fires 15 min before close on the deadline, trims above the cap', () => {
  const close = () => 960;
  const trades = [{ id: 1, symbol: 'A', deadline: '2026-12-16' }, { id: 2, symbol: 'B', deadline: '2026-12-17' }];
  assert.equal(exitsDue(R, { trades, now: { day: '2026-12-16', minutes: hhmm('15:44') }, closeMinutesOf: close }).length, 0);
  const due = exitsDue(R, { trades, now: { day: '2026-12-16', minutes: hhmm('15:45') }, closeMinutesOf: close });
  assert.deepEqual(due.map((d) => d.symbol), ['A']);
  assert.equal(exitsDue(R, { trades, now: { day: '2026-12-17', minutes: 600 }, closeMinutesOf: close })[0].symbol, 'A'); // overdue still closes
  const trim = exitsDue(R, { trades, weights: { B: 10.4 }, now: { day: '2026-12-15', minutes: 600 }, closeMinutesOf: close });
  assert.equal(trim[0].action, 'trim');
  assert.equal(exitsDue(R, { trades, now: { day: '2026-12-16', minutes: hhmm('12:45') }, closeMinutesOf: () => hhmm('13:00') }).length, 1); // half day
});
test('hhmm and et helpers', () => {
  assert.equal(hhmm('09:30'), 570);
  assert.throws(() => hhmm('9:30pm'));
  assert.throws(() => hhmm(undefined));
  assert.deepEqual(et(new Date('2026-12-14T14:30:00Z')).day, '2026-12-14');
  assert.equal(et(new Date('2026-12-14T14:30:00Z')).minutes, 570); // 09:30 ET in December (EST)
});

// ---------- trust ----------
test('trust: wins raise it, losses lower it, bounded weight', () => {
  const [a, b] = prior('source:benzinga');
  const up = updateTrust({ alpha: a, beta: b }, 3);
  const down = updateTrust({ alpha: a, beta: b }, -3);
  assert.ok(trustOf(up.alpha, up.beta) > 0.5 && trustOf(down.alpha, down.beta) < 0.5);
  let t = { alpha: a, beta: b };
  for (let i = 0; i < 8; i++) t = updateTrust(t, -5);
  assert.ok(trustOf(t.alpha, t.beta) < 0.3, 'a source that keeps leading us wrong counts for less');
  assert.equal(trustWeight(0.1), 0.5);
  assert.equal(trustWeight(0.95), 1.5);
  assert.throws(() => updateTrust({ alpha: 1, beta: 1 }, NaN));
  assert.throws(() => updateTrust({ alpha: -1, beta: 1 }, 1));
  assert.ok(prior('source:sec_8k')[0] > prior('source:sec_8k')[1]);
});
