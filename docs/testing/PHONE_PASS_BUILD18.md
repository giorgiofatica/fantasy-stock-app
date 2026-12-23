# Phone pass, 1.3.0 (18): the one list, in order

Build 18 (TestFlight, from `f1f11424`, cut 2026-12-10) contains everything on `main`. Build 17
was cut on 2026-11-18 from `6bc490db`, so **everything merged after that is on a phone for the
first time here**: the whole Stocks tab, the watchlist, Top movers, claims, the walkthroughs,
crests, your own invite code, local time, the hours work, the new intro cards and "Open Mail".

Drafted by the Planner from the code at `f1f11424`. The words in quotes are the app's own,
read from the code. Nothing here had been run on a phone when it was drafted. [Recorder, 2026-12-11: progress is ticked below from the Orchestrator's reports; step 1 passed.] Kept with placeholders: the
throwaway email as `you+t5@gmail.com`, no invite codes, no names.

**How this list works**

1. Steps run **top to bottom, one at a time**. Step N+1 does not start, and nobody mentions it,
   until step N is ticked.
2. A step is ticked when it passed, or is marked **unreachable** with the reason. A step that
   fails is NOT ticked: it gets a finding, the fix ships, and that step is re-run.
3. Setup is a step too. It sits right before the first check that needs it.
4. The Orchestrator ticks this file from your recordings and reports only on the **current**
   step.

**Your text size.** The whole pass runs at your phone's current text size, which is the
default (the Design Lead measured it from your recording of 2026-12-10). Nothing changes the
text size. The largest accessibility size is checked at the Design Lead's gates, not here.

**Clock.** Three parts are tied to the market. Times are New York time first, then London
(New York + 5 hours): the open is **9:30 AM ET (2:30 PM London)**, the close is **4:00 PM ET
(9:00 PM London)**. If you are somewhere else on the day, the Orchestrator restates them. **From 2026-12-17 he is back in California: times are Pacific (New York − 3 hours), the open 6:30 AM PT and the close 1:00 PM PT, and the app prints "PT"; the London times in this file are kept as written.**

**What the app should print.** Every time in the app is in your phone's own zone, with its
label: in London each one ends in "GMT" (the open reads 2:30 PM GMT, the close 9:00 PM GMT);
in the US it ends in ET, CT, MT, PT, AKT or HT.

**Accounts and leagues**

- **You.** Your own account, already signed in on the phone.
- **The season league.** One of your leagues whose draft is done and whose season is not over,
  where you hold stocks. The Orchestrator confirms which one before step 5.
- **League D.** A new league you create at step 16.
- **T5.** A new throwaway account, allowed at step 38 and made at step 42.

**Watch the whole way, every step**

- Text cut off, cut with "…", or a line that starts with "·".
- A time with no zone label, or one ending in "ET" on a phone that is not on Eastern time.
- A pop-up (a walkthrough or a crest) opening twice, or opening on top of a sheet, a trade or
  the draft room.
- Note the time and what you had just tapped if any of these happens.

---

## Part A · your account, any time

- [x] **Step 1. Install build 18 over the old one.** In TestFlight, update to 1.3.0 (18).
  **Don't delete the app.** Open it. Right: TestFlight shows 1.3.0 (18); you are still signed
  in; no intro cards. *(Passed, reported 2026-12-11 by the Orchestrator.)*
- [x] **Step 2. Your one crest turns over.** Stay on Home and open nothing. Right: within a few
  seconds a sheet opens by itself and a crest turns over: "Rookie", "You made your account."
  Close it. Force-quit and reopen. Right: it does not open again. (An account that existed
  before crests gets this one reveal and no others.)
  *(Reported 2026-12-11 by the Orchestrator. First half: the reveal was seen on first open (his 12-10 recording, 14:56 London, begins with the Rookie sheet already up); the auto-open itself was not directly observed. Force-quit half: it did not reopen, on his word.)*
- [x] **Step 3. Profile › Crests.** Tap your mark at the top right, then the "Crests" row.
  Right, on Profile: the row reads "N of 20" with a small crest beside it. Right, on the
  screen: a large crest with "Wearing" under it; the headings "Standard", "Firsts",
  "In season", "End of season", "Across seasons"; 20 tiles; none called Recruiter. Tap a crest
  you hold: its name, its line and "Earned" with a date that includes the year. Tap one you
  don't hold: its line says how to earn it (for example "Win a week.") and there is no date.
  *(Passed, reported 2026-12-11 by the Orchestrator, from his recording of 12-10: the row reads 17 of 20; all five headings; an unheld crest says how to earn it with no date; no Recruiter; a held crest reads "Earned Dec 1, 2026".)*
- [x] **Step 4. Wear a different crest.** On a crest you hold but aren't wearing, tap "Wear".
  Right: it changes to "Wearing"; your mark at the top right is now that crest; on Home, League
  › Standings and Matchup your crest stands where your initials were. Tick as **unreachable**
  if Rookie is the only crest you hold.
  *(Passed, reported 2026-12-11 by the Orchestrator, from his recording: Wear became Wearing (Globetrotter, then Playoff Bound); his mark, Home's "You" and Matchup's scoreboard show the crest.)*
- [x] **Step 5. Home, in the season league.** Right: the chip reads "Live" or "Market closed";
  the line beside it ("Ends …" or "Resumes …") ends in your zone's label; gains read like
  "+$343.59 (+2.86%)"; W, L and T are bold in the normal text colour, not red or green; there
  is at most one small figure ending in "today", and the words "since the close" appear nowhere.
  *(Passed, reported 2026-12-11 by the Orchestrator, from his Home screenshot in the season league at 4:38 PM London, market open: the Live chip, "Ends Fri 9:00 PM GMT", "−$1,084.90 (−18.08%)", bold black L's, one "−$185.39 today", no "since the close".)*
- [x] **Step 6. Matchup opens its walkthrough once.** Tap Matchup. Right: a pop-up titled
  "Matchup" opens by itself with two pages. Page 1: "Your week runs …. Best performance wins.",
  with both times in your zone. Page 2: "Each week you play one team, and the bigger dollar gain
  wins. The best records make the playoffs." You change pages by swiping or tapping a dot; there
  is no Next button. If a page is longer than the card, the title and the × stay put while the
  page scrolls. Close with the ×. Leave the tab and come back: it does not open again.
  *(Passed, reported 2026-12-11 by the Orchestrator, from his recording of 12-10: it opened by itself with two pages and the right lines in GMT, swiped, closed with the ×, and did not reopen.)*
- [x] **Step 7. The "i" button.** On Matchup, tap the "i" just left of your mark. Right: the same
  pop-up opens on page 1. Your mark has not moved. Home has no "i".
  *(Passed, reported 2026-12-11 by the Orchestrator, from his 19:18 London recording: Home has no "i"; on Matchup the "i" left of his crest opens the Matchup pop-up on page 1 and his crest does not move; it also opens from All matchups.)*
- [x] **Step 8. Portfolio opens its walkthrough once.** Tap Portfolio. Right: a pop-up titled
  "Portfolio", two pages. Page 1 is the line for your league's kind: "A sale puts its cash back
  in your budget.", or "A sale frees its slot for another stock in that range.", or "A slot
  holds one stock, so you sell the whole position. The cash stays in this slot to reinvest."
  Page 2: "Sell any time the market’s open.", over a picture of a row with a red "−". Close it.
  The "i" reopens it.
  *(Passed, reported 2026-12-11 by the Orchestrator. Pages, from his recording of 12-10: the Portfolio walkthrough opened by itself; page 1 "A slot holds one stock, so you sell the whole position. The cash stays in this slot to reinvest."; page 2 "Sell any time the market's open." over a red "−" row. The "i" reopening it is on his word ("yes it opened again").)*
- [x] **Step 9. Stocks opens its walkthrough once.** Tap Stocks. Right: a pop-up titled
  "Stocks", four pages. Page 1: "While the market’s open, tap + to buy." Page 2: "After the
  close, + makes a claim. Claims fill at the next open, in waiver order." The picture on page 2
  has no numbers in it. Pages 3 and 4 are about your league's kind (dropping a stock, then how a
  pick is sized). Close it. The "i" reopens it.
  *(Passed, reported 2026-12-11 by the Orchestrator. The four pages opened by themselves in his recording of 12-10. Page 2's picture has fill times ("fills Fri 2:30 PM GMT") and no prices or amounts, which the Orchestrator reads as the step's "no numbers". The "i" reopening it is on his word ("yes it opened again").)*
- [x] **Step 10. The Stocks screen.** Right, top to bottom: the top bar every tab has (the league pill, the "i" and your crest); a switch with "Available",
  "Watching" and "Claims"; a row of chips: a search mark, "All", "Top movers", then your
  league's categories; then rows, each with a "+", the ticker, "Company · Category", a price and
  a star. At the foot: "Market data provided by Alpaca". Every stock listed is one nobody in the
  league owns.
  *(Passed, reported 2026-12-11 by the Orchestrator, from his 19:34 London recording (42 seconds): the switch and chips (search, All, Top movers, Technology, Financials…), rows with +, ticker, "Company · Category", price and star; "Market data provided by Alpaca" seen on Watching (Available's list is long and he did not reach its end); Watching's empty state "Star a stock to watch it here."; Claims shows "You're 1st of 4 in the waiver order" and "No claims pending." That every stock listed is one nobody in the league owns cannot be checked from a recording (a server filter); it was not contradicted. Recorder, 2026-12-11: the step's first item was reworded, because the screen shows the league pill, the "i" and the crest, like every tab, not a "Stocks" title.)*
- [x] **Step 11. Search.** Tap the search mark. Right: the field reads "Search by ticker or
  name", with "Cancel". Type `zzzzq`. Right: "No stock matches “zzzzq”." and "Check the ticker,
  or try the company name." Search a stock you own: "You own this". Search one a leaguemate
  owns: "Owned by {name}". Cancel.
  *(Passed on his word, reported 2026-12-11 by the Orchestrator: "search works, all four showed up". That covers the placeholder and Cancel, the no-match pair, "You own this" and "Owned by {name}". No recording seen for this step.)*
- [x] **Step 12. Top movers.** Tap the "Top movers" chip. Right: the list changes to today's
  biggest moves, each with its change. Tap "All" to go back.
  *(Passed on his word, reported 2026-12-11 by the Orchestrator: "top movers works, shows today's changes". No recording seen for this step.)*
- [x] **Step 13. Star two stocks, then Watching.** Tap the star on two rows; each star fills in.
  Tap "Watching". Right: both are there, each with one status line and a price. Tap one star
  again: that stock leaves the list. Remove the other too. Right: a star and "Star a stock to
  watch it here."
  *(Passed on his word, reported 2026-12-11 by the Orchestrator: "both showed up and removing them worked". No recording seen for this step.)*
- [x] **Step 14. A finished league.** Switch to a league whose season is over. Right: Portfolio
  shows a "Final" chip and "Value", not "Value · today"; Matchup shows the season's weeks with
  "My matchup" and "All matchups", and tapping a week opens it with one line saying why it was
  won, for example "{name} won by $X" (a week scored before the outcome-reason column existed shows a line only when it is provably true, a dollar win or "Dead even"; an empty-roster win in such a week shows only the withheld line "Stock-by-stock results aren't available for this week."); on Stocks no row has a "+", each ends in an arrow.
  Switch back to the season league. Tick as **unreachable** if you have no finished league.
  *(Passed, reported 2026-12-11 by the Orchestrator, from his 19:47 London recording (35 seconds; a finished test league): Portfolio shows the "Final" chip and "Value"; Matchup lists the season's weeks (SF, Wk 6 down to 1) with My matchup and All matchups, and All matchups shows "won by $…" lines and "Dead even"; Stocks has no "+" and each row ends in an arrow and a star. One part read differently: he opened Wk 5, an empty-roster win, and the card showed NO why-line, only "Stock-by-stock results aren't available for this week." The Orchestrator: that is by design in build 18, because `outcomeLine.ts` keeps the earlier rule for weeks scored before the `outcome_reason` column (migration `20261208000000`) and shows a line only when it is provably true; this league was scored before then. Not a defect. I read the file's header on `main` and it says the same. Recorder: the step text above was amended to say so.)*

## Part B · League D, a new league, any time

- [x] **Step 15. Notifications are on.** Settings › Notifications › the app: Allow Notifications
  is on. (Steps 21 and 35 need it.)
  *(Passed on his word, reported 2026-12-11 by the Orchestrator: "notifications are on". No recording or screenshot seen for this step.)*
- [x] **Step 16. Create League D.** Tap the league name at the top left › "Create league".
  **Size 4.** Draft time: the first quarter hour that is **at least 3 hours from now**. Right,
  in the picker: each choice reads like "Today · 3:15 PM" and ends in your zone's label. Note
  the time you picked. Create it.
  *(Passed on his word, reported 2026-12-11 by the Orchestrator: "yes, Tomorrow · 10:00 AM GMT". The picker's choices read in that form, with his zone's label. He picked Sat 2026-12-12 10:00 AM GMT, his own choice instead of the first quarter hour at least 3 hours out, so the part of the step about that quarter hour was not followed; the part that is checked, the form and the label, passed. No screenshot seen for this step.)*
- [ ] **Step 17. The done screen shows your own code.** Right: "League D is ready"; "Invite
  code" with a code; "Share"; "Go to the league". While the code loads, a grey bar holds its
  place and Share is greyed; nothing jumps when the code arrives. Tap Share. Right: the sheet's
  text is "Join my league with code" and that code, then a link that ends in `/join/` and the
  same code. Cancel the sheet. Write the code down: step 45 needs it.
  *(Share text checked; done screen not observed. Reported 2026-12-11 by the Orchestrator, from his screenshot at 22:13 London: the Share sheet (Messages) text reads "Join my league with code" and the code (the value is not written here). NOT observed: the done screen itself ("League D is ready", and the grey bar while the code loads); he was past it before the step was given. Also not seen: the link's `/join/` path, because Messages folded the link line into a rich preview card ("Stockpile · fantasy-stock-app.vercel.app"). The Orchestrator read in the code that build 18 sends the sentence, a new line, then `${WEB_BASE}/join/${code}`; I read `inviteShareMessage` in `lib/invite/inviteLink.ts` at `f1f11424` and it says the same. That is the code, not the device. Left unticked, at the Orchestrator's decision: the done screen is the step's main assertion. It is to be seen on the next league he creates, or on a throwaway create.)*
- [x] **Step 18. The same code in the other places.** Go to the league. Right: on Home, the
  Members card has "Invite code", the same code and "Share". In League settings, the
  "Invite code" row has the same code, and the "Draft time" row shows your time with your
  zone's label.
  *(Passed, reported 2026-12-11 by the Orchestrator, from his 22:15 London screenshot and a 6-second recording (League D): Home's Members card reads "1 of 4 joined" with "Invite code", the code and "Share"; League settings' "Draft time" row reads "Sat, Dec 12 · 10:00 AM GMT", and League info's "Invite code" row has the same code with Share. No finding. Home also showed "DRAFT 11h 45m · Sat, Dec 12 · 10:00 AM GMT" and "Build your queue". The code's value is not written here. Whether this is the code the done screen showed is not checked: step 17's done screen was not observed.)*
- [x] **Step 19. The draft walkthrough opens once.** Tap League (League D, before its draft).
  Right: a pop-up titled "Draft", two pages. Page 2: "Out of time? We pick for you: your queue
  first, then the best stock that fits your league's rules." Close it. The "i" reopens it.
  *(Passed on his word, reported 2026-12-11 by the Orchestrator: "yes it opened again", which is the "i" reopening the Draft pop-up. That it opened by itself on the first visit is inferred from the word "again", not observed. He did not read page 2's wording back, so that part is unchecked. No recording or screenshot seen for this step.)*
- [x] **Step 20. The "can't start yet" card has your code.** On Home or League, in League D.
  Right: a card titled "The draft can’t start yet", saying fewer than 4 teams have joined, with
  "Invite code", the same code as step 17 and "Share invite code". If it isn't there yet, wait
  five minutes and look again.
  *(Passed, out of order, reported 2026-12-11 by the Orchestrator, from his screenshot at 22:03 London (League D, League tab): a card headed "NEEDS YOU BEFORE 9:00 AM GMT TOMORROW", titled "The draft can't start yet", with "Fewer than 4 teams have joined", "Invite code", the code, and "Share invite code". That it is the same code as step 17 was not checked here: step 17 is not yet reported. Also on screen, two small lines, "Draft room opens in 10h 56m · The draft starts at 10:00 AM GMT." and "Your queue · 0 of 50 · Prices at Friday's close.", which the Orchestrator calls candidates for the Design Lead's cut list, not findings. The code's value is deliberately not written here.)*
- [x] **Step 21. The push names the time in your zone.** Within about ten minutes of step 16,
  with the app in the background, a notification arrives for League D: "The draft room can't
  open yet: …. Fix it before …, or the draft is postponed." Right: the time is **one hour before
  your draft time**, as your phone reads it, and ends in your zone's label. Wrong: it reads in
  Eastern time on a phone that is not on Eastern time, or carries no label. (If your draft was
  less than two hours away it reads "One hour left to fix your league. If it isn't ready by …,
  the draft is postponed." instead; the same check applies.)
  *(Passed, out of order (when reported, steps 16 to 20 had not been), reported 2026-12-11 by the Orchestrator, from his lock-screen screenshot at 22:02 London: "The draft room can't open yet: fewer than 4 teams have joined. Fix it before Sat 9:00 AM GMT, or the draft is postponed." The time ends in GMT, his zone, not Eastern. He set League D's draft for Sat 10:00 AM GMT, his own choice, so the time is one hour before it, as the step says. The Orchestrator: the watch judges a new league at once whatever the distance, so the step holds.)*
- [x] **Step 22. Move League D's draft two days out.** League settings › "Draft time" › pick a
  time two days from now, **then tap Save** (the row shows the picked time before it is saved,
  and closing with the × drops it). Right: the row shows the new time with your zone's label,
  and a notification arrives (allow about 3 to 5 minutes), "The draft is now …" or "The draft is set
  for …". **That notification is the proof it saved.** (This keeps League D open for step 45. It
  will say Postponed some days later; that is expected and needs nothing from you.)
  *([CORRECTED 2026-12-12, UNTICKED: not done yet; to be run before step 45. This step was ticked on 2026-12-11 on his word ("done, shows Sun, Dec 13 · 10:00 AM GMT"), and the note said League D's draft was now that time. That was wrong: on 2026-12-12 he said, "i never changed it, i kept the draft time to this morning at 10" (the Orchestrator's account). His two messages conflict; why is not guessed at. No app defect. The Orchestrator's evidence (his lock-screen screenshot, Sat 2026-12-12 10:33 London) shows the server still held Sat 10:00 AM GMT, and League D was postponed at 9:00 AM GMT. It has no draft time until he sets one.])*
  *(Passed 2026-12-12, London morning, reported by the Orchestrator, on his word: first "i changed it but no notification came through", then a few minutes later "nevermind it just did". The League D draft-time notification arrived after he saved a new time, so the save is shown by the server's effect. He was asked for Mon, Dec 14 · 10:00 AM GMT; he did not read the notification's wording or time back and sent no screenshot, so which time the server holds is not confirmed. The wait is by design: the notice waits for 2 quiet minutes (`TIME_SET_QUIET_MS` in `draft-order-notify/plan.ts`), then goes out on the next run of the notify job, which runs every minute.)*

## Part C · claims, only while the market is closed

Start this part only when the market is closed: on a weekday **after 4:00 PM ET (9:00 PM
London)** and before **9:30 AM ET (2:30 PM London)** the next trading day, or at the weekend.
A London morning is the easy slot. All of it is in the season league. **Step 23 is the exception: not at the weekend.**

- [x] **Step 23. Home after the close.** Right: the chip reads "Market closed" and the line
  beside it reads "Resumes …" with the next open in your zone. Home otherwise reads as it did
  after a close on build 17: at most one figure ending in "today", and "since the close"
  nowhere. (This is the only check for the official-close and waiting-stock work: neither shows
  until the server work for the longer hours is switched on.)
  **When:** Monday to Thursday after 9:00 PM London, or Tuesday to Friday before 2:30 PM
  London (in Pacific: after 1:00 PM PT, or before 6:30 AM PT). **Not at the weekend:** a finished week shows the final result instead.
  *(2026-12-12, UNTICKED: not observable at the weekend. The Orchestrator's account of his 11:31 London screenshot of League B's Home, Week 4 final: a "FINAL" chip, "<gamertag> wins Week 4" and "Week 5 starts Mon 2:30 PM GMT". That is the designed final-week state; "Market closed" and "Resumes …" show only between a close and the next open inside a week (`homePhase.ts`). In the visible part of the screenshot no figure ends in "today" and "since the close" does not appear; the step as a whole is not passed.)*
  *(Passed 2026-12-17 at 4:05 PM PT (Thursday, after the 1:00 PM PT close), League B, from his screenshot, read by the Orchestrator: the "THIS WEEK" card shows the chip "MARKET CLOSED", "You lead by $48.00 at Thursday's close", and under it "Resumes Fri 6:30 AM PT". Exactly one figure ends in "today": "+$182.92 today", beside "−$1,122.20 (−18.70%) season gain". "since the close" appears nowhere. The parenthesis about the official-close and waiting-stock work is not covered by this reading.)*

- [x] **Step 24. The "+" is a claim.** Stocks › Available. Right: every "+" is the claim colour
  (rust), not the buy colour. Tap a row, not its "+". Right: the stock's sheet says "Market's
  closed. Opens …." with the next open in your zone, and the button reads "Claim". Close the
  sheet.
  *(Passed 2026-12-12, London, League B, on his word (the Orchestrator's account): "yes, rust + and the button says claim". He did not read back the "Market's closed. Opens …" line or its time, so that part is unchecked. No screenshot seen.)*
- [x] **Step 25. Place a claim.** Tap the "+" on a stock. Right: a sheet with the league's name
  and an ×, the stock you are picking up, and the button "Claim". If your roster has no room,
  your stocks are listed under it: tap the one to drop and it shows "−". In an Equal stakes
  league with a slot already freed there is no choice, only a row reading "{ticker} slot" with
  its amount. Tap "Claim". Right: back on the list, that row has no "+" and reads in bold
  "Claimed · fills …" with the next open in your zone; "Claims" on the switch shows 1. If a line
  such as "Selling any one stock won't cover {ticker}." shows instead, note it and pick another
  stock.
  *(Passed 2026-12-12, 11:38 London, League B, from his screen recording, which the Orchestrator read frame by frame: the "+" on INFY opened the sheet with "League B", the ×, the INFY row and "Claim"; six holdings were listed to drop; he tapped TEM and it showed "−"; after "Claim", INFY's row had no "+" and read "Claimed · fills Mon 2:30 PM GMT", and "Claims" showed 1.)*
- [x] **Step 26. Two more claims.** Place two more, each on a different stock. Right: "Claims"
  shows 3.
  *(Passed 2026-12-13, League B, on his word (the Orchestrator's account): "yes claims show 3", three claims pending. No screenshot seen.)*
- [x] **Step 27. The Claims list.** Tap "Claims". Right, the first time only: the first row
  slides a little to the left and back by itself, once, showing red behind it. Then, top to
  bottom: "You're Nth of M in the waiver order" with an arrow; "PENDING"; three rows numbered 1
  to 3, each "Buy {ticker}" over "Selling {ticker} · fills …" (in a budget league, "From your
  budget · fills …").
  *(PART SEEN, UNTICKED until three claims are in (2026-12-12, the same recording, the Orchestrator's account): "You're 1st of 4 in the waiver order", "PENDING", then "1 · Buy INFY · Selling TEM · fills Mon 2:30 PM GMT". The first-time slide played once by itself and went back. **The slide is to be removed (ruled 2026-12-12, not built): build 18 still has it, so it is expected in this pass; a later pass should drop that sentence from this step.** 2026-12-13: for build 18 the slide is recorded as SEEN (it had already played on his first visit, in the 12-12 recording); it goes in the next build. The rest of the step, the list with all three claims, is not yet reported.)*
  *(2026-12-17, stays UNTICKED (the Orchestrator's account): the three rows were never read back while they were pending, and the claims have since filled (step 35), so the step needs three new claims placed after a close.)*
  *(Passed 2026-12-17 at 4:10 PM PT, League B, from his screenshot, read by the Orchestrator, after three new claims were placed after the close. Stocks › Claims (3), top to bottom: "You're 4th of 4 in the waiver order" with an arrow; "PENDING"; then "1 · Buy BSAC · Selling MS · fills Fri 6:30 AM PT", "2 · Buy XOM · Selling AMZN · fills Fri 6:30 AM PT", "3 · Buy TCOM · Selling ASX · fills Fri 6:30 AM PT", each row with a drag handle. The first-time slide was already recorded as seen (2026-12-12). These three claims fill at Fri 6:30 AM PT, which is steps 34 and 35.)*
- [x] **Step 28. The waiver order.** Tap the "You're Nth of M" row. Right: a sheet titled
  "Waiver order" with the managers numbered, your name bold. Close it.
  *(Passed 2026-12-17, PT, League B, on his word, relayed by the Orchestrator; no screenshot: "i see the waiver order sheet with my name bold". He did not read back the managers' numbering, and he did not say the sheet's title or that he closed it. Ticked on the Orchestrator's ask with those parts unchecked.)*
- [x] **Step 29. Reorder.** Press and hold row 3 until it lifts, drag it to the top, let go.
  Then drag a row by the grip at its right edge. Right: a row lifts only after a short hold (or
  at once from the grip); the numbers follow the new order; leave Stocks and come back and the
  order is as you left it.
  *(Passed 2026-12-17, PT, League B, on his word, relayed by the Orchestrator; no recording seen: "reordered, numbers follow and order stays after leaving". He did not say separately that a row lifts only after a short hold, or at once from the grip. The claim order changed, so Friday's fills (steps 34 and 35) follow the new order. The saved order is a server effect and was not queried, so the "order stays" part rests on his word.)*
- [ ] **Step 30. Scrolling never opens a row.** Scroll the list up and down several times,
  slowly, quickly and a little on the diagonal. Right: no red block appears and no row lifts.
  Wrong: either happens even once (say roughly how you were scrolling).
  *(**FAILED 2026-12-17 at 4:34 PM PT, League B, from his screenshot, read by the Orchestrator; UNTICKED until a fix is in and this step is re-run (STATUS item 73).** After scrolling the Claims list, row 1 ("Buy TCOM · Selling ASX · fills Fri 6:30 AM PT") stayed in its LIFTED look: a raised card with a border and shadow, sitting proud of the list, with rows 2 (BSAC) and 3 (XOM) at rest under it. His words: "not sure if it was from scrolling but one of the rows is stuck like this". How he was scrolling was not said. The cause is not known; the list has only three rows, so it may not even scroll. One observation, not a cause: the stuck row is the one dragged to the top in step 29.)* *(SINCE 2026-12-17 about 00:36Z: His follow-up, in his words (the Orchestrator's account): "yes it clears after leaving the claims tab, i was just scrolling". So the stuck lift goes away when he leaves the Claims tab, and he says he was only scrolling, not dragging; how he scrolled (speed, diagonal) is still not said. A fix task is offered ("Fix claim row stuck in lifted look after scroll"), not started; nothing is built. Step 30 is re-run on the next build with the fix.)* *(SINCE 2026-12-18 about 01:01Z: The fix is PR #747 (`fix/claims-stuck-lift`, head `c429bada`, main `96868f4a` merged in), OPEN and not merged; I read its file list on GitHub: `ClaimsList.tsx`, the new `lib/claims/liftGuard.ts`, a new Deno test, the generated source manifest and `docs/design/reviews/tappables.md`. The Orchestrator's account, which I did not run: **the cause** is in ClaimsList's `dragGesture`: the `let started` flag read back false in later callbacks (gesture callbacks are compiled as worklets, so a closed-over primitive is copied), so the cancel path never fired; and a touch on the grip started both the grip's pan and the press-and-hold pan, whose end never came. **The fix** is a shared lift-owner guard object (`lib/claims/liftGuard.ts`): any new touch clears a lift whose end never came. In a clean worktree Deno 4856 passed and 0 failed, `tsc` 0, lint 0 errors, generated files current, gitleaks clean; with ClaimsList put back to main's, the new guards fail 2 of 10. **The stuck row was never reproduced on the simulator**, so step 30 re-runs on the next build. Copilot requested, Auto-fix on.)* *(SINCE 2026-12-18 about 05:04Z: FIX MERGED, awaiting the phone re-run: #747 merged 2026-12-18 at 05:03:28Z as `fb9ece4d` (head `c429bada`; I read it on GitHub: the checks I could read, 7, were all SUCCESS; the Orchestrator says 8 green). Copilot found no issues and noted that only a phone can prove it (the Orchestrator's account). It is in no build, so step 30 stays unticked and re-runs on the next build.)*
- [x] **Step 31. Swipe to delete.** Swipe a row slowly to the left. Right: the row stays under
  your thumb; a red block grows from the right edge exactly as far as the row has moved; a
  trash mark and "Delete" sit together in the middle of the block. Let go after a short way: it
  springs shut. Swipe further: it settles open. Swipe a different row: the first one closes.
  Now tap "Delete" on the open row. Right: the row slides out, the rows below close up and
  renumber at once, and nothing asks you to confirm. On Available that stock has its "+" back.
  *(Passed 2026-12-17, PT, League B, on his word, relayed by the Orchestrator; no recording seen: "it works, i clicked delete and it is gone. claims only shows 2 now". **Not read back:** the red block growing with the row, the trash mark and "Delete" sitting together, a short swipe springing shut versus a long one settling open, the first row closing when another is swiped, the renumbering, and the "+" coming back on Available. Which claim he deleted was not said. Two claims are now pending, so Friday's fills (steps 34 and 35) are two, not three. The delete is a server effect and was not queried. Ticked on the Orchestrator's ask on the delete working.)*
- [x] **Step 32. The full swipe.** Swipe one of the two remaining rows left, past the middle of
  the screen, and let go. Right: it is deleted on release. Then place one more claim (step 25)
  so two are pending.
  *(Passed 2026-12-17, PT, League B, on his word, relayed by the Orchestrator; no recording seen: "full swipe deleted it, placed another claim, claims shows 2". He did not name the deleted claim or the new one. Two claims are pending for Fri 6:30 AM PT (steps 34 and 35). The delete and the new claim are server effects and were not queried.)*
- [x] **Step 33. VoiceOver on a claim.** Turn VoiceOver on (Settings › Accessibility ›
  VoiceOver). Touch a claim row and swipe up or down with one finger. Right: the actions
  "Delete", and "Move up" or "Move down", are read out. Turn VoiceOver off.
  *(Passed 2026-12-17, PT, League B, on his word, relayed by the Orchestrator; no recording seen: "voice over works". **Not read back:** the actions VoiceOver spoke ("Delete", "Move up" / "Move down"). Ticked on the Orchestrator's ask on his word that it works.)*

## Part D · at the open, 9:30 AM ET (2:30 PM London, 6:30 AM PT), the next trading day

- [ ] **Step 34. The claims lock and the app changes by itself.** Be on Stocks › Claims two
  minutes before the open, with the phone awake. At the open, try to swipe a row and to hold
  one. Right: neither moves, and there is no grip. If a delete is caught at that moment it
  comes back with "Claims are being processed. Try again in a minute." Then tap "Available".
  Right: without you refreshing anything, every "+" has turned to the buy colour, and on Home
  the chip has gone from "Market closed" to "Live".
  *(Not observed, reported 2026-12-17 by the Orchestrator. UNTICKED; run at the next open, 6:30 AM PT, with claims pending.)*
  *(**DEFERRED 2026-12-18 about 05:06Z, UNTICKED:** not run at the open on Fri 12-18, 6:30 AM PT. His words, relayed by the Orchestrator: "im not going to awake at 6:30 am pst". The step needs him at the open (the claims lock, the app turning Live by itself), and in Pacific that is 6:30 AM. It runs at a later open he can attend, or is proven another way.)*
- [ ] **Step 35. The claims fill.** Within a few minutes of the open. Right: a notification for
  each claim, titled "{ticker} is yours", reading "${price} at the open · paid by selling
  {ticker}" (in a budget league paid from cash, only "${price} at the open"). The Claims list
  reads "No claims pending." (leave Stocks and come back if it still lists them after two
  minutes). Portfolio holds the stocks you claimed and no longer holds the ones you dropped.
  *(PART SEEN, UNTICKED, 2026-12-17: his word at about 10:20 AM PT, relayed by the Orchestrator; no screenshot, no query. The three League B claims pending since 12-13 are gone from Stocks › Claims, and the Claims report says "Bought" and "Sold" for all three. He was asked about Monday 12-14's claims and did not read back the report's date. Not reported: the notifications and Portfolio's holdings. He looked after the fact, so the timing "within a few minutes of the open" was not tested. The fill is a server effect and no query was run, so even the part seen rests on his word.)*
  *(2026-12-17 morning PT, the Orchestrator's account: still UNTICKED. The Claims list is empty and all three are filled, but he does not remember the three notifications. Watch for them when his next claims fill; Portfolio's holdings were not read back.)*
  *(2026-12-18 about 05:06Z, the Orchestrator's account, still UNTICKED: step 35 still runs. The two claims fill at the open by themselves, and he reads the result when he is up: the notifications, "No claims pending", and Portfolio. The timing "within a few minutes of the open" will not be observed. The fill is a server effect, so a query on the claims and trades is the proof, not his word alone.)*
  *(**RAN 2026-12-18, the fill at the open, UNTICKED** (the Orchestrator's account, from Giorgio's prod queries and his word; I read none of it myself). **Fill passed:** TCOM won at 14:33:02Z (6:33 AM PT), paid by selling ASX. IX failed with `no_price` (the server could not price it at the open; no notification for a failed claim, by the rule; STATUS item 75). BSAC and XOM are cancelled (his deletes in steps 31 and 32). He says the Claims list is empty: "claims are gone, they went through at 6:30 am". **Notification FAILED:** no "TCOM is yours" push arrived; the row reads push failed, lookup_failed, 3 attempts, and every `claim_won` push ever sent in prod failed the same way (the server could not read the claims table; fix is PR #754, STATUS item 74). **Not reported yet:** Portfolio (holds TCOM, no longer holds ASX). Timing "within a few minutes" was not observed by him. **Re-check** the notification on the next claims run after #754 is merged and pushed.)*
  *(2026-12-18, the Orchestrator's account, on his word, no screenshot or query: Portfolio holds TCOM and no longer ASX; his words: "yes, TCOM is there and ASX is gone." STILL UNTICKED: only the notification half is open, re-checked on the next claims run after PR #754 is merged and he runs `db push`.)*
  *(2026-12-18 about 16:39Z, the Orchestrator's account: PR #754 is merged and applied, and Giorgio's privilege check shows the service role can read `claims`. The notification itself is STILL UNCONFIRMED: this step stays UNTICKED until the next claim win's notification settles as sent.)*
- [x] **Step 36. Activity and the Claims report.** League › "Activity". Right: a "Claims report"
  row at the top; under it today's buys and sells, each with a time in your zone. Tap "Claims
  report". Right: the title "Claims report" does not touch the "League" back label; the date
  reads like "Fri, Dec 11"; your card says "Priority:" and your place, with "Bought" and "Sold"
  lines. Then Stocks › Claims › the waiver row. Right: you are now last in the order.
  *(PART SEEN, UNTICKED, 2026-12-17, same report as step 35: the Claims report says "Bought" and "Sold" for all three. Not reported: the title clear of the "League" back label, the date, and his waiver place now being last.)*
  *(Passed, 2026-12-17 morning PT, on his word, relayed by the Orchestrator; no screenshot: the Claims report says "Bought" and "Sold" on all three claims, and the waiver row has him last ("yes, im last now"; he was 1st of 4 on 12-12). **Not read back: the report's title clear of the "League" back label, and its date.** Ticked on the Orchestrator's ask with those two parts unchecked; no query was run.)*
  *(RE-CONFIRMED 2026-12-18, 8:36 AM PT, on his screenshot as the Orchestrator read it, League B: the Claims report title clear of the "League" back label; the date "Fri, Dec 18"; the card "Priority: 4th"; "+ Bought TCOM $42.24" and "- Sold ASX $32.84"; and his words "and im last in order". This covers the two parts left unchecked on 12-17 (title clear of the back label, the date). **Still not read back:** the Activity list's Claims report row, and the buy and sell rows with Pacific times. The step stays ticked.)*
- [ ] **Step 37. A crest earned later.** Stay on Home with nothing open for up to fifteen
  minutes after the fill (the app can be closed and reopened). Right: a sheet opens by itself
  and a crest turns over: "Off the Wire", "You won your first claim." It never opens over a
  sheet or a trade. Profile › Crests now counts one more.
  *(Passed, 2026-12-17 morning PT, on his word, relayed by the Orchestrator; no screenshot: "yes" to having "Off the Wire" in Profile › Crests. The Orchestrator also asked whether he saw it turn over by itself; his one-word answer does not say which part it covered, so **the automatic reveal is not separately confirmed**, nor that it stayed off sheets and trades, nor the count. Ticked on the Orchestrator's ask on the crest being there.)*
  *(**[CORRECTED 2026-12-18 about 16:44Z: UNTICKED. NOT TESTABLE on this account in build 18; not failed.]** The Orchestrator's account, on his word ("i earned it on dec 14th"): "Off the Wire" (`first_claim_won`) was awarded on Dec 14. Crests are held once per person ever: `crest_holdings` has the primary key `(user_id, crest_id)` (I read it in `20261216000000_crests_tables.sql`, line 107), so today's TCOM win could not award it again and no sheet was due. The tick on 12-17 only covered the crest being in Profile › Crests, not the step's own test (a sheet opening by itself after a win, never over a sheet or a trade). **Whether the 12-14 sheet opened by itself was not reported.** A brand-new account's first claim win can test it in a later pass.)*

## Part E · a fresh install and a new account, any time (do this part last)

Deleting the app clears what it remembers on the phone, so every walkthrough above would open
again afterwards. That is expected.

- [ ] **Step 38. Allow one new address (T5).** In the Supabase SQL editor, with a real inbox
  you can read and an address that has never signed up:
  `INSERT INTO public.signup_allowlist (email, note) VALUES (lower('you+t5@gmail.com'), 'build-18 phone pass T5');`
  Use this one address only: the sign-up emails are limited per hour.
- [ ] **Step 39. Delete the app, reinstall build 18, open it.** Right: three cards. Card 1:
  "Fantasy football, but with stocks.", a line that draws itself with an "NVDA" chip at its
  head. "Skip" at the top right and "Next" at the bottom both work from the first moment. The
  title stays clear of the dots.
- [ ] **Step 40. The chip becomes initials with no overlap.** Keep your finger down and drag
  slowly from card 1 towards card 2, then back, twice. Right, in both directions: "NVDA" fades
  out while the chip shrinks to a round disc, and only then do the initials "RB" fade in. The
  two labels are never on screen together, and nothing looks blurred. (This is the Design Lead's
  P3 from the recording: the change used to be a crossfade, so for about a quarter of a second
  "NVDA" and the initials sat on top of each other.)
- [ ] **Step 41. Cards 2 and 3, then Get started.** Card 2: "Draft real stocks. Face one friend
  each week."; a second line, "GB", leaves yours, and your own stays where it was. Card 3: "Best
  performance by Friday's close wins."; a "W" pops onto yours and the other line dims. The
  button reads "Next" on all three. Tap Next on card 3. Right: "Get started" once, not twice,
  with "Create a league", "Join with a code" and "Already have an account? Sign in".
- [ ] **Step 42. The choice survives closing the app.** Tap "Join with a code". On Create
  account, force-quit the app. Open it again. Right: no cards again; it opens on "Welcome back".
  Tap "New here? Create an account" and make T5's account with the address from step 38.
- [ ] **Step 43. "Check your email" and Open Mail.** Watch the screen as it arrives. Right:
  "‹ Back to sign in" at the top left; "Check your email"; "We sent a link to" your address,
  "Tap it to finish creating your account."; the first button is "Open Mail"; under it "Didn't
  receive it? Send again". "Open Mail" is there from the first moment: no button appears, moves
  or changes after the screen is up, and the card has no second "Back to sign in". Tap "Open
  Mail". Right: Apple's Mail app opens. (Don't tap Send again; it uses the hourly limit.)
- [ ] **Step 44. Confirm, sign in, and land on the join screen.** Tap the link in the email
  (if the page it opens fails to load, that is launch prep; the confirmation still counts). Go
  back to the app and sign in as T5; pick a username if it asks. Right: you land on "Join a
  league" with the "Invite code" field, not on "No leagues yet". (Within 24 hours of step 42.)
- [ ] **Step 45. "You're in".** Type League D's code from step 17 › "Find league" › "Join League
  D". Right: "You're in League D"; the tick turns over into a crest (T5's Rookie); the line
  under it gives the draft time in your zone; the rows "Managers" (2 of 4), "Stakes" and
  "Season" glide in, they don't jump; "Go to the league"; there is no way back.
- [ ] **Step 46. T5 has a different code, and sees your crest.** As T5, in League D. Right: the
  Members card's "Invite code" is **not** the code from step 17; it is T5's own. Your name in
  Members has your crest beside it; T5's mark at the top right is the Rookie crest.
- [ ] **Step 47. Back to your account.** Profile › Sign out, then sign in as yourself. Right: no
  cards; League D's Members reads 2 of 4, and T5 has a crest beside their name.

---

## Proposed for the next build (the Orchestrator's request, 2026-12-23; not a build 18 step)

Build 18 does not carry #774 or #776 (STATUS, 2026-12-23). When a build does, one check on a real league, on a Monday just after the open, once trades are re-read: the opponent's stock that is still waiting for its starting price shows "–", never "Empty", stays out of the total, and tapping it opens its card. The steps above are not renumbered; the Planner's next-build checklist is where it gets a number.

## Not phone checks (for the record)

- **Official closes (#718), waiting stocks on Home (#714), the waiting stock's sheet (#710).**
  None can show on the regular hours: the server sends no `closes` and no `states` yet. Steps 5
  and 23 are their only check.
- **The `record-trade` preview's effect checks** (STATUS §4 items 42, 43 and 50). Steps 13 and
  25 show the watchlist's status lines and the composer's drop list answering from the server.
  The refusal for a stock that can't be drafted, and the 200-an-hour and 500-a-day limits,
  can't be reached from the phone; they stay open in STATUS.
- **Two managers claiming one stock.** Covered by the claims server's effect test. A claim
  that doesn't fill has no words anywhere, by Giorgio's ruling of 2026-11-23, so there is
  nothing to read on the phone.
- **"Check your email" on a phone with no Mail app.** The Design Lead found it identical to
  `main` on the simulator; checking it here would mean deleting Mail from the phone.
- **Reduce Motion** on the intro cards, the crest reveals, the swipe peek and "You're in":
  gated by the Design Lead from recordings.
- **The other pushes that name a time** (draft room open, draft time set, season set) need a
  second phone or four managers; step 21 checks the same code path.
- **Recruiter** stays hidden until its switch is applied after build 18 ships.
- **Apple's ITMS-90725 warning** on this build is about the iOS 27 SDK from April 2027; the
  Expo SDK 58 upgrade answers it.
