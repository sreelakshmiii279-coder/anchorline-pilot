import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySender, stripQuoted, toPatch, keywordRead } from '../lib/inbox.js';
import { applyPatch, DEFAULT_RULES } from '../lib/rules.js';

const K = 'squad_1@pg27.mesaschool.co';
// Shaped like real Gmail headers for a Google Workspace sender with its own DKIM key (as pg27.mesaschool.co publishes).
const REAL = 'mx.google.com; dkim=pass header.i=@pg27.mesaschool.co header.s=google header.b=AbCdEf12; spf=pass (google.com: domain of squad_1@pg27.mesaschool.co designates 209.85.220.41 as permitted sender) smtp.mailfrom=squad_1@pg27.mesaschool.co; dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=pg27.mesaschool.co';

test('real Karthik email is trusted', () => {
  assert.equal(verifySender(K, REAL).trusted, true);
  assert.equal(verifySender('Squad_1@PG27.mesaschool.co', REAL).trusted, true);
});
test('DKIM signed by the parent domain is trusted', () => {
  assert.equal(verifySender(K, 'mx.google.com; dkim=pass header.i=@mesaschool.co header.s=google').trusted, true);
});
test('aligned SPF alone is trusted', () => {
  assert.equal(verifySender(K, 'mx.google.com; spf=pass (google.com: ...) smtp.mailfrom=squad_1@pg27.mesaschool.co; dmarc=none').trusted, true);
});
test('spoofs are not trusted', () => {
  assert.equal(verifySender(K, '').trusted, false);
  assert.equal(verifySender(K, 'mx.google.com; dkim=fail header.i=@pg27.mesaschool.co; spf=softfail smtp.mailfrom=x@evil.com; dmarc=fail header.from=pg27.mesaschool.co').trusted, false);
  assert.equal(verifySender(K, 'mx.google.com; dkim=pass header.i=@evil.com; spf=pass smtp.mailfrom=bounce@evil.com; dmarc=fail header.from=pg27.mesaschool.co').trusted, false);
  assert.equal(verifySender(K, 'mx.google.com; spf=pass smtp.mailfrom=a@pg27.mesaschool.co.evil.com').trusted, false);
  assert.equal(verifySender(K, 'mx.google.com; dkim=pass header.i=@notmesaschool.co').trusted, false);
});
test('other senders are never trusted, whatever their auth', () => {
  assert.equal(verifySender('anand@gmail.com', 'dkim=pass header.i=@gmail.com; dmarc=pass header.from=gmail.com').trusted, false);
  assert.equal(verifySender('squad_1@pg27-mesaschool.co', REAL).trusted, false);
  assert.equal(verifySender('', REAL).trusted, false);
  assert.equal(verifySender(null, REAL).trusted, false);
});
test('quoted history and signatures are dropped', () => {
  const t = 'Pause trading please.\n\nOn Mon, 14 Dec 2026 at 19:30 Anchorline Pilot <x@gmail.com> wrote:\n> Set max position to 3%';
  assert.equal(stripQuoted(t), 'Pause trading please.');
  assert.equal(stripQuoted('Hi\n> quoted\nthanks\n--\nKarthik\nInvestment head'), 'Hi\nthanks');
  assert.equal(stripQuoted(''), '');
});
test('model output → patch picks the right value field', () => {
  const p = toPatch({ changes: [
    { key: 'maxPositionPct', number: 5, quote: 'q' }, { key: 'paused', flag: true, quote: 'q' },
    { key: 'blockedSymbols', list: ['tsla'], quote: 'q' }, { key: 'entryStartET', text: '10:30', quote: 'q' }, { key: 'notARule', number: 1, quote: 'q' }],
    other_conditions: ['avoid Chinese ADRs', ' '] });
  assert.deepEqual(p, { maxPositionPct: 5, paused: true, blockedSymbols: ['tsla'], entryStartET: '10:30', guidance: ['avoid Chinese ADRs'] });
  const r = applyPatch(DEFAULT_RULES, p);
  assert.equal(r.rules.blockedSymbols[0], 'TSLA');
  assert.equal(r.refused.length, 0);
});
test('keyword fallback reads the common instructions', () => {
  assert.equal(keywordRead('', 'Max 5% per stock from now on').changes.find((c) => c.key === 'maxPositionPct')?.number, 5);
  assert.equal(keywordRead('', 'Please hold for two days max').changes.find((c) => c.key === 'maxHoldDays')?.number, 2);
  assert.equal(keywordRead('Pause', 'Stop new trades now').changes.find((c) => c.key === 'paused')?.flag, true);
  assert.equal(keywordRead('', 'Sell everything now').close_all, true);
  assert.equal(keywordRead('', 'hello there').kind, 'other');
  // a negative number read by the fallback is still refused by the rules
  const neg = keywordRead('', 'max position -5% per stock');
  assert.equal(applyPatch(DEFAULT_RULES, toPatch(neg)).rules.maxPositionPct, 10);
});
