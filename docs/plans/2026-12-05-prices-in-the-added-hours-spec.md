# Prices in the added hours: build spec (workstream 3)

**Status:** DRAFT by the Planner, 2026-12-05. Not approved to build. What the app receives
(section 3) is settled by Giorgio's picks of 2026-12-03 and 2026-12-05. The numbers in
section 4 and the two stretches in section 9 are open. The claims rule in section 6 was
decided by him on 2026-12-09. No worker starts on the server work here until the numbers
are confirmed, he has seen section 9, and the build points listed in section 6 are designed.

**2026-12-18: this is now the first priority.** His words that day: "the main thing is
getting there" (PRODUCT_RULES, Trading, "Getting the app onto the 23-hour window is the
main thing"). What stands between this draft and his approval: the two live runs still
open in section 9 and the history check added there (item 4), the two numbers of section
4, and section 6 written out as a design (a draft of one exists; see the end of section 6).

**2026-12-18, about 4:07 PM Pacific: APPROVED TO BUILD.** Asked by the Orchestrator "Should
I start building the price work now, so the app can switch to the real market hours as
soon as it's done?", his words: "yes, start building the price work" (PRODUCT_RULES,
Trading, "The price work is approved to build"). This replaces "Not approved to build"
above. What it means here:

- **The runs of section 9 tune the build; they no longer hold it.** The build starts on
  the Planner's proposals: Q_AGE 60 seconds, Q_SPREAD 1% (section 4), and the `sip` daily
  bar as the official close (sections 2 and 3). Each is one constant, changed when the
  runs report.
- **Order of the work** (the Orchestrator's, agreed by the Planner): first sections 3, 4
  and 5 with the shared rule in a new file; then section 7; then section 6; last the
  migration that sets `price_ready`.
- **Section 6 waits for a discussion he asked for** the same day ("then we can have a
  discussion about when things should fail and when not"; PRODUCT_RULES, the same entry).
  It is not built before that discussion.
- **Still his, and not covered by his yes:** setting `price_ready`, putting `extended` in
  force, any supplier and any payment (section 11 is unchanged).

**The app's part may start (2026-12-07).** He ruled that build 18 includes the hours
screens that need these prices (PRODUCT_RULES, Trading: "Build 18 waits for the rest of
the hours screens (A)"). Section 3, and the refusal in section 5, are the contract the
app is built and tested against before any server sends them. The app shows the new
lines only when a reply carries the new fields; a reply without them is shown as today.
A change to section 3 or to the refusal after build 18 is submitted means another app
build, so neither changes without telling the Orchestrator first. Sections 4, 6, 7 and 9
do not change what the app receives.

**Plan:** [`2026-12-02-follow-the-markets-hours.md`](2026-12-02-follow-the-markets-hours.md),
workstream 3. **Server spec it builds on:**
[`2026-12-02-market-hours-switch-build-spec.md`](2026-12-02-market-hours-switch-build-spec.md)
(the switch, claims on instants, the scored week; all live on today's hours).

**His rulings this stands on** (`docs/PRODUCT_RULES.md`, Trading):
- 2026-12-03, prices in the added hours, **A**: a heavily traded stock shows a live price
  worked out from its buy and sell quotes and can be traded; a rarely traded stock shows
  its last real trade and waits; the week's edges are scored from real trades on every
  exchange, read after the close.
- 2026-12-05: a waiting stock says so at the price ("Last trade 12:58 PM PT", "Buying waits
  for a live price.", "{SYMBOL} has no live price right now."); a price from quotes gets no
  label; "today" is the regular day plus "since the close"; claims fill on Sunday when
  trading first opens.
- 2026-11-18: a price shown is the current one, never old, never missing.

Code facts are from `origin/main` @ `01181eb1`.

## 1. What is true today

- **Every price call is pinned to one feed.** `feed=iex` in eleven places
  (`_shared/alpaca-price.ts:37, 207`, `_shared/week-price.ts:445, 477`,
  `claims-run/open-price.ts:128`, `quote/index.ts:219`, `ticker-quotes/index.ts:162`,
  `rank-top-movers/snapshots.ts:47`, `symbols-search/index.ts:70`,
  `enrich-symbols/batch.ts:96`, `historical-bars/paginate.ts:116`). No other feed is called.
- **The buy and sell price has no age limit.** `fetchFillPrice` takes the latest trade,
  then the latest bar, then a quote midpoint, then the last daily close, whatever their age
  (`_shared/alpaca-price.ts:116-171`; header `:20-23`, "HELD for a Giorgio ruling"). It is
  safe today only because `record-trade` refuses outside 9:30 to 4:00.
- **No time reaches the app.** `quote` (single) and `ticker-quotes` return
  `{ symbol, price, source, prevClose, todayOpen, changePercent }`; `quote` (batch) returns
  `{ prices }` only. No mobile caller reads `source`.
- **The switch is already guarded.** `trading_schedules.price_ready` is false for
  `extended`, and the in-force row cannot point at a schedule that is not ready
  (`20261218000000_trading_schedule_switch.sql:85-114`). This workstream ends with the
  migration that turns it on.

## 2. What the measuring runs found (free plan, ten stocks, five runs)

Five runs of `check-overnight-price-age.mjs`, all by him, all five feeds. The outputs are
kept outside the repo in `local/` (they hold no key): `price-age-1202-run1-1612ET.txt`,
`price-age-1202-run2-2035ET.txt`, `price-age-1203-run3-0124ET.txt` (all before the
exchanges' start of 2026-12-06) `price-age-1207-early.txt` (Mon 2026-12-07 7:39 AM
Eastern, the first morning after it) and `price-age-1207-afternoon.txt` (the same day,
5:02 PM Eastern). An earlier version of this section said the first
run's output was not kept; it was, in the Orchestrator's chat.

| Stretch (Eastern) | Measured at | Live source found | Not live |
|---|---|---|---|
| 9:30 AM to 4:00 PM | | `iex`, as today | |
| 4:00 to 8:00 PM | 4:12 PM (12-02), 5:02 PM (12-07) | **none.** At 4:12 PM `iex` trades were 3 to 13 minutes old, fading | `iex` quotes never move after 4:00:00 PM: 12 minutes old at 4:12 PM, 63 minutes old at 5:02 PM, 6% to 10% apart or one-sided. At 5:02 PM `iex` trades were 3 to 63 minutes old (one stock of six under 30 minutes). `overnight`: still its 4:00 AM quote, 13 hours old. `delayed_sip`: trading, 15 minutes late. |
| 8:00 PM to 4:00 AM | 8:35 PM, 1:24 AM (12-02, 12-03) | `overnight` quotes for the six heavy stocks: under a minute old, 0.01% to 0.31% apart | `overnight` quotes for the thin four: 30 minutes to hours old, 30% or more apart; no overnight trade at all for two of them |
| 4:00 to 9:30 AM | 7:39 AM (12-07) | **none** | `iex`: nothing since Friday's close. `overnight`: its last quote and trade are 4:00 AM, 3.7 hours old. `delayed_sip`: trading, exactly 15 minutes late. **From 8:00 AM: not measured.** |

`sip` and `boats` (live, every exchange) answer 403 on every run, 12-07 included: they are
the paid plan, and the exchanges' start did not change that.

**What 12-07 showed.** At 7:39 AM Eastern no free feed had a live price for any of the ten
stocks. The market was trading: `delayed_sip` had trades and quotes a cent or two apart for
all six heavy stocks, 15 minutes late. And it had moved: the `overnight` feed's last TSLA
quote, at 4:00 AM, was 407.12 x 419.67; the `delayed_sip` trade of 7:25 AM was 377.00. So a
price carried from the last feed that answered would have been about 9% wrong, and looked
like a price. This is why the state is decided from the quote's own age and never from the
clock or from which feed last answered (section 4).

**What this means, told to him on 2026-12-07:** on the free plan, by his pick A, every
stock is "waiting" from 4:00 AM Eastern until `iex` wakes (not measured; it was silent at
7:39 AM), shown with its last trade and its time and not tradable. The same holds from the
4:00 PM close to 8:00 PM Eastern: the run of 5:02 PM found no live quote on any free feed,
and `iex` quotes stop at 4:00:00 PM, so the gap starts at the close, not at 4:45 PM as an
earlier version of this section guessed. The added hours that do have a live price on the
free plan are 8:00 PM to 4:00 AM Eastern, for heavily traded stocks only. Whether that is
enough to make the switch, or whether it waits for the full-market feed, is his to decide.
It is part of choosing the day of the switch and is asked with it, not before.

**The daily bar.** Two things were looked at, and they are different bars.

*What scoring and claims read: the `iex` daily bar.* His run of
`check-claims-open-price.mjs` on Tue 2026-12-08 (10:04 to 10:06 London; ten large stocks,
`iex`, three dates each; outputs in `local/daily-bar-1207-open.txt` and
`local/daily-bar-1207-close.txt`):
- **Open** (11-18, 12-04, 12-07): 30 of 30 daily opens equal the open of the 9:30 AM bar.
  One (GOOGL, 11-18) is ambiguous, an earlier bar having the same price. On 12-07, the
  first day after the exchanges' start, all ten are the regular open and none is ambiguous.
- **Close** (11-17, 12-04, 12-07): 29 of 30 daily closes equal the close of the last
  regular bar. The strong test is NVDA on 11-17, which moved after hours on earnings: its
  daily close is 155.49, the last regular bar, while its last after-hours trade was 158.30.
  The after-hours move was not picked up.
- **The one exception:** KO on 11-17, daily close 98.80, last regular bar 98.81, and 98.80
  is a trade stamped in the 4:00 PM minute. One cent. The Orchestrator's reading, not
  proven: a closing trade that landed just after 4:00:00 PM. AAPL and GOOGL on 12-04 also
  had trades in that minute and their daily closes did not take them. The script's own
  verdict line reads "took an AFTER-HOURS print" because of KO alone; it is not to be
  quoted without this.
- **MSFT on 12-07**, which the 5:02 PM price-age run had raised (its `iex` daily close,
  458.79, was also the price of a 4:32 PM trade): the 3:59 PM bar closed at 458.79 too. The
  daily close is the regular close; the later trade was at the same price. Marked
  ambiguous by the script, and no longer a question.
- **So:** nothing changes before the scoring of Fri 2026-12-11. Limits: one session since
  the exchanges' start, ten large stocks, `iex` only.

*A candidate for the official close: the `delayed_sip` daily bar.* From the 5:02 PM run
(one day, six stocks; a pointer, not a proof): an hour after the close it closed at a
price its own later trades had left (AAPL: bar 349.46, trades at 4:47 PM 349.05), so it
was not following after-hours prints. `iex`'s daily bar closed 1 to 22 cents from it: the
two are different markets' last prints, `iex` one small exchange and `delayed_sip` every
exchange. For `closes` (section 3) `delayed_sip`'s daily bar is the candidate: free, every
exchange, and its 15 minutes do not matter for a close. The check above says nothing
about which source should supply the official close on the longer hours; that is decided
here, with the server work, and is still open.

**What the runs of 2026-12-18 found (the history endpoints, and the regular open).** Three
read-only runs by him that day, with the Orchestrator's scripts
(`local/check-ix-open-feeds.mjs`, `local/check-sip-delay.mjs`; his saved key, typed at
hidden prompts). The figures below are the Orchestrator's relay of his output. The Planner
read both scripts and one line of the output in the Orchestrator's transcript, not the
output itself.

- **On the history endpoints the all-exchange feed is named `sip`.** `/stocks/bars` and
  `/stocks/trades` refuse `feed=delayed_sip` (400, "invalid feed: delayed_sip"). That name
  belongs to the latest-price endpoints only, which is where the runs above used it. So
  wherever this spec reads history from `delayed_sip`, the request is `feed=sip` for data
  at least 15 minutes old.
- **The free key reads `sip` history once it is exactly 15 minutes old** (AAPL and SPY,
  12:43 PM Eastern, bars and trades alike). An `end` 15, 16 or 20 minutes back works and
  the newest bar or trade is that old. An `end` 14 minutes back, 5 minutes back or now
  answers 403, "subscription does not permit querying recent SIP data". With no `end` the
  request is not refused: the reply is quietly cut off 15 minutes back. A reader must
  treat that 403 as "not yet", never as a failed read.
- **The one-exchange data can miss a stock that is trading, inside the regular hours.** IX,
  9:30 to 10:00 AM Eastern: on `iex` no one-minute bar, 5 trades, the first at 9:43:31 at
  32.63, and the first two-sided quote within 2% at 9:39:36. On `sip`, 15 bars, the first
  at 9:30 with open 32.55, and 185 trades from 9:30:01. His claim on IX had ended as
  `no_price` at 9:33 that morning.
- **The two disagree for a busy stock as well.** TCOM's first bar that morning opened at
  42.24 on `iex` (the price his claim filled at) and at 42.36 on `sip`.
- **Not read yet:** `boats` history, and `sip` history for the night (section 9, item 4).

## 3. What the app receives (settled)

One rule for every price the app shows or fills at: **the state comes from the data, never
from the clock.** The server looks for a live price; if there is none, the stock is
waiting. A stretch with no live feed therefore shows as waiting stocks, not as wrong
prices.

`quote` (single) and `ticker-quotes` add four fields; nothing is removed or renamed:

| Field | Meaning |
|---|---|
| `state` | `live_trade`, `from_quotes` or `waiting`. Always present. Never inferred from a missing price. |
| `as_of` | ISO instant of the trade or quote the price came from. Always present when `price` is. |
| `closes` | The two most recent official daily closes, newest first, each `{ date, close }`, picked by date from daily bars, never from the supplier's "previous daily bar". Fewer than two only when the stock has fewer. |
| `tradable` | `true` for `live_trade` and `from_quotes`, `false` for `waiting`. The app greys the button on this; the server still decides at the tap. |

`quote` (batch) adds `states: { SYM: state }` and `as_of: { SYM: iso }` beside `prices`.

**DECIDED 2026-12-10 (proposed by the Orchestrator's worker on 2026-12-09; Giorgio: "yes"): `quote` (batch) also adds
`closes: { SYM: [{ date, close }, ...] }`**, the same two-newest-first official closes the single `quote` returns, by the same
rule (picked by date from daily bars, never the supplier's "previous daily bar"). Why: the paragraph below says Home works
"today" and "since the close" out from `closes` and `price`, but the batch read, which is the one Home makes, would not carry
`closes`. Home today prices both closes from `historical-bars`, which stays on `iex` (section 8): a different source from the
one the `closes` above are meant to come from. So on the longer hours "today" could be priced at one market's last regular print
and the live price (`delayed_sip` or the quotes) measured against it from another, and the two would not agree to the cent.
Reading `closes` from the batch puts one source behind both ends. Cost: the batch reply grows by two numbers a symbol, and the
server reads the daily bars it already reads for the single `quote`. Without it, Home keeps using `historical-bars` for the
closes, which is what it does now; nothing breaks, only the source differs.

**The question Giorgio decides, in one sentence:** *"On the longer hours, should Home's 'today' and 'since the close' be worked
out from the same official close the stock sheet shows (the batch `quote` carries it), or from the chart's price history, which
is one small exchange's close and can differ by a few cents?"* It rides on the open question of section 2, which feed's daily
bar is the official close (`delayed_sip` is the candidate). **It is a contract change, and section 3 is the contract the app's
build 18 is built to: if he says yes, it must be in the app before build 18 is submitted, or it means another build.**

**His answer (2026-12-10, the Planner's chat; PRODUCT_RULES, Trading, holds his word):** asked "on the longer hours, should
Home's "today" and "since the close" figures use the same official closing price the stock sheet uses?", he said "yes". So:

- The batch `closes` above is part of this contract. Build 18's app reads it: when a batch reply carries `closes` for a
  symbol, Home works "today" and "since the close" out from them; when it does not (every server before the server work
  ships), Home does as it does today. A reply that carries `closes` for some symbols and not others is handled a symbol at a
  time, never by whether any symbol has them.
- `historical-bars` stays the chart's source and is no longer where Home's two figures get their closes once `closes` is sent.
- Still open, and unchanged by this: which feed's daily bar is the official close (section 2; `delayed_sip` is the candidate).
  Whichever it is, the single and the batch `quote` read it by the same rule, so the two screens cannot differ.

- `waiting` always carries a price (the last real trade) and its time. A stock with no
  trade at all inside the look-back answers `no_price` as today.
- With `regular` in force every stock answers `state: 'live_trade'` and the same `price`,
  `prevClose`, `todayOpen` and `changePercent` as today. `as_of` and `closes` are new but
  change nothing a manager sees until build 18 reads them.
- "today" and "since the close" (his pick B) are worked out in the app from `closes` and
  `price`, under the trading day `trading_window_status` gives. `prevClose` and
  `changePercent` stay for builds already out.
- **A `waiting` stock's `price` is its last real trade and can be hours old.** The app never counts it in "since the close":
  it names the stock as unpriced, as it does a stock with no price at all (Home does this from the batch `states`, built
  2026-12-09). "today" is fixed at the official close and does not read `price`, so a waiting stock's day figure stays.

## 4. How the state is decided

`trading_window_status` says whether the window is open and which trading day it is. The
day's regular hours are that day's `open_et` and `close_et` in `market_calendar`.

- **Inside the regular hours, or with `regular` in force:** today's method, unchanged,
  `state: 'live_trade'`. The age limit there stays held for his ruling; it is not decided
  here.
- **Window open, outside the regular hours:**
  1. Ask for the latest two-sided quote, `overnight` first, then `iex`. It is a live price
     when both sides have size, it is not crossed, it is no older than **Q_AGE**, and the
     gap between the two sides is no more than **Q_SPREAD** of the midpoint. Then
     `state: 'from_quotes'`, `price` the midpoint, `as_of` the quote's time.
  2. Otherwise `state: 'waiting'`: the newest real trade across `overnight`, `delayed_sip`
     and `iex`, then the last daily close, with its time.
- **Q_AGE and Q_SPREAD are not set.** Proposal: 60 seconds and 1%. What the four runs give
  (section 2): in the overnight session the six heavy stocks' `overnight` quotes were 0 to
  37 seconds old and 0.01% to 0.31% apart (twelve readings, two runs); the thin stocks
  (three; NATH is delisted) were 31 minutes to over 5 hours old and 30% to 37% apart. In
  the other added hours measured (4:12 PM and 7:39 AM) every quote on a free feed was at
  least 12 minutes old. So 60 seconds and 1% pass every heavy reading
  with room and refuse every other reading taken; nothing measured sits near either line.
  The scoring code's existing limit is 2% (`MAX_MID_SPREAD_FRACTION`,
  `_shared/week-price.ts:73`). One thing the 12-07 run adds: a feed's LAST quote of its
  session is wide (at 4:00 AM, SPY 11% apart, TSLA 3%, MSFT 2.3%) and then stays as the
  latest quote for hours. The age test refuses it; the gap test alone would not have
  refused AAPL's (0.5%). Both tests are needed, and the age test is the one that cannot be
  dropped. The numbers are never shown on screen.
- **Q_MIN_SIZE: a size floor, added 2026-12-18 and DROPPED 2026-12-28 (below). There is
  none.** As added, from the review of the first build (the Orchestrator's reading, agreed
  by the Planner): "Both sides have size" above became a floor, each side of the quote
  to show at least Q_MIN_SIZE; a quote under it was not a live price, the next source was
  tried, then `waiting`. Why: on a thin book at
  night one person can post a one-share bid and ask and so set the midpoint. No "midpoint
  near the last trade" test is added, because a real move after news would trip it.
  The build started at 100 shares as a guess, to be set from a run that prints sizes.
  - **DROPPED 2026-12-28, by Giorgio: there is no size floor.** Asked by the Orchestrator
    "Do you want me to drop the $1,000 check and accept that small risk?", his words:
    "yes, drop the $1,000 check" (PRODUCT_RULES, Trading, "A night price needs a real
    offer on both sides"). The rule is step 1 above, as first written: both sides have a
    price and a size above zero, not crossed, no older than Q_AGE, no further apart than
    Q_SPREAD. `quoteDeepEnough`, its constant and the `thin` verdict go; the `one_sided`
    test (a side with no size is no quote) stays.
  - **The risk he accepted,** as it was put to him: on a rarely traded stock at night,
    someone with a real brokerage account could set our price by offering to buy and sell
    a single share. That is the review's finding F2. It is now a known, accepted risk and
    not an open finding. His reason, in his words: "this is all simulated and not real
    money".
  - **How it got here, the same evening.** His run (Mon 2026-12-28, 9:00 to 9:05 PM
    Eastern; 20 stocks on the `overnight` feed every 10 seconds, each reading judged by
    the app's own `judgeQuote`; 36 requests, none refused, every quote carried sizes)
    showed the 100-share guess was wrong: of 600 readings, 269 were live and 401 were
    good apart from size, and the 132 refused for size alone were AAPL, TSLA, AMZN and
    AMD in all 30 readings each, and by the totals MSFT 9 and SPY 3. Their typical
    smaller side was 45 to 71 shares, worth $13,000 to $24,000. The Planner then set the
    floor at $1,000 on each side (commit `3636dab8`, about 6:14 PM Pacific). He read
    that, asked why the app checks who is buying and selling at all, and dropped it at
    about 6:39 PM Pacific.
  - **What the run says about dropping it.** The size test at $1,000 refused none of the
    401 readings that passed the age and gap tests. The two junk quotes in the run were
    refused by the gap test (UTMD 120%, PLPC 113%, with 1 to 45 shares). No stock under
    $10 was measured.
  - **If a floor is ever wanted again,** two things were learned. Use dollars on each
    side, not shares: 40 shares is one round lot above $250 and a $200 quote at $5. And
    do not read a round lot from today's price: the exchanges set a stock's lot twice a
    year from its average close in March and in September (Rule 600(b)(93), in force
    since 2025-11-03), so a stock that has since crossed $250 would be asked for the
    wrong lot.
  - **Q_AGE and Q_SPREAD: no change** (the Orchestrator's proposal, agreed; they are not
    touched by his answer, which was told to him as keeping both). The same run is the
    first to show readings near both lines: RIVN's gap was 1.75% (never live), WMT's
    about 1% (live in 13 of 30), and F and KO were often older than 60 seconds (live in 8
    and 21 of 30). So "nothing measured sits near either line", above, was true of the
    first four runs only. Five minutes at the very start of a session, when quotes are at
    their widest, is not enough to move either number. No further run is asked for: if
    stocks are seen waiting at night after the switch for their gap or their age, they
    are measured then.
- A failed request is never an answer: a quote request that fails is `waiting` only if the
  trade request succeeded; if both fail the reply is the existing error, not a price.

## 5. Buying and selling

`record-trade` (`index.ts:584`) uses the same function as section 4 for both a buy and a
sale, after the market gate as now.

- `from_quotes` or `live_trade`: fills at that price, rounded to cents as now.
  `price_source` carries the state's source.
- `waiting`: `{ ok: false, reason: 'no_live_price', symbol, last_trade_at }`, HTTP 200, the
  shape of the other game refusals. The app's line: "{SYMBOL} has no live price right now."
- This is the age limit the plan asks for (section 3 of the plan, "In code, not only in
  prose"): with `extended` in force a fill outside the regular hours can only happen on a
  quote that passed Q_AGE.
- Preview returns the state too, and never fills.
- **The fill is at the price read again right before the write** (stated outright
  2026-12-18, from the review of the first build). The first read can be up to Q_AGE old
  by the time the manager confirms. A retry reads again too.
- Draft picks (`validate-and-record-pick/index.ts:329`, `_shared/draft-write.ts:931, 950`)
  have no hours gate today and take any price. A draft outside the regular hours with
  `extended` in force uses each stock's price under this rule, a waiting stock at its last
  trade. A draft does not wait for a live price: nothing is bought from another manager and
  every manager drafts at the same moment. **This is the Planner's reading; say so if not.**

## 6. Claims at an opening outside the regular hours (DECIDED 2026-12-09)

Today a claim is priced at the open from the first one-minute bar on `iex`, with a short
fall-back, and fails as `no_price` after the hold (`claims-run/open-price.ts`,
`claims-run/plan.ts:86-89, 292-296`). At Sunday 9:00 PM `iex` has nothing, so every claim
would fail. That cannot ship.

**His rule** (PRODUCT_RULES, Trading; typed in the Planner's chat, 2026-12-09):

- "If the market opens at 6 p.m., that is when all claims should be processed ... There
  should be the live price right as it opens, and then the claim should be processed. It
  should be that simple."
- Asked what happens to a claim whose stock has no real price yet, and shown the rule
  "Claims are processed the moment the market opens. A claim whose stock has no real
  price yet is retried every minute, and fills the minute a price appears ... never later
  than the Monday 6:30 AM open" (Pacific): "yes that's the rule".

So:

- A claim runs when trading opens. A stock with a live price (section 4) is priced from
  it, the same price a buy at that moment would get.
- A claim buys one stock and may sell another, so it needs a live price for each. A claim
  where either is waiting **stays pending and keeps its place in the waiver order**. It is
  tried again every minute and runs at the first minute both have a live price.
- The latest is the next regular open (9:30 AM Eastern). There it is treated as every
  claim at a regular open is today (the hold, the fall-back, then today's ending).
  **Changed 2026-12-18:** at the regular open the claim keeps waiting too ("yes, the claim
  should keep waiting"). With no price all day it stays pending and is tried at the next
  morning's open ("stay pending and try again at the next morning's open. but we cannot
  have a stock go priceless for a whole day"), and carrying it over is the last resort
  ("that reading is right"). All three are in PRODUCT_RULES, the same entry. "Today's
  ending" was the Planner's sentence, never put to him.
- Not picked: failing the claim at the opening; filling it at the last real trade.
- No manager is told anything while it waits. Its row keeps one grey line (his ruling of
  the same day against stacked grey lines): "Selling KO · fills by Mon 6:30 AM PT", the
  row he was shown and called good. New word, shown to him on that row: "by".
- 2026-12-18: a waiting row never reads "Once it has a price" (his words: "never the once
  it has a price. That's confusing."). What a row waiting at a regular open does read is
  not picked.

**What this changes in the build, and must be designed before a worker starts** (the
Planner's list; none of it is a question for him):

1. **A league can no longer be "run" once a day.** Today `claims_runs` holds one row per
   league and trading day, and a league with a row is never run again that day. With a
   waiting claim, the league's other claims run at the opening and that one runs later
   the same day. The run needs a per-claim notion of done, or a second kind of pass that
   takes only the waiting claims.
2. **The order is the order at the opening.** A claim that waits does not lose its turn
   to a claim placed later, and two managers waiting on the same stock are settled in
   that order when the price arrives. The weekly reset of the order must not land in
   between; if it can, say which order wins before building.
3. **Nobody buys the stock ahead of the claim.** While a stock has no live price nobody
   can buy it anyway (section 5 refuses). At the first live price the waiting claims go
   first: `record-trade` refuses a live buy of a stock that has a waiting claim in that
   league until that claim has run. The refusal uses words that exist (the hold's).
4. **A manager's other claims.** A later claim of the same manager that depends on the
   waiting one (the same sale, the slot it would free, the budget) waits with it rather
   than running out of turn.
5. **Cancel.** A waiting claim is past its opening, so it is locked, as the row shows (no
   Cancel). If that should change, it is a question for him, with a drawing.
6. **The check that the run happened** (`docs/plans/2026-12-09-claims-run-check-and-move-build-note.md`)
   must not count a league as late when all it still holds is waiting claims.
7. **The week's last day.** A claim still waiting when the window closes on Friday moves
   to the next opening, as an unrun claim does.

**2026-12-18: a draft design for these points exists.** It was written for the regular
open by the Orchestrator's plan author and read by the Planner:
`docs/plans/2026-12-18-claims-wait-at-regular-open-plan.md` on the local branch
`plan/claims-wait-at-regular-open` @ `4eebdeac` (not pushed, not approved, and paused by
his words of the same day). It is the starting point when this section is built. Where it
differs from the list above, it is the later reading:

- **Point 2 holds on the day itself.** A claim carried to the next trading day is an
  ordinary pending claim there: the waiver order at that run decides, and no claim goes
  first for having waited. The Planner's reading of "try again at the next morning's
  open"; his to overrule.
- **Point 3's refusal is `no_live_price`** ("{SYMBOL} has no live price right now."), not
  the hold's sentence. The hold's sentence on one stock, for hours, would tell a member
  which stock is claimed. The exception to "claims are blind" that he was told of on
  2026-11-23 covers at most 10 minutes and "not which stock".
- **Point 5 holds on the day itself.** After a carry the claim can be cancelled and
  reordered like any pending claim, while trading is closed.
- **A claim waiting only for the price of the stock it sells** keeps a manager behind it
  in the waiver order, who claimed the same stock, waiting too. The Planner's reading of
  his 2026-11-23 words on waiver priority.
- **At a regular open,** a claim the one-exchange data cannot price is priced from the
  all-exchange opening print, readable 15 minutes late (section 2, the 2026-12-18 runs),
  because his 2026-11-23 words are "at that opening price". Whether EVERY claim at a
  regular open should use that print was asked on 2026-12-18 and withdrawn when the work
  was paused. It is asked again when this is built.

## 7. The week's first and last price

His ruling: the edges are scored from real trades on every exchange, read after the close.
With `regular` in force nothing here changes (`_shared/week-price.ts` step 1, the daily
bar).

With any other schedule, step 1 becomes:
- **Week start:** the first real trade at or after the window's opening instant.
- **Week end:** the last real trade at or before the window's closing instant.
- Both are read at least 20 minutes after the instant, from history that covers those
  hours (`boats` history for 8:00 PM to 4:00 AM, `sip` history for 4:00 AM to 8:00 PM).
  `sip` history is readable exactly 15 minutes late on the free plan (measured
  2026-12-18, section 2), which no longer matters by then. `boats` history has not been
  read yet, and neither has `sip` history for the night (section 9, item 4).
- A stock with no trade yet at the week start (a rarely traded stock on Sunday night)
  takes its first trade when it comes, through the existing reprice path
  (`snapshot-week-start/reprice.ts`), at the latest the 9:30 open. A stock with no trade at
  all by then falls to the existing previous-close step.
- The per-participant completeness gates do not change. A week is never scored with a
  missing edge; it waits and heals as now.

The worker reports first what the 20-minute read costs the 21:15Z Friday job, whose time
of day is set by `regular`.

**Added 2026-12-18, from the first build of this section** (the worker's findings, relayed
by the Orchestrator; the readings are the Planner's, none is a question for him):

- **Which trades count.** A trade counts when its price is a market price at its own
  time. The test is the supplier's own rule for which trades set the open and close of a
  one-minute bar, so an edge is the price a chart of that minute shows and the price a
  claim fills at (`claims-run/open-price.ts` reads bars). No list of our own is written.
  **Not to be used as the test: "sets the official open or close".** Every trade in the
  added hours is marked as outside the official last sale (the Researcher's report, A7),
  so that test would leave no trade at either edge of the longer week and undo his
  ruling that the scored week is the trading hours.
- **The week end has no previous-close step.** A stock with no trade in the whole week
  stays unpriced, as under `regular` today.
- **The week-start deadline** is the regular open plus 10 minutes; after it the stock
  falls to the existing previous-close step. "At the latest the 9:30 open" above means
  this.
- **The jobs' times of day must move before `price_ready`.** Under `extended` the three
  window jobs fire 5 minutes after an opening or a close, inside the 20-minute wait, and
  are refused. In winter the week's end would then be written by Monday's heal and the
  week scored a week late. The fix is its own migration and pull request, before the one
  that sets `price_ready`. It must leave every firing that `regular` relies on in place.
- **Also before `price_ready`:** the scorer's fall-back for a manager with no snapshot
  rows (`process-week-results`) still reads the one-exchange latest price. Under
  `extended` it is either shown to be unreachable or moved to the rule above.
  **Built 2026-12-18 (the Orchestrator's account; not verified by the Planner):** off
  `regular` a manager with no snapshot rows is refused as unscoreable, the matchup stays
  pending, and that price is not fetched. One change reaches `regular` too, accepted by
  the Planner: when the schedule in force cannot be read, the same manager is refused, not
  scored, because the code cannot know which rule applies. The refusal must stay
  recoverable (the next run with a working read scores the matchup) and the run must end
  `failed` with a message that names the schedule read.
  **Since 2026-12-31: the fall-back is gone under every schedule** (on main as pull
  request 829, `81924ca5`; not deployed, the Orchestrator's account). Read by the Planner
  on main: there is no `fallback` scorer any more
  (`process-week-results/scoring-eligibility.ts`), a manager with no snapshot rows who
  held anything is unscoreable in any week on any schedule, and the scoring job reads no
  price from the supplier. The rule and why: PRODUCT_RULES, Trading, "A game is never
  scored from the draft price; it waits".
  **Since 2027-01-01: live.** `snapshot-week-start`, `snapshot-week-end` and
  `process-week-results` were deployed from main `080d8cbd` at about 4:48 PM Pacific,
  and the live files match main (the Orchestrator's account). That covers this
  change, the older close and the run limit of pull request 828 below. No real run
  that does work has used the new code yet.
- **Also before `price_ready`: the edge reads must fit one run** (found in review of the
  week-edges pull request, 2026-12-20; relayed by the Orchestrator, not verified by the
  Planner). An edge is read with one supplier request per stock, where the daily path
  reads 100 stocks per request. A large first run could pass the plan's 200 requests a
  minute or the job's 180-second limit. As built this is recoverable: a refused request
  is a failed read for that stock, the league writes nothing, and a later firing heals
  it. The condition on any fix: **a run that cannot finish must still leave less to do
  for the next one.** A cap on requests per run, with nothing kept between runs, would
  read the same first stocks every time and never reach the rest.
  **Built 2026-12-21 (the Orchestrator's account; not verified by the Planner):** one
  request reads many stocks' one-minute bars for the 60 minutes at the edge; a single
  read is kept only for a stock with no bar there; a cap of 120 requests a run is checked
  between leagues, so a league that starts always finishes and the next firing skips it.
  The Planner's conditions on it:
  - A stock gets the same price whether the many-stock read or the single read priced
    it. Otherwise a week's score depends on which path ran.
  - A run stops starting leagues before the platform would cut it off, so it always
    writes its own ending status.
    - **Since 2026-12-30: this holds under every schedule, `regular` too** (on main
      as pull request 828, `eaf8f464`; not deployed, the Orchestrator's account). As
      first built the limit and the rotation of the league order applied only off
      `regular`. The league simulator's rule J1 found why that was not enough: on
      today's hours each league also waits for its own price request, so with a
      supplier that hangs the week-start and week-end jobs were stopped by the platform
      with no ending status and no retry (in the simulator: 16 leagues at the close,
      scores 3.5 hours late; not seen in production). Read by the Planner on main:
      `snapshot-week-start` and `snapshot-week-end` start no new league once a run is
      90 seconds old, under any schedule (`EDGE_RUN_START_BY_MS`,
      `edgeRunMayStartLeague`); a league left out is reported as `run_time_budget`
      and the next firing starts from another league. `process-week-results` had its
      own 90-second rule for one day, for the latest price the first-week stand-in
      read; pull request 829 (`81924ca5`, 2026-12-31) removed that read and the rule
      with it, and the scoring job now asks the supplier for nothing.
    - **Since 2027-01-01: live under `regular`** (deployed with pull request 829;
      see the fall-back passage above). Not yet met by a real run: production has
      three leagues, far below what one run can start in 90 seconds.
  - A run says when it stopped at the cap and when it distrusted a many-stock reply.
  - **Known limit, to settle before there are many leagues:** a league left unread at
    the week's end is scored late. The run's report names how many were left.
    **How late, as rebuilt 2026-12-21 (the Orchestrator's account):** the same night. A
    run that stops at the cap ends `retrying` and fires again 5 minutes later, up to
    three attempts, and the scoring job at :25 of that hour scores what those close. The
    cap is reached past about 120 leagues a firing when holdings trade every minute,
    about 40 when each league holds two quiet stocks, about 11 with ten. Each firing
    starts at a different league, so one league that always fails cannot hold back the
    rest. Both paths read one-minute bars, so the two prices cannot differ.
  - The real shape of the many-stock reply is unmeasured; one line in a measuring run
    before `price_ready` checks it.
- **Also before `price_ready`: a stock that has not traded yet holds back only itself,
  and waiting is not failing** (found by the league simulator, 2026-12-21; the
  run is the Orchestrator's account, the code was read by the Planner on main `030db5fe`;
  the readings are the Planner's, none is a question for him). As built, one holding with
  no trade yet stops every row for its league (`buildPricedRows` is all-or-nothing over
  every manager being written), the run asks for two retries five minutes apart, and the
  third attempt ends `failed` with a server error. The run after Monday's 9:30 open
  writes the league and the week scores correctly, so no score is wrong. Two things are
  wrong, and both change:
  - **Each stock's starting price is written when it arrives** (ruled twice on
    2026-12-21; this is the second ruling and it stands). A waiting stock holds back only
    itself: its manager's other stocks are written in that run. The reason is his ruling
    of 2026-11-19 on the live Matchup (`docs/PRODUCT_RULES.md`, "On Matchup, an unpriced
    stock shows a dash on its row, and the team's total is the total without that
    stock"; his words, "yes, i want the running total to not be zero if there is an issue
    with one stock"). The app reads starting prices only from these rows, so a manager
    with no rows shows a $0.00 week, which those words rule out.
    **First ruled, and withdrawn:** each manager written whole or not at all, so that no
    gate had to change. It was built that way (below). The Planner had not read the
    2026-11-19 ruling when choosing it.
    **What writing per stock requires.** The gates on main count a manager with one row
    as whole (`plan.ts` `classifyCoverage`: one row is "covered";
    `scoring-eligibility.ts` `decideUserScorer` and `userWeekEndPricesComplete`:
    `length > 0`). So completeness is counted per stock, against what the manager held at
    the week's open, in all three places: the week-start heal (so a waiting stock is
    still written later), the week's close, and the scorer. No manager is scored and no
    week is closed while one of their stocks at the open has no starting price, and that
    refusal clears by itself once the price is written. Without this a manager is scored
    on part of a portfolio (the mid-week purchases defect in the repo notes). Under
    `regular` every result stays what it is today.
  - **A run that is only waiting ends as a finished run that says what waits.** Before
    the deadline (the regular open plus 10 minutes) a stock with no trade has no
    week-start price by the rule above, so nothing was missed. Such a run asks for no
    retry, does not end `failed` and does not answer with a server error. Its status
    message names how many managers and leagues wait, and until when. `retrying` is not
    used for it: that status means a retry is scheduled (`_shared/job-status.ts`). A
    failed read is not waiting (`edge_fetch_failed` against `no_trade_yet`): it keeps
    today's retries and today's `failed`. Waiting ends when its reason does. The read runs
    20 minutes behind, so a stock can still be `no_trade_yet` until 20 minutes after the
    deadline (10:00 AM in New York); the status message gives both times. A league still
    incomplete once nothing is waiting fails as now. A week whose deadline cannot be
    worked out (the opening day missing from the calendar) is failing, not waiting, so no
    run waits without an end.
  - Conditions. The later run prices a waiting holding from its first trade in history,
    never from the price at the time of that run. A heal never rebuilds a row that
    already exists. A league reads as complete only when every holder is written (there
    is no stored marker for this; the Planner's first wording named one that an earlier
    fix had removed). The worker greps for every read of `week_snapshots` that asks "does
    this league have a row" or "does this manager have a row" (the app's live matchup
    card and `get_home_league` included) and reports each. Planted breaks a test must
    catch: the league-wide hold put back; waiting reported as `failed`; a manager with
    one stock still waiting scored; a manager with one stock still waiting never healed;
    a week closed with a starting price missing.
  - **Built 2026-12-21 to the first ruling (the Orchestrator's account; not verified by
    the Planner):** each manager written whole, and the waiting half as above with three
    corrections folded into this text (no marker; waiting lasts until the read catches
    up; no deadline means failing). The waiting half stands. The writing half is redone
    per stock before `price_ready`.
  - **Rebuilt per stock, 2026-12-21 (the Orchestrator's account; not verified by the
    Planner):** the week-start heal counts each stock a manager held at the open; the
    scorer refuses a manager with a starting price missing (and refuses when it cannot
    work out what they held); the week's close already counted each stock. Two readings
    of the Planner's on it:
    - **Under `regular` a manager with some starting prices and not others is now
      refused and healed, where before they were scored on part of a portfolio.** The
      `regular` job cannot leave that state itself; only an old fault or another writer
      can. Accepted: a posted week always includes every stock
      (`docs/PRODUCT_RULES.md`, the correction of 2026-11-19). The condition: the refusal
      clears with no person involved, shown by a test that plants the state under
      `regular` twice, once before the week's close and once after other rows carry
      their closing prices. If the second case cannot heal (the week-start job refuses to
      touch a week that has closing prices), that is reported and fixed, not left: a
      missing starting price is read from history and written beside the rows that
      exist, which are never rewritten.
    - **The app does not yet show the 2026-11-19 state for a stock with no starting
      price** (read from the code by the Orchestrator; not seen on a screen). It builds a
      manager's stocks from the rows, so a waiting stock has no row to show a dash on.
      Its own pull request after this one, before `price_ready`, confirmed on a
      simulator first. It builds what is already ruled for each screen that shows a
      week's figure and brings the Planner anything the rules do not cover. A stock held
      at the open and sold before its starting price exists follows the same rule, with
      no case of its own. "Held at the open" has one definition: the server's. If the
      app must work it out itself, a test holds the two together.
  - **What the Matchup shows for a stock still waiting was ruled on 2026-11-19.** Its
    row keeps its slot and shows "–". The manager's total is the total of their other
    stocks: a number, never a dash, and never $0.00 while one of their stocks has a
    figure. Who leads is worked out from those totals. No pick is needed from him. Ruled out by his words: the Planner's dash
    for the whole score (recommended and withdrawn on 2026-12-21), and a waiting stock
    shown at $0.00 ("A missing number never shows as zero"). The app reads a starting
    price from these rows and nowhere else. The worker checks on a simulator screen
    whether the app already shows this for a manager with some rows (pull request #547
    built it for a stock with no recorded start) and reports what it sees; an app change,
    if one is needed, is its own pull request.
  - **The app change, ruled after it was built** (2026-12-21; `feat/week-start-per-stock-app`
    `5e0f367a`, the Orchestrator's account; built from code and tests, no simulator
    booted). Four things the rules did not cover, each the Planner's reading and each
    recorded in `docs/PRODUCT_RULES.md` under the 2026-11-19 Matchup ruling:
    - Every stock of a manager waiting: the total is $0.00, the sum of no figures, as
      the app already shows when no stock has a live price. Each row shows "–".
    - The "isn't loading" notice is not raised for a waiting stock. This reverses
      "it shows as approved", written here earlier the same day. A waiting stock can
      have a live price, and the app sees the same state for everyone in the minutes at
      every week's open before a starting price is recorded, under `regular` too. The
      app keeps the stocks that wait in a list of their own: they get the dash and are
      left out of the total, and only a stock with no live price reaches the notice.
      No words, seen or spoken, say that a waiting stock's price is not loading.
    - Home shows no caption for a waiting stock; its week figure leaves the stock out.
    - A waiting stock sold and bought back before its starting price arrives differs
      between My matchup and Home or All matchups. Accepted as rare; no server field
      before `price_ready`.
    One question waits for the next copy summary: whether a waiting stock should carry
    any words at all, and which.
  - **Week 1 with no saved starting prices, under `regular`** (2026-12-22; found and
    fixed by the Orchestrator on `fix/fallback-unpriced-refuses` `f9602098`, its account;
    the Planner read neither the fix nor its tests). The week-1 fallback valued a stock
    with no price at its cost, a gain of $0.00, and posted that as a final result with
    standings. It now refuses that manager's matchup, which stays pending and is tried
    again (reason `unscoreable_participant_no_current_price`). Already ruled: "A
    missing number never shows as zero", and a posted week includes every stock.
    - **Since 2026-12-31 this case no longer exists** (pull request 829, `81924ca5`;
      not deployed). The first-week stand-in that valued a stock from a latest price is
      removed, so nothing is left to value at cost, and the reason
      `unscoreable_participant_no_current_price` is gone with it (read by the Planner:
      the name is in no file under `supabase` on main). A first-week manager with no
      saved opening prices is refused as in any other week
      (`unscoreable_participant_no_snapshot`) and waits for them.
      Live since 2027-01-01 (the fall-back passage above).
    - **And a stock with no opening price no longer waits for ever.** Once the opening
      day is past, the week-start job takes its most recent real close from up to 60
      trading days back (`OLDER_CLOSE_MAX_SESSIONS`, `snapshot-week-start/plan.ts`; the
      same pull request). PRODUCT_RULES, under "There should always be a price for a
      stock": "Once the opening day is past, a stock with no opening price takes its
      most recent real close, however many days back".
    - **A week 1 saved for some managers and not others is not scored on two bases**
      (the Planner's reading, confirming the Orchestrator's). A manager with no saved
      rows is refused even when a latest price could be had, and waits for the
      week-start heal and the next scoring run, about a week. Scoring them the same
      night from a latest price while the other side is scored from saved start and
      close prices would decide one matchup on two different measures. The wait is
      rare and both sides get the same measure.
    - **Known, not closed here:** a stock that never gets another price keeps its
      matchup pending until a person acts. A stock whose company is bought out is
      ruled (2026-11-24: the holding is sold at its last real price) and not built;
      its plan is the Planner's to write. A stock that stops trading for another
      reason, or is halted for a long time, has no ruling.
  - **Not settled here.** How many stocks wait on a real Sunday night is
    unmeasured: the night's bars are read from `sip` by default
    (`HISTORY_BAR_FEED_BY_STRETCH`), and whether `sip` history has any bar between
    8:00 PM and 4:00 AM is section 9, item 4. If it has none, every manager waits until
    the 4:00 AM bars whatever this rule says. The simulator's 6 to 8 of 12 holdings come
    from its invented prices.

## 8. The rest

- **Top movers** (`rank-top-movers`): runs when the window is open, needs a trade no older
  than 15 minutes and publishes only at 90% fresh. Outside the regular hours it would
  publish nothing, which is correct and safe. Leave it; the Stocks tab keeps the last
  regular ranking with its day word. Not a blocker for the switch.
- **`symbols-search`** (the draft queue's price) and **`historical-bars`** (charts) stay
  on `iex` here. A chart that does not show the night is a known gap, listed for him.
- **The last migration** sets `extended.price_ready = true`. Giorgio runs it, after the
  functions are deployed and checked by data. It does not put `extended` in force; the
  switch stays a separate statement, his, made while the market is closed under both
  schedules.

## 9. What one more measuring run must answer

The script is `scripts/check-overnight-price-age.mjs` on `origin/research/overnight-price-age`
(a copy he runs is at `local/check-overnight-price-age.mjs`; read-only GETs, his saved key
pair, no new key). Run it with `--feeds iex,overnight,boats,sip,delayed_sip`, as the four
runs so far were, and keep the output with `tee` into `local/`.

1. **Between 4:00 and 9:30 AM Eastern (1:00 to 6:30 AM Pacific).** DONE in part,
   2026-12-07 at 7:39 AM Eastern: no live quote on any free feed (section 2). Still open:
   from 8:00 AM Eastern, when `iex` may wake. A run between 8:00 and 9:30 AM Eastern (5:00
   to 6:30 AM Pacific) answers it.
2. **Between 5:00 and 8:00 PM Eastern.** DONE, 2026-12-07 at 5:02 PM Eastern: no live
   quote on any free feed (section 2).
3. **After 9:00 PM Eastern (6:00 PM Pacific), any night from 2026-12-07.** New, because the
   exchanges' own overnight session now exists: does `delayed_sip` carry it (15 minutes
   late), and is the `overnight` feed as it was on 12-02? The three runs before the start
   cannot say.
4. **History, at any time of day** (added 2026-12-18). The Orchestrator's
   `local/check-history-feeds.mjs` (read-only GETs, the same key rule): the one-minute
   bars of the most recent finished overnight session on `sip`, `boats` and `iex`, for the
   same ten stocks, and the last three daily bars on `sip`, `iex` and `delayed_sip` side
   by side. It answers which history covers the night (section 7) and which daily bar is
   the official close (section 3, `closes`).

5. **Withdrawn the day it was added (2026-12-28).** A later-night run with four stocks
   under $10 was asked for to tune the size floor of section 4. The floor is gone, so the
   run goes too. Nothing in this spec waits for another night run.

Items 1 and 3 are offered to him for Mon 2026-12-21 (5:00 to 6:30 AM Pacific) and Sun
2026-12-20 (after 6:15 PM Pacific). Item 4 can be run at once.

For each: the age and the gap of every quote (they set Q_AGE and Q_SPREAD), the size on
each side of every quote (added 2026-12-18 to set a size floor; the floor was dropped
2026-12-28, section 4, so the sizes now set nothing), and each feed's
daily bar close for the same day side by side (`closes` must be the official close; which
feed's daily bar is that, is not yet shown).

If either stretch has no live quote, he decides before the switch whether stocks waiting
through it is acceptable until the full-market feed of 2026-11-18 is signed.

## 10. Tests and release

- With `regular` in force: every function's answers equal today's over a recorded set of
  supplier replies, the new fields aside. This is what lets the code ship early.
- Pure decision tests for section 4: one-sided, crossed, old, wide, a failed request at
  each step, and that a failure never becomes a price.
- `record-trade`: `waiting` refuses with `no_live_price` and writes nothing; the state is
  read again right before the write.
- Mutations to kill: dropping Q_AGE; treating a failed quote read as `waiting` when the
  trade read failed too; a `waiting` stock answering `tradable: true`; picking `closes`
  from the supplier's previous-bar field.
- **Release:** `_shared/alpaca-price.ts` is imported by `quote`, `ticker-quotes`,
  `record-trade`, `validate-and-record-pick` and (through `draft-write.ts`) the draft
  functions. The new rule goes in a new shared file; every function that imports it is
  deployed together from the deploy checkout and checked by download and compare. Both
  reviewers on the pull request.

## 11. Not to be done here

- Choosing, contacting or paying a supplier; any call to `sip` or `boats` latest.
- The age limit inside the regular hours.
- Putting `extended` in force.
- Any app change (workstream 4 reads section 3).
