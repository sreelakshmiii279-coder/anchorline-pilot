// A client family's view of its own share. One representative family per the brief; codes F01-F14 all work.
import { notFound } from 'next/navigation';
import { findFamily } from '@/lib/families';
import { summary } from '@/lib/data';
import { currentRules } from '@/lib/store';
import { money, pct, cls, shortReason } from '@/lib/fmt';
import EquityChart from '../../EquityChart';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }) {
  const fam = findFamily((await params).id);
  return { title: fam ? `${fam.label} · Anchorline pilot` : 'Family not found' };
}

export default async function Family({ params }) {
  const fam = findFamily((await params).id);
  if (!fam) notFound();
  const [s, { rules }] = await Promise.all([summary(), currentRules()]);
  const k = fam.sharePct / 100;
  const value = s.equity * k;
  const holdings = (s.live.positions || []).map((p) => ({ ...p, w: (p.value / s.equity) * 100 })).sort((a, b) => b.w - a.w);
  const cashW = s.live.cash ? (s.live.cash / s.equity) * 100 : null;
  const recent = s.trades.filter((t) => t.status === 'closed').slice(0, 6);
  return (
    <>
      <h1>{fam.label}: your share of the pilot</h1>
      <p className="sub">Your family holds {fam.sharePct}% of the pilot portfolio. Every gain or loss is shared in that proportion.</p>
      <div className="tiles">
        <div className="tile"><div className="k">Your share today</div><div className="v hero">{money(value)}</div><div className={`n ${cls(s.pnl)}`}>{pct(s.retPct)} ({money(s.pnl * k)}) since the start</div></div>
        <div className="tile"><div className="k">You started with</div><div className="v">{money(s.start * k)}</div><div className="n">{fam.sharePct}% of {money(s.start)}</div></div>
        <div className="tile"><div className="k">Completed trades</div><div className="v">{s.completed}</div><div className="n">{s.open} positions open</div></div>
      </div>
      <h2>How your share has moved</h2>
      <div className="card"><EquityChart points={s.series.map((p) => ({ at: p.at, equity: p.equity, spy: p.spy }))} scale={k} label="Your share" /></div>
      <div className="grid2">
        <div>
          <h2>Where the money is now</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>Holding</th><th className="num">Share of portfolio</th><th className="num">Your part</th></tr></thead>
            <tbody>
              {holdings.map((h) => <tr key={h.symbol}><td><b>{h.symbol}</b> <span className={`muted ${cls(h.pnlPct)}`}>{pct(h.pnlPct)}</span></td><td className="num">{h.w.toFixed(1)}%</td><td className="num">{money(h.value * k)}</td></tr>)}
              <tr><td>Cash</td><td className="num">{cashW === null ? '—' : `${cashW.toFixed(1)}%`}</td><td className="num">{money((s.live.cash ?? 0) * k)}</td></tr>
            </tbody>
          </table></div>
        </div>
        <div>
          <h2>How your money is protected</h2>
          <div className="card">
            <p>No single company is ever more than {rules.maxPositionPct}% of the portfolio, so one bad decision cannot sink it.</p>
            <p>Every position has an automatic stop-loss at {rules.stopLossPct}% and is sold within {rules.maxHoldDays} trading days.</p>
            <p>The account never borrows and never runs out of cash: at least {rules.minCashPct}% stays in cash before any purchase.</p>
            <p>Every purchase is made because of a specific public news event, written down with its link so it can be checked.</p>
          </div>
        </div>
      </div>
      <h2>Recent completed trades</h2>
      <div className="card">{recent.length ? recent.map((t) => <p key={t.id} style={{ margin: '8px 0' }}><b>{t.symbol}</b> <span className={cls(t.pnl)}>{pct(t.ret_pct)}</span>, your part {money(t.pnl * k, 2)}<br /><span className="muted">{shortReason(t.reason)} <a href={t.news_url} target="_blank" rel="noreferrer">news</a></span></p>) : <p className="muted">No completed trades yet.</p>}</div>
      <p className="muted" style={{ marginTop: 20 }}>The split between the 14 families shown here is illustrative until Anchorline confirms it. In live use each family would sign in and see only its own page.</p>
    </>
  );
}
