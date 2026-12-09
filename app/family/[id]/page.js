// A client family's view of its own share. One representative family per the brief; codes F01-F14 all work.
import { notFound } from 'next/navigation';
import { findFamily } from '@/lib/families';
import { summary } from '@/lib/data';
import { currentRules } from '@/lib/store';
import { money, pct, cls, shortReason } from '@/lib/fmt';
import EquityChart from '../../EquityChart';
import PageHead from '../../PageHead';

export const dynamic = 'force-dynamic';

// Categorical slots in fixed order (validated reference palette); cash is a neutral, never a series hue.
const SLOTS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)', 'var(--series-7)'];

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
  const all = (s.live.positions || []).map((p) => ({ ...p, w: (p.value / s.equity) * 100 })).sort((a, b) => b.w - a.w);
  // Up to 6 named holdings; the rest fold into "Other" so no colour is ever generated.
  const named = all.slice(0, all.length > 7 ? 6 : 7);
  const rest = all.slice(named.length);
  const holdings = rest.length ? [...named, { symbol: 'Other', w: rest.reduce((a, h) => a + h.w, 0), value: rest.reduce((a, h) => a + h.value, 0), pnlPct: null, other: rest.length }] : named;
  const cash = s.live.cash ?? null;
  const cashW = cash !== null ? (cash / s.equity) * 100 : null;
  const recent = s.trades.filter((t) => t.status === 'closed').slice(0, 6);
  return (
    <>
      <PageHead eyebrow={`For ${fam.label}'s point of contact`} title={`${fam.label}: your share`}
        sub={`Your family holds ${fam.sharePct}% of the pilot portfolio, so every gain or loss is shared in that proportion.`} />
      <div className="page">
        <div className="tiles">
          <div className="tile lead"><div className="k">Your share today</div><div className="v hero">{money(value)}</div><div className={`n ${cls(s.pnl)}`}>{pct(s.retPct)} ({money(s.pnl * k)}) since the start</div></div>
          <div className="tile"><div className="k">You started with</div><div className="v">{money(s.start * k)}</div><div className="n">{fam.sharePct}% of {money(s.start)}</div></div>
          <div className="tile"><div className="k">Versus the market</div><div className={`v ${cls(s.spyPct === null ? null : s.retPct - s.spyPct)}`}>{s.spyPct === null ? '—' : pct(s.retPct - s.spyPct)}</div><div className="n">S&amp;P 500 did {pct(s.spyPct)}</div></div>
          <div className="tile"><div className="k">Completed trades</div><div className="v">{s.completed}</div><div className="n">{s.open} positions open now</div></div>
        </div>

        <h2>How your share has moved</h2>
        <p className="lede">Your share against the S&amp;P 500, both starting at 100. Hover for the value in dollars.</p>
        <div className="card"><EquityChart points={s.series.map((p) => ({ at: p.at, equity: p.equity, spy: p.spy }))} scale={k} label="Your share" /></div>

        <div className="grid2">
          <div>
            <h2>Where the money is now</h2>
            <p className="lede">Each holding's share of the portfolio, and your part of it.</p>
            <div className="card">
              <div className="alloc" role="img" aria-label="Portfolio split between holdings and cash">
                {holdings.map((h, i) => <div key={h.symbol} style={{ width: `${h.w}%`, background: SLOTS[i] }} title={`${h.symbol} ${h.w.toFixed(1)}%`} />)}
                {cashW !== null && <div style={{ width: `${cashW}%`, background: 'var(--grid)' }} title={`Cash ${cashW.toFixed(1)}%`} />}
              </div>
              <table>
                <thead><tr><th>Holding</th><th className="num">Share</th><th className="num">Your part</th></tr></thead>
                <tbody>
                  {holdings.map((h, i) => <tr key={h.symbol}><td><span className="swatch" style={{ background: SLOTS[i] }} />{h.other ? <>Other ({h.other} stocks)</> : <><span className="sym">{h.symbol}</span> {h.pnlPct !== null && <span className={`muted ${cls(h.pnlPct)}`}>{pct(h.pnlPct)}</span>}</>}</td><td className="num">{h.w.toFixed(1)}%</td><td className="num">{money(h.value * k)}</td></tr>)}
                  <tr><td><span className="swatch" style={{ background: 'var(--grid)', outline: '1px solid var(--line)' }} />Cash</td><td className="num">{cashW === null ? '—' : `${cashW.toFixed(1)}%`}</td><td className="num">{money((cash ?? 0) * k)}</td></tr>
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <h2>How your money is protected</h2>
            <p className="lede">Limits the system cannot break, whatever the news says.</p>
            <div className="checks" style={{ gridTemplateColumns: '1fr' }}>
              {[
                [`At most ${rules.maxPositionPct}% in any one company`, 'One bad decision cannot sink the portfolio.'],
                [`Automatic stop-loss at ${rules.stopLossPct}%`, `Every position is also sold within ${rules.maxHoldDays} trading days.`],
                ['Never borrows, never runs out of cash', `At least ${rules.minCashPct}% stays in cash before any purchase.`],
                ['Every purchase has a public reason', 'A specific news event, written down with its link so anyone can check it.'],
              ].map(([b, t]) => <div className="check" key={b}><div className="ic" aria-hidden="true">✓</div><div><b>{b}</b><span>{t}</span></div></div>)}
            </div>
          </div>
        </div>

        <h2>Recent completed trades</h2>
        <p className="lede">What was bought, why, and what it meant for your family.</p>
        <div className="card tlist">{recent.length ? recent.map((t) => <p key={t.id}><span className="sym">{t.symbol}</span> <b className={cls(t.pnl)}>{pct(t.ret_pct)}</b>, your part <b className={cls(t.pnl)}>{money(t.pnl * k, 2)}</b><br /><span className="muted">{shortReason(t.reason)} <a href={t.news_url} target="_blank" rel="noreferrer">Read the news</a></span></p>) : <div className="empty">No completed trades yet.<br />Your share is fully in cash until the pilot starts.</div>}</div>
        <p className="muted" style={{ marginTop: 22 }}>The split between the 14 families shown here is illustrative until Anchorline confirms it. In live use each family would sign in and see only its own page.</p>
      </div>
    </>
  );
}
