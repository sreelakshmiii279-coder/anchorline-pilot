// Quick broker check: account, clock, config. Usage: node --env-file=.env scripts/check-broker.mjs
import * as a from '../lib/alpaca.js';
const acct = await a.getAccount();
console.log('account', acct.account_number, acct.status, 'equity', acct.equity, 'cash', acct.cash, 'buying_power', acct.buying_power, 'multiplier', acct.multiplier, 'shorting', acct.shorting_enabled);
console.log('clock', JSON.stringify(await a.getClock()));
console.log('config', JSON.stringify(await a.getAccountConfig()));
const s = await a.snapshots(['SPY', 'AAPL']);
console.log('prices', JSON.stringify(s));
const n = await a.news({ start: new Date(Date.now() - 3 * 3600_000), pages: 1, limit: 5 });
console.log('news', n.length, n[0]?.headline, n[0]?.symbols);
