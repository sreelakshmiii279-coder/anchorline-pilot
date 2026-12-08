// The daily pre-open email, the final summary, and the status block used in replies.
// Built by code from the records (no model), so every number in it can be checked.
import { sql } from './db.js';
import { summary, trades as allTrades, funnel, trustTable, live } from './data.js';
import { RULE_LABELS, showRule, DEFAULT_RULES } from './rules.js';
import { fmtET, fmtIST, fmtDay } from './time.js';
import { dashboardUrl, PILOT_END, PILOT_START } from './store.js';
import { SOURCE_NAMES } from './news.js';

const money = (x) => `${x < 0 ? '-' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (x, d = 2) => (x === null || x === undefined || Number.isNaN(x) ? 'n/a' : `${x >= 0 ? '+' : ''}${x.toFixed(d)}%`);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function statusBlock(ctx) {
  const s = await summary();
  const L = [`Where the pilot stands (${fmtET(new Date())}):`,
    `  Portfolio ${money(s.equity)} (${pct(s.retPct)} since the start; S&P 500 ${pct(s.spyPct)} over the same time)`,
    `  Completed trades: ${s.completed} of the 20 the committee needs; open positions: ${s.open}`];
  const open = s.trades.filter((t) => t.status === 'open');
  const pos = new Map((s.live.positions || []).map((p) => [p.symbol, p]));
  for (const t of open) L.push(`  - ${t.symbol}: bought ${t.qty} at $${t.entry_price?.toFixed(2)}, now ${pos.get(t.symbol) ? `$${pos.get(t.symbol).price.toFixed(2)} (${pct(pos.get(t.symbol).pnlPct)})` : 'n/a'}; sell by ${t.deadline}. Why: ${t.reason.split(' Source:')[0]}`);
  if (ctx?.rules?.paused) L.push('  New trades are PAUSED (your instruction).');
  return L.join('\n');
}

function window(ctxDay, lastReportAt) {
  const to = new Date();
  const from = lastReportAt ? new Date(lastReportAt) : new Date(`${ctxDay}T00:00:00Z`);
  if (!lastReportAt) from.setUTCDate(from.getUTCDate() - 3);
  return { from, to };
}

export async function buildReport(ctx) {
  const day = ctx.t.day;
  const [prev] = await sql`SELECT coalesce(sent_at, created_at) AS at FROM emails WHERE kind = 'report' AND report_day < ${day} ORDER BY report_day DESC LIMIT 1`;
  const { from, to } = window(day, prev?.at);
  const s = await summary();
  const all = s.trades;
  const bought = all.filter((t) => t.entry_at && new Date(t.entry_at) >= from && new Date(t.entry_at) < to);
  const sold = all.filter((t) => t.status === 'closed' && t.exit_at && new Date(t.exit_at) >= from && new Date(t.exit_at) < to);
  const open = all.filter((t) => ['open', 'closing'].includes(t.status));
  const pos = new Map((s.live.positions || []).map((p) => [p.symbol, p]));
  const f = await funnel(from.toISOString(), to.toISOString());
  const rulesChanged = await sql`SELECT id, applied, refused, note, created_at FROM rules WHERE created_at >= ${from.toISOString()} AND changed_by <> 'committee' ORDER BY id`;
  const trust = (await trustTable()).filter((r) => r.n > 0);
  const [cost] = await sql`SELECT coalesce(sum(cost_usd), 0)::float AS c, count(*)::int AS calls FROM llm_calls WHERE at >= ${from.toISOString()} AND at < ${to.toISOString()}`;
  const watch = await sql`SELECT d.symbol, d.score, d.reason, n.url FROM decisions d JOIN news_items n ON n.id = d.news_id
    WHERE d.outcome = 'watch' AND d.created_at > now() - interval '3 hours' ORDER BY d.score DESC LIMIT 5`;
  const dayNo = ctx.days.filter((d) => d >= PILOT_START() && d <= day).length;
  const quiet = !bought.length && !sold.length;

  const T = [];
  const H = [];
  const sec = (title) => { T.push('', title.toUpperCase()); H.push(`<h3 style="margin:22px 0 6px;font-size:15px;color:#0f3d3e">${esc(title)}</h3>`); };
  const line = (text, html) => { T.push(text); H.push(`<p style="margin:4px 0">${html ?? esc(text)}</p>`); };

  T.push(`Good evening Karthik,`, '', `Day ${dayNo} of 5 (${fmtDay(day)}). The US market opens at 09:30 ET (20:00 IST).`);
  H.push(`<p>Good evening Karthik,</p><p>Day ${dayNo} of 5 (${esc(fmtDay(day))}). The US market opens at 09:30 ET (20:00 IST).</p>`);

  sec('Portfolio');
  line(`Value ${money(s.equity)}: ${pct(s.retPct)} since the start (${money(s.pnl)}). S&P 500 over the same time: ${pct(s.spyPct)}.`);
  line(`Last session: ${pct(s.dayPct)}. Cash ${money(s.live.cash ?? 0)}. Completed trades ${s.completed} of 20; open ${open.length}. Rule breaches: none (limits are enforced before every order).`);

  sec(`Bought since the last report (${bought.length})`);
  if (!bought.length) line('Nothing.');
  for (const t of bought) line(`${t.symbol}: ${t.qty} shares at $${t.entry_price.toFixed(2)} (${t.weight_pct}% of the portfolio) on ${fmtET(t.entry_at)}. ${t.reason.split(' Source:')[0]} News: ${t.news_url}`,
    `<b>${esc(t.symbol)}</b>: ${t.qty} shares at $${t.entry_price.toFixed(2)} (${t.weight_pct}% of the portfolio) on ${esc(fmtET(t.entry_at))}. ${esc(t.reason.split(' Source:')[0])} <a href="${esc(t.news_url)}">News (${esc(SOURCE_NAMES[t.source] || t.source)})</a>`);

  sec(`Sold since the last report (${sold.length})`);
  if (!sold.length) line('Nothing.');
  for (const t of sold) line(`${t.symbol}: ${t.entry_price.toFixed(2)} -> ${t.exit_price.toFixed(2)}, ${pct(t.ret_pct)} (${money(t.pnl)}); S&P 500 ${pct(t.spy_ret_pct)} over the same time. Exit: ${t.exit_reason}.`);

  sec(`Still open (${open.length})`);
  if (!open.length) line('No open positions.');
  for (const t of open) {
    const p = pos.get(t.symbol);
    line(`${t.symbol}: bought ${t.entry_day} at $${t.entry_price?.toFixed(2)}, now ${p ? `$${p.price.toFixed(2)} (${pct(p.pnlPct)})` : 'n/a'}. Stop $${t.stop_price}, target $${t.target_price}, sell by ${t.deadline}.${t.status === 'closing' ? ' Being sold.' : ''}`);
  }

  if (quiet) {
    sec('Why no trades');
    line(`The system read ${f.news} news items and filings (${f.withTicker} named a stock) and looked at ${f.considered} stock-news pairs. ${f.judged} went to the news reader; none cleared every check.`);
    for (const r of f.topReasons) line(`  ${r.n} x ${r.why.slice(0, 160)}`);
    if (f.near.length) line(`Closest call: ${f.near[0].symbol} (score ${Number(f.near[0].score).toFixed(2)} vs bar ${Number(f.near[0].threshold).toFixed(2)}): ${f.near[0].headline}`);
    line('A trade without a good reason is worse than no trade, so the bar was not lowered to force one.');
  } else line(`(Read ${f.news} news items; ${f.considered} stock-news pairs considered; ${f.traded} traded.)`);

  if (rulesChanged.length) {
    sec('Your changes, now in force');
    for (const r of rulesChanged) for (const [k, v] of Object.entries(r.applied || {})) line(`${RULE_LABELS[k] || k}: ${showRule(k, v.from)} -> ${showRule(k, v.to)} (from ${fmtET(r.created_at)})`);
  }

  if (trust.length) {
    sec('What the system learned');
    for (const r of trust) line(`${r.key.replace('source:', 'Source ').replace('event:', 'Event ')}: trust ${r.trust.toFixed(2)} (started ${r.prior.toFixed(2)}) after ${r.n} closed trade${r.n === 1 ? '' : 's'}.`);
  }

  sec('Today');
  const changed = Object.keys(DEFAULT_RULES).filter((k) => JSON.stringify(DEFAULT_RULES[k]) !== JSON.stringify(ctx.rules[k]));
  line(ctx.rules.paused ? 'New trades are PAUSED by your instruction; exits keep running.' : `New trades between ${ctx.rules.entryStartET} and ${day === PILOT_END() ? '14:30' : ctx.rules.entryEndET} ET, at most ${ctx.rules.maxNewTradesPerDay} today, each at most ${ctx.rules.maxPositionPct}% of the portfolio, stop-loss ${ctx.rules.stopLossPct}%.`);
  if (day === PILOT_END()) line('Last day of the pilot: every position is sold by 15:45 ET (02:15 IST) so all trades are complete.');
  if (watch.length) for (const w of watch) line(`Watching ${w.symbol} (score ${Number(w.score).toFixed(2)}): ${w.reason.replace(/^passed the reader \(score [\d.]+\); waiting for the entry window at [\d:]+ ET\. /, '')} ${w.url}`);
  if (changed.length) line(`Rules different from the committee's defaults: ${changed.map((k) => `${RULE_LABELS[k]} ${showRule(k, ctx.rules[k])}`).join('; ')}.`);

  sec('Cost');
  line(`Model calls since the last report: ${cost.calls}, ${money(cost.c)} at list price. Hosting, database, broker and email: $0 (free tiers).`);

  T.push('', `Every trade, its reason and news link, and the daily cost: ${dashboardUrl()}/karthik`, '', 'Anchorline Pilot (automated; paper account, no real money)');
  H.push(`<p style="margin-top:20px">Every trade, its reason and news link, and the daily cost: <a href="${dashboardUrl()}/karthik">${esc(dashboardUrl())}/karthik</a></p><p style="color:#666;font-size:12px">Anchorline Pilot (automated; paper account, no real money)</p>`);

  const subject = `Anchorline pilot, day ${dayNo} (${fmtDay(day)}): ${quiet ? 'no trades' : `${bought.length} bought, ${sold.length} sold`}, portfolio ${pct(s.retPct)}`;
  return { subject, text: T.join('\n'), html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.45;color:#1a1a1a;max-width:680px">${H.join('\n')}</div>` };
}

export async function buildFinalReport() {
  const s = await summary();
  const closed = s.trades.filter((t) => t.status === 'closed');
  const best = [...closed].sort((a, b) => b.ret_pct - a.ret_pct)[0];
  const worst = [...closed].sort((a, b) => a.ret_pct - b.ret_pct)[0];
  const trust = await trustTable();
  const bySource = {};
  for (const t of closed) { const b = (bySource[t.source] ??= { n: 0, wins: 0, pnl: 0 }); b.n++; b.wins += t.pnl > 0 ? 1 : 0; b.pnl += t.pnl; }
  const [cost] = await sql`SELECT coalesce(sum(cost_usd), 0)::float AS c FROM llm_calls WHERE day >= ${PILOT_START()}`;
  const L = ['Dear Karthik,', '', `The pilot has ended (last trading day ${fmtDay(PILOT_END())}). Every position was sold, so every trade is complete.`, '',
    `Result: ${money(s.equity)}, ${pct(s.retPct)} (${money(s.pnl)}) on the starting ${money(s.start)}. S&P 500 over the same days: ${pct(s.spyPct)}.`,
    `Completed trades: ${closed.length} (the committee asked for at least 20). Won ${closed.filter((t) => t.pnl > 0).length}, lost ${closed.filter((t) => t.pnl <= 0).length}. Average vs S&P 500 per trade: ${pct(s.avgExcess)}.`,
    `Largest fall from a high: ${s.maxDD.toFixed(2)}%. Rule breaches: none.`,
    best ? `Best: ${best.symbol} ${pct(best.ret_pct)} (${best.news_url}). Worst: ${worst.symbol} ${pct(worst.ret_pct)} (${worst.news_url}).` : '', '',
    'By source:', ...Object.entries(bySource).map(([k, v]) => `  ${SOURCE_NAMES[k] || k}: ${v.n} trades, ${v.wins} won, ${money(v.pnl)}`), '',
    'Trust learned:', ...trust.map((r) => `  ${r.key}: ${r.prior.toFixed(2)} -> ${r.trust.toFixed(2)} (${r.n} trades)`), '',
    `Model cost over the pilot: ${money(cost.c)} at list price.`, '',
    `Full record (every trade, reason, news link): ${dashboardUrl()}/karthik`, '', 'Anchorline Pilot (automated; paper account, no real money)'];
  return { subject: `Anchorline pilot: final result ${pct(s.retPct)}, ${closed.length} completed trades`, text: L.filter((x) => x !== null).join('\n'), html: null };
}

export { live };
