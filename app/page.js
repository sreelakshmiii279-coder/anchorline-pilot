// Mr Anand's view: how the portfolio is doing, in one screen.
import { summary } from '@/lib/data';
import { currentRules, PILOT_START, PILOT_END } from '@/lib/store';
import { compliance } from '@/lib/compliance';
import { money, pct, cls, when, shortReason } from '@/lib/fmt';
import EquityChart from './EquityChart';

export const dynamic = 'force-dynamic';

export default async function Summary() {
  const [s, { rules }] = await Promise.all([summary(), currentRules()]);
  const checks = compliance(s, rules);
  const closed = s.trades.filter((t) => t.status === 'closed');
  const best = [...closed].sort((a, b) => b.ret_pct - a.ret_pct).slice(0, 3);
  const vsMarket = s.spyPct === null ? null : s.retPct - s.spyPct;
  return (
    <>
      <h1>How the pilot is doing</h1>
      <p className="sub">Summary for Mr Anand · pilot {PILOT_START()} to {PILOT_END()} · $100,000 of pretend money at real US prices</p>
      {s.live.error && <div className="banner">The broker could not be reached just now; figures below are from the last saved snapshot.</div>}
      <div className="tiles">
        <div className="tile"><div className="k">Portfolio value</div><div className="v hero">{money(s.equity)}</div><div className={`n ${cls(s.pnl)}`}>{pct(s.retPct)} ({money(s.pnl)}) since the start</div></div>
        <div className="tile"><div className="k">Versus the market</div><div className={`v ${cls(vsMarket)}`}>{vsMarket === null ? '—' : pct(vsMarket)}</div><div className="n">S&amp;P 500 did {pct(s.spyPct)} over the same time</div></div>
        <div className="tile"><div className="k">Completed trades</div><div className="v">{s.completed} <span className="muted">/ 20</span></div><div className="bar"><div style={{ width: `${Math.min(100, (s.completed / 20) * 100)}%` }} /></div><div className="n">{s.open} open now</div></div>
        <div className="tile"><div className="k">Won / lost</div><div className="v">{closed.filter((t) => t.pnl > 0).length} / {closed.filter((t) => t.pnl <= 0).length}</div><div className="n">Largest dip from a high: {s.maxDD.toFixed(2)}%</div></div>
      </div>
      <h2>Value over the pilot</h2>
      <div className="card"><EquityChart points={s.series.map((p) => ({ at: p.at, equity: p.equity, spy: p.spy }))} /></div>
      <div className="grid2">
        <div>
          <h2>Safety rules</h2>
          <div className="card">{checks.map((c) => <p key={c.name} style={{ margin: '6px 0' }}><span className={`pill ${c.pending ? 'grey' : c.ok ? '' : 'red'}`}>{c.pending ? 'in progress' : c.ok ? 'held' : 'breached'}</span> <b>{c.name}</b><br /><span className="muted">{c.detail}</span></p>)}</div>
        </div>
        <div>
          <h2>Best trades so far</h2>
          <div className="card">{best.length ? best.map((t) => <p key={t.id} style={{ margin: '6px 0' }}><b>{t.symbol}</b> <span className={cls(t.ret_pct)}>{pct(t.ret_pct)}</span> ({money(t.pnl)})<br /><span className="muted">{shortReason(t.reason)}</span></p>) : <p className="muted">No completed trades yet. The pilot trades only when a specific news event justifies it.</p>}</div>
        </div>
      </div>
      <p className="muted" style={{ marginTop: 24 }}>Updated {when(new Date())}. The full record of every trade, with its reason and news link, is on the <a href="/karthik">investment desk</a>.</p>
    </>
  );
}
