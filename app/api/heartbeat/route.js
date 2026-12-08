// The self-waking loop (see lib/heartbeat.js). Answers at once, then ticks, waits out the minute and calls itself.
import { after } from 'next/server';
import { randomUUID } from 'node:crypto';
import { tick } from '@/lib/engine';
import { claimChain, releaseChain, chainWanted, callHeartbeat } from '@/lib/heartbeat';
import { json, isCron } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const INTERVAL = 60_000;
const TICK_LIMIT = 100_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function GET(req) {
  if (!isCron(req)) return json({ ok: false, error: 'unauthorized' }, 401);
  const url = new URL(req.url);
  const token = url.searchParams.get('t') || randomUUID();
  if (!(await claimChain(token))) return json({ ok: true, chain: 'another heartbeat chain is already running' });
  const origin = process.env.PUBLIC_URL || url.origin;
  after(async () => {
    const t0 = Date.now();
    try {
      await Promise.race([tick({ budgetMs: 80_000 }), sleep(TICK_LIMIT).then(() => { throw new Error('tick took too long; chain continues'); })]);
    } catch (e) { console.error('heartbeat tick failed', e); }
    if (!(await chainWanted())) { await releaseChain(token); return; }
    if (!(await claimChain(token))) return;
    await sleep(Math.max(1_000, INTERVAL - (Date.now() - t0)));
    await callHeartbeat(origin, token);
  });
  return json({ ok: true, chain: token }, 202);
}
