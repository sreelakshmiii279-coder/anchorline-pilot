// Alpaca REST client: PAPER trading only. The base URL is fixed to the paper endpoint and cannot be pointed at a
// live account. Retries 429 and 5xx with backoff; 4xx errors are permanent and surface with Alpaca's message.
import { sleep } from './time.js';

const TRADE = 'https://paper-api.alpaca.markets';
const DATA = 'https://data.alpaca.markets';
export const alpacaConfigured = () => !!(process.env.ALPACA_KEY_ID && process.env.ALPACA_SECRET_KEY);

export class AlpacaError extends Error {
  constructor(status, message, body) { super(message); this.status = status; this.body = body; this.permanent = status >= 400 && status < 500 && status !== 429; }
}

async function call(base, method, path, { query, body } = {}) {
  if (!alpacaConfigured()) throw new AlpacaError(0, 'Alpaca keys are not set (ALPACA_KEY_ID / ALPACA_SECRET_KEY)');
  const url = new URL(path, base);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(url, {
        method,
        headers: { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID.trim(), 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY.trim(), ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000), cache: 'no-store',
      });
      const text = await r.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      if (r.ok) return data;
      last = new AlpacaError(r.status, `Alpaca ${method} ${path} → ${r.status}: ${data?.message || text?.slice?.(0, 200) || ''}`, data);
      if (last.permanent) throw last;
    } catch (e) {
      if (e instanceof AlpacaError && e.permanent) throw e;
      last = e;
    }
    await sleep(1000 * 2 ** attempt + Math.random() * 300);
  }
  throw last;
}

const trade = (m, p, o) => call(TRADE, m, p, o);
const data = (p, query) => call(DATA, 'GET', p, { query });

export const getAccount = () => trade('GET', '/v2/account');
export const getClock = () => trade('GET', '/v2/clock');
export const getCalendar = (start, end) => trade('GET', '/v2/calendar', { query: { start, end } });
export const getAsset = (symbol) => trade('GET', `/v2/assets/${encodeURIComponent(symbol)}`);
export const getPositions = () => trade('GET', '/v2/positions');
export const getOrder = (id) => trade('GET', `/v2/orders/${encodeURIComponent(id)}`, { query: { nested: true } });
export const getOrderByClientId = (cid) => trade('GET', '/v2/orders:by_client_order_id', { query: { client_order_id: cid } });
export const listOrders = (query) => trade('GET', '/v2/orders', { query: { status: 'all', limit: 500, nested: true, direction: 'desc', ...query } });
export const submitOrder = (body) => trade('POST', '/v2/orders', { body });
export const cancelOrder = (id) => trade('DELETE', `/v2/orders/${encodeURIComponent(id)}`);
export const portfolioHistory = (query) => trade('GET', '/v2/account/portfolio/history', { query });
export const fills = (query) => trade('GET', '/v2/account/activities/FILL', { query });

/** No margin (cash only) and no shorting, set at the broker so even a bug in our code cannot borrow. */
export const lockAccount = () => trade('PATCH', '/v2/account/configurations', { body: { max_margin_multiplier: '1', no_shorting: true } });
export const getAccountConfig = () => trade('GET', '/v2/account/configurations');

/** Latest snapshots (IEX feed on the free plan). → { SYM: { price, prevClose, dayOpen } } */
export async function snapshots(symbols) {
  const out = {};
  const list = [...new Set(symbols)].filter(Boolean);
  for (let i = 0; i < list.length; i += 100) {
    const res = await data('/v2/stocks/snapshots', { symbols: list.slice(i, i + 100).join(','), feed: 'iex' });
    for (const [sym, s] of Object.entries(res || {})) {
      if (!s) continue;
      out[sym] = { price: s.latestTrade?.p ?? s.minuteBar?.c ?? s.dailyBar?.c ?? null, prevClose: s.prevDailyBar?.c ?? null, dayOpen: s.dailyBar?.o ?? null, at: s.latestTrade?.t ?? null };
    }
  }
  return out;
}

/** Average daily volume over ~20 sessions from consolidated (SIP) bars that are older than 15 minutes (free plan). */
export async function avgVolumes(symbols) {
  const end = new Date(Date.now() - 16 * 60_000).toISOString();
  const start = new Date(Date.now() - 35 * 86_400_000).toISOString();
  const out = {};
  const list = [...new Set(symbols)].filter(Boolean);
  for (let i = 0; i < list.length; i += 50) {
    let page;
    const acc = {};
    do {
      const res = await data('/v2/stocks/bars', { symbols: list.slice(i, i + 50).join(','), timeframe: '1Day', start, end, feed: 'sip', limit: 10000, adjustment: 'raw', page_token: page });
      for (const [sym, bars] of Object.entries(res?.bars || {})) (acc[sym] ??= []).push(...bars);
      page = res?.next_page_token;
    } while (page);
    for (const [sym, bars] of Object.entries(acc)) {
      const last = bars.slice(-20);
      out[sym] = last.length ? last.reduce((s, b) => s + b.v, 0) / last.length : 0;
    }
  }
  return out;
}

/** Price of one symbol at (or just after) a time, from 1-minute bars. null if none. */
export async function priceAt(symbol, when) {
  const start = new Date(when).toISOString();
  const end = new Date(new Date(when).getTime() + 30 * 60_000).toISOString();
  const res = await data('/v2/stocks/bars', { symbols: symbol, timeframe: '1Min', start, end, feed: 'iex', limit: 5 });
  const b = res?.bars?.[symbol]?.[0];
  return b ? b.o : null;
}

/** Benzinga news through Alpaca, newest first, since `start`. */
export async function news({ start, limit = 50, pages = 4 }) {
  const out = [];
  let page;
  for (let i = 0; i < pages; i++) {
    const res = await data('/v1beta1/news', { start: new Date(start).toISOString(), limit, sort: 'desc', include_content: true, exclude_contentless: false, page_token: page });
    out.push(...(res?.news || []));
    page = res?.next_page_token;
    if (!page) break;
  }
  return out;
}
