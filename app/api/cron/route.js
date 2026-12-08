// Hourly Vercel crons: one tick (inbox, reports, news log), and start the heartbeat chain if US hours are near.
import { after } from 'next/server';
import { tick } from '@/lib/engine';
import { nudge } from '@/lib/heartbeat';
import { json, isCron } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req) {
  if (!isCron(req)) return json({ ok: false, error: 'unauthorized' }, 401);
  const origin = process.env.PUBLIC_URL || new URL(req.url).origin;
  const result = await tick({ budgetMs: 120_000 });
  after(() => nudge(origin).catch(() => {}));
  return json({ ok: true, ...result });
}
