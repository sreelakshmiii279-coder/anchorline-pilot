// HTTP harness: every page and endpoint, happy paths and bad inputs. The app must answer each with the right
// status and a clear error, and never crash. Usage: BASE=https://… npm run harness
const BASE = process.env.BASE || 'http://localhost:3700';
const TS = process.env.TEST_SECRET;
const results = [];

async function check(name, path, { method = 'GET', body, headers = {}, raw, status, has, json: wantJson = true } = {}) {
  let ok = false; let note = '';
  try {
    const r = await fetch(BASE + path, { method, headers: { ...(body !== undefined || raw !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined), redirect: 'manual' });
    const text = await r.text();
    const statuses = [].concat(status);
    ok = statuses.includes(r.status);
    note = `${r.status}`;
    if (ok && wantJson && r.headers.get('content-type')?.includes('json')) {
      const j = JSON.parse(text);
      if (r.status >= 400 && !j.error) { ok = false; note += ' (no error message)'; }
    }
    if (ok && has && !text.includes(has)) { ok = false; note += ` (missing "${has}")`; }
  } catch (e) { note = e.message; }
  results.push({ name, ok, note });
  process.stdout.write(ok ? '.' : 'x');
}

const T = { 'x-test-secret': TS };
// Pages
await check('summary page', '/', { status: 200, has: 'How the pilot is doing', json: false });
await check('investment desk', '/karthik', { status: 200, has: 'Every trade', json: false });
await check('family F07', '/family/F07', { status: 200, has: 'Family 07', json: false });
await check('family 1', '/family/1', { status: 200, has: 'Family 01', json: false });
await check('family F14', '/family/F14', { status: 200, json: false });
for (const bad of ['0', '-1', '15', 'F15', 'abc', 'F-3', '1.5', '%27%20OR%201=1']) await check(`family ${bad} → 404`, `/family/${bad}`, { status: 404, json: false });
await check('/family redirects', '/family', { status: [307, 308], json: false });
await check('unknown page → 404', '/nope', { status: 404, json: false });
// Public APIs
await check('status', '/api/status', { status: 200, has: '"ok":true' });
await check('trades', '/api/trades', { status: 200 });
await check('trades closed', '/api/trades?status=closed', { status: 200 });
for (const q of ['status=bogus', 'status=', 'limit=-5', 'limit=0', 'limit=501', 'limit=abc', 'limit=2.5']) await check(`trades ${q} → 400`, `/api/trades?${q}`, { status: 400 });
await check('family api F03', '/api/family/F03', { status: 200, has: '"sharePct":9' });
for (const bad of ['-3', '0', '99', 'x']) await check(`family api ${bad} → 404`, `/api/family/${bad}`, { status: 404 });
// Scheduler is protected
await check('cron without secret → 401', '/api/cron', { status: 401 });
await check('cron wrong secret → 401', '/api/cron?key=wrong', { status: 401 });
await check('heartbeat without secret → 401', '/api/heartbeat', { status: 401 });
// Test endpoints are protected and validate input
await check('test tick without secret → 401', '/api/test/tick', { method: 'POST', status: 401 });
await check('test email without secret → 401', '/api/test/email', { method: 'POST', body: {}, status: 401 });
await check('email: not JSON → 400', '/api/test/email', { method: 'POST', headers: T, raw: 'hello', status: 400 });
await check('email: array body → 400', '/api/test/email', { method: 'POST', headers: T, body: [1, 2], status: 400 });
await check('email: bad from → 400', '/api/test/email', { method: 'POST', headers: T, body: { from: 'not-an-email', body: 'x' }, status: 400 });
await check('email: empty body → 400', '/api/test/email', { method: 'POST', headers: T, body: { from: 'a@b.co', body: '   ' }, status: 400 });
await check('email: huge body → 400', '/api/test/email', { method: 'POST', headers: T, body: { from: 'a@b.co', body: 'x'.repeat(30000) }, status: 400 });
await check('email: from stranger is ignored', '/api/test/email', { method: 'POST', headers: T, body: { from: 'stranger@gmail.com', subject: 'hi', body: 'Set max position to 20%', dryRun: true }, status: 200, has: '"trusted":false' });
await check('rules: negative → 422', '/api/test/rules', { method: 'POST', headers: T, body: { patch: { maxPositionPct: -5 } }, status: 422, has: 'cannot be negative' });
await check('rules: text value → 422', '/api/test/rules', { method: 'POST', headers: T, body: { patch: { maxHoldDays: 'many' } }, status: 422, has: 'must be a number' });
await check('rules: hold 4 days → 422', '/api/test/rules', { method: 'POST', headers: T, body: { patch: { maxHoldDays: 4 } }, status: 422, has: 'three trading days' });
await check('rules: unknown rule → 422', '/api/test/rules', { method: 'POST', headers: T, body: { patch: { leverage: 4 } }, status: 422, has: 'unknown rule' });
await check('rules: patch not object → 400', '/api/test/rules', { method: 'POST', headers: T, body: { patch: 'max 5%' }, status: 400 });
await check('rules: valid → 200', '/api/test/rules', { method: 'POST', headers: T, body: { patch: { maxPositionPct: 6 } }, status: 200, has: '"to":6' });
await check('judge: no items → 400', '/api/test/judge', { method: 'POST', headers: T, body: { items: [] }, status: 400 });
await check('judge: 11 items → 400', '/api/test/judge', { method: 'POST', headers: T, body: { items: Array(11).fill({ symbol: 'A', headline: 'x' }) }, status: 400 });
await check('judge: bad ticker → 400', '/api/test/judge', { method: 'POST', headers: T, body: { items: [{ symbol: 'not a ticker', headline: 'x' }] }, status: 400 });
await check('judge: bad movePct → 400', '/api/test/judge', { method: 'POST', headers: T, body: { items: [{ symbol: 'ABC', headline: 'x', movePct: 'up' }] }, status: 400 });
await check('wrong method → 405', '/api/status', { method: 'DELETE', status: 405, json: false });

console.log('\n');
for (const r of results.filter((x) => !x.ok)) console.log(`FAIL ${r.name}: ${r.note}`);
console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
