# Market-hours audit: every reader of "open", every word that says a time, and what a server change covers (2026-12-02)

Requested by the Orchestrator for workstream 1 of `docs/plans/2026-12-02-follow-the-markets-hours.md` (Planner's draft, `origin/planner/follow-market-hours` @ `8a98fff0`). Researcher; read 2026-12-02. Code on `origin/main` @ `5fac4cae` unless a row names a branch. No code, migration or prod state was touched.

**How it was read.** Two read-only subagents swept the server (`supabase/functions`, the latest live SQL definitions, `config.toml`) and the app (`apps/mobile`, with `apps/web` noted). I then re-read **31 of their cited lines myself** (every one matched) and read the walkthrough lines on PR #667 myself. Rows marked **(me)** are ones I read; unmarked rows are the subagents' reads, cited to the line, not individually re-read. "UNSURE" is carried through where they said it.

**The two kinds** (the Orchestrator's words): **SCORED DAY** = which instants a week is scored between. **TRADING WINDOW** = may a manager trade or claim now. **C** = neither (calendar upkeep, display, fixtures).

## Short answer

1. **One pair of columns does all the jobs.** `market_calendar.open_et` / `close_et` (one row per day) is read as the scored day, as the trading window, as the claims-run instant, and, by the app, as both again. Nothing in the code separates the two kinds today.
2. **The trading window is computed twice.** The server's trade gate (`decideMarketGate`, TypeScript, reads `market_calendar` rows) and the SQL function `market_session_status()` (also reads `market_calendar`) must be changed together. The app's gate reads the second one. They already differ on the close instant (`<` vs `<=`; section 5).
3. **A server-only switch can cover most of the app's *trade gate and its time words*** because the app takes `status`, `reason`, `next_open_at` and the open/close instants from `market_session_status()` and builds its words from them. It cannot cover the **words that are typed into the bundle** (section 4) or the **week and chart arithmetic that assumes Monday to Friday** (section 3), and the app has **no concept of two tiers** (claim vs buy; regular vs extended).
4. **The calendar refresher refuses anything but 9:30 and 16:00/13:00** (`refresh-market-calendar/plan.ts:86-87, 222` (me)). So the scored day cannot drift by accident; it also means the *refresher* is where an Alpaca redefinition would show up first, as a failed run, not as a silent widening.
5. **Two items the Orchestrator named are not where the brief expected.** The three `PENDING_TRADING_HOURS` lines are **not on `main`**; they are on PR #667's branch (section 4). **No claim label exists in the app yet**; the claims screens are unbuilt ("workstream 7"), so their time words can still be written right the first time.

## 1. The coupling, in one place

| Fact | Where |
|---|---|
| Table `market_calendar(session_date, open_et, close_et)`; CHECK `open_et < close_et` (so no window may cross midnight) | `supabase/migrations/20261005000002_market_calendar.sql:29-34` |
| SQL status function: `open` iff `open_at <= now <= close_at` (inclusive close) | same file, `:215` (me) |
| Edge trade gate: open iff `open_at <= now < close_at` (exclusive close) | `supabase/functions/_shared/market-hours.ts:211` (me) |
| Scored-day cut: week open = first session's open; week close = last session's close | `supabase/functions/_shared/week-window.ts:201-260` (`weekCut`) |
| App reads both the RPC and the table in one call | `apps/mobile/lib/LeagueContext.tsx:182-183` (me) |
| Refresher accepts only open `09:30` and close `16:00` or `13:00` | `refresh-market-calendar/plan.ts:86-87, 222` (me) |

*Inference:* the way to keep the scored day unchanged and widen the window with no app build is to leave `market_calendar` as it is and make `market_session_status()` (and `decideMarketGate`'s input) answer for the trading window. That has a cost: three SQL readers that must stay on the **regular** open use `market_session_status()` today (rows 5, 6, 7 below), so they would need their own regular-session function first. That is the Planner's section 2; it is listed here only because the audit shows why.

## 2. Readers, sorted

### 2a. SCORED DAY (stay on the official open and close)

| # | file:line | What it reads | Server-only change covers it? |
|---|---|---|---|
| A1 | `supabase/functions/_shared/week-window.ts:201-260` (`weekCut`; open at `:235-247`) | calendar rows → week open and close instants | YES (it must keep reading the regular pair) |
| A2 | `snapshot-week-start/index.ts:124-125, 268, 296, 301, 735`; `plan.ts:225-258` (`planWeekWindow`) | calendar + cut; trades strictly before `cut.open` become baseline holdings | YES |
| A3 | `snapshot-week-end/index.ts:96-97, 405, 482-483, 512`; `close.ts:345-370` (`planCloseWindow`) | calendar + cut; trades `<= cut.close` | YES |
| A4 | `_shared/week-price.ts:131, 160, 184-193, 434-447` | the 1Day bar open/close from `feed=iex` is "the official price"; fallback live window has no upper bound (`:192` (me)) | YES (see S5) |
| A5 | `process-week-results/index.ts:510, 655-656, 698, 833` | stored matchup window `[week_start, week_end]` | YES |
| A6 | `_shared/schedule.ts:39-40 (me), 86-104, 155-157, 179, 192-193`; `process-week-results/season-transition.ts:172-181` | fixed UTC 14:30 / 21:00 nominal windows written at draft completion and playoffs | YES (nominal; reconciled by A2) |
| A7 | crons: `process-weekly-matchups` `15 21 * * 5`, `snapshot-week-start` `35 14 * * 1,2`, `snapshot-week-end` `5 21 * * 5`, and their heals | `migrations/20261108000000_cron_explicit_timeouts.sql:97, 116, 135, 211, 230, 249` | YES |
| A8 | `migrations/20261211000000_claims.sql:215-225` (`_claims_season_end`); `20261207000000_record_trade_season_end_by_date.sql:153-161`; `record-trade/gate.ts:53-65, 72-80` | `max(matchups.week_end)`; `now > season_end` → `season_completed` | YES |
| A9 | `migrations/20261216000007_crests_more_name_reads.sql:121, 142` (`get_home_league`); `20261119000001_...sql:195` | trades and week bounds shown on Home | YES |
| A10 | app `lib/time/marketWeek.ts:70-77, 115-132` (`resolveWeekWindow`; `fridayDate` at `:121` (me)) | week start = first session's open; end = last session's close; **Monday to Friday only** | PARTLY: right while sessions stay Mon-Fri; NO if a session falls on a weekend |
| A11 | app `lib/home/buildHomeViewModel.ts:187-196, 300, 309`; `lib/home/homePhase.ts:185, 210, 222` | `started`, `ended`, `scoring` from the resolved window | YES while A10 holds |
| A12 | app `lib/weekStatus.ts:60-93, 98` (`seasonStartInstant` (me), `getSeasonPhase`, `isSeasonOver`) | first calendar open | YES |
| A13 | app `lib/game/matchupRoster.ts:126-150`; `components/game/DraftRoom.tsx:409`; `lib/game/draftComplete.ts:62-64`; `lib/game/queueRow.ts:45-50` | week sessions, final-week prices, "Prices at X's close" | YES |
| A14 | app `lib/time/marketWeek.ts:142-150` (`standardWeekSessions` (me)) | **hard-coded Mon-Fri 09:30/16:00**; **production fallback** when the calendar returns nothing: `PortfolioScreen.tsx:139` (me), `PlayerPortfolioScreen.tsx:137` (me), `StockSheetBody.tsx:216` (me) | NO (build). *Correction to the plan's note:* `useHomeLeague.ts:607` (me) is capture-only as the Planner said, but the same function has **three production uses**. |
| A15 | app `lib/chart/chartRanges.ts:123-136` (`:136` (me)); `components/sp/logic/chartAxis.ts:40, 108, 117-122, 160`; `lib/money/marketSessions.ts:75-103` | with no calendar, any weekday counts as open all day; axis hard-codes Mon..Fri; holiday table | NO |
| A16 | app `lib/money/tradeHistory.ts:44, 77-85` | trades grouped by Monday-start ET week | NO if the week model changes |

### 2b. TRADING WINDOW (move to the new window)

| # | file:line | What it reads | Server-only change covers it? |
|---|---|---|---|
| B1 | `_shared/market-hours.ts:176-237` (`decideMarketGate`, `:211` (me)); `tradeGateResponse` `:269-282` | THE server trade gate; fails closed (`calendar_unavailable`) | YES (feed it the window) |
| B2 | `record-trade/index.ts:187-198, 380-396` (`:390` (me)), `:666-674`; `commit.ts:340, 382` | reads `market_calendar` + coverage; gate runs first; re-checks on a fresh clock before writing | YES |
| B3 | `migrations/20261005000002_market_calendar.sql:160-271` (`market_session_status`; only definition) | `status`, `reason`, `session_open_at`, `session_close_at`, `next_open_at`, `next_open_et` | YES, but see section 1 |
| B4 | `20261210000001_schedule_rank_top_movers.sql:28-43` (`:41` (me)) | cron `*/5 * * * *`, posts only when status is open | YES |
| B5 | `20261211000000_claims.sql:550-572` (`claims_run_day`); `claims-run/deps.ts:61-75` (`:61` (me)); `20261211000001_schedule_claims_run.sql:23-38` | claims run fires from `session_open_at` when status is open | YES. **Must stay on the REGULAR open** (S4) |
| B6 | `20261211000000_claims.sql:606-631` (`claims_hold_active`, `:621` (me)); `record-trade/claims-hold.ts:28` | 10-minute hold after the open | YES. Regular open (S4) |
| B7 | `20261212300000_claims_order.sql:264-282` (`place_claim`; `:265` (me)); `:403-408` (`cancel_claim`, `:403` (me)); `:480-485` (`set_claim_order`) | claims allowed only while status is not open; run date = next open's date; lock at the run date's `open_et` | YES. Needs its own "claim window" (S4, S8) |
| B8 | `claims-run/plan.ts:56-58, 86-89`; `run.ts:162, 199-201`; `open-price.ts:34, 186-189` | wait and hold relative to `sessionOpenMs`; opening price from the first 1-minute bars | YES. Regular open |
| B9 | `rank-top-movers/rank.ts:37, 54-79` | needs a trade under 15 minutes old | YES (S6) |
| B10 | `_shared/alpaca-price.ts:116-171` (`fetchFillPrice`; callers `record-trade/index.ts:617`, `validate-and-record-pick/index.ts:329`, `_shared/draft-write.ts:950`, `quote/index.ts:136, 221`, `ticker-quotes/index.ts:164`) | latest trade → latest bar → midpoint → last daily close, **no age limit** on the first two | YES, **but a hazard** (S3) |
| B11 | `draft-order-notify/plan.ts:252-257, 296` (`:296` (me)) | push dropped as `superseded` unless the ET date equals the run date | YES (S9) |
| B12 | app `lib/LeagueContext.tsx:182-183, 208-209, 251` | `marketOpen = status === 'open'`; passes `market` and `marketCalendar` everywhere | YES if the row shape and `status:'open'` for every tradable instant hold |
| B13 | app `lib/money/tradeGate.ts:33-47` (me, `:40`, `:44`) | open iff `status === 'open'` and `open_at <= now < close_at`; fails closed | YES for one interval; NO for tiers |
| B14 | app `components/money/StockSheetBody.tsx:246-252, 376, 626, 678`; `PortfolioScreen.tsx:130-132`; `PlayerPortfolioScreen.tsx:264, 289-290`; `components/game/MatchupRoster.tsx:181-184`; `components/sp/logic/gameNight.ts:329-333`; `lib/money/stockSheetModel.ts:107-123, 179` | Buy, Sell, Review, chart "live" all key off one `gate.open` | YES, one boolean |
| B15 | app `lib/money/recordTradeOutcome.ts`, `reviewMachine.ts`, `refusals.ts:62-65`, `reviewPresentation.ts:60-68` | the `market_closed` refusal carries `next_open_at` and `market_reason`; `calendar_unavailable` separate | YES for the time; reason codes are fixed |
| B16 | app `lib/home/useHomeLeague.ts:92-94, 742, 771-780`; `lib/home/homePhase.ts:277-290` (`:277` (me)) | Home phase `live_open` / `live_closed` and its 30 s poll follow the server `status` only | YES |
| B17 | app `lib/stocks/topMovers.ts:99-125, 142-146`; `components/stocks/StocksScreen.tsx:148-151, 168` | movers accepted only if ranked after the last regular session's open; "today" vs a weekday word | YES |

### 2c. Neither (calendar upkeep, dead code, other)

| # | file:line | Note |
|---|---|---|
| C1 | `refresh-market-calendar/index.ts:149` (me), `plan.ts:86-87, 222` (me), `run.ts`; cron `20 10 * * *` | the only Alpaca calendar call; no `/v2/clock` call exists anywhere; refuses non-regular rows |
| C2 | `apps/mobile/lib/marketHours.ts:1-176` and `lib/weekStatus.ts:259-503` (hard-coded 9:30-16:00, holiday list, `isAfterFridayClose`) | **dead**: no importer outside tests (grep, subagent; I re-ran the `marketHours` import grep and found none). **Do not wire either in.** |
| C3 | `apps/web/src/utils/marketHours.js`, `TradeModal.jsx:24-26, 305-320`, `MarketStatusBadge.jsx`, `useRealtimePrices.js`, `utils/weekStatus.js`, `design/PhaseChip.tsx:25`, `pages/Dashboard.jsx:533` | web app is paused; all hard-coded, client-computed |
| C4 | other crons (enrich, refresh symbols, autopick sweep, notify, purges, crest sweep) | unconditional; do not read hours |
| C5 | app fixtures: `useHomeLeague.ts:244, 467-475, 486-502, 607`; `homeFixtureData.ts:95-96`; `LeagueContext.tsx:319`; `fixtureMode.ts:61-63, 117-118`; `StockSheetBody.tsx:94-106`; `useQueueMarketLine.ts:15-25`; `StocksScreen.tsx:148-150`; `design-gallery.tsx` | capture or SEAM only |

## 3. App arithmetic that assumes a Monday-to-Friday, one-window day (needs a build if it ever matters)

- `resolveWeekWindow` keeps only Monday to Friday sessions; a Sunday anchor maps to the **previous** Monday (`marketWeek.ts:74-76, 121-124`). A calendar row dated Sunday would be ignored for Week 1 start, the pre-season boundary and "Week N starts".
- `standardWeekSessions` fallback, `todaySessionOpen` weekday fallback, chart axis Mon..Fri, previous-close ladder, Monday-start trade history (A14-A16).
- "Today" is the ET calendar day against the previous daily bar (`buildHomeViewModel.ts:271-286, 431-449`; `priceReads.ts:34-70`). The "+$ today" segment hides only for `reason` in `weekend`, `holiday`, `no_coverage` (`:431` (me)): **a new reason value such as an overnight state would show as a normal trading day**. An overnight window spanning midnight splits across two "days". (Subagent inference; how the supplier dates overnight daily bars is UNSURE.)
- `getSeasonLabel` formats in the **device** time zone, not ET (`weekStatus.ts:118-120, 148-160`): a Sunday 9 PM ET open could read as Monday for some viewers. Used at `LeagueContext.tsx:242`.

## 4. Every place the app or server writes a time or the words open/close

**Server** (the server writes values; wording is built in the app; so a server change covers all but the DB comments):

| file:line | What | Reaches the user as |
|---|---|---|
| `_shared/market-hours.ts:271-280, 299-305` | `market_closed` + `market_reason` + `next_open_at`; `calendar_unavailable` (HTTP 503); preview `market: {open, reason, next_open_at}` | trade refusal and sheet; app words it (`refusals.ts:62-64`) |
| `20261005000002_market_calendar.sql:216-221, 254-259, 265-268` | `status` `open`/`closed`/`unknown`; `reason` `regular_session`/`pre_market`/`after_hours`/`weekend`/`holiday`/`no_coverage`; `session_open_at`, `session_close_at`, `next_open_at`, `next_open_et` | app RPC; Home "Resumes ..." and "Season starts ..." |
| `record-trade/claims-hold.ts:19` | `claims_processing` | buy/sell response |
| `20261212300000_claims_order.sql:266, 269, 349-350, 407, 484` | `claim_market_open`, `calendar_unavailable`, `claim_locked`, `run_date` | claim sheet and list |
| `draft-order-notify/plan.ts:262-265` (`:262` (me)) | push body "`$X at the open`" (+ "paid by selling ...") | **PUSH.** True only while claims fill at the official open (S9). Copy is Giorgio-approved verbatim. |
| `claims-run/plan.ts:97`; job-status messages | `missed_run`, ops-only text | claims outcome rows; ops only |
| schema comments ("Monday 9:30 AM ET", "Friday 4:00 PM ET", "while the market is open") | `20260116000000...:21-22`, `20260105000000...:14,34`, `20261210000000...:107-111` | nobody sees them |

**App** (SC = server-only change covers it?):

| # | file:line | Text (short) | Built from | SC |
|---|---|---|---|---|
| W1 | `lib/game/gameCopy.ts:74` (me) | `endsFriday` "Ends Fri 4:00 PM ET" | static | NO, but **no consumer** (key listed only in the board map at `:16`; I grepped non-test code) |
| W2 | `lib/home/homeCopy.ts:90-95` | `endsAtLabel` "Ends {Fri 4:00 PM} ET" (used at `app/(tabs)/index.tsx:59`) | server `weekEnd` via calendar | YES |
| W3 | `lib/home/homeCopy.ts:98` (me) | `MARKET_CLOSED_CHIP` "Market closed" | static word, shown for every non-open status | YES if the server reports `open` for the whole window |
| W4 | `lib/home/homeCopy.ts:103-108, 111-117` (`:111` (me)) | "at {Thursday}'s close"; "Resumes {Fri 9:30 AM} ET" | calendar close; `next_open_at` | YES ("Resumes" assumes an earlier open) |
| W5 | `lib/home/homeCopy.ts:121` (me) | `SCORING_MESSAGE` "Results post a few minutes after Friday's close." | **static** | **NO**; wrong in a Thursday-close holiday week even today |
| W6 | `lib/home/homeCopy.ts:150-152` (`:150` (me)) | "Scoring starts at Monday's open." (`app/(tabs)/index.tsx:275`) | **static** | **NO** |
| W7 | `lib/home/homeCopy.ts:139-147, 159-165, 222-226`; `draftComplete.ts:42-45` | "Week N starts {Mon 9:30 AM} ET"; "Season starts ..." ; falls back to "starts soon" | calendar start | YES |
| W8 | `lib/money/moneyCopy.ts:141, 144` (`:144` (me)) | "Trading opens {when}."; "Market's closed. Opens {when}." | `next_open_at` | YES for the time; words fine if the window follows the server |
| W9 | `lib/money/moneyCopy.ts:31, 33` | "Trading hours unavailable. Try again shortly."; "Trading is closed right now." | static, neutral | YES |
| W10 | `lib/money/moneyCopy.ts:9-10, 32, 114` | "Prices show Friday's close.", `marketHoliday`, `pricesShowClose` | static; no consumer found | n/a |
| W11 | `lib/money/marketOpensLabel.ts:10-20` | "{Mon} {9:30} AM ET" formatter | any instant, ET | YES (also labels trade times in history) |
| W12 | `lib/game/matchupRosterView.ts:166-170`; `lib/game/queueRow.ts:46-50` | "Ordered by {Day}'s close"; "Prices at {Wednesday}'s close." | calendar close | YES |
| W13 | `components/shell/onboarding/sampleData.ts:11`; `lib/shell/firstTimeTipPolicy.ts:13` | "Best performance by Friday's close wins."; "Your week runs Monday's open to Friday's close." | **static** | **NO**; true while the scored week stays Mon open to Fri close (the Planner's recommendation) |
| W14 | `components/sp/logic/phaseChip.ts:26`; `lib/home/yourSeason.ts:252` | "Closed"; "market closed" (VoiceOver) | static word on status | YES (same condition as W3) |
| W15 | `lib/weekStatus.ts:148-160, 229-233, 357-399, 498`; `lib/marketHours.ts:152-165` | "Starts {date}"; "Week N starts Monday"; "Market is open"; "Pre-market (opens 9:30 AM ET)"... | static; **dead** except `getSeasonLabel` | NO; dead |
| W16 | `components/sp/gn/PlayerCard.tsx:149`; `PortfolioScreen.tsx:304-308, 367`; `PlayerPortfolioScreen.tsx:226, 248`; `HoldingRow.tsx:47`; `StocksScreen.tsx:151` | "{pct} today", "Value · today", "Fri" day word | computed from status and last close | PARTLY (section 3) |
| **W17-W19** | **`apps/mobile/lib/game/walkthroughs.ts:89, 91, 93` on `origin/feat/first-visit-walkthroughs` / `origin/pr-667` @ `7abcf433`; block named `PENDING_TRADING_HOURS` at `:87`** (me) | `buy`: "While the market's open, tap + to buy."; `claim`: "After the close, + makes a claim. Claims fill at the next open, in waiver order."; `sellOpen`: "Sell any time the market's open." | **static** | **NO if shipped as is.** They are not merged; the block says it is the one place to change them. Changing them **before PR #667 merges costs nothing**; after it ships in a build, a change needs a new build. The `claim` line says "After the close" and "next open" while the Planner's section 4 makes claims possible only while the window is closed (8-9 PM, weekend, holidays): it would read wrongly the moment the window widens. |
| **W20** | claim labels | **not in the app** (grep of `apps/mobile` and of every remote branch finds none outside tests). Specified in `docs/PRODUCT_RULES.md:1646, 1681` ("MON 9:30 AM ET" over the endings; "Claimed · fills Mon 9:30 AM ET"); the "Market's closed. Opens Mon 9:30 AM ET." sample text in tests is produced by W8 from `next_open_at`. `StocksScreen.tsx:23` and `lib/stocks/watchlist.ts:234` say claims arrive in "workstream 7". | **to be built** | Build the label from the server's run instant, not a typed "Mon 9:30". |

## 5. Surprises (things that break or change silently if the window widens)

- **S1. One table, four meanings** (section 1). Editing `open_et`/`close_et` to widen trading would also move the week start/end, "Ends Fri ...", claims run time and hold, and fail the refresher.
- **S2. The refresher fails loudly, which is good.** If Alpaca ever redefined `open`/`close`, the whole batch is refused and the table stops extending; readers fail closed once coverage ends (about 90 days ahead). *(Subagent inference. I did not check Alpaca's extended-session fields again here; the 12-01 report did.)*
- **S3. The stale-price fill returns in any added hours.** `fetchFillPrice` has no age limit on the latest trade or bar (`_shared/alpaca-price.ts:20-31` header, "HELD for a Giorgio ruling"). The 2026-09-30 off-hours gate is what stopped a buy at yesterday's price. Draft picks have **no hours gate at all** (`validate-and-record-pick/index.ts:329`, `draft-write.ts:950`), so they take this price at any hour today.
- **S4. Claims assume the run is at the official 9:30 open.** `claims_run_day`, `claims_hold_active`, `place_claim`, `cancel_claim`, `set_claim_order` all key off `status = 'open'` or `open_et`. If the window opens earlier and these follow it, the run fires then, the 10-minute hold moves, and the "opening price" is read from 1-minute bars at the new open, where prints are thin. Live trading before 9:30 would let managers buy ahead of the waiver queue.
- **S5. Scoring boundary effects.** A fill before `cut.open` becomes a baseline holding priced at the **official bar open**, so it is credited from the open, not the fill (`snapshot-week-start/index.ts:735` (me)). A fill after Friday's close sits outside `[week_start, week_end]` and rolls into the next week. Whether Alpaca's 1Day bar open/close ignores extended prints is **still undocumented** (the `claims-run/open-price.ts:3-14` header says so; measured by the other script). The no-snapshot fallback has no upper time bound (`week-price.ts:192` (me)) and could take an after-hours print at 21:15Z.
- **S6. Rank-top-movers and "today's change".** The cron runs only when status is open (B4). If the window widens, `FRESH_MAX_AGE_MS` = 15 minutes and `prevDailyBar.c` ("previous session close") are untested overnight; `quote` and `ticker-quotes` take `todayOpen` from Alpaca's daily bar open.
- **S7. Fixed-UTC crons.** Scoring at 21:15Z is 17:15 ET in summer, already after the close; safe only because the scored window is bounded by `week_end`.
- **S8. "Closed means nobody can trade" is baked in.** `place_claim` allows claims only while closed; `claims_hold_active` holds only while open; after the final week's `week_end` the gate returns `season_completed` even if the exchanges are trading.
- **S9. The claim push is dropped if the run moves across ET midnight** (`draft-order-notify/plan.ts:296` (me)), and its words "at the open" are true only while claims fill at the official open.
- **S10. Time maths limits.** `open_et < close_et` forbids a window crossing midnight; `etWallClockToUtc` assumes times well away from the 1-3 AM ET DST change; the SQL status function's close is inclusive and the edge gate's is exclusive (`market-hours.ts:24-31` documents the one-instant difference).
- **S11. The app does not tick Home or Matchup on the clock.** Home follows the server `status` only (`homePhase.ts:277` (me)); the sheets re-render each second, but `LeagueContext` has no timer. The `stale` flag from `decideTradeGate` is read by no caller. A Home screen left open can keep saying "Live" past a close until a refetch; more windows a day means more transitions to miss. *(Subagent: UNSURE whether another trigger refetches on foreground.)*
- **S12. Nominal windows stay nominal.** `matchups.week_start/week_end` are written at draft completion as fixed 14:30Z/21:00Z and rewritten to the calendar cut only when that league-week has no snapshot rows (`snapshot-week-start/plan.ts:256`). A week snapshotted before any change to the scored day keeps its old window.

## What this means for Stockpile

- **App build needed regardless of the server design:** (1) the walkthrough lines (cheapest to change *before* #667 merges); (2) any claim tier or window-aware wording (claims screens are unbuilt, so build them right); (3) a trading-day test that does not depend on a fixed `reason` list; (4) `standardWeekSessions` and the weekday fallbacks, if they must ever be right outside Monday-Friday, 9:30-4:00 (only used when the calendar read is empty); (5) a refetch on window transitions.
- **Server-only can cover:** the trade gate, the "Market closed / Opens ..." words, Home's live/closed state, the refusal and the time in it, movers, the claims times, the push, once the window is data (Planner's 2b).
- **Does not need to change if the scored week stays Monday open to Friday close:** all of 2a except A14-A16, and W1, W5, W6, W13 (they stay true).

## Not found / not sure

UNSURE: how the supplier dates overnight daily bars (S5, section 3); whether any foreground trigger refetches league context (S11); which wording the claims report shows for `missed_run`. Not read: `components/sp/logic/*` beyond the cited lines. I did not trace the web app beyond a grep (paused).

## Recommendation

Hand the Planner section 4 W17-W20 and S3-S4 first: they are the items a later build cannot fix cheaply and the ones that can allow a wrong fill. Sections 2b B3, B5-B7 show the one structural step the Planner's design needs (a regular-session function for the claims code before `market_session_status()` is repurposed).

## Open questions for Giorgio

None from the audit. The decisions it touches are already the Planner's decisions 1 to 4.
