# Anchorline Capital · News-Driven Pilot

An autonomous paper-trading system for Anchorline Capital's 5-day pilot (14 to 18 December 2026). It reads public news and SEC filings, buys US stocks only on a specific news event, writes a checkable reason with the news link for every trade, sells within three trading days, learns which sources to trust, follows Karthik's emailed changes, emails a report before every US open, and runs three dashboards.

**Paper account only.** The broker URL is hard-wired to Alpaca's paper endpoint. No real money is involved. This is a learning exercise, not investment advice.

- Live system: `PUBLIC_URL` (Summary for Mr Anand at `/`, the investment desk for Karthik at `/karthik`, a family view at `/family/F07`)
- Design, Nine Checks, Five Pre-Build Decisions, Components Map, Evidence Map: [DESIGN.md](DESIGN.md)

## How it runs on its own

| When (ET / IST) | What |
|---|---|
| Every hour | Vercel cron: one tick (inbox, reports, news log) and restart the heartbeat if US hours are near |
| 07:30 to 16:45 ET on trading days (18:00 to 03:15 IST) | Heartbeat chain: a tick about every minute |
| 09:00 ET (19:30 IST) | Pre-open email report to Karthik |
| 09:45 to 15:30 ET | New trades allowed (rules can be changed by email) |
| 15:45 ET on the sell-by day | Time exit; on 18 Dec every position is sold |
| After the last close | Final summary email |

One tick: sync orders with the broker → learn from closed trades → read the inbox → exits → fetch news → judge → risk checks → orders → snapshot → reports → send queued email.

## What is code and what is the model

| Step | Who |
|---|---|
| Fetching and filtering news, tradability, liquidity, roundups, freshness | code |
| Is this a new, material, good-for-the-stock event? (with an exact quote from the news) | model (Gemini), checked by code: the quote must be in the text |
| Score, threshold, size, cap, cash floor, entry window, brakes, exits | code |
| What does Karthik's email ask for? | model, then code validates every value against hard bounds |
| Reports and replies | code (template), so every number comes from the records |

## Endpoints

| Path | Access | Purpose |
|---|---|---|
| `/`, `/karthik`, `/family/[F01..F14]` | public | dashboards |
| `/api/status` | public | health and headline numbers |
| `/api/trades?status=open\|closed\|pending\|closing&limit=1..500` | public | trades with reasons and links (bad params → 400) |
| `/api/family/[id]` | public | one family's share (bad id → 404) |
| `/api/cron`, `/api/heartbeat` | `CRON_SECRET` | the scheduler |
| `/api/test/email`, `/api/test/judge`, `/api/test/rules`, `/api/test/tick` | `x-test-secret` | test harness only |

## Tests

```bash
npm test                                   # unit tests: every rule, sizing, cap, cash floor, holding days, brakes, trust, bad inputs
BASE=http://localhost:3700 npm run evals   # 52 eval cases on the two judgment steps + a canary that must fail
BASE=http://localhost:3700 npm run harness # HTTP checks: pages, APIs, negative inputs
```

## Setup

1. `npm install`, copy `.env.example` to `.env`, fill it in (Alpaca **paper** keys only).
2. `npm run schema` (creates the tables), `npm run dev`.
3. On Vercel: same variables, `DATABASE_URL` pointing at the live database, `PUBLIC_URL` set.
