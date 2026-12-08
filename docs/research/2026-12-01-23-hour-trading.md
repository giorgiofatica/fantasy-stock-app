# 23-hour trading from Dec 6, 2026: what is real, what our price supplier does, and where the app reads "open" (2026-12-01)

Requested by the Orchestrator (relaying Giorgio, with four additions from the Planner). Researcher; read 2026-12-01. Public pages only; no sign-ups; no code changed. Repo line numbers are as of `origin/main` @ `0935e417`.

**How the sources were read.**
- **Read by me, raw text:** Alpaca's "NMS Exchanges 23/5 Overnight (Dec 6, 2026)" page, Alpaca's 24/5 trading page, Alpaca's calendar and clock references (as the docs site serves them in Markdown), and NYSE Arca Regulatory Memo RM-26-08 (PDF text extracted locally).
- **Read by reader subagents:** the SEC orders, Nasdaq alerts, CTA/UTP FAQs, DTCC pages and the rest. Those agents used a fetch tool that returns a model-made extract, so exact wording there is not checked. Each row says which kind it is. "Snippet" means only a search summary was seen.
- **Quoting:** my limit is one short quote per document, so everything is a paraphrase with the URL and the section. If you need a sentence verbatim, the page is named.

Marks: **Fact** = a source says it. **Inference** = my reading. **Not found** = I looked and did not find it (not proof it does not exist).

**Update 2026-12-07:** the start held. Overnight trading began on 2026-12-06, per press ([Reuters via Yahoo](https://finance.yahoo.com/markets/stocks/articles/us-stocks-begin-23-hour-023034810.html), [Euronews](https://www.euronews.com/2026/12/07/us-stock-exchanges-take-major-step-toward-around-the-clock-trading), read 2026-12-07 by a reader subagent); no exchange or SIP go-live notice was read. What this report says about the start being unconfirmed is as of its own date.

## Short answer

1. **Giorgio's premise is mostly right, with two corrections.** Overnight trading on US exchanges starts **Sunday 2026-12-06, 9:00 PM ET**, with a **one-hour pause 8:00-9:00 PM ET Monday to Thursday** and a weekend break from Friday 8:00 PM to Sunday 9:00 PM. But (a) of the NYSE group **only NYSE Arca** is extending; NYSE itself, NYSE American, NYSE Texas and NYSE National keep their hours. Nasdaq is extending (plus Cboe EDGX, MEMX and 24X, per Alpaca). (b) The start is **conditional**: the consolidated data feeds (SIPs) and Nasdaq's own readiness filing must clear first, and I found no confirmation of either as of 12-01.
2. **It is a separate overnight session, not the main session stretched.** The 9:30 AM opening auction, the 4:00 PM closing auction and the official closing price are all documented as unchanged, and overnight trades are kept out of the official daily high, low and last sale.
3. **Our price supplier (Alpaca) already offers overnight trading and data since early 2026 (ATS venues only); on Dec 6 exchanges join.** Alpaca says no API change and no calendar change is announced. Its documented calendar `open`/`close` fields are the 9:30-4:00 regular session; extended hours sit in separate fields we do not read.
4. **On the data our code reads, "open" does not widen by itself.** Every "is the market open" decision in the repo reads our own `market_calendar` table, which is filled from Alpaca's calendar `open`/`close`. The risk is not the exchange change; it is Alpaca redefining those two fields, which it says it is not doing. Nothing in the repo would alarm if it did (section C).
5. **What the app cannot do in the new hours today:** every Alpaca price call in the repo is pinned to `feed=iex`. Whether that feed carries overnight prints is not stated anywhere I could read. Alpaca's documented route for overnight prices is a different feed (`overnight` or `boats`), and on the free plan its overnight trades are 15 minutes late. So Giorgio's rule that a shown price is current would not be met overnight on the present code, whatever the exchange allows.

## A. The exchanges (Q1, Q2 and Planner items 1 and 4)

| # | Finding | Mark | Source (read date 2026-12-01 unless stated) |
|---|---|---|---|
| A1 | **NYSE Arca** will run 23 hours a day, five days a week from Sunday 2026-12-06. Sessions in ET: Overnight 9:00 PM-4:00 AM, Early 4:00-9:30 AM, Core 9:30 AM-4:00 PM, Late 4:00-8:00 PM. First trading day of the week runs Sunday 9 PM to Monday 8 PM; trading stops Friday 8 PM. | Fact (read by me) | NYSE Arca Regulatory Memo RM-26-08, 2026-11-10, section II.A: nyse.com/publicdocs/nyse/markets/nyse-arca/rule-interpretations/2026/Extended_Hours_Trading_(Arca_Equities)_(11.10.2026).pdf |
| A2 | The same memo says NYSE, NYSE American, NYSE National and NYSE Texas **keep their current trading hours** (footnote 2). | Fact (read by me) | RM-26-08, footnote 2 |
| A3 | Arca keeps the Early and Core opening auctions. The Overnight session has **no opening auction** and trades continuously from 9:00 PM. | Fact (read by me) | RM-26-08, section II.B |
| A4 | Overnight price bands are set from the listing market's **official closing price** or the last round-lot sale at 7:30 PM, so the official close still exists and is still the reference. | Fact (read by me) | RM-26-08, section III |
| A5 | Trade date: an overnight trade from 9 PM to midnight carries the **next calendar day** as its trade date; from midnight to 4 AM it carries that day. | Fact (read by me) | RM-26-08, section II.E (with a worked table) |
| A6 | Arca's plan and approvals: SR-NYSEARCA-2024-89 approved 2025-02-11 (Release 34-102400, accelerated); the 23/5 change SR-NYSEARCA-2026-53 filed 2026-05-12 under an immediate-effectiveness route (Release 34-105532); a last rule edit SR-NYSEARCA-2026-118 dated 2026-11-30. Status of that last one not found. Launch is conditional on SIP readiness. | Fact (reader) | sec.gov/files/rules/sro/nysearca/2025/34-102400.pdf; .../2026/34-105532.pdf; nyse.com rule-filings page (snippet only for -118) |
| A7 | NYSE Arca's FAQ and the CTA FAQ: Arca's Official Closing Price still comes from the 4:00 PM Core closing auction; added-hours trades carry sale condition "T" and are not last-sale eligible. | Fact (reader) | NYSE Extended-Hours FAQ v4.0 (nyse.com/publicdocs/nyse/NYSE_Extended_Hours_Trading_FAQ.pdf); CTA Extended Trading Hours FAQ v1.3, 2026-11-20 (ctaplan.com/publicdocs/ctaplan/CTA_Extended_Trading_Hours_FAQ.pdf) |
| A8 | The CTA FAQ says Regular Trading Hours 9:30-4:00 are unchanged. A law-firm memo (secondary, 2026-11-06) says NYSE's own session is not being extended to 23/5. | Fact (reader; memo secondary) | CTA FAQ; sullcrom.com/insights/memo/2026/November/Preparing-Issuers-23-5-Trading |
| A9 | **Nasdaq:** the existing Day Session (4:00 AM-8:00 PM) is unchanged and keeps both crosses. A new, separate **Night Session** (9:00 PM-4:00 AM, Sunday to Thursday nights) runs on a second instance of the matching system. Orders left at 8 PM or 4 AM are cancelled. Only priced orders overnight. | Fact (reader) | SEC Release 34-105199, 2026-04-10 (approval of SR-NASDAQ-2025-109): sec.gov/files/rules/sro/nasdaq/2026/34-105199.pdf |
| A10 | Nasdaq's opening and closing crosses are listed as unchanged; the 4:00 PM closing-cross time is unchanged; the Official Closing Price remains the closing-cross price. | Fact (reader) | 34-105199 |
| A11 | **Nasdaq's start is not confirmed.** The Night Session cannot open until (a) the SIPs give written notice they are ready and (b) Nasdaq files another rule change confirming its readiness. Nasdaq's own filing dated 2026-12-01 still calls the 12-06 launch "expected". Nothing I found shows (a) or (b) done. | Fact (reader) | 34-105199; SR-NASDAQ-2026-103 notice: sec.gov/files/rules/sro/nasdaq/2026/34-107023.pdf; Nasdaq Equity Trader Alert 2026-46 (nasdaqtrader.com/TraderNews.aspx?id=ETA2026-46) |
| A12 | **The consolidated data feeds extend.** The Nasdaq-listed feed (UTP SIP) will publish quotes and trades overnight, Sunday 9 PM to Friday 8 PM, pausing 8-9 PM Monday-Thursday; approved 2026-06-26 (Release 34-105780). Overnight trades are **excluded from the SIP daily high, low and last sale** but count in volume. The SIP "trade date" now runs 8 PM to 8 PM ET. Go-live depends on the SIP operators' go decision. The NYSE-listed feed (CTA) is the same schedule; its order is Release 34-105779 (cited, not read). | Fact (reader) | sec.gov/files/rules/sro/nms/2026/34-105780.pdf; CTA FAQ v1.3 |
| A13 | The SIP operators announced the SEC approval on 2026-07-07, with production launch Dec 6 and test windows through Dec 4. A news item of 2026-11-29 said Nasdaq's readiness filing was not yet on the SEC site and a final SIP rehearsal was set for Dec 4-5. | Fact (reader; news secondary) | prnewswire.com release 302820006; ceoeconomy.com 2026-11-29 |
| A14 | Clearing: NSCC runs Sunday 8 PM to Friday 8 PM ET, live since 2026-06-28 or 29 (DTCC and Nasdaq differ by a day). | Fact (reader) | dtcc.com/news/2026/june/29/nscc-now-live-with-clearing-hours-extended; Nasdaq ETA2026-48 |
| A15 | **Other venues:** Alpaca's page names NASDAQ, CBOE EDGX, NYSE ARCA, MEMX and 24X as the five exchanges joining on Dec 6; it does not list NYSE. Cboe EDGX approval 2026-05-29 (Release 34-105587, cited in the UTP order). 24X registration order 2024-11-27 (Release 34-101777, cited). Cboe's and 24X's own pages: snippet only. | Fact (read by me for Alpaca's list; others cited) | docs.alpaca.markets/us/docs/nms-exchanges-235-overnight-dec-6-2026.md (page updated 2026-12-01T18:06Z) |
| A16 | **Who can trade the new hours:** on Arca, only Arca member broker-dealers. A retail user reaches them only through a broker that routes overnight. | Fact (reader) | RM-26-08 section I (read by me); Arca FAQ |

### Answers to the Planner's four additions (exchange side)

1. **Main session extended, or a separate session/venue? Do open/close and auctions move?** A separate session on each extending venue. Arca: the Overnight session is new and has no opening auction; Early and Core auctions stay. Nasdaq: a separate Night Session on its own system instance. The 9:30 open and 4:00 close, their auctions and the official closing price do not move in any source I read. NYSE itself does not extend.
2. **Price source (trades and quotes in the added hours):** see section B. The consolidated feeds will carry quotes and trades overnight (A12), but our supplier's plan decides what we can read.
3. **Calendar and clock "open":** see section C.
4. **Holidays and half days:** see section D.

## B. Our price supplier, Alpaca (Q3 and Planner item 2)

| # | Finding | Mark | Source |
|---|---|---|---|
| B1 | **Overnight trading already exists at Alpaca**: 8:00 PM-4:00 AM ET, Sunday to Friday evening, on ATS venues (Blue Ocean, Bruce, Moon), for all NMS securities. Announced 2026-01-28. | Fact (read by me) | docs.alpaca.markets/us/docs/245-trading-for-trading-api.md (updated 2026-11-24); alpaca.markets blog 2026-01-28 (reader) |
| B2 | **Dec 6:** five exchanges join the overnight session (A15). Alpaca routes overnight orders to its own execution venues; partners do not choose the market. NMS exchanges are paused 8-9 PM ET and the ATSs are the only venues in that hour. Alpaca says it expects **no API or workflow changes** and **no new fields**. Its page states both "8 PM to 4 AM" and "9 PM to 4 AM" for NMS overnight coverage and does not reconcile them. | Fact (read by me) | .../nms-exchanges-235-overnight-dec-6-2026.md |
| B3 | **Market-data feeds named in the API:** `sip`, `iex`, `delayed_sip`, `boats`, `overnight`, `otc` on the latest-trade and latest-quote endpoints (`boats` = Blue Ocean overnight data; `overnight` = derived from it, slightly less accurate). The default is `sip` with the unlimited subscription, otherwise `iex`. The bars reference lists only `sip`, `iex`, `boats`, `otc`. | Fact (reader) | docs.alpaca.markets/us/reference/stocklatesttrades-1.md and stocklatestquotes-1.md (updated 2026-12-01); stockbars.md |
| B4 | **Plan mapping for overnight data:** the paid Algo Trader Plus plan uses `feed=boats` for latest quotes, trades, snapshots and history. The **Free plan** uses `feed=overnight` for latest bars, snapshots, latest quotes ("real-time indicative") and latest trades (**15 minutes late**), and `feed=boats` for history (15 minutes late). `feed=overnight` on historical requests returns an error. | Fact (read by me) | .../245-trading-for-trading-api.md, "Market data plans and feeds" |
| B5 | Another Alpaca page was reported (by the reader) to call overnight data a paid add-on, which conflicts with B4. I did not re-read it. | Not reconciled | docs.alpaca.markets/us/docs/245-trading.md (reader) |
| B6 | **Does `feed=iex` carry extended-hours or overnight prints?** Not stated on any page I or the reader checked (latest-trade, latest-quote, snapshot, about-market-data). Minute bars on the websocket page are said to include pre- and after-market trades; nothing said about daily bars or about IEX. | **Not found** | the pages above |
| B7 | **Daily bars:** grouped by day in New York time. Whether a daily bar's open/high/low/close use the regular session only or the extended day, and how overnight prints are assigned to a day, is not defined. Alpaca says combined 24/5 bar data is planned, with no date. | Fact for the grouping; the rest **Not found** | docs.alpaca.markets/us/docs/market-data-faq.md (reader); .../nms-exchanges-235-overnight-dec-6-2026.md (read by me) |
| B8 | **Calendar `GET /v2/calendar`** (the endpoint our refresh job calls): response fields `date`, `open`, `close`, `session_open`, `session_close`, `settlement_date`. The docs describe `open`/`close` as the time the market opens/closes (examples `09:30`/`16:00`) and `session_open`/`session_close` as the session window (examples `0400`/`2000`). No overnight field. The operation is named "legacy"; the page carries no deprecation notice. Page updated 2026-04-20. | Fact (read by me) | docs.alpaca.markets/us/reference/legacycalendar.md |
| B9 | **Clock `GET /v2/clock`:** fields `timestamp`, `is_open`, `next_open`, `next_close`; `is_open` is described only as "whether or not the market is open". Nothing says what it returns overnight. | Fact for the fields; overnight behaviour **Not found** | docs.alpaca.markets/us/reference/legacyclock.md (read by me; updated 2026-04-20) |
| B10 | **The newer calendar/clock (`/v3`)** has `core_start`/`core_end`, optional `pre_*`, `post_*` and `lunch_*` fields, and a clock `phase` of closed, pre, core, lunch or post. **No overnight field or phase.** | Fact (reader) | docs.alpaca.markets/us/reference/calendar-2.md, clock-1.md |
| B11 | **Holiday and half day:** Alpaca's overnight session follows the NYSE holiday calendar; if a Friday is a holiday there is no Thursday-evening session; it runs the full 8 hours on half days. | Fact (read by me) | .../245-trading-for-trading-api.md |
| B12 | Alpaca's page says brokerage partners need extended hours and overnight trading switched on with Alpaca. That is about order routing for broker customers; the app places no real orders, so I treat it as not relevant, but I did not confirm how our account is set up. | Inference | .../nms-exchanges-235-overnight-dec-6-2026.md |

**Which plan is the repo on?** Not verifiable from the repo: every call pins `feed=iex`, which is the only equities feed on the free Basic plan (reader, `docs/about-market-data-api.md`), but a pinned feed does not show what the account is entitled to. If the account stays on Basic, B4's free-plan overnight route (`feed=overnight`, trades 15 minutes late) is the only documented overnight price source, and it is not the feed the code calls. **Inference.**

### Answer to Planner item 2

On the plan the code is written for (`feed=iex`): **not stated that it has trades and quotes in the added hours** (B6). On the documented free overnight route: quotes are indicative and real-time, trades are 15 minutes late (B4); that is a price, but not the "latest trade" the draft and Stocks search use today. So the app cannot show a current price overnight on its present calls, and the rule at `docs/PRODUCT_RULES.md:684-715` (a shown price is the current one, never old) would not be met there. This is a statement about data availability, not a proposal.

## C. Where the repo reads "is the market open" (Q4 and Planner item 3)

**What I found, in one line:** the server and the app both decide "open" from **our own calendar table** (`market_calendar`: one `open_et` and one `close_et` per session date), filled by `refresh-market-calendar` from Alpaca's `/v2/calendar` `open`/`close`; none of them calls Alpaca's clock; and two older hard-coded helpers do not read the calendar at all.

### C1. The single input

| Piece | What it does | Where |
|---|---|---|
| Calendar refresh (cron) | Fetches `GET {ALPACA_TRADING_BASE}/calendar?start&end`, keeps only `date`, `open`, `close`, and writes `market_calendar` via `apply_market_calendar`. Rejects the whole response if a row's `close` is not after `open`, a date is outside the window, or the count is too sparse. | `supabase/functions/refresh-market-calendar/index.ts:143`, `plan.ts` (`planCalendarUpdate`) |
| Nothing else writes it | No code reads `session_open`, `session_close` or `/v2/clock`. A grep for `v2/clock`, `getClock` and `isMarketOpenToday` across `supabase/functions`, `supabase/migrations`, `apps/mobile/lib`, `apps/mobile/app`, `apps/mobile/components` and `apps/web/src` found no live clock call (the old `isMarketOpenToday` is described as removed in `snapshot-week-start/index.ts:109`). | grep, `0935e417` |

### C2. Every reader of "open", server side

| Reader | What "open" gates | Where |
|---|---|---|
| `public.market_session_status(now)` (SQL) | the shared status: `open`/`closed`/`unknown`, `session_open_at`, `session_close_at`, `next_open_at` | `supabase/migrations/20261005000002_market_calendar.sql:160` |
| `place_claim` | a claim is accepted only while status is **not** open (`claim_market_open` otherwise); run date is `next_open_at` | `20261211000000_claims.sql:383-390` |
| `claims_run_day()` and the `claims_run` cron | the run fires every minute only when status is open and a league has claims due | `20261211000000_claims.sql:550-562`; `20261211000001_schedule_claims_run.sql:36` |
| `claims_hold_active(league)` | live buy/sell refused for the first 10 minutes after the session opens, if the league has claims due | `20261211000000_claims.sql:606-617`; `record-trade/claims-hold.ts` |
| Claim reorder gate | uses `market_session_status` too | `20261212300000_claims_order.sql:264` |
| `rank_top_movers` cron | posts only when status is open | `20261210000001_schedule_rank_top_movers.sql:41` |
| `record-trade` market gate | every buy and sell is refused when `decideMarketGate` says closed (`market_closed`) or the calendar is stale (`calendar_unavailable`); fails closed | `supabase/functions/_shared/market-hours.ts` (`decideMarketGate`, close boundary exclusive); `record-trade/index.ts:141,170-193` |
| Week window and scoring cut | the week runs from this week's first qualifying **open** to its last **close** (the "Monday's open to Friday's close" rule), and snapshots, scoring eligibility and repricing cut the ledger at those instants | `_shared/week-window.ts`; `week-select.ts`; `snapshot-league-scope.ts`; `snapshot-week-start/{index,plan,reprice}.ts`; `snapshot-week-end/{index,close}.ts`; `process-week-results/{index,scoring-eligibility}.ts` |
| Claims fill price | the stock's 1-day-bar **open** for the session date, falling back to a trade or sane midpoint inside the session (open to now) | `claims-run/deps.ts` (`prices`); `_shared/week-price.ts:445,477` |

### C3. Every reader of "open", app side

| Reader | What it does | Where |
|---|---|---|
| App calendar load | reads `market_calendar` (`session_date, open_et, close_et`) and the session status into `LeagueContext` | `apps/mobile/lib/LeagueContext.tsx:106-113,183,251` |
| `decideTradeGate` | the client trade gate: open only if the status row is `open` and now is inside `[session_open_at, session_close_at)`; used by the stock sheet, Matchup roster and both Portfolio screens | `apps/mobile/lib/money/tradeGate.ts`; `StockSheetBody.tsx:247`; `MatchupRoster.tsx:181`; `PortfolioScreen.tsx:130`; `PlayerPortfolioScreen.tsx:264` |
| Stocks tab | the list's change label reads "today" while open and the last close's weekday while closed, from the calendar | `components/stocks/StocksScreen.tsx:103,145-150` |
| Calendar-derived week and session maths | `resolveWeekWindow`, `weekSessions`, `lastSessionBefore`, `lastSessionCloseBefore`, `isSeasonOver`, `getSeasonPhase`, Home view model | `lib/home/buildHomeViewModel.ts:187-309`; `lib/game/useQueueMarketLine.ts:21-25`; `lib/stocks/topMovers.ts:95` |
| Home sessions | builds week sessions without calendar rows (`standardWeekSessions`); I did not read it | `lib/home/useHomeLeague.ts:607` (**not verified**) |
| **Hard-coded, not on the calendar** | `apps/mobile/lib/marketHours.ts` (9:30-16:00 ET plus a 2025-2026 holiday list): **no importers found** in `apps/mobile`. `apps/web/src/utils/marketHours.js` (same idea) is used by `MarketStatusBadge`, `TradeModal` and `useRealtimePrices` in the web app. Neither can widen. | `0935e417` grep |

The Buy-versus-Claim switch in the Stocks tab: the claim side is enforced on the server (`place_claim`, above). I confirmed the stock sheet's gate (`decideTradeGate`) and the Stocks tab's market-status read, but I did not trace the exact component that swaps the Buy button for Claim; it takes the same gate.

### C4. Does "open" silently widen? (the Planner's critical item)

- **From the exchange change alone: no.** Every reader above gets its answer from `market_calendar` rows, and the exchange change does not touch Alpaca's documented regular `open`/`close` (B8). Alpaca says it expects no calendar change for Dec 6 (B2).
- **It would widen without a human decision only if Alpaca changed what `open`/`close` mean** (for example to 04:00/20:00), or if the endpoint began returning an overnight window. The refresh job's only checks are format, `close` after `open`, in-window dates and a minimum row count, so a widened but well-formed window would be written and every reader in C2 and C3 would follow it, at once. This is **inference**, from reading `plan.ts`; I found no announcement that Alpaca will do it.
- **An overnight window in those fields would likely fail the other way.** A row whose close time is earlier than its open (a window that crosses midnight) is rejected by the `close` after `open` check, so the refresh would stop writing and the calendar would age out into `calendar_unavailable` (503 on trades, `unknown` status). **Inference.**
- **Alpaca's calendar is labelled "legacy"** while a newer calendar exists (B8, B10). I found no retirement notice. If it were retired the refresh would fail loudly (`alpaca_fetch_failed`), not silently.
- **The data feed is the quiet part.** A closed-market `iex` quote may show the last regular-session print overnight. The only signal that differs is the session status, so the displayed price and the gate agree only because the gate is closed overnight today (**inference**).
- **Daily-bar definition is the one place a silent change could reach scoring.** Claims fill at the 1-day bar's open and the week price rule uses 1-day bars (C2). If Alpaca's daily bar began to include extended-hours or overnight prints, its open could be a Sunday-night print rather than the 9:30 print. B7 says this is not defined; the SIP trade date (A12) also changed to 8 PM-8 PM. Whether Alpaca applies either to its daily bars is **not found**.

## D. Holidays and half days (Planner item 4)

| # | Finding | Mark | Source |
|---|---|---|---|
| D1 | **Arca, holiday Monday-Friday:** the Late session ends the evening before; the next Overnight session starts 9:00 PM on the evening **of** the holiday. **Holiday on a Friday:** no session Thursday night or Friday night; next session Sunday 9 PM. | Fact (read by me) | RM-26-08, section II.A |
| D2 | **Nasdaq:** a holiday closes the market at 8:00 PM the prior calendar day and reopens at 9:00 PM on the closure date (Sunday 9 PM if that is a Friday). Early-close day: Nasdaq resumes at 9:00 PM the same calendar day (Sunday if a Friday); the order does not state a 1:00 PM time. | Fact (reader) | 34-105199 |
| D3 | **SIP:** off from 8:00 PM the evening before a holiday until 9:00 PM on the holiday. On an early-close day, the Nasdaq-listed feed is off from 5:00 PM; the CTA FAQ gives regular hours ending at 1:00 PM and an end of day at 5:01 PM, and the NYSE FAQ gives an abbreviated Late session ending at 5:00 PM the day before a holiday. The early-close examples are not identical across the three; check the exchange holiday calendar. | Fact (reader), inconsistency noted | 34-105780; CTA FAQ Q7-Q8; NYSE FAQ |
| D4 | **Alpaca:** follows the NYSE holiday calendar; no Thursday-evening session before a Friday holiday; the full 8 overnight hours run on half days. Wording elsewhere is looser ("evening before market holidays"). | Fact (read by me), wording not fully reconciled | .../245-trading-for-trading-api.md |
| D5 | **Effect on our calendar (inference):** `market_calendar` lists only trading days, and the code reads a missing weekday row as "holiday" and "closed all day" (`market-hours.ts`, `marketReason: 'holiday'`). Under the new hours exchange sessions run on the evening of a holiday (D1, D2), so a "no row" day is no longer a day with no trading anywhere. The app's regular-session meaning of "holiday" is unchanged. | Inference | `_shared/market-hours.ts`; D1, D2 |

## E. What this means for Stockpile (impact map, not changes)

**Product rules that name or assume 9:30-4:00 / "open" (`docs/PRODUCT_RULES.md` @ `0935e417`):**

| Rule | Lines | What it assumes |
|---|---|---|
| Trading follows market hours; Giorgio chose "like a real portfolio where I can't buy/sell after hours"; option C (orders placed after hours fill at the next open) parked | 1364-1370 | "market hours" means our calendar's session |
| A shown or filled price is current, never old; the last-real-trade buy path is known not to meet this for rarely traded stocks | 684-715 | needs a current price in every hour the app lets someone buy |
| Claims only while the market is closed; the sale and the buy both at the open; "at whatever price"; the claim does not wait through the morning | 1760-1790 (and the claims sections) | a "closed" window exists every day and "the open" is one instant |
| Claim labels "MON 9:30 AM ET", "Claimed · fills Mon 9:30 AM ET", "Market's closed. Opens Mon 9:30 AM ET." | ~1609, ~1613, ~1648 | the open is 9:30 AM ET |
| Plus button is teal while the market is open and rust (a claim) after the close | ~1479, ~1624-1640 | the Buy/Claim split follows our open/closed |
| Order of the team lists recomputed once per day after extended-hours trading ends at 8:00 PM ET | 96-103 | extended hours end at 8:00 PM. On Dec 6 the exchange pause is also 8:00-9:00 PM; the rule's moment is unaffected, but "extended hours ends at 8 PM" is no longer the last trading of the day on exchanges |
| "While the market is closed, Prices at Wednesday's close"; "Live" while open; refresh while open | 827, 1332, 1561 | closed and open map to our calendar |
| The week runs Monday's open to Friday's close | ~2426 | open and close are the 9:30/4:00 instants |
| Whether scoring uses a calculated price or the day's official open and close: **not decided** | 738 | the official open/close still exist (A3, A10) |

**What would change if the app followed ~23-hour trading (consequences, per the Orchestrator's request; none is proposed):**
- **Claims** are placed only while our status is closed and run at the next open. If "closed" shrank to the 8-9 PM gap and the weekend, claims could be placed only then. The claims run itself is tied to a session open instant (`claims_run_day`), so it depends on how "the open" is defined once there are several opens.
- **The 10-minute hold on live trading** at the open (`claims_hold_active`) would not exist at a 4:00 AM or 9:00 PM "open" unless the calendar defined those as session opens.
- **Live Buy** would be allowed most of the week. Its price must be a current price (B6, B4): on today's `feed=iex` calls the app cannot show one overnight.
- **"Current price"** differs by session: regular-session last trade versus a 15-minute-late overnight trade on the free plan.
- **Scoring** keys on the 9:30 open and 4:00 close. Both survive as exchange events (A3, A10). The risk is the supplier's daily-bar boundaries (B7), not the exchange.
- **Weekend and the one-hour gap** match what Giorgio described: the exchange pause is 8-9 PM ET Monday to Thursday (A1, A9, A12) and the weekend gap is Friday 8 PM to Sunday 9 PM.

## Not found / not sure

- **Whether the Dec 6 launch happens on time.** Nasdaq's start needs SIP notice and a further Nasdaq filing; neither was confirmed on 12-01 in anything I read. Arca's start is also stated as depending on SIP readiness. Check again Dec 4-6.
- **Whether `feed=iex` carries any extended-hours or overnight prints.** Not stated anywhere I read.
- **What `/v2/clock` `is_open` returns overnight.** Not stated; we do not call it.
- **Whether Alpaca's daily bars include extended or overnight prints**, and how they split the day.
- **Which Alpaca plan the account is entitled to.** Not visible from the repo.
- **NYSE American, NYSE Texas and NYSE National overnight plans** beyond "hours unchanged". No source I read states one.
- **The exact Nasdaq 4:00 AM Night-to-Day handoff length** (a search snippet said 3:55 AM; no primary source read says so).
- **The CTA order (34-105779)** was cited, not read; Cboe's and 24X's own pages were snippets.
- **`useHomeLeague.ts:607` `standardWeekSessions`** was not read.
- **The exact component that swaps Buy for Claim** was not traced.

## Recommendation

Facts and impact only, as asked. Two things to check before anyone decides anything: (1) re-read the SIP and Nasdaq readiness status on Dec 4-6; (2) if the answer matters for scoring, ask Alpaca (support or docs) one question: do daily bars from `feed=iex` and `feed=sip` include extended-hours and overnight prints, and does the day boundary move on Dec 6?

## Open questions for Giorgio

1. Is "claims run at the open" meant to stay at the 9:30 ET regular open, or at whatever is the first trading of the day? This research cannot answer it; it only shows both instants exist.
2. If a price is required to be current (his rule), should buying in the added hours depend on the price supplier having a current price then, or is it a separate call?
3. Does he want me to ask Alpaca support the daily-bar question above?
