// Full-width dark header band for every view: title on the left, the pilot clock on the right.
import { pulse } from '@/lib/pulse';

const OUTCOME = { traded: ['bought', 'ok'], shadow: ['would buy', 'blue'], watch: ['watching', 'amber'], rejected: ['passed', 'grey'] };

export default async function PageHead({ eyebrow, title, sub }) {
  const p = await pulse();
  return (
    <>
      {p && p.ticker.length > 0 && (
        <div className="tape" aria-label="Latest decisions">
          <span className="tape-label">Latest decisions</span>
          <div className="tape-track">
            <div className="tape-run">
              {[0, 1].map((copy) => p.ticker.map((x) => (
                <span key={`${copy}-${x.id}`} className="tick" aria-hidden={copy === 1 ? 'true' : undefined}>
                  <b>{x.symbol}</b>
                  <span className={`pill ${OUTCOME[x.outcome]?.[1] || 'grey'}`}>{OUTCOME[x.outcome]?.[0] || x.outcome}</span>
                  {x.score !== null && <em>{x.score.toFixed(2)}</em>}
                  <span className="tick-h">{x.headline}</span>
                </span>
              )))}
            </div>
          </div>
        </div>
      )}
      <section className="band">
        <div className="band-in">
          <div className="band-text">
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h1>{title}</h1>
            {sub && <p className="band-sub">{sub}</p>}
          </div>
          {p && (
            <div className="clock" aria-label="Pilot schedule">
              <div className="clock-top">
                <span className={`dot ${p.open ? 'live' : ''}`} aria-hidden="true" />
                <b>{p.open ? 'US market open' : 'US market closed'}</b>
                {!p.open && p.nextOpen && <span>· opens {p.nextOpen.label}, {p.nextOpen.ist} IST</span>}
              </div>
              <ol className="days">
                {p.days.map((d, i) => <li key={d.day} className={d.state}><small>Day {i + 1}</small>{d.label.replace(/ Dec$/, '')}</li>)}
              </ol>
              <div className="clock-foot">
                {p.phase === 'before' && <>Pilot starts in <b>{p.daysToStart} day{p.daysToStart === 1 ? '' : 's'}</b>. Until then it runs in practice mode: it reads the news and decides, but places no orders.</>}
                {p.phase === 'live' && <>Pilot live{p.dayNo > 0 ? <>: day <b>{p.dayNo} of {p.days.length}</b></> : ' (no session today)'}. Runs on its own, every minute in US hours.</>}
                {p.phase === 'done' && <>Pilot complete. Every position was sold by the last day.</>}
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
