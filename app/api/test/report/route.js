// TEST ONLY: build today's daily report from the real account and data.
// Body (optional): { send: true } emails it, marked [TEST], to the system's own mailbox only (never to Karthik),
// so the real SMTP path can be checked before the pilot.
import { json, fail, isTest } from '@/lib/http';
import { context } from '@/lib/engine';
import { buildReport } from '@/lib/report';
import { sendMail, systemAddress, mailConfigured } from '@/lib/mail';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(req) {
  if (!isTest(req)) return fail(401, 'unauthorized');
  let b = {};
  try { b = (await req.json()) || {}; } catch {}
  if (typeof b !== 'object' || Array.isArray(b)) return fail(400, 'body must be a JSON object');
  const r = await buildReport(await context(new Date()));
  let sent = null;
  if (b.send === true) {
    if (!mailConfigured()) return fail(409, 'mail is not configured here');
    await sendMail({ to: systemAddress(), subject: `[TEST] ${r.subject}`, text: r.text, html: r.html });
    sent = 'system mailbox';
  }
  return json({ ok: true, subject: r.subject, text: r.text, sent });
}
