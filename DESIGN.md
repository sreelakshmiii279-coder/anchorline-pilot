# Anchorline Capital · News-Driven Pilot · Design

Paper steps first, following Meher's method: outcome → Nine Checks → Five Pre-Build Decisions → Components Map → pipeline or agent → Evidence Map → evals → ship questions.
Everything here is enforced in code. Where this document and the code disagree, that is a bug.

---

## 1. The real ask

**What is given:** a $100,000 Alpaca **paper** account, real prices, a 5-day window (Mon 14 to Fri 18 Dec 2026, US hours = 20:00 to 02:30 IST), and nobody awake to press a button.

**What the committee asked for (behaviours):** open trades only on a specific news event; sell within 3 trading days; no stock above 10% of the portfolio; never run out of cash; at least 20 completed trades; a checkable written reason with the news link for every trade; learn which sources mislead; follow Karthik's emailed change of conditions; send an email before every US open; run a dashboard for Karthik, one client family and Mr Anand.

**The outcome (what must be true in the world after it runs):**
> After the pilot, the committee can decide, **from records alone**, whether news-driven AI trading grows Anchorline's money: the $100,000 has grown as much as the rules allow, at least 20 round-trip trades are complete, and **every one of them can be traced to a public news link and a written reason**, with **zero rule breaches** (position cap, cash, holding time, emailed conditions).

Test: we can judge success without looking at the AI. We look at the Alpaca account, the links and the emails.

**Capability ceiling downstream:** Karthik reads one short email a day, and the committee reviews about 20 to 40 trades. So the system caps itself at **8 new trades a day and 12 open positions**, and writes reasons short enough to check in under a minute each.

**Owner vs Karthik:** Mr Anand wants "everything into what is hottest". The committee's fear is one bad decision. We side with the committee's rules and serve Mr Anand with a clear summary view, not with concentration.

---

## 2. Nine Checks

| # | Check | Answer | Evidence / consequence |
|---|---|---|---|
| 01 | Problem real? | YES | An analyst spends 2 hours before every open reading filings and news. That is about 500 hours a year of senior time. |
| 02 | Workflow repeated? | YES | Every trading day, same steps: read, judge, size, place, review. |
| 03 | Input available? | YES | SEC EDGAR 8-K feed (official, free), Alpaca's Benzinga news API (comes with the paper account), GlobeNewswire and PR Newswire RSS (company-issued), Federal Reserve press feed (macro context). Prices from Alpaca. |
| 04 | Output valuable? | PARTIAL | A trade list is only valuable if each trade is explainable. So the output is *trade + reason + link + outcome*, not just orders. |
| 05 | Impact measurable? | YES | In dollars: equity vs $100,000, vs the S&P 500 (SPY) over the same days, and per-trade P&L. |
| 06 | ROI worth it? | YES (for a pilot) | Running cost is about $0.10 to $1 a day in model calls; all other services are on free tiers. Against 2 analyst hours a day. |
| 07 | Failure risk OK? | PARTIAL | A single bad decision is the committee's biggest fear. **Limit designed in code:** max 10% per stock (entries sized ≤ 8%), a stop-loss on every position held at the broker, a 10% cash floor, margin and shorting switched off at the broker, a daily loss brake (−3%) and a pilot kill switch (−8%). |
| 08 | Judgment protected? | PARTIAL | The model only *reads and rates* news. **Code** decides whether the rating clears the bar, the size, and the exit. Nobody is awake, so the human sits **after** the fact: every decision, including rejections, is logged with its reason for Karthik to audit, and Karthik's email can pause or change the rules at any time. |
| 09 | Owner clear? | YES | Karthik owns the rules (by email); the system owns execution; the committee owns the go / no-go after the pilot. |

**Verdict:** build it, as a **pipeline with one judgment step**, with hard limits in code and a human who audits and steers by email, because no human can approve trades in real time.

---

## 3. Five Pre-Build Decisions

| # | Decision | Our answer |
|---|---|---|
| 1 | **Outcome** | Equity after the pilot (in $) above $100,000 and above what the same money in SPY did, with ≥ 20 completed trades, each traceable, and 0 rule breaches. |
| 2 | **Baseline** | $100,000 cash. Benchmark: SPY over the same window (the "do nothing smart" baseline). Human baseline: 2 analyst hours a day. |
| 3 | **Workflow change** | Before: analyst reads for 2 hours, decides, trades. After: the system reads continuously, trades within limits, and emails a report before each open. **Karthik moves from doer to auditor and rule-setter.** The analyst is not used during the pilot. |
| 4 | **Measurement** | Primary: equity vs $100,000 and vs SPY (daily, at the close). Secondary: win rate, average excess return per trade, max drawdown, rule breaches (must be 0), trades completed vs 20, cost per day, and how often each source's trades won. |
| 5 | **Kill criteria** | Early: if the portfolio falls 3% in a day, no new trades that day. Lagging: if it falls 8% from $100,000, the system stops opening trades, closes nothing in panic (stops still work) and emails Karthik. Quality: if the model's answers fail validation 3 times in a row, no trades until it recovers (exits keep running in code). |

---

## 4. Components Map

```
 SOURCES (every 5 min in US hours, every 15 min pre-open)
 SEC EDGAR 8-K atom ─┐
 Alpaca/Benzinga news ┤
 GlobeNewswire RSS ───┼─▶ NORMALISE ─▶ DEDUPE ─▶ CODE FILTERS ─────────────▶ rejected (logged with reason)
 PR Newswire RSS ─────┤   url, time,    by url,   tradable US stock, price ≥ $5,
 Fed press feed ──────┘   tickers,       same      liquid, fresh, not a roundup,
   (macro context only)   summary        story     not already held, not banned by rules
                                                        │
                                                        ▼
                                          MARKET CHECK (code): move since the news
                                          already > +10%? price falling on "good" news?
                                                        │
                                                        ▼
                                ┌──── JUDGE (Gemini, JSON schema) ◀── news text tagged as DATA
                                │     event type, direction, materiality 1-5, priced-in?,
                                │     confidence, 1-2 sentence reason citing the fact
                                ▼
                     CHECKER (code): fields complete, bullish, materiality ≥ 3,
                     reason mentions the ticker/fact, score ≥ threshold
                     score = confidence × materiality/5 × source trust × event trust
                                │
                                ▼
                     RISK (code): size ≤ 8% (≤ 10% cap), cash floor 10%, ≤ 12 open,
                     ≤ 8 new/day, daily brake, kill switch, entry window, Karthik's rules
                                │
                                ▼
                     ALPACA: bracket order (market buy + take-profit + stop-loss at the broker)
                                │
           ┌────────────────────┼─────────────────────────┐
           ▼                    ▼                         ▼
   EXIT ENGINE (code)     LEARNING on close           REPORTS
   time limit (3 days),   excess return vs SPY →      email before each open,
   bad news on a holding, Beta trust per source       acks to Karthik's emails,
   cap breach → trim,     and per event type          dashboard (Karthik / family / Anand)
   pilot end → flatten
                                ▲
   INBOX (every tick): from squad_1@ with DKIM/DMARC pass only ─▶ classify ─▶ rule patch
   ─▶ CODE validates range ─▶ versioned rules ─▶ applied to open positions now ─▶ reply
```

Where the system **judges**: the news judge, the email reader. Everything else is code and is unit-tested.

---

## 5. Pipeline or agent?

**Pipeline.** The whole decision tree can be drawn in advance (above). Nothing needs the model to choose its next tool. The only "loop" is time: the same pipeline runs every few minutes.
The model is used where text must be understood (news, emails) and nowhere else. *"Most problems are pipelines. Build the simpler thing."*

---

## 6. Evidence Map (one row per judgment)

| Question | Data that answers it | Where | Sufficient when (code-checkable) | Limit | If unanswered | Short-circuit |
|---|---|---|---|---|---|---|
| Is there a specific, fresh news event? | headline, time, url, tickers | the 4 sources | url present, published ≤ 18 h before open or ≤ 60 min intraday, 1 to 3 tickers | 1 fetch per source per tick | drop | roundup headline ("stocks moving", "top gainers") → drop |
| Is the stock tradable and liquid? | asset status, price, 20-day volume | Alpaca assets + bars | tradable, active, NYSE/NASDAQ/AMEX, price ≥ $5, avg volume ≥ 500k | 1 call per ticker per day (cached) | drop | OTC → drop |
| Is it good news, material, not yet priced in? | headline + summary + move since news | judge + snapshot | all judge fields filled, direction=bullish, materiality ≥ 3, move since news ≤ +10% and ≥ −3% | 1 model call per batch, 3 retries | no trade (logged "judge unavailable") | already held → skip the call |
| How much to trust the source? | past closed trades from that source / event type | our database | Beta(α, β) mean | — | use the prior | — |
| Is the trade allowed now? | account cash, equity, positions, open orders, rules | Alpaca + rules table | every risk rule passes | — | no trade | paused / kill switch → stop |
| Should a position be closed? | entry day, calendar, news on held tickers, weight | Alpaca calendar + news | deadline reached, bearish material news, weight > cap | — | exits are code: always run | — |
| What did Karthik's email change? | email text | Gmail inbox | sender = squad_1@, DKIM or DMARC pass, patch validates | 1 model call, 3 retries | reply asking to rephrase; rules unchanged | not from Karthik → log only |

**Worst case decided up front:** the judge says bullish but a field is missing or the reason does not mention the stock → **no trade**. *A trade without a good reason is worse than no trade.*

---

## 7. Rules (defaults; Karthik can change them by email)

| Rule | Default | Hard bounds (email cannot go past) |
|---|---|---|
| Max position (% of equity) | 10% (entries sized ≤ 8%) | 1% to 20% |
| Max holding | 3 trading days, counting the entry day | 1 to 3 |
| Cash floor | 10% of equity | 5% to 100% |
| New trades per day | 8 | 0 to 15 |
| Open positions | 12 | 0 to 20 |
| Stop-loss / take-profit | −4% / +8% | stop 1% to 15%, target 1% to 30% |
| Entry window (ET) | 09:45 to 15:30 (14:30 on the last day) | inside market hours |
| Min price / avg volume | $5 / 500k shares | — |
| Score threshold | 0.45 (may relax to 0.40 if behind the 20-trade pace) | 0.30 to 0.95 |
| Daily brake / pilot kill | −3% / −8% | — |
| Blocked tickers / sectors / sources | none | — |
| Paused | no | — |

Never changeable by email: no margin, no shorting, every buy needs a news event and a link, every position has a stop-loss, nothing on a live account.
An email that tries to go past a bound gets a reply that says what was applied and what was not, and why.

"Within three trading days" is read **conservatively**: a stock bought Monday is sold by 15:45 ET Wednesday at the latest. That satisfies both readings of the rule.
All positions are closed by 15:45 ET on Friday 18 Dec, so every trade is complete when the pilot ends.

---

## 8. Learning loop (Act → Signal → Capture → Store → Retrieve → Apply)

- **Act:** a trade from source S with event type E.
- **Signal:** the position closes.
- **Capture:** return, SPY return over the same holding time, excess = return − SPY.
- **Store:** linked to the trade, its news item, source and event type.
- **Retrieve:** at every decision, the current Beta(α, β) for S and E.
- **Apply:** trust = α / (α + β) multiplies the score. Priors: EDGAR 8-K 6/4, company wires 5.5/4.5, Benzinga 5/5. A win adds 1 + |excess| × 20 (capped at 2) to α, a loss adds the same to β. So a source that keeps leading us wrong quietly loses weight, and the dashboard shows it.

---

## 9. Retry table

| Tool | Transient failure | Permanent failure |
|---|---|---|
| News fetch (per source) | retry ×2, then skip this source this tick | skip and log |
| Gemini judge | backoff 1, 2, 4 s, then no trade this tick | no trade, log |
| Place order | retry ×2 (same client_order_id, so never doubled) | log; no trade |
| Cancel legs / close position | retry until the cap, then alert in the next report | escalate in the report |
| Gmail send | retry next tick (queued) | logged as failed on the dashboard |
| Gmail read | retry next tick | logged |

---

## 10. Five ship questions

1. **Does it work?** Unit tests for every rule (sizing, cap, cash, holding days across weekends and holidays, kill switches, rule bounds). Evals for the two judgment steps (news judge and email reader), including negative and adversarial cases. An HTTP harness against the live endpoints.
2. **Is it safe?** Paper account only (the code refuses any non-paper endpoint). Keys in environment variables only. Margin and shorting switched off at the broker. News and email text are passed to the model as data inside tags, never as instructions. Only Karthik's address, with a passing DKIM or DMARC check, can change rules. Test and live use separate databases.
3. **Real-world use?** One tick at a time (a database lease), idempotent order IDs, backoff on 429s, a queue for outgoing email.
4. **Can you operate it?** Vercel crons every hour plus a self-waking heartbeat during US hours; a health panel on Karthik's page (last tick, errors); a pause switch by email.
5. **Do the economics work?** Every model call is logged with tokens and cost; Karthik's page shows the cost per day. Hosting, database, broker and email are free tiers ($0).
