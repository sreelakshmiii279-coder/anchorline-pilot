// The tick: one pass of the whole pipeline. Called by the heartbeat (about once a minute in US hours) and by
// hourly crons. A database lease makes sure only one tick runs at a time; every step fails on its own.
import { sql, takeLease, releaseLease } from './db.js';
import * as alpaca from './alpaca.js';
import { ingest, isRoundup, secBody } from './news.js';
import { judgeBatch } from './judge.js';
import { applyPatch, showRule, RULE_LABELS } from './rules.js';
import { score as scoreOf, effectiveThreshold, marketCheck, entryGate, candidateGate, sizeEntry, bracket, exitsDue, round2 } from './risk.js';
import { updateTrust, trustOf } from './trust.js';
import { et, fmtET, fmtIST, hhmm, exitDeadline, sleep } from './time.js';
import { logEvent } from './http.js';
import { modelHealthy, llmConfigured } from './llm.js';
import { fetchInbox, sendMail, mailConfigured } from './mail.js';
import { verifySender, stripQuoted, readEmail, toPatch, keywordRead, karthik } from './inbox.js';
import { buildReport, buildFinalReport, statusBlock } from './report.js';
import { currentRules, saveRules, getMeta, setMeta, getTrust, tradingDays, closeMinutes, inPilot, PILOT_START, PILOT_END, START_EQUITY, dashboardUrl } from './store.js';

const OK_EXCHANGES = ['NYSE', 'NASDAQ', 'AMEX', 'ARCA', 'BATS'];
const reportTo = () => (process.env.REPORT_TO || karthik()).trim();
const reportTimeET = () => process.env.REPORT_TIME_ET || '09:00'; // 19:30 IST, before the 09:30 ET (20:00 IST) open

// ---------------- calendar ----------------
export async function ensureCalendar(day) {
  const [r] = await sql`SELECT max(day)::text AS last, min(day)::text AS first FROM calendar`;
  const need = new Date(`${day}T00:00:00Z`); need.setUTCDate(need.getUTCDate() + 14);
  if (r?.last && r.last >= need.toISOString().slice(0, 10) && r.first <= day) return;
  const start = new Date(`${day}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - 30);
  const end = new Date(`${day}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 45);
  const cal = await alpaca.getCalendar(start.toISOString().slice(0, 10), end.toISOString().slice(0, 10));
  for (const c of cal) {
    await sql`INSERT INTO calendar (day, open_min, close_min) VALUES (${c.date}, ${hhmm(c.open)}, ${hhmm(c.close)})
      ON CONFLICT (day) DO UPDATE SET open_min = EXCLUDED.open_min, close_min = EXCLUDED.close_min`;
  }
}

// ---------------- state of the world for this tick ----------------
export async function context(now) {
  const t = et(now);
  const [{ version, rules }, days, closes, account] = await Promise.all([currentRules(), tradingDays(), closeMinutes(), alpaca.getAccount()]);
  if (account.status && account.status !== 'ACTIVE') throw new Error(`Alpaca account status ${account.status}`);
  const isTradingDay = closes.has(t.day);
  const session = closes.get(t.day) || { open: 570, close: 960 };
  const marketOpen = isTradingDay && t.minutes >= session.open && t.minutes < session.close;
  const equity = Number(account.equity);
  const startEquity = Number(await getMeta('start_equity')) || START_EQUITY;
  return {
    now, t, rules, rulesVersion: version, days, closes, account, isTradingDay, session, marketOpen, equity,
    cash: Number(account.cash), startEquity,
    dayPnlPct: Number(account.last_equity) > 0 ? (equity / Number(account.last_equity) - 1) * 100 : 0,
    drawdownPct: (1 - equity / startEquity) * 100,
    pilotActive: inPilot(t.day) && isTradingDay,
    isLastDay: t.day === PILOT_END(),
  };
}

// ---------------- broker sync ----------------
async function spyPrice() {
  try { return (await alpaca.snapshots(['SPY'])).SPY?.price ?? null; } catch { return null; }
}

async function closeOut(trade, { price, at, reason }, spyNow) {
  const entry = Number(trade.entry_price);
  const qty = Number(trade.qty);
  const pnl = round2((price - entry) * qty);
  const ret = round2((price / entry - 1) * 100 * 100) / 100;
  const spyRet = trade.spy_entry && spyNow ? round2((spyNow / Number(trade.spy_entry) - 1) * 100 * 100) / 100 : 0;
  await sql`UPDATE trades SET status = 'closed', exit_price = ${price}, exit_at = ${at}, exit_reason = coalesce(exit_reason, ${reason}),
    pnl = ${pnl}, ret_pct = ${ret}, spy_exit = ${spyNow}, spy_ret_pct = ${spyRet}, excess_pct = ${round2((ret - spyRet) * 100) / 100}
    WHERE id = ${trade.id} AND status <> 'closed'`;
  await logEvent('info', 'trade_closed', `${trade.symbol} closed at $${price} (${ret >= 0 ? '+' : ''}${ret}%): ${reason}`, { tradeId: trade.id });
}

export async function syncTrades(ctx) {
  const live = await sql`SELECT * FROM trades WHERE status IN ('pending', 'open', 'closing') ORDER BY id`;
  if (!live.length) return { synced: 0 };
  const spyNow = await spyPrice();
  for (const tr of live) {
    try {
      const parent = tr.entry_order_id ? await alpaca.getOrder(tr.entry_order_id) : await alpaca.getOrderByClientId(tr.client_order_id).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
      if (!parent) { if (Date.now() - new Date(tr.created_at).getTime() > 10 * 60_000) await sql`UPDATE trades SET status = 'cancelled', exit_reason = 'order never reached the broker' WHERE id = ${tr.id}`; continue; }
      if (tr.status === 'pending') {
        if (parent.status === 'filled') {
          const filledAt = new Date(parent.filled_at);
          const entryDay = et(filledAt).day;
          const deadline = exitDeadline(ctx.days, entryDay, ctx.rules.maxHoldDays, PILOT_END());
          await sql`UPDATE trades SET status = 'open', entry_order_id = ${parent.id}, entry_price = ${Number(parent.filled_avg_price)},
            qty = ${Number(parent.filled_qty)}, entry_at = ${filledAt}, entry_day = ${entryDay}, deadline = ${deadline}, spy_entry = ${spyNow} WHERE id = ${tr.id}`;
          await logEvent('info', 'trade_opened', `Bought ${parent.filled_qty} ${tr.symbol} at $${Number(parent.filled_avg_price).toFixed(2)}`, { tradeId: tr.id });
        } else if (['canceled', 'expired', 'rejected'].includes(parent.status)) {
          await sql`UPDATE trades SET status = 'cancelled', entry_order_id = ${parent.id}, exit_reason = ${`entry order ${parent.status}`} WHERE id = ${tr.id}`;
        } else if (!tr.entry_order_id) await sql`UPDATE trades SET entry_order_id = ${parent.id} WHERE id = ${tr.id}`;
        continue;
      }
      // open or closing: did a bracket leg fill, or our own exit order?
      const legFilled = (parent.legs || []).find((l) => l.status === 'filled' && l.side === 'sell');
      if (legFilled) {
        const why = legFilled.type === 'limit' ? `take-profit hit (+${round2((Number(legFilled.filled_avg_price) / Number(tr.entry_price) - 1) * 100)}%)` : `stop-loss hit (${round2((Number(legFilled.filled_avg_price) / Number(tr.entry_price) - 1) * 100)}%)`;
        await closeOut({ ...tr, entry_price: tr.entry_price }, { price: Number(legFilled.filled_avg_price), at: new Date(legFilled.filled_at), reason: why }, spyNow);
        continue;
      }
      if (tr.exit_order_id) {
        const ex = await alpaca.getOrder(tr.exit_order_id);
        if (ex.status === 'filled') await closeOut(tr, { price: Number(ex.filled_avg_price), at: new Date(ex.filled_at), reason: tr.exit_reason || 'sold' }, spyNow);
        else if (['canceled', 'expired', 'rejected'].includes(ex.status)) await sql`UPDATE trades SET exit_order_id = NULL WHERE id = ${tr.id}`; // retry next tick
        continue;
      }
      if (tr.status === 'closing' && ctx.marketOpen) await continueClose(tr);
    } catch (e) {
      await logEvent('error', 'sync', `${tr.symbol}: ${e.message}`, { tradeId: tr.id });
    }
  }
  return { synced: live.length };
}

const OPEN_STATES = new Set(['new', 'accepted', 'held', 'pending_new', 'partially_filled', 'accepted_for_bidding', 'pending_replace', 'replaced', 'calculated', 'done_for_day']);

/** Cancel the bracket's protective legs, then sell at market. Safe to call again on the next tick. */
async function continueClose(tr) {
  const parent = await alpaca.getOrder(tr.entry_order_id);
  const openLegs = (parent.legs || []).filter((l) => OPEN_STATES.has(l.status));
  for (const l of openLegs) await alpaca.cancelOrder(l.id).catch((e) => { if (e.status !== 422 && e.status !== 404) throw e; });
  if (openLegs.length) {
    for (let i = 0; i < 6; i++) {
      await sleep(700);
      const again = await alpaca.getOrder(tr.entry_order_id);
      if (!(again.legs || []).some((l) => OPEN_STATES.has(l.status) && l.status !== 'pending_cancel')) break;
      if ((again.legs || []).some((l) => l.status === 'filled')) return; // a leg filled meanwhile: sync will record it
    }
  }
  const positions = await alpaca.getPositions();
  const p = positions.find((x) => x.symbol === tr.symbol);
  if (!p) return; // nothing left to sell; sync will find the fill
  const qty = Math.min(Number(tr.qty), Number(p.qty_available ?? p.qty));
  if (qty <= 0) return; // legs still cancelling; next tick
  const o = await alpaca.submitOrder({ symbol: tr.symbol, qty: String(qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: `${tr.client_order_id}-x${Date.now() % 100000}` });
  await sql`UPDATE trades SET exit_order_id = ${o.id} WHERE id = ${tr.id}`;
}

export async function requestClose(tr, reason) {
  await sql`UPDATE trades SET status = 'closing', exit_reason = ${reason} WHERE id = ${tr.id} AND status = 'open'`;
  await logEvent('info', 'exit', `Selling ${tr.symbol}: ${reason}`, { tradeId: tr.id });
  await continueClose({ ...tr, status: 'closing', exit_reason: reason }).catch((e) => logEvent('error', 'exit', `${tr.symbol}: ${e.message}`, { tradeId: tr.id }));
}

// ---------------- learning ----------------
async function learn() {
  const rows = await sql`SELECT * FROM trades WHERE status = 'closed' AND NOT learned AND excess_pct IS NOT NULL`;
  for (const tr of rows) {
    for (const key of [`source:${tr.source}`, `event:${tr.event_type}`]) {
      const cur = await getTrust(key);
      const next = updateTrust(cur, Number(tr.excess_pct));
      await sql`INSERT INTO trust (key, alpha, beta, n) VALUES (${key}, ${next.alpha}, ${next.beta}, 1)
        ON CONFLICT (key) DO UPDATE SET alpha = ${next.alpha}, beta = ${next.beta}, n = trust.n + 1, updated_at = now()`;
      await sql`INSERT INTO trust_history (key, alpha, beta, trade_id, excess_pct) VALUES (${key}, ${next.alpha}, ${next.beta}, ${tr.id}, ${tr.excess_pct})`;
    }
    await sql`UPDATE trades SET learned = true WHERE id = ${tr.id}`;
  }
  return rows.length;
}

// ---------------- exits ----------------
async function runExits(ctx) {
  if (!ctx.marketOpen) return { exits: 0 };
  const open = await sql`SELECT *, entry_day::text AS entry_day FROM trades WHERE status = 'open'`;
  if (!open.length) return { exits: 0 };
  const positions = await alpaca.getPositions();
  const weights = Object.fromEntries(positions.map((p) => [p.symbol, (Number(p.market_value) / ctx.equity) * 100]));
  // Deadlines follow the CURRENT rules (Karthik may shorten the holding time by email).
  const trades = open.map((t) => ({ ...t, deadline: exitDeadline(ctx.days, t.entry_day, ctx.rules.maxHoldDays, PILOT_END()) }));
  const due = exitsDue(ctx.rules, { trades, weights, now: ctx.t, closeMinutesOf: (d) => ctx.closes.get(d)?.close ?? 960, pilotEnd: PILOT_END() });
  for (const d of due) await requestClose(trades.find((t) => t.id === d.id), d.reason);
  return { exits: due.length };
}

// ---------------- decisions ----------------
async function assetInfo(symbols) {
  const out = {};
  const fresh = await sql`SELECT * FROM assets WHERE symbol = ANY(${symbols}) AND checked_at > now() - interval '20 hours'`;
  for (const a of fresh) out[a.symbol] = a;
  const missing = symbols.filter((s) => !out[s]);
  if (missing.length) {
    const vols = await alpaca.avgVolumes(missing).catch(() => ({}));
    await pool(missing, 8, async (s) => {
      let ok = false; let note = null; let name = null; let exchange = null;
      try {
        const a = await alpaca.getAsset(s);
        name = a.name; exchange = a.exchange;
        ok = a.tradable && a.status === 'active' && a.class === 'us_equity' && OK_EXCHANGES.includes(a.exchange);
        if (!ok) note = !a.tradable ? 'not tradable at Alpaca' : !OK_EXCHANGES.includes(a.exchange) ? `listed on ${a.exchange}` : `status ${a.status}`;
      } catch (e) { note = e.status === 404 ? 'not a US-listed stock at Alpaca' : `asset lookup failed: ${e.message}`; }
      const row = { symbol: s, ok, name, exchange, avg_volume: vols[s] ?? null, note };
      await sql`INSERT INTO assets (symbol, ok, name, exchange, avg_volume, note) VALUES (${s}, ${ok}, ${name}, ${exchange}, ${row.avg_volume}, ${note})
        ON CONFLICT (symbol) DO UPDATE SET ok = EXCLUDED.ok, name = EXCLUDED.name, exchange = EXCLUDED.exchange, avg_volume = EXCLUDED.avg_volume, note = EXCLUDED.note, checked_at = now()`;
      out[s] = row;
    });
  }
  return out;
}

/** Run fn over items with at most n at a time. */
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } }));
}

const decide = (d) => sql`INSERT INTO decisions (news_id, symbol, stage, outcome, reason, judge, score, threshold, move_pct, price, shadow)
  VALUES (${d.newsId}, ${d.symbol}, ${d.stage}, ${d.outcome}, ${d.reason}, ${d.judge ? JSON.stringify(d.judge) : null}, ${d.score ?? null}, ${d.threshold ?? null}, ${d.movePct ?? null}, ${d.price ?? null}, ${!!d.shadow}) RETURNING id`;

/** Is a news item still fresh enough to act on now? */
function freshEnough(ctx, publishedAt) {
  const ageMin = (ctx.now - new Date(publishedAt)) / 60_000;
  const prev = ctx.days.filter((d) => d < ctx.t.day).pop();
  // Before 11:00 ET, news since the previous close is fresh (that is the analyst's pre-open reading). Later, 90 minutes.
  if (ctx.t.minutes < hhmm('11:00') && prev) {
    const prevClose = new Date(`${prev}T21:00:00Z`); // 16:00 ET in winter
    return new Date(publishedAt) >= new Date(prevClose.getTime() - 60 * 60_000);
  }
  return ageMin <= 90;
}

export async function runDecisions(ctx, { budgetMs = 40_000 } = {}) {
  const t0 = Date.now();
  const shadow = !ctx.pilotActive; // outside the pilot (before 14 Dec): decide and log, never trade
  const preOpenWindow = ctx.isTradingDay && ctx.t.minutes >= hhmm('08:00') && ctx.t.minutes < ctx.session.open;
  if (!ctx.marketOpen && !preOpenWindow) return { considered: 0 };
  // Items to look at: new ones, plus today's "watch" items (rated before the entry window opened).
  // "watch" items (rated before the entry window) are looked at again only once the window is open.
  const windowOpen = ctx.t.minutes >= hhmm(ctx.rules.entryStartET);
  const items = await sql`SELECT * FROM news_items WHERE (status = 'new' OR (${windowOpen} AND status = 'watch' AND fetched_at > now() - interval '18 hours'))
    ORDER BY published_at DESC LIMIT 120`;
  if (!items.length) return { considered: 0 };

  const held = new Set((await sql`SELECT symbol FROM trades WHERE status IN ('pending', 'open', 'closing')`).map((r) => r.symbol));
  const tradedToday = new Set((await sql`SELECT symbol FROM trades WHERE created_at > now() - interval '20 hours'`).map((r) => r.symbol));
  const cands = [];
  for (const it of items) {
    if (!freshEnough(ctx, it.published_at)) { await sql`UPDATE news_items SET status = 'stale' WHERE id = ${it.id}`; continue; }
    if (isRoundup(it.headline, it.symbols)) {
      await sql`UPDATE news_items SET status = 'filtered', note = 'roundup or commentary, not a news event' WHERE id = ${it.id}`;
      continue;
    }
    for (const symbol of it.symbols.slice(0, 3)) cands.push({ it, symbol });
    if (!it.symbols.length) await sql`UPDATE news_items SET status = 'filtered', note = 'no US ticker' WHERE id = ${it.id}`;
  }
  if (!cands.length) return { considered: 0 };

  const info = await assetInfo([...new Set(cands.map((c) => c.symbol))]);
  const snaps = await alpaca.snapshots(cands.map((c) => c.symbol)).catch(() => ({}));
  const toJudge = [];
  for (const c of cands) {
    const a = info[c.symbol];
    const s = snaps[c.symbol];
    const base = { newsId: c.it.id, symbol: c.symbol, shadow };
    if (!a?.ok) { await decide({ ...base, stage: 'filter', outcome: 'rejected', reason: a?.note || 'not tradable' }); continue; }
    const gate = candidateGate(ctx.rules, { symbol: c.symbol, source: c.it.source, price: s?.price ?? undefined, avgVolume: a.avg_volume === null ? undefined : Number(a.avg_volume), held: false });
    if (!gate.ok) { await decide({ ...base, stage: 'filter', outcome: 'rejected', reason: gate.why.join('; '), price: s?.price }); continue; }
    if (!held.has(c.symbol) && tradedToday.has(c.symbol)) { await decide({ ...base, stage: 'filter', outcome: 'rejected', reason: `${c.symbol} already traded in the last day` }); continue; }
    // Move since the news: from the previous close for news before the open, else from the price when it was published.
    let movePct = null;
    if (s?.price) {
      const openToday = new Date(`${ctx.t.day}T14:30:00Z`);
      let ref = s.prevClose;
      if (new Date(c.it.published_at) > openToday && ctx.marketOpen) ref = (await alpaca.priceAt(c.symbol, c.it.published_at).catch(() => null)) ?? s.prevClose;
      if (ref) movePct = round2((s.price / ref - 1) * 100 * 100) / 100;
    }
    toJudge.push({ ...c, price: s?.price ?? null, movePct, held: held.has(c.symbol) });
  }
  const seenIds = items.map((i) => i.id);
  const markRead = (except = []) => sql`UPDATE news_items SET status = 'read' WHERE id = ANY(${seenIds.filter((id) => !except.includes(id))}) AND status IN ('new', 'watch')`;
  if (!toJudge.length) { await markRead(); return { considered: cands.length }; }

  // The judge: SEC filings get their press-release text first (fetched only now, for real candidates).
  for (const j of toJudge) if (j.it.source === 'sec_8k' && !j.it.body) {
    j.it.body = await secBody(j.it.url).catch(() => null);
    if (j.it.body) await sql`UPDATE news_items SET body = ${j.it.body} WHERE id = ${j.it.id}`;
  }
  // Reuse stored ratings for "watch" items so the model is not asked twice.
  const ratings = new Map();
  const prior = await sql`SELECT DISTINCT ON (news_id, symbol) news_id, symbol, judge FROM decisions WHERE judge IS NOT NULL AND news_id = ANY(${toJudge.map((j) => j.it.id)}) ORDER BY news_id, symbol, id DESC`;
  for (const p of prior) ratings.set(`${p.news_id}:${p.symbol}`, { rating: p.judge, problems: [] });
  const fresh = toJudge.filter((j) => !ratings.has(`${j.it.id}:${j.symbol}`));
  const failedKeys = new Set();
  if (fresh.length && (!llmConfigured() || !modelHealthy())) {
    for (const j of fresh) { failedKeys.add(`${j.it.id}:${j.symbol}`); await decide({ newsId: j.it.id, symbol: j.symbol, shadow, stage: 'judge', outcome: 'rejected', reason: 'news reader unavailable: no trade without a checked reason' }); }
  } else {
    const batches = [];
    for (let i = 0; i < fresh.length; i += 8) batches.push(fresh.slice(i, i + 8));
    await pool(batches, 3, async (slice) => {
      if (Date.now() - t0 > budgetMs) return; // out of time: the rest stays new for the next tick
      const batch = slice.map((j) => ({ key: `${j.it.id}:${j.symbol}`, symbol: j.symbol, source: j.it.source, headline: j.it.headline, summary: j.it.summary, body: j.it.body, published_at: new Date(j.it.published_at).toISOString(), movePct: j.movePct }));
      try {
        const res = await judgeBatch(batch, ctx.rules.guidance);
        for (const [k, v] of res) ratings.set(k, v);
      } catch (e) {
        await logEvent('error', 'judge', `news reader failed: ${e.message}`);
        for (const b of batch) failedKeys.add(b.key);
        for (const b of batch) await decide({ newsId: Number(b.key.split(':')[0]), symbol: b.symbol, shadow, stage: 'judge', outcome: 'rejected', reason: `news reader failed (${e.message.slice(0, 80)}): no trade` });
      }
    });
  }

  // Items the judge did not reach this tick (time budget) stay new for the next tick.
  const unreached = [...new Set(toJudge.filter((j) => !ratings.has(`${j.it.id}:${j.symbol}`) && !failedKeys.has(`${j.it.id}:${j.symbol}`)).map((j) => j.it.id))];

  // Code decides.
  const completedOrOpen = Number((await sql`SELECT count(*)::int AS n FROM trades WHERE status IN ('open', 'closing', 'closed') AND created_at >= ${`${PILOT_START()}T00:00:00Z`}`)[0].n);
  const daysLeft = ctx.days.filter((d) => d >= ctx.t.day && d <= PILOT_END()).length;
  const threshold = effectiveThreshold(ctx.rules, { completedOrOpen, tradingDaysLeft: daysLeft });
  const scored = [];
  for (const j of toJudge) {
    const key = `${j.it.id}:${j.symbol}`;
    const r = ratings.get(key);
    if (!r) continue; // judge failed or budget ran out: already logged / next tick
    const base = { newsId: j.it.id, symbol: j.symbol, shadow, judge: r.rating, movePct: j.movePct, price: j.price };
    if (j.held) {
      // News on something we hold: only a clearly bad, material, fresh event closes it early.
      const g = r.rating;
      if (!r.problems.length && g.direction === 'bearish' && g.materiality >= 3 && g.confidence >= 0.6 && g.novelty === 'new_event') {
        const [tr] = await sql`SELECT * FROM trades WHERE symbol = ${j.symbol} AND status = 'open' LIMIT 1`;
        if (tr && !shadow && ctx.marketOpen) await requestClose(tr, `bad news: ${g.reason} (${j.it.url})`);
        await decide({ ...base, stage: 'exit', outcome: tr ? 'exit' : 'noted', reason: `bearish news on a holding: ${g.reason}` });
      } else await decide({ ...base, stage: 'judge', outcome: 'noted', reason: `news on a holding, no action: ${g?.reason || r.problems.join('; ')}` });
      continue;
    }
    if (r.problems.length) { await decide({ ...base, stage: 'check', outcome: 'rejected', reason: `checker: ${r.problems.join('; ')}` }); continue; }
    const g = r.rating;
    const why = [];
    if (g.novelty !== 'new_event') why.push(`not a new event (${g.novelty})`);
    if (g.direction !== 'bullish') why.push(`${g.direction} news (long-only pilot)`);
    if (g.materiality < 3) why.push(`materiality ${g.materiality}/5 is too low`);
    if (g.conflicts_with_conditions) why.push('goes against Karthik\'s conditions');
    if (ctx.rules.blockedSectors.includes(g.sector)) why.push(`sector ${g.sector} is blocked by Karthik`);
    const mc = marketCheck(j.movePct);
    if (!mc.ok) why.push(mc.why);
    if (why.length) { await decide({ ...base, stage: 'judge', outcome: 'rejected', reason: `${why.join('; ')}. Reader: ${g.reason}` }); continue; }
    const [st, ev] = await Promise.all([getTrust(`source:${j.it.source}`), getTrust(`event:${g.event_type}`)]);
    const sc = scoreOf({ confidence: g.confidence, materiality: g.materiality, sourceTrust: st.trust, eventTrust: ev.trust });
    if (sc < threshold) { await decide({ ...base, stage: 'score', outcome: 'rejected', score: sc, threshold, reason: `score ${sc} below the bar ${threshold}. Reader: ${g.reason}` }); continue; }
    scored.push({ ...j, g, sc, st, ev, mc, threshold });
  }
  scored.sort((a, b) => b.sc - a.sc);

  // Risk and orders, best first.
  let placed = 0;
  const watchIds = [];
  const seenSym = new Set();
  for (const c of scored) {
    const base = { newsId: c.it.id, symbol: c.symbol, shadow, judge: c.g, score: c.sc, threshold: c.threshold, movePct: c.movePct, price: c.price };
    if (seenSym.has(c.symbol)) { await decide({ ...base, stage: 'risk', outcome: 'rejected', reason: 'another item on the same stock ranked higher this round' }); continue; }
    seenSym.add(c.symbol);
    const [{ open, today }] = await sql`SELECT count(*) FILTER (WHERE status IN ('pending', 'open', 'closing'))::int AS open,
      count(*) FILTER (WHERE entry_day = ${ctx.t.day} OR (status = 'pending' AND created_at > now() - interval '12 hours'))::int AS today FROM trades`;
    const gate = entryGate(ctx.rules, { pilotActive: ctx.pilotActive || shadow, killed: ctx.drawdownPct >= ctx.rules.killDrawdownPct, dayPnlPct: ctx.dayPnlPct, minutesET: ctx.t.minutes, isLastDay: ctx.isLastDay, closeMinutes: ctx.session.close, openCount: open, newToday: today });
    if (!gate.ok) {
      const onlyTime = gate.why.length === 1 && /entry window/.test(gate.why[0]) && ctx.t.minutes < hhmm(ctx.rules.entryStartET);
      if (onlyTime) {
        await sql`UPDATE news_items SET status = 'watch' WHERE id = ${c.it.id}`;
        watchIds.push(c.it.id);
        await decide({ ...base, stage: 'risk', outcome: 'watch', reason: `passed the reader (score ${c.sc}); waiting for the entry window at ${ctx.rules.entryStartET} ET. ${c.g.reason}` });
      } else await decide({ ...base, stage: 'risk', outcome: 'rejected', reason: `${gate.why.join('; ')}. Would have bought on: ${c.g.reason}` });
      continue;
    }
    if (!c.price) { await decide({ ...base, stage: 'risk', outcome: 'rejected', reason: 'no live price' }); continue; }
    const pendingBuys = await sql`SELECT coalesce(sum(qty * coalesce(entry_price, 0)), 0) AS v FROM trades WHERE status = 'pending'`;
    const size = sizeEntry(ctx.rules, { equity: ctx.equity, cash: Number((await alpaca.getAccount()).cash), reservedCash: Number(pendingBuys[0].v), price: c.price, score: c.sc, threshold: c.threshold });
    if (!size.ok) { await decide({ ...base, stage: 'risk', outcome: 'rejected', reason: size.why }); continue; }
    const br = bracket(ctx.rules, c.price);
    const reason = `${c.g.reason} Source: ${c.it.source}, published ${fmtET(c.it.published_at)}. ${c.mc.note}. Score ${c.sc} (bar ${c.threshold}; source trust ${c.st.trust.toFixed(2)}, ${c.g.event_type} trust ${c.ev.trust.toFixed(2)}).`;
    if (shadow) {
      await decide({ ...base, stage: 'order', outcome: 'shadow', reason: `[shadow, pilot not started] would buy ${size.qty} (${size.weightPct}%). ${reason}` });
      await sql`UPDATE news_items SET status = 'decided' WHERE id = ${c.it.id}`;
      continue;
    }
    const [d] = await decide({ ...base, stage: 'order', outcome: 'traded', reason });
    const cid = `al-${c.it.id}-${c.symbol}`.slice(0, 48);
    const [tr] = await sql`INSERT INTO trades (symbol, news_id, decision_id, source, event_type, sector, headline, news_url, reason, score, weight_pct,
        source_trust, event_trust, client_order_id, qty, entry_price, stop_price, target_price, rules_version)
      VALUES (${c.symbol}, ${c.it.id}, ${d.id}, ${c.it.source}, ${c.g.event_type}, ${c.g.sector}, ${c.it.headline}, ${c.it.url}, ${reason}, ${c.sc}, ${size.weightPct},
        ${c.st.trust}, ${c.ev.trust}, ${cid}, ${size.qty}, ${c.price}, ${br.stop}, ${br.target}, ${ctx.rulesVersion})
      ON CONFLICT (client_order_id) DO NOTHING RETURNING id`;
    if (!tr) continue;
    try {
      const o = await alpaca.submitOrder({ symbol: c.symbol, qty: String(size.qty), side: 'buy', type: 'market', time_in_force: 'gtc', order_class: 'bracket',
        take_profit: { limit_price: br.target.toFixed(2) }, stop_loss: { stop_price: br.stop.toFixed(2) }, client_order_id: cid });
      await sql`UPDATE trades SET entry_order_id = ${o.id} WHERE id = ${tr.id}`;
      await sql`UPDATE news_items SET status = 'decided' WHERE id = ${c.it.id}`;
      await logEvent('info', 'order', `Buy ${size.qty} ${c.symbol} (~${size.weightPct}%): ${c.g.reason}`, { tradeId: tr.id });
      placed++;
    } catch (e) {
      if (e.permanent) {
        await sql`UPDATE trades SET status = 'cancelled', exit_reason = ${`broker refused: ${e.message.slice(0, 200)}`} WHERE id = ${tr.id}`;
        await logEvent('error', 'order', `${c.symbol}: ${e.message}`);
      } // transient: the trade stays pending and sync looks the order up by its client id
    }
  }
  await markRead([...watchIds, ...unreached]);
  if (unreached.length) await sql`UPDATE news_items SET status = 'new' WHERE id = ANY(${unreached}) AND status <> 'decided'`;
  return { considered: cands.length, judged: toJudge.length - unreached.length, passed: scored.length, placed };
}

// ---------------- email: inbox ----------------
async function reply(inbound, subject, text, kind) {
  await sql`INSERT INTO emails (direction, to_addr, subject, body, kind, status, in_reply_to)
    VALUES ('out', ${inbound.from_addr}, ${/^re:/i.test(subject) ? subject : `Re: ${subject}`}, ${text}, ${kind}, 'queued', ${inbound.in_reply_to})`;
}

export async function handleInbound(msg, ctx) {
  const [row] = await sql`INSERT INTO emails (direction, msg_key, from_addr, subject, body, kind, status, auth, received_at, in_reply_to)
    VALUES ('in', ${msg.key}, ${msg.from}, ${msg.subject.slice(0, 300)}, ${String(msg.text).slice(0, 8000)}, 'unread', 'received', ${msg.auth?.slice(0, 2000) || null}, ${msg.receivedAt}, ${msg.messageId})
    ON CONFLICT (msg_key) DO NOTHING RETURNING *`;
  if (!row) return { skipped: 'already seen' };
  return processInbound(row, ctx);
}

export async function processInbound(row, ctx) {
  const v = verifySender(row.from_addr, row.auth);
  if (!v.trusted) {
    const spoof = row.from_addr === karthik();
    // The system mailbox may hold unrelated personal mail: keep nothing of it but the fact it was ignored.
    if (spoof) await sql`UPDATE emails SET kind = 'suspicious', status = 'ignored', parsed = ${JSON.stringify({ why: v.why })} WHERE id = ${row.id}`;
    else await sql`UPDATE emails SET kind = 'other_sender', status = 'ignored', from_addr = 'other sender', subject = '(not shown)', body = NULL, auth = NULL, parsed = ${JSON.stringify({ why: 'not from Karthik' })} WHERE id = ${row.id}`;
    await logEvent(spoof ? 'warn' : 'info', 'inbox', spoof ? `Email in Karthik's name not acted on: ${v.why}` : 'An email from another sender was ignored');
    if (spoof) await sql`INSERT INTO emails (direction, to_addr, subject, body, kind, status) VALUES ('out', ${karthik()}, 'Anchorline pilot: an email in your name was NOT applied',
      ${`An email that claims to be from you arrived at ${fmtET(row.received_at)} (${fmtIST(row.received_at)}) with the subject "${row.subject}". It failed the sender check (${v.why}), so nothing in it was applied. If you did send it, please send it again from your normal mailbox.\n\nAnchorline Pilot`}, 'alert', 'queued')`;
    return { kind: 'ignored', why: v.why };
  }
  const body = stripQuoted(row.body);
  let reading; let via = 'model';
  try { reading = await readEmail(row.subject, body, ctx.rules); }
  catch (e) {
    reading = keywordRead(row.subject, body); via = 'keywords';
    if (reading.kind === 'other' && row.attempts < 3) {
      await sql`UPDATE emails SET attempts = attempts + 1, error = ${e.message.slice(0, 300)} WHERE id = ${row.id}`;
      return { kind: 'retry_later' };
    }
  }
  const patch = toPatch(reading);
  const { rules, applied, refused } = applyPatch(ctx.rules, patch);
  let version = ctx.rulesVersion;
  const when = new Date();
  if (Object.keys(applied).length) {
    version = await saveRules(rules, { by: 'Karthik (email)', note: reading.summary, emailId: row.id, applied, refused });
    ctx.rules = rules; ctx.rulesVersion = version;
    await logEvent('info', 'rules', `Rules v${version} from Karthik's email: ${Object.keys(applied).join(', ')}`);
  }
  // Selling on request is always allowed (it only lowers risk).
  const closed = [];
  if (reading.close_all || reading.close_symbols?.length) {
    const want = new Set((reading.close_symbols || []).map((s) => String(s).toUpperCase()));
    const open = await sql`SELECT * FROM trades WHERE status = 'open'`;
    for (const tr of open) if (reading.close_all || want.has(tr.symbol)) {
      if (ctx.marketOpen) await requestClose(tr, `Karthik asked by email to sell (${fmtET(when)})`);
      else await sql`UPDATE trades SET status = 'closing', exit_reason = ${`Karthik asked by email to sell (${fmtET(when)})`} WHERE id = ${tr.id}`;
      closed.push(tr.symbol);
    }
  }
  await sql`UPDATE emails SET kind = ${reading.kind}, status = 'processed', parsed = ${JSON.stringify({ reading, applied, refused, via, closed })}, rules_version = ${version} WHERE id = ${row.id}`;
  await reply(row, row.subject || 'your email', await composeAck({ reading, applied, refused, closed, when, ctx, via }), 'ack');
  return { kind: reading.kind, applied, refused, closed };
}

async function composeAck({ reading, applied, refused, closed, when, ctx, via }) {
  const L = [`Hi Karthik,`, '', `Read at ${fmtET(when)} (${fmtIST(when)}).${via === 'keywords' ? ' (The language model was unavailable, so this was read with simple keyword rules; please check it.)' : ''}`, ''];
  const keys = Object.keys(applied);
  if (keys.length) {
    L.push('Applied from now on:');
    for (const k of keys) L.push(`  - ${RULE_LABELS[k] || k}: ${showRule(k, applied[k].from)} -> ${showRule(k, applied[k].to)}`);
    const open = await sql`SELECT symbol, entry_day FROM trades WHERE status = 'open'`;
    if (applied.maxHoldDays && open.length) L.push(`  Open positions now follow the new holding limit; any already past it are sold at the next check.`);
    if (applied.maxPositionPct) L.push(`  Any holding above ${applied.maxPositionPct.to}% of the portfolio is sold at the next check (US hours).`);
    if (applied.blockedSymbols || applied.blockedSectors) L.push(`  This stops NEW trades. Current holdings keep their stop-loss and time limit; reply "sell X" if you want them out now.`);
    if (applied.paused?.to === true) L.push('  No new trades until you say resume. Open positions keep their stop-loss, target and time limit.');
    L.push('');
  }
  if (refused.length) {
    L.push('Not applied:');
    for (const r of refused) L.push(`  - ${RULE_LABELS[r.key] || r.key} = ${JSON.stringify(r.value)}: ${r.why}`);
    L.push('');
  }
  if (closed.length) L.push(`Selling now${ctx.marketOpen ? '' : ' (at the next US open)'}: ${closed.join(', ')}.`, '');
  if (reading.kind === 'trade_request') L.push('I have not placed that trade: under the committee\'s rules every position must come from a specific news event. If qualifying news appears, the system will consider it like any other.', '');
  if (reading.kind === 'question' || (!keys.length && !refused.length && !closed.length)) {
    if (reading.kind === 'other' && !keys.length) L.push('No change to the pilot was found in this email, so nothing was changed.', '');
    L.push(await statusBlock(ctx));
  }
  L.push('', `Current rules and every trade: ${dashboardUrl()}/karthik`, '', 'Anchorline Pilot (automated)');
  return L.join('\n');
}

async function runInbox(ctx) {
  if (!mailConfigured()) return { inbox: 'mail not configured' };
  const sinceIso = (await getMeta('inbox_since')) || new Date(Date.now() - 2 * 86_400_000).toISOString();
  const seen = new Set((await sql`SELECT msg_key FROM emails WHERE direction = 'in' AND received_at > ${sinceIso}::timestamptz - interval '2 days'`).map((r) => r.msg_key));
  const msgs = await fetchInbox(new Date(sinceIso), seen);
  const results = [];
  for (const m of msgs.sort((a, b) => a.receivedAt - b.receivedAt)) results.push(await handleInbound(m, ctx));
  // Emails that waited for the model.
  const retry = await sql`SELECT * FROM emails WHERE direction = 'in' AND status = 'received' AND attempts > 0 AND attempts < 4`;
  for (const r of retry) results.push(await processInbound(r, ctx));
  return { inbox: results.length };
}

// ---------------- email: outbox ----------------
export async function runOutbox() {
  const q = await sql`SELECT * FROM emails WHERE direction = 'out' AND status = 'queued' AND attempts < 5 ORDER BY id LIMIT 10`;
  let sent = 0;
  for (const e of q) {
    try {
      const r = await sendMail({ to: e.to_addr, subject: e.subject, text: e.body, html: e.html, inReplyTo: e.in_reply_to });
      await sql`UPDATE emails SET status = ${r.status}, msg_key = ${r.messageId}, sent_at = now(), attempts = attempts + 1 WHERE id = ${e.id}`;
      sent++;
    } catch (err) {
      await sql`UPDATE emails SET attempts = attempts + 1, error = ${err.message.slice(0, 300)}, status = ${err.permanent ? 'failed' : 'queued'} WHERE id = ${e.id}`;
      await logEvent('error', 'mail', `send failed (${e.kind}): ${err.message}`);
    }
  }
  return { sent };
}

async function runReports(ctx) {
  if (!ctx.pilotActive && !(inPilot(ctx.t.day) === false && ctx.t.day > PILOT_END())) return {};
  if (ctx.pilotActive && ctx.t.minutes >= hhmm(reportTimeET()) && ctx.t.minutes < ctx.session.open) {
    const [have] = await sql`SELECT 1 FROM emails WHERE kind = 'report' AND report_day = ${ctx.t.day}`;
    if (!have) {
      const r = await buildReport(ctx);
      await sql`INSERT INTO emails (direction, to_addr, subject, body, html, kind, status, report_day) VALUES ('out', ${reportTo()}, ${r.subject}, ${r.text}, ${r.html}, 'report', 'queued', ${ctx.t.day})
        ON CONFLICT DO NOTHING`;
      return { report: ctx.t.day };
    }
  }
  // Final summary once the last pilot day has closed.
  const last = PILOT_END();
  const afterClose = ctx.t.day > last || (ctx.t.day === last && ctx.t.minutes >= (ctx.closes.get(last)?.close ?? 960) + 20);
  if (afterClose && ctx.t.day <= addDays(last, 4)) {
    const day = addDays(last, 1);
    const [have] = await sql`SELECT 1 FROM emails WHERE kind = 'final' AND report_day = ${day}`;
    if (!have) {
      const r = await buildFinalReport(ctx);
      await sql`INSERT INTO emails (direction, to_addr, subject, body, html, kind, status, report_day) VALUES ('out', ${reportTo()}, ${r.subject}, ${r.text}, ${r.html}, 'final', 'queued', ${day})
        ON CONFLICT DO NOTHING`;
      return { final: day };
    }
  }
  return {};
}
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

async function snapshot(ctx, force = false) {
  const lastAt = await getMeta('last_snapshot');
  if (!force && lastAt && Date.now() - new Date(lastAt).getTime() < 14 * 60_000) return false;
  const spy = await spyPrice();
  await sql`INSERT INTO snapshots (at, equity, cash, long_value, spy, day) VALUES (now(), ${ctx.equity}, ${ctx.cash}, ${Number(ctx.account.long_market_value || 0)}, ${spy}, ${ctx.t.day}) ON CONFLICT DO NOTHING`;
  await setMeta('last_snapshot', new Date().toISOString());
  if (ctx.t.day === PILOT_START() && !(await getMeta('start_equity')) && ctx.t.minutes < ctx.session.open + 5) await setMeta('start_equity', ctx.equity);
  return true;
}

// ---------------- the tick ----------------
export async function tick({ now = new Date(), budgetMs = 50_000, force = false, shadowDecide = false } = {}) {
  const t0 = Date.now();
  if (!(await takeLease('tick', 110))) return { skipped: 'another tick is running' };
  const out = { at: now.toISOString() };
  try {
    await ensureCalendar(et(now).day);
    const ctx = await context(now);
    out.marketOpen = ctx.marketOpen; out.pilotActive = ctx.pilotActive;
    if (!(await getMeta('account_locked'))) {
      try { await alpaca.lockAccount(); await setMeta('account_locked', new Date().toISOString()); await logEvent('info', 'setup', 'Broker set to cash only (no margin) and no shorting'); }
      catch (e) { await logEvent('error', 'setup', `could not lock account: ${e.message}`); }
    }
    const step = async (name, fn) => { try { Object.assign(out, await fn()); } catch (e) { out[`${name}_error`] = e.message; await logEvent('error', name, e.message); } };
    await step('sync', () => syncTrades(ctx));
    await step('learn', async () => ({ learned: await learn() }));
    await step('inbox', () => runInbox(ctx));
    await step('exits', () => runExits(ctx));
    // News: every 4 minutes from 07:30 ET to the close on trading days, otherwise every 30 minutes.
    const active = ctx.isTradingDay && ctx.t.minutes >= hhmm('07:30') && ctx.t.minutes <= ctx.session.close;
    const lastNews = await getMeta('last_news');
    const gap = active ? 4 * 60_000 : 30 * 60_000;
    if (force || !lastNews || Date.now() - new Date(lastNews).getTime() >= gap) {
      await step('news', async () => {
        const since = lastNews ? new Date(new Date(lastNews).getTime() - 20 * 60_000) : new Date(Date.now() - 20 * 3600_000);
        const r = await ingest(since);
        await setMeta('last_news', new Date().toISOString());
        return { news: r.perSource };
      });
    }
    // Test only: shadowDecide runs the decision pipeline as if it were 10:00 ET on a trading day, but only outside the
    // pilot (shadow mode), so it can never place an order.
    const dctx = shadowDecide && !ctx.pilotActive ? { ...ctx, marketOpen: true, isTradingDay: true, t: { ...ctx.t, minutes: hhmm('10:00') } } : ctx;
    await step('decide', () => runDecisions(dctx, { budgetMs: Math.max(5_000, budgetMs - (Date.now() - t0) - 10_000) }));
    if (ctx.marketOpen || force) await step('snapshot', async () => ({ snapshot: await snapshot(ctx, force) }));
    else if (ctx.isTradingDay && ctx.t.minutes >= ctx.session.close && !(await sql`SELECT 1 FROM snapshots WHERE day = ${ctx.t.day} AND at > now() - interval '6 hours' AND extract(hour from at AT TIME ZONE 'America/New_York') >= ${Math.floor(ctx.session.close / 60)}`).length)
      await step('snapshot', async () => ({ snapshot: await snapshot(ctx, true) }));
    await step('reports', () => runReports(ctx));
    await step('outbox', () => runOutbox());
    await setMeta('last_tick', new Date().toISOString());
  } catch (e) {
    out.error = e.message;
    await logEvent('error', 'tick', e.message);
  } finally {
    await releaseLease('tick');
  }
  out.ms = Date.now() - t0;
  return out;
}
