// TEST ONLY: run one tick now. Body (optional): { force: true } also refreshes news and takes a snapshot.
import { json, fail, isTest } from '@/lib/http';
import { tick } from '@/lib/engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req) {
  if (!isTest(req)) return fail(401, 'unauthorized');
  let b = {};
  try { b = (await req.json()) || {}; } catch {}
  return json({ ok: true, ...(await tick({ force: !!b.force, shadowDecide: !!b.shadowDecide, budgetMs: 200_000 })) });
}
