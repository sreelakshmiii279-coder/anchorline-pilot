// "From news to trades": how much news it takes to make one trade. One series, so no legend; values labelled.
import { funnel } from '@/lib/data';

export default async function Funnel({ hours = 24 }) {
  let f;
  try { f = await funnel(new Date(Date.now() - hours * 3600_000).toISOString(), new Date().toISOString()); } catch { return null; }
  const passed = f.traded + f.shadow + f.watch;
  const rows = [
    ['News items and filings read', f.news],
    ['Named a specific stock', f.withTicker],
    ['Stock passed price, volume and listing checks', f.judged],
    ['Cleared every check', passed],
    ['Bought', f.traded],
  ];
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="funnel">
      {rows.map(([label, n], i) => (
        <div className="frow" key={label}>
          <div className="flabel">{label}</div>
          <div className="ftrack"><div className={`fbar ${i === rows.length - 1 ? 'last' : ''}`} style={{ width: n ? `max(4px, ${(n / max) * 100}%)` : 0 }} /></div>
          <div className="fval">{n.toLocaleString('en-US')}</div>
        </div>
      ))}
      <p className="muted" style={{ margin: '10px 0 0' }}>
        Last {hours} hours.{f.shadow > 0 && ` ${f.shadow} would have been bought if the pilot had started (practice mode).`}{f.watch > 0 && ` ${f.watch} are waiting for the trading window.`} Most news is not worth a trade, and the system says so rather than forcing one.
      </p>
    </div>
  );
}
