# What each Alpaca price plan covers overnight, and whether the Dec 6 start is confirmed (2026-12-02)

Requested by the Orchestrator for workstream 0 of `docs/plans/2026-12-02-follow-the-markets-hours.md`. Researcher; read 2026-12-02. Public pages only; no contact with any supplier, support included; no sign-ups; no code changed. Companion to `docs/research/2026-12-01-23-hour-trading.md` (section B). The 12-04 to 12-06 re-read of the start is still to come; this file holds the 12-02 baseline for it.

**How read:** every Alpaca page below was fetched by me as raw Markdown from docs.alpaca.markets (the site's `.md` form) on 2026-12-02. The search result for the start-date status is a search summary only (snippet), marked as such. Quoting: paraphrase only; the page and section are named.

Marks: **Fact** = a page says it. **Inference** = my reading. **Not found** = I looked and did not find it.

**Update 2026-12-07:** the start held. Overnight trading began on 2026-12-06, per press ([Reuters via Yahoo](https://finance.yahoo.com/markets/stocks/articles/us-stocks-begin-23-hour-023034810.html), [Euronews](https://www.euronews.com/2026/12/07/us-stock-exchanges-take-major-step-toward-around-the-clock-trading), read 2026-12-07 by a reader subagent); no exchange or SIP go-live notice was read. What this report says about the start being unconfirmed is as of its own date.

## Short answer

1. **Two plans exist for an individual Trading API key: Basic (free) and Algo Trader Plus ($99 a month).** Basic's real-time stock data is IEX only. Plus is every US exchange.
2. **Overnight (8 PM to 4 AM ET) is covered on both, by different feeds.**
   - **Basic:** `feed=overnight` for latest bars, latest quotes (real-time, indicative), latest trades (15 minutes late) and snapshots. Blue Ocean's own feed (`feed=boats`) only for history, 15 minutes late.
   - **Plus:** `feed=boats` for latest quotes, latest trades, snapshots and history.
3. **From Dec 6, the consolidated feed (SIP) carries the exchanges' overnight trades (9 PM to 4 AM ET).** The SIP feed is a Plus feature. Whether Basic's derived `overnight` feed will include the exchanges' prints is **not stated**.
4. **After 4:00 AM until 9:30 AM, no page I read says what Basic or Plus returns** beyond "IEX" (Basic) and "all exchanges" (Plus). Run 3 of the measuring script is the only way to find out.
5. **Start date: no confirmation found as of 12-02.** Alpaca still says Dec 6. I found no dated "go" from the SIP operators and no new Nasdaq readiness filing.

## Findings

| # | Finding | Mark | Source (read 2026-12-02) |
|---|---|---|---|
| P1 | Trading API individual plans: Basic (free) and Algo Trader Plus ($99 a month). Basic real-time stock coverage is IEX only; Plus is all US stock exchanges. Websocket symbols 30 vs unlimited. Historical calls 200 vs 10,000 a minute. Basic's historical data cannot include the latest 15 minutes. | Fact | docs.alpaca.markets/us/docs/about-market-data-api, "Subscription Plans" > "Equities" |
| P2 | Overnight data is available 8:00 PM to 4:00 AM ET, for bars, quotes, trades and snapshots. | Fact | docs.alpaca.markets/us/docs/245-trading-for-trading-api, "How can I access market data for the overnight session?" (page updated 2026-11-24) |
| P3 | **Algo Trader Plus:** `feed=boats` for latest quotes, latest trades and snapshots, and for historical bars, quotes and trades. | Fact | same page, "Market data plans and feeds" |
| P4 | **Free (Basic):** `feed=overnight` for latest bars, latest quotes (real-time, indicative), latest trades (15-minute delayed) and snapshots. `feed=boats` for historical bars, quotes and trades only (all 15 minutes late). | Fact | same page |
| P5 | The `feed` parameter on latest-trade, latest-quote and snapshot endpoints accepts `sip`, `iex`, `delayed_sip`, `boats`, `overnight`, `otc`. `boats` = Blue Ocean, overnight US trading data; `overnight` = derived overnight US trading data. Default is `sip` with the unlimited subscription, otherwise `iex`. | Fact | docs.alpaca.markets/us/reference/stocklatesttradesingle-1, stocklatestquotesingle-1, stocksnapshotsingle (feed parameter) |
| P6 | The websocket feeds named are `v2/sip`, `v2/iex`, `v2/delayed_sip` (15 minutes late), `v1beta1/boats` and `v1beta1/overnight` ("the derived Alpaca overnight feed"). A feed not allowed on the plan errors at authentication. | Fact | docs.alpaca.markets/us/docs/real-time-stock-pricing-data, "URL" |
| P7 | Every "latest" endpoint, snapshot included, needs a subscription to be used with the SIP feed. Without one, `feed=sip` errors. | Fact | docs.alpaca.markets/us/docs/market-data-faq (SIP and subscription answers) |
| P8 | **Dec 6:** the SIP extends into overnight hours once the exchanges go live, 9:00 PM to 4:00 AM ET, and carries overnight reference data (static LULD bands, halts). | Fact | docs.alpaca.markets/us/docs/nms-exchanges-235-overnight-dec-6-2026, "Is there changes for market data feeds?" |
| P9 | **Dec 6:** Alpaca will NOT offer one combined feed of exchange and ATS overnight data for the launch; they stay separate feeds. | Fact | same page, "Will Alpaca support an aggregated Market Data feed" |
| P10 | The Dec 6 page was edited on 2026-12-02 15:56 UTC (it said 2026-12-01 18:06 UTC when I first read it). The change is partner-onboarding wording only (who must enable overnight trading); the market-data and hours answers are unchanged. | Fact (I diffed the two copies) | same page |
| P11 | Whether Basic's derived `overnight` feed will include the exchanges' overnight prints after Dec 6: not stated. `overnight` is described only as "derived". | Not found | all pages above |
| P12 | Whether `delayed_sip` is allowed for latest trade/quote/snapshot on Basic: not stated clearly (the FAQ says the latest endpoints need a subscription "with the SIP feed"). The measuring script's `--feeds ...,delayed_sip` shows the plan's own answer. | Not found | market-data-faq |
| P13 | Whether the "overnight subscription" one 24/5 page mentions (for delayed historical overnight data) is a separate paid product from Plus: not stated; the page only says to use `feed=boats`. | Not found | 245-trading-for-trading-api, FAQ on delayed historical overnight requests |
| P14 | What any plan returns between 4:00 AM and 9:30 AM ET. Basic is "IEX"; whether IEX prints in that window, and how old, is not stated. | Not found | about-market-data-api; 245 page |
| P15 | Start-date status. Alpaca: Dec 6. Search summaries: the SIP plan amendments were approved in June 2026; at the 2026-09-17 SEC roundtable the exchanges said they were on track for Dec 6 "when the SIPs are ready"; 24X has conditional SEC relief to start 2027-01-24 only if the SIPs miss Dec 6. A 2026-08-26 data-vendor blog said the final per-exchange cutover mechanics were still to be published. No dated "go" notice from the SIP operators found; no newer Nasdaq readiness filing found. | Snippet only (search summary); not read in full | web search 2026-12-02: waterstechnology.com ("Equity data plans eye Dec. 6 for overnight trading launch"), sec.gov/files/rules/exorders/2026/34-106061.pdf, databento.com/blog/us-equities-overnight-trading, massive.com/blog/us-equities-move-to-23-5-trading |
| P16 | Added 2026-12-04. Alpaca's changelog entry of 2026-12-03 ("New calendar markets and overnight session fields") changes the Broker API `GET /v2/calendar/{market}` and `GET /v2/clock` and the Trading API `GET /v3/calendar/{market}` and `GET /v3/clock`. A calendar day gains `overnight_start` and `overnight_end`; the clock's market-phase values gain `overnight`; the market codes gain BOSS, BRUCE, FX, KRX and others. The entry gives only the field names. That the two times are the overnight session's open and close is MY INFERENCE from the names. It says nothing about Dec 6 or about the market data feeds. What our code reads (checked in the code on 2026-12-04): prices come from the data API on `feed=iex`, which this entry does not touch. Trading days come from our own `market_calendar` table, which `supabase/functions/refresh-market-calendar/index.ts` fills from the Trading API's `GET /v2/calendar` (paper-api base, line 72 and 149); that is the older v2 path, not the `/v3/calendar/{market}` path the entry names, and I did not find a `/v3/` or `/clock` call anywhere in `supabase/`, `apps/` or `scripts/`. `plan.ts` reads only `date`, `open` and `close` from each day, so extra fields would be ignored, but the entry does not say whether the v2 path gets the new fields, so whether `/v2/calendar` changes shape is NOT known. Note for the plan: the refresher refuses any open other than 09:30, so if Alpaca ever moved the regular `open`/`close` values to cover overnight, it would reject the response and keep the old rows (fail closed). | Fact for the field names and endpoints (changelog page read in full 2026-12-04) and for what our code calls (grep + read 2026-12-04); inference for what the times mean; not known whether `/v2/calendar` changes | https://docs.alpaca.markets/us/changelog/2026-12-03-calendar-markets-c195d7e.md (index: https://docs.alpaca.markets/us/changelog/) |

## What this means for Stockpile

- **Cost of a current overnight price today:** on the free plan, latest quotes are real-time but "indicative" (a derived quote, not a trade) and latest trades are 15 minutes late. A buy price from the free overnight feed would therefore be either a quote midpoint or a trade at least 15 minutes old. Whether either meets Giorgio's "current, never old" rule is his call; the script prints the ages. *(Inference from P4.)*
- **A current exchange-wide trade price after Dec 6 is a Plus feature ($99 a month), through the `sip` feed**, unless Basic's `overnight` feed turns out to include exchange prints (P11, unknown). *(Inference from P1, P7, P8.)*
- **`feed=boats` on Basic cannot give a current price** for latest or snapshot calls (history only). Expect HTTP 403 from the script on that feed unless the key is on Plus. *(Inference from P4.)*
- **The pre-market window (4:00 to 9:30 AM) falls between the overnight feed's end and the regular session.** Nothing documented covers it for Basic except IEX. *(Inference from P2, P14.)*
- Which plan our production key is on is not stated in any file I read; the repo's pacing comments assume the free 200-a-minute limit. *(Inference.)*

## Not found / not sure

P11 to P14 above. Also: how "derived" overnight quotes are built; whether a rate limit differs overnight.

## Recommendation

- Run the measuring script (`scripts/check-overnight-price-age.mjs` on `research/overnight-price-age`) with `--feeds iex,overnight,boats,sip,delayed_sip` once, so the plan's own answers (403 or data) replace P11, P12 and P14. No supplier contact is needed.
- Re-read the start status on 12-04 and 12-05; the 12-02 baseline is P15.

## Open questions for Giorgio

None new. The price-source choice is already decision 1 of the Planner's plan.
