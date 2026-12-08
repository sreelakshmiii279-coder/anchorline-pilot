// Gmail: send with SMTP, read with IMAP. Without GMAIL_* settings (or with MAIL_MODE=log) emails are stored and
// shown on the dashboard but not sent, which is how local tests run.
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

export const mailConfigured = () => !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) && process.env.MAIL_MODE !== 'log';
export const systemAddress = () => (process.env.GMAIL_USER || '').trim().toLowerCase();
const pass = () => (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');

let transport;
const smtp = () => (transport ??= nodemailer.createTransport({
  host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: systemAddress(), pass: pass() },
  connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 30_000,
}));

/** Reserved test domains can never receive mail: record those instead of bouncing. */
export const undeliverable = (to) => /@(example\.(com|org|net)|[^@\s]+\.(test|invalid|example|localhost))$/i.test(String(to).trim());
export const validAddress = (s) => /^[^@\s<>]+@[^@\s<>]+\.[a-z]{2,}$/i.test(String(s || '').trim());

/** Send one email. → { status: 'sent' | 'logged', messageId }. Throws with .permanent for a bad address. */
export async function sendMail({ to, subject, text, html, inReplyTo }) {
  if (!validAddress(to)) { const e = new Error(`invalid recipient: ${to}`); e.permanent = true; throw e; }
  if (!mailConfigured() || undeliverable(to)) return { status: 'logged', messageId: null };
  try {
    const info = await smtp().sendMail({
      from: { name: 'Anchorline Pilot', address: systemAddress() }, to, subject, text, html: html || undefined,
      inReplyTo: inReplyTo || undefined, references: inReplyTo || undefined,
    });
    return { status: 'sent', messageId: info.messageId };
  } catch (e) {
    const code = Number(e.responseCode) || 0;
    const err = new Error(e.message);
    err.permanent = [501, 550, 551, 553].includes(code) && !/limit|rate|try again/i.test(e.message);
    throw err;
  }
}

/**
 * Messages that arrived since `since` and whose key is not in `seen`. Our own outgoing mail is skipped.
 * → [{ key, messageId, from, subject, text, receivedAt, auth }]
 */
export async function fetchInbox(since, seen) {
  if (!mailConfigured()) return [];
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: systemAddress(), pass: pass() }, logger: false,
    connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 30_000 });
  await client.connect();
  const out = [];
  const lock = await client.getMailboxLock('INBOX');
  try {
    const uids = await client.search({ since: new Date(since.getTime() - 86_400_000) }, { uid: true });
    if (!uids?.length) return out;
    const fresh = [];
    for await (const m of client.fetch(uids, { uid: true, envelope: true, internalDate: true }, { uid: true })) {
      const key = m.envelope?.messageId || `uid:${client.mailbox.uidValidity}:${m.uid}`;
      if (seen.has(key) || new Date(m.internalDate) < since) continue;
      const from = (m.envelope?.from?.[0]?.address || '').toLowerCase();
      if (from === systemAddress()) continue;
      fresh.push({ uid: m.uid, key, from, receivedAt: new Date(m.internalDate) });
    }
    for (const c of fresh.slice(0, 25)) {
      const msg = await client.fetchOne(String(c.uid), { source: true }, { uid: true });
      const p = await simpleParser(msg.source);
      const auth = [].concat(p.headers.get('authentication-results') || []).map(String).join(' | ');
      out.push({
        key: c.key, messageId: p.messageId || null, from: c.from, subject: p.subject || '', receivedAt: c.receivedAt, auth,
        text: p.text || (p.html ? String(p.html).replace(/<[^>]+>/g, ' ') : ''),
      });
    }
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
  return out;
}
