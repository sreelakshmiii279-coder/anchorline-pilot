// Public health and headline numbers (no secrets, no personal data).
import { summary, health } from '@/lib/data';
import { json } from '@/lib/http';
import { currentRules } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [s, h, r] = await Promise.all([summary(), health(), currentRules()]);
    return json({ ok: true, equity: s.equity, returnPct: +s.retPct.toFixed(3), spyPct: s.spyPct === null ? null : +s.spyPct.toFixed(3), completedTrades: s.completed, openPositions: s.open,
      pilot: { start: s.pilotStart, end: s.pilotEnd }, rulesVersion: r.version, rules: r.rules, lastTick: h.lastTick, lastNews: h.lastNews, errors24h: h.errors.length, broker: s.live.error ? 'unreachable' : 'ok' });
  } catch (e) { return json({ ok: false, error: e.message }, 500); }
}
