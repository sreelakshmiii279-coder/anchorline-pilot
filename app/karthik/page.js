// Karthik's view: every trade with its reason and news link, the daily running cost, rules, emails, learning, health.
import { headers } from 'next/headers';
import { after } from 'next/server';
import { summary, trustTable, costByDay, rulesHistory, recentDecisions, emailsLog, health } from '@/lib/data';
import { currentRules } from '@/lib/store';
import { compliance } from '@/lib/compliance';
import { RULE_LABELS, showRule, DEFAULT_RULES } from '@/lib/rules';
import { SOURCE_NAMES } from '@/lib/news';
import { nudge } from '@/lib/heartbeat';
import { money, pct, cls, when, whenIST, shortReason } from '@/lib/fmt';
import EquityChart from '../EquityChart';
import PageHead from '../PageHead';
import Funnel from '../Funnel';
import Checks from '../Checks';

const OUTCOME = { traded: ['bought', 'ok'], shadow: ['would buy', 'blue'], watch: ['watching', 'amber'], rejected: ['passed', 'grey'] };

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Investment desk · Anchorline pilot' };

const STATUS = { open: ['open', ''], closing: ['selling', 'grey'], pending: ['order sent', 'grey'], closed: ['closed', 'grey'] };

export default async function Karthik() {
  const [s, { rules, version, since }, trust, costs, hist, decisions, emails, h] = await Promise.all([
    summary(), currentRules(), trustTable(), costByDay(), rulesHistory(), recentDecisions(80), emailsLog(30), health()]);
  const host = (await headers()).get('host');
  if (host && !host.startsWith('localhost')) after(() => nudge(`https://${host}`).catch(() => {}));
  const checks = compliance(s, rules);
  const pos = new Map((s.live.positions || []).map((p) => [p.symbol, p]));
  const totalCost = costs.reduce((a, c) => a + c.cost, 0);
  return (
    <>
      <PageHead eyebrow="For Karthik · investment desk" title="The full record" sub="Every trade, why it was made and the news behind it, what it cost to run each day, your emails and rule changes, and what the system learned." />
      <div className="page">

      <div className="tiles">
        <div className="tile lead"><div className="k">Portfolio</div><div className="v">{money(s.equity)}</div><div className={`n ${cls(s.pnl)}`}>{pct(s.retPct)} · S&amp;P {pct(s.spyPct)}</div></div>
        <div className="tile"><div className="k">Completed trades</div><div className="v">{s.completed}<span className="muted"> / 20</span></div><div className="n">{s.open} open · win rate {s.winRate === null ? '—' : `${s.winRate.toFixed(0)}%`}</div></div>
        <div className="tile"><div className="k">Realised P&amp;L</div><div className={`v ${cls(s.realized)}`}>{money(s.realized, 2)}</div><div className="n">avg vs S&amp;P per trade {pct(s.avgExcess)}</div></div>
        <div className="tile"><div className="k">Running cost</div><div className="v">{money(totalCost, 2)}</div><div className="n">model calls, all days · other services $0</div></div>
      </div>
      {s.live.error && <div className="banner">Broker unreachable right now ({s.live.error.slice(0, 120)}). Records below are from the database.</div>}
      {rules.paused && <div className="banner">New trades are paused by your email. Exits (stop-loss, target, time limit) keep running.</div>}

      <h2>Rules held</h2>
      <p className="lede">The committee's hard limits, checked against the live account.</p>
      <Checks checks={checks} />

      <h2>Portfolio vs S&amp;P 500</h2>
      <div className="card"><EquityChart points={s.series.map((p) => ({ at: p.at, equity: p.equity, spy: p.spy }))} /></div>

      <h2>From news to trades</h2>
      <p className="lede">What the system read and how much of it survived each check. The decision log at the bottom has the reason for every item.</p>
      <div className="card"><Funnel /></div>

      <h2>Every trade ({s.trades.length})</h2>
      <p className="lede">Each one with the written reason, the news link that triggered it, and how it ended.</p>
      {s.trades.length === 0 ? <div className="card"><div className="empty">No trades yet. Trading starts on the first pilot day,<br />only on news that clears every check (see the decision log below).</div></div> : (
        <div className="tablewrap"><table>
          <thead><tr><th>Stock</th><th>Status</th><th>Bought</th><th className="num">Size</th><th>Sold / sell by</th><th className="num">Result</th><th>Why (and the news)</th></tr></thead>
          <tbody>{s.trades.map((t) => {
            const p = pos.get(t.symbol);
            const live = t.status === 'open' && p ? p.pnlPct : null;
            return (
              <tr key={t.id}>
                <td><span className="sym">{t.symbol}</span><div className="muted">{t.event_type.replace(/_/g, ' ')}</div></td>
                <td><span className={`pill ${STATUS[t.status]?.[1] ?? 'grey'}`}>{STATUS[t.status]?.[0] ?? t.status}</span></td>
                <td>{t.entry_price ? `${t.qty} @ $${t.entry_price.toFixed(2)}` : `${t.qty} (order)`}<div className="muted">{when(t.entry_at || t.created_at)}</div></td>
                <td className="num">{t.weight_pct}%<div className="muted">score {t.score}</div></td>
                <td>{t.status === 'closed' ? <>{`$${t.exit_price.toFixed(2)}`}<div className="muted">{when(t.exit_at)}</div><div className="muted">{t.exit_reason}</div></> : <>{t.deadline ? `by ${t.deadline}` : '—'}<div className="muted">stop ${t.stop_price} · target ${t.target_price}</div>{t.exit_reason && <div className="muted">{t.exit_reason}</div>}</>}</td>
                <td className="num">{t.status === 'closed' ? <><span className={cls(t.pnl)}>{money(t.pnl, 2)}</span><div className={cls(t.ret_pct)}>{pct(t.ret_pct)}</div><div className="muted">S&amp;P {pct(t.spy_ret_pct)}</div></> : live !== null ? <span className={cls(live)}>{pct(live)} now</span> : '—'}</td>
                <td className="reason">{shortReason(t.reason)}<div><a href={t.news_url} target="_blank" rel="noreferrer">{t.headline.slice(0, 110)}</a> <span className="muted">({SOURCE_NAMES[t.source] || t.source}; trust {Number(t.source_trust).toFixed(2)})</span></div></td>
              </tr>);
          })}</tbody>
        </table></div>
      )}

      <h2>Cost of running the system, per day</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>Day (ET)</th><th className="num">Model calls</th><th className="num">Failed</th><th className="num">Tokens in / out</th><th className="num">Model cost</th><th className="num">Hosting, database, broker, email</th><th className="num">Total</th></tr></thead>
        <tbody>{costs.length ? costs.map((c) => <tr key={c.day}><td>{c.day}</td><td className="num">{c.calls}</td><td className="num">{c.failed}</td><td className="num">{c.input.toLocaleString('en-US')} / {c.output.toLocaleString('en-US')}</td><td className="num">{money(c.cost, 4)}</td><td className="num">$0 (free tiers)</td><td className="num"><b>{money(c.cost, 4)}</b></td></tr>) : <tr><td colSpan={7} className="muted">No model calls yet.</td></tr>}</tbody>
      </table></div>
      <p className="muted">Model cost uses Gemini list prices even though the free tier is used, so the figure shows what it would cost at scale. The analyst it replaces spent 2 hours a day.</p>

      <div className="grid2">
        <div>
          <h2>What the system learned</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>Source / event</th><th className="num">Trust now</th><th className="num">Started</th><th className="num">Trades</th></tr></thead>
            <tbody>{trust.map((r) => <tr key={r.key}><td>{r.key.startsWith('source:') ? SOURCE_NAMES[r.key.slice(7)] || r.key : `event: ${r.key.slice(6).replace(/_/g, ' ')}`}</td><td className={`num ${cls(r.trust - r.prior)}`}>{r.trust.toFixed(2)}<div className="meter" title={`now ${r.trust.toFixed(2)}, started ${r.prior.toFixed(2)}`}><div style={{ width: `${r.trust * 100}%` }} /><i style={{ left: `${r.prior * 100}%` }} /></div></td><td className="num">{r.prior.toFixed(2)}</td><td className="num">{r.n}</td></tr>)}</tbody>
          </table></div>
          <p className="muted">After each trade closes, its return against the S&amp;P 500 over the same days updates the trust of its source and event type. A source that keeps leading the system wrong counts for less in every later score.</p>
        </div>
        <div>
          <h2>Rules in force (v{version}, since {when(since)})</h2>
          <div className="tablewrap"><table><tbody>{Object.keys(DEFAULT_RULES).map((k) => {
            const changed = JSON.stringify(rules[k]) !== JSON.stringify(DEFAULT_RULES[k]);
            return <tr key={k}><td>{RULE_LABELS[k]}</td><td className="num"><b>{showRule(k, rules[k])}</b>{changed && <div className="muted">committee: {showRule(k, DEFAULT_RULES[k])}</div>}</td></tr>;
          })}</tbody></table></div>
          <p className="muted">Fixed, never changeable by email: no margin, no shorting, a news event and link for every buy, a stop-loss on every position, paper account only.</p>
        </div>
      </div>

      <h2>Rule changes</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>When</th><th>By</th><th>Applied</th><th>Not applied</th></tr></thead>
        <tbody>{hist.map((r) => <tr key={r.id}><td>v{r.id} · {when(r.created_at)}<div className="muted">{whenIST(r.created_at)}</div></td><td>{r.changed_by}<div className="muted">{r.note}</div></td>
          <td>{Object.entries(r.applied || {}).map(([k, v]) => <div key={k}>{RULE_LABELS[k] || k}: {showRule(k, v.from)} → <b>{showRule(k, v.to)}</b></div>)}{r.changed_by === 'committee' && 'starting rules'}</td>
          <td className="muted">{(r.refused || []).map((x, i) => <div key={i}>{RULE_LABELS[x.key] || x.key}: {x.why}</div>)}</td></tr>)}</tbody>
      </table></div>

      <h2>Emails</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>When</th><th>Direction</th><th>Subject</th><th>What happened</th></tr></thead>
        <tbody>{emails.length ? emails.map((e) => <tr key={e.id}><td>{when(e.received_at || e.sent_at || e.created_at)}</td><td>{e.direction === 'in' ? `from ${e.from_addr === process.env.KARTHIK_EMAIL ? 'Karthik' : 'other sender'}` : `to ${e.to_addr === process.env.KARTHIK_EMAIL ? 'Karthik' : 'test inbox'}`}</td>
          <td>{e.subject}<details><summary>read</summary><pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{String(e.body || '').slice(0, 4000)}</pre></details></td>
          <td><span className="pill grey">{e.kind.replace(/_/g, ' ')}</span> <span className="muted">{e.status}{e.rules_version ? ` · rules v${e.rules_version}` : ''}{e.parsed?.why ? ` · ${e.parsed.why}` : ''}</span></td></tr>) : <tr><td colSpan={4} className="muted">No emails yet. The first report goes out before the first pilot open.</td></tr>}</tbody>
      </table></div>

      <h2>Decision log (latest 80, including everything rejected)</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>When</th><th>Stock</th><th>Outcome</th><th>Why</th></tr></thead>
        <tbody>{decisions.length ? decisions.map((d) => <tr key={d.id}><td>{when(d.created_at)}</td><td><span className="sym">{d.symbol}</span><div className="muted">{SOURCE_NAMES[d.source] || d.source}</div></td>
          <td><span className={`pill ${OUTCOME[d.outcome]?.[1] || 'grey'}`}>{OUTCOME[d.outcome]?.[0] || d.outcome}</span>{d.shadow && d.outcome !== 'shadow' && <div className="muted">practice mode</div>}<div className="muted">{d.stage}{d.score !== null ? ` · ${Number(d.score).toFixed(2)}/${Number(d.threshold).toFixed(2)}` : ''}</div></td>
          <td className="reason">{d.reason}{d.url && <div><a href={d.url} target="_blank" rel="noreferrer">{String(d.headline).slice(0, 100)}</a></div>}</td></tr>) : <tr><td colSpan={4} className="muted">Nothing decided yet.</td></tr>}</tbody>
      </table></div>

      <h2>System health</h2>
      <div className="card">
        <p style={{ margin: 0 }}>Last check: <b>{when(h.lastTick)}</b> ({whenIST(h.lastTick)}) · last news fetch {when(h.lastNews)} · errors in the last 24 h: {h.errors.length}</p>
        {h.errors.length > 0 && <ul className="muted">{h.errors.map((e, i) => <li key={i}>{when(e.at)} {e.kind}: {e.message}</li>)}</ul>}
        <details><summary>Activity log</summary><ul className="muted">{h.events.map((e, i) => <li key={i}>{when(e.at)} [{e.level}] {e.kind}: {e.message}</li>)}</ul></details>
      </div>
      </div>
    </>
  );
}
