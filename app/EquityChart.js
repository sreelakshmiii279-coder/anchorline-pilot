'use client';
// Portfolio vs S&P 500, both indexed to 100 at the pilot start (one axis). Hover shows both values.
import { useState } from 'react';

const W = 760, H = 240, PL = 44, PR = 70, PT = 12, PB = 26;

export default function EquityChart({ points, scale = 1, label = 'Portfolio' }) {
  const [hover, setHover] = useState(null);
  const pts = points.filter((p) => p.equity);
  if (pts.length < 2) return <div className="empty">The chart fills in once the pilot has a few price snapshots<br />(every 15 minutes in US hours).</div>;
  const e0 = pts[0].equity, s0 = pts.find((p) => p.spy)?.spy;
  const rows = pts.map((p, i) => ({ i, at: p.at, a: (p.equity / e0) * 100, b: s0 && p.spy ? (p.spy / s0) * 100 : null, value: p.equity * scale }));
  const vals = rows.flatMap((r) => [r.a, r.b]).filter((v) => v !== null);
  let lo = Math.min(...vals, 100), hi = Math.max(...vals, 100);
  const pad = Math.max(0.2, (hi - lo) * 0.15); lo -= pad; hi += pad;
  const x = (i) => PL + (i / (rows.length - 1)) * (W - PL - PR);
  const y = (v) => PT + (1 - (v - lo) / (hi - lo)) * (H - PT - PB);
  const path = (k) => rows.filter((r) => r[k] !== null).map((r, j) => `${j ? 'L' : 'M'}${x(r.i).toFixed(1)},${y(r[k]).toFixed(1)}`).join('');
  const ticks = [lo, (lo + hi) / 2, hi].map((v) => +v.toFixed(1));
  const last = rows.at(-1);
  const fmt = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d));
  const onMove = (ev) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - PL) / (W - PL - PR)) * (rows.length - 1));
    setHover(rows[Math.max(0, Math.min(rows.length - 1, i))]);
  };
  return (
    <div className="chart">
      <div className="legend"><span><i style={{ background: 'var(--series-1)' }} />{label}</span><span><i style={{ background: 'var(--series-2)' }} />S&amp;P 500 (SPY)</span><span className="muted">Both start at 100</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} against the S&P 500, indexed to 100`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => <g key={t}><line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke="var(--grid)" /><text x={PL - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)">{t}</text></g>)}
        <line x1={PL} x2={W - PR} y1={y(100)} y2={y(100)} stroke="var(--ink-3)" strokeDasharray="3 4" />
        <path d={path('b')} fill="none" stroke="var(--series-2)" strokeWidth="2" strokeLinejoin="round" />
        <path d={path('a')} fill="none" stroke="var(--series-1)" strokeWidth="2" strokeLinejoin="round" />
        <text x={x(last.i) + 6} y={y(last.a) + 4} fontSize="11" fill="var(--ink)">{last.a.toFixed(1)}</text>
        {last.b !== null && <text x={x(last.i) + 6} y={y(last.b) + 4} fontSize="11" fill="var(--ink-2)">{last.b.toFixed(1)}</text>}
        <text x={PL} y={H - 6} fontSize="11" fill="var(--ink-3)">{fmt(rows[0].at)} ET</text>
        <text x={W - PR} y={H - 6} fontSize="11" fill="var(--ink-3)" textAnchor="end">{fmt(last.at)} ET</text>
        {hover && <g><line x1={x(hover.i)} x2={x(hover.i)} y1={PT} y2={H - PB} stroke="var(--ink-3)" />
          <circle cx={x(hover.i)} cy={y(hover.a)} r="4" fill="var(--series-1)" stroke="var(--surface)" strokeWidth="2" />
          {hover.b !== null && <circle cx={x(hover.i)} cy={y(hover.b)} r="4" fill="var(--series-2)" stroke="var(--surface)" strokeWidth="2" />}</g>}
      </svg>
      {hover && <div className="tip" style={{ left: `${Math.min(70, (x(hover.i) / W) * 100)}%`, top: 30 }}>
        <div>{fmt(hover.at)} ET</div>
        <div>{label}: <b>{hover.a.toFixed(2)}</b> (${hover.value.toLocaleString('en-US', { maximumFractionDigits: 0 })})</div>
        {hover.b !== null && <div>S&amp;P 500: <b>{hover.b.toFixed(2)}</b></div>}
      </div>}
    </div>
  );
}
