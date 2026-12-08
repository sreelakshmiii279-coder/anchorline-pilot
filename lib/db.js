import { neon } from '@neondatabase/serverless';

let _sql;
export function sql(strings, ...values) {
  _sql ??= neon(process.env.DATABASE_URL);
  return _sql(strings, ...values);
}
sql.query = (text, params) => {
  _sql ??= neon(process.env.DATABASE_URL);
  return _sql.query(text, params);
};

/** A short lease so two ticks never run at once (cron + a manual call, or a slow tick). */
export async function takeLease(key, seconds) {
  const rows = await sql`
    INSERT INTO meta (key, until) VALUES (${key}, now() + make_interval(secs => ${seconds}))
    ON CONFLICT (key) DO UPDATE SET until = EXCLUDED.until
    WHERE meta.until IS NULL OR meta.until < now()
    RETURNING key`;
  return rows.length > 0;
}
export const releaseLease = (key) => sql`UPDATE meta SET until = NULL WHERE key = ${key}`;
