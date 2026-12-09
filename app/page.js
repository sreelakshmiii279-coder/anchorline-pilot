// Mr Anand's view: how the portfolio is doing, in one screen.
import { summary } from '@/lib/data';
import { currentRules, PILOT_START, PILOT_END } from '@/lib/store';
import { compliance } from '@/lib/compliance';
import { money, pct, cls, when, shortReason } from '@/lib/fmt';
import { fmtDay } from '@/lib/time';
import EquityChart from './EquityChart';
import PageHead from './PageHead';
import Funnel from './Funnel';
import Checks from './Checks';

export const dynamic = 'force-dynamic';

export default async function Summary() {
  const [s, { rules }] = await Promise.all([summary(), currentRules()]);
  const checks = compliance(s, rules);
  const closed = s.trades.filter((t) => t.status === 'closed');
  const best = [...closed].sort((a, b) => b.ret_pct - a.ret_pct).slice(0, 4);
  const vsMarket = s.spyPct === null ? null : s.retPct - s.spyPct;
  const won = closed.filter((t) => t.pnl > 0).length;
  return (
    <>
      <PageHead eyebrow="For Mr Anand · overall summary" title="How the pilot is doing"
        sub={`${fmtDay(PILOT_START())} to ${fmtDay(PILOT_END())}. $100,000 of pretend money at real US prices; every purchase made because of a specific, linked news event.`} />
      <div className="page">
        <div className="tiles">
          <div className="tile lead"><div className="k">Portfolio value</div><div className="v hero">{money(s.equity)}</div><div className={`n ${cls(s.pnl)}`}>{pct(s.retPct)} ({money(s.pnl)}) since the start</div></div>
          <div className="tile"><div className="k">Versus the market</div><div className={`v ${cls(vsMarket)}`}>{vsMarket === null ? '—' : pct(vsMarket)}</div><div className="n">S&amp;P 500 did {pct(s.spyPct)} over the same time</div></div>
          <div className="tile"><div className="k">Completed trades</div><div className="v">{s.completed} <span className="muted">/ 20 goal</span></div><div className="bar"><div style={{ width: `${Math.min(100, (s.completed / 20) * 100)}%` }} /></div><div className="n">{s.open} open now</div></div>
          <div className="tile"><div className="k">Won / lost</div><div className="v">{won} <span className="muted">/</span> {closed.length - won}</div><div className="n">Largest dip from a high: {s.maxDD.toFixed(2)}%</div></div>
        </div>
        {s.live.error && <div className="banner">The broker could not be reached just now; figures are from the last saved snapshot.</div>}

        <h2>Value over the pilot</h2>
        <p className="lede">The portfolio against simply holding the S&amp;P 500, both starting at 100.</p>
        <div className="card"><EquityChart points={s.series.map((p) => ({ at: p.at, equity: p.equity, spy: p.spy }))} /></div>

        <div className="grid2">
          <div>
            <h2>From news to trades</h2>
            <p className="lede">How selective the system is: what it read, and how little of it became a trade.</p>
            <div className="card"><Funnel /></div>
          </div>
          <div>
            <h2>Best trades so far</h2>
            <p className="lede">Completed trades with the highest return, and the news behind each.</p>
            <div className="card tlist">{best.length ? best.map((t) => <p key={t.id}><span className="sym">{t.symbol}</span> <b className={cls(t.ret_pct)}>{pct(t.ret_pct)}</b> <span className="muted">({money(t.pnl)})</span><br /><span className="muted">{shortReason(t.reason)}</span></p>) : <div className="empty">No completed trades yet.<br />The pilot trades only when a specific news event justifies it.</div>}</div>
          </div>
        </div>

        <h2>Safety rules</h2>
        <p className="lede">Checked against the live account on every page load.</p>
        <Checks checks={checks} />

        <p className="muted" style={{ marginTop: 28 }}>Updated {when(new Date())}. Every trade, with its reason and news link, is on the <a href="/karthik">investment desk</a>.</p>
      </div>
    </>
  );
}
