// One family's share of the portfolio. /api/family/F07 (or 7). Unknown, negative or malformed ids → 404.
import { findFamily } from '@/lib/families';
import { summary } from '@/lib/data';
import { json, fail } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(req, { params }) {
  const { id } = await params;
  const fam = findFamily(id);
  if (!fam) return fail(404, `no family "${String(id).slice(0, 20)}": use F01 to F14`);
  const s = await summary();
  const k = fam.sharePct / 100;
  return json({ ok: true, family: fam.code, sharePct: fam.sharePct, value: +(s.equity * k).toFixed(2), start: +(s.start * k).toFixed(2), changePct: +s.retPct.toFixed(3), completedTrades: s.completed, note: 'Share split is illustrative until Anchorline confirms it.' });
}
