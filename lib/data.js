// Read-only views shared by the email reports and the dashboards.
import { sql } from './db.js';
import * as alpaca from './alpaca.js';
import { PILOT_START, PILOT_END, START_EQUITY, getMeta, currentRules } from './store.js';
import { trustOf, prior, PRIORS } from './trust.js';

const n = (x) => (x === null || x === undefined ? null : Number(x));

/** Live account + positions, or null if the broker is unreachable (pages still render from the database). */
export async function live() {
  try {
    const [account, positions] = await Promise.all([alpaca.getAccount(), alpaca.getPositions()]);
    return {
      equity: n(account.equity), cash: n(account.cash), lastEquity: n(account.last_equity), longValue: n(account.long_market_value),
      positions: positions.map((p) => ({ symbol: p.symbol, qty: n(p.qty), avg: n(p.avg_entry_price), price: n(p.current_price), value: n(p.market_value), pnl: n(p.unrealized_pl), pnlPct: n(p.unrealized_plpc) * 100 })),
    };
  } catch (e) {
    return { error: e.message };
  }
}

export async function trades({ status } = {}) {
  const rows = await sql`SELECT t.*, t.entry_day::text AS entry_day, t.deadline::text AS deadline FROM trades t
    WHERE status <> 'cancelled' AND (${status ?? null}::text IS NULL OR status = ${status ?? null}) ORDER BY coalesce(entry_at, created_at) DESC`;
  return rows.map((t) => ({ ...t, qty: n(t.qty), entry_price: n(t.entry_price), exit_price: n(t.exit_price), pnl: n(t.pnl), ret_pct: n(t.ret_pct), excess_pct: n(t.excess_pct), spy_ret_pct: n(t.spy_ret_pct), score: n(t.score), weight_pct: n(t.weight_pct), stop_price: n(t.stop_price), target_price: n(t.target_price), source_trust: n(t.source_trust), event_trust: n(t.event_trust) }));
}

export async function startEquity() {
  return Number(await getMeta('start_equity')) || START_EQUITY;
}

export async function equitySeries() {
  const rows = await sql`SELECT at, equity, spy, day::text AS day FROM snapshots WHERE day >= ${PILOT_START()} ORDER BY at`;
  return rows.map((r) => ({ at: r.at, equity: n(r.equity), spy: n(r.spy), day: r.day }));
}

/** Headline numbers. */
export async function summary() {
  const [lv, all, series, start] = await Promise.all([live(), trades(), equitySeries(), startEquity()]);
  const closed = all.filter((t) => t.status === 'closed');
  const wins = closed.filter((t) => t.pnl > 0);
  const equity = lv.equity ?? series.at(-1)?.equity ?? start;
  const firstSpy = series.find((s) => s.spy)?.spy;
  const lastSpy = [...series].reverse().find((s) => s.spy)?.spy;
  let peak = start; let maxDD = 0;
  for (const s of series) { peak = Math.max(peak, s.equity); maxDD = Math.max(maxDD, (1 - s.equity / peak) * 100); }
  return {
    live: lv, equity, start, retPct: (equity / start - 1) * 100, pnl: equity - start,
    dayPct: lv.lastEquity ? (lv.equity / lv.lastEquity - 1) * 100 : null,
    spyPct: firstSpy && lastSpy ? (lastSpy / firstSpy - 1) * 100 : null,
    completed: closed.length, open: all.filter((t) => ['open', 'closing', 'pending'].includes(t.status)).length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    realized: closed.reduce((s, t) => s + (t.pnl || 0), 0),
    avgExcess: closed.length ? closed.reduce((s, t) => s + (t.excess_pct || 0), 0) / closed.length : null,
    maxDD, trades: all, series, pilotStart: PILOT_START(), pilotEnd: PILOT_END(),
  };
}

export async function trustTable() {
  const rows = await sql`SELECT key, alpha, beta, n, updated_at FROM trust ORDER BY key`;
  const map = new Map(rows.map((r) => [r.key, { key: r.key, alpha: n(r.alpha), beta: n(r.beta), n: r.n }]));
  for (const k of Object.keys(PRIORS)) if (!map.has(k)) { const [a, b] = prior(k); map.set(k, { key: k, alpha: a, beta: b, n: 0 }); }
  return [...map.values()].map((r) => ({ ...r, trust: trustOf(r.alpha, r.beta), prior: trustOf(...prior(r.key)) })).sort((a, b) => a.key.localeCompare(b.key));
}

export async function costByDay() {
  const rows = await sql`SELECT day::text AS day, count(*)::int AS calls, sum(input_tokens)::int AS input, sum(output_tokens)::int AS output,
    sum(cost_usd)::float AS cost, count(*) FILTER (WHERE NOT ok)::int AS failed FROM llm_calls GROUP BY day ORDER BY day DESC LIMIT 30`;
  return rows;
}

export async function funnel(fromIso, toIso) {
  const [news] = await sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE cardinality(symbols) > 0)::int AS with_ticker FROM news_items WHERE fetched_at >= ${fromIso} AND fetched_at < ${toIso}`;
  const stages = await sql`SELECT outcome, stage, count(*)::int AS n FROM decisions WHERE created_at >= ${fromIso} AND created_at < ${toIso} GROUP BY 1, 2`;
  const top = await sql`SELECT split_part(reason, '. Reader:', 1) AS why, count(*)::int AS n FROM decisions
    WHERE created_at >= ${fromIso} AND created_at < ${toIso} AND outcome = 'rejected' GROUP BY 1 ORDER BY 2 DESC LIMIT 5`;
  const near = await sql`SELECT d.symbol, d.score, d.threshold, d.reason, n.url, n.headline FROM decisions d JOIN news_items n ON n.id = d.news_id
    WHERE d.created_at >= ${fromIso} AND d.created_at < ${toIso} AND d.score IS NOT NULL AND d.outcome IN ('rejected', 'shadow') ORDER BY d.score DESC LIMIT 3`;
  const sum = (o) => stages.filter((s) => s.outcome === o).reduce((a, s) => a + s.n, 0);
  return { news: news.n, withTicker: news.with_ticker, considered: stages.reduce((a, s) => a + s.n, 0), judged: stages.filter((s) => s.stage !== 'filter').reduce((a, s) => a + s.n, 0), traded: sum('traded'), watch: sum('watch'), shadow: sum('shadow'), topReasons: top, near };
}

export async function rulesHistory() {
  return sql`SELECT id, params, changed_by, note, applied, refused, created_at FROM rules ORDER BY id DESC LIMIT 20`;
}

export async function recentDecisions(limit = 60) {
  return sql`SELECT d.id, d.symbol, d.stage, d.outcome, d.reason, d.score, d.threshold, d.move_pct, d.shadow, d.created_at, n.url, n.headline, n.source
    FROM decisions d LEFT JOIN news_items n ON n.id = d.news_id ORDER BY d.id DESC LIMIT ${limit}`;
}

export async function emailsLog(limit = 40) {
  return sql`SELECT id, direction, from_addr, to_addr, subject, kind, status, parsed, rules_version, created_at, sent_at, received_at, body FROM emails WHERE kind <> 'other_sender' ORDER BY id DESC LIMIT ${limit}`;
}

export async function health() {
  const [lastTick, lastNews] = await Promise.all([getMeta('last_tick'), getMeta('last_news')]);
  const errors = await sql`SELECT at, kind, message FROM events WHERE level = 'error' AND at > now() - interval '24 hours' ORDER BY id DESC LIMIT 8`;
  const events = await sql`SELECT at, level, kind, message FROM events ORDER BY id DESC LIMIT 25`;
  return { lastTick, lastNews, errors, events };
}

export { currentRules };
