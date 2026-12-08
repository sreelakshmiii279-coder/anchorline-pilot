// Self-waking loop for US hours: each heartbeat runs one tick, waits until a minute has passed, then calls the next.
// Outside the active window the chain stops and the hourly Vercel crons keep things going (inbox, reports).
// A lease with a token makes sure only ONE chain is alive.
import { sql } from './db.js';
import { et, hhmm } from './time.js';

const LEASE_SECONDS = 150;

export async function claimChain(token) {
  const rows = await sql`
    INSERT INTO meta (key, value, until) VALUES ('chain', ${token}, now() + make_interval(secs => ${LEASE_SECONDS}))
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, until = EXCLUDED.until
    WHERE meta.until IS NULL OR meta.until < now() OR meta.value = ${token}
    RETURNING key`;
  return rows.length > 0;
}
export const releaseChain = (token) => sql`UPDATE meta SET until = NULL WHERE key = 'chain' AND value = ${token}`;

/** Keep the chain alive on trading days from 07:30 to 16:45 ET, or while emails wait to be sent. */
export async function chainWanted(now = new Date()) {
  const t = et(now);
  const [cal] = await sql`SELECT open_min, close_min FROM calendar WHERE day = ${t.day}`;
  if (cal && t.minutes >= hhmm('07:30') && t.minutes <= cal.close_min + 45) return true;
  const [q] = await sql`SELECT count(*)::int AS n FROM emails WHERE direction = 'out' AND status = 'queued' AND attempts < 5`;
  return q.n > 0;
}

export async function callHeartbeat(origin, token) {
  const url = `${origin}/api/heartbeat${token ? `?t=${encodeURIComponent(token)}` : ''}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, signal: AbortSignal.timeout(10_000), cache: 'no-store' });
      if (r.ok) return true;
    } catch (e) { console.error('heartbeat call failed', e.message); }
  }
  return false;
}

/** Restart the chain if it should be running and is not (called by crons and page views). */
export async function nudge(origin) {
  const [alive] = await sql`SELECT 1 FROM meta WHERE key = 'chain' AND until > now()`;
  if (alive) return false;
  if (await chainWanted()) return callHeartbeat(origin);
  return false;
}
