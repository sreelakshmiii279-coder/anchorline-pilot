// News acquisition: fetch → normalise → store. Order of preference (Meher L4): official API first (SEC EDGAR,
// Alpaca's news API), then publishers' own RSS (PR Newswire). No scraping of pages behind logins.
// Each source fails on its own: one source down never stops the others.
import { XMLParser } from 'fast-xml-parser';
import { sql } from './db.js';
import * as alpaca from './alpaca.js';
import { asData } from './llm.js';

const UA_BROWSER = 'Mozilla/5.0 (compatible; AnchorlinePilot/1.0; paper-trading research)';
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text' });

// ---------- pure helpers (unit-tested) ----------

const ROUNDUP = /\b(stocks? (moving|to watch|that|trading)|top (gainers|losers|movers)|mid-?day movers|pre-?market movers|after-?hours movers|movers (in|and)|biggest (gainers|losers|movers)|what'?s going on|why .{1,40} (is|are) (trading|moving|soaring|falling|up|down)|market (wrap|update|summary)|earnings (scheduled|preview|calendar)|options activity|unusual options|whale|short interest|stocks? (hitting|making) 52-week|price target (roundup|changes)|analyst ratings for)\b/i;
/** Roundups, lists and "why is X moving" pieces are commentary on a move, not a news event. */
export const isRoundup = (headline, symbols = []) => symbols.length > 3 || ROUNDUP.test(headline || '');

const EXCH = '(?:NYSE(?:\\s+American|\\s+Arca|\\s+MKT)?|NASDAQ(?:\\s*(?:GS|GM|CM|Global Select|Global Market|Capital Market))?|Nasdaq(?:\\s*(?:GS|GM|CM))?|AMEX|Cboe(?:\\s+BZX)?|NYSEAMERICAN)';
const TICKER_RE = new RegExp(`\\(\\s*${EXCH}\\s*:\\s*([A-Z]{1,5}(?:\\.[A-Z])?)\\s*(?:[;,)]|\\s)`, 'g');
/** Tickers in a press release: "(NASDAQ: ABCD)", "(NYSE: XYZ; TSX: XYZ)". Only US exchanges. */
export function extractTickers(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(TICKER_RE)) out.add(m[1].toUpperCase());
  return [...out];
}

const EIGHT_K_ITEMS_OF_INTEREST = ['1.01', '1.02', '2.01', '2.02', '2.05', '2.06', '3.01', '4.02', '5.02', '7.01', '8.01'];
/** "Item 2.02: Results of Operations..." → ['2.02', ...] */
export const eightKItems = (summary) => [...new Set([...String(summary || '').matchAll(/Item\s+(\d\.\d\d)/gi)].map((m) => m[1]))];
export const eightKMatters = (items) => items.some((i) => EIGHT_K_ITEMS_OF_INTEREST.includes(i));

// ---------- sources ----------

async function fetchText(url, { headers = {}, timeout = 15_000 } = {}) {
  const r = await fetch(url, { headers: { 'user-agent': UA_BROWSER, ...headers }, signal: AbortSignal.timeout(timeout), cache: 'no-store' });
  if (!r.ok) throw new Error(`${new URL(url).host} → ${r.status}`);
  return r.text();
}

/** Benzinga news via Alpaca (ticker-tagged by the publisher). */
async function fromBenzinga(since) {
  const items = await alpaca.news({ start: since });
  return items.map((n) => ({
    source: 'benzinga', ext_id: String(n.id), url: n.url, headline: asData(n.headline, 400),
    summary: asData(n.summary, 600), body: asData(n.content, 2500), symbols: (n.symbols || []).map((s) => s.toUpperCase()),
    published_at: n.created_at,
  })).filter((n) => n.url && n.headline);
}

const secUA = () => process.env.SEC_USER_AGENT && process.env.SEC_USER_AGENT.includes('@') ? process.env.SEC_USER_AGENT : null;
export const secConfigured = () => !!secUA();
let cikMap; let cikMapAt = 0;
async function cikToTicker() {
  if (cikMap && Date.now() - cikMapAt < 12 * 3600_000) return cikMap;
  const j = JSON.parse(await fetchText('https://www.sec.gov/files/company_tickers.json', { headers: { 'user-agent': secUA() } }));
  cikMap = new Map();
  for (const v of Object.values(j)) if (!cikMap.has(Number(v.cik_str))) cikMap.set(Number(v.cik_str), String(v.ticker).toUpperCase());
  cikMapAt = Date.now();
  return cikMap;
}

/** SEC EDGAR "current events" 8-K feed: the regulator's own record, the primary source. Needs a declared contact. */
async function fromSec(since) {
  if (!secConfigured()) return [];
  const map = await cikToTicker();
  const out = [];
  for (const start of [0, 100]) {
    const text = await fetchText(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=${start}&count=100&output=atom`, { headers: { 'user-agent': secUA() } });
    const feed = xml.parse(text)?.feed;
    const entries = [].concat(feed?.entry || []);
    let older = false;
    for (const e of entries) {
      const title = String(e.title?.['#text'] ?? e.title ?? '');
      const updated = e.updated;
      if (new Date(updated) < new Date(since)) { older = true; continue; }
      const m = title.match(/^(8-K(?:\/A)?) - (.+?) \((\d{10})\) \((Filer|Subject)\)/);
      if (!m || m[1] !== '8-K') continue; // amendments are not new events
      const ticker = map.get(Number(m[3]));
      if (!ticker) continue; // no listed ticker → not tradable
      const summary = asData(e.summary?.['#text'] ?? e.summary ?? '', 800);
      const items = eightKItems(summary);
      if (!eightKMatters(items)) continue;
      const link = [].concat(e.link || [])[0]?.['@href'];
      const id = String(e.id || link).split('accession-number=').pop();
      out.push({
        source: 'sec_8k', ext_id: id, url: link, headline: asData(`${m[2]} files 8-K: ${items.map(itemName).join('; ')}`, 400),
        summary, body: null, symbols: [ticker], published_at: updated,
      });
    }
    if (older || entries.length < 100) break;
  }
  return out;
}
const ITEM_NAMES = { '1.01': 'material agreement', '1.02': 'agreement terminated', '2.01': 'acquisition or sale completed', '2.02': 'results of operations', '2.05': 'restructuring costs', '2.06': 'impairment', '3.01': 'delisting notice', '4.02': 'prior financials unreliable', '5.02': 'officer or director change', '7.01': 'Regulation FD disclosure', '8.01': 'other material event', '9.01': 'exhibits' };
const itemName = (i) => `Item ${i} (${ITEM_NAMES[i] || 'other'})`;

/** Press release text of an 8-K (exhibit 99.1 if there is one), cleaned and capped. Fetched only for candidates. */
export async function secBody(indexUrl) {
  if (!secConfigured()) return null;
  const html = await fetchText(indexUrl, { headers: { 'user-agent': secUA() } });
  const docs = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => r[1]);
  const pick = docs.find((r) => /EX-99\.1/i.test(r)) || docs.find((r) => /<td[^>]*>\s*8-K\s*<\/td>/i.test(r));
  const href = pick?.match(/href="([^"]+\.htm[l]?)"/i)?.[1];
  if (!href) return null;
  const docUrl = new URL(href.replace(/^\/ix\?doc=/, ''), 'https://www.sec.gov').toString();
  return asData(await fetchText(docUrl, { headers: { 'user-agent': secUA() } }), 3000);
}

/** PR Newswire: company-issued releases. Only items that name a US-listed ticker are kept. */
async function fromPrNewswire(since) {
  const text = await fetchText('https://www.prnewswire.com/rss/news-releases-list.rss');
  const items = [].concat(xml.parse(text)?.rss?.channel?.item || []);
  return items.map((it) => {
    const desc = String(it.description?.['#text'] ?? it.description ?? '');
    const title = String(it.title?.['#text'] ?? it.title ?? '');
    return {
      source: 'prnewswire', ext_id: String(it.guid?.['#text'] ?? it.guid ?? it.link), url: String(it.link), headline: asData(title, 400),
      summary: asData(desc, 900), body: null, symbols: extractTickers(`${title} ${asData(desc, 5000)}`), published_at: new Date(it.pubDate).toISOString(),
    };
  }).filter((n) => n.symbols.length && new Date(n.published_at) >= new Date(since));
}

export const SOURCE_FETCHERS = { benzinga: fromBenzinga, sec_8k: fromSec, prnewswire: fromPrNewswire };
export const SOURCE_NAMES = { benzinga: 'Benzinga (via Alpaca news API)', sec_8k: 'SEC EDGAR 8-K filings', prnewswire: 'PR Newswire', globenewswire: 'GlobeNewswire' };

/** Fetch every source since `since`, store new items. Returns { inserted, perSource: { src: n | 'error: …' } }. */
export async function ingest(since, { only } = {}) {
  const perSource = {};
  let inserted = 0;
  await Promise.all(Object.entries(SOURCE_FETCHERS).filter(([k]) => !only || only.includes(k)).map(async ([name, fn]) => {
    try {
      const items = await fn(since);
      let n = 0;
      for (const it of items) {
        if (!it.url || !/^https?:\/\//.test(it.url) || Number.isNaN(Date.parse(it.published_at))) continue;
        const rows = await sql`INSERT INTO news_items (source, ext_id, url, headline, summary, body, symbols, published_at)
          VALUES (${it.source}, ${it.ext_id}, ${it.url}, ${it.headline}, ${it.summary || null}, ${it.body || null}, ${it.symbols}, ${it.published_at})
          ON CONFLICT (source, ext_id) DO NOTHING RETURNING id`;
        n += rows.length;
      }
      perSource[name] = n;
      inserted += n;
    } catch (e) {
      perSource[name] = `error: ${e.message}`;
    }
  }));
  return { inserted, perSource };
}
