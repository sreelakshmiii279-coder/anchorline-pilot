// TEST ONLY: rate news items with the real judge. Body: { items: [{ key, symbol, source, headline, summary?, body?, published_at?, movePct? }], guidance? }
import { json, fail, isTest, readJson } from '@/lib/http';
import { judgeBatch } from '@/lib/judge';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(req) {
  if (!isTest(req)) return fail(401, 'unauthorized');
  const { body, error } = await readJson(req, 200_000);
  if (error) return fail(400, error);
  const items = body.items;
  if (!Array.isArray(items) || !items.length || items.length > 10) return fail(400, 'items must be a list of 1 to 10 news items');
  for (const [i, it] of items.entries()) {
    if (!it || typeof it !== 'object') return fail(400, `item ${i} is not an object`);
    if (!/^[A-Z]{1,5}([.-][A-Z])?$/.test(String(it.symbol))) return fail(400, `item ${i}: symbol must be a ticker`);
    if (typeof it.headline !== 'string' || !it.headline.trim()) return fail(400, `item ${i}: headline is required`);
    if (it.movePct !== undefined && it.movePct !== null && (typeof it.movePct !== 'number' || !Number.isFinite(it.movePct))) return fail(400, `item ${i}: movePct must be a number`);
  }
  const g = Array.isArray(body.guidance) ? body.guidance.filter((x) => typeof x === 'string').slice(0, 10) : [];
  try {
    const res = await judgeBatch(items.map((it, i) => ({ key: String(it.key ?? i), symbol: it.symbol, source: String(it.source || 'test'), headline: it.headline, summary: it.summary || '', body: it.body || '', published_at: it.published_at || new Date().toISOString(), movePct: it.movePct ?? null })), g);
    return json({ ok: true, ratings: Object.fromEntries(res) });
  } catch (e) { return fail(503, `news reader unavailable: ${e.message}`); }
}
