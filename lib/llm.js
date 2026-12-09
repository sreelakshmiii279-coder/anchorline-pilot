// One door to the model. Every call is logged with tokens, cost and latency (Karthik's daily cost view),
// retried with exponential backoff, and validated by the caller. Text from outside (news, emails) is always
// passed inside tags and described as data.
import { GoogleGenAI } from '@google/genai';
import { sql } from './db.js';
import { et, sleep } from './time.js';

export const MODEL = () => process.env.GEMINI_MODEL || 'gemini-3.5-flash';
// List price per million tokens (USD). Used even on the free tier so the cost view shows what it would cost.
const PRICE_IN = () => Number(process.env.LLM_PRICE_IN_PER_M || 0.3);
const PRICE_OUT = () => Number(process.env.LLM_PRICE_OUT_PER_M || 2.5);
export const llmConfigured = () => !!process.env.GEMINI_API_KEY;

let client;
let failStreak = 0;
let thinkingOff = false;
export const modelHealthy = () => failStreak < 3;

/**
 * generateJSON({ purpose, prompt, schema, validate }) → parsed object. `validate(obj)` must throw on a bad answer;
 * a bad answer counts as a failure and is retried. Throws after 3 attempts.
 */
export async function generateJSON({ purpose, prompt, schema, validate, maxOutputTokens = 4096 }) {
  if (!llmConfigured()) throw new Error('model not configured (GEMINI_API_KEY missing)');
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const t0 = Date.now();
    let usage = {};
    try {
      // Low thinking: these are reading tasks with a fixed schema; deep reasoning only adds latency and cost.
      const thinking = thinkingOff ? {} : { thinkingConfig: { thinkingLevel: process.env.LLM_THINKING || 'low' } };
      const res = await client.models.generateContent({
        model: MODEL(), contents: prompt,
        config: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0, maxOutputTokens, abortSignal: AbortSignal.timeout(45_000), ...thinking },
      });
      usage = res.usageMetadata || {};
      const parsed = JSON.parse(res.text);
      if (validate) validate(parsed);
      await logCall(purpose, usage, true, Date.now() - t0);
      failStreak = 0;
      return parsed;
    } catch (e) {
      lastErr = e;
      await logCall(purpose, usage, false, Date.now() - t0, e.message);
      if (/thinking/i.test(e.message) && !thinkingOff) { thinkingOff = true; continue; } // model without this setting
      const permanent = /API key not valid|PERMISSION_DENIED|not found for API version/i.test(e.message);
      if (permanent) break;
      await sleep(1000 * 2 ** attempt + Math.random() * 400);
    }
  }
  failStreak++;
  throw lastErr;
}

async function logCall(purpose, u, ok, ms, error) {
  const inTok = u.promptTokenCount || 0;
  const outTok = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
  const cost = (inTok * PRICE_IN() + outTok * PRICE_OUT()) / 1e6;
  try {
    await sql`INSERT INTO llm_calls (day, purpose, model, input_tokens, output_tokens, cost_usd, ok, latency_ms, error)
      VALUES (${et().day}, ${purpose}, ${MODEL()}, ${inTok}, ${outTok}, ${cost}, ${ok}, ${ms}, ${error ? String(error).slice(0, 300) : null})`;
  } catch (e) { console.error('llm log failed', e.message); }
}

/** Strip tags and control characters so outside text cannot close our data tags; cap the length. */
export function asData(text, max = 2000) {
  return String(text ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/[\u0000-\u0008\u000B-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
