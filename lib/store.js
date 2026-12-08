// Small database helpers shared by the engine and the pages.
import { sql } from './db.js';
import { DEFAULT_RULES } from './rules.js';
import { prior, trustOf } from './trust.js';
import { et, isDay } from './time.js';

export const PILOT_START = () => process.env.PILOT_START || '2026-12-14';
export const PILOT_END = () => process.env.PILOT_END || '2026-12-18';
export const START_EQUITY = 100000;
export const dashboardUrl = () => (process.env.PUBLIC_URL || 'https://anchorline-pilot.vercel.app').replace(/\/$/, '');

export async function currentRules() {
  const [r] = await sql`SELECT id, params, created_at FROM rules ORDER BY id DESC LIMIT 1`;
  if (r) return { version: r.id, rules: { ...DEFAULT_RULES, ...r.params }, since: r.created_at };
  const [n] = await sql`INSERT INTO rules (params, changed_by, note) VALUES (${JSON.stringify(DEFAULT_RULES)}, 'committee', 'Pilot rules from the committee brief') RETURNING id, created_at`;
  return { version: n.id, rules: { ...DEFAULT_RULES }, since: n.created_at };
}

export async function saveRules(rules, { by, note, emailId, applied, refused }) {
  const [r] = await sql`INSERT INTO rules (params, changed_by, note, email_id, applied, refused)
    VALUES (${JSON.stringify(rules)}, ${by}, ${note || null}, ${emailId || null}, ${JSON.stringify(applied || {})}, ${JSON.stringify(refused || [])}) RETURNING id`;
  return r.id;
}

export async function getMeta(key) {
  const [r] = await sql`SELECT value FROM meta WHERE key = ${key}`;
  return r?.value ?? null;
}
export const setMeta = (key, value) => sql`INSERT INTO meta (key, value) VALUES (${key}, ${String(value)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

export async function getTrust(key) {
  const [r] = await sql`SELECT alpha, beta, n FROM trust WHERE key = ${key}`;
  if (r) return { alpha: Number(r.alpha), beta: Number(r.beta), n: r.n, trust: trustOf(Number(r.alpha), Number(r.beta)) };
  const [a, b] = prior(key);
  return { alpha: a, beta: b, n: 0, trust: trustOf(a, b) };
}

export async function tradingDays() {
  return (await sql`SELECT to_char(day, 'YYYY-MM-DD') AS d FROM calendar ORDER BY day`).map((r) => r.d);
}
export async function closeMinutes() {
  const rows = await sql`SELECT to_char(day, 'YYYY-MM-DD') AS d, close_min, open_min FROM calendar`;
  return new Map(rows.map((r) => [r.d, { close: r.close_min, open: r.open_min }]));
}

/** Is `day` inside the pilot window? */
export const inPilot = (day) => isDay(day) && day >= PILOT_START() && day <= PILOT_END();
export const today = () => et().day;
