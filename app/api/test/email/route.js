// TEST ONLY (x-test-secret): push an email through the real inbox pipeline without Gmail.
// Body: { from, subject, body, auth? , dryRun? }. With dryRun the rules are read and validated but not saved.
import { randomUUID } from 'node:crypto';
import { sql } from '@/lib/db';
import { json, fail, isTest, readJson } from '@/lib/http';
import { processInbound } from '@/lib/engine';
import { currentRules } from '@/lib/store';
import { verifySender, stripQuoted, readEmail, toPatch } from '@/lib/inbox';
import { applyPatch } from '@/lib/rules';
import { validAddress } from '@/lib/mail';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(req) {
  if (!isTest(req)) return fail(401, 'unauthorized');
  const { body, error } = await readJson(req);
  if (error) return fail(400, error);
  const { from, subject = '', auth = null, dryRun = false } = body;
  const text = body.body;
  if (!validAddress(from)) return fail(400, 'from must be an email address');
  if (typeof subject !== 'string' || subject.length > 300) return fail(400, 'subject must be text up to 300 characters');
  if (typeof text !== 'string' || !text.trim()) return fail(400, 'body must be non-empty text');
  if (text.length > 20000) return fail(400, 'body too long (max 20000 characters)');
  const { version, rules } = await currentRules();
  if (dryRun) {
    const v = verifySender(from, auth);
    if (!v.trusted) return json({ ok: true, trusted: false, why: v.why });
    const reading = await readEmail(subject, stripQuoted(text), rules);
    const r = applyPatch(rules, toPatch(reading));
    return json({ ok: true, trusted: true, reading, applied: r.applied, refused: r.refused });
  }
  const [row] = await sql`INSERT INTO emails (direction, msg_key, from_addr, subject, body, kind, status, auth, received_at, in_reply_to)
    VALUES ('in', ${`test:${randomUUID()}`}, ${from.toLowerCase()}, ${subject}, ${text}, 'unread', 'received', ${auth}, now(), ${`<test-${randomUUID()}@local>`}) RETURNING *`;
  const ctx = { rules, rulesVersion: version, marketOpen: false };
  const result = await processInbound(row, ctx);
  const [ack] = await sql`SELECT subject, body, to_addr FROM emails WHERE direction = 'out' AND id > ${row.id} ORDER BY id LIMIT 1`;
  return json({ ok: true, emailId: row.id, result, reply: ack || null });
}
