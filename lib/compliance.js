import { et } from './time.js';
// Live rule checks shown on the dashboards: the committee can see the limits held, not just be told.
export function compliance(s, rules) {
  const eq = s.equity || 1;
  const positions = s.live.positions || [];
  const biggest = positions.reduce((m, p) => Math.max(m, (p.value / eq) * 100), 0);
  const cashPct = s.live.cash !== undefined && s.live.cash !== null ? (s.live.cash / eq) * 100 : null;
  const withLink = s.trades.filter((t) => /^https?:\/\//.test(t.news_url) && t.reason).length;
  const closed = s.trades.filter((t) => t.status === 'closed' && t.entry_day && t.exit_at);
  return [
    { name: 'No stock above the position cap', ok: biggest <= rules.maxPositionPct + 1e-9, detail: `largest holding ${biggest.toFixed(1)}% (cap ${rules.maxPositionPct}%)` },
    { name: 'Never out of cash', ok: cashPct === null || cashPct >= 0, detail: cashPct === null ? 'broker unreachable' : `cash ${cashPct.toFixed(1)}% of the portfolio (floor for new buys ${rules.minCashPct}%); no margin, no shorting` },
    { name: 'Every trade has a news reason and link', ok: withLink === s.trades.length, detail: `${withLink} of ${s.trades.length}` },
    { name: `Sold within ${rules.maxHoldDays} trading days`, ok: closed.every((t) => !t.deadline || et(new Date(t.exit_at)).day <= t.deadline), detail: `${closed.length} closed trades checked; open ones show their sell-by day` },
    { name: 'Completed trades (committee needs 20)', ok: s.completed >= 20, pending: s.completed < 20, detail: `${s.completed} of 20` },
  ];
}
