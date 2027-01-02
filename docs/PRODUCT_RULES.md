# Product rules

**The single source of truth for Giorgio's product decisions.** Every rule here was decided
by Giorgio. Quotes in "…" are his words, kept verbatim. Read this before planning or
building anything, and don't reopen a rule without him.

- **Who updates it:** the Planner (when a plan settles a decision) and the Orchestrator
  (when a decision is made mid-build). Add the date and, where possible, the board
  section or PR that recorded it.
- **Where decisions come from:** product and design choices go to Giorgio as side-by-side
  mockups on the key-screens board ("Your call" sections in
  `docs/design/screens/key-screens.html`), never as prose only.
- **Related:** what is live is in [`STATUS.md`](STATUS.md); plans are in [`plans/`](plans/).

---

## Direction

- **App first, landing last** (2026-09-29). The real app screens are designed and built
  first; the landing page later mirrors what the app actually looks like.
- **The bar** (2026-09-27): judge UI against Apple / Stripe / Linear (web) and Robinhood /
  Sleeper / Revolut / Arc (mobile). Correctness, honesty, tokens and reduced motion are
  table stakes, not the goal.
- **Captivating, not bland** (2026-10-12, after seeing 1.2.0 and a Sleek trial of Home):
  "everything I'm seeing is just so bland. It's not creative. It's not inspiring. It's,
  you know, you're not opening up an app and being like, wow. You're opening up an app and
  just seeing bland charts and bland everything. I want something that is captivating,
  something that is creative. I want to emulate other fantasy football apps and and make
  that bridge between them and investing apps. I want to create a, a kind of a, a blend
  between a, a, a sleeper and ESPN fantasy football with a Robin Hood or... Another sort of
  app like that. That's what I want." "Even the chart, like that's such an ugly chart."
  - The references, his list: fantasy = **Sleeper, ESPN Fantasy Football, Yahoo Fantasy
    Football**; investing = **Robinhood, E*TRADE**. What each does on screen and what we
    take is in [`design/REFERENCES.md`](design/REFERENCES.md).
  - Every direction and every screen is judged against those references side by side on the
    board, never against adjectives. "Calm" governs structure (one standout, room to
    breathe, UX rules 4–7); it never governs the visual language.
  - **Sleek (sleek.design) is rejected** for this app: "let's maybe not use Sleek, especially
    if it's going to charge us. Let's just maybe try to figure this out just in Claude Code."
    Design happens on the board, built here.
  - **Every section must elevate** (2026-10-12, approving the reset plan): "the main thing is
    that I don't want bland. I want every section to, in its own way, elevate the, the app,
    right?" His named examples of what is wrong in 1.2.0, verbatim:
    - Standings: "the way it looks right now in the app is awful. It is just a basic table
      with not even good like divide like dividing the columns and rows. It's it's ugly".
    - Matchup: "the chart doesn't even load" (a defect to fix, not a design choice).
    - Stocks: "you look at the different stocks and it's just they're so ugly."
    - The head-to-head is the heart of it: "I feel like even in the last one, like it
      captured that better head to head matchup look way better. And that should really be
      shown. And that's a huge part because of it's that like that fantasy football style".
      So the matchup is designed as a head-to-head scoreboard first (Sleeper/ESPN shape), and
      the 1.1.0 matchup look is a reference for what to keep.
    - His summary: "these are just some elements that really stuck out of just like, this is
      not how it's supposed to look. from a UI's perspective."
  - **The Matchup page is a fantasy-football matchup** (2026-10-12, also told to the
    Orchestrator directly): "the matchup page needs to look like the matchup pages from
    fantasy football apps, like an ESPN, like a Yahoo, like a sleeper, where it lists your
    stocks as if they are like a football roster, obviously without the positions, because
    that's not a thing, but it lists them like that and it shows their performance and it
    stacks them up so that you can see which maybe stocks are like how your stock is
    comparing to the other player's stock. We can maybe figure out a way to in, in what
    order that we list them like later on, but the matchup page should be one of the
    simpler ones. It should be just our themes, our take on that kind of fantasy football
    style matchup window." So: a scoreboard header, then a mirrored two-column roster (your
    stocks left, theirs right, row by row, each row's week performance shown), no position
    labels; the row ORDER is an open decision for later; keep the page simple.
    To the Orchestrator, the same day: "The matchup page should look like a matchup page
    from a fantasy football app, where it lists your stocks like a roster and shows the
    head-to-head performance of each. It's that simple. There really shouldn't be any other
    added elements." The week race chart is REMOVED ("If on ... there's a whole day where
    it's just going to sit there blank like that, we need to remove that"). Nothing on
    Matchup may sit blank or mean nothing for part of the week.
  - **Matchup roster row order** (2026-10-12): "let's order it that way. By uh, weak gain
    with the best going first." Then, the same day, by league type: "if it's the like
    category slots option, then the model should be listed like with the categories. So
    it'll show like text docs on a list of three. Um, and then, you know, it, it just shows
    each category and the stocks fit within those. And then with inside each of those, if
    there's multiple for a single category, then it will show by who's performing the best.
    For the other, uh, like game league types, game types, I don't know how we should call
    them. It'll just be ordered by who's performing the best, uh, since there aren't like
    positions." So:
    Then, asked about price tiers: "No, the price tier league should also have the same
    logic. Basically, if there's a mode where certain stocks are placed in certain
    categories, let's show them on the matchup page in those respective categories.
    Otherwise, we just show them in order by who's doing the best." So:
    - **Slotted leagues (category slots AND price tiers):** the roster is grouped by slot
      group in the league's slot order (e.g. "Tech ×3", then "Autos & Transport ×2", then
      "Flex"; or "$100–$200 ×2", then "$200–$400 ×2"), the group acting as the position
      label; within a group, stocks by week gain, best first. Both managers share the
      league's slot structure, so the mirrored rows pair up group by group.
    - **Unslotted leagues** (per-slot fixed-notional, budget-cap): one list per side by week
      gain, best first; no grouping, since there are no positions.
    - **When the order updates** (2026-10-12): "it should be at the end of each day, like
      the start of the next day, it'll reorder it to show like who's been doing the best.
      So it doesn't update like live per se, but updates at the end of the day. Let's just
      have it do that for now." So the order is recomputed once at each market close and
      holds through the next trading day; nothing re-sorts live. (On Monday the order is
      the draft/slot order until the first close, since every week gain is $0.00.)
    - **The exact moment** (2026-10-12, picked from three timelines: at the close, after
      trading ends, next morning): **after trading ends.** A day's close counts for the
      order only once that day's extended-hours trading is over, 8:00 PM ET (four hours
      after the close, so 5:00 PM ET on a 1:00 PM early close), so after-hours prints can
      never shuffle it again that evening. Until then the previous close's order holds.
      The prices on the rows still move live all day; only the order waits.
- **Giorgio's copy stays verbatim.** Propose changes; don't rewrite his words. A factual
  error goes to him as a decision.
- **Copy summary, 2026-12-28: five things and three spoken words approved** (about
  10:53 AM PT; typed in the Orchestrator's chat; relayed to the Planner and checked against
  that chat's transcript): "yes, keep them all as they are"
  - He was asked "Are you good with them, or is there a number you'd change?" under a table
    of when each shows and what it says, word for word. These are now his, no longer his to
    strike:
    1. You try to change a claim while claims are running: "Claims are being processed."
       alone (under Trading; the full line with "Try again in a minute." stays for the ten
       minutes after the open).
    2. The notification when you win a claim that filled after the open: "AMGN is yours" /
       "$187.20 · paid by selling DIS", his approved words without "at the open". Paid from
       cash, only the price.
    3. Activity or the Claims report cannot load: "Your league's activity didn't load." or
       "The claims report didn't load."
    4. No claims have run yet in the league: "No claims report yet."
    5. A stock still waiting for its Monday starting price: a dash, no words. He was shown
       "Just a dash, no words"; the two screens, Matchup and Home, were not named to him.
  - Heard by VoiceOver only, in the same message: the two standard crests read "Rookie,
    White" and "Rookie, Navy", and a crest not yet earned says "Locked".
  - The Orchestrator recommended keeping all of them, and said line 5 follows his "too many
    words". Lines 3 and 4 are in the app's copy file as shown
    (`apps/mobile/lib/claims/copy.ts`, read on main).
  - **It covers what was listed and nothing else.** Not asked, so not approved by this:
    "Waiting on 3 managers" and the bought-out notification (neither is built), and the
    walkthrough lines about the open and the close, which have to change with the hours
    switch. Any other entry here that still says "owed in the next copy summary" was not in
    this list and stands as written.
  - **Five more, three minutes later** (about 10:56 AM PT, the same chat, checked the same
    way): "yes, keep all five as they are". The Planner had told the Orchestrator that four
    entries here were still marked owed and had not been in its table; the Orchestrator
    showed him those and one more, word for word, and asked "Are you good with these five,
    or is there one you'd change?". Now his:
    1. The first filter on Stocks: "All".
    2. You make a claim and the stock you picked to sell will not raise enough: "Selling
       {drop} won't cover {symbol}." (shown as "Selling DIS won't cover AMGN.").
    3. The app cannot read the week's dates: Matchup's intro says only "Best performance
       wins.", and Home leaves out "Scoring starts ...".
    4. Sunday evening on the longer hours: Home shows only "+$8.40 since the close", with
       no "today" figure.
    5. VoiceOver on a pending claim: "Move up" and "Move down".
  - **Still owed after both answers** (as it stood that morning): the walkthrough cards
    on Stocks and Portfolio, word by word (under Onboarding), the two "Last trade" forms
    for an earlier day (under Trading), and the two lines that are not built ("Waiting on
    3 managers", the bought-out notification).
  - **The last ten, the same afternoon** (2026-12-28, about 12:34 PM PT; typed in the
    Orchestrator's chat on one tall picture, `walk-words-lines.png`, ten lines numbered 1
    to 10, each above its own card or sheet, after he had picked B for the claims card;
    relayed to the Planner and checked against that chat's transcript): "yes, keep all
    ten as they are." (The same message went on to ask about another matter, the test
    code; that part is not about wording.) The ten, as numbered on the picture:
    1. "While the market's open, tap + to buy." (Stocks, page 1, everyone.)
    2. "Not enough budget? Drop a stock to free its cash." (Stocks, page 3, Budget cap.)
    3. "No free slot it fits? Drop a stock from one it fits." (Stocks, page 3, Price
       tiers.)
    4. "Every slot full? Drop a stock. Its whole sale goes into the new one." (Stocks,
       page 3, Equal stakes.)
    5. "Some slots also take only one category." (Stocks, page 4, Price tiers leagues
       with category slots.)
    6. "A sale puts its cash back in your budget." (Portfolio, page 1, Budget cap.)
    7. "A sale frees its slot for another stock in that range." (Portfolio, page 1,
       Price tiers.)
    8. "Sell any time the market's open." (Portfolio, page 2, everyone.)
    9. "Last trade Fri 12:58 PM PT" (a stock's sheet on the longer hours, when its last
       trade was in the past six days).
    10. "Last trade Mon, Nov 30" (the same, when its last trade was a week ago or more).
  - **With that, every built line that was owed to him is approved.** The nine walkthrough
    lines are his word for word: eight as built, and the claims card as B (under
    Onboarding). Still not shown, because neither is built: "Waiting on 3 managers" and
    the bought-out notification. They are shown to him when they are built.
- **Generic scoring copy:** rules, marketing and onboarding say "best performance wins",
  never "best return" or "biggest dollar gain", because capital varies by stake mode.
  - **Exception: a definition popup names what decides the winner** (2026-11-11). The "i"
    popup for a league type is a definition, so it may say the metric. Shown the Matchup
    popup two ways, A "the bigger dollar gain wins" (the line he had approved the day before)
    and B "the best performance wins", he picked "A". Rules pages, marketing and onboarding
    keep the generic wording. The Duration popup line, "The biggest gain at the end wins.",
    names no metric and stands as approved.
- **A sheet's top must not be a stuck block that cuts text** (2026-11-12, on League settings
  in build 14, recording 10:56). Giorgio: "the very top of like the pop-up where it says
  cancel, first off, there's a really weird amount of space between cancel and the very top.
  And then second, as you scroll, there's like that clear line that cuts off words where
  cancel is like stuck at the top. And then there's just that weird block at the top … I
  think we need to kind of reimagine pop-ups like that to where that's not an issue. So
  maybe you open up something like league, I don't know, an X or a close or a cancel
  appears, but it doesn't like cut off text … we got to figure out a better UI for that."
  So: no empty band above the close control; no hard line that slices the content as it
  scrolls under a pinned header; the way out stays easy to reach. He raised it as the same
  problem seen on other screens, so it is a rule for every tall sheet, not only League
  settings. Shown three directions the same day (A nothing pinned, B a floating close, C a
  slim bar), he picked "b": no bar; a small round close button floats in the sheet's top
  corner and stays there; the content scrolls the full height under it and fades softly as
  it passes, so nothing is sliced. The Design Lead draws it for his sign-off (every tall
  sheet, both themes, the largest text size, and what a form that can save shows in place of
  "Cancel").
  - **Amended the same day: a top bar, as on ESPN, replaces the floating close** (never
    signed off). He sent two screenshots of ESPN Fantasy's league manager ("Scoring
    Settings", "Basic Settings") and said: "i like the idea of having the top left being a
    back or close button and the top right being the save button. it is greyed out until you
    make a change and then you click save when it populates". Shown board `#call-sheet-bar`
    (A "League settings" in the bar with the name in a row, the Design Lead's
    recommendation; B the league's name in the bar), he answered: "B and no, hitting back or
    x just closes it". So, on every tall sheet:
    - **The bar.** Solid, in the card colour, starting at the sheet's top edge (no band
      above it). Close (×, 44 pt target) at the left; the title centred, bold, one line;
      on a sheet that can save, "Save" at the right. Rows scroll under the bar; once
      scrolled, a thin divider shows under it and a short fade in the bar's own colour
      (solid 6 pt, clear by 24 pt), so a row going under dissolves into the bar and no
      sliver of cut letters is ever left showing. At the top neither shows.
    - **Save.** Grey and inert until something changes, then the accent colour ("it is
      greyed out until you make a change"). Like a stepper at its end, the grey Save has
      nothing beside it to say why. Tapping it saves; on success the sheet closes and the
      screen below shows the change; on failure the sheet stays open with the error. There
      is no pinned "Save changes" button at the bottom any more.
    - **Closing never asks.** ×, back or a swipe down closes the sheet at once, and unsaved
      changes are dropped ("no, hitting back or x just closes it"). This is his call and it
      overrides the Design Lead's discard question: "Discard changes" and "Keep editing"
      were not approved and do not exist.
    - **Read-only sheets** (League settings for a member, a manager's team, Trade history,
      Forgot password) have the same bar with only the × and no Save. Forgot password's ×
      keeps the VoiceOver label "Back to sign in".
    - **Large text.** The bar's words stop growing at 1.3x, as iOS's own bars do, so the ×,
      the title and Save never collide; the rows under the bar grow fully.
- **League settings opens on the league's own name** (2026-11-12, Giorgio picked **C** on
  board `#call-settings-top`, relayed by the Orchestrator; his word: "C". He had said of the
  floating-close board's first screenful: "i dont love the top of it with League Settings
  and then League name right underneath. seems clunky and not well done." Shown A a smaller
  title, B the name as a card row (the Design Lead's recommendation) and C; he chose C.) It
  was drawn on the floating-close layout; when the top bar replaced that layout he kept it
  ("B and no, hitting back or x just closes it", board `#call-sheet-bar`), so the league's
  name is the **bar's** title. League settings has no "League settings" heading and no
  "League name" label: the bar reads "× · Serie A Traders ✎ · Save", and the first section
  under it is Draft. What the drawings left open, settled by the Design Lead so the build
  doesn't guess:
  - **Who can rename.** The commissioner, while the settings are editable (before the
    draft), sees a pencil after the name's last word. A member, and the commissioner once
    the settings lock, see the name with no pencil, and it does nothing when tapped.
  - **How the rename works: in place, in the bar, not a second sheet.** Tapping the name or
    the pencil turns the bar's title into a text field of the same size, with the cursor at
    the end and the keyboard up; the keyboard's return key ends editing. While editing, the
    pencil is hidden, an accent underline marks the field, and a name longer than the bar
    scrolls inside the field. The new name is a change like any other on the sheet: it turns
    the bar's Save on, and Save saves it with everything else. × or a swipe down drops it
    with the rest, without asking. A name problem (blank, or refused by moderation) shows
    right under the bar, in today's words, when Save is tapped.
  - **VoiceOver.** For the commissioner the title is one button: label "League name", value
    the name ("League name, Serie A Traders, button"); the pencil is decorative and not read.
    While editing, the field is labelled "League name". For a member the name is a header.
    "League name" is today's field label, so there are no new words.
  - **Long names and large text.** The bar holds one line between × and Save, so a name
    too long for it is shortened with "…" (the pencil stays visible after the "…"); the full
    name shows while renaming, and VoiceOver reads it whole. The title's text stops growing
    at the bar's 1.3x cap. (On the floating-close layout the title wrapped instead; the bar
    replaced that.)
  - **No new words.** C only removes "League settings" and "League name" from the top.
- **Nothing tappable does nothing** (2026-10-12): "make sure that there's no clickable
  actions or links or anything that's clickable in the app that then doesn't do anything.
  Like if there's any buttons or links or anything that should bring a pop-up or a redirect
  or anything like that, it needs to be active. We can't have buttons that don't do
  anything, links that don't do anything." Every control that looks tappable either does its
  job or is not shown (a control that can't act in the current state is hidden, or disabled
  with the reason beside it; never a silent no-op; two exceptions: a stepper at its end greys
  out its − or + with no reason beside it, per "Steppers at their ends: no line" under the
  Season step, 2026-11-11; and a sheet's Save in the top bar is grey with nothing beside it
  until something changes, per the top-bar amendment under "A sheet's top must not be a
  stuck block that cuts text", 2026-11-12). Audited once the UI redesign lands
  (plan `plans/2026-10-12-visual-language-reset.md`, W8) and checked at every gate after.
- **1.3 = the visual-language reset** (2026-10-12): "let's do the 1.3." The Game Night
  redesign ships as 1.3 with every screen on the new skin in both themes, after Giorgio's
  walkthrough in both themes; no 1.2.x with a partial reskin. The old direction's sections
  (`DESIGN_DIRECTION.md` §1, §9, §9A) are superseded by the Game Night token spec ("Yes, on
  point two"); §4, §5 and §9B stay.
- **1.2.0 TestFlight** ships only when EVERY screen is on the new UI, after Giorgio's
  full walkthrough. Phone only (`supportsTablet: false`); iPad is a later project.
- **Bots and the manual draft Start are testing tools only** (2026-10-06): bots exist "simply to simulate drafts" and "will get removed"; they're "not going to be a feature in the actual app". A real league always has real players, so never design product behaviour, copy or decisions around bot-only or one-real-player leagues. The manual Start is likewise "simply for testing purposes"; auto-start is the real feature. See **League size** under League lifecycle.
- **Board review answers** (2026-10-06): "Buy a stock" (tappable-but-blocked ownership, the
  Portfolio entry row, the search copy) and the stock chart ("A week ago" as the comparison
  line): "fine".
- **Direction chosen: "Game Night" (A), with tweaks** (2026-10-12, on the board's three
  directions, Light and Dark). Giorgio, section by section:
  - Home: "I like option A, game night the most. Uh, the broadcast version, I don't love the
    giant like purple kind of accent box thing in the middle. I think that's doing a little
    too much. And then Terminal just feels a little too robotic with some of the styling… I'm
    leaning more towards the game night as like the color palette and the styling."
  - Matchup: "I like the way that the game night one looks. I like the way that where you
    are is kind of shaded. And then I like the way that it says like the leads by and stuff".
    *(The "leads by" line under a live week's scoreboard is cut, 2026-12-11; see "On
    Matchup, each side of the scoreboard…".)*
  - Draft: "the game night one, I don't love the most… I do think it's just a little too
    similar to Sleeper in the sense that the squares are like color coded like that. I like
    the game night one. Look, but with the broadcast touch of having like it color coded just
    with that line at the bottom. I think that does enough to where you kind of see the
    breakdown by sector, but without it being like a carbon copy of Sleeper." So: Game Night
    styling, draft tiles NOT colour-filled; the slot/sector colour is a line along the
    bottom of each tile (the Broadcast treatment).
  - Standings: "the game night one is the best just because of that, like, style and
    formatting."
  - Portfolio: "it's going to be game night again."
  - Summary: "it's going to be kind of going towards that game night style, with just a few
    tweaks". Broadcast (B) and Terminal (C) are closed.
  - The Matchup roster's centre column in unslotted leagues: "let's go with its
    recommendation". The Design Lead's recommendation on the board (#call-direction, "Your
    call: the centre column (unslotted leagues)"): "Empty (recommended): The two numbers face
    each other across a gap. Nothing to explain." So in unslotted leagues the centre column
    is EMPTY. (Rejected there: a tier/sector pill, which disagrees across sides because rows
    pair best vs best, not slot vs slot; and row numbers, which "read like a position, which
    your ruling rules out".)
- **No sparklines on rows; the stock pop-up carries the detail** (2026-10-12): "on the
  portfolio page and on the matchup page … I don't want that like line thing there visible.
  What I want is that when you click on the stock, whether it's on the matchup page or the
  portfolio, it you know, like a pop-up window comes in where you can see more information
  and more details on that holding. So it'll give you information like, Uh, like as if you
  click on a player in fantasy where you kind of see … like for this one did you draft or
  did you pick it up off the waivers if so put the date where it was from and then like the
  price that you bought it at Uh, I would want to show that kind of line chart of its
  progression throughout the season in that kind of pop-up window." Reference: ESPN's
  player card (Giorgio's three screenshots, 2026-10-12, kept locally at
  `~/fantasy-stock/local/design-review/references/espn-player-card-{1,2,3}.webp`, not in the repo, per the
  references policy): header
  with name/team/position and the owning team, a key-figures strip, an Overview tab with
  this week's line, recent news, a game log, and a **Latest transaction** block ("Drafted
  8th by SUBSTATION SURFER · Aug. 30, 6:06 PM"). "I don't want to see these like those
  little lines showing the performance of the stock unless you click on it in the matchup
  in the portfolio." So: Portfolio and Matchup rows show ticker, performance and the slot
  pill, no chart; tapping a stock (yours or theirs) opens the stock sheet, which shows the
  season line chart of that holding, how it was acquired (drafted, with pick and date and
  price; claimed off waivers, with date and price; bought, with date and price) and the
  rest of the ESPN-style overview.
- **The stock player card, after the first mockups** (2026-10-12, Giorgio's review of the
  Design Lead's frames):
  - **Order like ESPN; acquisition at the bottom.** "I want the order of like the layout to be
    like you're on ESPN Fantasy. So like the fact that it says like drafted and then like kind
    of at the top, no, that should be at the bottom. It should say the date that you picked
    them up, whether that be draft and then you say the, and then it shows the pick and the
    amount that it was drafted at, or you show like the waiver wire, the date, and then …
    the price." So the "How you got it" block is the LAST section of the card: the date,
    then Draft (with the pick) or Waiver claim or Buy, then the price.
  - (2026-11-17: now TWO figures, Price and Week gain; see "On the card for a stock on a
    team" under "Every chart has the same six ranges".)
  - **Three key figures, not four.** "I like the kind of initial top card with like the price,
    the week gain since draft their position. I don't love the their position. In that, I
    think it does seem a little cluttered. Maybe we just go with three." So the strip is
    price · week gain · since draft (or since acquired); no "their position" figure.
  - **The season chart gets a real X axis with dates**, and NO "Drafted" label or marker on
    the chart: "there should be a, some sort of X axis with like dates on it. Also, if at the
    bottom, like we don't need to say drafted on that chart, like A player can see from this
    pop-up card if they were drafted or picked up on waivers."
  - (2026-11-17: the two stacked charts below are replaced by ONE chart with six ranges; see
    "Every chart has the same six ranges" under Home and Portfolio. The date-axis and
    realistic-movement points still describe what he expects of a chart.)
  - **The this-week chart shows the days of the week on its X axis** (Mon … Fri) and the
    mockup must use realistic movement: "why is there just like a flat line for half the
    chart and then like a slight pop-up? Like, that's not how it should be."
  - **No Save (star) on a stock you already own**: "there probably shouldn't be a save option
    if you already have the stock, if it's one of yours." Clarified the same day: "if I am
    looking at the player card of a stock I already own, there shouldn't be a save button
    because there's no reason to save it if I already own it. You should only have the save
    if it's a stock that's not currently being held or an opponent's stock that you want to
    keep tabs on." So Save shows on unowned stocks and on other managers' stocks; never on
    yours.
- **Redesign decisions, the consolidated list** (2026-10-12 evening; the Orchestrator's and
  Design Lead's 14 open items, answered in one go):
  - **Matchup shading = YOUR side, always**: "I was going more on the side of it's you. So
    when it's you versus someone, it shades it so that it's clear. Not whoever's winning.
    That's going to be able to be seen by the uh, the point total up top." (Option B; the
    1.1.0 leader-follows shade is NOT kept.)
  - Home's season chart X axis: two end-date labels (start and today). ("yeah") Superseded 2026-11-03:
    Home has no chart (see "No chart on Home" under Home and Portfolio).
  - The player card's draft amount = the price per share ($290.10), not the total put in.
  - For everything else he took the recommendations: "I'm going to go with your
    recommendation there. Let's just go with your recommendations on the rest after that."
    Namely: (4) categories: 10 hues plus a neutral Misc, short labels (Tech · Finance ·
    Health · Energy · Autos · Retail · Food · Media · Industry · Property · Misc; new copy);
    (5) the on-the-clock draft cell stays dark navy in Light, a single spotlight; (7) the
    1.2.0 walkthrough tests only what survives the reskin (first-pick push with the app
    closed, buzz/chime in-app, Run it back end to end); (8) the held post-1.1.0 drops
    (`start_new_league_season`, I6/I2b) may be released now, with his explicit go at the
    `db push` itself; (9) Matchup's "My matchup / All matchups" switch stays as navigation;
    (10) the watchlist's Home hook is decided after the Home rebuild; (11) your-turn colour
    = cyan; (12) the card's third figure = "Since the draft" ("Since Oct 2" for a later
    buy); (13) the Portfolio chart with range pills: yes; (14) the owner's avatar beside
    "Owned by": add; a weekly game log on the card: later.
- **Matchup: four states the approved frames never drew** (2026-10-12/13, from the W4 Matchup
  gate; board `#call-mx-order`, `#call-mx-empty`, `#call-mx-bye`, `#call-mx-withheld`).
  Giorgio picked **B** on all four, one at a time from the board images, and accepted the three
  new strings exactly as drawn:
  - ~~**The row order says what it is:** one small line between the scoreboard and the
    rows, "Ordered by Wednesday's close", naming the last close whose trading has ended. It
    becomes "Thursday's close" once that day's trading ends.~~ **The line is cut,
    2026-12-11** ("i dont like the "ordered by wednesday closed"…"; see "On Matchup, each
    side of the scoreboard…"). What stands: the rows are ordered by the last close whose
    trading has ended, they re-order once a day's trading ends (his "after trading ends"
    ruling: PR #252), and they never re-order live. No words on the screen say so.
  - **An empty slot is marked:** a slot with no stock (sold, not yet replaced) keeps its row
    and its half shows a dashed edge and "Empty"; your half keeps your shade inside it.
  - **The bye week:** the scoreboard card with your half as usual (avatar, name, this week's
    total), "Bye week" in the opponent's half, the shipped line "Bye week · no result" under
    the card, then your stocks in one column, best week first. No other new words.
    *(2026-12-12, "The rest of Matchup": the line under the card goes; "Bye week" in the
    half stays.)*
  - **A final whose stock-by-stock figures can't be shown** (they don't reconcile to the posted
    score): the scoreboard, then "Stock-by-stock results aren't available for this week.", then
    both lineups as ticker and company only, no figures, in draft order, your side shaded.
- **Lock everything down; nothing scrapable** (2026-10-08): "I don't want people to be able
  to scrape anything and the more secure and locked down this can be the better." Chosen over
  keeping the public stock-symbol list readable (option B): the symbols table becomes
  signed-in only, and anything an anonymous caller (or any one signed-in player) could
  bulk-read is audited and locked down, with product-visible changes brought to Giorgio first.
- **Claude may read counts from production, as a trial, after a security read** (2026-11-10).
  Asked whether a Claude Data dashboard may read counts from the production database, never
  names, emails or holdings (the Researcher's report,
  `docs/research/2026-11-10-claude-whiteboards-sheets-data.md`): "yes as a trial, do the
  security read first". So: nothing is connected until the security read is done and he has
  seen it; the trial reads counts and totals only, read-only; connecting it is his own step;
  and it is looked at again before real players join, when "counts only" must be enforced by
  the database and not left as a habit in how queries are written. This is a tool for him,
  not a player feature, and it does not loosen the rule above.
  **Trial dropped after the read** (2026-11-10). The security read
  (`docs/security/2026-11-10-claude-data-connector-security-read.md`) and two catalog checks
  he ran on production showed that Supabase's connector reads every table, emails and
  password hashes included, and that nothing in the database itself stops its reader from
  sending data out. Supabase's own guidance is to use it on non-production data. His ruling:
  "ok then lets keep it away from prod data and skip it." So: Supabase's connector is never
  connected to production, trial or not. A page of totals, if he wants one, reads a file a
  scheduled job writes, with no live connection to the database.
- **Who can see other players** (2026-10-08, audit #8, option A): "i can only see other names
  and avatars of other users im in a leauge with. we cannot allow a user to see any
  information outside of the name/avatar of another member in their league (email, etc) or
  any info about users not in their league." So: another player's profile is visible only to
  people who share a league with them, and only their name and avatar. Nothing about players
  outside your leagues. **Before you join** (2026-10-11, option A, board
  `#call-join-commissioner`): the Join preview names nobody, not even the commissioner (no
  "Run by"); a full league reads "Ask your commissioner if they can make room."
  **After someone leaves** (2026-10-11, "A with frozen names", board `#call-leaver-names`):
  they stay named, with name and avatar, in the seasons they played with you (history is
  kept), frozen as they were when they left, so nothing about them after they leave
  reaches you. No "Former manager" label. **One exception, a deleted account** (2026-10-21):
  deletion scrubs the name and avatar too, so a deleted manager's seat shows a placeholder
  label instead ("we stick with the plan and change the product rules. we need to comply
  with the apple rules."). See **Account deletion** under League lifecycle.
- **The top bar** (2026-11-06, build 11, board `#call-top-bar`; his words: "the top bar with
  your profile icon doesnt appear on the portfolio page but does on the other tabs. also i dont
  love how it so clearly cuts off the page like that, not sure if theres a work around but maybe
  the top bar shouldnt always stay at the top and cutoff as you scroll." Then "A for both"):
  - **The same bar on every tab:** your league's pill on the left, your avatar (Profile) on the
    right. Portfolio shows the avatar too, and no phase chip; no tab shows the phase chip in the
    bar (each tab's own content says the phase).
  - **The bar scrolls away with the page.** It is the top of the page, not a fixed frame: it goes
    up with the content, so nothing is sliced under a fixed edge. Behind the clock the page colour
    fades out over a few points once you've scrolled, so nothing runs into the time. To switch
    league or open Profile mid-page: scroll back up, or tap the clock. No new words.
- **No added caveats:** implement Giorgio's rules as stated. Don't add exceptions he didn't ask for.
- **Product name:** "Stockpile" must go (a live trademark), with Stockade the front-runner,
  but naming is DEFERRED to pre-launch. Keep the bundle id, slug and scheme.
- **The logo: today's three bars, in the app's colours (A)** (2026-12-25, about 9:30 AM PT;
  typed in the Orchestrator's chat on the Design Lead's board `#call-bar-looks`, five looks A to
  E, on `design/lean-last-1212`, added at `14317a85`; relayed to the Planner and checked against
  that chat's transcript): "i like A, the current design with the new colors"
  - What led to the board (2026-12-24, the same chat, as that chat's record quotes him): "maybe
    we play around with the colors of the bars or some different looks with that same bar
    format. some different mocks. especially since the green isnt really a staple within the
    app. unify it with what someone would see when using the app."
  - **A, as drawn:** the bars keep today's shape and sizes, and only the colours change. The app
    icon goes from green-to-teal bars on white to two grey-blue bars (`#98A8C5`) and a cyan
    tallest bar (`#35EEFF`) on navy (`#060A1F`). On a light ground the mark is two grey bars and
    a teal tallest bar (`#00708E`). That is the small mark the app already draws
    (`components/sp/BrandMark.tsx`), so inside the app A changes nothing.
  - Not picked: the four other shapes, B to E.
  - **A stays exactly as picked, with no change to the shape** (the same day, about 12:10 PM
    PT; typed in the Orchestrator's chat on the Design Lead's board `#call-bar-change`, on
    `design/lean-last-1212`, added at `bd33ecb3`; relayed to the Planner and checked against
    that chat's transcript). Asked "Which one do you want: A1, A3, or keep A as it is?", he
    typed: "i like A, keep t". The message is cut off; the Orchestrator reads it as "keep it".
    - Shown and not taken: three versions of A with one small change each and the same
      colours. A1, the tallest bar wider; A2, the bars close together; A3, the bright bar
      running under the other two.
  - **It is a look, not a go to build.** Nothing has changed in the app, the icon file
    (`apps/mobile/assets/images/icon.png`) or the site.
  - **The standard crest, settled the same day:** it comes in White and in Navy, and the
    player picks (Onboarding, "The standard crest comes in White and in Navy"). By his
    2026-12-03 ruling it took the logo's colours, which were then the app icon's green to teal
    on a white shield.
  - **Still open:** the name (Stockade is not decided, above), the lettering of the name (1, 2
    or 3 on `#call-stockade-brand`), and the usual trademark search and lawyer's check before
    launch.

- **Times show in the player's own time zone** (2026-11-10; plan
  `docs/plans/2026-11-10-local-time-zone.md`): "we need this app to simply show the like time
  zone or whatever the user's phone is … If I am in Pacific time, I don't want to see Eastern
  time because that was confusing me at first." The zone is always named: "It's good that it
  tells me the time zone underneath, but the standard should be whatever the time zone the
  user's in." The market's own times too: "yes, market times should be local too". Display
  only: the market, the trading window, weeks and scoring keep running on Eastern Time.
  - **It goes in build 18 (A)** (2026-12-05; typed in the Planner's chat, asked "Should the
    phone's-time-zone change go in build 18 too?", A · build 18 or B · a later build:
    "A"). Until this it was approved and not built: the app still prints Eastern time
    with "ET". Why it was asked now: the Design Lead drew the boards for the longer
    hours in Pacific, as his phone will show them. Told with the options: with A the new
    hours lines ship reading "Sun 6:00 PM PT" on his phone and build 18 gets bigger, six
    things in all; with B they ship in Eastern ("Sun 9:00 PM ET") and are rebuilt in
    local time later. B was not picked. The Planner recommended A. So build 18 is the
    claims screens, the four first-visit walkthroughs, the crest screens, each member's
    own code on Share, the app's part of the hours change, and times in the phone's own
    time zone.
    - Told to him as the Planner's intent, and not objected to: the screens go in build
      18; push notifications naming a time in the recipient's zone need a small server
      part and follow when it is live. Until then a push says ET, as today.
  - **The name of a trading day keeps the market's day** (2026-12-05; typed in the
    Orchestrator's chat and relayed to the Planner on 12-07: "keep the market's day").
    The question came from building the local-time work: for a player in India or Japan,
    where Friday's close is Saturday morning, should "at Friday's close" and "+11.2%
    Fri" keep naming the market's day or follow the phone's? His answer: the market's.
    So a clock time follows the phone, with its zone named; the name of a trading day
    does not. Built and pinned by a test in the first local-time pull request (#698).

- **No heading-plus-explainer pattern** (2026-11-10, said three times in one day). On Create
  league's Season step: "I really don't like this style of mainline like managers and then
  this like smaller subtitle that explains it. I think one that is very just red flag of like
  AI built, vibe coded. Secondly, I think it makes it far too cluttered." On the draft room's
  queue card: "I don't like this format of like header and then this text sub header that
  explains things … It just makes it cluttered. You use way too many words". So: a label is
  not followed by a grey sentence explaining it. The screen should make the thing clear by
  its layout and controls; where a fact is truly needed it is one short line, a value, or a
  one-time tip, "the right kind of balance between providing the user with the right
  information they need … but then also not clutter the UI." The Design Lead sweeps existing
  screens for it; new screens are gated on it.
  The third time, on League's postponed card and "Your queue · 4 of 50" with three lines
  under it: "This is a recurring theme that I've mentioned … I really don't like the draft is
  postponed big header and then a lot of text underneath subheader right below. To me, it
  makes certain things look clunky. It looks like too much is going on … We don't need that.
  I don't like that. We need to find a way to convey what the things are without having to
  over-explain … I feel like a user will be able to understand how things work without this
  repetitive couple lines of text under every single header." Because it kept coming back,
  the rule is now checked, not only stated: it is rule 12 in `docs/design/UX_RULES.md` (the
  `ux-reviewer` runs it at every gate) and a row in the gate checklist's mechanical checks.
  The test (the Planner's wording of his rule, 2026-11-10): a line under a heading stays only
  if it is a fact the player cannot see anywhere else on that card and needs right now (a
  time, a count, a name, what is blocking them). A line that says what the thing is, how it
  works, or repeats the heading or the button, goes.
  **Optional context for a choice we defined** (2026-11-10, on the Design Lead's sweep
  board for this rule): "so for the sweep of the app to remove the unneccessary sub headers
  and fluff. i like what the design lead presented but there are little tweaks i want to
  make to it. for example, on pt 4 create league screens, the different league types need to
  be explained or else the user wont know what they are selected. i dont want this to be
  shows in text below, but a little information i on the end of each bar with a pop up
  explaining would be great. it could even be a two part pop up, one explaining it with a
  concise word explanation and another with a visual. there should be a small x in the
  corner for the user to close out of and this should be a thing for all options. so for
  instances where a selection is key to process and has been defined by us and isnt obvious,
  then we need to give the user optional context". So: the sweep's direction is approved,
  with this change. Where a selection is key to the flow, was defined by us, and is not
  obvious, every option in it carries a small info "i" at the end of its row; tapping it
  opens a popup that explains the option, with a small x in the corner to close. No
  explaining text goes under the options. The popup may have two parts, words and a visual;
  the Design Lead shows him the form on the board, and the words in it are new copy for him.
  It is rule 13 in `docs/design/UX_RULES.md` and a row in the gate checklist, so the gate
  checks both directions: no explainer under a heading, and no unexplained choice of ours.
- **An "i" popup beside a choice is one page: the line, then the picture (A)** (2026-12-10,
  typed in the Orchestrator's chat on the Design Lead's board `#call-info-fill`, at
  `design/board-fixes-1209` @ `6c26975e`; relayed to the Planner and checked against that
  chat's transcript). Asked "A or B?", he answered: "A, i hate the fact that B is just all
  words"
  - Why it was asked: the same day he ruled that every information popup is one fixed,
    more square card that each page fills about evenly (under "A short walkthrough the
    first time you open a screen", below), and said "yes" to the "i" popups beside a choice
    taking that card. In it, a page holding a line alone is mostly empty.
  - **A, picked:** one page. The option's name, his line of 2026-11-11, then the approved
    picture filling the rest of the card (370 by 370 pt on his phone). No dots and nothing
    to swipe. The × in the corner closes it.
  - **B, not picked:** two pages as before, the line set large on the first and the
    picture on the second.
  - **This ends the two rules below for these popups:** "The "i" popup has two pages" and
    "No button in the "i" popup: just the dots" (both 2026-11-11). The Orchestrator told
    him so when asking. The first-visit walkthroughs keep their pages and their dots.
  - **Words:** all the lines below stay as he approved them, word for word. In the Matchup
    popup's picture the two small headings, "Week 3" and "After the regular season", are
    cut, as he approved for the walkthrough's copy of that picture.
  - At the largest text size the card keeps its size and the content scrolls inside it.
  - The Planner's reading, his to overrule: the pictures' spoken descriptions below are
    unchanged and are read on the one page. Matchup's still says "in week 3" and "After
    the regular season"; only the headings drawn in the picture are cut.
  - Covers the "i" beside a league type, a stake mode, Draft order, Playoff teams and the
    non-draftable setting, in Create league and League settings.
- **The "i" popup has two pages** (2026-11-11, picking B on the "i" board): "i like version
  B with the see an example and the second potential slide". Page 1 is the option's name, the
  short line; page 2 is the name and the visual. The × in the corner closes it from either
  page. The popup's words are still on the board for his approval.
- **No button in the "i" popup: just the dots** (2026-11-11, asked of the board's three ways:
  big button, just the dots, a small link): "is it better to have this button or simply have
  the two dots at the bottom and have it be swipable where the user dictates where they go.
  not sure if im a fan of the big button", then "just the dots". The player swipes between
  the two pages; the two dots under the card show the page and are themselves the page
  control (tap to turn, "Page 1 of 2" to VoiceOver). No "See an example" and no "Back".
- **The "i" popup lines, approved as written** (2026-11-11: "the popup lines are approved"):
  - Matchup: "Each week you play one team, and the bigger dollar gain wins. The best records
    make the playoffs."
  - Duration: "One race for the whole league. The biggest gain at the end wins."
  - Equal stakes: "Every pick is the same dollar amount, so a cheap stock counts as much as an
    expensive one."
  - Price tiers: "One share per pick. Each slot takes stocks in its own price range."
  - Budget cap: "One share per pick. Your shares together can't cost more than the cap."
  - Draft order: "Random shuffles it an hour before the draft; Manual lets you set it. Either
    way, it reverses each round."
  - Playoff teams: "The top teams in the standings play a bracket. When it doesn't fill
    evenly, the top seeds skip the first round."
  - Non-draftable stocks: "Off: stocks at $1 or more, on a major US exchange, from companies
    worth $250 million or more. On: every US stock, penny stocks too."
- **The pictures' spoken descriptions, approved as written** (2026-11-11: "approved", shown
  all seven verbatim by the Orchestrator). VoiceOver reads these on each popup's page 2, so
  the picture is never silent:
  - Matchup: "Example: in week 3 you gain $24.10 and Marco R. loses $8.30, so you win the
    week. After the regular season, the top 4 play off."
  - Equal stakes: "Example: $1,000 buys 89.29 shares of F, 5.36 of NVDA, or 1.09 of COST."
  - Price tiers: "Example: slot 1 takes stocks under $50, like F. Slot 2, $50 to $300, like
    NVDA. Slot 3, $300 and up, like COST."
  - Budget cap: "Example: one share each of F, NVDA, MSFT and COST costs $1,628.10, under a
    $2,500 cap."
  - Draft order: "Example: in round 1 Marco R. picks first and Elena M. fourth. In round 2 it
    runs back: Elena M. picks fifth and Marco R. eighth."
  - Playoff teams: "Example with 6 teams: seeds 1 and 2 skip the wild card round, 3 plays 6
    and 4 plays 5, then the semifinals and the final."
  - Non-draftable stocks: "Off, only draftable stocks like AAPL, NVDA, COST and F. On, every
    US stock, including a $0.40 stock or a $90 million company."
  - Duration's is on hold with Duration (not built, no row). "About {option}" on each i,
    "Close" on the ×, and "Page 1 of 2" are control labels, not copy.
- **Rounds gets no "i"** (2026-11-11, "1a" on the Design Lead's three questions): the Rounds
  stepper on Create league › Draft stays a label and a number, with nothing behind it.
- **Cut the league-name line** (2026-11-11, "3b cut"): "Don't worry. You will be able to
  change this later." under Create league's League name field goes. Nothing replaces it.
- **No draft order card while it waits, at 4 or more** (2026-11-11, "B" on
  `#call-waiting-card`, shown A the "DRAFT ORDER · WAITING" card with only its label, as the
  sweep left it, and B the card hidden): on the League tab before the draft, once 4 or more
  managers have joined, there is no draft order card until the order exists; the countdown is
  followed by your queue. When the order is set (an hour before the draft) the order card
  appears in its place, as before. Below 4 the card still shows "N of 4 managers" (what is
  blocking), as it does today; it has no progress bar (the board drew one by mistake; corrected
  2026-11-12, at the build gate). No new words.

## Scoring and standings

- **Dollars decide.** Dollar gain decides every matchup in every stake mode; percent is
  only the tiebreak. The UI shows the metric that decides the winner, via one shared helper.
  - **Level means level as shown** (the Planner's reading, 2026-12-21; not a ruling of
    his). A matchup is decided on the figures a manager sees: dollars in cents, then the
    percent tiebreak at the two decimals the app prints. Two managers who both read
    $100.00 are level on dollars. Two who are level on dollars and both read +1.76% are
    level on percent too, so the week is a tie, or in a playoff goes to the higher seed.
    - Why: the line above says the app shows the metric that decides the winner, and his
      approved tiebreak line prints both percents ("won the tiebreak, +1.76% to +0.74%").
      A winner picked by a fraction nobody can see would make those words untrue.
    - Found 2026-12-21 by the league simulator's rubric (rule W6): the server compared
      unrounded dollars, so two managers at the same cents were split by a hidden
      fraction of a cent, ahead of the percent tiebreak.
    - Weeks already scored are not scored again.
    - **The same holds for the best-week and worst-week crests** (the Planner's reading,
      the same day). The award already shares a crest between managers level on dollars
      and percent; "level" there is read the same way, at the two decimals shown. Two
      managers who both read +$100.00 and +1.76% for the league's best week both get it.
      As built on 2026-12-21 the award compares the stored percent at full precision
      (`20261216000003_crests_award.sql`), so one of them could be left out. A small
      migration, not urgent, and not part of the scoring fix.
  - **A manager holding only cash is scored at $0.00, and can win** (the Planner's
    reading, 2026-12-23; not a ruling of his). A manager who has sold every stock and
    holds none all week gained $0.00. That figure is compared like any other: it beats a
    manager who lost money and loses to one who made some. "Had no stocks", on a finished
    week's card, means a manager who never had a stock in the league, by a pick or a trade.
    - Why: the line above says dollar gain decides every matchup, and $0.00 is the true
      gain of money that sat in cash. It is also what the app does
      (`process-week-results/user-score.ts`, `scoreCashOnlyUser`).
    - A manager in cash at the week's open and close who bought and sold inside the week
      is scored on those trades.
    - Raised 2026-12-23 by the Test Lead, from the simulator's scoring checks (rule W6).
      Nothing was broken and nothing is to be built.
  - **A week's percent gain is the dollar gain over the money put into that week's
    stocks** (the Planner's reading, 2026-12-23; not a ruling of his). The money put in is
    each stock at its entry that week: the week's opening price for a stock held at the
    open, the price paid for one bought during the week. With no money in, as for a
    manager in cash all week, the percent is 0.00%.
    - A manager who never had a stock in the league has no percent at all. None is stored
      for them, because a 0 there would be a zero standing in for nothing
      (`process-week-results/outcome-record.ts`, from
      `docs/plans/2026-11-19-matchup-outcome-reason.md`). Added the same day, raised by
      the Orchestrator from a review of the simulator's check.
    - Money from a sale that is spent again in the same week counts once for each stock
      it was in. So a manager who moved money during the week shows a lower percent than
      one who made the same dollars and held.
    - Why it is written down: the percent decides a game that is level on dollars, and no
      rule said how it is worked out. This is the app's way (`user-score.ts`,
      `calculateUserScore`), recorded so a test can hold it (rule W10).
    - A different way of working it out would change who wins a tiebreak, so it would be
      his to rule.
- **A finished week that dollars did not decide says who won and why, winner first (A)**
  (2026-11-19, the Design Lead's board `#call-tiebreak-words`, branch
  `design/tiebreak-words-1119`, shown in the Planner's chat; typed there: "A"). The line
  under a finished week's card:
  - Percent tiebreak (level on dollars): **"Paolo M. won the tiebreak, +1.76% to +0.74%"**
  - One team had no stocks: **"Chiara R. won. Sofia F. had no stocks"**
  - Playoff, level on dollars and percent: **"Tied. Luca V. advances as the higher seed"**
  - Playoff, no stocks on either side: **"No stocks on either side. Chiara R. advances as
    the higher seed"**
  - ~~Unchanged: a week won on dollars keeps "{winner} won by $X", and a true tie keeps
    "Dead even".~~ *(Both lines are cut, 2026-12-12: a finished game shows W, L or T
    beside each name; see "Matchup without the small lines". The four lines above stay.)*
  - B (the reason first, e.g. "Tied on dollars. Paolo M. won on percent, +1.76% to +0.74%")
    was not picked.
  - **The season recap row: the W and L are bold and neutral, only the money is coloured,
    and the row carries no reason (A)** (2026-11-19, the same board, then A/B mockups in
    the Planner's chat). The board offered 1 (as built: the letter coloured by the result,
    the figure by its sign, so a red "L" beside a green "+$34.04") or 2 (the same with a
    grey reason word). He took neither. His words: "I think it's going to be a little
    confusing if there's a red L and then green money... I also don't think it's smart to
    put red where there's gains... I think maybe we make the P&L red and green, but we keep
    the L's and W's not red and green and just keep them like bolded neutrals or something
    like that." Shown that idea two ways (A: neutral letters and nothing else; B: neutral
    letters plus one grey word, "L · tiebreak", "L · seed", "W · they had no stocks"), he
    typed "A". So: the letter is in the normal dark ink, bold; the figure keeps its sign
    colour; no reason word on the row; the reason is on that week's card, one tap away.
    B was not picked, so the three reason words are not approved copy.
  - Scope: the recap rows only. W and L letters are drawn in other places; the Design
    Lead lists every place they are coloured and it comes back to him as a board. Nothing
    changes on those screens until he picks.
  - **W, L and T are neutral everywhere; the won-week banner stays blue** (2026-11-20, the
    Design Lead's board `#call-result-colour`, branch `design/result-colour-1119`, PR #578,
    with real-app stills of each place today against neutral in Light and Dark; typed in
    the Planner's chat: "A and keep blue").
    - Letters, pick A: the W, L and T are bold in the normal ink, like the recap rows, in
      the three other places that coloured them by the result: Home's "Your season" tiles,
      the League › Schedule rows, and the Matchup "i" popup (the W beside the winner). The
      money keeps its green or red. B (as before: W green, L red, T grey) was not picked.
    - The finished week's banner, pick 1: it stays blue on a week you won and grey on a
      week you lost or tied. The blue is your colour, not a result colour. 2 (grey for
      every week) was not picked. *(The banner is gone, 2026-12-12; the blue is on your W
      beside your name on a week you won. See "Matchup without the small lines".)*
    - Left as they are, and not part of the pick: the bracket (winner bold, the other
      grey), the medals, money everywhere, and the standings' up and down arrows.
    - No new words.
  - Why this came up: the line used to compare the two dollar figures by itself, so a
    percent-tiebreak week read "Dead even" under a band that named a winner, and a
    no-stocks week could name the wrong side. Since #566 (2026-11-19) such a week shows no
    line. These words replace "no line" once the server records why a week was won; it
    does not today, and the phone cannot work it out from the totals. That is a plan of its
    own (`docs/plans/2026-11-19-matchup-outcome-reason.md`), so nothing here ships
    before it. He approved that plan on 2026-11-20, shown today against the plan as a
    drawing: "Yeah, I like that plan where there's the small thing underneath if in case
    of a tiebreak."
- **There is always a price for a stock, and no person ever types one in** (2026-11-17).
  Asked what the app should do when a held stock has no trade for a whole day (the case the
  2026-11-17 week-price fix leaves with no price), and shown three options (A: use the
  stock's last closing price, automatically; B: wait for a person to enter a price; C: alert
  the owner and leave the week unscored), Giorgio's words: "No. I'm sorry. There should
  always be a price for a stock. We cannot be building an app that will have a human type in
  the price. There needs to be, like, that cannot happen. There always needs to be a price
  for a stock."
  - Ruled out by his words: a person entering a price (B), and any state where a week stays
    unscored because a stock has no price (C).
  - The Planner's reading, not his words: the way to meet it is A, the stock's last real sale
    price (its most recent close) used automatically when a day has no trade. That is a real
    price, not an ask or a guess. He was told this is what A does and was not asked to pick a
    letter again.
  - Why the case exists at all, for whoever builds it: prices come from one small exchange's
    feed, where a thinly traded stock can go a day with no trade even though it traded
    elsewhere. Fuller market coverage is part of the price-supplier decision. A stock that
    has stopped trading for good (delisted) is a separate case that this rule makes
    necessary to design: its last price cannot be used for ever.
  - **Once the opening day is past, a stock with no opening price takes its most recent
    real close, however many days back** (2026-12-30; the Planner's reading of the rule
    above for a rare case, asked by the Orchestrator; not his words, not put to him, and
    he can overrule it).
    - The case, on today's hours, read by the Planner on main `28a20f9c`
      (`_shared/week-price.ts`, `snapshot-week-start/plan.ts`): a week's opening price is
      the opening day's own price on the one exchange we read, and failing that the most
      recent real close of the five trading days before it. A held stock with no trade
      on that exchange on any of those six days gets no opening price, and since the
      days are past no later run finds one. The week-start job writes nothing for a
      league until every stock has a price, so the whole league's week is never scored
      and the league never reaches its next week (the Orchestrator's account of an
      independent review; the Planner read the two files and ran nothing). How often a
      stock that can be drafted goes six days with no trade there is not known.
    - That is the state his words rule out: "any state where a week stays unscored
      because a stock has no price". Five days was the builder's limit, not a ruling of
      his: his words set no age on the last real sale price.
    - **The reading:** when the opening day is already past, so that waiting can find
      nothing better, the job looks further back and takes the most recent real close.
      For every week, not only the first. On the opening day itself nothing changes:
      the day's own price, then the five days, then the job tries again.
    - **How far back is the builder's bound, not a rule:** 60 trading days, about three
      months, as the Orchestrator proposed (the saved calendar reaches further). A stock
      past it has no opening price and its league waits, and the run says so.
    - The Planner's condition: the run's report names each stock priced this way and
      the date of the close used, so an old opening price is never silent. As built,
      the run's saved status carries "opening price from an older close:" with each
      stock and date (`olderCloseNote`, read by the Planner at `647d1eb0`).
      - *(Corrected the same evening.)* The Planner first also asked that the saved row
        keep where its price came from. It cannot: `week_snapshots` has no such column,
        and `prev_close` lives only in the run's result and log (the Orchestrator's
        correction; the Planner had not checked the table). The saved status line is
        the record, and not a lasting one: the table keeps one row per job per day, so
        a later run the same day can replace it. The run's log keeps it (the
        independent review, by the Orchestrator's account). A column would be a
        migration and is not asked for.
    - What it costs, accepted: that one stock's gain for the week is measured from a
      close that can be weeks old, so it takes in moves from before the week. One stock
      of one portfolio, at a real sale price, against a league that never moves again.
    - **Also accepted, and wider than this case: nothing in the app knows about a share
      split** (found by the Orchestrator; the Planner found no split handling in
      `supabase/functions` on main `28a20f9c` and no ruling on it here). The supplier's
      daily prices are not adjusted for splits, so a split between the old close and
      the week gives a wrong gain. That was already true of the five days; 60 makes it
      a little more likely. The same holds for a stock that splits inside a week, with
      no stand-in involved. No work on it now. It belongs with the bought-out case in
      the plan the Planner owes for what happens to a held stock when its company does
      something to its shares.
    - What it does not settle: a stock with no trade in the whole week still has no
      closing price (a close from before the week is never a week's closing price), so
      a stock that has stopped trading still holds its league. That is the bought-out
      ruling below, not built, and the plan the Planner owes.
    - It was found on today's hours and the one exchange. On the longer hours the
      week's edges are read from every exchange's trades (the price spec, section 7),
      and the build applies the longer look-back there too.
    - With it the first-week change (Trading, "A game is never scored from the draft
      price; it waits") can merge: without it that change would leave such a league's
      first week unscored, where the draft-price stand-in used to score it.
    - Built the same evening, not on main: `647d1eb0`, local, on the branch of the
      first-week change (`05044f03`) and the run-limit fix. Read by the Planner
      (`snapshot-week-start/plan.ts`): `OLDER_CLOSE_MAX_SESSIONS = 60`, used only when
      today's date is after the opening day's. Its checks and an independent review
      were still running (the Orchestrator's account).
      - Since (2026-12-31, 9:32 AM Pacific): on main with the first-week change, as
        pull request 829 (`81924ca5`; read by the Planner: `OLDER_CLOSE_MAX_SESSIONS =
        60` in `snapshot-week-start/plan.ts`). Not deployed.
      - Since (2027-01-01, about 4:48 PM Pacific): deployed, with the first-week
        change. No real week has needed an older close yet.
      - The review found no blocker, and in its 400 random price histories no stock
        that had a price before got a different one (the Orchestrator's account).
      - **Accepted, late and not stuck: a week that opens on a Tuesday.** After a
        holiday Monday (the next is 2027-01-18) Tuesday is the opening day, and the
        week-start job runs on Mondays and Tuesdays only. So the first run allowed to
        look further back is the following Monday, and the week is scored the Friday
        after, about a week late (the Orchestrator's reading of the job times; not
        seen in a run). On today's hours the whole league waits that week; on the
        longer hours only that manager's games. It takes a holiday Monday and such a
        stock together, so the longer look-back is not opened on Tuesday's last try.
  - **A stock held on Monday, sold in the week, with no trade on Friday: its league's week
    closes a few minutes after the others, and that is accepted** (the Planner's reading,
    2026-12-26; raised by the Orchestrator as STATUS item 88, with the recommendation to
    accept; not his words, and not put to him: no ruling of his changes and the result is
    right). Read by the Planner on main `98726e05`.
    - What happens. The week's close wants a closing price for every stock a manager held
      on Monday, sold since or not, and writes nothing for the league until it has them all
      (`snapshot-week-end/close.ts`, `buildCloseWork`). Friday's first two tries, at 21:05Z
      and 21:10Z, find no price for a stock with no trade that day. The third, at 21:15Z,
      takes that stock's most recent real close from the same week
      (`weekEndPriceRequest`). A quiet stock still held on Friday waits the same way.
    - The result is right. A stock sold in full is scored from its sale price
      (`process-week-results/user-score.ts`), so the closing price put on its row moves no
      figure.
    - Why the sold stock is not simply left out. The scorer counts a manager as closed only
      when every one of their rows has a closing price (`userWeekEndPricesComplete`). Left
      out of the close alone, that manager would not be scored at all. Both would have to
      change, inside the rule that never closes a week in part, to save ten minutes.
    - What it costs. That league is scored at a later run the same evening: the 21:15Z run
      if the close lands first, else 22:00Z (from the job times; not seen in a run). Never
      a week late, and no screen promises a time (rubric W3).
    - On the longer hours a week's closing price is the stock's last trade of the week
      (price spec, section 7), so this is a case of today's hours. Not read in the code
      for the longer hours.
  - **A missing number never shows as zero** (2026-11-18, on build 1.3.0 (17); typed in the
    Planner's chat). On his phone, the card for NVTS in the league test_081126 read "Week
    gain $0.00 / 0.00%" while the same card showed the stock down 4.21% that day. His words:
    "That Navitas thing is an issue because, as I mentioned, this app is going to be basing
    people's performances based off of the real market data. We can't have instances where we
    just don't have anything for something. We can't allow there to be, when there's a real
    stock that's down a certain percentage, it's just to be a zero. That's one of the things
    where we need to have a fallback to where it can still figure out what the amount is or
    something like that, because that's going to be an integral part of this app."
    - What the zero was, by the code: the card shows $0.00 and 0.00% when the league-week
      has no starting price recorded for the stock
      (`apps/mobile/lib/game/playerCardModel.ts`, `stockWeek`: a missing entry becomes 0). The
      Portfolio and manager-portfolio week rows read the same value.
    - Why the entry was missing here, found the same day from a read-only query he ran:
      test_081126 is an old Duration league. A Duration league has no weeks, so the server
      records no weekly prices for it by design, and the app showed week figures anyway.
      Matchup leagues are not hit by this cause. The fix: a league with no weeks shows no
      week figures, and a matchup holding with no recorded start shows "–", never zero.
    - **On Matchup, an unpriced stock shows a dash on its row, and the team's total is the
      total without that stock** (2026-11-19; shown the real screen at L, at his size and in
      Dark, PR #547; typed in the Planner's chat). The build had the row's figure as "–" and
      ALSO the team's total as "–" (the Planner's spec, so that a total leaving a stock out
      was never shown as the team's total). Asked whether a dash for the total was
      acceptable, his words: "row has the dash but up top accounts for total without that
      stock".
      - So: the stock stays in its slot with "–" where its figures go, and the total at the
        top is the sum of the stocks that do have a price. The total is a number, never a
        dash.
      - The Planner's reading, told to him and not his words: with both totals shown again,
        the line under the card that says who leads and by how much shows again too, worked
        out from those totals.
      - CORRECTION, the same day: the Planner also told him this matched how the server
        scores such a week. It does not. The server does not leave the stock out; it refuses
        to score the week until every holding has a price, and retries
        (`scoring-eligibility.ts`, `process-week-results`, `snapshot-week-end/close.ts`). So
        a posted week always includes every stock, and only the LIVE total during the week
        leaves one out. Told this, his words: "yes, i want the running total to not be zero
        if there is an issue with one stock." The ruling stands, for the live screen.
      - **The same ruling covers a stock that has not traded yet when a week starts in
        the longer hours** (the Planner's reading, 2026-12-21; not his words, and not put
        to him). Such a stock has no starting price until its first trade (price spec,
        section 7). Until then its row shows "–", its manager's total is the total of
        their other stocks, and the line that says who leads is worked out from those
        totals. Ruled out by his words above: a total of $0.00 for a manager who has a
        stock with a figure, and a dash in place of the total. The Planner first
        recommended that dash, on 2026-12-21, without reading this entry, and withdrew
        it the same day. For this
        the server records each stock's starting price as it arrives; no manager is
        scored and no week is closed while one of their stocks still waits.
        - **When every one of a manager's stocks is waiting, the total is $0.00** (the
          Planner's reading, 2026-12-21, after the app change was built; not put to him).
          It is the sum of no figures, and it is what the app already shows when none of
          a manager's stocks has a live price (`lineupLedger.pricedTotal`). His two
          rulings leave nothing else: the total is a number, never a dash. Each row
          still shows "–".
        - **The notice below is not raised for a waiting stock** (the Planner's reading,
          2026-12-21; it reverses "the notice shows as approved", written earlier the
          same day). Three reasons. He approved its words for "an issue pulling the
          price of a stock", and a waiting stock can have a live price, so "isn't
          loading" would be false. The app cannot tell a stock that waits from the
          minutes at every week's open before any starting price is recorded (under
          today's hours, from Monday 9:30 AM New York time until the 14:35Z job has run;
          on the longer hours, the first twenty minutes or more; the Orchestrator's
          account), so the notice would show to everyone every week while nothing is
          wrong. And a pick covers what was boarded. So in those minutes every row shows
          "–", both totals are $0.00 and there is no notice. Before this change the same
          minutes showed $0.00 and no stocks at all (the Orchestrator's account of main).
          A stock that waits AND has no live price is named by the notice as before, for
          the live price.
        - **Home says nothing for a waiting stock** (same reading). "1 holding counted at
          cost (no live price yet)" is for a stock with no live price and would be false
          here. Home's week figure leaves the stock out, as Matchup's total does.
        - **Accepted, not fixed** (the Planner's ruling, 2026-12-21): a waiting stock that
          is sold and bought back before its starting price arrives is left out on My
          matchup and still counted on Home and All matchups, which do not read the
          league's trades. Main already has the same difference for a partly sold stock
          with no live price. Both are rare. A server field would close them; it is not
          planned before `price_ready`.
        - **Closed 2026-12-28: no words.** The question was whether a stock waiting for
          its starting price should carry any words at all, on Matchup or on Home, and
          which. He was shown "Just a dash, no words" in the copy summary and answered
          "yes, keep them all as they are" (Direction). The two screens were not named to
          him; the dash with no words is the same on both.
    - **A notice at the top of Matchup while a price is missing** (2026-11-19; his idea,
      then A/B mockups for the wording and the colour, in the Planner's chat). His words:
      "maybe what we do is we put a small info/warning banner at the top of the matchup page
      if there is an issue pulling the price of a stock to let the user know", and, on the
      first wording shown, "i think the banner needs to say something about arent loading
      right now and we are working to update it or something. so the user knows we are being
      proactive. and that the total will be updated with that when its done".
      - *(2026-12-12, "The rest of Matchup": the second sentence of each wording below is
        cut. The notice is the first sentence alone. He was told it was his own wording.)*
      - Approved copy (wording "A"): **"Prices for AAPL and JPM aren't loading right now.
        We're working on it, and the totals will update when they're back."** With one
        stock: **"The price for AAPL isn't loading right now. We're working on it, and the
        totals will update when it's back."** The stocks are named, not counted.
      - **Three or more stocks: the notice does not list them** (2026-11-19, typed in the
        Planner's chat after the two wordings above were approved). His words: "if its more
        than two we should just say something like we are having issue with multiple stocks
        or whatever. make it plural and general". One stock and two stocks stay named, as
        above. Approved copy: **"Prices for multiple stocks aren't loading right now. We're
        working on it, and the totals will update when they're back."** His words on it:
        "that wording is good, approved".
      - Where and when: under the "My matchup | All matchups" switch, above the totals;
        only while a price is missing during the week; never on a scored week.
      - Colour (pick "A"): the app's teal accent as a soft tint, with an info icon. Not
        yellow. His words: "maybe we put it in a color that matches our theme. we should
        have a select color palette and yellow doesnt really go with it". B (the app's
        neutral grey-blue) was not picked. The Design Lead sets the exact shades and Dark.
      - Told to him: "We're working on it" is true as the app and the server retrying by
        themselves until the price arrives; nobody fixes it by hand.
    - **Yellow is not part of the theme; the Design Lead audits where it appears**
      (2026-11-19, the same message: "A, and yes have the design lead audit the yellow").
      The palette has a yellow for warnings today (`warnTint`, `warnText`), used on the
      "The draft can't start yet" card among others, which he called a "big yellow box" on
      2026-11-09. The audit lists every use and comes back to him as a board of each one in
      the palette's own colours. Nothing changes on those screens until he picks.
      - **The pick: A, the teal tint** (2026-11-19, the Design Lead's board `#call-yellow`,
        PR #569, with real-app stills of today / A / B in Light and Dark shown in the
        Planner's chat; typed there: "A"). Every yellow warning takes the accent's soft
        tint with its words in teal, the same family as the Matchup price notice. It covers
        the five kinds of place the audit found: the refusal panel (on 13 screens), Home's
        "The draft can't start yet" card (fill, edge, small label and the Playoff teams
        stepper's ring), the stake-mode note in League settings, "TBD" on the Draft time
        row, and the draft search's "NOT DRAFTABLE" / owned badge. B (neutral grey) was not
        picked; in the stills its grey-edged refusal looked like the outlined button under
        it. No new words. Left as they are: the gold medal and the Property category's
        amber, since neither is a warning.
      - Told to him with the pick: with A a refusal and an information notice are the same
        colour, so the words carry the difference.
    - Ruled out by his words: any figure that reads as "flat" or "zero" because the app has
      nothing to compute it from.
    - The Planner's reading, not his words: where the week's starting price was not recorded,
      the app works the figure out from market data (the week's first real price, and failing
      that the last real close), on the server, the same for every manager. For a stock that
      has stopped trading, its last real price stands for as long as it takes; that also
      answers the delisted case above for what a manager sees. He was told this in plain
      words and not asked to choose a mechanism.
  - **A held stock whose company is bought out is sold for the manager (B)** (2026-11-24,
    typed in the Planner's chat in answer to a drawing of two options, after he asked for
    the question to be explained again: "B"). The case: a manager holds a stock, the
    company is bought, and the stock stops trading for good (Kellanova, bought by Mars).
    - **B:** on the day it stops trading the app sells the holding at its last real
      price. The money goes back to the manager's budget, the slot is open, and the
      manager is told. A (the holding stays in Portfolio at its last price, reading "No
      longer trades", until the manager sells it) was not picked. The Planner's
      recommendation was B: A leaves a price on screen that never moves again, against
      his rule that a price shown is never an old one, and a bought-out stock does not
      come back.
    - **The words shown with B:** "Kellanova was bought out" and "Your K was sold at
      $83.44. That slot is open." His answer named only the letter, so they are treated
      as approved with the pick and go in the next copy summary for him to strike. A's
      "No longer trades" is not used.
    - This narrows the Planner's reading just above ("its last real price stands for as
      long as it takes"): the last real price is what the holding is sold at, and it
      stands only until that sale.
    - **What was asked, and so what B covers:** a company bought out, the stock gone for
      good. In the Planner's reading that includes a company merged into another, since
      its stock stops trading the same way; the holding is sold, not turned into the
      buyer's shares (another manager in the league may own those).
    - **Not asked, and not covered by B:** a company that only changes its ticker (the
      holding should carry on under the new one, because the real shares do; whether that
      can be built waits on a check of the price supplier); and a stock that stops
      trading for another reason (the words "was bought out" would be false for it).
    - Not built. The plan for it is an addition to the self-fixing plan, the Planner's to
      write and his to approve.
  - **A price shown to a manager is the stock's current price, never an old one and never
    missing, however rarely the stock trades** (2026-11-18; typed in the Planner's chat).
    Asked what a buy should do for a thinly traded stock whose most recent trade on our data
    source is from an earlier day (A: refuse the buy until it trades today; B: fill at that
    last price, as the app does now), he picked neither. His words: "So this is another area
    why we can't be showing a stock price that is a day old. If someone, it doesn't matter
    how rare the stock is, if someone searches up a stock and they look for it and they want
    to buy it, it needs to show an accurate representation of what that price is. So
    question one is this repeated thing of, we cannot be showing incorrect numbers on stock
    prices. We cannot be showing old, or we cannot be showing, just have nothing for a stock
    price. That just can't happen."
    - Ruled out by his words: a displayed or filled price that is a day old; a refusal or a
      blank because the app has no price; any stand-in.
    - What this means, and it is the Planner's reading: the rule cannot be met by code on
      the current data. Prices come from one small exchange's feed, on which a rarely traded
      stock can go a day or more with no trade while it trades elsewhere. The fixes of
      2026-11-17 and 18 (#505, #513, #514) made the app use only real prices, but for such a
      stock the newest real price it can see is still old. Meeting his rule needs a
      full-market price feed. That is the price-supplier decision, with a monthly cost and
      display terms, and this ruling makes it the next thing to bring him.
    - Until a full-market feed is in place, the buy path stays as it is (no lone bid or ask,
      the last real trade). That is known not to meet this rule for rarely traded stocks,
      and nothing should be built that papers over it.
    - It reaches the Stocks list he approved the same day: a row may not show the stored
      price, which can be up to about two trading days old. The plan is revised so rows show
      a current price or the list waits for the feed (see the plan).
    - **Said again, a month later: "that should not happen"** (2026-12-18, typed in the
      Planner's chat, after he approved building the price work). Asked "when someone taps
      Buy, or a claim runs, and the app has no current price for that stock at that moment,
      what should happen?", his words: "I mean, that should not happen. Like, no one should
      go to get a stock and there not be a price. How? Like, we need to build out to where
      that doesn't happen. If I go on any other app related to this stuff and I look up a
      stock, the price is going to be there. If I go online and look up the stock, the
      price is going to be there."
      - So the case gets no behaviour of its own to design. It is to be built out of
        existence, as the rule above already says.
      - The Planner's reading, told to him the same day. The price work he approved that
        day does not do this: on the present price plan it makes every stock show its
        latest real price with its time, and it stops a buy at a price that is not
        current, which is the "no live price" case he is ruling out. It is the safety net
        he was told of on 2026-12-03 ("No fresh price, no trade" stays as a safety net
        under any feed). What removes the case is the kind of feed he picked just below
        (a calculated price for every stock), and that waits on his word to send the
        enquiry.
      - Measured the same day, inside the regular hours: IX traded on every exchange from
        9:30:01 AM Eastern while the one exchange the app reads had no trade until
        9:43:31 (the price spec, section 2). So the gap is not only a night-time one.
      - **No enquiry for now** (the same day, his next message, after the Planner offered
        to write the enquiry for him to send): "So, is there no way for us to, when a stock
        price is missing, like how does if I Google it, how does that appear? If I go online
        and just look it up, right? Is there no way to connect to Yahoo Finance or somehow
        leverage Google to figure this out without I don't want to do this inquiry stuff
        right now."
        - So the enquiry stays unsent, as on 2026-11-19, and nobody contacts a supplier.
        - **Asked again, and no** (2026-12-25, about 3:08 PM Pacific; typed in the
          Orchestrator's chat; relayed to the Planner and checked against that chat's
          transcript). After his "get the price ASAP" on claims (Trading, "A manager's
          first choice comes first"), the Orchestrator set the free source beside a paid
          one and asked "Do you want me to draft that supplier email for you to read and
          send?" His word: "No".
          - So nobody contacts a supplier, the free source stays, and claims are built on
            it. Suppliers are not put to him again unless he raises them.
          - Not answered by it: whether the free source is enough to make the switch to
            the longer hours. That is still his.
        - Answered to him the same day: Yahoo and Google offer an app no way to take their
          prices, and their terms do not allow it; what they show is licensed from the
          same kind of supplier. What the app can use with no enquiry is the all-exchange
          data it already receives 15 minutes late (measured that day; the price spec,
          section 2).
      - **Settled the same day: a stock without a price says it can't be traded right
        now, and that is all** (his next message, typed in the Planner's chat, after the
        Planner proposed a buy that goes through at once and is priced 15 minutes later):
        "I think overall though, like this idea of, oh, what happens if a price isn't
        showing? Throughout all the testing of this app, and I've never ran into that
        problem. I understand we're trying to cover some edge cases, but I don't think we
        need to be spending so much time deliberating on something like this. If someone
        wants to look up a stock and we just don't have a price for it, it should simply
        say that like, it can't be bought or sold right now. It's like awaiting a price or
        something like that. Just give them a little thing that says it's unavailable.
        Don't let them try to do it if we don't have the actual price."
        - This is the state he picked on 2026-12-05 and that build 18 holds: the stock
          shows its last trade and its time, "Buying waits for a live price.", and a tap
          that reaches the server reads "{SYMBOL} has no live price right now." Buying and
          selling are both stopped. His "or something like that" is read as leaving those
          approved words in place; no new words are written.
        - Not taken: the Planner's buy priced 15 minutes later. No plan is written for it.
        - How to work, from the same words: no more deliberating on this case, and no
          further questions to him about it. The price work is built as approved.
        - **A lookup makes the app go and fetch that stock's price; and "try again"**
          (his next message): "There should maybe be like a try again later message as
          well. But one thing we should have is that if someone goes to search for
          something and it's not there, that should flag to our app to then go and try to
          retrieve that price, right? So like, let's say there's 100 stocks that we don't
          have a price for. Someone goes and looks for one of them. We should make a
          concerted effort to find that price."
          - Both exist, read in the code on `main` @ `3c2421d6`, not tested by the
            Planner. Opening a stock asks the supplier for that one stock at that moment
            (`quote/index.ts`, `fetchFillPrice`), and a search prices its results by a
            request made then (`symbols-search/index.ts`); neither shows a stored price.
            The refusals carry a Try again button and the words "We can't price
            {SYMBOL} right now. Try again shortly." (`moneyCopy.ts`, `refusals.ts`).
          - What the price work adds to "a concerted effort": the lookup tries every
            source the app can read, in order, before it calls a stock waiting (the price
            spec, section 4). Today it asks one exchange's data only.
  - **The kind of price feed: a calculated price for every stock (A)** (2026-11-18; a
    three-way comparison in the Planner's chat, from
    `docs/research/2026-11-18-full-market-feed-options.md`). Shown A (a price worked out each
    second from the whole market: never a day old, never missing, but an estimate and not
    one actual trade; list price about $250 to $1,000 a month, flat), B (real trades from
    every exchange, 15 minutes late; about $1,250 a month and up; a stock with no trade for
    hours still shows an old price) and C (real trades from every exchange, live; $3,000 or
    more a month plus about $3 per player; the same old-price gap; every player must declare
    they are not a finance professional), he picked **A**.
    - What the pick is: the KIND of feed the app moves to, chosen because it is the only one
      of the three that meets both halves of his rule above.
    - What the pick is NOT: a supplier, a contract, or a go-ahead to spend. He was told the
      prices were published list prices not confirmed with any supplier; that the right to
      show prices to players must be in writing first; that a week's test on rarely traded
      stocks comes before committing; and that one supplier's terms may require deleting its
      data when the plan ends, which matters because the app stores prices for scoring.
    - Told to him and not objected to: the cheaper upgrade of the current supplier does not
      work (its $99 plan covers the whole market but its terms are still personal use).
    - **Prices are shown only inside the app, to signed-in players; no supplier is contacted
      yet** (2026-11-19; typed in the Planner's chat). Asked whether prices should ever
      appear on a public web page, and whether to send the Planner's draft enquiry to the two
      low-cost suppliers (Tiingo, Intrinio), his words: "only inside the app, we wont send
      out yet ill ask when ready".
      - So an enquiry or a licence asks for in-app display to signed-in players only. The
        public web ticker for signed-out visitors is not part of what a supplier is asked
        for.
      - Nobody sends the enquiry or contacts a supplier until he says so. It is his to send.
    - Not decided: which supplier; when to start paying; whether scoring uses the same
      calculated price or the day's official open and close.
- **A Duration league is won by dollars too** (2026-11-11: "dollars, confirmed", confirming
  DR-001's "Duration (single long window, best total dollar return)", 2026-08-08): the
  biggest dollar gain at the end of the league wins, in every stake mode. Duration scoring
  is not built yet (the server sets only the start and end); its tiebreak and standings are
  for the plan.
- **Duration is hidden in Create league until it is built** (2026-11-11). Create league
  offered Duration while nothing on the server scores or ends a Duration league, so one
  created today would never have a winner. Shown two ways, A hide it (Create league offers
  only Matchup) and B show it greyed out as coming soon, he picked "A". Duration comes back
  when its scoring is planned, built and verified. The Planner's reading, not his words: the
  server refuses to create a Duration league as well, so the block does not rest on the app
  alone; Duration leagues that already exist are left as they are.
- **The League type card stays, with Matchup alone** (2026-11-11, "A" on the Design Lead's
  board, shown A keep the card with Matchup alone, B a fixed line "League type · Matchup",
  C drop it): Create league › League still shows "League type" as the option card, with
  Matchup as its one option, already selected, and its "i". When Duration comes back, it
  rejoins the same card. No new words.
- **"Season gain"** = regular-season `points_for` only. In the playoffs it stays at the
  final regular-season total.
- **Ranking** (standings = playoff seeding, one order, computed only in SQL
  `league_standings_ranked`): (1) win % = (W + 0.5·T)/GP, byes excluded, 0 GP = 0%;
  (2) a balanced mini-league head-to-head among the tied, only if every pair met equally
  often; (3) season gain; (4) joined_at; (5) user id.
- **Once the season is over, medals follow the playoffs** (2026-10-10, option A, board
  `#call-medals`). The finished season's "Final standings" put the champion 1st (gold,
  "Champion"), the Final's loser 2nd (silver, "Runner-up"), and the better-seeded of the
  two semifinal losers 3rd (bronze); everyone else keeps their regular-season place.
  Records and season gains stay the regular season's, and the Playoffs tab keeps the
  seeding. League › History and the season-complete card show the same medals.
- **Regular-season byes = no result**: neither a win nor a loss, and not counted in games
  played. No explanation of byes, just a short notice when members/weeks produce uneven
  byes.
- **League's two load failures** (2026-10-13, approved by Giorgio as written, relayed by the
  Orchestrator during the W4 League build): History reads "Your league's history didn't
  load." and Playoffs reads "The bracket didn't load.", each beside the existing "Try
  again". (Before, a failed read left the segment blank.)
- **The league list's load failure** (2026-10-14, Giorgio approved, relayed by the Orchestrator
  during the gn-sweep): when the read of your leagues fails, Home and League read "Your
  leagues didn't load." with "Check your connection, then try again." and "Try again" (one
  string, shared by both). "No leagues yet" shows only when that read succeeds with no
  leagues. (Before, a failed read said "No leagues yet" with Create / Join.)
- **A leaguemate's team opens from the standings and the matchup** (the Planner, 2026-10-16,
  F5 of the W8 tap-through; Giorgio has a veto), verbatim: "B, wire it. The standing rule
  'league features follow fantasy football' decides this: ESPN, Sleeper and Yahoo all open
  another manager's full team from the standings (and from the matchup header), and within a
  league rosters are public by convention; holdings are already visible here ('Owned by …'),
  so a read-only full view of a leaguemate's team exposes nothing new (only leaguemates, per
  the profile-visibility rule; it's a member-gated read). Entry points, two: (1) tapping a
  manager's row in League › Standings (and in Home's standings excerpt via the same
  ManagerRow); (2) tapping the opponent's avatar/name in the Matchup scoreboard header. Your
  own row opens your Portfolio tab instead. Nothing else links there; the deep link stays on
  the resume allow-list."
  - **Its words** (the Planner, same day): "View {name}'s team" / "View your portfolio" for
    VoiceOver; "{name}'s team didn't load" (no name known: "This team didn't load") with "Try
    again"; the screen's title is the manager's display name. A name ending in "s" still
    takes "'s" ("Francis's team").
  - **How the entry points behave** (Design Lead, 2026-10-16; the screens look the same at
    rest, so no A/B):
    - **Home's standings excerpt** is no longer one button. Its header (the title, "Through
      Week N" and the chevron) opens League › Standings, with its tap area grown to 44pt and
      the layout unchanged. Each manager row opens that manager's team, and yours opens your
      Portfolio. No chevrons on the rows; every row behaves the same, bots included.
    - **The Matchup scoreboard:** the WHOLE half is the button, not only the avatar and name
      (a far bigger target; tapping the score beside a name never does nothing). Your half
      opens your Portfolio. The lead line under the halves stays plain text. A "Bye week" half
      and the compact boards in All matchups open nothing.
    - **League › Standings** rows open the team the same way.
    - **VoiceOver:** a row or half keeps its content as its label (rank, name, record and
      season gain; or name and total), is a button, and carries the Planner's words as its
      action ("View {name}'s team" / "View your portfolio").

## Home and Portfolio

- **Home shows only the selected league**, with the league pill ("+N" hint) to switch.
  There's no "your other leagues" row.
- **Home without the small lines, approved as drawn** (2026-12-12; typed in the
  Orchestrator's chat, relayed to the Planner and checked against that chat's transcript:
  "yes remove it, and yes to home"; "yes to home" answers the Design Lead's board
  `#call-lean-screens`, frozen at `design/number-gap-1211` @ `1547ff05`). The board is one
  design, not options, drawn after his words of the same day against small lines and sub
  headers ("Home loses four small lines"). In season, Home is now:
  - *Where the boards are.* The branch `design/number-gap-1211` is local only and is never
    pushed, so its commits (cited here and in the rulings of 2026-12-11: `cffdc971`,
    `7256100e`, `357a2092`, `1547ff05`, `42649af9`, `dbf55ce3`, `5132828e`) do not exist on
    GitHub. The same boards, with their build notes, are on **`design/lean-screens-1212`**,
    first as the one commit `8ea545ce`. Read them there.
  - **The value, then the gain line.** Nothing above the value. The gain line is unchanged
    ("season gain", "· +$Z today", "since the close").
  - **This week's card with no heading and no lines under the scores.** Each half is the
    Matchup scoreboard's: the crest and the total, then the name on the outer edge, no
    "vs". Under them, the bar that shows who leads. Gone: the "This week" tag, the "Live" /
    "Market closed" / "Final" chip, the arrow, and the lines that said who leads and by how
    much, when the week ends or resumes, who won, and when the next week starts. The card
    is still one button to Matchup.
  - **The week tiles with no heading.** "Your season" goes. This week's tile now carries
    the week's state: "Live" while the market is open, **"Closed"** while it is not (a new
    word; it replaces the card's "Market closed" chip), and once the week is scored, the
    letter and your amount like every played week.
  - **In the playoffs,** a playoff week's tile is labelled with the round's name ("Wild
    card", "Semifinals", "Final") in place of "Wk 12".
  - **A week level on dollars and decided on percent:** the card shows the two equal
    totals, and that week's tile says W or L.
  - **Before the season:** the value alone, and a card with the two teams, no scores and no
    bar; the week's opening stands where the bar does ("Mon 2:30 PM GMT", in the phone's
    zone). If the time cannot be read, the two names only.
  - ~~**A bye:** "No matchup this week" stays; the line under it for the next week
    goes.~~ *(Replaced the same day by "The rest of Home": no card on a bye; the tile
    says it.)*
  - **The standings rows with no heading.** "Standings", "Through Week N" and the arrow go.
    A row still opens that team. The full table is on the League tab.
  - 24 pt between the value, the card, the tiles and the rows.
  - **Told to him in words before his yes** (the Orchestrator's account): the "Your
    season" heading goes (his wording of 2026-11-03); "Closed" is a new word; this week's
    tile shows its amount once final; the "Standings" heading goes, and with it the tap to
    the full standings; the playoff round is on that week's tile; before the season, the
    two teams and "Mon 2:30 PM GMT"; Home no longer says when the next week starts or how
    long the season is.
  - **On the board, not said to him in words:**
    - The pre-season card reverses his "A" of 2026-12-05, the line "Scoring starts Sun
      6:00 PM PT." The board's note says so.
    - Home no longer says when the running week ends or when trading resumes ("Ends Fri
      9:00 PM GMT", "Resumes Thu 2:30 PM GMT"), nor, in words, who leads and by how much.
      The two totals and the bar show the lead; the week's end is on no part of Home.
      **Told to him after his yes** (the Orchestrator's account, the same day): Home also
      stops saying when the week ends or trading resumes; the "i" on Matchup still gives
      the week's hours.
    - A fact, checked in the app's code on main: no screen prints when the running week
      ends except Home's card. Matchup does not. The week's hours are on the first page
      of Matchup's "i" ("Your week runs Mon … to Fri …"), and nowhere else once this is
      built.
  - **What it reverses,** each marked at its own entry: the "Your season" heading and its
    tap to League › Schedule (2026-11-03); "this week's tile never repeats This week's
    score" (2026-11-03), which now holds only until the week is scored; the Standings
    card's tap to League › Standings ("A calm Home", 2026-10-12); and "Scoring starts …"
    (2026-12-05).
  - **Not drawn, so not covered by his yes;** these stay as built until he sees them: a
    week being scored, an opponent not set yet, a stock with no price, Home before and
    during the draft, a finished season, a bye week as a whole, and a team out of the
    playoffs.
  - For the build, the Design Lead's notes, not his words: VoiceOver still says the week,
    both totals and who leads or won on the card, and the rows keep "Standings" as their
    spoken name; the row of tiles opens with this week's tile fully in view at every text
    size, because the tile now says the state.
- **The rest of Home, the same way** (2026-12-12; typed in the Orchestrator's chat, relayed
  to the Planner and checked against that chat's transcript). Asked "the rest of Home's
  screens: yes, or what should change?" on the Design Lead's board `#call-lean-home-more`
  (`design/number-gap-1211`, drawn at `dbf55ce3`; now on `design/lean-screens-1212`), he
  answered: "yes to the rest of home".
  The board draws the Home states that "Home without the small lines" left out:
  - **A week being scored:** the card keeps its two names with grey blocks where the
    scores go; "Results post a few minutes after Friday's close." goes; this week's tile
    reads "Scoring".
  - **A playoff opponent not set yet:** the other side is a dashed circle and "To be
    decided" (the bracket's own words); the line under it goes; the tile has the round's
    name.
  - **A stock with no price:** one line under the gain, in the app's own words ("1 holding
    counted at cost (no live price yet)"), stays. The card says so itself only when it is
    the opponent's stock that has no price and all of yours do; never both.
  - **A bye, a playoff bye, and out of the playoffs:** no card. That week's tile says it
    ("Bye"; the round's name and "Bye"; the round's name and L). "See the bracket" goes;
    the bracket is on the League tab. This replaces the bye line recorded under "Home
    without the small lines" earlier the same day.
  - **Missed the playoffs:** the headline "Missed the playoffs" stays, because no tile
    says it.
  - **Past playoff weeks:** their tiles carry the round's name too.
  - **Before the draft:** the "Draft" tag goes and the word joins the date under the
    countdown ("Draft Mon, Dec 14 · 5:40 PM GMT"). "Members" and "4 of 6 joined" go; each
    open seat is a dashed circle. The "Invite code" label goes while Share sits beside the
    code; ~~in a full league, with no Share, the label stays.~~ *(Replaced the same day
    by "The last of Home": with no Share, the code's row is not on Home.)*
  - **During the draft:** the tag and the chip go. On your turn: "You're on the clock" and
    the clock, big, and nothing else. Otherwise the headline is "You're up in 3 picks".
    "Your team so far", "1 of 6" and the "Rd N" labels go; the filled and empty slots say
    it.
  - **A finished season:** "Season complete", "You won …" and the four labelled tiles go.
    Home is "Champion" or where you finished, the season gain as Home's own gain line, the
    final standings, and "Run it back" as a button by itself. If the place is not proved
    yet, "Season complete" is the headline.
  - **Told to him in words before his yes** (the Orchestrator's account): before and
    during the draft the headings go (the countdown, who has joined, your picks; on your
    turn "You're on the clock" and the time); on a bye or out of the playoffs the extra
    card goes, with "See the bracket"; a finished season is "Champion" or where you
    finished, the season gain, the final standings and "Run it back", and the best week,
    the record and the playoff result leave Home (they are still in the final standings
    and in Matchup's past weeks); "1 holding counted at cost (no live price yet)" stays.
  - **On the board, not said to him in words:** the week being scored; the opponent "To be
    decided"; "Missed the playoffs" kept; the invite code without its label; and, found
    by the Planner in the drawing, that on your turn Home's card no longer shows the round
    and the pick number ("Round 2 · Pick 5"). The draft room's own card still does (his
    words of 2026-10-13 were about that card). **Told to him after his yes** (the
    Orchestrator's account, the same day): on your turn Home no longer shows the round and
    pick number, and the draft room still does.
  - **Approved later the same day** (see "The last of Home"): the states on the board
    `#call-lean-home-last`, which he had not seen when he said this yes:
    a postponed draft, no draft time, the draft order card, the renewal cards, and the
    loading and failure screens.
  - For the build, the Design Lead's notes, not his words: VoiceOver keeps every cut fact
    (the round, the seats, "Season complete", "Invite code"); and the row of tiles must
    open with this week's tile, or the last one played, in view at every text size,
    because on a bye or after a loss that tile is the only thing that says so.
- **Matchup without the small lines: a finished game shows W or L beside each name**
  (2026-12-12; typed in the Orchestrator's chat, relayed to the Planner and checked against
  that chat's transcript). Asked "Matchup without the small lines: yes, or what should
  change?" on the Design Lead's board `#call-lean-matchup` (`design/number-gap-1211`, drawn
  at `42649af9`), he answered: "i liked the cleaned up version presented"
  - A reading, the Orchestrator's, which the Planner shares, his to overrule: that is a
    yes to the board as drawn. He named nothing to change.
  - **What the board draws,** on a finished game, in My matchup and in All matchups:
    - A small W, L or T beside each name (yours after the name, theirs before it). The
      winner's is filled; the loser's and a tie's are an outline. When you won, yours is
      filled in your blue. The letters are never green or red.
    - No band above the scoreboard: "{name} wins Week N" and the record beside it go.
    - No line under the card: "{name} won by $X", "{name} leads by $X" and "Dead even" go,
      in All matchups too.
    - **Kept:** the four lines of 2026-11-19 that say who won and why, only on a week that
      dollars did not decide.
  - During a week, My matchup is as he approved it on 2026-12-11 (the crest and the
    score, the name below, nothing under the card). The board did not draw it again.
  - **Told to him in words before he answered** (the Orchestrator's account): the "{name}
    wins Week N" banner goes, and every "won by $X" line, in All matchups too; a small W
    or L beside each name instead; "leads by $X" goes from All matchups; My matchup during
    the week stays as approved; the blue banner he picked in November goes and his W badge
    is blue instead; the tiebreak lines stay.
  - **What it reverses,** each marked at its own entry: "a week won on dollars keeps
    '{winner} won by $X', and a true tie keeps 'Dead even'" (2026-11-19); and the finished
    week's banner that "stays blue" (2026-11-20, pick 1). The blue moves to his W. "W, L
    and T are neutral everywhere" (2026-11-20, "A") stands: no letter is coloured by the
    result.
  - **Not drawn on this board; approved later the same day** (see "The rest of
    Matchup"): a bye, before the season, a week being scored, a stock
    with no price, and what My matchup shows when there is no playoff game to draw.
    - The Design Lead's answer to the Planner's question (2026-12-12, the board's note
      corrected at `5132828e`): a playoff game that is live or finished follows this
      board, and all four kept lines stay, the two playoff ones included ("… advances as
      the higher seed").
    - Left out, and on the board `#call-lean-matchup-more`, which he has not answered:
      "Your opponent is set when the {round} results post.", "Bye to the {round}" and "Bye
      this round", "Out in the {round}", "Out in the Wild card round" and "Out of the
      playoffs", and "You didn't make the playoffs."
  - **The "i" in Matchup's header stays, and so does its first page** (the Design Lead's
    build note, the same commit). Once the new Home is built, that page is the only place
    in the app that prints the week's hours.
  - For the build, the Design Lead's notes, not his words: the W or L comes from the
    week's recorded result, never from comparing the two totals; VoiceOver still says who
    won and by how much; the once-only reveal of a finished week plays on the badges; a
    name beside a badge follows the same rule as on the scoreboard (down to 11 pt, then
    two even lines, never "…").
- **League without the small lines** (2026-12-12; typed in the Orchestrator's chat, relayed
  to the Planner and checked against that chat's transcript: "yes to league", a yes to the
  Design Lead's board `#call-lean-league` as drawn, on `design/lean-screens-1212` @
  `8ea545ce`).
  - **Standings:** the row of column labels goes ("#", "Through Week N", "W–L", "SEASON
    GAIN"). The rows start under the tabs.
  - **Schedule:** "vs" and "Next" go, and so does the closing line, "Then the playoffs: 4
    teams · 2 weeks of playoffs · no byes."
  - **Told to him in words before his yes** (the Orchestrator's account): the Standings
    label row goes; in Schedule "vs" and "Next" go; the playoffs line goes, so Schedule no
    longer says how long the playoffs last or whether there are byes, while League settings
    still shows how many teams make it.
  - **What it reverses,** marked at its entry: "League › Schedule" (2026-10-05, his "A",
    "keep it"), which had next week as "vs {name} · Next" and the closing playoffs line.
    The schedule itself stays: every week in order, on the League tab.
  - **Not covered:** the draft lobby, History and the bracket.
  - For the build, the Design Lead's notes, not his words: VoiceOver keeps "record" and
    "season gain" on each standings row; and "Through Week N" was one week behind on a
    scored week, a fault the cut removes here.
- **Portfolio without the small lines** (2026-12-12; typed in the Orchestrator's chat and
  relayed to the Planner; a one-word answer, so it could not be found in that chat's
  transcript by search, though the question was). Asked "Portfolio without the small lines.
  Yes, or what should change?" on the Design Lead's board `#call-lean-portfolio`
  (`design/lean-screens-1212`), he answered: "yes"
  - **Gone:** the label over the value ("Portfolio value · includes cash"); "$1,000 per
    slot at the draft"; the "Holdings" heading and its "Value · today" label.
  - **"5 of 6 slots invested" shows only while a slot is empty.** With every slot filled
    it is not drawn.
  - **Kept:** the two gain lines with their period words ("today", "since the draft", his
    ruling of 2026-11-17), each holding's company and shares, and the market data credit.
  - **Told to him in words before his yes** (the Orchestrator's account): the four things
    that go, the slots line only while a slot is empty, and the three things that stay,
    as listed above.
  - No entry in this file required any of the lines that go.
  - **Not covered:** trade history, and the empty, loading and failure screens. Also not
    drawn, by the board's own note: Portfolio in a finished season, which keeps its
    "Final" chip beside the value (his pick of 2026-11-18).
  - For the build, the Design Lead's note, not his words: VoiceOver still says "Portfolio
    value" before the amount.
- **Stocks without the small lines, the claim sheet included** (2026-12-12; typed in the
  Orchestrator's chat and relayed to the Planner; a one-word answer, so the Planner found
  the question in that chat's transcript, not the answer). Asked whether the Design Lead's
  board `#call-lean-stocks` (`design/lean-screens-1212`) is "a yes as drawn, with no price
  on the stock you're claiming, or what should change?", he answered: "yes"
  - **Available:** a row shows the company's short name alone. The category after it goes,
    except in a league whose slots are tied to a category, where it decides what fits.
    A stock he has a claim on reads "Claimed" alone.
  - **Claims:** "PENDING" goes. A claim's row reads "Buy AMGN" over "Sell NVDA" in the same
    ink, with no grey line. When claims fill is said once, at the top, in a row labelled
    "Fills" ("Mon 2:30 PM GMT", in the phone's zone) beside his place in the waiver order
    ("Waiver order", "3rd of 6"), which is still the button to the order. In a budget
    league "From your budget" goes.
  - **The claim sheet:** each stock he could give up shows what his holding is worth (the
    whole holding at the last price; a dash while there is no price, never $0.00). The
    league's name at the top goes, and the close button moves onto the claimed stock's row.
  - **No price on the stock being claimed. Settled.** He heard the Design Lead's reason (in
    an equal-stakes league it would be one share's price, "$12.89", above holdings worth
    hundreds, and would look like a bargain), the Planner's recommendation to show it, and
    the Orchestrator's to leave it off. The question named it, and he said yes. The
    Planner's recommendation was not taken.
  - **Told to him in words before his yes** (the Orchestrator's account): each stock he
    could give up shows what his holding is worth; "League B" at the top of the sheet goes;
    Available rows show the company's short name; the category goes except in leagues
    whose slots are tied to one (he was told he picked it in November); claims read "Buy
    INFY" / "Sell TEM" with the fill time once at the top beside the waiver place;
    "PENDING" goes (he was told he kept it on 2026-12-09).
  - **On the board, not said to him in words:** a claimed stock on Available reads just
    "Claimed"; "Fills" is a new row label. Also in the drawing: "Sell" where the row said
    "Selling", and "Waiver order" with "3rd of 6" where the line read "You're 3rd of 6 in
    the waiver order".
  - **What it reverses,** each marked at its own entry: the "PENDING" label he kept
    (2026-12-09, "A"); the Available row's "name · category" (2026-11-18, "A+C"); "Claimed
    · fills Mon 9:30 AM ET" on a claimed stock (2026-10-09), on Available only, since
    Watching was not drawn; and the claim row's one grey line, "Selling KO · fills …".
  - **Not covered:** Watching, Top movers, search, trade history, the stock sheet, the buy
    and sell review, and the empty, loading and failure screens.
  - For the build, the Design Lead's notes, not his words:
    - The fill time is said once because every claim is placed for the next open. If run
      dates ever differ (after a missed run or a calendar change), the "Fills" row goes
      and each claim shows its own time at its right edge.
    - Company names are cleaned of the feed's tails ("Common Stock", "American Depositary
      Shares", "Class A Common Stock", "Limited", "Holding"); when the cleaned name is the
      ticker itself, there is no second line.
    - Two faults from his recording are fixed with it: the waiver row arrives late and
      pushes the list down; and "+" briefly opens the stock's sheet before the claim
      sheet, which then jumps taller.
- **The rest of Matchup, the same way; the missing-price notice is one sentence**
  (2026-12-12; typed in the Orchestrator's chat and relayed to the Planner; a one-word
  answer, so the Planner found the question in that chat's transcript, not the answer).
  Asked "the rest of Matchup's screens. Yes, including the shorter missing-price notice, or
  what should change?" on the Design Lead's board `#call-lean-matchup-more`
  (`design/lean-screens-1212`), he answered: "yes"
  - **Before the season:** the two crests and names, no "$0.00", and the week's opening at
    the foot of the card ("Mon 2:30 PM GMT"), as on Home. "Season starts …" under the card
    goes. If the time cannot be read, the names only.
  - **While results come in:** the matchup stays on screen (crests, names, grey blocks)
    with "Scoring…" once at the foot of the card. Today the tab is one grey word.
  - **A bye:** "Bye week" stays in the other half of the card; "Bye week · no result" under
    it goes. The same card in All matchups.
  - **The playoffs, when there is no game to show:** each is a card. An opponent not set
    yet: a dashed circle and "To be decided". A playoff bye: "Bye week" in the other half
    ("Bye to the Semifinals" goes; the bracket shows the round). Knocked out: "Out in the
    Semifinals" as a headline. Missed them: "Missed the playoffs", Home's words, in place
    of "You didn't make the playoffs."
  - **A missing price:** the notice keeps its first sentence and loses its second. "The
    price for TEM isn't loading right now." stays; "We're working on it, and the totals
    will update when it's back." goes. The same for two stocks and for three or more: the
    first sentence of each, word for word.
  - **Before the draft:** "Not started yet" goes; "Your matchups start when the draft is
    done." stays.
  - **Kept:** the "i" in the header and its first page (recorded under "Matchup without
    the small lines").
  - **Told to him in words before his yes** (the Orchestrator's account): before the
    season, the two teams and "Mon 2:30 PM GMT", no $0.00s; while results come in, the
    matchup stays on screen with "Scoring…"; "Bye week" stays in the card and "Bye week ·
    no result" goes; the playoff lines become cards ("Out in the Semifinals", "To be
    decided"); the missing-price notice keeps its first sentence and loses "We're working
    on it, and the totals will update when it's back." He was told he had asked for that
    second sentence in November, and that the Orchestrator would still cut it.
  - **On the board, not said to him in words:** before the draft, "Not started yet" goes;
    a bye in All matchups; "You didn't make the playoffs." becomes "Missed the playoffs";
    a playoff bye reads "Bye week" instead of "Bye to the Semifinals".
  - **What it reverses,** each marked at its own entry: the second sentence of the
    missing-price notice (his own wording of 2026-11-19); and "Bye week · no result" under
    the bye card (2026-10-12, `#call-mx-bye`, "B").
  - No new words: every line on this board is already in the app (the Design Lead's
    check; "Bye week" is the bye card's own).
  - **Not covered:** the season recap, and the loading and failure screens.
  - For the build, the Design Lead's note, not his words: VoiceOver keeps the cut facts
    (no result on a bye, the round, "Season starts").
- **The last of Home: around the draft and the next season** (2026-12-12; typed in the
  Orchestrator's chat and relayed to the Planner; a one-word answer, checked the same way).
  Asked "the last of Home … Yes, or what should change?" on the Design Lead's board
  `#call-lean-home-last` (`design/lean-screens-1212`), he answered: "yes". With it, every
  board of screens without the small lines shown to him on 2026-12-12 is approved.
  - **A postponed draft:** for a member the headline is "Draft postponed"; "{name} will
    pick a new time." goes. For the commissioner: one card, the headline, then what is
    wrong, then the buttons.
  - **The commissioner's card when the draft cannot start:** the deadline is the headline,
    "Needs you before 4:40 PM GMT", and the heading "The draft can't start yet" goes. With
    nothing left to fix: the headline and "Pick a new draft time", as today.
  - **No draft time:** the commissioner's card is its two buttons ("Set draft time" says
    it). A member's card keeps "No draft time yet"; "{name} will set the draft time." goes.
  - **Not enough managers:** the "Draft order · waiting" box goes whole, with its bar and
    "3 of 4 managers". "4 needed to draft" stays as the one line in the members card.
  - **The hour before the draft, with the room open:** "Draft room open · starts in" and
    "You pick 4th" go; the button says the room is open, and the order is inside it. The
    invite code leaves Home, since no one can join then; League settings still has it.
    Open seats stop showing as dashed circles in that hour too.
  - **Next season:** "Season 2" goes from the ask. After "I'm out", the "You're out" chip
    goes; the checked button says it. On the counts card "Waiting on BraveLynx31" is the
    headline; "Season 2 · running back" and the counts line go, and the counts are behind
    "See who's in". With no one left to answer, the card goes.
  - **Told to him in words before his yes** (the Orchestrator's account): "Set draft time"
    for the commissioner, "No draft time yet" / "Draft postponed" for members, who are no
    longer told who will pick the new time; not enough managers: the progress bar goes,
    "4 needed to draft" stays; next season: "Waiting on BraveLynx31" stays and the counts
    move behind "See who's in".
  - **Named to him as going against his earlier picks,** each marked at its own entry:
    - In the hour before the draft the invite code leaves Home (2026-10-13, `#call-share-
      locked`, "B", had "the invite code itself stays visible"), and "You pick 4th" goes
      from Home too.
    - The heading "The draft can't start yet" goes and the deadline becomes the heading
      (2026-11-16, `#call-blockers-card`, "A", kept the tag, the heading and the rows).
  - **In the build note only, not seen by him: one new wording.** When more than two
    managers have not answered about next season, the headline reads "Waiting on 3
    managers". Not approved; it goes in the next copy summary for him.
  - This replaces one line of "The rest of Home": the "Invite code" label no longer
    "stays in a full league"; with no Share, the code's row is not on Home at all.
  - For the build, the Design Lead's notes, not his words: VoiceOver keeps every cut fact;
    your own name under your crest takes the text shade of your colour, since the fill
    shade is too faint as text in Dark.
- **Home hero:** team value is the big number; under it "+$X (+Y%) season gain · +$Z today"
  (the percent in brackets since 2026-11-17, "Dollars and their percent" below; before that
  "+$X · +Y% season gain · +$Z today"). Home has no chart (below).
  *(The small "Your team" label and the place · record · week line that sat above the value
  are cut, 2026-12-12; see "Home loses four small lines".)*
- **No chart on Home; the matchup comes first** (2026-11-03, option A, board
  `#call-home-chart`). Giorgio on 1.3.0 (8): "I don't love the chart on the home screen... I
  don't love the dashed line up top. ...you don't really get a sense of what's going on,
  because there's not really clearly labeled axes. ...it's pretty redundant having that, and
  then the view of the portfolio page is very similar. I think the portfolio page graph is way
  more impactful and useful." His pick: "A". So, in season, Home is: the hero, then This week,
  then **"Your season"**, then Standings. The season chart and its 1W / 1M / Season tabs are
  gone from Home; the money line lives on Portfolio.
  - *(2026-12-12, "Home without the small lines": the "Your season" heading and its tap to
    League › Schedule go, and this week's tile shows your amount once the week is scored.)*
  - **"Your season"** is one row of tiles, one per week, scrolling sideways. A played week
    shows "Wk N", W / L / T and your score that week. This week's tile is outlined in your
    colour and never repeats This week's score (it says "Live" while the market is open).
    The weeks ahead show who you play. The title opens League › Schedule; a tile opens that
    week's matchup. Until a past-week matchup screen exists (Matchup shows only the current
    week today), this week's tile opens Matchup, and every other tile opens League › Schedule.
  - New strings, approved as written (2026-11-03): "Your season", "Wk 1" … "Wk 14".
- **One rule for the gap between what is inside a card or box and its border; an amount
  that will not fit drops its cents (B)**
  (2026-12-11, on build 18, typed in the Orchestrator's chat with a screenshot of Home;
  relayed to the Planner and checked against that chat's transcript): "the numbers in the
  weekly results need to be resized. this should be an audit for all boxes or cards like
  this. if the number is big like one that is 5 digits and then a +/-, the number is too
  close to the border and is weird. there should be a set formatting rule for the app about
  how much distance there is between a number or text inside of a card/box and the border."
  - What he was looking at: Home › "Your season", where a week's score such as "−$793.32"
    runs to the edges of its tile.
  - What he asked for, in his words: the numbers in those tiles resized; an audit of every
    box or card like it; and one set rule for the app on the distance between a number or
    text and the border of the card or box it sits in.
  - **Decided the same day** (typed in the Orchestrator's chat on the Design Lead's board
    `#call-number-fit`, at `design/number-gap-1211` @ `cffdc971`, and relayed to the
    Planner). Asked "A or B?", he answered: "B"
    - **The rule, the same in both options:**
      - Nothing inside a box comes closer than 8 pt to the box's edge, measured from the
        letters and not from the box's padding. Cards keep their 16 pt.
      - Amounts that sit side by side in like boxes (the season tiles, the two totals of a
        game, a column of rows) are one size: the size the widest one needs.
      - Money never wraps and is never cut with "…".
      - The season tiles go from 54 to 72 pt wide.
    - **B, picked: an amount that will not fit drops its cents.** It first gets smaller,
      down to 80% of its size and never under 11 pt. If it still will not fit, it loses
      its cents, rounded to the dollar: "−$12,793", "−$1,128". Boxes keep their size. The
      full amount stays on that week's own screen, and VoiceOver reads the full amount.
    - **A, not picked:** keep the cents; the amount shrinks to the 11-pt floor, and a row
      of tiles widens together rather than go under 12 pt.
    - **The 8 pt, a reading** (the Orchestrator's, which the Planner shares): he was told
      that 8 pt is the Design Lead's proposal and that he could name another number. He
      answered only "B" and named none, so 8 pt stands. His to change.
    - The Planner's two notes for the build, his to overrule:
      - Where two amounts are compared side by side (the two totals of a game), a pair
        that differs only in its cents must not come out looking equal. If one would drop
        its cents and that would hide who is ahead, both keep them at the smaller size.
        No earlier rule lets a result look like a tie that is not one.
      - ~~Within one group of like boxes, either every amount shows cents or none does;
        this follows from his "one size" rule for the group.~~ **Withdrawn the same day:**
        it does not follow. The Design Lead pointed out that the phone he said "B" to
        showed "−$12,793" beside "+$59.42", and the board's own words are "loses its cents,
        its neighbours keep theirs". So what he picked is that only the amount that will
        not fit drops its cents. Whether a group should never mix was then asked of him
        as its own question (next point).
    - **In a row of season tiles, cents are all or none** (the same day, typed in the
      Orchestrator's chat and relayed to the Planner). Asked "In a row of season tiles,
      when one week is too big and drops its cents, should the other tiles in that row
      drop their cents too, so the row reads '−$12,793 · −$1,128 · +$59' instead of
      '−$12,793 · −$1,128 · +$59.42'? Yes or no?", he answered: "yes"
      - This narrows the phone he said "B" to, which showed the mix: when one tile in the
        row has to drop its cents, every tile in that row drops them.
      - **Which groups, beyond the tile row: a reading, not his words.** He was asked
        about the row of season tiles and that is all his "yes" rules. The Design Lead
        extended it at the build's gate (2026-12-11, the build note on
        `design/number-gap-1211` @ `357a2092`), because at the largest text size the build
        mixed cents down the All matchups list. His to overrule:
        - A column is one group. On All matchups, every total in a week's list is one
          group. On Matchup, the stock rows are two groups: your column, and theirs.
        - A game's two totals are one group, on Matchup and on Home's "This week".
        - This replaces the Planner's wider reading of the same day ("every group of like
          boxes the number rule names"), which named no screens.
      - How it meets the near-tie note above: the two totals of a game are a group of two.
        If dropping the cents would make them look equal while they differ, the whole
        group keeps its cents at the smaller size; otherwise the whole group drops them.
        Either way the two never differ in form.
      - Two more of the Design Lead's readings from the same build note, his to overrule.
        If a near-tie pair still does not fit at 11 pt with its cents, the gap inside the
        box gives way, from 8 pt down to 4 pt, and the amount is still never cut and never
        wraps. And on a pill or a badge ("+3", the claims count) the 8 pt holds on the
        left and right only; above and below it is the text's own line height.
    - Still to come: the Design Lead's audit of every box and card, and the build. The
      distance and the fitting rule go into `design/DESIGN_DIRECTION.md` beside the card
      padding, which is the Design Lead's to write.
  - What exists to build on (the Planner's search; none of it sets this distance as a rule):
    `design/DESIGN_DIRECTION.md` has card padding 16 and the 4-pt space scale, and says
    money never wraps and shrinks to fit with a floor; the 11-pt floor covers text that
    shrinks to fit. In the code the season tile has 2 pt of side padding, so a score
    that shrinks to fit ends 2 pt from the tile's edge.
- **On Matchup, each side of the scoreboard is the crest and the score, with the name on
  its own line below (ESPN's shape)**
  (2026-12-11, on build 18, typed in the Orchestrator's chat with a screenshot of Matchup;
  relayed and checked the same way): "for the matchup tab, i dont like that fact that my
  username is along side the badge and the opponents is below. it looks weird that the
  score and name can be on different lines"
  - What he was looking at: the scoreboard at the top of Matchup. His side had his crest
    beside his name; the other side had the crest above the name, so the names and the
    scores of the two sides sat on different lines.
  - Why it happens today (the Planner's reading of the code): each side decides by itself
    whether its name fits beside its crest, and puts the crest above the name when it does
    not. A short name and a long name therefore get different layouts.
  - **Decided the same day; neither drawn option was picked** (typed in the
    Orchestrator's chat on the Design Lead's board `#call-score-sides`, with a screenshot
    of ESPN's fantasy matchup screen; relayed to the Planner and checked against that
    chat's transcript): "this is espn look, lets emulate this. badge and score then the
    longer username below"
    - The board drew two layouts. A: the crest above the name on both sides, the total
      under it. B: the crest beside the name on both sides, a long name shrinking and then
      cut with "…". He took neither and pointed at ESPN's.
    - **The rule:** on each side, the first row is the crest and the score. The manager's
      name sits on its own row below them. Both sides are always built the same way, so the
      two scores are on one line and the two names are on one line, whatever their length.
    - The Orchestrator's reading of the screenshot, which the Planner shares, his to
      overrule: the two sides mirror each other (yours crest then score, theirs score then
      crest), and each name spans its side and lines up with that side's outer edge.
    - It follows the standing rule that a league's screens are modelled on fantasy
      football (`design/FANTASY_CONVENTIONS.md`), and his 2026-10 direction that Matchup is
      "our take on that kind of fantasy football style matchup window".
    - The amounts in the two scores follow the number rule above (one size for the pair;
      nothing closer than 8 pt to the box's edge).
    - **The look, shown to him: "almost", and two lines go** (the same day, typed in the
      Orchestrator's chat on the Design Lead's board `#call-score-sides-c`, on
      `design/number-gap-1211`; relayed to the Planner and checked against that chat's
      transcript): "almost, i dont like the "ordered by wednesday closed" or "blank leads
      by X amount". once again these are instances of trying to overexplain and adding in
      these small exttra sentences everywhere. no more of that"
      - **Cut from Matchup, his words:** the line between the scoreboard and the rows,
        "Ordered by Wednesday's close" (any day), and the line under a live week's
        scoreboard, "{name} leads by $X". Both were in the app already.
      - **The layout, a reading** (the Orchestrator's, which the Planner shares, his to
        overrule): "almost" with no other objection is a yes to what the board drew. Each
        side's first row is the crest and the total, mirrored; the name is on its own row
        below, on its side's outer edge. A name too long for its row gets smaller, down to
        11 pt, then splits into two even lines; it is never cut with "…". ESPN's grey
        line under the name (the manager and the record) is not added.
      - **What the two cuts reverse.** Both lines were his own earlier picks, so nothing
        else in these rules is broken by cutting them:
        - "Ordered by Wednesday's close": his "B" on `#call-mx-order` (2026-10-12/13, "The
          row order says what it is"). The order itself, and when it changes (after a
          day's trading ends), are unchanged; only the sentence naming it goes.
        - "{name} leads by $X": his words on the direction board (2026-10-12, "I like the
          way that it says like the leads by and stuff"). Who leads is read from the two
          totals.
      - **Not ruled, and not cut by this:** the line under a FINISHED week's scoreboard
        ("{winner} won by $X", "Dead even", and the four lines of 2026-11-19 that say why
        a week was won when dollars did not decide it), "Bye week · no result", and the
        line for a week whose result is withheld. He named neither kind. They go on the
        Design Lead's list (next rule) for his yes or no.
      - For the build, the Planner's reading, his to overrule: VoiceOver's label for the
        scoreboard goes on saying who leads and by how much. His objection is to small
        sentences on the screen; a spoken label is not one.
    - The ESPN screenshot is a reference only. It is not in the repo and is not drawn into
      any board; third-party screens stay in the local references folder.
- **No small extra sentences or sub headers, and that holds for lines already in the app**
  (2026-12-11, typed in the Orchestrator's chat on `#call-score-sides-c`, in the sentence
  recorded just above): "once again these are instances of trying to overexplain and
  adding in these small exttra sentences everywhere. no more of that"
  - It is the third time he has said it, and the first time about lines that were already
    shipped: no heading with a grey explainer under it (2026-11-10), a claim's row does not
    stack small grey lines (2026-12-09), and now this. The two lines he named on Matchup
    were both his own earlier picks.
  - For every new screen and board: a small sentence that explains what the screen
    already shows is not drawn. The Planner and the Design Lead take such lines out before
    a board reaches him.
  - What stays as ruled: an "i" beside a choice that is not obvious, the reason beside a
    thing he cannot do, and facts a screen has no other way to show.
  - **Said again, and now about sub headers** (2026-12-12, on League B's Home in build 18;
    typed in the Orchestrator's chat, relayed to the Planner and checked against that
    chat's transcript): "this page shows something i repeatedly mention and its tiresome
    to keep doing so. there are too many extra little phrases and sub headers floating
    around. like "Your Team", "4th of 4...", "SavvyCondor wins Week 4", "Week 5 starts".
    I HATE THOSE. I dont want our user having to read so many little lines and the use of
    these sub headers screams AI slop."
    - The rule now covers a sub header (a small label over a value or a card) as well as
      a small sentence.
    - A reading, the Orchestrator's, which the Planner shares, his to overrule: the
      default is now "cut". A small line or label stays only if someone would be stuck or
      misled without it, and whoever wants to keep one says why.
  - **Where guidance belongs** (2026-12-17): on the step that asks a manager to sell a
    stock to make room he asked for the opposite of a cut: "this is an instance where we
    need to implement some guidance" (under Trading, "The step that asks for a sale says
    what it is"). The Orchestrator's reading, which the Planner shares, his to overrule: a
    step that asks the manager to give something up says why they are there and what to do,
    in plain words. The default everywhere else is still "cut".
    - **The guidance is one statement, never a title with a line under it** (2026-12-17,
      later the same day; his words are under Trading, in the same entry). Needing guidance
      is not a reason to bring a sub header back.
  - **Not widened to other existing lines.** He has named six: two on Matchup
    (2026-12-11) and four on Home (2026-12-12, next rule). No other line is cut by these
    words. The Design Lead draws the rest as one board of finished screens, Home first
    (the cut list together with Home's "This week" layout), for his yes. Nothing is built
    before that.
- **Home loses four small lines** (2026-12-12, his words in the rule just above). Cut from
  Home:
  - **"Your team"**, the small label over the team's value.
  - **The line beside it: place, record and week** ("4th of 4 · 0–4 · Week 4 of 11").
  - **"{name} wins Week N"** (and "You win Week N"), the line on This week's card once a
    week is scored.
  - **"Week N starts …"**, the line on the same card that says when the next week opens.
  - **What they reverse.** No rule in this file requires any of the four; each was drawn
    or worded earlier and kept until now:
    - "Your team" and the place · record · week line came with the Home design he approved
      (the 2026-10 Home brief, `design/prompts/phase3b2-mobile-home.md`), and stayed under
      "A calm Home" (2026-10-12, his "A": "same content, calmer"), which says "Nothing is
      removed from Home; repeats are." These two are now removed.
    - "{name} wins Week N" and "Week N starts soon" are marked in the app's code as his
      wording of 2026-10-04; there is no entry for either in this file.
    - The local-time rule prints the "Week N starts" time in the phone's zone. That rule
      says how a time is written. It does not require the line.
  - **What each line was the only place on Home to say.** Not rulings; for the Design
    Lead's board, so his yes is given knowing them:
    - The place · record · week line: how long the season is ("of 11") and, in the
      playoffs, which round it is. Place and record are also on the Standings card, and
      the week number is on the "Your season" tiles.
    - "{name} wins Week N": the winner of a week that was level on dollars and decided on
      percent. The two totals look equal there; the W or L on that week's tile still says.
    - "Week N starts …": when the next week opens. Nothing else on Home says it.
  - **Not named by him, so not cut:** the lines of the same kind before a season ("Season
    starts …", and "Scoring starts Sun 6:00 PM PT.", his "A" of 2026-12-05), the titles
    "This week", "Your season" and "Standings", and every small line on other screens.
    They are on the Design Lead's board.
  - The Planner's reading, his to overrule: VoiceOver goes on saying "Your team" before
    the value. A spoken label is not a line on the screen, and without it the value is
    read out as a bare amount.
- **A calm Home** (2026-10-12, option A "same content, calmer", board `#call-calm-home`),
  after Giorgio's first look at 1.2.0: "this UI on the home screen is awful. section bubbles
  are touching, it feels clunky, and there is too much going on". Same content, calmer:
  team value is the ONE standout number; This week, "Your season" and Standings sit under it
  (the season chart that sat directly under it is gone, 2026-11-03); This week and Standings
  are two quiet cards that open Matchup and League › Standings; sections never touch (24pt
  between blocks); one primary action per screen. Before the draft and after the season
  follow the same rules (fewer, merged cards; the countdown leads; Run it back or the ask is
  the only primary). Nothing is removed from Home; repeats are. *(Four small lines are
  removed, 2026-12-12; see "Home loses four small lines" just above.)*
- **Portfolio's gain is "since the draft"** (value − cost). It's deliberately a different
  label from "season gain"; never reuse one for the other.
- **Every chart has the same six ranges: 1W, 1M, 3M, 6M, Season, YTD** (2026-11-17, build 14
  era; this replaces "Stock chart ranges" below). Giorgio's words, after seeing the sheet for
  a stock he owns: "this double graph look when you open a stocks window is awful", and then:
  "every chart like that, whether its the portfolio graph or the specific stock view, there
  should be 1 week, 1 month, 3 months, 6 months, Season, and YTD".
  - It applies to the Portfolio graph (1W / 1M / Season today), the stock sheet's chart (1W /
    1M / 3M / 1Y today) and the sheet for a stock you own or someone else owns (the player
    card).
  - The player card stops stacking two charts (a Season chart over a This week chart, his own
    ruling of 2026-10-12). It has one chart with these ranges. He had been shown A (one chart
    with a Week / Season switch) and B (one chart, season only) the same hour; his answer was
    this rule, which is A with six ranges.
  - 1Y is not in his list, so it goes; YTD and 6M take its place. 1W is the past five trading
    days and no chart has a dotted line (both ruled 2026-11-16, below). There is still no 1D.
  - **Ranges longer than the league has existed are greyed out** (2026-11-17, the same
    conversation, shown a Portfolio mockup for a one-week-old league where 1M, 3M, 6M and YTD
    would all draw the Season line). His words: "grey out the ranges longer than the league
    has existed." Said of the Portfolio graph, whose line starts at the draft. Stock charts
    were ruled later the same day (see "A range a chart cannot draw yet", below).
  - **The gain or loss shown with a chart follows the selected range** (2026-11-17, same
    message). His words: "we need to make sure the P/L number changes with each click to a
    different time frame". So choosing 1M shows the gain over that month, choosing Season
    shows the gain over the season, and so on, on every chart that has the ranges. Today the
    stock sheet's line under the price always says the day's change ("−$17.04 · −2.53%
    today") and Portfolio's says the season's. Not decided: the words that name each period
    beside the number, and where that number sits on the card for a stock you own, which
    already has three fixed figures (Price, Week gain, Since the draft). The Design Lead
    boards both; any new words come to him first.
  - **The range gain shows both numbers, the percent in brackets, then the period in words**
    (2026-11-17, boards `#call-gain-format` and `#call-range-gain`, PR #496; typed in the
    Design Lead's chat). His words, in order: "ok i like the past 6 months but i dont like the
    fact that there are two numbers only separated by a dot" (17:31Z); shown the two formats
    as mockups, "A" (17:41Z), "for both" (17:41Z), and, clarifying what "both" meant, "A both
    numbers and A with past 6 months word example" (17:43Z).
    - Format (A): the dollars, the percent in brackets, then the period, on every chart:
      **"+$54.60 (+41.42%) past 6 months"**. No dot between the two numbers. B (one number
      per chart: dollars on Portfolio and a manager's stock, percent on a stock you are
      looking at) was not picked. The reason given to him for keeping both: dollars decide
      matchups, and the percent is what compares stocks at different prices.
    - Words (A), approved copy by this pick: **"past week"**, **"past month"**, **"past 3
      months"**, **"past 6 months"**, **"this year"**, and for Season the existing **"since
      the draft"**. B (repeating the range label, "· 6M") was not picked; he had first leaned
      to it for fit ("might be hard to fit all those words in option A on one screen"), then
      chose the words once shown they fit on one line at his text size. A line that has to
      wrap never breaks inside a number; where exactly the bracket format breaks is the
      Design Lead's to set.
    - **On the card for a stock on a team: two figures at the top, and the range gain above
      the chart** (2026-11-17, the player-card half of `#call-range-gain`, PR #496; typed in
      the Orchestrator's chat, 18:06Z: "B and merged 499"). The top strip is Price and Week
      gain. The range's gain sits right above the chart, in the format above, the same place
      as on Portfolio and the stock sheet, so every chart reads the same way. A (three
      figures, the third following the range) was not picked. Week gain stays because it is
      the matchup week, Monday to now, which is not the same as 1W, the past five trading
      days. "Since the draft" is no longer a third figure; it is what the range gain says on
      Season. This replaces "Three key figures, not four" (2026-10-12). The Design Lead first
      recorded his earlier "for both" as covering this and withdrew it when he clarified.
    - This ruling was about the gain beside a chart. The other lines that pair dollars and
      a percent were asked about later the same day; see the next rule.
  - **Dollars and their percent: the percent goes in brackets, everywhere, not only beside a
    chart** (2026-11-17, A/B mockup in the Planner's chat; typed there, 23:23Z: "A"). The
    question put to him: brackets wherever a dollar figure sits beside its own percent (A),
    or beside charts only, with every other line keeping the dot (B). Before picking he
    asked what the UX rules point to ("What does all of those UI, UX laws we were reviewing,
    we talked about, what does that say?"); the Planner's answer was A, from UX rules 5 (the
    same kind of thing looks the same on every screen), 1 (money surfaces follow Robinhood)
    and 4 (the pair reads as one number in two forms), with the caveat that the rulebook
    never names brackets.
    - The rule: where a dollar gain and its percent sit together, it is **"+$X (+Y%)"**. No
      dot between the two.
    - The dot stays where it separates two different facts. The two lines he was shown:
      - Portfolio's line under the value: **"+$121.27 (+0.99%) today"**. This is already on
        main (#508), changed during a Design Lead review before he had been asked; his pick
        keeps it. B would have put back "+$121.27 · +0.99% today".
      - Home's line under the team value: **"+$343.59 (+2.86%) season gain · +$121.27
        today"**. Only the first pair takes brackets; the dot before "today" stays. The
        label "season gain" does not change.
    - Not shown to him, and covered by the rule's wording: every other line that pairs a
      dollar gain with its percent (a matchup's "This week" line, a roster row, the stock
      sheet's day change). The Design Lead lists them and applies the same format; if the
      brackets change how one of those lines fits or wraps, that still comes to him first.
  - **On a gain line only the numbers are coloured; the words stay grey** (2026-11-18, A/B
    mockup in the Planner's chat). The app was inconsistent: on Home the words after a
    figure ("season gain", "today") were grey, and on Portfolio they took the green or red
    of the figure ("today" since #508; the whole "since the draft" line). Shown A (words
    grey everywhere, only the numbers coloured) beside B (the words take the gain colour
    everywhere), on Home's line and Portfolio's two lines, he picked **A**.
    - So on Home and Portfolio the figure is green or red and the words that say what it is
      ("season gain", "today", "since the draft", and the period words of a chart's range
      gain) are the app's grey. Portfolio changes; Home already looks this way.
    - Shown to him: Home's line and Portfolio's two lines. Covered by the same pick because
      it is the same line: the range gain above any chart (the stock sheet, the player
      card, a manager's portfolio). Any other place a word follows a coloured figure is the
      Design Lead's to list, and comes to him only if it would look different from these.
    - Not asked: the weight of the words. They are regular weight in A as drawn; the figures
      keep theirs.
  - **Which range a chart opens on: your team on Season, a stock you are shopping for on 1W**
    (2026-11-17, board `#call-chart-default`, PR #496; typed in the Orchestrator's chat,
    18:00Z: "go with B"). The Portfolio graph and the card for a stock on a team open on
    Season. The stock sheet in Buy a stock opens on 1W. A (every chart opens on Season) was
    not picked. The reason given to him: each chart opens on what you most likely came to
    check, your team's whole run or a stock's recent move.
  - **A finished season's chart shows the whole season, without the six ranges** (2026-11-18,
    on build 1.3.0 (17); typed in the Planner's chat). His words: "once a season is over, I
    think that some of those options of like the viewing and the portfolio thing should be
    kind of grayed out or not an option, right? If a season's already completed, I think the
    graph should just show only it should there should be a bit different of a view, right?
    There shouldn't be the six options because let's say it's a season that's concluded like
    a year ago and I press 1 week, that doesn't really make sense. So if a season's over, that
    chart should just show the full season progression of how the portfolio was. And maybe
    you can give me some mock-ups of what that'll look like because I don't think it should
    have all those six options if most of those don't even apply."
    - Decided by his words: in a league whose season is over, the Portfolio graph draws the
      season from the draft to its last day, and the six range buttons are not offered.
    - **The look: the season line alone (A)** (2026-11-18, A/B mockup in the Planner's chat).
      Shown A (the season line alone) beside B (the line with the week-by-week results under
      it, the "Your season" strip from Home), his words: "No, I think just the chart, because
      that week by week thing is going to appear on the homepage. Like, that's where that
      lives. I don't think we need to clutter it. So just option A."
    - What A showed, and so what the pick covers on the Portfolio screen of a finished
      league: the label "Portfolio value" with the existing "Final" chip, the value, the
      gain "since the draft", the line from the draft to the season's last day, then
      Holdings. No range buttons, no "today" line, no "Buy a stock".
    - **The value stops at the season's last day.** This was drawn in both mockups and put to
      him in words ("the value stops at the season's last day... check that you agree"); he
      picked A without objecting. It is not a sentence of his own. On build 17 a finished
      league's Portfolio still moved with that day's market ("+$8.49 (+0.47%) today" on a
      league marked Final); that goes.
    - **The card for a stock from a finished season shows the season only (A)** (2026-11-18,
      A/B mockup in the Planner's chat). Shown A (no figures at the top; the gain "since the
      draft", the chart to the season's last day, and "How you got it") beside B (the same,
      keeping the stock's live Price and today's change at the top), his words: "Yeah, so
      probably just A, because like, look, this is a previous season. Today's pricing
      doesn't really matter. Like, if I drafted a 6 week season a year ago and I look at it
      today, doesn't really matter what the performance is until until now. The season's
      over."
      - Gone from that card in a finished season: Price, Week gain, the range buttons and
        Sell.
    - **A finished season is closed to buying and selling.** Drawn in every mockup that day
      ("Buy a stock" off Portfolio, Sell off the card) and put to him twice in words, the
      second time as "Tell me if you want trading to stay open after a season ends"; he
      picked A both times and did not ask for it to stay open. It is not a sentence of his
      own beyond "The season's over." On build 17 a finished league's Portfolio still
      offered "Buy a stock".
    - **The Matchup tab after the season: a recap of every week, not a blank and not only
      the last matchup** (2026-11-18, the same board, call 1; typed in the Planner's chat).
      Found that day: in a league whose season is complete the Matchup tab is blank
      (`apps/mobile/app/(tabs)/matchup.tsx`, `if (view.kind === 'complete') return null`),
      with no ruling behind it. Shown A (keep the last matchup with its final result) beside
      B (blank, as now), he picked neither. His words: "for For number one, there should be
      some sort of like recap of it. Like if I go to the season or matchup when the season's
      over, there should be like all the weeks like listed, and then I can click on one and
      see how like each week's matchup went. Could you mock up something for that?"
      - Decided by his words: after the season the tab lists the season's weeks, and tapping
        a week shows how that week's matchup went.
      - **The recap's look: your result and your gain on each row (A)** (2026-11-18, A/B
        mockup in the Planner's chat; "A"). Each row is a week: its label ("Wk N", or the
        existing round chip for a playoff week), "vs {name}", W or L, and your own gain that
        week, with a chevron. Tapping a row opens that week's matchup in the existing
        finished-week view, with a Back control. B (both teams' totals on the row, which
        needed the new word "to") was not picked. No new words in A.
      - Told to him with the mockup and not objected to: the weeks run newest first, so the
        final is at the top; the "My matchup | All matchups" switch stays, and "All
        matchups" lists every team's results the same way; a manager who missed the
        playoffs or was knocked out sees the weeks they played, with the app's existing
        line for them ("Out in the {round}", "You didn't make the playoffs.") at the top.
        These three are the Planner's assumptions, stated to him, not his own sentences.
    - Not shown to him: a manager's portfolio viewed from a finished league. The Design Lead
      specs it to match A and shows him only if it needs a look of its own.
    - This is an exception to the grey-in-place rule below, which is about a range a chart
      cannot draw YET.
  - **A range a chart cannot draw yet is greyed in its place, never hidden** (2026-11-17, board
    `#call-season-predraft`, PR #496; typed in the Orchestrator's chat, 18:04Z: "B and D").
    - B: before the league has drafted there is no season, so the stock sheet's Season button
      shows greyed out in its usual place. The row keeps its six buttons. A (hide Season, five
      buttons) was not picked.
    - D: on a stock's chart, a range longer than the stock's own trading history is greyed out
      until the stock is old enough: a recent listing shows 3M, 6M and YTD greyed. C (those
      ranges still work and show the shorter history) was not picked. Before picking he asked
      "when you say new stock, you mean a recent ipo? or new stock to the portfolio?" and was
      told a recent IPO: a stock's chart is its market history, whoever owns it. So buying a
      stock yesterday greys nothing on its chart.
    - This extends his grey-out ruling for the Portfolio graph (above) to stock charts, which
      that ruling had left open.
  - The Design Lead's spec, NOT asked of him (2026-11-17): on a stock's chart the shortest
    range, 1W, never greys. A stock listed less than a week ago would otherwise have every
    range greyed and nothing to open on, since the stock sheet opens on 1W; so 1W stays
    available and draws only the days that exist. Treated as what his rule needs to work, and
    to be raised with him if he ever questions it.
  - The Design Lead's spec, shown to him on that board under both options and not objected
    to (not his own ruling): after the draft, Season runs from the league's draft day to now
    for ANY stock, owned or not. It is the same window for everyone in the league.
- **Stock chart ranges** (2026-10-05, option A; SUPERSEDED 2026-11-17 by the rule above): 1W /
  1M / 3M / 1Y, with 1W the default.
  There's no 1D, because the price history (historical-bars) is daily bars only.
- **The stock chart has no dotted line** (2026-11-16, build 1.3.0 (14), the stock sheet).
  Giorgio's words: "I don't understand what this dotted line is because on some it's up. I
  mean, I guess it's where like the stock started that day... quite frankly, I don't love that
  sometimes it's up high, sometimes it's down low. I think we just get rid of that. Like it to
  me, it sometimes it looks like a y-axis or an x-axis." So the dashed reference line (the
  range's first close, a Design Lead ruling of 2026-10-06) is removed from the stock chart.
  The change line under the price ("−$17.04 · −2.53% today") is not what he objected to.
- **1W on the stock chart is the past week, not this calendar week** (2026-11-16, same
  screen). On a Monday the 1W chart was one stroke under a Mon to Fri axis. His words: "on a
  Monday... I click the 1 week on deer, and it's just a straight line down. I don't love
  that... It doesn't do just like the week you're in... that needs to be changed." His
  reference was Apple's Stocks app, whose 1W shows the last five trading days whatever day it
  is (a reference only; third-party screenshots are not kept in the repo). So 1W always shows
  the past five trading days. Shown A (one point a day, from the daily history we have) beside
  B (detail inside each day, like his reference, which needs prices within the day that we do
  not fetch), he picked, the same day: "A now, B later with the supplier". So A is built now,
  and B is part of the price-supplier work, not a separate promise with a date.
- **Buy a stock: the top of the screen is too crowded** (2026-11-16, Portfolio › Buy a
  stock). His words: "I don't love how we're formatting it to where it's like League B up top
  and then like a small little portfolio and then big buy of the stock and then the thing. It
  just looks like that top left is a bit too jumbled and there's too much going on. I think we
  need to kind of reimagine how we make sure to be able to give the user an option to go back
  to the previous page while still having like whatever's important on the page they're on and
  it not just be all right next to each other, because I think it looks weird that there's
  this huge big basically blank page and just all the text is all in like the same top left
  area." Not ruled how: the Design Lead boards it (the league pill, the back link, the title
  and the search field), and it comes to him as A / B.
  - **Ruled the same day: "B"** (board `#call-buy-top`, PR #478; typed in the Orchestrator's
    chat, 2026-11-16 21:44Z: "B, and merged 483", in reply to "A or B for the top of Buy a
    stock"). The top of Buy a stock is ONE row: the back arrow and the search field ("Search by
    ticker or name"). No title. The league pill is not on this page: you buy for the league
    you came from, and switching leagues stays on the tabs. VoiceOver keeps "Portfolio" on the
    back arrow. At the largest text size the empty field's placeholder may end in "…". No
    new words. This is about the page as it is today; where "Buy a stock" itself ends up once
    stock search has its own tab is a separate, open question (see "Stock search gets its own
    tab").
- **Cash from sales** (2026-10-05, option A, budget-cap and price-tier leagues): a sale's cash
  shows as its own "Cash from sales" line, and the header value includes it, matching Home.
- **Market-data credit line**: credit Alpaca on price surfaces.
  - **On the stock sheet the credit sits with the chart, not under the button (B)**
    (2026-12-09, typed in the Planner's chat on the Design Lead's board
    `#call-credit-line`, two whole phones of the same state at his text size, AMD waiting
    for a live price with the button greyed: A as today, both grey lines under the button;
    B the Alpaca line under the chart's range row, only the reason under the button: "B").
    - The words do not change ("Market data provided by Alpaca"), and the rule above
      holds: the credit is still on the sheet.
    - The credit scrolls with the chart and is no longer pinned at the bottom of the
      sheet. Under the button there is one grey line at most: the reason it is greyed.
    - It applies to the stock sheet for every reason the button is greyed (waiting for a
      live price, market closed, the budget line), which is what the board stood for. It
      follows his ruling of the same day against stacked small grey lines.
    - This changes the 2026-12-05 waiting board, where both lines sat under the button.
    - Told to him with the pick: not in build 18 unless he says so. He did not say so.
      The Design Lead and the Planner leaned B.
- **Live price on screen is preferred; a 15-minute-old price is acceptable if the terms
  require it** (2026-11-12). Shown the two side by side (A: the price on screen is live and
  is the price a buy fills at, as the app does today; B: the price on screen is about 15
  minutes old, labelled as delayed, and the buy still fills at the real current price on the
  server, as HowTheMarketWorks, Wall Street Survivor and StockTrak do), Giorgio's words: "i
  prefer a but b would be acceptable if its what terms dictate". So a price supplier is
  asked for both, A is chosen where the licence and its cost allow it, and B is the
  fallback, not a failure. B's on-screen words (the delayed label, a total that can differ
  from the fill) are not written or approved yet; they go to him before any build. The
  supplier is not chosen, and the Alpaca credit line above changes with it.
- **Appearance:** System / Light / Dark. One layout and component set with two complete
  themes; no screen mixes them.
- **Both themes, designed together, neither first** (2026-10-12, overruling the reset plan's
  "dark first"): "I don't want the app to only be in dark mode. I want us to build an app
  that can work well and is designed for either light or dark mode. Orchestrator just told
  me that it was dark mode first, then light. No. I want one that it doesn't matter what
  mode you're in, it's going to be built for either." So every direction on the board, every
  token, every screen and every gate is done in Light AND Dark at the same time; a screen is
  not approved in one theme without the other; the references for Light are E*TRADE and
  Yahoo's light surfaces, for Dark Sleeper, ESPN and Robinhood.

- **League › Schedule** (2026-10-05, option A, "keep it"; 3c-D4): the League tab keeps the
  full season schedule, every week in order: past weeks with your result and score, this
  week "● Live", next week "vs {name} · Next", then a closing playoffs line ("Then the
  playoffs: 4 teams · 2 weeks of playoffs · no byes."). Not dropped to Standings + History.
  *(2026-12-12, "League without the small lines": "vs", "Next" and the closing playoffs
  line go. The full schedule stays.)*

- **Manager rows** (2026-10-08, S-10): one row style everywhere a list of managers appears
  (League standings, Home's excerpt, History, the lobby, the Run it back list, the bracket).
  Giorgio: "just bold the users name. dont need to put the (you), people know their name.
  just bold it." Then, asked about the tint: "blue tint as well". So: your name is bold and
  your row keeps the light blue tint; everyone else's name is regular weight; no "(you)"
  label. Gains are coloured by sign; movement arrows on League only.
- **Draft recap** (2026-10-08): the designed League › History recap is NOT in 1.2.0 (Design
  Lead ruling, 1.3). Nothing in 1.2.0 links to it; the draft's ending is Draft complete.

## Draft

- **"A draft pick CAN NEVER be unused."** A missed turn is always auto-picked. There's no
  Skip, and no unfilled-slot state for people.
- **No late picks** (2026-10-13, relayed by the Orchestrator): once a manager's clock has
  expired, the server refuses their own pick (a 2-second grace for network latency only)
  and the auto-pick takes the turn. Judged on the server's clock, never the phone's.
  - **After the clock, only the auto-pick fills the turn** (2026-10-13), a stalled turn
    included: no manual rescue. "the auto pick has to work"
- **Auto-pick picks a good stock**: the manager's queue first, then the best available,
  meaning the largest market cap that fits. It must NEVER break the league's criteria
  (price brackets, category slots, budget, the draftable universe).
  - **The auto-pick never stalls on a stale price** (2026-10-13). Giorgio's ruling:
    after a manager's clock expires, only the auto-pick fills the turn, a stalled one
    included: "the auto pick has to work". So any stock that is legal at its LIVE price
    must be found. A stock is never ruled out on its cached catalog price when a live
    price could make it fit: when the cached price is up to 50% past a slot's
    bracket or the budget left, or the budget reserve is the only thing refusing it.
    Those stocks are live-priced, in batches. "No legal stock" is reported only after
    that. While prices are unavailable (a vendor outage, shown as Paused), the turn
    keeps retrying and fills on its own once prices come back.
    - **A queued stock whose price did not answer is passed over** (2026-12-30; the
      Planner's reading of the rules above for a rare case, asked by the Orchestrator
      after a simulator finding on rubric rule D7; not his words, not put to him, and he
      can overrule it). A stock whose price did not answer during an auto-pick's search
      does not count as the first legal stock: the search goes on to the next in the
      queue, and the first is not asked again in that search.
      - The case (the Test Lead's play, the Orchestrator's account; the Orchestrator
        read `_shared/auto-pick.ts` on main and the Planner its limits): the price
        supplier hangs, each request waits 5 seconds, and the first queued stock uses
        about 20 seconds with no answer. If prices come back just then, the second
        queued stock is picked. Seen when prices came back 23.5 to 38.5 seconds after
        the clock ran out. Before and after that window the pick was the first stock.
      - Why it stands: a stock is legal only at its live price, and with no answer
        there is none to judge it at. The pick made is legal, at a live price, and the
        manager's own next choice. One stock not stopping the search is on purpose
        ("the auto pick has to work"), and asking the first again would add waiting to
        a turn that is already late, against "The auto-pick is instant".
      - No code changes. The rubric's D7 gets the same line.
  - **A manager's own pick is priced wherever the auto-pick can price it** (the Planner's
    reading, 2026-12-23; not a ruling of his). If the app can get a current price for a
    stock for the auto-pick, it does not tell the manager who is there that the stock has
    no price. A manager's own pick may use the same price, under the same test of how
    fresh it is and the same league rules.
    - Why: "There should always be a price for a stock" (2026-11-17), and a refusal that
      says there is none, while the app holds one, is untrue. It also lets a manager who
      is present lose their turn to the clock and be auto-picked.
    - Raised by the Orchestrator from PR #784: when the supplier refuses one-stock price
      requests and still answers the many-stock one, the auto-pick is priced and the
      manager's own pick is refused. Seen in the simulator only.
    - As built (2026-12-23, `fix/own-pick-price-same-source`; the Orchestrator's account):
      when the one-stock requests fail, the manager's pick asks once for the many-stock
      price. It uses a latest trade or a minute bar only, never a daily bar or a previous
      close. A stock the supplier refuses, or answers for with no price, is still refused
      as having no price, as for the auto-pick.
    - **The clock is read again before that price is used** (the Planner's reading, the
      same day). The failing requests can take up to 25 seconds, and a pick is never
      written after the manager's clock has run out: after the clock, only the auto-pick
      fills the turn ("No late picks"). So in this case a manager who tapped in time can
      still be refused as late. Accepted, as a rare case inside a rare one.
- **The auto-pick always stays within the league's rules** (2026-10-13). Giorgio: "auto
  draft needs to work. if a user wants to auto draft it has to work and pick a stock
  within the paramters". And: "if a player runs out of time, then it auto picks for them.
  there can never be an instance where a player doesnt get a pick. its like fantasy
  football, you run out of time and it auto drafts for you."
  - The auto-pick is the missed-turn path. There's no auto-draft switch to opt into.
  - It only takes a stock that fits the price range, the category and the budget. With
    the never-stall rules above it always finds one, unless no stock fits at all.
  - If no stock fits, the turn waits and keeps retrying. Nobody is notified (see below).
  - This supersedes the same day's "closest stock" and "cheapest anyway" rulings.
- **Small text under a heading goes, on the pre-draft League screen too** (2026-11-16, build
  1.3.0 (14), the League tab before a draft; the fourth time he has said it, after UX rule 12).
  His words on the queue card: "there's still the issue where we have like the header and then
  there's just like a bunch of smaller subtext subheader below it that I don't want. I don't
  want a page covered in text." On saving: "I don't like the save queue button. It should just
  automatically save if I do anything". On the card as a whole: "it's weird that there's just
  like the your queue, then a bunch of little text, and then kind of a bigger stock thing, and
  then a big search bar, and then a big save queue button. It just looks cluttered." On the
  draft card: "I don't love that there's draft starts, this big, date thing, and then two lines
  of smaller text below it. We really need to work on removing these small subheader text."
  - Already on `main`, not yet in a build (they arrive with build 15): the queue saves by
    itself with no "Save queue" and no "Not saved yet." (ruled 2026-11-11); the line "If you
    step away, we'll auto-pick from your queue…" is cut (the rule-12 sweep); the "Draft order ·
    Waiting" card is gone at four or more managers (#422); and both lines he quoted under the
    draft countdown ("The draft starts automatically at…" and "The draft room opens at…") are
    cut (`autoStart.ts` `countdownCopy`, the rule-12 sweep, row 7). Build 14 predates all of
    these.
  - Not done: what is left under the countdown is one line, the date and time as a value
    ("Tue, Nov 17 · 7:30 PM ET"), and the queue card's overall weight (a large search field
    under the list). What stays is not ruled: the Design Lead boards both and they come to
    him as A / B. (Corrected 2026-11-16: this note first listed the two cut lines as not
    done. The Planner had matched them in code comments, not in what the card shows.)
  - **The draft card, ruled the same day: "B"** (board `#call-draft-card`, PR #478; typed in the
    Orchestrator's chat, 2026-11-16 21:45Z: "B", in reply to "Next board: the draft card on the
    League tab. A or B?"). The date and time move into the small label above the countdown,
    and nothing sits under the countdown. The two labels are new copy, approved by this pick
    (he was told that picking B approves the wording): **"Draft · {Sat, Nov 14} · {6:44 PM
    ET}"** before the room opens, and **"Draft room open · {12:48 PM ET}"** once it is open.
    The format follows the existing draft-time copy, and the time stays together on one line
    at the largest text sizes. A (build 15 as it stood: "Draft starts in", the countdown, the
    date on a line under it) was not picked.
  - **The queue card, ruled the same day: "B"** (board `#call-queue-card`, PR #478; typed in
    the Orchestrator's chat, 2026-11-16 21:45Z: "B", in reply to "Next board: your queue card.
    A or B?"). The search is no longer a large box under the list. It is the queue list's last
    row: one line, "+ Search by ticker or name", in the accent colour, with no box. A tap turns
    that row into the search field in place, with the same results as today. No new words. The
    lobby and the draft room share one queue editor, so it applies to both. A (build 15 as it
    stood: autosave, no "Save queue", no small lines, the big grey search box under the list)
    was not picked.
- **In the draft room, on someone else's turn: the round and pick are the card's label**
  (2026-11-16, board `#call-draft-turn`, PR #478; typed in the Orchestrator's chat, 21:46Z:
  "B", in reply to "Next board: the draft room while someone else is picking. A or B?"). The
  card had "{name} is up" with two small lines under it ("Round 2 of 6 · Pick 11" and "3
  picks until you"). Now "Round 2 of 6 · Pick 11" is the small label above "{name} is up",
  and one line about you sits under it: "3 picks until you", or after your own pick, "You
  took {SYMBOL} · you're up in 3 picks" in your colour. No new words; the existing lines are
  rearranged. A (the two lines joined into one) was not picked. Part of the rule-12 work on
  small text under headings.
- **The commissioner's "The draft can't start yet" card has no line under its heading**
  (2026-11-16, board `#call-blockers-card`, PR #478; typed in the Orchestrator's chat, 21:47Z:
  "A", in reply to "the commissioner's "The draft can't start yet" card. A or B?"). Both lines
  are cut: "Fix these before {6:00 PM ET}, when the draft room opens." and "If they're still
  open then, the draft is postponed." The "Needs you before {time}" tag, the heading and the
  blocker rows stay. *(2026-12-12, "The last of Home": the heading goes and the deadline
  is the headline. He was told this goes against this pick.)* B, the Design Lead's pick (keep only the postponed line, as the one fact
  shown nowhere else), was not picked; he was told A was "the stricter version if you'd rather
  have no lines anywhere" and chose it.
  - The Planner's reading, not his words: he cut a line that stated a consequence, so "it is
    a fact you can't see elsewhere" does not by itself earn a small line under a heading. A
    future board that wants to keep one should expect to be asked the same question.
- **The auto-pick is instant** (2026-11-10, from the build-14 draft on his phone). Giorgio:
  "the auto pick was way too slow. sometimes it took up to 20 seconds after the time expired
  to make the pick. the selection needs to be instant so the draft flow continues". So: when
  a turn's clock reaches zero the pick is made and shown at once, and the next manager's
  clock starts. A wait the eye can see after zero is a defect, on every turn, whether or not
  anyone has the draft room open. The only waits allowed are the ones already ruled above: a
  price outage (shown as Paused) and a turn with no legal stock.
- **No notification when the auto-pick is slow or stuck** (2026-10-13). Giorgio: "Drop the
  wrong 'pick manually' notification and don't add a new one. The commissioner can't do
  anything about it anyway." The commissioner still gets the one "waiting on prices"
  notice during a price outage.
- **Draft budget: no cushion, never stuck** (2026-10-13, budget-cap leagues). Giorgio:
  "safety cushion? when did i ever say there should be a safety cushion?"
  - A pick must leave enough budget to fill the manager's remaining slots at current
    prices, exactly. No extra 10% on top.
    - **Which prices** (the Planner's reading, 2026-12-23; not a ruling of his). The
      remaining slots are costed at the cheapest stocks the manager is sure to still
      find. The app assumes every other manager fills their open slots with the cheapest
      stocks first, and charges what is left after that, at the price itself with nothing
      added. That is more than the cheapest stocks on the board at that moment.
      - Why: costing today's cheapest would let the others take them and leave a manager
        who cannot afford a last slot, and a draft pick can never be unused.
      - How far apart the two figures are, at a manager's first pick. Not measured on
        real prices. The Test Lead worked it out on made-up prices from $5 to $500 (the
        same day): with 4,000 stocks, $0 to $10 more for 5 managers with 5 slots, $5 to
        $100 for 10 with 10, and $15 to $286 for 12 with 15. The low end has most stocks
        cheap, the high end has prices spread evenly. So it is small in a small league
        and grows with the league's size and roster. The real figure needs the real
        price list.
      - Raised by the Test Lead from the simulator (rules D5 and D7), where a small list
        of stocks made the app refuse a first pick of $211.30 from a $433 budget
        (`_shared/draft-feasibility.ts`).
  - Never stuck: if prices moved so a manager's remaining slots no longer fit the budget
    left, a pick that doesn't make that gap worse is still allowed, so the draft keeps
    going.
  - Never over budget: a pick can never cost more than the budget left.
  - Same rule for manual picks and the auto-pick.
- **Pick clock:** 60 s default, commissioner-configurable 30–90 s.
- **Draft order:** a league setting with two modes, Random or Manual, never an automatic
  commissioner-first. Both lock at T−1h. If Manual was never saved, the random order
  locks. The order is set at the later of T−1h and the league reaching 4 members. A
  joiner after T−1h picks last. (Since 2026-10-14 nobody can join after T−1h; see "Share hides
  while teams are locked" under League lifecycle.)
  - **The order reverses each round** (the Planner's reading, 2026-12-23; written down for
    the simulator's rule D6). Round 2 runs back from the last manager to the first, and
    round 3 runs forward again. He approved it as copy on Create league ("Either way, it
    reverses each round.", with its example), and the app does it. No rule here said so.
- **The draft starts by itself** (2026-10-06): "the draft is not something that is
  started manually. It should be something that starts at the minute that is selected by
  the commissioner. So if the commissioner sets it for noon tomorrow, the draft room will
  open at 11 a.m. and the draft will automatically start at noon."
  - The countdown ("Draft starts in …") shows as soon as a draft date is set.
  - At T−1h the draft room opens and the order is set.
  - Two pushes to everyone: when the room opens (with your draft position), and when
    the draft starts.
- **The draft room is a real, familiar room** (2026-11-10; plan
  `docs/plans/2026-11-10-pre-draft-room.md`):
  - It opens an hour early and it is the room you draft in: "When the draft room opens,
    there should be something I click on." "the draft room is just something you can enter
    an hour before, but then that's actually going to be where you're drafting."
  - Familiar from the fantasy apps: "A user needs to be able to open it and be like, oh, this
    is just like ESPN or Yahoo or Sleeper … I know how to queue. I know how to draft. I know
    how to see the order I'm in". Structure from them, the look stays ours (2026-10-12).
  - Phone and laptop: "phone first, then laptop. The phone and the laptop should be the exact
    like kind of same layout. It's just the laptop is like an expanded version … The phone
    needs to just be more condensed."
  - His picks: "A, a button into the room"; "A, the ESPN way" (rows show Queue, and Draft
    only when it is your pick); "A, it tells you, you tap" (at the start the app never
    replaces the screen you are on).
  - **The order reveal:** the first time you open the room, "some sort of little animation
    … that kind of reveals what their draft pick is". Chosen: the board seats itself (the
    avatars shuffle and settle, your number appears alone, then the board comes in). Nothing
    overlaps the number: "the draft grid and stuff kind of disappears for a second for that
    big visual to pop up." And "A, keep it a surprise": your position shows nowhere, the
    room-open notification included, until you have entered the room once. This replaces the
    2026-10-06 line that the room-open push carries your draft position.
  - **In the room:** on your pick you draft straight from your queue ("I should be able to
    draft right from there"); a stock anyone drafts "disappears" from every queue; Latest
    picks show "the … actual name" beside the ticker.
  - **After the draft:** "right after you're done, it shows your draft recap. And then later,
    there should be some way in the app to kind of go back and see like the draft as a whole
    … like a little draft recap room", with "little superlatives … Just kind of a little fun
    interactive thing." A Draft recap row on the League tab opens Awards, Board and Teams;
    "include all the awards" (Big spender, Bargain hunter, Quickest draw, Down to the wire,
    On autopilot, All in, Spread out, First off the board, Steal of the draft).
- **When a draft can't start** (2026-10-06):
  - The commissioner is warned BEFORE the room opens, with time to fix it.
  - The real gate is room-open time (T−1h). If the league still isn't ready then, the
    draft is postponed, everyone is notified, and the commissioner fixes it and picks a
    new time. No late start: "people still need an hour heads up and notice."
- **Draft time** (2026-10-06): only in 15-minute increments (:00 / :15 / :30 / :45), and at
  least one hour out. It can't change once the room opens, except when postponed.
- **Draft-time changes** (2026-10-06): "Anytime a draft time is changed, everyone receives
  a notification to know exactly when it's happening." Everyone means every member,
  including the person who made the change: "Everyone in the league gets the
  notifications when draft times are changed."
- **Setting the draft time** (2026-10-06, "B on both", the UX audit's "Your call" sections,
  PR #140; relayed by the Orchestrator):
  - The draft-time picker commits ONLY on a full-width "Set draft time" button. The × closes
    without saving. Where a time is optional, "Set later" is a text button.
  - On Home, when the commissioner has no draft time set, "Set draft time" is the primary
    action and opens the picker in place ("Pick a time, and the countdown starts here."),
    with "Build your queue" secondary.
- **A draft deadline always names its day** (2026-11-11, from the build 1.3.0 (14) phone
  pass, step 25, where "before 6:30 PM ET" read as tonight for a draft six days away;
  Giorgio picked **B** on board #call-deleted-leaver, PR #403, over the Design Lead's A,
  relayed by the Orchestrator; his words: "include today when day of"). The commissioner's
  blockers card says the day in both places, the tag ("Needs you before …") and the line
  ("Fix these before …, when the draft room opens."), today included: "before 6:30 PM ET
  today", "before 6:30 PM ET tomorrow", "before 6:30 PM ET on Tue, Nov 17". The day follows
  the phone's own date and the time its own zone (Times show in the player's own time zone).
- **Your turn in the draft room** (2026-10-06, Giorgio's board review): your turn must be
  impossible to miss. "That top part of the screen should like flash a color when they're
  up just to make sure that they're they really notice it", with text "that's very hard to
  miss" (a colour change and bold), plus "a sound notification or a buzz".
- **You're always told it's your turn** (2026-10-11): "if a draft is happening, the player
  should be notified if its their turn even if they close the app." Every turn, the FIRST
  pick included, gets an "It's your turn" push the moment it starts, whether the app is
  closed or open. With the app open (any tab), it buzzes and chimes once per turn and the
  banner adds no second sound; in silent mode, just the buzz.
- **The draft board's look** (2026-10-06): Giorgio is "not a fan" of the current draft
  board UI. A redesign is wanted, but later ("save that for later"), not in the current
  pass.
- **The clock card: no ", then N", no "60-second picks"** (2026-10-13, on the W4 Draft room,
  relayed by the Orchestrator): "I don't like the then blank blank picked twice. I think it
  just should show the you're on the clock and then what round and pick number it is. I don't
  think it needs that last thing at the bottom." His words were about the your-turn card. On
  BOTH clock cards (yours and someone else's) exactly two things go: the snake suffix (", then
  12": the round line reads "Round 2 of 6 · Pick 11") and the "60-second picks" line. Nothing
  else changes: the headline ("You're on the clock" / "{Name} is up"), the clock ring and its
  digits, the status lines (a stalled turn, auto-pick waiting for prices) and, on someone
  else's card, the lines that tell you when you're up ("You took AAPL · you're up in 2 picks",
  U-09; "3 picks until you", UX rule 10) all stay.
- **No "Auto" tag on the draft board** (2026-10-13, final; the A/B was cancelled): "no auto
  tag". A tile shows the pick, the category code and the ticker; an auto-pick is said in the
  pick log's words and to VoiceOver, never as a mark on the tile.
- **The queue row** (2026-11-05, option A; board `#call-queue-row`, relayed by the
  Orchestrator). On build 9 (step 16): "the queue only shows the ticker name, it should have
  Corporation Name (with ... if the name is too long), ticker, and price." Shown A (like the
  draft room's search) and B (like Holdings, with the round ticker badge), he picked: "i want
  option A".
  - A queue row reads: the position, the ticker over the company name, the price on the
    ticker's line, then up / down / remove as before.
  - The ticker is never cut and never split across lines; only the company name ends in
    "…". When the ticker and the price don't both fit on one line, the price moves under the
    ticker.
  - The price is the stock's latest trade, the same number the draft search shows, read when
    the card opens. A price that doesn't load shows "–", never "$0.00" and never a blank;
    while it loads, a placeholder bar holds its place. No fallback to a stored price (it can
    be days old, with nothing saying so).
  - The row's text stops growing at 1.3×, as Holdings and Schedule rows do, so the buttons
    stay on the row at the largest text sizes.
  - While the market is closed, one line under the card's intro: "Prices at Wednesday's
    close." (the day changes with the last close). Approved by Giorgio, 2026-11-05: "the copy
    line is fine".
- **Your queue saves as you go** (2026-11-11, "B saves as you go"; board `#call-queue-save`,
  shown A keep the button, B saves as you go, and B when a save fails, relayed by the
  Orchestrator). Every add, remove or reorder saves on its own a moment after you stop, before
  the draft and in the room. There is no "Save queue" button and no "Not saved yet." If a save
  fails, "Your queue couldn't be saved." shows in place with "Try again", and the list stays as
  you left it. No new words. Until this is built, "Save queue" and "Not saved yet." stay (the
  rule-12 sweep does not cut them on its own).
- **The clock while you search** (2026-11-06, option A; board `#call-draft-clock`, relayed by
  the Orchestrator; his words: "A for clock"). On your running clock the search scrolls up to
  clear the keyboard, which took the clock card off the screen while you choose.
  - While it is your pick and your clock is running, and the clock card is off the screen, a
    small clock is pinned at the top of the draft room: the ring, the seconds, and "Your pick".
    It goes when the card is back in view, when you pick, or when your turn ends.
  - "Your pick" is approved as written with A (he picked A from frames labelled with it; the
    Orchestrator told him it was new wording).
  - The room's order stays as it is: the clock card, the draft board, then the search.

## Trading

- **Trades are whole positions**: a sell is the entire position, and a buy invests the
  whole source. No partial amounts.
- **Per-slot (fixed_notional) leagues:** a replacement buy uses exactly the sold slot's
  sale proceeds. The user picks which freed slot funds a buy.
- **Budget-cap and price-tier leagues:** one share per buy, the whole position per sell,
  and a sale's cash returns to the budget (budget-cap). Price-tier leagues have no budget.
- **Price-tier trades** (2026-10-06, option A, "Replace in the same tier"): selling frees
  that stock's slot; a buy must fit a free slot by its price and takes it ("Fills your
  $100–$200 slot"). A tier is set by the entry price and never moves. Category slots name
  their category ("Fills your Tech slot"); a slot with neither is "Flex".
- **Adding a stock with no room: sell one and buy it in one go, while the market is open**
  (2026-12-17, typed in the Orchestrator's chat; the Planner found the words in that chat's
  transcript). His words: "i tried to claim a stock but it wont let me bc i have no cash.
  but in fantasy football, if i dont have an open spot itll go to a window where it asks me
  to drop a player (second video). we need to recreate this, i should be able to do the sell
  and buy process by trying to add a new stock."
  - What he had hit (the Orchestrator's account): build 18, his League B, market open. "+"
    on TEO and on KT opened the stock's sheet with "Every slot is invested. Sell a holding
    to free one." and a greyed "Review buy". His second recording is ESPN's: "+" on a
    player, pick one to drop, confirm the add and the drop together.
  - **So:** with the market open and no room for the stock, adding it asks which of your
    stocks to sell, then does both on one confirm. Both happen or neither does.
  - This narrows "selling stays on a stock you own" (2026-11-18): a sale that is part of an
    add can now start from the stock being added. Selling on its own is unchanged.
  - The Planner's readings, not his words: the sale is asked for only when one is needed,
    as on the claim sheet (2026-12-01, "yes, C"); it holds in all three kinds of league;
    it applies however the stock was opened, not only from the "+"; each half trades at
    its own live price, as every trade today does.
  - **The confirm step is the two stocks as rows (A), and it says what cash is left over**
    (2026-12-17, the Design Lead's board `#call-sell-to-buy`, `design/sell-to-buy-1217`;
    typed in the Orchestrator's chat). A: "Buy" and "Sell" rows, the same two stocks just
    picked, with their amounts. B: the list of lines a buy and a sale use today. His words:
    "i like A but it should also tell you if you will have left over cash from the
    transaction".
    - The line reads "Leftover cash" (approved with the rest, below).
    - The Planner's reading, not his words: "if you will" means the line shows only when
      there is something left. In Equal stakes there never is: the whole sale goes into the
      new stock.
  - **The step that asks for a sale says what it is, as ESPN's does** (2026-12-17, typed in
    the Orchestrator's chat; checked against that chat's transcript). His words: "for the
    part where they need to drop a stock to make room, look at how espn does it. it clearly
    states what this is. ours makes no mention of it and can confuse the user as to what is
    going on. this is an instance where we need to implement some guidance".
    - **Rows keep their circles** (the same day: "A", of two drawings). B, the Design Lead's
      recommendation, put a "Sell" button on every row and was not picked.
    - **The guidance at the top is one statement, never a title with a line under it**
      (later the same day, typed in the Orchestrator's chat; checked against that chat's
      transcript). It replaces the top of the drawing he had picked, a title with the reason
      as a line under it. His words: "So yes, we need to explain and give some guidance, but
      I don't like the format to where we have the main statement, sell a stock to buy, and
      then underneath there's the subheader. We need to get rid of this subheader stuff. I
      don't know how many times I have to say this. Let's try to kind of match how ESPN will
      label it. But like, use it as a frame of reference, but I don't want to see like
      multiple lines of text at the top, and especially with a subheader like that. It's just
      infuriating that it keeps popping up."
    - **The claim sheet after the close gets the same guidance as the buy sheet** (the same
      day: "B", of two drawings, as relayed by the Orchestrator), so the one-statement rule
      covers it too.
    - **The top is one alert row, then straight to the manager's stocks** (later the same
      day, of two drawings of it: "B", typed in the Orchestrator's chat and checked there).
      The row has a "!" icon and says "Slots full. Sell one to buy TEO." No box for the
      incoming stock and no "Your stocks" heading. A, the Orchestrator's recommendation,
      kept the incoming stock in its own box and was not picked.
    - **On the claim sheet the row says "Slots full. Sell one to claim TEO."** The message
      he answered "B" to gave him these words and said the claim sheet works the same way.
    - It limits the rule against small lines and sub headers; see the note there.
  - **The rest of the screens and their words, approved** (2026-12-17, typed in the
    Orchestrator's chat and checked there: "yes to all", to "Is all of this a yes, or is
    there anything you'd change?"). Board `#call-sell-to-buy`, `design/sell-to-buy-1217` @
    `bec213bd`; he was shown frames 00, 02, 03, 04, 12 and 15 to 21. AMD, TEO, MSFT and TEM
    stand for any stock.
    - The row at the top, by case:
      - every slot full: "Slots full. Sell one to buy TEO."; after the close, "Slots full.
        Sell one to claim TEO.";
      - a budget league, the stock costs more than he has left, slots full or not: "Sell one
        to afford AMD.", listing only the stocks whose sale brings in enough. If he can
        afford it and the slots are full, it is the "Slots full." line with all his stocks;
      - price tiers, no open slot fits: "Sell one to make room for TEO.", listing only the
        stocks in a slot it fits;
      - no one sale is enough: "No single sale covers MSFT."; it fits none of his slots:
        "MSFT fits none of your slots." Both with the button "Pick another stock";
      - the price moved before he confirmed: "Sell another to afford AMD." The stock he had
        picked leaves the list. He was told the screen doesn't say the price moved;
      - the market closes halfway: "Market closed. Claim TEO.", with his pick kept.
    - The buttons: "Review", then "Sell TEM, buy TEO".
    - "Leftover cash" shows only when there is some, so never in Equal stakes.
    - On the confirm step, nothing sold: "SavvyCondor997 already owns TEO." with "Pick
      another stock"; "Claims are being processed. Try again in a minute." with "Try again".
    - The stock's own page: "Review buy" works with no room and opens the same list. Its
      header is unchanged.
    - **Not shown to him** (frame 22): a stock he holds that has no live price stays on the
      list, dimmed, with "Selling waits for a live price." It follows the pattern; it is not
      his pick.
    - The Design Lead's build note, which the Planner shares, his to overrule: the claim
      sheet uses the same rows at the top as the buy sheet in every case, so they replace its
      2026-12-01 lines. He was shown the claim sheet only with every slot full.
  - Plan: `docs/plans/2026-12-17-sell-and-buy-in-one-go.md`.
- Trading follows market hours (the server refuses closed-market trades).
- **Trading hours may be about to change; to be checked before anything moves** (2026-12-01,
  typed in the Orchestrator's chat and relayed to the Planner). His words: "I'm pretty sure
  starting next week, like New York Stock Exchange and NASDAQ are moving to 23-hour trading
  windows. So the kind of the waiver wire is going to be almost non-existent. There's only
  going to be an hour into which that won't be a thing. So we still need to build this out
  for like the claim system, but for the most part, people are just going to be able to
  drop and buy whenever because it's a 23-hour window. So let's have the researcher look
  into that."
  - Ruled by his words: claims are still built. The Researcher checks the facts first.
  - Not decided, and not assumed: whether the exchanges' longer hours change when OUR app
    lets a manager buy. That is the app's own rule today ("the server refuses
    closed-market trades", on the calendar the app keeps), not the exchange's. It also
    depends on whether our price source has prices in those hours, on his rule that a
    price shown is the current one, and on the week being scored from Monday's open to
    Friday's close. Each is a question for him once the facts are in.
  - **What the Researcher found** (2026-12-01, `research/2026-12-01-23-hour-trading.md`;
    exchange notices and our supplier's own pages; not yet confirmed to be going ahead):
    - Overnight trading on US exchanges is due to start on Sunday 2026-12-06 at 9 PM
      Eastern: 23 hours a day from Sunday night to Friday at 8 PM, with an hour's pause
      from 8 to 9 PM, and nothing from Friday 8 PM to Sunday 9 PM. Of the New York Stock
      Exchange's group only one of its exchanges (Arca) is extending; Nasdaq is. The start
      still depends on two sign-offs that had not been given on 2026-12-01.
    - It is a separate overnight session. The 9:30 open, the 4:00 close, their auctions
      and the official closing price do not move. So a week scored from Monday's open to
      Friday's close is untouched.
    - Our app's "open" does not widen by itself. Every place that asks whether the market
      is open reads our own calendar, which holds the regular 9:30 to 4:00 session.
    - On the price source as the app uses it today, there is no current price overnight,
      and on the free plan our supplier's overnight trades are fifteen minutes late. So
      his rule that a price shown is the current one would forbid buying then.
    - So nothing in the app changes on 2026-12-06 unless he chooses. And the waiver wire
      does not shrink to an hour: the weekend, from Friday evening to Sunday night, stays
      closed everywhere, as do holidays.
- **The app follows the market's hours** (2026-12-02; typed in the Planner's chat). The
  Planner had recommended keeping regular hours (9:30 to 4:00) for now. He overruled it. His
  words: "What do you mean keep regular hours? That's if the market, if the NASDAQ, if
  whoever changes the market hours, then we also need to change them. We can't just still
  have our 9:30 to 4 thing. We need to reflect what the market shows. So if that gets
  implemented, whether it's on December 6th, whether it's a different day, we need to be
  ready to reflect that. So we're not keeping the regular hours. We're simply reflecting
  what is going to be, NASDAQ and NYSE is going to be doing. So if the top next thing, if
  that's something that we're still, haven't worked on because we have this idea that we're
  going to keep the regular hours, then that's something we need to change. We need to be
  ready to, at the drop of a hat, be able to switch this to have different hours. So we need
  to work on that first and foremost if that's not ready. And then secondly, we can move on
  to the crest boards."
  - Ruled by his words: when the exchanges change their trading hours, the app's hours
    change to match. The app does not keep 9:30 to 4:00 as its own rule. The change must be
    possible quickly, on whatever day the exchanges make it. This work comes first; the
    crest boards come second.
  - This overtakes the sentence above ("nothing in the app changes on 2026-12-06 unless he
    chooses"): he has chosen. It also overtakes the Planner's recommendation of 2026-12-01
    and 12-02 to keep regular hours.
  - The Planner's reading, not his words: "the hours" here are the hours a manager may buy
    and sell. Where this meets the 2026-10-08 ruling below ("like a real portfolio where i
    cant buy/sell after hours"), the later words win: once the app is switched, a manager
    can trade whenever the exchanges trade.
  - Not decided by these words, and each is his to decide: which price source serves the
    added hours (his rule that a price shown is the current one still stands, and today's
    source has no current price overnight); the words on screens that name 9:30 or "the
    close"; the day the switch is made. (Whether the scored week moves too was open here;
    he decided it the same day, below.)
  - **The switchover is kept light** (2026-12-02, later the same day; typed in the Planner's
    chat). His words: "Okay, since this isn't live and the switch hasn't happened yet, we
    don't need to stress too much about the formalities of switching from the classic 9:30
    to 4 to the new window. And because ultimately it is the same logic, right? It's just a
    larger expansion of the trading hours. So instead of a market closing at 4 p.m., it's
    going to be closing at, 11 p.m. Pacific time. Or sorry, instead of closing at like 1
    p.m. Pacific time, it's going to be closing at 11 p.m. Pacific time. So I'm not too
    worried about that switchover. I think that will be manageable. Do I have that
    understanding correct?"
    - Ruled by his words: the switch is not a ceremony. The app is not live, so the plan
      does not need a staged or scheduled changeover.
    - Told to him in reply, as corrections: the new daily pause is 5 to 6 PM Pacific (8 to 9
      PM Eastern), not 11 PM, and the week runs Sunday 6 PM to Friday 5 PM Pacific. The gate
      is the same logic over a longer window. What is not the same: our price source may
      have no current price in the added hours, and "the close" a week is scored at (1 PM
      Pacific) is no longer the moment trading stops.
  - **The scored week is the trading hours: B** (2026-12-02, later the same day; typed in the
    Planner's chat). Shown a drawing of two options (A: the week stays scored from Monday's
    official open to Friday's official close while trading runs longer; B: the scored week
    moves to match the trading hours exactly), with the Planner recommending A, he picked B.
    His words: "I don't understand the disconnect with what I'm saying and what you're
    presenting. It needs to be B. It absolutely has to be B. And I don't think that that is
    a complicated thing to have happen, because what is the difference between if the
    trading hours, right? Like, let's say it's Monday. Well, there's no difference between
    if it's Monday to Friday, 9:30 Eastern to 4 p.m. Eastern, or Monday to Friday, midnight
    Monday to like 11 p.m. Like, there's no difference. It's just a matter of when we take
    the snapshots. I don't quite understand why we would have to have a different scoring
    window than the trading hours. They have to match up, right? If they all of a sudden
    move the trading hours from just 12 p.m. to 1 p.m. Eastern, then we would just move the
    snapshots to reflect that. And that would be our scoring pivot. But we can't have it
    different. It has to be B. It has to, where your score comes from has to be the trading
    hours. There's the 1 hour. Once they move to 23-hour trading windows, the 1 hour break
    is where there is no effect of the score, right? That is when we can do all of our
    calculations on stuff. But we need to match the trading hours. Otherwise, what? We end
    our scoring early, and then what if there's a big move? What if there's a big shift?"
    - Ruled by his words: the week is scored over the hours the market trades. The week's
      first snapshot is taken when trading opens for the week and its last when trading
      closes for the week. Whatever the exchanges make the hours, the snapshots move to
      them. There is one window, not two. The hour with no trading is when the app does its
      calculations.
    - This overtakes the Planner's recommendation (A) and the earlier sentence in this
      passage that a week scored from Monday's open to Friday's close "is untouched". It is
      untouched only until the switch.
    - It also settles the question left open on 2026-11-18 ("whether scoring uses the same
      calculated price or the day's official open and close") in one respect: once the
      hours are longer, scoring cannot rest on the day's official 9:30 open and 4:00 close,
      because the week no longer starts and ends there.
    - The Planner's reading, not his words: on the new hours the week runs from Sunday
      9:00 PM Eastern to Friday 8:00 PM Eastern. A snapshot needs a price at that moment,
      so the price source for the added hours now serves scoring as well as buying. That is
      a condition to meet, not a reason to hold back; it is the same price-source decision
      already his.
  - **Scoring always takes in the whole of the market's hours, and the build starts now**
    (2026-12-02, later the same day; typed in the Planner's chat). His words: "Yes, the
    scoring window and the trading window are the exact same window, because if we make our
    scoring window an hour shorter than the trading window, and then that last hour there
    are big moves, big shifts, then what? That's like if we made the scoring window for an
    NFL game everything but the fourth quarter. Well, what if there's points in that fourth
    quarter that make or break a week, that change a season? We need to account for that.
    So there will never, and please make sure, never be a case where our scoring does not
    take in the totality of the market hours. We need an accurate reflection of what has
    happened from start to finish. That needs to happen. And what I'm saying is we can
    easily start making the changes and build it out with what we have right now, to where
    at a snap of a finger, we just change when the scoring window occurs to account for any
    changes in the market hours. We should have our code, we should have our app set up to
    where right now it's the 9:30 to 4 p.m. Eastern or whatever. At a snap of a finger, we
    just change how long that window is, and it will reflect."
    - Ruled by his words, as a standing rule: the scoring window and the trading window are
      the same window, always. There is never a case where a week is scored over less than
      the whole of the hours the market traded. This holds for any future change of hours,
      not only this one.
    - Ruled by his words: build it now, on today's hours (9:30 to 4:00 Eastern), so that
      changing the length of the window is one quick change and everything reflects it.
    - The Planner's reading, not his words: this is his go-ahead to build the plan's server
      work (the switch, claims, and the scored week on the window), all of which ships on
      today's hours. The Planner told him so in reply. It is not a go-ahead to make the
      switch, to choose or pay for a price source, or to contact a supplier.
    - Confirmed by him in his next message: "yes that's approval, but what build? build 18
      or building out this logic?" The Planner's answer: building out this logic on the
      server. It is not build 18 (the next app version), whose contents are unchanged, and
      it needs no app build to go out.
    - How the rule is kept, and it is the Planner's design: scoring has no setting of its
      own. The week's start and end are taken from the same window the trade gate reads, so
      the two cannot be set apart; a test fails if they ever differ.
    - **A game is never scored from the draft price; it waits** (2026-12-30; the
      Planner's reading of the rule above for a rare case, not his words, and he can
      overrule it. Asked by the Orchestrator after a simulator finding; not taken to him).
      - The case, on today's hours only: a manager in a league's first week who has no
        saved opening prices when Friday's scoring runs is scored by a stand-in, the
        gain from the draft price to a latest price from one exchange
        (`process-week-results/scoring-eligibility.ts`, the `fallback` scorer, read by
        the Planner on main `28a20f9c`). The opening prices must have been missing from
        Monday to Friday, past every retry and repair run. Planted by the Test Lead and
        never seen in production; in its plays with a supplier that hangs, the prices
        were saved the same Monday (its account).
        - *(Corrected the same evening by the Test Lead.)* That was true of its
          earlier plays. In a later play the prices hang from Monday's open until
          Tuesday's last retry, about a day, and 4 of 16 leagues have no opening prices
          by Friday, with no row deleted by hand. So it takes a supplier that is down
          for a day, not a plant. The 10 of 28 games below are from the earlier play,
          where the rows were deleted by hand.
      - Why it is not good enough: in the Test Lead's play 10 of 28 such games had
        another winner than Monday's opening prices would have given (its account). His
        rule asks for "an accurate reflection of what has happened from start to
        finish", and the app tells managers the week runs from Monday's open. A scored
        game is never scored again, so a wrong one stays.
      - The reading: on any hours, a game with a manager whose opening prices are not
        saved is not scored. It waits and is scored once they are saved, as every later
        week already does and as the first week already does off the regular hours
        (Guard 3c in the same file; the price spec, section 7). The week-start and
        week-end jobs can still write a finished week's rows from that week's own
        prices, so the wait ends by itself.
      - For the build, the Planner's recommendation and the Orchestrator's to order:
        make that guard hold on the regular hours too, in `process-week-results` alone,
        and ship it with the run-limit fix, which deploys the same function. Not left
        for the switch: the switch has no date, and every new league has a first week.
        The stand-in's code can go in a cleanup later. Not built.
        - Since (2026-12-31, 9:32 AM Pacific): on main as pull request 829
          (`81924ca5`), not deployed. It went further than the recommendation: the
          stand-in is removed, not switched off. Read by the Planner on main: no
          `fallback` scorer is left, a manager with no saved row who held anything is
          not scored in any week on any hours, a manager who held nothing is still
          scored as all cash, and the scoring job asks the price supplier for nothing.
          `snapshot-week-start`, `snapshot-week-end` and `process-week-results` deploy
          together once Friday's scoring has been checked (the Orchestrator's account).
        - Since (2027-01-01, about 4:47 to 4:49 PM Pacific): live. He deployed the
          three functions from main `080d8cbd` after Friday's scoring had been read
          and was right. The Orchestrator compared the live files with main: 21, 19
          and 25 files, none different and none missing, and each function answers
          our own refusal to a request with no key (its account; the Planner saw
          neither). The run limit of pull request 828 went live in the same deploy.
          No real run that does work has used the new code yet: the first are Monday
          2027-01-04's opening and Friday 2027-01-08's scoring.
          - The scoring read before the deploy, on the old code (the Orchestrator's
            account of two read-only queries he pasted): the holiday week closed on
            Thursday 12-31 and was scored on Friday 2027-01-01 at 21:15Z, "processed 5
            matchups; 0 refused"; no ended game was left unscored, the standings were
            right in all three leagues, and no held stock was left out of a score.
      - **A game that waited is still not to be scored a week late** (2026-12-30, the
        same evening; the Planner's reading, asked by the Test Lead as a question on
        rubric rule W3; not his words, not put to him, and he can overrule it).
        - What the Test Lead saw on the fix (`079e66be`; its account): after that
          day-long hang the opening prices were saved on Sunday at 8:25 PM Eastern, and
          the 8 waiting games were scored the next Friday at 4:15 PM, with week 2. The
          gains were right and a week late.
        - Why so late, read by the Planner in the saved list of production's jobs
          (`docs/architecture/db-snapshot.json` on main `28a20f9c`): the week-start job
          runs on Mondays and Tuesdays only (and on Sunday and Monday evenings), and
          the scoring job on Fridays, Saturdays and Sundays only. The supplier was back
          on Tuesday; nothing asked again until Sunday evening.
        - **The reading:** "never a week late" holds. The supplier could be read from
          Tuesday, so the week of waiting is our job times and nothing else, and no
          ruling of his accepts a late score for that. W3 is not loosened. Accepted as
          late: only a week whose opening prices the supplier could not give before the
          week's close.
        - It changes two things the Planner had accepted as "about a week" earlier the
          same day and on 2026-12-22 (a first week saved for some managers and not
          others; a week that opens on a Tuesday): both are this same wait, and both
          end with the same remedy.
        - For the build, the Planner's recommendation and the Orchestrator's to order:
          a week-start repair run on Wednesday, Thursday and Friday mornings, before
          the close. The job already writes a past opening day's prices and does
          nothing for a league that is complete, so the week is then scored on time at
          Friday's own scoring run. One line in the list of jobs: a migration, his to
          push. A scoring run after Monday's repair would still be three days late.
          Its own small change after the first-week fix; it does not hold that fix,
          because later weeks wait this way today and a score from the draft price is
          wrong for good. Until it is built the simulator's play fails W3, as a known
          failure with this entry as its reason, not as an excused one. Not built.
        - **The same on the longer hours, and wider** (the Test Lead's play that
          evening, seed 1 on `079e66be`; its account). Prices hang from just before the
          week opens on Sunday at 9:00 PM Eastern until Tuesday at 10:22 AM, just past
          the last retry: no league has opening prices by Friday, all 32 games of 16
          leagues wait, the prices are saved the next Sunday at 8:25 PM, and week 1 is
          scored a full week late with right gains. Weeks 2 and 3 are on time. A hang
          that ends five minutes earlier, inside that last retry, is caught up for all
          16 leagues on the longer hours and for 12 of 16 on today's.
          - Not played: one waiting stock that holds back only its own manager's games.
          - So the repair run is wanted before the switch, not after it. By the
            season plan's own test (its section 4, item 3) a known failure means the
            23-hour season is not done until the run is on main and this play passes.
          - Agreed by the Orchestrator the same evening, which took back its advice to
            accept the late week: the repair run goes in before the switch, as its own
            change after the first-week fix. It checks first that a Wednesday to Friday
            run writes nothing for a complete league and lands on no scoring or
            week-end job. The migration is his to push.
        - **Built the same evening, not on main and not pushed:**
          `feat/week-start-midweek-repair` @ `10dc1dfb`, local. A migration only
          (`20270105000000_week_start_midweek_repair.sql`), no function change. Read
          there by the Planner: one new job, `snapshot-week-start-heal`, at 15:05Z on
          Wednesday, Thursday and Friday (10:05 AM Eastern in winter, before the close
          on a half day too); it posts to the week-start job with the key read from the
          vault and the 180-second limit; no existing job is named, moved or changed,
          and the file stops before changing anything if the jobs are not as expected.
          Its header says the push has no rule on timing.
          - A league with all its opening prices is left alone: no price is asked for
            and nothing is written (the Orchestrator's reading of
            `classifyPositionCoverage`, confirming the Planner's).
          - With it on top of `0969cd89`, the Test Lead's season with the hanging
            opening (seed 1) passes with no rule broken on today's hours and on the
            23-hour day; without it the same season scored games a week late (the
            Orchestrator's account). Its full checks and an independent review were
            still running.
          - The migration's own note, and the one accepted wait: a week whose opening
            prices the supplier cannot give before the week's close is still late.
          - *(Made exact the same evening, from the independent review; the
            Orchestrator's account.)* The accepted wait is a little wider than "before
            the week's close". A repair is in time only until Friday's last retry,
            about 15:20Z (10:20 AM Eastern in winter): nothing asks for opening prices
            between then and that Friday's week-end run. So a supplier that is down
            from Monday's open and comes back on Friday afternoon still leaves the week
            late. Accepted by the Planner as the same wait: it takes four days of
            outage. Wherever this entry and the rubric say "before the week's close",
            read "before Friday's last repair try".
          - A stock with no price on the opening day gets an earlier close in these
            runs, by the same rule Tuesday's run already uses (the review).
          - The branch moved to `8246364f`: the header and one test changed, for a
            week that closes on a Thursday; the migration's statements are the same
            (read by the Planner: only comment lines differ). The review found no
            blocker (the Orchestrator's account).
        - Since (2026-12-31, 10:26 AM Pacific): on main as pull request 830
          (`e1875962`), and in production. He pushed `20270105000000` the same day and
          ran its checks file, which answered "pass": true: one active job,
          `snapshot-week-start-heal`, on `5 15 * * 3,4,5`, posting to
          `snapshot-week-start` (the Orchestrator's account of his run; the Planner saw
          neither). Read by the Planner on main `e78631b9`: the saved list of
          production's jobs (`docs/architecture/db-snapshot.json`, taken again after
          the push) holds that job.
          - It has not fired yet. Its first firing is Friday 2027-01-01 at 15:05Z, on
            the week-start function as deployed, which is still without pull requests
            828 and 829. That Friday is a market holiday after a week that closed on
            Thursday, so a run that does nothing is the expected result and shows only
            that the job fires and ends. The first firing that can show a repair, or a
            clean run with nothing to do in an open week, is Wednesday 2027-01-06.
          - Not on main yet: the simulator's play of the hanging opening with the list
            of known failures empty. In the Test Lead's runs before the merge it passed
            10 of 10 with the repair run (seeds 1 to 5, both sets of hours), and failed
            W3 again with the repair run taken out (its account).
          - Since (2026-12-31, later): that play is on main as pull request 832
            (`080d8cbd`), the list of known failures is empty, and on the merged commit
            it passed on both sets of hours (the Orchestrator's account; the Planner
            read the empty list and the rubric's W3 note there). So the simulator no
            longer knows of a week scored late for our own job times. What is still
            not shown: the job repairing a week in production.
          - Since (2027-01-01): its first firing went as expected for a holiday. The
            cron run at 15:05:00Z succeeded, and the function's own status row says
            success at 15:05:05Z with no work: four league-weeks not yet due and
            three already complete (the Orchestrator's account of his query). So the
            job fires, reaches the function and ends with a status. It had nothing to
            repair, and a real repair is still not shown. Its next firing, and the
            first in an open week, is Wednesday 2027-01-06, now on the new code.
        - As the simulator lists it (`sim/hanging-prices` @ `0969cd89`; the Test
          Lead's account): the season fails and the report names the game as known. The
          entry matches only a game whose opening prices were saved after its week was
          over and that was scored with the next week; a game never scored, or scored
          later than that, shows as new. The check does not yet know the one accepted
          wait (prices the supplier could not give before the close); that comes with
          the play, once the repair run exists.
  - **A week is scored on the hours it was traded on, and the switch waits for every
    finished week to be scored** (the Planner's reading, 2026-12-26, agreed by the
    Orchestrator; not his words, and not put to him). It follows from "the scoring window
    and the trading window are the same window, always", above. A week traded on today's
    hours ends at Friday 4:00 PM, whenever it is saved or scored: a price from 7:59 PM
    would score four hours in which nobody could trade.
    - What the app does, read by the Planner on main `98726e05`. Once a week has saved
      rows, its window is stored with its games. If the hours in force then give another
      window, the week-start and week-end jobs write nothing for that week and say a
      person must decide (`_shared/week-select.ts`, `storedWindowStale`). So a week caught
      unsaved by the switch is never scored on the wrong hours. It stays unscored.
    - So the switch's checklist has one more line: no finished week is unscored, checked
      by a query before the statement (added by the Orchestrator, by its account). If one
      is, the switch waits for it.
      - Since (2026-12-30, about 11 AM Pacific): that query is on main as pull request
        821 (`bb5bc483`), `docs/security/hours-switch-ready-check.sql`. Read there by the
        Planner: one `WITH ... SELECT` that writes nothing and answers one cell, with
        `ok_to_switch` and a `stop` list. Besides a week that is not finished with, it
        stops when the hours in force are not the regular ones, when the longer hours
        are not marked `price_ready`, when the market is open under either set of hours,
        when the next opening is less than 60 minutes away or not known, when the calendar does not
        cover the next 8 days, and when a claim is still being processed. A game with
        one side scored counts as not finished. He has been asked to run it once as
        practice and has not sent a result yet (the Orchestrator's account).
      - Since (Wed 2026-12-30, 11:07 AM Pacific): he ran it once as practice, in
        production, and it said stop, as it should at that hour (the cell he pasted,
        by the Orchestrator's account; not seen by the Planner). `ok_to_switch` false,
        the hours in force regular. Three reasons and no others: the longer hours are
        not marked `price_ready`, the market is open, and a week is not finished with.
        Three weeks were named, in three leagues, each "still being played"; none
        needed a person. No claim was unfinished.
        - All three weeks end Thursday 2026-12-31 at 1:00 PM Pacific. So production
          treats Friday 2027-01-01 as a holiday and closes that week on Thursday, which
          the Planner had read in the code and not seen in production.
        - What this shows: the check says stop on real data. It has not yet said yes in
          production.
    - If it happens anyway, putting the hours back lets the ordinary jobs close and score
      that week. Put back before Sunday 14:35Z, it is closed by that morning's repair run
      and scored at 15:00Z the same Sunday, and the switch can be made again that evening
      (the two weekend jobs of `20270101000000_week_end_second_chances.sql`). Put back
      later, it waits for Monday's repair run and Friday's scoring. From the migration's
      text, not seen in a run; the simulator's switch play is to show it
      (`plans/2026-12-26-simulated-season-on-the-23-hour-hours-scope.md`).
      - Since (2026-12-30, about 3:40 PM Pacific): seen in the simulator, not in
        production. The play `switch-caught` (seed 33) passed on main `98c4aebc`, with
        the 39 other seasons of the 23-hour set and no rule broken (the Test Lead's
        account; the Planner ran nothing). In it the hours change on Saturday at 8:00
        AM Eastern with Friday's closing prices unsaved, that day's closing and scoring
        runs write nothing for the week, the hours are put back on Sunday at 8:00 AM,
        the week is closed and scored that morning, and the hours change again that
        evening (read by the Planner at the top of `scenario_switch.ts`). The plan's
        section 8 has the whole account. The simulator's prices are made up, so this
        shows the app's jobs and says nothing of the real supplier at night.
    - **Accepted, not fixed:** a week with no saved row at all and no scored game (every
      holding bought in the week, or a week whose start never ran) is moved to the new
      hours and closed on them (`snapshot-week-end/index.ts`). By the reading above that
      is the wrong close. It needs the switch to land on an unscored week, which the
      checklist line prevents.
    - A week whose closing prices were saved before the switch and which is scored after
      it is expected to score as usual, from those prices. Not traced in the code; the
      simulator plays it.
  - **Prices in the added hours: start on what we have (A)** (2026-12-03; typed in the
    Planner's chat: "A"). He was shown what three read-only measuring runs found on the
    present supplier's free plan (run by him on 2026-12-02 and 03, just after the close,
    after 8:00 PM and at 1:24 AM Eastern, on ten stocks), then one drawing of two options
    for a Sunday at 11:00 PM Eastern, and a table.
    - What the runs found, as told to him: a heavily traded stock has a live buy and sell
      quote all night, seconds old and a few cents apart, while its actual trades arrive 15
      minutes late; a rarely traded stock has no overnight trade on any feed we can reach
      (two of the four tested have never had one) and its quotes are hours old and far
      apart; the feed the app uses today stops around 4:45 PM Eastern; live trades from
      every exchange need the supplier's paid plan, whose terms are personal use.
    - **A, picked:** the app follows the longer hours on the present supplier and plan,
      once the price work is built. Overnight, a heavily traded stock shows a live price
      worked out from its buy and sell quotes and can be bought and sold. A rarely traded
      stock shows its last real trade, and buying and selling it waits until it has a live
      price. The week's start and end are scored from real trades on every exchange, read
      after the close (the 15-minute delay has passed by then). No monthly cost.
    - **B, not picked:** stay on 9:30 to 4:00 until a full-market supplier is signed.
    - Told to him with the options, and not objected to:
      1. A does not meet his rule of 2026-11-18 (Scoring and standings: no refusal because
         the app has no price) for a rarely traded stock overnight. Under A such a stock
         waits. The Planner's reading, given as a reading: that mirrors the real market,
         where nobody is selling that stock at 11:00 PM.
      2. 4:00 to 9:30 AM Eastern is not measured. A depends on a live quote existing then
         too, so one more run in that stretch comes before the price work is built.
      3. A does not replace the feed he picked on 2026-11-18 (a calculated price for every
         stock). That is still needed before launch, and the enquiry, when he sends it,
         should also ask whether the feed covers the overnight hours. "No fresh price, no
         trade" stays as a safety net under any feed.
    - **Not asked, and not decided by this pick:** the words a manager sees on a stock
      that is waiting, and on a price worked out from quotes (the Design Lead's boards);
      how close together the two quotes must be, and how fresh, to count as a live price
      (the Planner's to propose in the price spec); the day of the switch; any supplier, any
      payment, any contact with a supplier.
  - **The app's part of the hours change goes in build 18 (A)** (2026-12-03; typed in the
    Planner's chat, asked "A · build 18 or B · the build after 18": "A"; he had first
    asked "what do you mean app side of the hour change?" and was answered before he
    picked). No drawing: it is only about which build. What he was told the app's part
    is: the screens that have today's hours written into the app itself and so need a
    new version on phones, namely a claim's fill time, when Cancel shows on a claim,
    Home refreshing when trading opens or closes, and the "+$ today" line and the
    week's days. Told with the options: the longer hours cannot be turned on until a
    build with these fixes is on phones; with A they can be turned on sooner, and
    build 18 gets bigger and waits on the hours boards he still has to see. B (the
    build after 18) was not picked. The Planner recommended A, because he put the
    hours work first. So build 18 is the claims screens, the four first-visit
    walkthroughs, the crest screens, each member's own code on Share, and the app's
    part of the hours change.
    - **Not decided by this pick:** the words and pictures for the added hours (the
      Design Lead's boards, still to be shown to him); the day of the switch.
  - **Build 18 waits for the rest of the hours screens (A)** (2026-12-07; typed in the
    Planner's chat, asked "Does build 18 wait for the rest of the hours screens?", A ·
    build 18 includes part 2 or B · build 18 ships without part 2: "A"). No drawing: it
    is only about which build. What he was told: the app's part is being built in two
    parts. Part 1, being built: the screen refreshing at the open and close, claim times
    and Cancel from the server, the Claims report's day, the two week lines. Part 2, not
    started: the lines he picked on the boards of 12-05, "since the close", "Last trade
    12:58 PM PT", "Buying waits for a live price." / "Selling waits for a live price."
    and "{SYMBOL} has no live price right now."; the list he was shown on 12-03 had none
    of them. Part 2 needs price information the server does not send yet; the app can be
    built and tested against the agreed format, and those lines stay hidden until the
    server sends it. Told with the options: with A build 18 gets bigger and later, and
    once the server's price work is live the longer hours can be turned on with no
    further app build; with B build 18 is on his phone sooner and the longer hours wait
    for a build 19 with part 2, one more build and one more phone pass for him. Told as
    the risk of A: if the price format changes after the measuring runs, a small build
    19 is needed anyway. B was not picked. The Planner recommended A.
  - **On the longer hours, claims fill on Sunday when trading first opens** (2026-12-05;
    typed in the Planner's chat: "claims fill sunday when trading first opens"). How he
    came to it: shown the Design Lead's board on which day a Sunday-evening claim is
    listed under, he asked "wont the claims fill at markets open on monday?" and then
    "the market will open on sundays after the proposed hour change?". He was told:
    today claims fill Monday at 9:30 AM Eastern, and that stays for as long as the app
    is on today's hours; after the switch the week's first trading is Sunday 9:00 PM
    Eastern (6:00 PM Pacific), while the official open stays Monday 9:30 AM Eastern, so
    both "when trading first starts on Sunday evening" and "at the market's open on
    Monday" were real options; and that claims waiting for Monday while trading opened
    Sunday would let a manager buy ahead of the waiver order. Until this ruling, claims
    at the window's first opening was the Planner's reading of his words of 2026-12-01;
    it is now his ruling. The server work was already built this way (pull request 2 of
    the hours work).
    - Told to him and still owed by the Planner, in the price spec: what happens to a
      claim on a rarely traded stock that has no live price yet at the Sunday opening.
    - **Not decided by this ruling:** which day the Claims report lists those claims
      under (the board's A, Sunday, or B, Monday). Asked next; see the rule below.
  - **The Claims report lists a claim under the day it happened: Sunday (A)**
    (2026-12-05; typed in the Planner's chat on the Design Lead's board
    `#call-hours-claims`, two whole phones side by side and a second picture of the list
    of days opened: "A"). A: claims that fill Sunday evening are listed under Sunday
    ("Sun, Dec 6"), the day they filled, and a week of reports runs Sunday to Thursday.
    B (the trading day: "Mon, Dec 7", Monday to Friday) was not picked. The Design Lead
    and the Planner recommended A: the claim line says it fills Sunday, and Activity
    lists those buys on Sunday. No new words. On today's hours nothing changes: reports
    run Monday to Friday.
    - The same in both options, and not part of the choice: the claim line shows the
      fill time the server gives, and Cancel stays until that time.
    - For the build: the server still stores a claim under its trading day (Monday).
      The report's day is the date of the moment that day's trading window opens, which
      the app already reads from the server.
    - **That date is read in Eastern time** (2026-12-07; the Orchestrator's reading, the
      Planner agrees; told to him and not yet answered, his to overrule). The report's
      day is the Eastern date of the moment that day's claims filled. It follows "keep
      the market's day" (Times show in the player's own time zone, above): a report's
      day is the name of a day, not a clock time. A phone in the United States reads the
      same either way. Read in the phone's zone, Monday's report would say "Tue" in
      Sydney on today's hours.
  - **The two Home lines that named "Monday's open" say the times (A)** (2026-12-05;
    typed in the Planner's chat on the Design Lead's board `#call-hours-week`, two
    pictures of two whole phones, Home before the draft and Home before the season,
    drawn in Pacific: "A"). The lines, approved with the pick, as his phone shows them
    on the longer hours:
    - Before the draft, the tip: "Your week runs Sun 6:00 PM to Fri 5:00 PM PT. Best
      performance wins." It replaces "Your week runs Monday's open to Friday's close.
      Best performance wins."
    - Before the season, the line at the bottom of the week card: "Scoring starts Sun
      6:00 PM PT." It replaces "Scoring starts at Monday's open." *(Cut 2026-12-12 with
      his yes to "Home without the small lines": the card shows the week's opening as a
      bare time. The reversal was noted on the board, not said to him in words.)*
    - The day and the times are not typed: they are the week's first opening and last
      close as the server gives them, shown in the phone's zone with its label. On
      today's hours the same lines read Mon 6:30 AM and Fri 1:00 PM PT (9:30 AM and 4:00
      PM ET).
    - B, not picked: "Your week runs from the market's open to Friday's close. Best
      performance wins." and "Scoring starts when the market opens."
    - The Design Lead and the Planner recommended A: "the market's open" reads as Monday
      morning, and "Season starts Sun 6:00 PM PT" already sits above that card.
    - Not on the board, because they stay true: the lines that name only Friday's close.
    - **Two cuts, when the week's times cannot be read from the server** (2026-12-07;
      the Orchestrator's, for the build; **approved by him 2026-12-28** in the copy
      summary, "yes, keep all five as they are", Direction). The line that carries the week's
      times, where it is used as a walkthrough's first page (Matchup), reads "Best
      performance wins." alone. The week card's "Scoring starts ..." line is not drawn.
      Neither ever prints a typed or made-up day or time. Cuts of approved lines, no new
      words.
  - **After the close and at night, "today" is the regular day and a second figure says
    "since the close" (B)** (2026-12-05; typed in the Planner's chat on the Design
    Lead's board `#call-hours-today`, two pictures of two whole phones, the same Monday
    at 3:00 PM and at 11:00 PM Pacific: "B"). B, as the brokers show it: "+$96.10 today"
    is the day's regular hours, fixed at the official close (1:00 PM Pacific); after it,
    "+$8.40 since the close" at 3:00 PM, which reads "+$25.17 since the close" at 11:00
    PM, until the 6:30 AM Pacific open. New words, approved with the pick: "since the
    close".
    - A, not picked: one line that follows the exchanges' trading day ("+$104.50 today"
      at 3:00 PM, counted from Friday's close; "+$25.17 today" at 11:00 PM, where
      "today" already means Tuesday's trading).
    - The Design Lead and the Planner recommended B: it is how Robinhood shows
      after-hours moves, and "today" keeps meaning the day on the phone. Told to him as
      B's costs: the new words, and two more lines at his text size.
    - Told with the options: both are measured from an official close, which every
      stock has, never from the end of trading at 5:00 PM Pacific; and this is display
      only, the week's score runs over the whole trading window (his ruling of 12-02).
    - For the build: the server sends the two most recent official closes, each with
      its date, picked by date. The board drew Home; a stock's own "today" follows the
      same rule.
    - **Sunday evening on the longer hours** (the Design Lead's ruling at the part 2
      gate, 2026-12-09; **approved by him 2026-12-28** in the copy summary, "yes, keep all
      five as they are", Direction). After
      trading opens (6:00 PM Pacific) Home shows "+$8.40 since the close" alone, counted
      from Friday's close, with no "today" figure: Friday's change is not "today" on a
      Sunday. Before the window opens on Saturday and Sunday, no figures. Without this a
      Pacific phone would show no movement all Sunday night while a London phone, where
      it is already Monday, would; that breaks his rule that the screen follows the week
      window wherever the phone is. No new words.
    - **Home and the stock sheet use the same official close** (2026-12-10, typed in the
      Planner's chat; a rule asked in one sentence, no board). Asked: "on the longer
      hours, should Home's "today" and "since the close" figures use the same official
      closing price the stock sheet uses?" His word: "yes".
      - Told to him with it: with a yes the two screens always agree to the cent, and it
        needs one small app change before build 18 is cut; with a no, Home would work
        from the chart's price history, one small exchange's close, and the same stock
        could show slightly different gains on the two screens (1 to 22 cents apart on
        the one day measured). The Planner recommended yes.
      - For the build: the batch price read that Home makes carries each stock's two
        most recent official closes, as the single read does
        (`docs/plans/2026-12-05-prices-in-the-added-hours-spec.md`, section 3). Which
        feed supplies the official close is still open there (section 2).
      - Nothing a manager sees changes in build 18: the figures stay hidden until the
        longer hours are switched on.
  - **A stock waiting for a price at night says so at the price (A)** (2026-12-05; typed
    in the Planner's chat on the Design Lead's board `#call-hours-waiting`, two whole
    phones side by side and a third picture of what is the same in both, a rarely
    traded stock's sheet at 11:00 PM Pacific: "A"). The lines, approved with the pick:
    - Under the price: "Last trade 12:58 PM PT" (the time of the stock's last real
      trade, in the phone's zone).
    - Under the greyed Review buy button: "Buying waits for a live price." For a sale:
      "Selling waits for a live price."
    - The same in both options, and approved with them: when a stock loses its live
      price between the screen and the tap, the server refuses and the sheet says
      "WDFC has no live price right now." (the stock's own symbol), in the colour of a
      refusal.
    - B, not picked: the price as it looks by day, and one line under the button, "No
      live price now. Last trade 12:58 PM PT."
    - The Design Lead and the Planner recommended A: his rule of 2026-11-18 says a
      price shown is the current one, so an older price is marked where it is read.
    - For the build: the server sends "waiting" as a state of its own, with the last
      trade's price and time; no threshold is shown on screen.
    - **When the last trade was on an earlier day** (the Design Lead's ruling at the
      part 2 gate, 2026-12-09; not a pick of his then; approved 2026-12-28 as lines 9
      and 10 of `walk-words-lines.png`: "yes, keep all ten as they are.", see Direction).
      "Last trade 12:58 PM PT" on a Sunday evening would read as today when
      the trade was Friday's, against his rule that an older price is marked where it
      is read. So: a trade today reads as approved; within 6 days, "Last trade Fri 12:58
      PM PT" (the app's own day-and-time form, as in "fills Mon 6:30 AM PT"); older,
      "Last trade Mon, Nov 30" (the Claims report's date form, no time). Approved words
      in a changed shape; no new words.
  - **A price worked out from quotes at night gets no label (A)** (2026-12-05; typed in
    the Planner's chat on the Design Lead's board `#call-hours-quotes`, two whole
    phones side by side, a heavily traded stock's sheet at 11:00 PM Pacific: "A"). A:
    the sheet looks exactly as it does by day. B (one line under the price, "From live
    buy and sell quotes") was not picked, so those words are not approved. The Design
    Lead and the Planner recommended A: the price is live and can be traded on, a
    label would read as a warning, and it is an explainer line (UX rule 12).
    - Told to him with the options: at night a buy or a sale fills at this worked-out
      price, not at an actual trade.
    - Not decided, and not on any screen: how close together and how fresh the two
      quotes must be to count as a live price. The Planner proposes them in the price
      spec after the 4:00 to 9:30 AM Eastern measuring run.
  - **A night price needs a real offer on both sides, fresh and close together; no
    minimum size** (2026-12-28, about 6:39 PM PT; typed in the Orchestrator's chat;
    relayed to the Planner and checked against that chat's transcript). Asked "Do you want
    me to drop the $1,000 check and accept that small risk?", his words: "yes, drop the
    $1,000 check".
    - What led to it, his words nine minutes before: "why do we need to check to see if
      people are buying and selling ford or any other stock? this is all simulated and not
      real money". And before that: "i worry about placing a minimum of 1000 in case
      someone could sell less than that." (The check never looked at a manager's trade,
      only at the market's quote; he was told so.)
    - **The risk he accepted,** as it was put to him just above the question (the
      Orchestrator's words): "on a rarely traded stock at night, someone with a real
      brokerage account could set our price by offering to buy and sell a single share."
      It is finding F2 of the security review of the first build (2026-12-18). It is now
      a known, accepted risk and is not raised again as an open finding.
    - **What stays,** told to him with the question: a real offer on both sides (each
      with a size above zero), less than a minute old, and close together in price (no
      more than 1% apart). He was told these two keep the game fair even with made-up
      money: a manager must not buy at the price from before the news, and a price the
      two sides do not agree on is not known.
    - **What goes:** any minimum size on a quote. It was 100 shares as a guess
      (2026-12-18), then $1,000 on each side by the Planner's ruling at about 6:14 PM PT
      the same evening, after his run showed 100 shares would have made AAPL, TSLA, AMZN
      and AMD wait all night. He read that ruling and dropped the check 25 minutes later.
    - Not covered by his words: the two numbers that stay (one minute, 1%). They are the
      Planner's, set from the measuring runs, and are on no screen.
    - Nothing on a screen changes. For the build: `quoteDeepEnough` and its constant go,
      the one-sided test stays (the price spec, section 4). Not on main yet.
      - Since (2026-12-30, about 8:25 AM Pacific): on main as pull request 820
        (`fb408d4c`). Read there by the Planner: `_shared/price-state.ts` has no size
        floor, and keeps the age test, the gap test and the test for a side with no
        size. Its seven functions are not deployed yet (the Orchestrator's account),
        so production still runs the code from before it, with a size floor. The
        quote rule is reached only off the regular hours (the header of
        `price-state.ts`), and the app is on the regular hours.
      - Since (2026-12-30, 1:43 PM Pacific, 21:43 UTC): deployed. He deployed all
        seven functions from main `a69374af`: `claims-run` (version 6),
        `draft-autopick-sweep` (20), `draft-control` (21), `quote` (74),
        `record-trade` (29), `ticker-quotes` (38) and `validate-and-record-pick`
        (28). The Orchestrator compared every live file with main and found none
        different; the only files of main not in a live bundle are `claims-run`'s two
        test helpers (its account, not checked by the Planner). Read by the Planner:
        nothing under `supabase/functions` differs between `a69374af` and main after
        pull request 823 (`98c4aebc`). This shows the live code equals main, so
        production no longer has a size floor. It does not show the rule at work: no
        night price has been read by the live code, because the app is still on the
        regular hours, where the quote rule is not reached.
  - **With this the words and pictures for the added hours are all picked** (decision 3
    of the hours plan): the Claims report's day, the two Home week lines, "today" at
    night, a waiting stock, a price from quotes. Still his: the day of the switch.
  - **Getting the app onto the 23-hour window is the main thing** (2026-12-18, typed in
    the Orchestrator's chat at about 9:48 and 9:52 AM Pacific; read by the Planner in that
    chat's transcript). The first message is quoted in full under Claims ("Paused the same
    day"). The second, in full: "So then I think there needs to be some way to mark. So
    then once we do this new build where the 23-hour trading comes into effect, obviously
    for NASDAQ listed stocks, it'll happen basically almost instantaneously for majority of
    the week because of the 23 hours. But we need to figure out a way to somehow almost
    like mark which ones are like NASDAQ versus NYSE so that the user knows, well, this
    isn't going through because it's not listed on the exchange that has the expanded
    hours. So that's another wrinkle we have to think of. But I think that it's a lot of
    this discussion right now is kind of pointless until we get there, until we get to
    that, the app is updated to where that 23-hour trading window goes into effect. So the
    main thing is getting there where the app recognizes, NASDAQ and the exchanges that
    have the 23 hours and the ones that don't."
    - Ruled: the switch to the longer hours comes before the claims-wait work.
    - Three things his words take as so, and what the record says. Each was told to him
      the same day; none is his ruling.
      1. "Once we do this new build": the switch is not made by a build. Build 18 already
         holds the app's part. What is missing is the server's price work (the price
         spec, a draft) and then the switch itself, which is his statement.
      2. "NASDAQ versus NYSE": the Orchestrator's answer to him: a stock trades overnight
         on the exchanges that have the longer hours whichever exchange lists it. The
         Researcher's report agrees (`docs/research/2026-12-01-23-hour-trading.md`, A12
         and A15): five exchanges trade in those hours, the main NYSE is not one of them,
         and the price feed for NYSE-listed stocks runs the same longer schedule. What
         differs from stock to stock is whether it has a live price at that moment.
      3. "Instantaneously" for 23 hours: on the present price plan (his pick A,
         2026-12-03) a live price exists in the added hours only from 8:00 PM to 4:00 AM
         Eastern, and only for heavily traded stocks. From the 4:00 PM close to 8:00 PM,
         and from 4:00 AM until the one-exchange data wakes, no stock had a live price on
         any free source (measured 2026-12-02 to 12-07; the price spec, section 2; told
         to him on 2026-12-07). A live price for every stock in every hour needs the
         full-market feed, which waits on his word ("we wont send out yet ill ask when
         ready").
    - His marking idea ("so that the user knows ... this isn't going through because"):
      the mark he picked on 2026-12-05 already does this for each stock, by whether it has
      a live price and not by where it is listed: "Last trade 12:58 PM PT", "Buying waits
      for a live price.", "{SYMBOL} has no live price right now." It is in build 18 and
      shows once the server sends the new fields. A mark by listing exchange is not built
      and not planned, for the reason in point 2. If he still wants one, it is asked with
      a drawing.
    - Still his: the day of the switch, and whether the hours with no live price on the
      present plan are acceptable for it.
  - **The price work is approved to build** (2026-12-18, about 4:07 PM Pacific; typed in
    the Orchestrator's chat; read by the Planner in that chat's transcript). Asked "Should
    I start building the price work now, so the app can switch to the real market hours as
    soon as it's done?", his words: "yes, start building the price work".
    - What led to it, his words a minute before: "Okay, so then what are we doing here?
      Clearly, I need you to lay out what exactly we're checking right now, instead of just
      getting our app aligned with the actual market hours. Because all this like pre-post
      market checking doesn't make sense if we're using incorrect out-of-date hours."
    - Told to him with the question (the Orchestrator's words, in short): the switch is
      one command and needs no new build; what holds it is the price, because today's buy
      has no age limit and is safe only while the app is closed in those hours; the price
      work makes a buy fill only at a current price, and a stock without one shows "no
      live price right now" (his 2026-12-05 pick); the measuring runs tune the work's
      numbers and do not hold the build; the other way is the paid full-market feed,
      "your call whenever you want it".
    - Approved by these words: building the server work of the price spec
      (`plans/2026-12-05-prices-in-the-added-hours-spec.md`). The spec's two numbers (a
      quote no older than 60 seconds, its two sides no more than 1% apart) and the source
      of the official close start as the Planner's proposals and are set by the runs.
    - Not approved by these words: making the switch, the statement that marks the longer
      hours as ready for it, any supplier, any payment.
    - **A discussion he asked for, owed until 2026-12-25; the claims part waited for it**
      (the same day, earlier, typed in the Planner's chat): "conversation about when things
      should fail is a little irrelevant, seeing as though a lot of stocks are going to be
      trading on a 23-hour window. So I need you to familiarize yourself with the changes
      to the expanded trading hours, and then we can have a discussion about when things
      should fail and when not, because most of this I think is just not applicable to
      reality." The Planner read up and answered the same day; the discussion itself had
      not been had. Until 2026-12-25, what a claim does at an opening with no live price
      was built from his 2026-12-09 rule and nothing newer.
      - **Lifted 2026-12-25** by his go to build claims: "yes start building claims" (under
        Trading, "Go to build claims", which has what he was shown and what he was not).
        Earlier that afternoon the Orchestrator had given him the rules for when a claim
        waits and when it ends, and told him "I think that covers the talk you wanted
        before anything got built, so claims can start." He did not say in words that the
        discussion is had; he said to start. That it settles the discussion is the
        Orchestrator's reading, and the Planner's.
  - Plan: [`plans/2026-12-02-follow-the-markets-hours.md`](plans/2026-12-02-follow-the-markets-hours.md)
    (server work approved to build, 2026-12-02; price source picked, 2026-12-03).
- **Trading window** (2026-10-08): the market-hours rule stays. Giorgio considered a
  fantasy-style lock (trade only while the market is closed) and ruled against it: "im
  leaning keeping it like a real portfolio where i cant buy/sell after hours." Decision on
  the Planner's three options: "Immediate A with C as the long term plan", where A = trade
  only while the market is open, and C = later, orders placed after hours that fill at the
  next open (Robinhood-style). C is parked as a future plan, not built now.
- **Search and save any time** (2026-10-08): "a user should still be able to search a stock
  when they arent allowed to buy. they should still be able to search and add stocks to a
  watchlist or something to save for later." Search never depends on market hours; a
  watchlist exists (plan: [`plans/2026-10-08-trading-window-and-watchlist.md`](plans/2026-10-08-trading-window-and-watchlist.md)).
- **Stock search gets its own tab** (2026-11-16, build 1.3.0 (14)). Giorgio's words: "right
  now, the only place to look up a stock is when you go to buy a stock. There should be some
  sort of search feature. Maybe there's just a new tab at the bottom that's just a little
  magnifying glass or something, and there's just like a search, kind of like a discover or
  like a search, almost like a waiver wire kind of style for if it's fantasy football. That
  way... I can go in and I can look at different stocks and I can kind of look around, see
  different markets, something like that. So maybe that's something that we start planning is
  almost like a what our version of like the waiver wire is going to look like a discover page
  where I can go and search up stocks and then add them to a watch list or add them to
  something like that. Also, once the season begins, because right now, if I want to look up a
  stock, I have to go to the buy a stock tab or bar in the portfolio."
  - Shown his 2026-10-09 pick (A: the watchlist as a tab inside "Buy a stock" plus a
    "Watching" section on Portfolio, four tabs) beside B (search, the watchlist and browsing
    in a tab of their own in the bottom bar, five tabs), he picked **B**. This replaces
    decision 12 of the watchlist and claims plan for where it lives. Everything else in that
    plan stands: search any time, the per-league watchlist, daily claims, the waiver order.
  - *(2026-12-17: narrowed. A sale can now be part of adding a stock, "sell one and buy it
    in one go" at the top of Trading. Selling on its own stays on a stock you own.)*
  - **Buying lives in the new tab; selling stays on a stock you own** (2026-11-18; typed in
    the Planner's chat). His words: "Now, for the discover, I think then the buy stock should
    live in that new tab. I think if I go to my portfolio and I click on on a stock that I
    own, I still have the option to do the selling from there. But this new discover tab
    should be the true home of the buy and sell and the search function when it comes to
    stocks."
    - So "Buy a stock" leaves Portfolio and the new tab is where a manager searches and buys.
      Tapping a holding on Portfolio still opens its card with Sell. A stock you hold can
      still be sold from wherever its sheet opens, search included (2026-10-10, board
      `#call-sell-from-search`).
    - He called it "discover" here, as he did on 2026-11-16. The tab's name is still not
      decided.
  - **The new tab is the fifth, last on the right** (2026-11-18, A/B mockup in the Planner's
    chat). Shown A (Home · Matchup · League · Portfolio · the new tab) beside B (the new tab
    in the centre, League and Portfolio each one place to the right), he picked **A**. The
    four existing tabs do not move.
  - **Its name should say it is where you buy and sell, not only search** (same message). His
    words: "I'm thinking we should name it something like market or something where it also
    indicates that it's not only a search, but also where you could buy or sell your
    portfolio." So "Discover" (his working word until now, used in the mockup) and "Search"
    are out.
  - **The tab is called "Stocks"** (2026-11-18, three-way mockup in the Planner's chat: A
    "Market", B "Trade", C "Stocks"). His words: "That's actually a really good stocks is
    actually a really good suggestion, seeing as though it kind of let's not do trade. Let's
    do C, option C, stocks." What he was told with the options: "Stocks" is the direct match
    for the "Players" tab in ESPN, Yahoo and Sleeper; "Market" already means the stock
    market's hours elsewhere in the app ("Market closed"); "Trade" in fantasy football means
    swapping with another manager, which this app does not have. "Stocks" is approved copy
    for the tab's label. The icon is the Design Lead's to choose; the magnifying glass in
    the mockup was a stand-in.
  - **The Stocks tab is about buying and seeing what is available; selling is done from your
    roster, as in fantasy football** (2026-11-18, the same conversation, after being shown
    the tab opening on search alone or on search plus our categories). His words: "So
    thinking in terms of ESPN fantasy football, right? For me to drop a player, I do that
    from my own roster, which would be like the portfolio here. So the selling aspect isn't
    really going to be too heavily involved in this part. It's more going to be the buying
    and seeing what's available. So what I want you to do is research the players tab and
    the waiver wire of ESPN Fantasy Football, Yahoo, Sleeper... and kind of understand how
    that UI, UX looks like, those mechanisms, and then we can try to reflect that here."
    - This narrows his earlier "true home of the buy and sell" (above): the tab is the home
      of search and buying; selling lives on Portfolio, on a stock you own. A stock you hold
      can still be sold from its sheet wherever that opens.
    - He did not pick between those two mockups (search alone, or search plus categories);
      the research came first.
  - **The Stocks tab opens on a list of the stocks you can get** (2026-11-18, after the
    research in `docs/research/2026-11-18-players-tab-and-waiver-wire-ui.md`; A/B mockup in
    the Planner's chat). The research found that the three apps' Players screens are one
    list that search and filters narrow, never an empty search field (ESPN's site opens on
    "all available players"). Shown that layout with A (only stocks nobody in the league
    owns) beside B (every stock, with owned ones marked "You own this" or "Owned by {name}"),
    he picked **A**.
    - So, decided: the tab opens on a list, not an empty search; search narrows that same
      list; a stock owned by you or by another manager is not in the default list.
    - Told to him with the options and not objected to: an owned stock can still be found by
      searching for it; our categories stand in for positions as the filters.
    - The mockup was a first draft from descriptions, and he was told so. NOT decided, and
      not to be built from the mockup: the layout itself (rows, the filter presentation, the
      "All" chip and the plus button were placeholders), which waits for his screenshots of
      the real apps; the order of the list (the Planner's proposal, largest companies first,
      was mentioned and not asked); and any trending or "most added" list.
  - **Each row of that list shows the stock's price, under tight limits** (2026-11-18, A/B
    mockup in the Planner's chat). Put to him as a conflict with his own ruling ("I don't
    want people to be able to scrape anything", 2026-10-08, the reason the stock table was
    locked down on 2026-11-16): a list of every available stock is a way to walk the stock
    universe, and with prices on the rows it is a way to collect our stored price for each;
    limits make that slow, members-only and logged, not impossible. Shown A (the price on
    every row) beside B (name and category on the row, the price only when a stock is
    opened), he picked **A**.
    - What he was told A comes with, and so what the build owes: the list is for signed-in
      members of that league only, paced per person, capped per page, and logged; the prices
      are delayed ones; only stocks nobody in that league owns are listed.
    - This is a knowing exception to "nothing scrapable" for this one list, not a change to
      that rule. Nothing else about the stock table opens up.
  - **The list opens with the largest companies first** (2026-11-18, A/B mockup in the
    Planner's chat). Shown A (largest companies first) beside B (A to Z by ticker), he
    picked **A**. The reason given to him: ESPN opens its list on the most widely rostered
    players so the names you know come first; a stock has one owner per league here, so that
    measure does not exist, and company size is the nearest stand-in that needs no new data.
    - Told to him: the company-size figures come from the current data supplier and are
      refreshed in the background, so the order can lag the market a little; the figure is
      used only to order the list and is not shown.
    - This is the order the list OPENS in. Whether a manager can re-sort it (by price, for
      one) is part of the layout and is not decided.
  - **The list's layout, modelled on ESPN's Players tab: a plus on each row, and search as
    an icon** (2026-11-18, the Design Lead's board `design/stocks-list-1118`, PR #534, drawn
    from his own screen recording of ESPN's Players tab; shown to him in the Planner's chat).
    The board asked two things, "A or B, and C or D"; his answer: "A+C".
    - **A:** each row has a round plus at its left edge. It opens the review; it never
      trades in one tap. It is teal while the market is open (a buy) and brown after the
      close (a claim), as ESPN's is green for an add and orange for a waiver claim. B (no
      button; tap the row) was not picked.
    - **C:** search is the first icon in the row of category chips; tapping it swaps that
      row for a search field with Cancel and shows a plain list of results. D (a search
      field always visible above the chips) was not picked.
    - **The search field has a way to clear what was typed** (2026-12-11, on build 18's
      Stocks search, step 11 of the phone pass; typed in the Orchestrator's chat, relayed
      to the Planner and checked against that chat's transcript): "search works, all four
      showed up. one thing to add, in the search bar there should be a way to clear the
      text. right now i have to manually hit the backspace on my keyboard."
      - Ruled: a search field with text in it can be emptied in one tap.
      - A reading, the Orchestrator's and the Planner's, his to overrule: it is the small
        × inside the field's right end, as iOS draws it, shown only while the field has
        text. No new words. "Cancel" stays and still leaves search.
      - A reading on scope, his to overrule: all three search fields get it. The app has
        three, built two ways: the Stocks search he was using (its own field in
        `components/stocks/StocksScreen.tsx`), and the draft room's and the draft queue's
        (both `components/SymbolSearchField.tsx`).
    - A row, as drawn: the stock's logo, ticker, "name · category", and its price. The chips
      are "All" then our categories, scrolling sideways; a chip filters the list.
      *(2026-12-12, "Stocks without the small lines": the category leaves the row, except
      in a league whose slots are tied to a category.)*
    - Copy: **"All"** is new and was marked as the one new word on the board and in the
      question put to him ("is 'All' approved?"). His answer named only the letters; it is
      treated as approved with the pick, as board copy has been before. **Approved in words
      2026-12-28** in the copy summary ("yes, keep all five as they are", Direction).
    - Told to him with the board, and not objected to: the star (the watchlist) and the
      brown after-hours plus (a claim) belong to the October watchlist and claims plan and
      are not built; in the first version the plus after hours opens the stock's sheet, which
      already says when the market reopens, and the star arrives with the watchlist. ESPN's
      "Trending and recommended" section is left out until the app has the data for it.
  - **In a finished season the Stocks tab can be browsed but offers no way to buy (A)**
    (2026-11-18, the Design Lead's board `design/three-calls-1118`, PR #548, call 2; typed in
    the Planner's chat: "2 A"). The list stays; the rows have no plus; a stock's sheet has
    no Buy and no line about the season. B (the plus kept, and the sheet saying the existing
    "{league}'s season is over.") was not picked.
  - **The tab's icon is a storefront (B)** (same board, call 3; "3 B"). A, the magnifying
    glass, was his first idea for the tab (2026-11-16) and what the day's mockups showed; it
    was not picked. The reason given to him: the search button inside the tab is also a
    magnifying glass, so with A one icon would mean two things on one screen, and the
    storefront says where you get stocks.
  - **A long ticker shrinks to fit its round badge (A)** (2026-11-19, the Design Lead's board
    `design/ticker-disc-1118`, PR #565; typed in the Planner's chat: "A for ticker"). The
    round badge on a stock row (Holdings, the Stocks list, search) could not fit a
    five-letter ticker at the app's 11pt minimum, so GOOGL, BRK.B and AMGN showed as "GO…",
    "BR…" and "AM…". With A the badge stays round, the rows stay aligned, and the text in
    the badge shrinks to fit (about 9pt). That is the one exception to the 11pt rule, allowed
    because the full ticker is printed beside the badge. B (the badge widens into a pill on
    those rows) was not picked.
    - Trade history has its own copy of the same badge, with the same defect. It was not on
      the board he picked from. The Planner's reading, not his words: the pick is how that
      badge behaves, not a look for three screens, so it covers Trade history and any other
      copy of the badge at the same size (UX rule 5, the same thing looks the same
      everywhere). A copy of the badge at a different size, where the text would go well
      below 9pt, is not covered and goes to him first.
  - Not decided: whether a manager can re-sort the list, and what else
    browsing offers ("look around, see different markets"). Browsing by our own categories needs nothing new; lists
    that depend on live market data (movers, most active) wait on the price-supplier
    decision. These go to him as mockups in the plan's revision. The names in the mockup
    ("Stocks", "Watching") were placeholders.
  - **The Stocks tab goes into a build whole, not half done** (2026-11-22, typed in the
    Planner's chat). The tab as built (the list, chips, search, the plus) is merged and in
    no build. Asked whether build 18 should go out with it as it is and the rest follow
    after the Expo upgrade, he said no: "I don't want to just throw in a stocks tab that's
    like halfway done, that there's still major elements that are not done... if we have
    something kind of an idea floating around, I would rather work on getting that
    implemented into a build instead of doing a build and then having to go back and do
    more fixes. So if anything, I would actually want to get those four elements in the
    build. And then from there, we do the build and then we do the upgrade."
    - The four elements, as listed to him: the star and the watchlist; claims after the
      market closes (the waiver wire); trending and most-active lists; re-sorting the
      list. The first two are the approved October plan
      (`docs/plans/2026-10-08-trading-window-and-watchlist.md`), not built.
    - The order, his: these four, then build 18, then the upgrade.
    - A correction he made, kept here so it is not repeated: the Planner had presented
      "the rest after the upgrade" as following from his own reasoning. His words: "That's
      not my own reasoning."
  - **Trending on the Stocks tab is today's top movers (B)** (2026-11-22, A/B mockups in
    the Planner's chat; typed there: "B"). The list ranks stocks by today's price change
    across the whole market, each row with its price and "+11.2% today" in its sign
    colour. A (the stocks managers bought or claimed most in the past seven days, from our
    own data) was not picked, and neither was "A now and B later".
    - **It is built now, on the stocks where our data is good, with no supplier** (the
      same day). The Planner had told him B needed the price supplier and that build 18
      would wait on it. He questioned that: "can't we just look at, we calculate the
      percentage moves already... why can't we just have a cron job or something work and
      figure out what the top movers are? I don't see why that requires anything else than
      the information that we already have." He was right; the Planner had overstated it.
      The app already works out a stock's change today from the current source, and a
      scheduled job can rank a set of stocks. What needs a supplier is only the WHOLE
      market: the current source sees one small exchange, so a rarely traded stock's
      latest trade can be hours old, and those stocks are the ones that top a whole-market
      list. The version put to him, to which he answered "this works":
      - "Rank only a defined set, for example the 500 largest companies. We already hold
        company size; it's how the Stocks list is sorted."
      - "Skip any stock whose latest trade is too old, so a stale number can never rank."
      - "Refresh every few minutes while the market is open."
    - So trending does NOT put the price supplier on the path to build 18. His 2026-11-19
      words on the supplier are untouched ("we wont send out yet ill ask when ready"). With
      a supplier later, the same list widens to the whole market.
    - The Planner's choices inside that, to settle in the plan and not his words: the set
      is the 500 largest (his "this works" covered "for example"); how old is "too old";
      what the list shows when the market is closed.
    - Not decided: the chip's name and where it sits; how many rows; whether it lists only
      stocks available in this league.
  - **Watching and Claims sit behind a switch above the list (B)** (2026-11-22, A/B
    mockups in the Planner's chat; typed there: "B"). A three-way switch at the top of the
    tab: Available, Watching, Claims (with the number pending). It is the control Matchup
    uses for "My matchup | All matchups". Under Available, the row of chips stays for
    narrowing what you browse (All, Top movers, the categories). Every stock row carries a
    star at its right edge (tap to watch in this league; filled means watching); the plus
    stays at the left edge, so the two are never side by side. A (Watching, Claims and Top
    movers as more chips in the one row) was not picked.
    - This replaces decision 12 of the October plan (the watchlist inside "Buy a stock"
      and a "Watching" section on Portfolio). Whether Portfolio keeps a "Watching" section
      is not decided.
    - The names ("Available", "Watching", "Claims", "Top movers") and the star's look were
      the Planner's in the mockup. The October plan's approved words are Save / Saved for
      the star and Claim / Claims for the waiver wire; the Design Lead's board settles the
      rest at his text size, and new words go to him.
    - Recorded for the build: 4,400 of the 10,472 draftable stocks carry a company size
      (his read-only count, 2026-11-22). The other 6,072 cannot rank in Top movers and sort
      to the end of the list.
  - **The list is not re-sortable: largest companies first, only (B)** (2026-11-22, A/B
    mockups in the Planner's chat; typed there: "B"). A was a sort control under the chips
    (Largest first; Price, high to low; Price, low to high; A to Z), with the order taken
    from the price the server last saved for each stock (up to about two days old) while
    each row showed its current price. The Planner recommended A; he picked B. The chips
    narrow the list and search finds a stock. This settles the fourth of the four
    elements: there is nothing to build for it.
  - **The plan for the three that are built is approved** (2026-11-22): Part 3 of
    `docs/plans/2026-11-18-stocks-tab.md` (the watchlist, claims and top movers). His
    words: "Yeah, that plan looks good. Let's implement it."
  - **The words on the Stocks tab's lists are approved** (2026-11-22 Pacific, the Design
    Lead's board `#call-stocks-tab-lists`, branch `design/stocks-tab-lists-1122`; typed in
    the Design Lead's chat, read there by the Planner: "yes to all the words"). The board
    listed seven new words "for your yes (strike any you don't want)":
    - **"Available"**: the first view of the switch (the stocks nobody in the league owns).
    - **"Watching"**: the second view (your saved stocks in this league).
    - **"Top movers"**: the chip under Available.
    - **"Star a stock to watch it here."**: Watching, when nothing is saved.
    - **"No claims pending."**: Claims, when you have none.
    - **"+11.2% Fri"**: a mover's or a saved stock's change while the market is closed,
      the last session's change named by its day (the same "Fri" as "at Fri close").
    - **"MON 9:30 AM ET"**: the small label over the endings in Claims.
    - Reused, already approved: Claim, Claims, Save, Saved, Waiver order, Pending, Cancel,
      the status lines, the composer's words and the three endings (the October plan,
      2026-10-09), and "Stocks didn't load", "Check your connection, then try again.",
      "Try again", "Market's closed. Opens Mon 9:30 AM ET." (in the app today).
    - **When the Claims list fails to load it keeps "Stocks didn't load"** (2026-12-07;
      typed in the Planner's chat on two real stills side by side, the Claims list as
      built and the smaller card the Claims report uses: "i like how it is today"). The
      Design Lead had proposed a new line, "Your claims didn't load.", in the smaller card,
      because the list that failed is the claims and not the stocks; the Planner
      recommended it too. Not picked. The Claims list keeps the Stocks tab's own card:
      "Stocks didn't load", "Check your connection, then try again.", "Try again". No new
      words, no change to the build.
    - **A claim's row does not stack small grey lines** (2026-12-09, typed in the
      Planner's chat on seeing the board `#call-claims-waiting`, which drew a claim that
      waits for a live price with two grey lines under "Buy WDFC": "Selling KO · fills by
      Mon 6:30 AM PT" and "WDFC has no live price right now."). His words: "Okay, so this
      is another thing. Once again, we have like the pending and then the list. Do we need
      3 separate tiny text things, right? Do we need selling KO, filled by Monday,
      whatever, has no price for the library price right now? Do we need all that? Like,
      seriously. Because once again, we're having this issue where we're just filling the
      screen with so much text."
      - It joins his standing rules: no heading with a grey explainer under it
        (2026-11-10), and words only when he cannot do something (2026-12-01).
      - The Planner's answer, given to him the same day: no. "WDFC has no live price right
        now." is an explainer and is cut from the row. The row keeps one grey line, as it
        has today. The Design Lead redraws, and looks at whether the "PENDING" label
        earns its place when pending claims are all the view holds.
      - NOT DECIDED: the question the board asked (does a claim on a stock with no live
        price wait, or fail) has no answer from him yet; and nothing in build 18's Claims
        view changes unless he picks a redraw.
    - **The grip shows only with two or more pending claims; a claim is removed by a
      swipe to the left, not by a "Cancel" button** (2026-12-09, typed in the Planner's
      chat on the redraw of that board, which showed Saturday's row with "Cancel" and the
      grip beside it). His words: "On that first one, there's the cancel and then the two
      little lines to be able to shift it up and down. Those two lines to shift up and
      down should only occur when there's multiple pending claims. If there's just one
      pending claim, there shouldn't be it. And then we should give an option to where
      instead of a cancel button, if you like swipe towards the left, there's like a
      delete or a trash that will get rid of the claim or something like that."
      - The grip is a rule as said: one pending claim, no grip.
      - The swipe is his direction; what it shows (a word or a trash mark, its colour) is
        the Design Lead's to draw and his to see before it is built. VoiceOver needs its
        own way to remove a claim, since a swipe alone cannot be reached by it.
      - Both change the Claims view that build 18 carries (#695). Whether they go into
        build 18 is not said. **[SINCE, the same day: yes, see the next point.]**
    - **The swipe as drawn, in build 18** (2026-12-09, typed in the Planner's chat on the
      Design Lead's board `#call-claims-swipe`, shown as one picture of four whole phones:
      one claim, swiped, two claims, the first swiped; and told in words of the one-time
      peek, no undo, and that a locked claim does not move). His words: "yes, put it in
      build 18. but the swipe should be more clean, i know that is a mockup bu the trash
      icon needs to be centered and the whole operation needs to be formatted and work
      cleanly".
      - Approved with it: a claim's row has no "Cancel" button; a swipe to the left shows
        a red block with a trash mark and the word "Delete" (new word, his own); a tap on
        it or a full swipe removes the claim at once; the rows below close up and
        renumber; ~~the first time a claim is in the list the row peeks once, with no
        words;~~ a locked claim does not move; no undo.
      - **The one-time peek is removed** (2026-12-12, on build 18; typed in the
        Orchestrator's chat, relayed to the Planner and checked against that chat's
        transcript). He had written of the Claims list: "when i went to the claim screen,
        it automatically slid the claim and revealed the trash icon. not sure if that was
        intentional or a bug". Asked "The sliding hint on Claims: remove it, yes or no?",
        he answered: "yes remove it"
        - The row no longer moves by itself. The swipe, the trash mark, "Delete" and the
          full swipe all stay as approved.
        - Told to him before he answered: with the peek gone, nothing on that screen
          shows that a claim can be deleted. He removed it knowing that.
        - VoiceOver keeps its "Delete" action on the row.
      - His condition, which the gate holds the build to: the trash mark is centred in
        its block, and the swipe is laid out and moves cleanly. It is judged from a
        recording of the built row, at his text size too, not from stills.
      - VoiceOver (the Design Lead's build note, not on the board): the row has a
        "Delete" action beside "Move up" and "Move down".
    - *(Reversed 2026-12-12, "Stocks without the small lines": "PENDING" goes. He was
      told he had kept it.)*
      **The "PENDING" label above the list stays (A)** (2026-12-09, typed in the
      Planner's chat on the Design Lead's board `#call-pending-label`, two whole phones of
      the same screen at his text size, one claim on the new row: A keeps the label, B
      removes it: "A"). The Design Lead and the Planner recommended B (the view only ever
      holds pending claims and the tab already reads "Claims 1"). Not picked. No change
      to the build.
    - **Both screens of the redraw read right to him** (the same message: "Option A looks
      good. They both look good."): the pending row with one grey line, and "No claims
      pending." when there is none. He did not see a choice between them: "I don't
      understand why I'm choosing one or the other, because one of them is showing a
      pending claim and one is showing no pending claims." So the rule itself (keep the
      claim or fail it when its stock has no live price at the opening) is still NOT
      DECIDED, and is asked in words, not as two screens. The word "by" was on the row he
      saw; it is not recorded as approved until the rule is.
    - **Claims are processed when the market opens, at the live price** (2026-12-09,
      typed in the Planner's chat when asked that rule in words). His words: "What do you
      mean WDFC hasn't traded yet? If the market opens at 6 p.m., that is when all claims
      should be processed. Since this is simulated and there's no buying and selling of
      actual commodities, like there should be no reason for there to be a delay. There
      should be the live price right as it opens, and then the claim should be processed.
      It should be that simple."
      - It restates his 2026-11-23 words ("It has to be automatic at markets open"). For
        a stock that is trading at the opening this is the rule and nothing waits.
      - Answered to him the same day: the game is simulated but its prices are real, and
        at the Sunday evening opening a rarely traded stock can have no trade and no
        usable quote for hours (measured on weeknights, 2026-12-03 and 2026-12-07).
      - He then asked: "they shouldnt sit for hours, also if we know certain stocks are
        being claimed, cant we focus on pulling those prices?" Answered: the run already
        asks for the claimed stocks, every minute; what is missing is a trade in the real
        market, not our asking. The free price plan sees only part of the night market,
        which belongs with the supplier decision he has parked.
    - **A claim whose stock has no real price at the opening waits, and fills the minute
      one appears** (2026-12-09, the Planner's chat). Shown the rule in words ("Claims are
      processed the moment the market opens. A claim whose stock has no real price yet is
      retried every minute, and fills the minute a price appears." For most stocks that
      is the opening exactly; for a quiet one, "whenever real trading in it starts, and
      never later than the Monday 6:30 AM open"), his words: "yes that's the rule".
      - Not picked, both told to him the same day: filling the claim at Friday's last
        trade (simplest, but a claim then buys at Friday's price after weekend news, and
        it cuts against his 2026-11-18 rule on a day-old price), and cancelling it.
      - The look of that claim is the row he saw and called good ("Option A looks good"):
        one grey line, "Selling KO · fills by Mon 6:30 AM PT". New word on it: "by".
      - This settles section 6 of
        `docs/plans/2026-12-05-prices-in-the-added-hours-spec.md`. It is server work for
        the longer hours; nothing in build 18 changes, and nothing is built until that
        spec's build points are designed.
    - **The same holds at the regular 9:30 open: the claim keeps waiting** (2026-12-18,
      typed in the Planner's chat). What had happened (the Orchestrator's account, from
      production): that morning his claim on IX in League B ended as `no_price` three
      minutes after the open, while his TCOM claim filled in the same run. The rule above
      had been asked about the Sunday evening opening only, and the Planner's spec had left
      the regular open as built, without asking him. Asked "At the normal 9:30 open, when a
      claimed stock has no fresh price in the first few minutes, should the claim keep
      waiting and fill the minute a price appears, as you ruled for the Sunday evening
      open?", his words: "yes, the claim should keep waiting".
      - Told to him with the question: a claim that waits fills at the price when it
        appears, which can differ from the opening price; and a normal buy accepts a
        stock's most recent trade even when it is old, so it is looser than a claim (read
        in the code, not tested).
      - Not asked yet, so not ruled: what its row says while it waits.
      - Not built. Today the claim still ends after three minutes (`claims-run/plan.ts`,
        `PRICE_WAIT_MS`).
    - **With no price all day, the claim stays pending and tries again at the next
      morning's open; and a stock must not go a whole day without a price** (2026-12-18,
      typed in the Planner's chat). Asked "If no price appears all day, should the claim
      stay pending and try again at the next morning's open, or end at the close?", his
      words: "stay pending and try again at the next morning's open. but we cannot have a
      stock go priceless for a whole day".
      - Ruled: a claim that waited all day for a price does not end at the close.
      - His second sentence is a rule about prices, wider than claims. It joins "There
        should always be a price for a stock" (2026-11-17) and "a stock's not showing its
        price ... those really cannot be happening" (2026-11-23). How it is met is not
        ruled.
      - **Carrying the claim over is the last resort.** The work is to make sure a stock
        that traded that day gets a price that day. First written as the Planner's reading
        and put to him in those words; his answer, the same day: "that reading is right".
      - A lead, not a decision: the measuring runs of 2026-12-02 and 2026-12-07 found
        trades in the free all-exchange data, which arrives 15 minutes late, where the
        one-exchange data the app reads had none
        (`docs/plans/2026-12-05-prices-in-the-added-hours-spec.md`, section 2). Whether a
        claim may fill from it is for the plan. Nobody contacts a price supplier (his
        2026-11-18 rule).
      - Not asked: a claim whose day passed because our own run did not happen. Today it
        ends (`claims-run/plan.ts`, `onMissedDay`).
    - **Paused the same day: the 23-hour switch comes first. And a waiting claim's row
      never reads "Once it has a price"** (2026-12-18, typed in the Orchestrator's chat at
      about 9:48 AM Pacific, on the Design Lead's board `#call-claims-late`; read by the
      Planner in that chat's transcript). His words: "So I hate the once it has a price.
      That never. But I'm confused what the purpose of this is. Why do we have to show?
      Like if someone tries to claim stock. Sorry, let me start over. First point, never
      the once it has a price. That's confusing. That doesn't make any sense. Secondly,
      you keep saying this like once market close at 1 p.m. Hasn't it changed to where the
      market doesn't close at 1 p.m. anymore? Isn't it now the 23-hour trading? So I feel
      like a lot of this discussion is irrelevant because for 23 hours of the day, the
      market's open. So claims dropping and buying and selling should happen,
      instantaneously. There's only that 1 hour of the day or certain parts of the weekend
      where that's going to be the case."
      - Ruled out: "Once it has a price" as the words of a waiting claim's row (the
        board's B: "Fills · Once IX has a price"). He picked nothing else on that board.
      - The three rulings above stand as he gave them. Building them waits: the plan
        (`plan/claims-wait-at-regular-open`, the Orchestrator's, local) is not approved and
        no worker starts on it. See "Getting the app onto the 23-hour window is the main
        thing", under "The app follows the market's hours".
        - No longer so since 2026-12-25: see "Go to build claims" below.
      - The Planner's note, not his words: the same waiting is what his 2026-12-09 rule
        needs at the Sunday evening opening, so the plan is kept for the switch and not
        thrown away.
    - **A manager's first choice comes first** (2026-12-25, about 3:05 PM Pacific; typed in
      the Orchestrator's chat; relayed to the Planner and checked against that chat's
      transcript). The question came from the claims plan: when a manager's first choice
      has no price yet and their second is ready, should the second fill now or wait?
      Using his own two claims of 2026-12-18 as the example, his words: "I only see this as
      an issue if IX is claim 1 and they are dropping a stock A to get it but TCOM is claim
      2 and also drops stock A. So they are basically saying if I can't get IX bc someone
      else does then drop TCOM. I don't see another scenario where this would be an issue,
      is there?"
      - The Orchestrator reads "then drop TCOM" as "then get TCOM instead": TCOM is the
        backup.
      - The Orchestrator's answer to him: one more case is like it. Neither claim drops
        anything, but there is one open slot, or money for only one of them. It then put
        this rule to him: "Only one of them can go through (same drop, same open slot, or
        not enough cash for both): the second waits for the first. Both can go through:
        each one fills as soon as it has a price", and asked "Is that the rule you want?"
      - His reply, a minute later: "Since IX is the first choice, we need to make sure we
        can get the price ASAP and go with that."
      - **Not a plain yes. The Orchestrator's reading,** which it has told him: the first
        choice comes first; a later claim that competes with it waits; one that does not
        compete fills on its own.
      - **"Get the price ASAP" is an instruction of its own.** It joins "We should make a
        concerted effort to find that price" (2026-12-18).
      - Told to him with the rule, and not spoken to in his reply: a later claim that fills
        on its own still moves its manager to the back of the order, so someone else who
        claimed the first choice could then be ahead for it.
      - Not built. The design is in the claims plan
        (`plans/2026-12-18-claims-wait-at-regular-open-plan.md`, revision 9). When this was
        written the plan still waited for the discussion he asked for; his go came the
        same evening, next.
        - Since: the server part was built and merged that evening and is not live. See
          "Built and merged, not live" under "Go to build claims".
    - **Go to build claims** (2026-12-25, about 5:20 PM Pacific; typed in the Orchestrator's
      chat; relayed to the Planner and checked against that chat's transcript). His words:
      "yes start building claims"
      - What he was answering, the Orchestrator's words a minute before: "Claims still
        needs your yes or no. Your first choice goes first, a backup waits only when it
        competes with that first choice, and a claim never fails just because we couldn't
        find a price. Do you want me to start building claims this way?"
      - The fuller wording, about five minutes earlier in the same chat: "Your first choice
        comes first, and we go with it as soon as we can get its price."; "A backup claim
        waits only if filling it would stop an earlier choice from going through, like
        your example where IX and TCOM both drop stock A."; "A claim never fails just
        because we couldn't find a price."; "It stays on the free price source. Nothing
        goes live until you've merged and deployed it yourself."
      - The fullest wording, at about 3:12 PM the same day, with the same question, which
        he did not answer then: "A backup waits if filling it would use the drop, the slot
        or the cash your first choice needs. If we can't tell, it waits."; "Claims that
        don't compete fill as soon as each has a price."; "We check every free price we
        can get, every minute. For a stock that trades at the 6:30 open, that means a
        price by about 6:46 at the latest. In the evening, a quiet stock will usually fill
        the next morning."; "No price all day means the claim tries again at the next
        open. It never fails just because we couldn't find a price."; and "I think that
        covers the talk you wanted before anything got built, so claims can start."
      - What the go covers: building the claims plan
        (`plans/2026-12-18-claims-wait-at-regular-open-plan.md`, revision 9) on the free
        price source. It lifts the hold of 2026-12-18 ("A discussion he asked for", under
        "The app follows the market's hours").
      - The rule of "A manager's first choice comes first", above, began as the
        Orchestrator's reading of his reply. His yes here is to building it as these lines
        word it.
      - **Not put to him: the plan's full table of when a claim waits and when it ends**
        (its section 10). These lines of it were in none of the wordings above. Each is a
        reading, his to overrule, and this go does not approve it:
        - A manager behind in the order who claimed the same stock waits while the claim
          ahead of them waits for a price, so a missing price never changes who gets the
          stock (the Planner's reading of his 2026-11-23 words on the order).
          - Told to him since, as a note and not a question (the Orchestrator, about 5:24
            PM the same day, read by the Planner in its transcript): "if someone ahead of
            you in the order claimed the same stock and their claim is waiting for a
            price, yours waits behind it. That way a missing price never changes who gets
            the stock." No answer when this was written. Told, not approved.
        - How "can't tell" is judged: at the waiting stock's last saved price, 10% either
          way, and a stock with no saved price counts as "can't tell" (the Planner's).
          - Replaced the same evening, after a review found that guess could be wrong
            (the claims plan, revision 10). A later claim goes through while the first
            choice waits in two cases. One: it leaves the manager's slots, cash and
            holdings no worse (a swap that puts its stock where the sold one was and, in
            a budget league, costs no more than its sale brings in). Two, the
            Orchestrator's addition: there is clearly room for the first choice as well.
            "Clearly" means a free place and a slot that takes any price for each earlier
            claim, the same money for each in an Equal stakes league, and in a budget
            league cash for twice the earlier claims' last saved prices.
          - Otherwise it waits: a slot with a price range, a budget nearer than twice the
            saved prices, Equal stakes money that would differ for the first choice, a
            stock with no saved price. These are "If we can't tell, it waits". "Twice"
            is the Orchestrator's number. A stock that more than doubles from its saved
            price can still find the cash gone.
          - With the second case the rule matches the line he said yes to ("a backup
            waits only when it competes with that first choice"), in the Orchestrator's
            judgement and the Planner's. For a few minutes that evening the plan had
            every later claim with no sale wait; that was the Planner's and is gone.
        - A later claim that would be refused at that moment (no slot, over budget) waits
          while an earlier claim of the same manager waits, and is not failed: the
          earlier claim's sale may free what it needs (the Planner's, from the same
          review).
        - A backup that waits behind its owner's first choice reserves nothing: another
          manager's claim or a live buy can take its stock meanwhile (the Planner's).
          - Told to him in the same message, the same way: "while your backup waits on
            your first choice, someone else can still get that backup stock." With both:
            "If either sounds wrong, tell me now, because the part that uses them isn't
            written yet." No answer when this was written. Told, not approved.
        - A claim on a stock that stops trading for good ends as failed at the first pass
          after the stock leaves the league's list (no ruling; the simplest reading).
        - A claim whose stock has a price, and fits none of its manager's slots whatever
          its sale brings in, ends as failed at once and does not wait for the sale's
          price. Otherwise it would keep everyone in the league from buying that stock
          until the sale stock trades, and then fail anyway. From the security review of
          the same evening; the Orchestrator's reading and the Planner's. It does not go
          against "a claim never fails just because we couldn't find a price": no price
          could have saved it, and it is the ending the open gives such a claim today.
        - Two more of the same kind, from the review of the built claims run later that
          evening, for a claim that sells nothing: the manager's roster is already full
          (one open place, and their first choice filled it), or, in an Equal stakes
          league, they have no money in line for it. Each ends as failed at once and
          does not wait for a price, when no earlier claim of that manager is waiting.
          The Orchestrator's reading and the Planner's, for the same reason. One more
          from the re-check: a claim on a stock with no price yet whose category fits
          none of the manager's free slots, counting the slot its own sale frees.
      - Told to him once, at about 3:05 PM, and in none of the later wordings: a claim that
        fills on its own still moves its manager to the back of the order. He has not
        spoken to it. It stands as told, not as his ruling.
      - **Told to him during the build, the same evening. None was a question, and none
        was answered** (the Orchestrator's messages in its own chat, read by the Planner
        in that chat's transcript). From his go until a minute after the last merge, every
        line he typed there is "merged 799", "merged 800", "merged 801", "merged 802",
        and a yes to a question about something else (starting the iPhone simulator for
        the crest pictures). So each line below stands as told, not as approved, and is his to
        overrule. The two notes of about 5:24 PM, above, are the same: still no answer.
        - About 5:25 PM, on the refusal a buyer gets for a claimed stock: "they see the
          app's normal 'no live price right now' message. It doesn't mention a claim
          or a manager. If the app is showing a price for that stock at the time, a sharp
          player could guess it's been claimed. The plan accepts that small risk".
        - About 5:34 PM, the first-choice rule in three lines: "They compete: the backup
          waits for your first choice."; "There's clearly room for both: the backup goes
          through as soon as it has a price."; "We can't tell: the backup waits."; and
          that "We can't tell" mostly means "the first choice has no price yet, so we
          can't be sure there's enough money or the right open slot for both."
        - About 5:39 PM, a case where a backup that took a category slot left a higher
          choice with nowhere to go: "The fix: the backup waits in cases like that." And
          about 6:27 PM, for holdings with no saved slot: "Backups now wait in that case
          too."
        - About 5:50 PM, marked "no answer needed": "suppose your claim keeps waiting on a
          stock you can see trading normally. You could work out that someone ahead of
          you in the waiver order claimed it too. That comes from the rule that the
          person ahead keeps their place while their claim waits."
          - This is a limit on "claims are blind" (2026-11-23) that follows from the
            first note above. He has been told of it. He has not accepted it.
        - About 5:50 and 5:53 PM, on the block that keeps a live buy off a waiting
          claim's stock: it is checked last, so "A trade that fails for any other reason
          now gets the same answer whether or not the stock is claimed"; and "The
          database will now always say your own stock is locked, whatever you try to
          swap it for."
        - About 5:51, 6:49 and 7:21 PM, the claims that end at once, which are the
          readings listed above: "a claim that can never go through ends right away.";
          "That's what already happens at the open today, so nobody will notice a
          difference."
        - About 6:28 PM: a claim whose stock went to another claim is recorded as lost,
          and one whose stock was taken another way as failed because someone already
          owns it. "You get no notification either way, just as you decided." (That is
          his "No notification, no message", under the claims order.)
        - About 6:46 PM: in an Equal stakes league a backup that swaps one stock for
          another no longer waits when there is clearly room for both. And the last
          price source: "the closing price of the most recent minute of trading".
          - The Orchestrator first said this "leaves those out", of cancelled trades. It
            corrected that to him at about 7:21 PM: "A trade cancelled just minutes
            earlier might still be counted, because the price source sometimes only
            removes those overnight."; "This should be rare, and it only affects stocks
            that hardly trade, so I'm leaving it as is and correcting the notes."
            Leaving it as it is was the Orchestrator's call, told to him and not asked.
      - **Built and merged, not live** (2026-12-25). The server part went in as three
        pull requests, each merged by him that evening. His typed lines in the
        Orchestrator's chat: "merged 800", "merged 801", "merged 802".
        - Nothing is pushed or deployed. The database push and the three deploys are
          his, planned for Tue 2026-12-29 between 1 and 5 PM Pacific, in this order: the
          database, then `record-trade` and `draft-order-notify`, then `claims-run`.
          `record-trade` must not be deployed before the push (the claims plan, section
          13, has why).
        - The app's side is not built: what a waiting claim shows, and the words for a
          trade its lock refuses. Until then every rule above is in the server only, and
          no manager can meet any of it before the deploys.
          - Since (2026-12-25, late evening): built, as pull request 806, open with its
            checks green and waiting for his merge. It is in no build yet. See "The
            app's part, as built", below. Claims are still not live.
        - Since (2026-12-29, 10:08 PM Pacific): the server part is live. He pushed the
          two migrations and deployed `record-trade`, `draft-order-notify`,
          `claims-run` and `snapshot-week-end` that evening, in that order, from main
          `363c76f8` (the Orchestrator's account: every check passed and each function
          is byte-equal to main; the Planner ran nothing). Pull request 806 is merged.
          Not proven yet: the first real opening with it, Wed 2026-12-30 at 6:30 AM
          Pacific, had no claims due (the Orchestrator's account), so it showed
          nothing either way. It ran in the evening, not between 1 and 5 PM: the "before 5 PM"
          limit was the Planner's own wording of 2026-12-18 with no reason behind it
          under the regular hours, and the Planner dropped it that evening (the claims
          plan, section 8). Not a ruling of his.
        - Not yet tested: a whole simulated season with a claim that waits, and real
          replies from the price supplier.
      - A go to build, not a go to ship. Every merge, `db push` and deploy is his. It is
        not the switch to the longer hours, and it is no word on any price supplier (his
        "No" of the same afternoon stands).
    - **What a waiting claim shows, its push, and the report's day: settled by the Design
      Lead from his rulings. Not his picks** (2026-12-25, about 5:24 PM Pacific; the
      Design Lead's message to the Orchestrator, read by the Planner in the Orchestrator's
      transcript; `0cc94b7a` on `design/lean-last-1212`, local, not for main). These were
      the claims plan's three items for the Design Lead. No new words are written. The
      Design Lead checked drawings and code; nothing was run in the app.
      - **The push for a claim that fills later.** "$187.20", or "$187.20 · paid by
        selling KO". The title stays "IX is yours". "at the open" is said only when the
        fill is recorded as made at the open; anything else, a missing mark included,
        gets the shorter line.
        - **Approved 2026-12-28** in the copy summary ("yes, keep them all as they are",
          Direction), shown as "AMGN is yours" / "$187.20 · paid by selling DIS", and paid
          from cash, only the price.
        - For the build: on the longer hours a first run that happens 10 minutes or more
          after the opening fills at that minute's price, so it is recorded as late and
          its push does not say "at the open". On the regular hours the first run always
          fills at the opening price, however late it runs.
      - **The claim's own row.** The grey line "Selling KO · fills by Mon 6:30 AM PT" (the
        row he called good on 2026-12-09) left the row with his "yes" of 2026-12-12
        (`#call-lean-stocks`): the time is said once, in the row labelled "Fills". So the
        change goes there:
        - Before claims run: "Mon 6:30 AM PT", as built.
        - On the longer hours, from the evening opening to the regular open: "by Mon 6:30
          AM PT". "by" is his approved word of 2026-12-09.
        - From the regular open on, under either set of hours: the "Fills" row goes and
          nothing replaces it. The claim stays listed. From his 2026-12-18 words: never
          "Once it has a price", and "Why do we have to show?"
      - **Top movers and Watching** follow the same time: "Claimed · fills by Mon 6:30 AM
        PT", then "Claimed" alone, so neither names a time that has passed. VoiceOver
        reads the same text.
      - **Every waiting claim looks the same, whatever it waits for.** Showing a claim
        that waits behind another manager's differently would tell its owner that someone
        else claimed the stock. Claims are blind (2026-11-23). The app does not read the
        reason.
      - **The Claims report lists each claim under the Eastern date it filled.** From his
        2026-12-05 pick ("under the day it happened") and the 2026-12-07 reading on
        Eastern time. A claim that fills Sunday evening is under Sunday; one that waits
        and fills Monday morning is under Monday. The day label looks as it does now.
        - It needs a server change to how the report groups claims, the same result on
          the regular hours, proved by a test. Needed only before the switch; its own
          small pull request, not part of the claims build.
        - Accepted by the Design Lead: on the longer hours one Monday can hold Monday
          morning's late fills and Monday evening's run, so two managers can each read
          "Priority: 1st". Each is true for its own run.
        - **A Design Lead reading, not his pick** (relayed by the Orchestrator,
          2026-12-25, late evening): when one manager has fills on Monday morning and on
          Monday evening, the report shows one card for that manager for that day, with
          the first fill's priority and every Bought and Sold line. It follows his
          2026-11-23 pick, one card per manager "in the order they were served". The
          app's report already builds its cards this way; nothing in the app changes.
          *(Both points replaced 2026-12-30 by his pick of one card per claim, and by the
          number counting the date's claims: see "One card per claim, as ESPN draws it
          (B)", below. With that, no number repeats on a date, and a manager's two fills
          are two cards.)*
        - The server change is built and held (the Planner read it): a local branch,
          `feat/claims-report-day`, one migration. It stays off main until after the
          2026-12-29 push, so that push carries only the two claims migrations.
          - Since (2026-12-30): on main as pull request 818 (`b18508fc`), and applied
            in production. He pushed its one migration that morning, about 8:10 AM
            Pacific, and its checks passed (the Orchestrator's account).
      - **The app's part, as built** (2026-12-25, late evening; pull request 806, read
        by the Planner; open, not merged, in no build). The claim's "Fills" row, the
        "Claimed" line on Top movers and Watching, and the short line for a sale, a
        cancel or a reorder the lock refuses are built as this section words them. The
        app still does not read why a claim waits. No new words.
        - **Added by the Orchestrator, not put to him:** while a claim is past its
          opening and the Stocks tab is in front, the app reads the claims and the
          waiver order again once a minute, and once when the app comes back from the
          background. When that read shows a claim has filled or ended, what the manager
          holds is read again as after a trade. The reason given: a claim can now wait
          all day, and nothing tells the phone when it fills. The Design Lead passed the
          pictures.
        - "Claims are being processed." alone: **approved 2026-12-28** in the copy
          summary ("yes, keep them all as they are", Direction).
      - **Selling the stock that pays for your own waiting claim** (the same evening,
        about 5:37 PM Pacific; the Design Lead's message to the Orchestrator, read by the
        Planner in the Orchestrator's transcript; raised by the Planner). It is refused
        with "Claims are being processed." alone: the approved line with "Try again in a
        minute." cut, and no Try again button. The same short line is shown when a cancel
        or a reorder is refused because the claim is locked.
        - Why: the full line is his 2026-11-23 exception, for at most ten minutes after
          the open. This lock can last until the claim fills, up to 23 hours, and "in a
          minute" would be untrue. The first sentence stays true.
        - The full line, with Try again, stays for the league-wide ten minutes, which
          answer first.
        - A cut of a line he approved, not a new line. It was the Design Lead's reading;
          **he approved it 2026-12-28** in the copy summary ("yes, keep them all as they
          are", Direction), shown as: you try to change a claim while claims are running.
        - Until the app change ships, a phone says "That trade didn't go through." there
          (the Design Lead's reading of build 18's code; not run).
      - The Design Lead's board `#call-claims-late` (2026-12-18) is archived. He never
        answered its two open questions; the Design Lead settled them as the report's
        cards staying as built, and the push above, and withdrew its own earlier pick
        because it added one more small line.
      - Told to him by the Orchestrator the same evening, as news and not a question: "a
        claim still waiting after the open stays listed, with no time shown", and "if it
        fills later, the message gives the price without saying "at the open"." No answer
        when this was written.
    - His yes was to the words. Two things the board drew and explained without asking,
      which are the Design Lead's rulings and not his picks:
      - A claim is the palette's rust brown (the Retail category's colour). His
        2026-11-18 pick was a plus that is "brown after the close (a claim)"; the brown
        drawn then was the warning colour, which became teal on 2026-11-19.
      - The league's waiver order is the first row of Claims ("You're 3rd of 6 in the
        waiver order"), and a tap shows the whole order. This settles the plan's open
        question 3.
    - Also settled by the board: Top movers while the market is closed takes no extra
      line; the day goes on the figure ("+11.2% Fri").
  - **A claim has a colour of its own, never the warning colour: the rust (A)** (2026-11-23,
    typed in the Planner's chat: "warning and claim should not have the same color. i lean
    A"). This makes the Design Lead's rust his pick, and adds a rule.
    - What he was shown, in two drawings: A, the plus after the close in the rust
      (`#A34C1B` Light, `#F9A781` Dark), as on the board; B, the brown drawn on 2026-11-18,
      which was the old warning colour (`#784900` Light, the yellow `#FAC547` Dark); and C,
      the plus staying teal after the close, with the word "Claim" on the next screen
      carrying the meaning. B and C were not picked.
    - He asked first "why are we deviating from our normal color scheme?". The answer given:
      the 2026-11-18 brown was the warning colour on loan; warnings became teal on
      2026-11-19, so a claim left alone would have turned the same teal as Buy.
    - Told to him, and A leaned to all the same: in Dark the rust's peach sits close to the
      pink of a down day. Not objected to; if it bothers him on a phone, a browner Dark
      shade is a new call for him, not a quiet change.
    - The Planner's recommendation was C, slightly. Recorded so the pick is not read as the
      Planner's.
    - For the build (the Planner's reading of his rule, not his words): a claim's colour is
      a named colour of its own in the theme, with the rust as its value. It does not point
      at the warning colour or at the Retail category's colour, so changing either of those
      later cannot change a claim without anyone deciding to.
    - **A stock he has a claim on does not look like an available stock** (the same day, his
      next message: "but i agree, if i have a claim on a stock it shouldnt still show as the
      same color as an available stock", and his reason: "otherwise a user will be
      confused"). The board already draws this on Watching: the
      claimed stock loses its plus and reads "Claimed · fills Mon 9:30 AM ET" (approved
      2026-10-09). The board does not draw the same stock on Available, where it still
      appears, because claims are blind and nobody else may learn of it. The Planner's
      reading: Available treats it as Watching does (no plus, the "Claimed" line in place of
      "name · category"), for the claiming manager only. If the Design Lead draws it any
      other way, that drawing goes to him first.
  - **No star on a stock you own; a stock you own is not in your watchlist** (2026-11-23,
    typed in the Planner's chat, in answer to the Design Lead's board `#call-search-star`,
    branch `design/search-star-1123`: "no star for something you own. its in your portfolio
    so shouldnt need to be in the watchlist too").
    - The board asked "yes or no" on a star in search results, on every result he could
      ever watch: a free stock, "You own this", "Owned by {name}" and "No free slot"; and no
      star on "Not in this league's list". His answer struck one of the four. The Planner
      reads the rest as a yes, and has told him so: a star on a free stock, on "Owned by
      {name}" and on "No free slot"; none on "You own this" or "Not in this league's list".
    - His reason is about the watchlist, not about search, so the rule holds wherever a
      star can appear: the stock's sheet shows no Save for a stock you own.
    - This overrules two things: the Design Lead's "a star on every result you could ever
      watch", and the October plan's status line "You own this" on the watchlist, which can
      no longer occur there.
    - The watchlist's server, live since 2026-11-23 (`20261209000000`), does not know this
      rule: it accepts a save of a stock the caller holds. It needs a change.
    - **A watched stock you buy leaves your watchlist for good (A)** (the same day, two
      drawings in the Planner's chat; typed there: "A"). After you sell it, it is an
      ordinary free stock with an empty star; star it again to watch it again. B (hidden
      while you own it, back in the watchlist after the sale, keeping its place among the
      50) was not picked. The Planner's recommendation was A.
      - Told to him with the drawings: A needs a small server change and one more database
        push, because the server removes the stock when you come to own it; a stock can
        become yours by a buy, by a claim that fills at the open, or by a draft pick, and
        two of those can happen with the app closed.
  - **A saved stock that can't be bought reads "Not in this league's list" (B)** (2026-11-23,
    two drawings in the Planner's chat; typed there: "ok then b"). The row in Watching
    takes the line search already uses, and it matches the sentence the stock's own screen
    shows ("{symbol} isn't in this league's list of stocks."). A ("No longer tradable", as
    the board `#call-stocks-tab-lists` drew it and as the October plan worded it) was not
    picked. The Planner's recommendation was B.
    - Why it came up: the line is keyed on "would a buy be refused?", which is true of a
      delisted stock and also of one under the size or price floor. The second is still
      trading in the world, so "No longer tradable" would be false for it.
    - One line for every cause. Different words for each cause were ruled out by the
      Planner: the app cannot read which cause it is, and a manager can do nothing
      different with it.
    - He asked first whether the small grey labels in the drawing ("The row in Watching",
      "Tap it: the stock's screen") would be in the app: "that should not be there". They
      are not; they were the Planner's labels. The row is the ticker, the one status line
      and the star. The stock's screen is the one sentence above a greyed "Review buy".
    - Not asked of him yet: the October plan's failed-claim ending "AAPL is no longer
      tradable". It gets the same question when the claims screens are built.
  - **Too many taps on "Review buy" reuse the approved "Too many tries" lines (B)**
    (2026-11-23, two drawings in the Planner's chat; typed there: "B"). No new words:
    - the short wait (the per-minute limit): **"Too many tries. Wait a moment, then try
      again."** (approved for taking over a team);
    - the long wait (the hourly or daily limit): **"Too many tries. Try again later."**
      (approved for deleting an account and for taking over a team).
    - A, the Design Lead's new words ("Too many buy reviews in a row. Try again in a
      minute." and "Too many buy reviews for now. Try again later."), was not picked. The
      Planner's recommendation was B: no new words, and "buy reviews" is our name for the
      step, not one a manager has seen.
    - How it shows is the Design Lead's ruling, told to him with the drawings: the review
      does not open; the line sits in the sheet's refusal panel above "Review buy"; "Review
      buy" stays enabled as the way to try again; no separate "Try again".
    - Where it can occur: the tap on "Review buy" in a price-tier or budget league. The
      limits are the security fix of the same day (the plan, part 3, point 7). Until the
      app can tell the two cases apart and is wired to these lines, a paced review still
      reads "Couldn't reach trading. Check your connection and try again.", which is wrong
      and is known.
  - **A claim that fills sends a notification the next morning** (2026-11-23, said in the
    Planner's chat: "Yes, there should be a notification when a stock is successfully
    claimed the next morning. I agree with that."). He was answering the Planner's line
    that push notifications for claim results are in the approved October plan ("Each is a
    push") and are built before build 18, as a step after the main claims work.
    - His words name the claim that fills. The October plan, approved 2026-10-09, also
      sends one for a claim that loses and one for a claim that fails; that stands, and he
      was told so in the same message.
  - **The two failed-claim messages (both A)** (2026-11-23, four drawings in the Planner's
    chat; said there: "Yeah, I agree both 2A or both A options."). Each is a bold line with
    "Nothing was bought." under it, as the board draws a failed claim; when the claim named
    a sale, the second line is "Your {symbol} was not sold.", as the board draws a lost one.
    - The stock left the league's list before the claim ran: **"AAPL isn't in this
      league's list of stocks"**. 1B, the October plan's "AAPL is no longer tradable", was
      not picked.
    - Our system did not process claims that morning: **"Claims weren't processed on
      Monday"**, with the day the claim should have run. 2B ("Something went wrong on our
      side on Monday") was not picked.
    - The same words are the body of the push for that failed claim.
  - **Those messages are fallbacks; the system fixes the cause by itself** (the same
    message, his words in full: "Now, my only thing is that kind of like we can't have
    happen where there's like a missed, like a stock's not showing its price or something
    like that. We really need to make sure that messages like the stock isn't in this
    league's list or claims weren't processed on Monday. Like those really cannot be
    happening. I understand we have them as fallbacks, but like we need to have some sort
    of also trigger to where if something like that's occurring, there's an automatic fix
    being done in place.").
    - It joins his 2026-11-17 rule, "There should always be a price for a stock", where he
      chose an automatic fallback over an alert and over a person stepping in.
    - What it asks for, in the Planner's reading: wherever a claim, a price or the stock
      list can fail for a reason that is ours, something notices and repairs it without a
      person, and the message is shown only when the repair is impossible. A message that
      is correct (a company really was delisted) is not a fault to fix.
    - The plan for it is the Planner's to write and his to approve. Not built.
    - **He is told when the system repairs itself, and it is logged where he can look**
      (the same day, asked whether a repair should send a notice to his own phone; he
      first asked "notify who? me? or the users?", was told him alone and never the
      managers, and answered: "Yes, i want to be able to track the performance of the app.
      so i should get a notification and eventually itll be logged into some sort of
      dashboard or place where i can view").
      - The notice goes to him as the owner, at most once a day, only on a day something
        was repaired or could not be. No manager sees or hears anything, which is his
        ruling on claims that did not go through.
      - Every repair is written to a log as it happens, so that a place to view it can be
        built on it later. The dashboard is "eventually": it is not part of this plan.
  - **Claims work as ESPN's waiver wire does, except daily; a manager orders their own
    claims** (2026-11-23, said in the Planner's chat when asked to choose how a claim on a
    stock with no price at the open should behave; his words in full: "Okay, this is how it
    should work. Once again, if you need to, please ask the researcher to look into how the
    waiver wire works for like ESPN before a week has kicked off. So, for example, in ESPN,
    Tuesday afternoon, I can put a claim on a player. I put the claim in. I get a multiple
    claims. I get to order the priority. But come Wednesday morning, the app will run all
    those claims. Let's say I put a claim in for someone and I get them. But let's say I
    put a claim in for the same player as someone else, but they had a higher waiver wire
    priority, then they got the player and I didn't. So it has to work the same way, except
    it happens daily. So if close a market, let's say right now it's Monday at 3 p.m. I
    want to put a claim in where I drop NVIDIA and I pick up AMD. I'm not going to know if
    I have that until Tuesday when the market opens. When the market opens, it executes the
    trade where it drops NVIDIA at whatever price NVIDIA is, and then it picks up AMD at
    that opening price. That's how it has to work. It has to be automatic at markets open.
    Let's say I did that, but someone else with a higher waiver priority claimed AMD. I
    don't get it. It doesn't sell NVIDIA. I get to keep it. I just keep NVIDIA because I
    don't get to pick up AMD.").
    - He then sent ESPN's own rules page for it:
      `https://www.espn.com/fantasy/football/ffl/story?page=fflruleswaiverwalk` (dated
      2007; read by the Planner 2026-11-23). What it states, and what is built to match:
      a contested player goes to the team with the best waiver position; the team that
      gets a player moves to the last position and the others move up; the order is reset
      each week to the reverse of the standings; waivers are processed daily; a player
      nobody claimed is a free agent, and picking one up does not change the order.
    - What the page does not say and he does: "I get a multiple claims. I get to order the
      priority." Several claims are built (five at most). Ordering them is NOT: the run
      takes a manager's claims in the order they were placed. That is a gap, to be planned.
    - Already built as he describes (the claims server, #608): claims only while the market
      is closed; nobody knows the outcome before the open; the sale and the buy both at
      the open; a claim that loses sells nothing.
    - **The Planner's reading, not his pick, for the stock with no price at the open:**
      "It has to be automatic at markets open" and "at whatever price NVIDIA is" mean the
      claim does not wait through the morning. It tries for today's price inside the 10
      minutes the league is held, then fills at the last known price (option B of the
      three shown to him). He was told this reading and can overrule it.
      *(Replaced 2026-12-18 by his own words: the claim keeps waiting and fills the minute
      a price appears. See "The same holds at the regular 9:30 open", above. Filling at the
      last known price was never built.)*
    - **Ordering, and two claims on one sale: his answer the same day** (asked whether two
      of his claims may sell the same stock, a first choice and a fallback; his words in
      full: "Yeah, so if I have multiple claims going, I should get to reorder them to
      whatever I choose to be my top priority. So then, and then it works as like a round
      system where if by the time it gets to me, if my first priority has already been
      taken by someone else, my second priority moves up. So like that kind of logic, if
      that makes sense. Yes, because in theory, in ESPN, let's say I want to pick up Justin
      Jefferson, say he's on the waivers, and I say I want to drop Christian McCaffrey for
      it. But then I make a second claim where I want to pick up Aaron Rodgers and drop
      Christian McCaffrey. Now, if that first one goes through, obviously the second one
      can't because I've already dropped Christian McCaffrey, so it's like void. But if
      that first one doesn't go through and it comes around again, and in order to pick up
      Aaron Rodgers, I need to drop Christian McCaffrey. Since I didn't drop him to pick up
      Justin Jefferson, it should go through.").
      - So: a manager sets the order of their own claims; two of their claims may name the
        same stock to sell; if the first fills, the second is void; if the first does not,
        the second gets its turn.
      - "A round system": when it is a manager's turn and their first choice is already
        taken, their next choice is tried. The run built in #608 already walks this way
        (the manager nearest the front, their next waiting claim); it takes a manager's
        claims in the order placed, which becomes the order they set.
      - What the other apps say (the Researcher, 2026-11-23,
        `docs/research/2026-11-23-espn-waiver-claim-ordering.md`): ESPN's current support
        page states the control, "Reorder claims by dragging them into your preferred
        priority", and nothing about two claims on one drop; Yahoo and Sleeper both accept
        it and void the later claim when the earlier one succeeds.
      - Not asked, and unchanged: one claim per stock per manager, and five pending at
        most (the October plan).
      - Still to be shown to him: the control for reordering, and what a void claim says.
  - **Claims are reordered by dragging (A); a claim that did not go through gets no
    notification and no message** (2026-11-23, typed in the Planner's chat in answer to
    the Design Lead's board `#call-claims-order`, with two screenshots of ESPN's Waiver
    Report and Recent Activity: "A", then "we dont need to notify or have messages for
    claims that didnt go through. here is the espn league activity and waiver report
    screens.").
    - **A:** a grip at the right of each pending claim; drag it, or press and hold the row.
      B (up and down buttons) was not picked. "Move up" and "Move down" are what VoiceOver
      reads for A and are never on screen; the board marked them as new words and his
      answer named only the letter, so they were treated as approved with the pick.
      **Approved in words 2026-12-28** in the copy summary ("yes, keep all five as they
      are", Direction).
    - **No notification, no message.** The board asked only about the void claim (1, none;
      2, one like the others). His answer is wider than 1: it covers every claim that did
      not go through, whether it lost to another manager, could not be completed, or was
      void. So, in the Planner's reading, told to him the same day:
      - A push is sent for a claim that fills, and for nothing else (his earlier words that
        day: "there should be a notification when a stock is successfully claimed").
      - After the run a claim that did not fill is simply no longer pending. The app shows
        no card, no line and no reason for it.
      - These approved words are therefore not used: the October lost and failed endings
        ("Gianluigi B. claimed AAPL · lower in the standings", "LOW opened at $203.10,
        above your $100–$200 slot", "Nothing was bought.", "Your TSLA was not sold."); the
        two failed-claim messages approved earlier the same day ("AAPL isn't in this
        league's list of stocks", "Claims weren't processed on Monday"); and the board's
        three new lines ("SHOP not bought", "Your DIS was already sold for AMGN.", "Your
        DIS paid for SHOP instead."), which he did not approve.
      - The server still records why each claim ended. That is for us, not for the screen.
    - **What a manager sees instead is what ESPN shows: what went through.** His two
      screenshots (kept with the references, not in the repo): a Waiver Report for a day,
      one card per manager in the order they were served ("Priority: 1st"), each with the
      player added and the player dropped; and the league's Recent Activity, every add and
      drop with its time. The app has neither screen today (a `league_activity` view
      exists on the server and nothing reads it). The Design Lead draws ours from his
      screenshots and it goes to him.
    - The claim that fills keeps its approved words: "AMGN is yours", "$187.20 at the
      open · paid by selling DIS".
  - **What went through is shown on two screens, as ESPN does (A)** (2026-11-23, typed in
    the Planner's chat in answer to the Design Lead's board `#call-league-activity`,
    `docs/design/screens/league-activity-1123.jsx`: "A, and yes to the words").
    - **A:** League gets a fourth section, **Activity**, beside Standings, Schedule and
      History. It lists every buy and sell in the league, newest first, under its day. A
      row at its top, "Claims report", opens a second screen: pick a day, and see one card
      per manager in the order they were served, each with "Priority: 1st" (2nd, 3rd, and
      so on), what they bought and what they sold. B (one list, each morning's claims as
      one card inside Activity, no second screen) was not picked.
    - **The words he approved:** "Activity"; "Bought" and "Sold" on each line; "Priority:
      1st" beside each manager served; "Claims report"; and "No buys or sells yet." when
      nothing has happened since the draft. "Claims", the heading on B's card, was shown
      on the board for B only and is not used.
    - **Which place "Priority: 1st" names is not settled; he asked for ESPN's way**
      (2026-12-30, typed in the Planner's chat). The Test Lead found, and the Planner
      read on main `fb408d4c`, that the report prints each manager's place in the order
      at the moment their claim filled (`claims-run/plan.ts`, `placeOf` at the win; the
      card shows it from the manager's first fill). A winner moves to the back at once,
      so when the manager who was 1st wins and the manager who was 2nd wins next, both
      cards read "Priority: 1st". His approved words above do not say which place the
      number is. The board he approved drew "Priority: 1st" and then "Priority: 3rd".
      - Asked whether the number is the place when the run began or the place at the
        moment of the fill, his words: "Yeah, so this is something interesting since
        especially since the hours are going to be like it's 23-hour window. I think this
        is how it goes. The priority resets every day at midnight. But then throughout the
        day it changes, right? If I'm first priority and I make my, my first claim at 8
        a.m., then I get moved to last. Something like that."
      - Told the same day what does not match his rules: the order resets after each
        scored week, to reverse standings, and not daily ("The waiver wire: daily claims",
        2026-10-08); a claim fills when the market next opens, not when it is made. He
        did not ask for a daily reset and none is recorded.
      - Asked again with that example, his words: "So I would take a look at how like
        ESPN fantasy football does the claim system. Let's try to model it off of that.
        You can ask the researchers to look into it. And the claim system really only
        matters when the market's closed and there's multiple people submitting a claim
        for the same stock when they can't go through, right? If the market's open, like
        for example, fantasy football on Friday, right? The waiver wire is open. A lot of
        the players will have just green pluses next to them. There's no priority. If I
        go to add that when it's green, it automatically adds. So that's just a matter of
        who adds it first. But when the market's closed and then there's like that
        waiting period and I submit a claim for someone and someone else does, then it
        goes to the priority."
      - So: the label follows what ESPN's Waiver Report does. The Researcher is asked
        (2026-12-30) what the number on ESPN's card is and when ESPN's order resets. No
        rule for the label, and no change to the app, until that is back and he has seen
        it. The simulator judges the order of the report (C13) and not the label.
      - **The research is back the same day** (the Researcher's note
        `docs/research/2026-12-30-espn-waiver-report-number.md`, local branch
        `research/espn-waiver-report-number` at `3f582b8b`; the Planner looked at the
        screenshot too). No ESPN page describes the report or its number. His own
        screenshot of 2026-11-23 is the only example: six cards reading "Priority: 1st"
        to "6th" from top to bottom, no number twice, and one team on two cards, 4th (an
        add and a drop) and 6th (an add only). So ESPN's number is not a place in the
        waiver order: one team cannot hold two places before a run, and with a winner
        moving to the bottom at once the place at the moment does not fit either. What
        fits all six is a count of the day's filled claims in the order served (the
        Researcher's inference, from one day in one league). ESPN states two settings
        for the order's reset, each Monday by reverse standings or never, and none daily.
      - **The Planner's reading of his instruction, told to him 2026-12-30; he can
        overrule it:** the number counts the day's filled claims in the order they were
        served, 1st, 2nd, 3rd, as his screenshot reads. It is not the place in the
        waiver order, which stays on the Claims tab ("Waiver order", "3rd of 6"). No
        number repeats on one day. Not built; a plan goes to the Orchestrator once the
        cards are settled.
      - **Open, put to him 2026-12-30:** ESPN draws a manager's two wins as two cards,
        each with its own number. The app draws one card per manager with every Bought
        and Sold line (the Design Lead's reading of 2026-12-25, above, not his pick).
    - **One card per claim, as ESPN draws it (B)** (2026-12-30, typed in the Planner's
      chat on the Planner's sketch of two phones side by side, the same day with one
      manager winning twice: A, one card per manager, as built; B, one card per claim):
      "Yeah, let's do B. Let's keep it kind of consistent with what we've seen elsewhere."
      - **B:** every claim that filled is its own card, in the order served. A manager
        who wins twice on a day has two cards, each with its own number and its own
        Bought and Sold lines. A (one card per manager, the second win joined to the
        first card) was the app as built and was not picked.
      - He was told the number reading above (the count of the date's filled claims,
        1st, 2nd, 3rd) in the same message and did not change it. So each card reads
        its place in that date's list, and no number repeats on a date. On the longer
        hours, a date that holds two runs counts straight through both.
      - This replaces the 2026-11-23 wording "one card per manager" wherever it stands
        above and in the plans, and the Design Lead's reading of 2026-12-25. The words
        do not change: "Priority: 1st" (2nd, 3rd, and so on), "Bought", "Sold".
      - The sketch showed the layout only, with invented names and prices; it is not
        the app's look and is not kept. The card is the one the report already uses,
        and the Design Lead gates the captures as usual.
      - For the build: the app only, no server change
        (`plans/2026-12-30-claims-report-one-card-per-claim.md`). Not built; it reaches
        phones with the build that carries it. Until then the app shows one card per
        manager with the place at the moment of the fill.
        - Since (2026-12-30, afternoon): built, not on main. Pull request 827, open
          (`feat/claims-report-one-card`, built at `20532b8b`). Read there by the Planner:
          `reportCards` returns one card per row with its place in the list as the
          number, the screen keys each card by that place, the reply's `position` is no
          longer read, and the fixture has one manager winning twice with another
          served in between. All app checks passed on it, 4,947 tests, the pull
          request's checks are green, and the Design Lead passed the captures (all
          three the Orchestrator's account, by the evening of 2026-12-30). The merge is
          his.
        - Since (2026-12-30, evening): on main, merged as pull request 827
          (`768d0468`; read there by the Planner: `reportCards` numbers each card by
          its place in the list). In no build yet: it reaches phones with the next
          build that is cut from main.
      - His second paragraph is the rule as built and changes nothing: while the market
        is open a buy goes through at once, first come first served, and moves nobody in
        the order; while it is closed a claim waits for the opening, and the order
        decides when two managers claim one stock. One thing it leaves out, unchanged
        from 2026-10-08: a claim that fills moves its manager to the back whether or not
        anyone else claimed that stock.
    - **What appears on neither screen** (the board's own terms, and his ruling above): a
      claim that did not go through, the claimant's own included; a pending claim; and
      draft picks, which have their own recap.
    - A filled claim is a buy (and a sell, when it named one) like any other, so it is in
      Activity from the moment the run commits it, and in that day's report.
    - **The report's date opens in place into the list of days (A)** (2026-12-01, typed
      in the Orchestrator's chat on the Design Lead's board `#call-claims-app` and
      relayed to the Planner: "A"). A tap on the date opens, where it sits, the list of
      days that have a report, with no gap and nothing floating over the screen. C (a
      calendar) was not picked. Only days on which a claim filled are listed (the
      Planner's ruling of 2026-11-30, from his "no messages for claims that didn't go
      through").
  - **The claim composer says less: drop one, pick up one, and words only when you
    can't** (2026-12-01, typed in the Orchestrator's chat on the Design Lead's board
    `#call-claims-app` and relayed to the Planner the same day; the Planner did not hear
    it first-hand). Shown two versions of a line saying how much a claim buys, he took
    neither. His words: "I'm mainly about G3 is the one that's really giving me pause
    because I don't like the fact that it's like by AMG with all of NVIDIA, like that
    stuff. Like it's too many words. Once again, it's this thing where there's far too
    many words going on, far too much like information. Our users are going to be aware,
    like these people are going to have played fantasy football before. They know in order
    to pick up a player, you have to drop like you have to drop a player to pick up another
    one. You have to drop a stock to pick up another. Now the difference here is going to
    be that depending on the league rules, for example, if I am dropping a stock that is
    worth more than the one I'm picking up, I'm going to have some budget remain. Like I'm
    going to have like the difference left over. Vice versa, you cannot be able to pick up
    a stock by selling one that's worth less, right? If I want to buy NVIDIA, but I'm
    selling one and then I don't have enough capital, then I can't purchase it. That should
    be the only difference. I don't like this like just extra words and explanation part of
    it. So G3 to me needs to just like completely, that's completely relevant to me. Like
    that one, I don't like any of those. So I think all of these options need to be
    reimagined kind of with that understanding that obviously we need to explain when the
    user can't do something, but we also shouldn't assume that like we need to hold their
    hand through everything."
    - Ruled by his words: no line explaining what a claim buys with what. The composer is
      a drop and a pick-up, as a fantasy manager already knows it. The app speaks up when
      the manager cannot do something, and not otherwise. The composer's options are
      redrawn on that footing.
    - The Planner's reading, to be put to him: he says "depending on the league rules"
      and gives a budget league as his example, so this does not change what a per-slot
      league does (the whole of a sale goes into the stock picked up, as ruled on
      2026-10-05). It only takes the explaining line away there too.
      CONFIRMED 2026-12-01: shown the three formats side by side in the Planner's chat
      (equal stakes: a buy spends the whole of one freed slot's cash, and no add can be
      too dear; price tiers: one share, a buy must fit a free slot; budget cap: one
      share, a sale's cash goes back to the budget), and asked whether that matches how
      he thinks of them, he typed "yes that matches". So his "keep the difference, can't
      pick up one that costs more" describes a budget league, and equal stakes is
      unchanged.
    - It joins his standing rule against a heading with a grey explainer under it.
  - **The composer never offers "from your budget" beside a drop** (2026-12-01, typed in
    the Orchestrator's chat on the redrawn composer and relayed to the Planner). His
    words: "I don't love for the composer, right? You're trying to add a stock and you can
    click from your budget. Let's say you have enough leftover budget to where you can
    cover the price of that stock without dropping one. That can't be allowed. There's
    only a set number of stocks you can have rostered. So we can't have this from your
    budget or drop, because that's going to confuse people, because they can think they
    can just add a stock with just their extra cash and not have to drop another one. That
    can't happen. So that also needs to get reimagined, because that's going to cause
    confusion."
    - Ruled by his words: a roster has a set number of stocks; a manager with a full
      roster must drop one to pick one up; and the composer must never read as though
      spare money could stand in for the drop.
    - What is already so: the server refuses a buy that would put a roster over its size,
      and the redrawn composer offered the budget only to a manager with a spot open. The
      fault was in the drawing: the budget shown as one choice among the drops.
    - The Planner's reading, to be put to him on the next drawing: the composer asks for
      a drop only when one is needed, and offers nothing else beside it. A full roster:
      the list of stocks that can be dropped, and no budget choice. A spot open and the
      stock affordable: no list at all, only the claim. A spot open and the stock not
      affordable: the list of drops again, since a drop is what would pay for it. "From
      your budget" is never a choice the manager makes. In a per-slot league a freed slot
      is the open spot.
    - **The redrawn composer, approved** (2026-12-01, typed in the Orchestrator's chat on
      the Design Lead's board `#call-claims-app` and relayed to the Planner: "yes, C.").
      - Yes to the composer as drawn: a drop is asked for only when one is needed; there
        is no "From your budget"; and in build 18 an equal-stakes league shows no choice
        of slot.
      - The Planner's reading above is now his pick, the third case included: a spot open
        and the stock costing more than the budget left shows the list of drops.
      - **C** is that case's one line: the words the app already has, "{symbol} costs
        more than your budget left.", in plain ink above the list of drops. No new words.
      - Still open on that board: the line for when nothing held can make room, and how
        the Claims report's day picker opens.
    - **The composer's can't-claim words, reopened by him** (2026-12-01, typed in the
      Orchestrator's chat on the same board and relayed to the Planner). His words: "For
      the Budget League after a tap, I don't understand why you would press the minus on,
      and then it says like that's more than your budget left. That doesn't make any
      sense. That just reading it doesn't make any sense. I understand that it means that
      Coca-Cola would not cover the cost of getting this, but what's written there does
      not clearly convey that. Also, saying that cost more than your budget left does not
      make sense. Like that does not sound good. You would have to say cost more than your
      remaining balance or something like that, not your budget left. For the price range
      league, I think we need to be more specific. None of your stocks can make room for
      AMGN. Also does not really tell you, like, let's be concise, but be specific. We
      should say something like, you know, you have no available stocks to drop in this
      tier or something like that. Something that tells them why it's being blocked. And
      then for the equal stakes, I don't really get what that's showing me, but yeah, I
      hope that clarifies things."
      - Ruled by his words: a line that blocks a claim says why, in few words and
        specifically. "That's more than your budget left." under a picked drop does not
        say that selling that stock would not cover the one claimed. "Your budget left"
        is not good English to him. "None of your stocks can make room for {symbol}." is
        not approved: it does not say why.
      - So his "yes, C." stands for the composer's shape and for showing a line above
        the drops in the third case, but that line's words are open again, since it used
        "your budget left".
      - **"Your budget left" goes, everywhere** (the Planner's reading, since he called
        the phrase itself wrong, not its use on this screen). It is in four places: the
        two lines of the live buy ("{symbol} costs more than your budget left.", "That's
        more than your budget left."), the draft room's line with the same words, and the
        label "Budget left after" in the trade review. Each is redrawn with its
        replacement for his yes. The Planner's recommendation is "remaining budget", which
        keeps the word the league is named for (a budget cap); he offered "remaining
        balance", and both are shown to him.
      - The new lines are not written here. The Design Lead proposes two for each, his to
        approve, and each must be true in every case it can appear in.
    - **The can't-claim words, picked** (2026-12-01, typed in the Orchestrator's chat on
      the redrawn board and relayed to the Planner: "B A A", answering three calls in
      order).
      - **The lines at the top of the sheet were replaced on 2026-12-17** (under Trading,
        "Adding a stock with no room"): "Sell one to afford {symbol}.", "No single sale
        covers {symbol}." and "{symbol} fits none of your slots." Which stocks are offered
        did not change, nor did the line at a picked drop that falls short.
      - **A budget league offers only the drops that would cover the claim (B)**
        (`#call-claims-short`). A (every stock offered, and a line after a tap on one that
        falls short) was not picked. When no stock covers it: "Selling any one stock won't
        cover {symbol}." If the server still refuses the drop picked, at review, which a
        price that moved on the phone can cause: "Selling {drop} won't cover {symbol}.",
        the line the board showed for A, kept as B's fallback; **approved in that use
        2026-12-28** in the copy summary ("yes, keep all five as they are", Direction). A
        stock with no price in the app is still
        offered; the server decides.
      - **"Remaining budget" (A)** (`#call-budget-noun`), not "remaining balance". In
        every place "your budget left" was: "{symbol} costs more than your remaining
        budget." and "That's more than your remaining budget." in the live buy, the same
        line in the draft room, the label "Remaining budget after" in the trade review,
        and the composer's line above the drops when a spot is open and the stock costs
        more. Untouched: "{amount} of your budget is left to spend."
      - **The slot line (A)** (`#call-tier-line`): "None of your stocks is in a slot
        {symbol} fits." It names no range and no category, so it is true in every league
        and gives nothing away.
      - **The equal-stakes composer, approved** (`#call-equal-open`; the same day, typed
        in the Orchestrator's chat and relayed: "yes"). With a slot the manager has sold
        out of: the stock claimed, then the slot that pays as one ticked row, its name and
        the cash it holds ("TSLA slot · $1,492.40"), then Claim. The sum is what that sale
        brought in, a recorded figure, not a price worked out from the last close. With a
        full roster: the list of drops. No new words.
        In build 18 the row is information, not a choice: with more than one freed slot
        it shows the oldest, which is the one the server uses. Choosing among them comes
        with the server change he put after build 18.
      - With this the whole board `#call-claims-app` is decided.
    - **Each stock offered as a drop shows its value** (2026-12-12, on the claim composer
      in build 18, League B, with a recording; typed in the Orchestrator's chat, relayed to
      the Planner and checked against that chat's transcript): "i went to claim and my list
      of stocks appeared but there is no pricing there so it is hard to figure out what i
      need to drop to make space for this we need to add the stock value so a usrr knows."
      - Ruled: in the composer's list of drops, each stock shows what it is worth.
      - Confirmed by his "yes" to the drawing the same day ("Stocks without the small
        lines"), where he was told each stock shows "what his holding is worth". First
        written as a reading, the Orchestrator's, which the Planner shared: the
        figure is the value of the whole holding at the last price, which is what selling
        it frees, and not the price of one share. It sits at the right edge of the row as
        an amount with no words, where the freed-slot row already shows its cash ("TSLA
        slot · $1,492.40"). A holding with no price shows the dash the app uses elsewhere.
      - What it changes: the composer he approved on 2026-12-01 ("yes, C." and "yes" on
        `#call-claims-app`) was drawn with no amounts on the drops. His words that day
        were against a line explaining what a claim buys with what ("too many words"). A
        figure on a row is not that line, so that ruling stands: still no title, no
        explaining line, and words only when he cannot do something.
      - It holds in every league format. In a budget league the list still shows only the
        drops that would cover the claim (his "B" above); the value is shown on those.
      - ~~Not ruled: whether the stock being claimed shows its own price on that screen.~~
        **Settled the same day: no price on the stock being claimed** (see "Stocks without
        the small lines"). The Planner had recommended showing it; he was told so, and
        took the Design Lead's and the Orchestrator's side.
  - **The hold on trading while claims run is a known, limited exception to "claims are
    blind"** (2026-11-23, found by the security review of the claims server; told to him
    in the Planner's chat the same day, and not objected to). For at most 10 minutes after
    the open, a member who tries to trade in a league whose claims are being run reads
    "Claims are being processed. Try again in a minute." So they learn that someone in the
    league has a claim that day: not who, not how many, not which stock. It is the October
    plan's design and its approved sentence. The fully blind alternative, holding every
    league every morning whether it has claims or not, was not taken.
- **The Expo upgrade is done now, not in January** (2026-11-22, typed in the Planner's
  chat). Apple's notice (ITMS-90725, on build 17) requires the iOS 27 SDK from April 2027,
  which for this app means moving from Expo SDK 54 to 58
  (`docs/research/2026-11-18-xcode-27-ios-27-sdk-requirement.md`). The research advised
  starting in early January. His words: "I don't really understand why we would wait. Like
  we're just prolonging the inevitable... if we need to do an update, let's just nip it in
  the bud, especially since this thing isn't live yet. There's no one else but me. So I
  think now is the time to do these kind of updates." Order, his pick "A": build 18 first
  ("Option A will do this build first"), then the upgrade, so the upgraded build can be
  compared against a known one. Told to him: feature work pauses while it runs, the phone
  pass is redone after it, and the minimum iOS version rises from 15.1 to 16.4 (the iPhone
  7 and the first iPhone SE drop off).
- **The watchlist is per league** (2026-10-08): "by league. if im in multiple fantasy football
  leagues, each one has its own waiver wire. if i want to buy apple in one league, i may not
  be able to in another if another player has it, i already have it, or it doesnt fit my
  team by one of the league rules." A per-player list "makes no sense".
- **The watchlist is not a queue** (2026-10-08): "multiple players can save the same stock,
  its like a player on the waiver wire. i can want to add them but so can someone else."
  Saving reserves nothing. Separately, "there should be a way to save stocks to keep an eye
  on them, and a way to queue them to add the next day that works like the waiver wire."
- **The waiver wire: daily claims** (2026-10-08). Giorgio chose daily moves over a weekly
  lineup lock: "a user should be able to trade daily. this is based on fantasy football,
  doesnt need every same rule. an investor should be able to make moves mid week. so our
  'waiver wire' will be a daily thing. you can claim stocks after the close of each day. if
  no one else claims that day, you get it. if two or more people claim, then we have the
  order decide. the order works like fantasy football, starts as reverse draft order. then
  shifts based on wins/loss and claims made."
  - A claim is placed only while the market is closed (Claim is Buy's closed-market twin;
    during market hours you just Buy). It is processed at the next market open, 9:30 ET, at
    the opening price, before live trading opens for that day.
  - A claim is "Buy X, funded by selling Y" (or by cash in a budget-cap league); if the claim
    loses, Y is not sold. Whole positions only, as always.
  - Claims are blind: you cannot see who else has claimed a stock or how many. Holdings stay
    visible ("Owned by …" as shipped); you only ever see leaguemates.
  - The order: starts as reverse draft order; ANY successful claim (contested or not) moves
    you to the back of the line; after each week is scored the order resets to reverse
    standings (last place first, standings tiebreaks apply).
  - After the run, the loser is told who won and why, in one short clause.
- **Where the watchlist lives** (2026-10-09, "C and approved", board `#call-watchlist`): a
  Watchlist tab inside "Buy a stock" (the player pool, as ESPN / Sleeper / Yahoo keep it) plus
  a "Watching" section on the Portfolio tab ("See all (N)" opens the tab); one list behind
  both. Rows: ticker + one status line (availability in this league, or "Claimed · fills Mon
  9:30 AM ET"); Buy only while the market is open; Claim only while closed, also on "No free
  … slot" rows since the claim names the sale that frees the slot. Names: Save/Saved (star)
  and Claim/Claims; never "Queue" (the draft's word) or "Order".
- **League features follow fantasy football, not a brokerage** (2026-10-08): anything that
  belongs to a league (watchlist, draft, waivers-like queues, standings, trades between
  managers) is modelled on how ESPN / Sleeper / Yahoo fantasy football do it; brokerage
  conventions (Robinhood) apply only to money surfaces (portfolio value, a stock's price and
  chart, buy/sell mechanics). Giorgio: "i need you to research fantasy football so that this
  doesnt come up." Reference: [`design/FANTASY_CONVENTIONS.md`](design/FANTASY_CONVENTIONS.md).
- **You can only sell what you own** (2026-10-09, on seeing 1.1.0's trade
  screen): "the sell option still has a search bar...thats not correct. i can only sell what
  i have so it should be a dropdown list or something. i shouldnt be able to search any
  stock, only see what i haave. cant sell what you dont own." So: you can only sell a stock
  you hold; the sheet of a stock you don't own does not offer Sell at all (enforced in 1.2.0
  by fix/sell-only-held); the 1.1.0 search-to-sell screen is retired with 1.2.0. A stock you
  DO hold can be sold from wherever its sheet opens, including from search (2026-10-10,
  option A, board #call-sell-from-search): the same stock's sheet looks the same from any
  entry point.

## League lifecycle

- **League size** (2026-10-06): a league needs at least 4 managers to draft, and every
  manager is a real person. Bots and the manual Start button are testing tools for the
  test account only; they are never a product feature, and no rule about players is ever
  written around them. (Code: `MIN_DRAFT_MEMBERS = 4` in
  `supabase/functions/draft-control/rules.ts`; the draft order also waits for 4.)
- **Account deletion** (2026-10-21; plan `docs/plans/2026-10-21-account-deletion.md`). Giorgio
  asked to "plan out the flow" after the Orchestrator flagged App Store guideline 5.1.1(v),
  and to "research how espn fantasy football, yahoo fantasy football, and sleeper handle if
  someone deletes their account mid season" (all three: the team outlives the account; the
  commissioner reassigns it). His rulings, verbatim:
  - The mid-season team: "A plus C in this plan but we delete the account asap, not the 30
    day window like sleeper". So: the seat stays in every league that has drafted this
    season and keeps playing on what it holds (A); the commissioner can hand it to a new
    manager (C); the account itself is gone when the request returns, with no grace period.
  - The leaver rule's "No 'Former manager' label": "we stick with the plan and change the
    product rules. we need to comply with the apple rules." A deleted manager's name and
    avatar are scrubbed; the seat shows a placeholder label (wording = board call).
  - A takeover: "keep the teams record just the owner is gone". The new manager inherits
    the seat whole: roster, cash, record, waiver position, past weeks under their name.
  - A commissioner who deletes: "lets just make the first person to join the league (besides
    the commissioner) to auto become the commissioner". No picker, no refusal, in any
    window; a league with nobody else in it is deleted with the account.
  - The flow: "we also need to decide where the account deletion button and process lives.
    and i want to add a 'are you sure, this cant be reversed' kinda thing to ensure the user
    isnt misclicking or is sure of their action". So: after the destructive button a final
    "Are you sure? This can't be undone." alert, safe default "Keep my account".
  - The location, from the A/B mockup: "last row in profile works but we shouldnt have it be
    highlighted, that draws attention to it. the flow is also good". So: the last Profile
    row, below Sign out, a plain row with danger text only, no tint or highlight.
  Planner rulings under standing rules (Giorgio may veto): confirming = re-authenticate
  (password / Apple / Google), the destructive button, then the are-you-sure alert; before the draft deletion acts like leaving; during a live draft the seat
  auto-picks (in an unclocked draft too, as soon as it is the seat's turn: "there can never
  be an instance where a player doesn't get a pick"; Orchestrator ruling 2026-10-21) and
  takeover opens once the draft is complete; after deletion the sign-in
  screen says once "Your account is deleted."; the same email may sign up again as a new
  account with no history.
  **Giorgio's board picks (2026-10-21, `#call-del-label`, `#call-del-screen`, `#call-del-find`):**
  - **The seat's label is "Open team"** (B; **changed 2026-11-06**, Giorgio: "B: Open Team". It
    was A, "Former manager", from 2026-10-21), everywhere a deleted manager's name would be
    (standings, matchups, history and past seasons, Members, Home), with the default avatar (a
    person glyph on a neutral disc, never initials of the label), in the secondary text colour.
    The two sentences that named the seat are reworded so they never read "Open team's team":
    the takeover question **"Take over the open team in {league}?"** and the commissioner's push
    **"{Name} took over the open team."** (both approved by Giorgio, 2026-11-06: "both sentences
    are fine").
  - **The delete screen explains each league on its own line** (B): "Delete your account?",
    then "This deletes your account right away.", then one line per league, verbatim:
    "Your team stays as “Open team”. {Earliest member} becomes the commissioner." (a
    league you run, with other managers) / "Your team stays as “Open team”. The
    commissioner can hand it to a new manager." (a league you play in) / "It hasn’t drafted
    yet, so you leave it." (before its draft) / "No other managers, so it’s deleted with your
    account." (a league you run alone); then "Past seasons keep your results under “Open
    team”." Then the proof and "Delete my account".
  - **"Find a new manager" is a pill on the seat's Members row** (B), for the commissioner
    only. The standings row looks like every other row and opens the seat's team view (as
    every row does), where "Find a new manager" is the commissioner's button.
  - **The new words, approved verbatim ("Use as written"):** "Confirm it's you to continue"
    (above the Apple / Google button; the password version keeps the plan's "Enter your
    password to continue"); "Confirmed with Apple" / "Confirmed with Google" (after the
    proof); the share text "Take over a team in {league}"; on a takeover link already used,
    "Someone already took this team." with "Go to Home" (no heading); "Not now" under "Take
    the team" (reused from the notifications ask); and the league lines above.
  - **The "already taken" screen is built like the takeover question** (2026-11-12, from the
    build 1.3.0 (14) phone pass, step 28c). Giorgio's words: "the already took this team
    message does not fit the format and theme of the app too". Shown the screen as shipped (a
    yellow warning panel and a text link, centred, no icon) beside two options, he picked
    **A**: the person icon, then "Someone already took this team." as the screen heading, and
    "Go to Home" as the docked primary button. The words do not change. This replaces "(no
    heading)" in the line above for this screen. The other dead takeover links, "already in
    this league" and the invite arrival's dead link use the same panel-and-link pattern; they
    are not ruled here and go to him on a board before they change.
  - **Every dead end on a takeover or invite link takes the same form** (2026-11-12, board
    `#call-refusal-family`, PR #444; Giorgio's words: "all screens look good"). Shown all seven
    in the "already taken" screen's form, Light and Dark, Large and his text size, with the
    small grey second lines pointed out to him against the no-subtext rule, he kept them. One
    layout: a picture in a grey disc, the sentence as the screen heading, at most one line
    under it, the way out as the docked primary button, and "Not now" in grey under it where
    the screen has one today. No yellow panel, no text link. The words do not change:
    - a dead takeover link: the broken-link picture, "This invite link doesn't work
      anymore." with "Ask for a new one." under it, and "Go to Home";
    - already in the league: the trophy, "You're already in {league}.", and "Open the league"
      (when the reply names no league, the app still just opens Home, as today);
    - too many tries, a short wait: the clock, "Too many tries." with "Wait a moment, then try
      again.", "Try again", and "Not now";
    - too many tries, an hour: the clock, "Too many tries." with "Try again later.", and "Not
      now" as the docked button (there is no Try again: it would fail);
    - no connection: the crossed-out signal, "Couldn't reach the league." with "Check your
      connection, then try again.", "Try again", and "Not now";
    - the invite arrival's dead link (signed out): the broken-link picture, the dead-link pair,
      and "Sign in".
    Two calls of the Design Lead's that he signed off with it: a refusal written as two
    sentences is split at the full stop, the first as the heading and the second (what to do)
    as the line under it, with no word changed; and that line stops growing at 2x its size,
    so at the largest text size it never outgrows the heading. Not covered: the invite's
    "full" and "not taking players" lines, which keep their place above Sign in, and Join's
    lines inside the Join sheet.
  - **Two more dead ends join that family: the dead reset link and "Nothing here"**
    (2026-11-16, board `#call-dead-links`, PR #478; typed in the Orchestrator's chat, 21:47Z:
    "B", in reply to "Last board: the two dead-end screens. A or B?"). Both take the family's
    form: a picture, the heading ending in a full stop, at most one line under it, and the way
    out docked at the bottom.
    - the dead password-reset link: "This link didn't work." with one line under it, **"It may
      have been opened on a different device."** That line is new copy, approved by this pick;
      it is cut down from the sentence the screen shows today.
    - the not-found page: "Nothing here." with one line under it, "This link is old or
      incomplete.", which is today's first sentence.
    A (the heading alone, no line) was not picked. He was reminded that on the board before
    it he went with no line. So his choices on one line under a heading are per screen: he
    kept one on these two dead ends and on the seven of 2026-11-12, and cut both on the
    commissioner's "The draft can't start yet" card the same day.
  - **A scheme takeover link still waits for a tap; the shared https link does not**
    (2026-11-12, same step). Giorgio's words: "dont love that i open the invite link and then
    it makes me "find the league" to be able to join. the invite link is for a specific
    league. that is an unnecessary step and needs to be cleaned up." What he opened was the
    `fantasystockapp://take/<code>` link, typed into Safari because the https share link
    cannot open the app yet (no association file is served; the web piece is open). The https
    link previews the team by itself, with no "Find league" tap, which is what he asked for.
    The scheme link keeps its tap because any page can fire one with a made-up code and each
    wrong code counts toward the lockout. No rule changed; the fix for what he felt is the
    https link opening the app. Not yet confirmed by him after hearing this.
- **When managers leave before the draft, below four** (2026-11-10, from the build 1.3.0 (12)
  phone pass, where "Move forward with 2" could only be refused):
  - Below four managers there is no "Move forward" and no "Invite someone new" button: one
    card says who left, "Fewer than 4 teams have joined.", the invite code and Share (board
    pick **B**, made in the Orchestrator's chat; copy approved there: "Invite someone to take
    their place"). A league needs four to draft, so inviting is the only path and is treated
    as already chosen.
  - Once four are back in: "A, four are in so it's ready". No extra tap; the question does not
    come back, and the draft time can be picked. Someone who comes back is never listed as
    having left.
  - With four or more still in after a leave (six down to five), nothing changes: the
    commissioner still chooses between moving forward and inviting someone new.
- **A deleted account that leaves before the draft is "A manager"** (2026-11-11, from the
  build 1.3.0 (14) phone pass, step 25; Giorgio picked **A** on board #call-deleted-leaver,
  PR #403, relayed by the Orchestrator; his words: "A, manager left the league"). Before the
  draft there are no teams, so the deleted seat's label ("Open team") never names a leaver,
  and the account's name stays hidden. The commissioner's card reads "A manager left the
  league", the same words as the push ("A manager left {league}. Confirm your roster before
  the draft."). Two or more leavers, any of them deleted, read "N managers left the league";
  once inviting, "Invite someone to take their place" (approved 2026-11-10).
- **The Leave sheet when your leave takes the league below four** (2026-11-12, from the build
  1.3.0 (14) phone pass, step 24d; Giorgio picked **B** on board `#call-leave-below-four`,
  relayed by the Orchestrator; his word: "B"; shown today, A and B side by side, with A as the
  Design Lead's recommendation). Before the draft, when leaving takes the league below four
  (four down to three, or fewer), the member's Leave sheet drops "{commissioner} chooses
  whether to go ahead with one fewer team or invite someone new." (false there: below four
  the commissioner gets no choice, see the rule above) and adds nothing in its place. It
  keeps only "You can rejoin with the invite code until {time}."; with no draft time yet that
  line is absent too, so the sheet is the title ("Leave {league}?") and its two buttons. With
  five or more before the leave, the sheet is unchanged. No new words (A's "The draft waits
  until 4 teams are in." was not taken).
- **Playoffs:** the commissioner sets any playoff team count P from 2 up to the number of
  managers (never more). The bracket is derived (weeks = ceil(log2 P); byes to the top
  seeds). Rounds are named by teams left: Final / Semifinals / Quarterfinals / Round of
  16; a first round with byes is "Wild card".
- **The slot availability check runs by itself; there is no "Check availability" button**
  (2026-11-17, build 1.3.0 (16), Create league › Stakes › Price tiers; typed in the
  Orchestrator's chat, 17:54–17:55Z). He asked "what is the purpose of check availability?"
  and, once told, said: "how will a user, especially a new user, understand or know what that
  means? that should be done by us automatically imo and then notify the user if something
  cannot work".
  - The app checks whether enough stocks fit each slot without being asked. The button goes.
  - The player is told only when something cannot work: the existing shortfall words for a
    slot that cannot be filled, or the existing "Couldn't check availability. Try again." if
    the lookup itself fails. When every slot works, nothing is shown.
  - **A slot that cannot be filled blocks creating the league** (board `#call-slot-check`, PR
    #499; typed in the Orchestrator's chat, 2026-11-17 18:10Z: "B, and merged 502"). When the
    automatic check finds a slot with too few matching stocks, that slot's line shows in red
    with the slot's other errors ("Only 9 draftable stocks match — the league needs at least
    16."; a cut of existing words, no new ones), and "Create league", and "Save" in League
    settings, grey out until the slot can be filled. A lookup that FAILS never blocks: it
    shows "Couldn't check availability." with a small "Try again". A (a yellow warning that
    still lets you create, with the draft postponed if the slot is still short at draft time)
    was not picked. The reason given to him: a slot that is short can never be drafted, and
    the fix is one field away. This changes today's behaviour, where a shortfall did not block
    creating the league and the draft's own start check was the only backstop; that check
    stays as the backstop.
  - Not decided, the Design Lead's to spec: when the check runs (after edits settle, on
    leaving the step, or both).
- **Create league needs an easier way out** (2026-11-17, same sitting, 17:47Z, the
  Orchestrator's chat). His words: "one thing when creating the league, i need to hit back a
  bunch before i can get back to the cancel button. should be a bit easier of a way to x
  out". Ruled the same day (below). Related, already ruled: a sheet's close never asks and drops edits at
  once (2026-11-12, "B and no"), and a tall sheet's close is a floating round button
  (2026-11-12, "b").
  - **Ruled: "A"** (board `#call-create-close`, PRs #497 and #499; typed in the Orchestrator's
    chat, 2026-11-17 18:08Z: "A, and merged 500 and 501"). Every step of Create league has a ×
    at the top right that closes the whole flow at once and drops the half-made league, with
    no prompt, as he ruled for sheets on 2026-11-12. "‹ Back" stays at the top left, and
    "Step N of 4" moves to the centre. Step 1's "Cancel" becomes the ×, read by VoiceOver as
    "Close". No new words. B (the × at the top left, Back as a button beside Next) was not
    picked.
- **The Season step in Create league** (2026-11-10, build 12; Giorgio picked B, board
  #call-season-step). His words: "B for the season step, the one with a strip". The note that
  started it: "I really don't like this style of mainline like managers and then this like
  smaller subtitle that explains it. I think one that is very just red flag of like AI built,
  vibe coded. Secondly, I think it makes it far too cluttered. ... Also, I want the regular
  season weeks button to be just as big as the managers and playoff teams. We can abbreviate
  weeks into just WKS to kind of fit this".
  - Managers, Regular season and Playoff teams are three identical steppers, with no line under
    any label. The weeks value reads "11 wks" (lowercase: a unit, like "30 seconds"); VoiceOver
    still says "11 weeks".
  - Under them, a season strip: one tile per regular-season week, then the playoff weeks, wider
    and named with the season chart's chips (WC / SF / F, QF / R16 for bigger brackets), "Wk 1"
    under the first tile and the season's last week ("Wk 14") under the last. Then one line, the
    bye clause from the playoff line ("The top 3 seeds get first-round byes."; "No byes." when
    there are none). Both update as you step.
  - The limits stay on the steppers: − and + grey out at the ends, and the reason shows under
    that stepper only while it is at the end ("2 to 6, up to your expected managers"; "At
    least 5 weeks, so every team plays every other team once."). Managers at 4 or 16 has no
    reason line yet: new words, for Giorgio, when it is built.
  - **Managers at 4 and 16: no line** (2026-11-11, both options on `#call-managers-limit`
    rejected): "I don't like this idea of adding in like this smaller subtext to explain things
    that don't need to be explained. Like, if there needs to be an extra explanation for
    something, I want it to be in like a little information thing or something that the user
    would have to click to then see, because adding in those right now, it just adds clutter.
    Like, no one wants to run something as a bunch of tiny little subheaders." So − greys out
    at 4 and + at 16, with nothing beside them.
  - **Steppers at their ends: no line** (2026-11-11, "option B" on `#call-limit-lines`, shown A
    keep the two limit lines and B drop them, at Playoff teams 6 of 6 and Regular season 5
    weeks): the two approved limit lines go too, "2 to 6, up to your expected managers" and
    "At least 5 weeks, so every team plays every other team once." A stepper at its end just
    greys out its − or +, with nothing beside it, and nothing is added to the Playoff teams
    "i". This overrides, for steppers at their ends, the "disabled with the reason beside it"
    clause of "Nothing tappable does nothing": the greyed button shows it can't go further, so
    it is still never a silent no-op. So the bullet above ("the reason shows under that stepper
    only while it is at the end") no longer holds.
  - Removed: "How many you expect, you included" and "We check this again when the draft
    starts." (the draft-time blockers card catches a league that came in smaller).
  - Not yet decided: sweeping the same pattern from the Draft step, the Duration lengths, League
    settings and the renewal review (the Design Lead recommended it with this call).
- **Leaving a league** (2026-10-06): "a player cannot leave a league after a draft, they
  are locked in for that season." The window: "you can only leave before a season starts
  (the hour before the draft) or after it is over."
  - So leaving is allowed until T−1h and after the season. After the season, "leave" hides
    the league for that player; history is kept.
  - When someone leaves before the draft, the commissioner must reconfirm: "move forward
    with 1 less" or "invite someone new to replace".
  - **Below 4, there is nothing to move forward with** (2026-11-10, phone pass step 23, build
    12; Giorgio picked B, board #call-below-four, relayed by the Orchestrator; his word: "B").
    A league needs 4 managers to draft, so below 4 the commissioner is not offered "Move
    forward with N" or "Move forward with N instead". The leaver card and "Fewer than 4 teams
    have joined" become ONE card: who left (the title), then "Fewer than 4 teams have joined.",
    the invite code and Share invite code. At 4 or more, nothing changes: "Move forward with N"
    and "Invite someone new", and the inviting state with "Move forward with N instead".
  - **"Invite someone to take their place"** (approved 2026-11-10, his words: "sentence is
    fine"): the inviting state's title when two or more left or the leaver isn't named; with
    one named leaver it is "Invite someone to take {name}'s place".
  - Open (Planner + Design Lead, 2026-11-10): what happens when joins bring a below-4 league
    back to 4. Today the row stays "pending" through the joins, so the choose card would come
    back at 4 naming the people who left (or who just rejoined).
- **Leave league is ON in 1.3** (2026-10-30, Giorgio, during the 1.3.0 (5) phone pass, relayed by the
  Orchestrator): build 5 shipped with the switch unset, so no one could leave and League settings was
  unreachable in season. Every member gets League settings (and Leave league inside it) in the real builds;
  the commissioner ALWAYS gets League settings, in season too (Members, Find a new manager, Transfer, the
  invite code), whatever the switch says.
- **The leave sheets keep "Stay" as a button** (2026-10-06, Giorgio overruled the Design
  Lead's G-3): "I want stay as a button." "Leave league" stays the red button.
- **Share hides while teams are locked** (2026-10-13; Giorgio picked B (board #call-share-locked),
  relayed by the Orchestrator during the W4 League gate): the invite row's Share is hidden from an
  hour before the draft until the season ends, for members and the commissioner alike; the invite
  code itself stays visible *(on Home it no longer does in the hour before the draft,
  2026-12-12, "The last of Home"; League settings still shows it)*. Share is shown before the draft (a renewed season too), when a code
  can be used; hidden while locked and after the season, until a renewal (a completed season
  refuses a join: preview-league's 'season_completed'). No new copy.
  **No joins once the room opens** (2026-10-14, Giorgio, relayed by the Orchestrator): "once
  the draft room opens (an hour before) the league is considered started. no one can join and
  the share link cannot work". The server now enforces it (20261123000000): from T−1h a code is
  refused by join-league and by the preview, the same moment Share hides, with the
  started-draft refusal ('draft_started'), so no new copy. Run it back answers lock at the same
  moment (Giorgio, 2026-10-14; see Run it back). A league short of 4 managers when
  its room would open is postponed then, at the T−1h gate, never left for the start (the
  auto-start gate already did this; now pinned by test). A postponed draft has no time, so
  its code works again and Share comes back.
- **The commissioner** (2026-10-06): "A commissioner cannot leave, but a commissioner can
  transfer that title to someone else and then leave." "A commissioner can only hand over
  the title before or after a season." The season runs from when the draft room opens
  (T−1h) to the season's end. Transfer is a separate action from leaving.
- **Run it back** (2026-10-04): a finished league can be renewed with the same group, as a
  new season.
  - Only the commissioner starts it.
  - Every Season 1 player answers "I'm in" / "I'm out" and can flip until the draft is set.
    **Answers lock when the draft room opens** (2026-10-14, Giorgio, relayed by the
    Orchestrator): from T−1h an "I'm in" or "I'm out" is refused ("The draft has started, so
    answers are locked."), as joining is (see "Share hides while teams are locked"). This
    SUPERSEDES the design's rev 3.1 "free flips until the draft starts". A postponed draft
    takes answers again.
  - The commissioner sees each reply on "Who's running back". "Running back" is Giorgio's
    copy, with the name in bold.
  - The draft can't be set while replies are pending.
  - Newcomers can join by code and aren't blocked by Season 1's team count.
  - It's always a NEW draft (no keepers), and settings carry over.
  - Ships switched ON in 1.2.0 (Giorgio, 2026-10-11: "run it back on 1.2.0 ON").

## Onboarding

All 2026-10-14, in the Planner session. Plan: [`plans/2026-10-14-onboarding.md`](plans/2026-10-14-onboarding.md).
Research: [`design/reviews/onboarding-best-practices-2026-10-14.md`](design/reviews/onboarding-best-practices-2026-10-14.md).

- **Plan before build:** "that onboarding is going to be very important when a when a user
  first downloads the app. And I don't want it to be done without our clear plan implemented."
- **The first-time user is the invited friend:** "this app would mainly be shared through like
  invited friends. One person finds it, thinks of the idea, and they share it with their group
  of friends to join. I think that's going to be the main way in which users are like discover
  the app and join."
- **The invite is a link, not a code:** "just sending a text code isn't going to do anything if
  they don't have the app downloaded. So it should be a link that then would... do like one of
  two things. If they already have the app downloaded, it'll automatically like bring them to
  the app. And then from there, once they make their account and onboard, it'll automatically
  have them join that league. Or if they don't have the app, it'll redirect them to like the
  web page version just on a browser. And the same thing, if they make, once they make an
  account, they join the league. And then there's going to obviously be something on that web
  page that prompts them to download the app." The join from a link is automatic (no extra
  tap); the web page does one job (join) then "You're in {league}. Get the app to draft and
  play."
- **Three sign-in options:** "we should absolutely give the option. So there should be three
  options. One is just like email and password. Then we absolutely need to add sign in with
  Apple and Google. Because I feel like most users are going to just want to click that and
  then have their thing linked."
- **A pre-generated username:** "when they get to that, like creating their username screen, I
  feel like one good practice is to, when possible, give like a pre-generated thing so they
  don't have to type out something long… we're already going to have like a pre-set username
  that they can just go with and they can change later." One username screen after ANY sign-in,
  pre-filled, one tap to keep; the email form has no username field; changeable in Profile.
  **The suggestion is a gamertag, never a name** (2026-10-14, board `#call-ob-username`: none of
  the three drawn styles): "I want the username to be generated not by putting someone's first
  name and then two digits, but doing it in the style that kind of like Xbox does for their gamer
  tags. So when you first log in, make an account, it gives you like typically some sort of
  adjective or word and then like a animal. So it'll be like helpedhornet151 or something like
  that. Something kind of playful and also unique that way. I mean, if there's a bunch of signups
  and it's all like Bob 11, Bob 12, Bob 13, I feel like that's just kind of that. And also, we
  don't know if users want to keep their name visible. So let's not expose their first names if
  maybe that's something they don't want." So the generator is always {adjective or word}
  {animal}{digits} (e.g. "HelpfulHornet151"), and it never uses a first name or anything else
  from Apple, Google or the email address: a privacy rule as well as a style. The line under the
  field, "You can change it later in Profile.", is approved.
  **Clarified the same day (2026-10-14, W2 auth review) (A):** the rule is never SHOW or USE a name.
  His words: "I meant never show it. Like if someone joins the app, I would rather the username
  not automatically have their actual name in it just in case they don't want that shown. But
  obviously if we're taking in their, they're using Google or Apple or something like that that
  shares their name, then that's fine. It was mainly just changing how the username is
  automatically generated." The decision: the name from Apple / Google is stored (by Supabase, in
  `auth.users.raw_user_meta_data`, `auth.identities.identity_data` and each JWT's `user_metadata`)
  but never read or shown by the app, and the username generator never uses it. No scrub trigger.
  The app requests the email scope only (Apple asks for no name scope at all) and nothing in the
  app reads, copies or logs that metadata.
- **Email links use PKCE one-time codes (B)** (decision, 2026-10-14, W2 auth): the email-confirmation
  link and the password-reset link carry a one-time code (`flowType: 'pkce'`), not session tokens.
  Rationale: a link opened on another device, or intercepted by another app, can't be used, because
  the code only exchanges with the verifier held by the app that started the flow (so no stored
  nonce is needed any more). Opened on another device, the confirmation simply falls back to signing
  in with the password (accepted). "Didn't receive it? Send again" stays, on both Check-your-email
  variants (invite and no invite); it repeats `signUp` for the same address, because Supabase's
  `resend()` sends no code challenge.
- **Google uses native one-tap with the nonce check skipped; Apple keeps its nonce (C)** (decision,
  2026-10-14, W2 auth; "option 1"): Google's sign-in is `@react-native-google-signin`'s native
  one-tap, its ID token passed to `signInWithIdToken` with no nonce, and the Supabase Google
  provider has "Skip nonce checks" ON. Apple sends a SHA-256-hashed nonce and passes the raw value.
  Rationale: Google's sign-in itself stays verified (signature, and audience = our own client IDs);
  the nonce would only add replay protection, which the native Google library can't supply. The
  residual risk: a captured Google ID token could be replayed within its validity window. It is
  bounded to tokens issued to OUR iOS / web client IDs, because the Google provider's Client IDs
  list must hold exactly those two and nothing else.
- **The three cards show only on a cold install** (no invite): "B, cards only for cold
  installs." Skip is remembered forever; link arrivals never see them; "How it works" lives in
  Profile. The card titles stay as approved on 2026-09-29. **The scenes are B, the real
  screens** (2026-10-14, board `#call-ob-cards`): the draft squares with their category lines,
  the Matchup scoreboard with the lead changing, and FINAL with the real scoreboard; not the
  2026-09-29 "VS" and tug-bar scenes.
  - **The last card's button reads "Next" (A)** (2026-12-09, typed in the Orchestrator's
    chat on the board `#call-one-get-started`, relayed to the Planner the same day: "We
    can use the word next"). The Get started screen keeps its heading. This is the "one
    Get started, not two" fix of the onboarding finish-and-feel plan (Part 1).
  - **He rejects the three cards as they look today; they are to be redone**
    (2026-12-09, the Orchestrator's chat, relayed the same day). On seeing the third card
    (FINAL with the real scoreboard, "Best performance by Friday's close wins.") in that
    board's still, his words: "I seriously hope that's not what the onboarding window
    looks like above it. I hope that was just an example of choosing next to get started,
    because what's above it is so bland and so bad and so bleh." The Orchestrator told him
    it is today's real third card, with its animation frozen in the still.
    - This reverses the 2026-10-14 pick of the scenes (B, the real screens) as far as
      their look goes. It joins "Captivating, not bland" (2026-10-12) and, from the same
      day, no stacks of small grey text.
    - What stands: the cards show only on a cold install, Skip is remembered, "How it
      works" lives in Profile.
    - NOT DECIDED: what the three cards become, whether their titles stay, and whether
      the redo is in build 18. The Design Lead draws directions, judged moving and at his
      text size; the Planner brings them to him with the build question as one ask.
      **[SINCE, the same day: decided, see the next point.]**
  - **The three cards become "One line" (B), in build 18** (2026-12-09, typed in the
    Planner's chat on the Design Lead's board `#call-intro-cards`, shown as a video of
    both directions moving side by side and a picture of each card at rest: A · Stage,
    B · One line, or neither). His words: "B, put it in build 18".
    - B: one chart line runs through all three cards. On the first it draws across the
      screen with a stock's ticker at its head; on the second it splits into two lines,
      you and a friend; on the third the two race to Friday's close, a chequered finish
      line, where yours ends higher and gets a "W".
    - Not picked: A · Stage (stock cards dealt like a hand, two heads with "VS" between
      them, a number that rolls up).
    - New mark, shown to him on the board: the "W" badge. "VS" belonged to A and is not
      used.
    - The three titles on the board were today's ("Fantasy football, but with stocks." /
      "Draft real stocks. Face one friend each week." / "Best performance by Friday's
      close wins."), and the last button read "Next". He asked for no change to them.
    - This replaces the 2026-10-14 scenes (B, the real screens). What stands is
      unchanged: cold install only, Skip remembered, "How it works" in Profile.
    - The Design Lead and the Planner recommended B. Build note:
      `docs/plans/2026-11-25-onboarding-finish-and-feel.md`, Part 4.
- **Email confirmation:** "Apple and Google sign-ins are already verified, but if you just do
  email and password, you have to confirm your email. I think that way we can block fake
  addresses. I think it's still good for security's sake." The confirmation link must bring an
  invited friend straight back into the join.
- **Push permission** is asked right after joining or creating a league, with one line of why,
  never during sign-up (recommendation taken).
- **The new onboarding strings** (2026-10-14, approved via the Planner, shown the board frames:
  "fine"), verbatim:
  - **"Not now"**, a text link under the notifications pre-prompt's "Continue". A user who taps it
    is never pre-prompted again; notifications stay reachable in Settings.
  - **Check your email** after an email sign-up: with an invite, "We sent a link to {email}. Tap
    it to finish joining {league}." with "Didn't receive it? Send again"; with no invite, "We sent
    a link to {email}. Tap it to finish creating your account."
    - **"Open Mail" is the card's first button (A)** (2026-12-10, typed in the
      Orchestrator's chat on the Design Lead's board `#call-open-mail`, relayed to the
      Planner the same day. Asked: "Answer with A or B, and yes or no to the words 'Open
      Mail'". His answer: "A").
      - A: "Open Mail" is the first button on the card, with "Didn't receive it? Send
        again" under it. The card's repeated "Back to sign in" button goes; the one at
        the top left stays. On a phone without Mail the button is not shown and the
        screen is as it is today.
      - The words: he gave no separate yes or no. Read as yes (the Orchestrator's
        reading, and the Planner's): A is the variant with that button, and "Open Mail"
        was already approved with the onboarding finish-and-feel plan on 2026-11-25
        ("approved both"). It stays his to strike.
      - In build 18. The button needs an entry in the app's own settings file that only
        a new build can carry, so it cannot follow in an update.
  - **The "Email confirmed" chip** (✓, in the chip's capitals) above "Pick a username" when the
    confirmation link brings you back.
- **The inviter's name** shows on the invite page and the link-arrival preview ("{Roberto}
  invited you to {Stock Scudetto}"); the inviter only, nobody else (recommendation taken;
  amends the 2026-10-11 "no commissioner name" rule for link arrivals only).
- **A shared invite link never joins a signed-in person without a tap** (2026-11-13, from the
  brief security check, item A2). Shown the two side by side (A: tapping the link joins at
  once, the rule the Planner and the Orchestrator set on 2026-10-14 as decision 18 of the
  onboarding plan; B: the link opens straight on that league's preview with a Join button and
  "Not now", and nothing is joined until the tap), Giorgio picked **B**. Reason given to him:
  with A, any link, message or QR code carrying an invite puts a signed-in person in that
  league; B costs one tap and matches the takeover link, which always waits. The link still
  opens directly on the league: no code to type and no "Find league" step (his words,
  2026-11-12: "the invite link is for a specific league. that is an unnecessary step"). This
  covers a person who is already signed in when the link arrives, for the https link and
  the scheme link alike. A signed-out arrival is not changed by this ruling (the invite
  screen, then sign-in, then the join). The preview's words in the mockup were placeholders;
  the screen reuses the shipped Join preview unless he approves new words.
- **Before sign-in the invite shows the league's name and the inviter, nothing else**
  (2026-10-14, board `#call-ob-arrival`: **B**). The no-sign-in preview returns only the name,
  the inviter and why a link can't be used (the Planner's security ruling), so the arrival, in
  the app and on the web page, is "{inviter} invited you to {league}" (no inviter: "You're
  invited to {league}"; while the preview loads, or when it can't be reached: "You're invited to
  a league", the B call's own fallback), then Continue with Apple, Continue with Google, Use
  email. No Managers / Draft / Stakes / Season card before sign-in.
  - **The facts move to "You're in {league}"** (same call: **C1**): a card with Managers, Stakes
    and Season under the draft sentence in the app; the web page, which has no draft sentence,
    adds a Draft row. Not on the pre-draft Home.
  - **When the link can't be used**, the yellow warning panel replaces the buttons, with "Sign in"
    under it (approved via the Planner), verbatim: "{league} is full. Ask whoever invited you if
    they can make room." / "{league} isn't taking new players right now." / "This invite link
    doesn't work anymore. Ask for a new one."
  - **A dead link has no heading** (the Planner, 2026-10-14): that screen is only "This invite
    link doesn't work anymore. Ask for a new one." and "Sign in".
  - **"Ask whoever invited you" belongs to the invite-link flow only** (the Planner, 2026-10-14):
    a "full" refusal after the join, when the friend arrived by link, also reads "{league} is
    full. Ask whoever invited you if they can make room." Everywhere else (a typed code, and so
    on) the shipped "Ask your commissioner if they can make room." stays.
- **No theme choice in onboarding** (System by default, Profile › Appearance), and the game's
  unfamiliar ideas (the week window, dollars decide) are taught in place, one line, once, on
  the first pre-draft Home and in the first draft room, never on a launch card.
  - **The pre-draft Home line:** "Your week runs Monday's open to Friday's close. Best
    performance wins." (the plan's line, with its ending set by "Generic scoring copy" above:
    onboarding says "best performance wins", never "best dollar gain").
  - **The draft-room line** (the Planner, 2026-10-14), verbatim: "Out of time? We pick for you:
    your queue first, then the best stock that fits your league's rules." Shown the first time
    someone enters any draft room, in the same first-time tip above the board; it goes away on
    a tap of its × or on that person's first pick, and never shows again. "First pick" means
    the first pick recorded for them, an auto-pick included (the line explains auto-picks); a
    refused pick does not count (Design Lead, onboarding W4 gate, 2026-10-15).
- **One no-league empty state on every tab** (Home, Matchup, League, Portfolio): Create a
  league / Join with a code (recommendation taken).

- **How onboarding moves: two of four moments picked** (2026-11-25, typed in the Planner's
  chat in answer to the Design Lead's moving board `#call-ob-moments`, which showed four
  moments of the invited path in two versions each: "1b / 2b / i dont get 3 and its purpose
  / what about the progress bar up top? if that gets added to this screen then the sideways
  motion."). The Design Lead recommended A for all four.
  - **1, the arrival: B.** The inviter's mark drops in with a ripple, then the heading,
    then the buttons (about a second). A (the three in order, 0.8 s) was not picked.
  - **2, the username: B.** The letters shuffle and lock from left to right. A (the name
    spins like a reel) was not picked. Either way the roll lasts only as long as the name
    takes to arrive and then settles.
  - **3, taking your seat: not picked.** He asked what it is for.
  - **4, between steps: not picked.** He asked about a progress bar at the top, and said
    that if one is added, the steps should move sideways. There is no progress bar on
    these screens today; the board has the league's name at the top. So this goes back to
    the Design Lead to draw with a bar and a sideways move, beside the version without.
  - **Not answered:** whether "Change" on the username screen rolls another name (the
    board) or opens the field for typing (today, as approved on 2026-10-14).

- **A short walkthrough the first time you open a screen, where the game differs from
  fantasy football** (2026-12-01, typed in the Orchestrator's chat and relayed to the
  Planner the same day; the Planner did not hear it first-hand). His words: "I'm also
  thinking like when our users first open up a screen of the app or they should get like a
  little walkthrough. Like for example, this page about like adding and dropping and things
  like that and some of the nuances that we have. There should be a tiny little kind of
  like walkthrough that they can exit out of, obviously, but that should pop up when
  they're first there so that they can, depending on the app should know what kind of
  league format they're in, and it should kind of give them a walkthrough of how this works
  and how it works within the rules and the confines of their league. And then there should
  be like a little information or help button in the corner so that they can revisit it and
  kind of see that overview. I think that would also be something good to add for our app,
  especially in the areas where we have a bit difference and it deviates a bit from like
  traditional fantasy football."
  - Ruled by his words: it appears on the first visit to a screen; it is small; it can be
    left at any point; it is written for the format of the league the manager is in; and
    a button in the corner of that screen brings it back.
  - Where: "especially in the areas where we … deviate a bit from like traditional fantasy
    football". Which screens, how many steps and every word are not decided.
  - **What it changes.** The onboarding plan of 2026-10-14 put feature tours out of
    scope, and taught the unfamiliar in place, one line, once. This is his own later
    word and it stands over that for the screens it covers. It is also where the
    explaining goes now that the claim composer says less (his ruling of the same day):
    the screen stays short, and the walkthrough is where a manager learns the rule.
  - What it does not change: no heading with a grey explainer under it on the screens
    themselves; the three cards on a cold install; no tour of ordinary controls.
  - **Four screens, and in build 18** (2026-12-01, typed in the Planner's chat. Asked
    two things, whether Stocks, the draft room, Matchup and Portfolio are the right four
    screens, and whether the Stocks walkthrough goes into build 18 (option one) or build
    18 ships without it and all four follow (option two, the Planner's recommendation):
    "yes these go into build 18, option one").
    - The four screens: Stocks (buying and claiming), the draft room, Matchup, Portfolio.
      League and Home get none.
    - Build 18 carries all four. He wrote "these"; asked whether that meant all four or
      only the Stocks one that option one named, he answered, approving the plan in the
      same words: "all four, approved".
  - **Its form: the information popup, opened from an "i" in the top bar** (2026-12-01,
    typed in the Orchestrator's chat on the Design Lead's board `#call-walkthrough-form`
    and relayed to the Planner: "pop up A, info C").
    - **A:** the walkthrough is the information popup the app already has. The taller
      sheet was not picked.
    - **C:** the button that brings it back is an "i" in the top bar, just to the left of
      the manager's mark. The Design Lead recommended another place (D) because an "i" on
      some tabs and not others makes the bar differ between tabs; he picked C.
    - The Planner's reading of what follows, his to overrule: the "i" is on the tabs that
      have a walkthrough (Stocks, Matchup, Portfolio) and not on Home or League. His four
      screens stand, and a button that opened nothing, or walkthroughs made up for Home
      and League to give it something to open, would both go against what he asked for.
      The older rule, "the same bar on every tab", still holds for what it was about: the
      league on the left and the mark on the right are in the same place on every tab,
      whether the "i" is there or not. In the draft room, which has its own bar, the "i"
      sits in the same corner.
  - **The four walkthroughs, approved as drawn** (2026-12-01, typed in the Orchestrator's
    chat on the Design Lead's boards for Stocks, the draft room, Matchup and Portfolio,
    and relayed to the Planner): "Okay, looks on. I like the walkthrough. It looks good.
    Just make sure there's like the. This might just be an issue and like just a one-off
    error at the kind of the last row of them. The first like stocks pop-up window is
    super long. Just make sure that's not a thing."
    - Read as his yes to the four boards as shown: their pages, their pictures, a version
      for each of the three formats where a screen differs, and the "i" in the draft
      room's own bar. One thing to put right: the first Stocks popup must not run long
      (the frame at his text size); the Design Lead checks it.
    - **Reused, already his, word for word:** the format lines from Create league, the
      week line, and the out-of-time line. The two old tips move into the walkthroughs
      and stop showing as lines on the screen.
    - **New lines, on the boards he approved.** He approved how they look and did not
      go through the words one by one, so they were built and went in a copy summary
      for him to strike. That is done: on 2026-12-28 he picked B for the claims line and
      kept the other eight as written (both below). As first built, Stocks, six: "While the market's open, tap + to buy."; "After
      the close, + makes a claim. Claims fill at the next open, in waiver order."; "Not
      enough budget? Drop a stock to free its cash."; "No free slot it fits? Drop a stock
      from one it fits."; "Every slot full? Drop a stock. Its whole sale goes into the new
      one."; "Some slots also take only one category." Portfolio, three: "A sale puts its
      cash back in your budget."; "A sale frees its slot for another stock in that
      range."; "Sell any time the market's open."
    - The two Stocks lines about the market being open and closed depend on what he said
      next about trading hours (Trading, below), and wait for that answer before they
      are treated as final. Final since 2026-12-28: the first is kept as written, the
      second is B.
    - **Stocks page 2 says "While the market's closed" (B)** (2026-12-28, about 11:07 AM
      PT; typed in the Orchestrator's chat on the Design Lead's board `#call-walk-words`,
      `design/lean-last-1212` at `006504d1`, two whole phones side by side in Light and in
      Dark, sent as `walk-words-light.png` and `walk-words-dark.png`; relayed to the
      Planner and checked against that chat's transcript): "B"
      - **B:** "While the market's closed, + makes a claim. Claims fill when it opens, in
        waiver order." It replaces "After the close, + makes a claim. Claims fill at the
        next open, in waiver order." (A, as built, not picked). Both lines were written
        out in the question as well as drawn. The picture does not change.
      - Why it was asked: on the longer hours + still buys for four hours after the stock
        market's afternoon close, so "After the close" reads wrong to a new manager. B is
        right on both sets of hours, which one build has to serve. Neither line was false:
        no walkthrough line names a clock time.
      - The Planner drafted B (`plans/2026-12-28-walkthrough-words-on-the-longer-hours.md`);
        the Design Lead and the Orchestrator recommended it. Measured on the board by the
        Design Lead, drawings and not the app: B breaks between its two sentences, and at
        XXXL and the largest size A leaves "order." alone on its last line where B ends on
        "waiver order."
      - For the build: one string, `NEW_LINES.claim` in
        `apps/mobile/lib/game/walkthroughs.ts`, and the tests that pin it. It goes in the
        app build that is out before the hours switch. Built on the Orchestrator's local
        branch `feat/walkthrough-closed-words` (the string reads as B there; seen by the
        Planner at `42e0a57a`), held until after Tuesday 2026-12-29. Not on main, and in
        no build yet: main still carries A.
        - Since (2026-12-30, about 11 AM Pacific): on main as pull request 822
          (`a69374af`). Read there by the Planner: `NEW_LINES.claim` is B word for word,
          with the curved apostrophe in "market’s". It is in no build yet; it reaches
          phones with build 19 (the Orchestrator's account).
      - Not decided by this pick: the other eight new lines, asked next (below).
    - **The other eight lines stay as written** (2026-12-28, about 12:34 PM PT; typed in
      the Orchestrator's chat on `walk-words-lines.png`, one tall picture from the Design
      Lead's board, lines 1 to 8 each above its own card; relayed to the Planner and
      checked against that chat's transcript): "yes, keep all ten as they are." Lines 9
      and 10 of that picture are the two "Last trade" forms (Trading). The eight are
      written out, with their numbers, under Direction. No build follows: these are the
      strings on main.
    - **The claim picture has no numbers** (the same day, typed in the Orchestrator's
      chat on the Stocks walkthrough's second page and relayed: "remove numbers"). The
      picture numbered the claims 1 and 2 in the order they fill. The numbers are gone;
      each row leads with the claim's plus. The page's line already says they fill in
      waiver order, so the picture adds nothing the line lacks and is not read by
      VoiceOver. No new words.
    - **The picture under "Sell any time the market's open." is a sell line (B)**
      (2026-12-05; typed in the Planner's chat on the Design Lead's board
      `#call-walkthrough-sell`, two whole phones side by side: "B"). The board he
      approved on 12-01 drew a buy there, a row with a "+", and the build followed it;
      the worker flagged that the picture contradicts the words. B: the same row with
      the red "−", the mark that already means sell on the walkthrough pages that show
      one. Nothing else on the page changes. A (as built, the "+") was not picked. The
      Design Lead and the Planner recommended B. No new words.
    - **A tap on the "i" opens it on your own turn too** (2026-12-05; the Planner's
      reading, his to overrule; asked by the review of the build). What waits for a
      moment that is not the manager's turn is the walkthrough opening by itself. The
      "i" is the manager's own tap: it opens at any time, and one tap closes it. The
      board he approved shows the "i" in the draft room's bar on his turn. The plan's
      "Done means" line 5 said "never opens on the manager's own turn" and now says
      "never opens by itself".
    - **The claim picture's fill time comes from the app** (2026-12-05; the Planner's
      ruling from his two of the same day, claims fill when trading first opens and
      times in the phone's own zone). The picture's typed "fills Mon 9:30 AM ET" becomes
      the same next-open label the app's other lines use, before build 18 is submitted.
      No new words. Listed in the hours plan, workstream 4.
    - **On the longer hours the week picture starts with Sunday evening (B)** (2026-12-08;
      typed in the Planner's chat on the Design Lead's board `#call-week-picture`, two
      whole phones side by side: "B since it opens on sunday"). The first page of the
      Matchup walkthrough says "Your week runs Sun 6:00 PM to Fri 5:00 PM PT." (his A of
      12-05) over the week picture approved on 12-01, five pieces, Monday to Friday. B: a
      shorter "Sun" piece before Monday, so the picture starts on the day the words say.
      A (the picture as it is, Monday to Friday) was not picked. The Design Lead and the
      Planner recommended B. One new label in the picture, approved with the pick: "Sun".
      No new sentence.
      - For the build: the "Sun" piece shows when the first day printed in the line is
        Sunday, in the phone's own zone. It follows the times the server gives; it is not
        tied to a typed schedule. On today's hours the picture is Monday to Friday, as it
        is now.
      - Told to him with the question: on a phone in London the same line reads "Mon
        2:00 AM to Sat 1:00 AM GMT", so there the week starts on Monday and the picture
        looks the same in A and in B, and ends a day before the words do. This pick
        covers only the Sunday start. The Saturday end is its own question, asked next.
    - **Where the week ends on Saturday, the picture ends with early Saturday (B)**
      (2026-12-08; typed in the Planner's chat on the Design Lead's board
      `#call-week-picture-end`, two whole phones side by side, a London phone on the
      longer hours: "so then if you are in london (even though for now its US only), then
      it would be mon to sat. it just needs to reflect the week window"). On that phone
      the line reads "Your week runs Mon 2:00 AM to Sat 1:00 AM GMT." B: a shorter "Sat"
      piece after Friday. A (the picture ends on Friday) was not picked. The Design Lead
      and the Planner recommended B. One new label, approved with the pick: "Sat".
      - How he came to it: he first wrote "im confused, i thought the week was sunday
        afternoon to friday afternoon. please be clear about the new trading hours and
        window", and was shown the one week on three clocks: it opens Sunday 9:00 PM
        Eastern (6:00 PM Pacific, Monday 2:00 AM London) and closes Friday 8:00 PM Eastern
        (5:00 PM Pacific, Saturday 1:00 AM London). The week is the same; only the day a
        phone prints differs, because times follow the phone's zone.
      - **His rule, in his words: "it just needs to reflect the week window".** The
        picture shows the days the week line prints on that phone.
      - For the build: "Sun" shows when the first day printed is Sunday, "Sat" when the
        last day printed is Saturday, both in the phone's own zone, from the times the
        server gives. On the longer hours the two never show together.
      - His aside, a fact for planning: the app is for the United States only for now.
    - **The rule is general: the picture follows the phone's local time** (2026-12-08,
      minutes later, typed in the Planner's chat after the two picks were read back to
      him: "if im in a place where it would mon to sat then it shows that, if im in a
      place where the timezone amkes it sun to friday then that. it needs to be dynamic
      to reflect the correct time depending on where you are in that local time"). So
      the two picks above are two cases of one rule, not two exceptions: the picture
      shows the days the week window covers in the phone's own zone, worked out from the
      times the server gives, never typed.
    - **A week that starts on Tuesday** (the Design Lead's call under his rule,
      2026-12-08; told to him in the Planner's chat in words, with no drawing, so he
      could object: "thats fine"). It
      is not only a far-east case: on today's hours a league in the United States prints
      "Tue 6:30 AM to Fri 1:00 PM PT" in a week whose Monday is a market holiday, so
      build 18 can show it. How it looks: one column for each day from the first day
      printed to the last, weekdays full width, Saturday and Sunday shorter. That week
      shows Tuesday to Friday, four columns, with no new shape and no new label. The
      Design Lead checks a still of it at the gate.
  - **The walkthrough card is one size on every page, roughly square, in the middle of the
    screen** (2026-12-10, 14:56 London, typed in the Orchestrator's chat on his first build
    18 recording, relayed to the Planner and checked against that chat's transcript): "one
    glaring thing is the intro cards look weird when you swipe and the size changes. we
    should have it be one consistent square pop up and not shift ssizes. i want the cards to
    be more square and take up the middle third of the screen"
    - What he was looking at (the Orchestrator's reading of the recording's frames): by
      "intro cards" he means the first-visit walkthrough pop-ups (Stocks, Matchup,
      Portfolio), not the three onboarding cards. The card's height changed with each swipe
      (on Matchup, page 1 is short and page 2 much taller; Stocks grew over its four pages;
      Portfolio changed too), and each card sat near the top of the screen.
    - The rule: a walkthrough's card is the same size on every page and does not change as
      he swipes; it is roughly square; it sits in the middle of the screen and takes about
      the middle third of it. This replaces the sizing built in #667, where the card fitted
      each page's content.
    - The Planner's readings, his to overrule. (1) The draft walkthrough takes the same
      card: it is the fourth of the same set, approved together, though he had not opened
      it in that recording. (2) A page whose words and picture do not fit the card at a
      large text size scrolls inside it; the card never grows. No earlier rule sets a size
      for these pop-ups. The rule of 2026-11-12 still holds inside the card: no hard line
      slices the content as it scrolls under the title and the ×.
    - **Every page fills the card about evenly; neither way of sizing it was picked**
      (2026-12-10, typed in the Orchestrator's chat on the Design Lead's board
      `#call-walkthrough-size`, relayed to the Planner and checked against that chat's
      transcript): "there shouldnt be weird white space. we need to design and fit these
      cards so all of take up roughly the same amount of space on the card. the second card
      is basically all white space, cant happen"
      - The board showed two ways to size the one card. A: a third of the screen's height,
        with long pages scrolling. B: full width and as tall as the tallest page, with short
        pages mostly white. He took neither.
      - The rule: the one fixed, more square card stands, and each page's words and picture
        are designed to fit it, so every page takes up about the same share of the card. No
        page is mostly empty. (The Orchestrator's reading, which the Planner shares: at the
        ordinary text size no page scrolls either.)
      - Still the Planner's reading from above: at a large text size a page that cannot fit
        scrolls inside the card.
      - If fitting a page means cutting or changing words, that is new copy and goes to him
        to approve. The Design Lead's next board is `#call-walkthrough-fill`.
    - **The redrawn pages, approved; Matchup's two small headings go** (2026-12-10, typed in
      the Orchestrator's chat on the Design Lead's board `#call-walkthrough-fill`, at
      `design/board-fixes-1209` @ `7275efc2`; relayed to the Planner and checked against
      that chat's transcript). Asked "Yes or no to the whole board, and is it OK to drop the
      two small headings on Matchup page 2 ('WEEK 3' and 'AFTER THE REGULAR SEASON')?", he
      answered: "yes, ok to drop the headings"
      - Before that yes, on the board's first drawing, he had said: "almost good, i dont
        get why the matchup card is the bars like that. dooesnt make sense to me". The
        Design Lead redrew that one picture and showed the board again; the yes is to the
        redrawn board.
      - **The card:** a square, 370 by 370 pt on his phone (the screen's width less 16 pt
        each side, and as tall as it is wide), in the middle of the screen, the same on
        every page of all four walkthroughs.
      - **Every page fills it:** the picture takes the room the words leave, down to the
        dots. Nothing scrolls at the ordinary text size. At the largest size the words
        grow and the card does not: the content scrolls inside it.
      - **Matchup page 1 is the week as a race, not day bars:** two lines start at
        Monday's open and run to a chequered line at Friday's close; yours finishes higher
        and carries the "W", as on the intro cards. No new words.
      - **Matchup page 2 is drawn tighter:** the score in one box and the bracket in one
        row. Its two small headings, "WEEK 3" and "AFTER THE REGULAR SEASON", are cut, by
        his word.
      - **The other pictures, as listed on the board:** Stocks page 1 three stocks with "+"
        (was one); page 2 three claims (was two); page 3 the stock dropped, an arrow, the
        one it pays for; page 4 as before with taller bars. Portfolio page 1 the sale, an
        arrow, the slot keeping its cash; page 2 three stocks with "−" (was one). Draft
        page 1 as Stocks page 4; page 2 a bigger clock and three in the queue (was two).
      - **Words:** every approved line is unchanged. Only pictures changed.
      - **What this replaces:** the day-by-day week picture on Matchup page 1 (approved
        2026-12-01), and with it the two rulings above about that picture: the shorter
        "Sun" piece on the longer hours (2026-12-08, B) and the four columns of a week
        that starts on Tuesday. The line over the picture, "Your week runs …", is
        untouched and still prints the week's real first and last times.
      - The Planner's note, for the Design Lead: the board says the two lines run from
        Monday's open to Friday's close. If the built picture names a day, the first day
        named must be the one the line above it names (his reason on 2026-12-08: "B since
        it opens on sunday"); a picture that names no day has nothing to get wrong.
      - Not on this board: the "i" pop-ups beside a choice (below).
    - **The "i" pop-ups beside a choice take the same card** (2026-12-10, typed in the
      Planner's chat). His words above covered only the walkthroughs, so he was asked:
      "should the "i" pop-ups beside a choice in Create league and League settings take the
      same fixed square card, yes or no?" His answer: "yes". (The Planner had recommended
      yes: they are the same pop-up, and each has two pages, a line and then a picture, so
      they changed size on a swipe in the same way.)
      - So the rule above holds for every use of the information pop-up: the four
        walkthroughs, and the "i" beside a league type, a stake mode, Draft order, Playoff
        teams and the non-draftable setting, in Create league and in League settings. One
        card size on every page, more square, mid-screen, each page filling it about
        evenly.
      - Their pages have not been on a board in the new card. If fitting one means
        changing its words or its picture, that goes to him first; the lines he approved
        on 2026-11-11 stand until then.
    - The Design Lead gates the build from stills at his text size and from a recording of
      the swipe.
  - Not built. The plan: [`plans/2026-12-01-first-visit-walkthroughs.md`](plans/2026-12-01-first-visit-walkthroughs.md).

- **Onboarding ends on something the new manager keeps (B)** (2026-11-25, typed in the
  Planner's chat in answer to a drawing of two options: "B"). It came from his review of a
  screen recording of another app's onboarding (Pure: Poker & Mahjong; the recording is kept
  with the references, not in the repo), of which he said: "i didnt love some of the friction
  but the experience felt cool. Good transitions and good use of animations as well (eg the
  treasure reward at the end). Would love to plan how we could make the onboarding feel more
  modern and cool too".
  - **B, a keepsake:** on "You're in {league}" a crest is revealed for the new manager. It
    is theirs, and it shows beside their name where a manager is shown (the drawing named
    standings and matchups). A (today's screen and words with a richer arrival of the tick,
    nothing new to keep) was not picked. The Planner's recommendation was A now and B as
    its own plan afterwards; he picked B.
  - The drawing used today's approved words and no new ones. Its shield was a placeholder,
    marked as such: what a crest looks like is not decided.
  - **Not asked, and not decided by this pick:** how a crest is made or chosen; whether it
    can be changed; whether crests differ in rarity or can be collected, bought or earned
    (the other app had rarity tiers and a shop; nothing of that was shown to him as ours).
  - What it reaches, read in the code the same day: a manager's mark today is two initials,
    drawn by one shared component in about twenty places. No picture can be set and nothing
    is stored for one. So the crest is a new thing to design, store and show, and it is
    covered by the rule that members of a shared league see each other's name and avatar
    and nothing else, and by the rule that deleting an account scrubs the avatar.
  - Not built. The plan is the Planner's to write and his to approve.
  - **Crests are a collection you earn (B)** (2026-11-25, the same chat, a second drawing:
    "B"). B: a manager gets one crest on joining and unlocks more by playing; each unlock
    is its own reveal; nothing is bought; the manager wears one of the crests they hold. A
    (one crest made for you, the way the username is, swappable in Profile, nothing to
    collect) was not picked. The Planner's recommendation was A built so that B could
    follow; he picked B.
    - The drawing had no words in it. Its note gave "winning a week or a league" as
      examples of what could unlock a crest. They are examples, not rulings.
    - **Not asked, and not decided by this pick:** which crests exist and how many; what
      earns each one; whether they come in tiers; where a manager sees their collection;
      whether other managers can see it; the words for any of it.
    - Ruled out by the drawing's own terms: buying a crest, with money or with anything
      else.
  - **The shape of crests** (2026-11-25, the same chat; shown one drawing of a collection
    and six points, he typed: "its fine, write the crests plan"). The six points, as put
    to him:
    1. The first crest is a surprise: on joining a first league, one crest from a starter
       set is revealed, and friends in the same league get different ones.
    2. A short list of earned crests, about eight to start, each tied to something fantasy
       apps already celebrate (a first draft, a first weekly win, the best week in the
       league, making the playoffs, winning the league).
    3. Every crest is visible from the first day: locked ones in grey with what earns
       them. Nothing hidden, nothing impossible to get.
    4. Each unlock gets its own reveal, the next time the app is opened after it is earned.
    5. A manager wears one, and that is all anyone else sees; the collection is private.
    6. Nothing to lose and nothing to buy: no streak that can break, no tiers, no chance
       after the first crest.
    - Left out on purpose, and told to him: tiers (bronze, silver, gold); and a champion's
      mark that cannot be taken off, as two other fantasy apps have, which is a later
      question.
    - **Not approved by this:** the eight items in the drawing and the words under them
      ("Joined", "First draft", "First week won", "Three wins in a row", "Best week in the
      league", "Made the playoffs", "Finished a season", "League champion") were marked as
      placeholders. What a crest looks like, the list, and every word are still his to
      approve, on the Design Lead's boards.
    - The plan: [`plans/2026-11-25-crests.md`](plans/2026-11-25-crests.md).
  - **A crest is a shield (A)** (2026-11-25, typed in the Planner's chat in answer to the
    Design Lead's board `#call-crest-look`: "i like A the most"). A, Shield: one outline
    for everyone, a split field in the crest's colours, a symbol on top. B (Roundel: today's
    round disc as a club badge) and C (Patch: each starter with its own outline) were not
    picked. The Design Lead and the Planner both recommended C.
    - Why C was recommended, kept here because the pick does not make it go away: with no
      red or no green, four of the board's ten colours (rust, gold, crimson, orange) turn
      a similar olive-yellow, and in A two such crests are told apart only by the split of
      the field and the symbol. He was told this before he picked.
    - So the full set is drawn as shields, and it is the Design Lead's job to make two
      shields differ by more than colour: the way the field is split, the symbol, light
      against dark. The colour-blind check on the board is run again on the full set.
    - Unchanged by the pick, as the board drew them: your own mark keeps today's blue ring,
      and no crest uses that blue. No new words were on the board.
    - The board's six samples per direction were rough. The set is drawn in full only now.
  - **Three more crest boards, answered together** (2026-11-25, typed in the Planner's chat,
    naming each board by its title: "crest reveal 1 / your crests in Profile, and their
    words 2 / crests where no name is beside them B with names").
    - **The reveal: 1, the tick turns over** (`#call-crest-reveal`). Today's tick pops in,
      turns like a coin, and its back is the crest, which lands with a small bounce and a
      ring of its colour (1.4 s). 2 (the crest rises in light, 1.8 s) was not picked. The
      board asked for "1 or 2, and sound or no sound"; he named only the number, and the
      board says 1 needs no sound, so there is none unless he asks for one. One tap on the
      phone as it lands. No new words.
    - **The collection: its own screen** (`#call-crest-collection`). He typed "2". The
      board's two options are lettered A and B, in sections numbered 1 and 2, so "2" is
      read as section 2, which is B: a "Crests" row on Profile that opens its own screen,
      the worn crest large at the top. A (the collection on Profile itself, the Design
      Lead's recommendation) was not picked. The Planner told him this reading the same
      day so that he could correct it, and he confirmed it: "let me clear that up, B crest
      row and A crest reveal". ("A crest reveal" is read as the first of the reveal's two
      versions, which the board numbers 1, the same answer as his "crest reveal 1".)
    - **The words on that board are NOT approved yet.** The board asked for "A or B, and
      yes to the words (or the ones to change)". He gave the option only. There are some
      thirty new words (the collection's name, the count, "Wearing", seven earned names
      with their lines, twelve starter names, three VoiceOver phrasings), too many to
      treat as approved by a pick. Asked again.
    - **Where a mark has no name beside it: B, with names** (`#call-crest-nameless`). On
      the pre-draft Home's Members row each crest has the manager's first name under it,
      yours first and in your colour. A (crests alone, as the initials are today) was not
      picked. No new words. Unchanged by the pick, as the board ruled: your own mark at
      the top right of every tab becomes your crest; the example people in the
      draft-order picture keep initials; and the invite and takeover screens keep today's
      mark, because a crest is shown only to people who share a league.

- **The crest list, in five kinds** (2026-11-25, the Planner's chat). He opened it up:
  "Lets brainstorm these a bit. Some should be end of season award types, some should be in
  season, etc. Im thinking theres the standard one you get for making an account. Everyone
  gets it but then we need to iterate and build". Shown five kinds with a pool of ideas
  under each, he answered: "1 and 2 good. 3 i want some changes. no three weeks in a row or
  closet matchup win. add one about having the worst performance of the week. for 4, remove
  best single week. 5. add one for a if you've drafted or picked up every mag7 stock we
  also need to think of what icons will go with the crests for each one. each crrest
  should have a unique icon".
  - **1, standard:** one crest that everybody has, for making an account.
  - **2, firsts:** a first draft finished; a first week won; a first claim won; starting
    your own league; a friend joining from your invite.
  - **3, in season:** the best week in the league; winning by the biggest margin of the
    week; beating the manager who was in first place; and, added by him, the worst
    performance of the week. Taken out by him: three wins in a row, and winning the
    closest matchup.
  - **4, end of season:** champion; runner-up; made the playoffs; top seed (the best
    regular-season record); top scorer (the biggest total gain of the season); an
    unbeaten regular season; last place. Taken out by him: the best single week of the
    season.
  - **5, across seasons:** back-to-back champion; three seasons played; a title in two
    different leagues; and, added by him, having drafted or picked up every one of the
    "Mag 7" stocks.
  - **Every crest has its own icon**, and no two share one.
    - **One exception since 2026-12-25:** the standard crest's two colourings, White and
      Navy, carry the same three bars ("The standard crest comes in White and in Navy",
      below). Every other crest still has an icon of its own.
    - Two icons are his own (2026-11-25, the same chat, on the Planner's list of icon
      ideas): "beat manager in first place should be a dog bc underdog" and "back2back
      champ should be a repeat or replay symbol". So: a dog for beating the manager in
      first place, and a repeat symbol for the back-to-back champion.
    - **The worst week is a bear, drawn whole** (the same chat). The Planner had offered a
      bear, then swapped it for an anchor when the Design Lead warned that a bear's head
      and a dog's head could look alike at the smallest size. He asked "the worst week is a
      bear no?", and then: "dont do a bear head, do a small full bear like the one of the
      CA flag". So: a bear for the worst performance of the week, as a small whole bear
      walking in profile, not a head. The California flag is the reference for the pose;
      the drawing is our own. A bull for the best week was the Planner's idea beside it
      and he did not object; it is not his pick.
    - **A second reference, not yet a pick.** A moment later he sent a picture of a
      cartoon bear's face, friendly and smiling, with the words "or a bear like this". So
      there are two references for the bear: the whole bear in profile, and a friendly
      face. The Design Lead draws both, large and at the smallest size and beside the
      dog, and he picks by looking. The picture is someone else's drawing (it reads as a
      mascot), so it is a reference for the character only, kept with the references
      outside the repo, and nothing of it is copied.
    - **The bear is the friendly face (B)** (2026-11-26, typed in the Planner's chat in
      answer to the Design Lead's board `#call-crest-bear`, which drew both bears as our
      own beside the dog, large and at the smallest size, in Light, Dark and grey: "B").
      A (the whole bear walking in profile) was not picked. The board found that both
      bears can be told from the dog at the smallest size, by the ears; that the face
      keeps its smile at that size on a phone; and that the walking bear reads as a bear
      only on a second look. The Design Lead and the Planner recommended B.
  - **Shields are coloured by kind, and tapping a crest says what it is** (2026-11-30,
    typed in the Planner's chat on the Design Lead's board of the full set,
    `#call-crest-set`: "color by kind. Also, in the like crest screen thing that we do, you
    should be able to like click on it and see the name of the crest and then like why you
    got it also. So there should be some sort of information for the user to know what
    these crests mean.").
    - **Colour by kind.** The board drew all 21 on one dark-blue shield, so that the icon's
      shape alone tells two crests apart. He was asked: one colour for all, or a colour
      for each of the kinds. A shield's colour now says which kind a crest is (a first,
      in season, end of season, across seasons; the standard one apart). The icon still
      does the telling apart, so nothing depends on seeing the colour.
    - **Tapping a crest shows its name and why you have it.** On the Crests screen, a tap
      on a crest opens what it is: its name, and for one you hold, why you got it; for one
      you do not, what earns it. This changes the board he picked on 2026-11-25, where a
      tap on a held crest wore it at once: wearing a crest is now a step inside what the
      tap opens. How it looks is the Design Lead's to draw and his to pick.
    - The Planner's reading of "why you got it": more than the general rule where the
      record has it, such as the league and the week or season it was earned in. So the
      server keeps that with each crest a manager holds.
    - **Not answered:** whether the icons themselves are approved. The board named three
      weaker ones (the seven-point star, the globe, the dog's face). Answered on
      2026-12-03, below.
  - **The icons are approved, and the standard crest takes the logo's colours**
    (2026-12-03; typed in the Planner's chat on three stills of the set coloured by kind:
    all 21, the across-seasons row enlarged, and all 21 at the smallest size a phone draws
    them: "the standard crest should be in our logo colors, our brand logo. approve the
    rest").
    - **Approved as drawn:** the icons of the 20 earned crests. That includes the
      seven-point star (every Mag 7 stock) and the globe (a title in two leagues), which
      the Planner had recommended redrawing; he did not take that up.
    - **The standard crest is in the colours of the brand logo,** in place of the neutral
      grey shield the board drew. The Planner's reading: its icon stays the app's three
      bars, which is the logo, and it is the colours that change. The Design Lead draws it
      and he confirms it by looking.
    - A fact for that drawing, not a ruling: the logo exists in two colourings today. The
      app icon is three green-to-teal bars on white (`apps/mobile/assets/images/icon.png`);
      the mark drawn inside the app is two grey bars with the tallest in the accent colour
      (`components/sp/BrandMark.tsx`). The green is close to the teal of the "firsts" kind.
      Which of the two he means is for him to say on the drawing.
    - **The logo's colours are the app icon's (A)** (the same day, the same chat; typed
      in answer to the Design Lead's board `#call-crest-standard`, which drew the standard
      crest both ways beside one crest of every other kind, in Light, Dark and grey: "A").
      A: the three bars in the app icon's green to teal on a white shield, with no gold
      rim. B (the in-app mark: two grey bars and the tallest in the accent colour, on the
      surface colour) was not picked. The board found that B's accent bar in Light is
      nearly the shade of the blue that means "you", and that in grey A still stands apart
      as the only white shield. The Design Lead and the Planner recommended A.
      - Told to him with the options, and not objected to: on white the shortest green
        bar is a little faint (2.6 to 1), and the Planner would let the Design Lead
        darken it a touch. He was shown A as drawn, so a darker green is shown to him
        before it stands.
      - **2026-12-25: the logo's colours are changing, so this is open again.** He picked
        the logo in the app's colours ("i like A, the current design with the new colors",
        under Direction), which drops the green. He had not yet seen the standard crest in
        those colours. Settled the same day, next.
    - **The standard crest comes in White and in Navy, and the player picks** (2026-12-25,
      about 1:30 PM PT; typed in the Orchestrator's chat on the Design Lead's board
      `#call-crest-bars`, on `design/stockade-brand-1224`, added at `f753e37a`; relayed to the
      Planner and checked against that chat's transcript). Asked "Which one do you want:
      White, Navy, or keep the green?", he typed: "I think both should be offered. White or
      navy"
      - **White, as drawn:** today's white shield, with two grey bars (`#505B72`) and a teal
        tallest bar (`#00708E`). **Navy, as drawn:** a navy shield (`#060A1F`) with two
        grey-blue bars (`#98A8C5`), a cyan tallest bar (`#35EEFF`) and a grey-blue edge
        (`#58698C`). The bars keep their shape and their place in the shield.
      - The Orchestrator's reading, and the Planner's: a player chooses between the two,
        neither is earned, and the green crest goes, since he named only these two. This
        replaces "The logo's colours are the app icon's (A)" above.
      - Told to him with the options: the Design Lead and the Orchestrator recommended White,
        because in Dark the Navy shield nearly disappears into the page, leaving its edge and
        its bars.
      - **Not ruled. The Orchestrator's default,** told to him in the same chat right after
        his answer ("Tell me if you'd rather start people on Navy."); he has not answered it:
        everyone starts on White, people wearing the green crest now are on White, and Navy
        sits beside White under Standard on the Crests screen.
      - **The Planner's readings, his to overrule:** the two are one crest in two colourings.
        So both are named Rookie with the same line, the collection still counts 20 (21 with
        Recruiter), and changing between them plays no reveal.
      - **Both carry the same three bars.** That is an exception to his 2026-11-25 rule,
        "each crrest should have a unique icon" ("Every crest has its own icon", above), and
        it follows from his answer: two crests are offered and the bars are the logo's. It
        was not put to him as an exception when he answered. The Planner's reading keeps the
        rule whole for every other crest: White and Navy are the one standard crest ("one
        crest that everybody has", the same day) drawn two ways, so they are told apart by
        the shield, not by the icon.
      - With the whole screen grey the two differ by light against dark: one shield is white
        and the other near black (19.6 to 1). Each blends into one theme's page, White in
        Light as today and Navy in Dark, and is held there by its edge and its bars.
      - A look and a rule when he gave it. The screen, the edge and the go to build came
        later the same day, next. Plan, with how the crest is stored and what an older app
        shows:
        [`plans/2026-12-25-standard-crest-white-and-navy.md`](plans/2026-12-25-standard-crest-white-and-navy.md).
      - **The Crests screen with both is approved** (the same day, about 3:10 PM PT; typed
        in the Orchestrator's chat on the Design Lead's board `#call-crest-both`, on
        `design/lean-last-1212`, added at `1e5fea15`; sent to him as pictures, Light and
        Dark, each in three steps: wearing White, tapping Navy, wearing Navy; relayed to the
        Planner and checked against that chat's transcript). Asked "Does the screen look
        right to you, or would you change anything?", he typed: "Looks good"
        - Approved as drawn: both crests sit under Standard, and one is worn like any other
          crest, by tapping it and then Wear.
        - Shown with the approval, and not objected to: "Everyone starts on White." It was
          in the Orchestrator's message with the board, two before his answer. His words do
          not name it, so it is not separately ruled.
        - Not shown to him: the grey frames. What VoiceOver says, "Rookie, White" and
          "Rookie, Navy", was new spoken words and is **approved 2026-12-28** in the copy
          summary (Direction).
      - **Navy's edge is brighter in Dark** (a minute later, the same chat, on the board
        `#call-crest-edge`; sent as two pictures in Dark, a close-up and Home, the crest as
        he had seen it beside one with a brighter edge). Asked "Which one do you want:
        brighter, or as it was?", he typed: "Brighter esge" (as typed; "edge").
        - So Navy's edge is `#98A8C5` in Dark and stays `#58698C` in Light. Nothing else
          about either crest changes with the theme.
        - Told to him with the pictures: the Design Lead and the Orchestrator recommended
          the brighter one, because the shield is easier to see when it is small.
      - **Go to build** (the same minute, the same chat; read by the Planner in that chat's
        transcript). Asked "Do you want me to start building the White and Navy crests
        now?", he typed: "Yes"
        - Told to him with the question: it comes in two steps, a small database update for
          him to push, then the app change in the next TestFlight build.
    - ~~Still his to decide: whether "a friend joined" stays as it is.~~ **Settled
      2026-12-03**, by three rulings below: it stays, earned through a personal invite
      ("A"); it is named Recruiter ("yes to all"); and its two lines are approved
      ("approved, yes to both lines"). It joins the other 20 when personal invites are
      built ("other 20 now and we work on the invite system in conjuction").
  - **Every crest's symbol sits fully inside the shield's border** (2026-12-11, on Profile
    › Crests in build 18, typed in the Orchestrator's chat; relayed to the Planner and
    checked against that chat's transcript): "top scorer badge has the mountaing overlapping
    the crest. all symbols need to be properly inside of the borders of the crest"
    - The rule, for all crests: no part of a crest's symbol touches or crosses the shield's
      border, at any size the app draws it.
    - The fault he saw: Top Scorer's mountain runs over the border.
    - The icons were approved as drawn on 2026-12-03. This does not reopen which symbol a
      crest has; it is about where the symbol sits.
    - **The distance, and the six that move** (the same day, typed in the Orchestrator's
      chat on the Design Lead's board `#call-crest-inset`, on `design/number-gap-1211`,
      added at `7256100e`, and relayed to the Planner). Asked "yes or no to keeping every
      symbol a set distance inside the border, with the six that are too close drawn
      slightly smaller and lifted?", he answered: "yes"
      - **The distance:** a symbol's ink stays at least 1.5 units inside the shield's
        border, on the 24-unit grid the crests are drawn on, at every size (the standard
        crest: inside its outline). That is 1.25 pt on the smallest crest the app draws
        (20 pt) and 6.5 pt on the largest (104 pt).
      - **Six move, and keep their drawings:** each is drawn slightly smaller and a little
        higher. Top Scorer crossed the border; Draft Day touched it; Wooden Spoon, Veteran,
        First Win and Playoff Bound were too close. All six sat low in the shield, where it
        narrows.
      - **The other 15 are unchanged.** The fault was in the drawings' placement, not in
        the build.
  - **A tapped crest opens as a sheet from the bottom (A), and its button says "Wear"**
    (2026-12-03; typed in the Planner's chat on one picture from the Design Lead's board
    `#call-crest-info`, three whole phones: the Crests screen, A and B: "A", and on the
    next line, "should say wear").
    - **A, picked:** the crest's info slides up as a sheet over the dimmed Crests screen:
      the crest large, its kind, its name, why the manager got it and when, and the button.
      It closes with the x, a swipe down or a tap above it, at once, as every sheet does. B
      (the tapped tile grows into a card in the middle of the screen) was not picked. The
      Design Lead and the Planner recommended A.
    - **"Wear" is the button's word,** on a crest the manager holds and is not wearing.
      The Planner's reading of "should say wear": a yes to the word as drawn. On the board
      the worn crest's sheet says "Wearing" in place of the button, and a locked crest has
      no button; he was not asked about those apart and did not speak to them.
    - **Asked in the same message and not answered then:** the quieter Crests screen
      (crests only, by kind, with no name or line under each), and the four headings
      "Firsts", "In season", "End of season", "Across seasons".
    - **Both approved** (the same day, the same chat; asked "yes or no to each", he typed:
      "Yes to both"). The Crests screen shows crests only, grouped by kind, held ones in
      colour and locked ones in grey, the worn one large at the top; a crest's name and
      its line are in the sheet, one tap away. The four headings are the kinds' words on
      that screen. Not asked: a heading for the standard crest's row, which the board
      draws as "Standard".
    - The names and lines in the picture were placeholders in ‹ ›; none is approved.
  - **The 21 names** (2026-12-03; typed in the Planner's chat on a table of the Planner's
    proposals, one pick and one other idea for each crest: "yes to all"). The names, as
    written:
    - Standard: **Rookie** (making an account).
    - Firsts: **Draft Day** (a first draft finished); **First Win** (a first week won);
      **Off the Wire** (a first claim won); **Founder** (starting your own league);
      **Recruiter** (a friend joining from your invite).
    - In season: **Bull Run** (the best week in the league); **Blowout** (the biggest
      margin of the week); **Underdog** (beating the manager in first place); **Bear
      Week** (the worst week in the league).
    - End of season: **Champion** (winning the league); **Runner-Up** (losing the final);
      **Playoff Bound** (making the playoffs); **Top Seed** (the best regular-season
      record); **Top Scorer** (the biggest total gain of the season); **Unbeaten** (no
      loss in the regular season); **Wooden Spoon** (finishing last).
    - Across seasons: **Back to Back** (winning the same league twice running);
      **Veteran** (finishing three seasons); **Globetrotter** (a title in two different
      leagues); **Mag 7** (holding every Mag 7 stock).
    - Told to him with the table: "Founder" and not "Commissioner", because the
      commissioner's role can be handed on; "Unbeaten" and not "Perfect Season", because
      the rule is no loss and a tie is not a loss; Underdog, Bull Run, Bear Week, Wooden
      Spoon and Globetrotter each match the approved icon.
    - Not picked (the other idea beside each): Member, First Pick, On the Board, First
      Claim, Commissioner, Plus One, Week's Best, Landslide, Giant Killer, Rough Week,
      Title, Finalist, Clinched, First Seed, Peak, Perfect Season, Last Place, Repeat,
      Three Seasons, Double Crown, Magnificent Seven.
    - **Not written yet, and his to approve:** the line under each name (why a manager got
      it, and for a locked crest what earns it).
    - **A crest's line is the same for everyone** (the same day, the same chat). The
      Planner proposed lines with a manager's own league, week, season and stock filled
      in, shown with an example. His words: "for these lines, can you please put what
      will be said? i dont want examples, it should be the same for everyone." So a
      crest's line is fixed words with nothing filled in. This overtakes the Planner's
      reading of 2026-11-30 above ("more than the general rule where the record has it,
      such as the league and the week or season it was earned in"). The date a crest was
      earned, drawn on its own under the line, was not spoken to.
    - **The lines, approved** (the same day, the same chat; on a table of fixed lines,
      one for a crest the manager holds and one for a locked crest: "yes to all"). As
      written, held first, then locked:
      - Rookie: "You made your account." (Never locked: everyone has it.)
      - Draft Day: "You finished your first draft." / "Finish a draft."
      - First Win: "You won your first week." / "Win a week."
      - Off the Wire: "You won your first claim." / "Win a claim."
      - Founder: "You started a league." / "Start a league."
      - Bull Run: "You had the best week in your league." / "Have the best week in your
        league."
      - Blowout: "You won by the biggest margin of the week." / "Win by the biggest margin
        of the week."
      - Underdog: "You beat the manager in first place." / "Beat the manager in first
        place."
      - Bear Week: "You had the worst week in your league." / "Have the worst week in your
        league."
      - Champion: "You won a league." / "Win a league."
      - Runner-Up: "You finished second in a league." / "Finish second in a league."
      - Playoff Bound: "You made the playoffs." / "Make the playoffs."
      - Top Seed: "You had the best regular-season record." / "Finish the regular season
        with the best record."
      - Top Scorer: "You had the biggest total gain of a season." / "Have the biggest total
        gain of a season."
      - Unbeaten: "You went a regular season without a loss." / "Go a regular season
        without a loss."
      - Wooden Spoon: "You finished last in a league." / "Finish last in a league."
      - Back to Back: "You won the same league two seasons running." / "Win the same league
        two seasons running."
      - Veteran: "You finished three seasons." / "Finish three seasons."
      - Globetrotter: "You won a title in two different leagues." / "Win a title in two
        different leagues."
      - Mag 7: "You've held every Mag 7 stock." / "Hold all seven: Apple, Microsoft,
        Alphabet, Amazon, Nvidia, Meta, Tesla."
      - Recruiter's two lines are not written: they come with the personal invites plan.
      - Told to him with the table and not answered: the earned date under the line
        differs per manager and is left as drawn.
  - **Recruiter is earned through a personal invite: every member gets their own (A)**
    (2026-12-03; typed in the Planner's chat on one drawing of two options, following one
    example through both, a member who is not the commissioner sharing the link and a new
    manager joining: "A").
    - Why he was asked: the crest for a friend joining from your invite cannot be given
      today. A league has one invite link, every member can share it, and a join does not
      record whose share it was. For the same reason the invite page names the
      commissioner whoever sent the link, which is not what the rule under Onboarding
      says ("the inviter only").
    - **A, picked:** each member has their own invite to a league; a join remembers whose
      it was; the invite page names the person who sent it; that person earns Recruiter.
    - **B, not picked:** leave the one league link, and give Recruiter to the manager who
      started the league when anyone joins.
    - Told to him with the options: A is new server and app work about the size of all the
      other crest work together, and it needs a security review, because an invite lets
      its holder into a league. The other 20 crests do not depend on it.
    - **The other 20 go now, and the invite system is worked on alongside** (the same
      day, the same chat; asked whether the 20 go first or all 21 wait and go together,
      his words: "other 20 now and we work on the invite system in conjuction"). This
      changes "all 21 go in the first version" (2026-11-25) in one respect: the first
      version of crests has the 20 that can be earned, and Recruiter joins when personal
      invites are built and reviewed. Until then the server lists Recruiter and never
      gives it, the app does not show it, and the collection counts 20. The invite work
      is not put off until the crests are out: it runs at the same time.
    - **The crest screens go in build 18** (2026-12-03; typed in the Orchestrator's chat,
      relayed to the Planner by the Orchestrator and checked by the Planner against that
      chat's transcript; his words: "crests should be in build 18"). The Orchestrator had
      recommended after build 18; he chose inside it. Build 18 is now the claims screens,
      the four first-visit walkthroughs and the crest screens.
      - What that build shows: the 20 crests that can be earned. It knows Recruiter
        (name, icon, both lines) and hides it, as the rule just above says.
      - The Planner's design, not his words: Recruiter appears, locked, and the
        collection counts 21, from the day the server can give it, with no new app
        build. The app asks the server which crests can be given and hides Recruiter
        when it cannot get an answer
        ([`plans/2026-12-03-personal-invites-build-spec.md`](plans/2026-12-03-personal-invites-build-spec.md),
        section 5).
    - **The standard crest's row is headed "Standard" (A)** (2026-12-03; typed in the
      Planner's chat on one drawing of three phones that differed only in that heading:
      "A"). A: "Standard", as the Design Lead's board drew it, and his own word for this
      crest. B ("Starter") and C (no heading, the crest alone above "Firsts") were not
      picked. The Planner recommended A. With the four he approved, the Crests screen's
      headings are: "Standard", "Firsts", "In season", "End of season", "Across seasons".
    - **The date under a held crest's line reads "Earned Nov 9, 2026" (C)** (2026-12-03;
      typed in the Planner's chat on one drawing of three sheets that differed only in
      that date: "C"). C: the word "Earned", then the month, the day and the year, the
      year always there. A ("Nov 9", as the board drew it) and B ("Nov 9, 2026") were not
      picked. The Planner recommended B; he chose C. This settles what was "left as
      drawn" under the lines above. A locked crest has no date.
    - **The "Crests" row on Profile shows the count as "3 of 20" (A)** (2026-12-03; typed
      in the Planner's chat on one drawing of three phones that differed only in what
      sits at the right of that row: "A"). A: how many the manager holds, "of", how many
      there are. B (the number held alone, "3") and C (no count) were not picked. The
      Planner recommended A. The total is the number of crests that can be earned: 20
      now, 21 from the day Recruiter can be. This settles "the count", one of the words
      of the 11-25 collection board that were asked again and not answered then.
    - **When "Wear" does not save, the sheet says so (A): "Couldn't wear this crest. Try
      again."** (2026-12-03; typed in the Planner's chat on one drawing of two phones,
      the same failed tap with and without the line: "A"). The line appears after a tap
      on "Wear" that the server did not save; the button stays, to tap again; the worn
      crest does not change. B (nothing shown) was not picked. The words were the
      Planner's proposal in the pattern of "Couldn't delete your account. Try again.",
      and he approved them by picking A. Where the line sits in the sheet is the Design
      Lead's.
    - **A crest earned later is shown by the crest sheet opening by itself (B)**
      (2026-12-03; typed in the Planner's chat on one picture of two whole phones from the
      Design Lead's board `#call-crest-earned`, A beside B in Light: "B"). B: the crest
      sheet he approved (the one a tap on a crest in the collection opens) opens by
      itself, and the crest turns over in its place, from the locked grey crest to the
      earned one; it closes like every sheet. A (its own moment: the whole screen dims
      and the crest turns over in the centre) was not picked. In both, the words, the
      earned date and "Wear" are the same, and a tap skips the turn-over. The Design Lead
      and the Planner recommended B. This is how point 4 of "The shape of crests" (11-25; "Each
      unlock gets its own reveal") looks for a crest earned after sign-up; the sign-up
      crest's reveal ("the tick turns over") is unchanged. When it may play was put to
      him as a separate question; see the next rule.
    - **The crest sheet never opens by itself over the draft room, an open sheet, or a
      trade or claim in progress; it waits until the manager is next on Home, League or
      Profile, then opens once** (2026-12-03; the same chat, on one picture of three whole
      phones from the same board, "In the draft room: it waits", "A sheet is open: it
      waits", "Next on Home: it plays, once", and asked "Yes to this rule, or do you want
      it to open right away wherever the manager is?": "yes"). The rule was the Design
      Lead's proposal; the Planner recommended yes. Opening right away wherever the
      manager is was not picked. This narrows point 4 of "The shape of crests" ("the next
      time the app is opened after it is earned"): the next time the manager is on one
      of those three screens with nothing open over it.
    - **What VoiceOver says on the crest screens** (2026-12-03; the Planner's ruling, not
      Giorgio's: no new words are shown on any screen, and it is listed for his next copy
      summary, where he can change it).
      - A crest tile's label is the crest's approved name, nothing added.
      - The worn crest is marked with the system "selected" trait, so VoiceOver says
        "selected" in the phone's own words; the app adds no word of its own.
      - A locked tile carries the value "Locked". This is the one new word, and it is
        heard, never seen. **Approved 2026-12-28** in the copy summary (Direction).
      - The dimmed area behind the reveal uses "Close", the label the app already uses to
        close a sheet.
    - **Each member has their own code and link (A)** (the same day, the same chat; on a
      drawing of two members of one league under each option: "A"). A: the invite code a
      member sees is their own, and so is the link Share sends; the screen looks as it
      does today and only the code's value differs from one member to the next; a friend
      who types the code or taps the link is credited to that member. His approved share
      sentence ("Join my league with code ...") is unchanged. B (one league code on
      screen for everyone, and only the shared link personal, so that a typed code
      credits nobody) was not picked.
      - Told to him with the options as things the Planner would settle in the plan
        "unless you object", and not objected to: links and codes already sent keep
        working, and a join through a league's old code credits nobody; a takeover link
        counts, so someone joining through a commissioner's takeover link is a friend
        joining from that commissioner's invite. Both are the Planner's readings, not his
        words.
    - **The personal invites plan is approved, and so are Recruiter's two lines** (the
      same day, the same chat; asked "Do you approve the personal invites plan, and yes
      or no to Recruiter's two lines?", his words: "approved, yes to both lines"). The
      plan: [`plans/2026-12-03-personal-invites.md`](plans/2026-12-03-personal-invites.md).
      - Recruiter's lines, fixed words: "A friend joined from your invite." when held;
        "Have a friend join from your invite." when locked.
      - Told to him before he approved, as three things to know: a league's old link
        stops naming the commissioner and says "You're invited to {league}" (words the app
        already has), because its sender is not known; any member's username can appear,
        to someone who is not signed in, on the page that member's own link opens (today
        only a commissioner's can); a member's code stops working when that member
        leaves the league, is removed, or deletes their account.
      - Not in the plan, and so not approved by it: showing who invited whom; letting a
        member replace their own code; retiring a league's own code.
    - **Share starts sending each member's own code in build 18** (2026-12-03; typed in
      the Planner's chat, asked "should Share start sending each member's own code in A ·
      build 18 or B · the build after 18?", his words: "build 18"). No drawing: the
      screen looks the same either way. Told to him with the options: with build 18,
      Recruiter can be switched on without waiting for another build, and the invites
      server work must be live before build 18 goes out, so build 18 waits on it if it
      runs late. B (the build after 18; Recruiter hidden until then) was not picked. The
      Planner recommended build 18. So build 18 is the claims screens, the four
      first-visit walkthroughs, the crest screens, and each member's own code on Share.
    - The other icons on that list were the Planner's ideas and are not picked. From the
      Design Lead, the same day: every icon must read at the smallest size a mark is
      drawn, so each is a plain, bold shape, and with one shield for everyone the icon
      and the split of the field are what tell two crests apart.
  - **What this replaces.** The standard crest replaces the surprise starter drawn from a
    set of twelve (point 1 of the shape above, and the twelve starter names on the
    collection board). The seven earned crests of the collection board, their names and
    their lines are replaced by this list; "Hat Trick" is gone with three wins in a row.
    So the collection's count is no longer "of 8", and none of that board's crest words
    stands.
  - **All 21 are in the first version** (the same chat; asked whether he meant all of
    them or the 13 the Planner suggested, the standard one, the firsts and the end of
    season: "all 21 go in the first version").
  - ~~**Still his to decide:** a name for each; the icons he has not picked, on the Design
    Lead's board.~~ **Both settled 2026-12-03**, above: the 21 names ("yes to all") and
    the icons ("approve the rest").
  - The Planner's readings, told to him: the standard crest is the same for everybody
    (the idea of one design in several colours was the Planner's and he did not take it
    up); the worst week and last place are crests like any other, held and worn or not as
    the manager likes, and "nothing to lose" still means only that a crest is never
    taken away; the Mag 7 are Apple, Microsoft, Alphabet, Amazon, Nvidia, Meta and Tesla,
    held at any time through a draft pick, a buy or a claim.

- **Sign-in and sign-up screens behave like a short native form** (2026-11-09, from Giorgio's
  build 1.3.0 (12) recordings; spec `docs/plans/2026-11-09-auth-screen-layout.md`):
  - No scrolling when everything fits: "There really should not be a reason why it should be
    able to scroll." The screen returns to rest when the keyboard closes.
  - A focused field moves the screen only as far as it must: "When I click on the password
    field, it like shoots the like screen up super high. So the password thing is at the very
    top, and there's a huge gap". Never pinned to the top; this replaces the build-12 rule.
  - **When the field, its rules and an error can't all fit above the keyboard** (largest text
    sizes): the box being typed in stays in view; the error and the rules give way first, then
    the label (2026-11-10, Giorgio: "A, box wins").
  - The wordmark is never cut: "the stockpile at the top is cut off."
  - An error sits where its cause is; a message that is not about a field never marks a field.
  - **Show / hide password** (2026-11-06): "we should add a hide/view eye icon for the
    password so you can see what you are typing". Every password field has the eye; a visible
    password still gets no keyboard suggestions.
  - **Copy, approved 2026-11-09** ("A, try again later"), for the email send limit:
    "We can't send another email right now. Try again later." The request limit keeps
    "Too many attempts — please wait a minute and try again."
  - The confirmation email's look is out of date ("has like an old stockpile logo that needs
    to be updated"); it is redrawn in the current look as part of launch prep.

## Accessibility

- **The app has a setting that helps people who are colour blind** (2026-11-25, typed in
  the Planner's chat, after the crest board's colour-blind check and his pick of the shield:
  "for color blind, there should be an accessibility setting in our app that would help
  with that. is it required by apple? even if its not, we should have it").
  - Ruled by his words: there is a setting, in our app, and it is wanted whether or not
    Apple requires it.
  - Not decided: what the setting changes, where it lives, whether it also follows the
    phone's own setting, and its words. The plan is the Planner's to write and his to
    approve.
  - The Planner's reading, told to him the same day: the setting is the second of two
    layers. The first is that colour is never the only thing carrying a meaning, for
    everyone and with no setting (a gain has its sign, a result has its letter, two
    crests differ by more than colour). The setting then adds more for those who want it.
  - What Apple requires was checked by the Researcher the same day
    (`research/2026-11-25-colour-blind-setting.md`): nothing in its review rules; advice
    in its design guidelines; labels on the store page that are voluntary today.
- **The setting changes the colours and adds arrows (C)** (2026-11-25, the same chat, a
  drawing of three options on two Standings rows: "C"). A (different colours for a gain and
  a loss), B (the colours kept, an up or down arrow added) and C (both) were shown; the
  Planner recommended B, and C if colours were to change at all. Before picking he asked:
  "if blue and orange are hard for some people too, what colors work?", and was told that
  no pair works for every kind of colour blindness, that blue against orange is the pair
  for the large majority, and that a shape is the only thing that works for everyone.
  - What the drawing showed, and so what C covers: with the setting on, a gain and a loss
    are in a different pair of colours, and each carries an arrow.
  - Not decided: the two colours themselves (the drawing's were marked as approximations);
    the setting's name and where it sits; what else gets a shape. The plan:
    [`plans/2026-11-25-colour-blind-setting.md`](plans/2026-11-25-colour-blind-setting.md).

## How decisions get made

- Every product/design choice goes to Giorgio as side-by-side mockups ("Your call" on the
  board), with a recommendation, never as prose only.
- **The board shows only open calls** (2026-10-12): "the app screens like page that it shows
  me when it wants me to pick between different mockups needs to be cleaned up. There are so
  many sections up top for me to choose from. It is kind of difficult to find what I need
  to. It there should be like an archive of picks that have been decided, and that should
  only show me like the ones that are in progress. Because it's turning into it's because
  it's getting too messy." So: the top navigation and the opening of the board list ONLY the
  "Your call" sections still awaiting Giorgio, newest first; every decided call moves to a
  collapsed **Archive** at the end, stamped with the decision and date (and the PR that
  recorded it). A section is archived the moment its decision is recorded here. Approved
  key screens stay on the board as the reference, under their own heading, not mixed with
  the calls.
- A rule is recorded here the moment it's decided. If a rule here and the code disagree,
  the code is wrong until Giorgio says otherwise.
- **UX standard** (2026-10-06): every screen and flow is designed, built and reviewed against
  the eleven rules in [`design/UX_RULES.md`](design/UX_RULES.md). Audit findings graded P0/P1
  block the 1.2.0 cut; P2/P3 go to a 1.3 backlog. A product rule beats a UX rule; a UX rule
  that seems to contradict one is a question for Giorgio, not a finding. Plan:
  [`plans/2026-10-06-ux-rulebook.md`](plans/2026-10-06-ux-rulebook.md).
- **Checking is automated; Giorgio does not oversee each test** (2026-12-21, typed in the
  Planner's chat): "once we kind of implement the new build that has the updated trading
  hours logic, we're obviously going to check to make sure that that everything looks
  fine, but I want to do a lot of automated stress testing. And I want to do a lot of
  testing that doesn't involve me having to manually go in and make a league and do all
  this. It's very slow. I want to be able to create this automated checking system,
  automated tests, right? Maybe we create benchmarks, we create a rubric, we do something
  like that, and then we just, a lot of tests on it to make sure that it can handle
  things. It works as we want, but I don't want to have to oversee every single test
  because that's just going to take a long time. And it would be great to have these
  tests running while we're working on other things. I really want to kickstart this app
  to be more, the building of it to be more automated. I think we're wasting a lot of
  time with having me manually go in and check everything. And I understand the purpose
  of that, but I really want to accelerate what we're building. And with that, I think we
  need to be more proactive on building in these automated checks and automated tests."
  - **The first piece is a league simulator with a rubric, and every run writes a
    report** (the same day, after the Planner proposed a simulator that plays whole
    leagues and checks a list of rules): "Yeah, write the plan for the leak simulator and
    rubric. One other thing is I want each test to have like a report. So I want like
    we're going to create a testing report folder or something, and I want to be able to
    be able to look at the testing and get a clear understanding of what happened. So
    logs with more of the nitty gritty, as well as like a clear kind of report that's
    easy to digest." ("leak" is the dictation's spelling of "league".)
    Plan: [`plans/2026-12-21-league-simulator-and-rubric.md`](plans/2026-12-21-league-simulator-and-rubric.md),
    a draft until he has read it. He asked for the plan to be written; he has not yet
    approved building it.
  - **He asked when the tests run** (the same day): "So just to be clear, will these
    tests only be ran when I ask, or will they be on a schedule? What's like if I think I
    need laid out the different kinds of tests and checks that we're making, the
    automated ones, and then how and when they're going to be implemented and ran." The
    Planner's answer, in the plan's section 6: on every pull request, every night, before
    every release, and on request.
  - **Approved to build** (the same day, after reading that answer): "yes, approved,
    hand it to the Orchestrator".
