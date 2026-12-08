import { NextResponse } from 'next/server';
import { sql } from './db.js';

export const json = (data, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export const fail = (status, error, extra = {}) => json({ ok: false, error, ...extra }, status);

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && a === b;
export const isCron = (req) => {
  const s = process.env.CRON_SECRET;
  if (!s) return false;
  const h = req.headers.get('authorization') || '';
  return same(h, `Bearer ${s}`) || same(new URL(req.url).searchParams.get('key') || '', s);
};
export const isTest = (req) => !!process.env.TEST_SECRET && same(req.headers.get('x-test-secret') || '', process.env.TEST_SECRET);

/** Read a JSON body; returns { body } or { error } (never throws). */
export async function readJson(req, maxBytes = 100_000) {
  const type = req.headers.get('content-type') || '';
  if (!type.includes('application/json')) return { error: 'send JSON with Content-Type: application/json' };
  const text = await req.text();
  if (text.length > maxBytes) return { error: `body too large (max ${maxBytes} bytes)` };
  if (!text.trim()) return { error: 'empty body' };
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'body must be a JSON object' };
    return { body };
  } catch { return { error: 'body is not valid JSON' }; }
}

export async function logEvent(level, kind, message, data) {
  try { await sql`INSERT INTO events (level, kind, message, data) VALUES (${level}, ${kind}, ${String(message).slice(0, 1000)}, ${data ? JSON.stringify(data) : null})`; }
  catch (e) { console.error('event log failed', e.message, message); }
}
