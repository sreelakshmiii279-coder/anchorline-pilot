// Public list of trades with their reasons and news links. ?status=open|closed|pending|closing (optional), ?limit=1..500.
import { trades } from '@/lib/data';
import { json, fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
const STATUSES = ['open', 'closed', 'pending', 'closing'];

export async function GET(req) {
  const q = new URL(req.url).searchParams;
  const status = q.get('status');
  if (status !== null && !STATUSES.includes(status)) return fail(400, `status must be one of ${STATUSES.join(', ')}`);
  const limitRaw = q.get('limit');
  let limit = 500;
  if (limitRaw !== null) {
    if (!/^\d+$/.test(limitRaw)) return fail(400, 'limit must be a whole number from 1 to 500');
    limit = Number(limitRaw);
    if (limit < 1 || limit > 500) return fail(400, 'limit must be a whole number from 1 to 500');
  }
  const rows = (await trades({ status: status ?? undefined })).slice(0, limit);
  return json({ ok: true, count: rows.length, trades: rows.map((t) => ({ id: t.id, symbol: t.symbol, status: t.status, qty: t.qty, entryPrice: t.entry_price, entryAt: t.entry_at, exitPrice: t.exit_price, exitAt: t.exit_at,
    exitReason: t.exit_reason, pnl: t.pnl, returnPct: t.ret_pct, spyReturnPct: t.spy_ret_pct, reason: t.reason, newsUrl: t.news_url, headline: t.headline, source: t.source, eventType: t.event_type, weightPct: t.weight_pct, sellBy: t.deadline })) });
}
