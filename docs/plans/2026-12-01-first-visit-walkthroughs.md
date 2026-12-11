# A walkthrough the first time you open a screen

Status: Approved (Giorgio, 2026-12-01: "all four, approved"). Building: the app work is on the branch `feat/first-visit-walkthroughs` (`dabd866b`), verified by the Orchestrator (3,949 app tests pass; 4 of 4 mutants killed), NOT merged, no pull request, not seen on a device (the Orchestrator's account, 2026-12-02). **[SINCE 2026-12-02: the branch is at `7abcf433` and open as the DRAFT pull request #667 (3,958 app tests pass; 4 of 4 mutants killed); not mergeable until the Design Lead's on-screen gate.]** **[SINCE 2026-12-02, afternoon: the head is `6fe439d3`; the pending-hours flag is dropped, the three trading-window lines stand as written (the Planner's ruling, the Orchestrator's account); 3,958 tests pass, `tsc` 0, lint 0, 4 of 4 gate mutants killed; still a DRAFT, waiting on the simulator check and the Design Lead's gate.]** **[SINCE 2026-12-05: #667 is merged (`2193ed31`), in no build.]** **[SINCE 2026-12-10: in build 18 (`f1f11424`, submitted to TestFlight).]** **[SINCE 2026-12-11: the card was redone as one fixed square with every page filled (#724), and the "i" pop-ups as one page (#726), both merged and in no build.]**
Planner, 2026-12-01.

## Goal

The first time a manager opens a screen that works differently from fantasy football, a
few short steps tell them how it works in their own league. They can leave at any point,
and a button on that screen brings it back. The screens themselves stay short.

## Giorgio's rules

All 2026-12-01 (`docs/PRODUCT_RULES.md`, Onboarding).

- The idea, typed in the Orchestrator's chat and relayed: "when our users first open up a
  screen of the app … they should get like a little walkthrough … that they can exit out
  of, obviously, but that should pop up when they're first there … the app should know
  what kind of league format they're in, and it should kind of give them a walkthrough of
  how this works … within the rules and the confines of their league. And then there
  should be like a little information or help button in the corner so that they can
  revisit it … especially in the areas where we … deviate a bit from like traditional
  fantasy football."
- Which screens and when, typed in the Planner's chat: "yes these go into build 18,
  option one". Stocks, the draft room, Matchup and Portfolio.
- The same day, on the claim composer: "we need to explain when the user can't do
  something, but we also shouldn't assume that like we need to hold their hand through
  everything". So a walkthrough is short, and it is where the explaining lives.
- Standing: no heading with a grey explainer under it; a thing that needs explaining gets
  an information view with words and a picture and a clear way to close it; Reduce Motion
  is binding; the largest text size is a binding gate check. (It was the size on his phone
  when this was written; as of 2026-12-10 his phone is at the default size.)

## What the app already has

Read in the code on `main` at `340f1b93`.

- **An information popup** (`components/game/InfoPopup.tsx`, `lib/game/infoPopups.ts`):
  a card with a line and a picture, dots to turn the page, an x that closes it from any
  page. It is used in Create league to explain each league format, and its lines are his,
  approved as written: one for a matchup, and one each for equal dollars per pick, price
  tiers and a budget cap.
- **Tips shown once** (`lib/shell/firstTimeTipPolicy.ts`): one line on the first pre-draft
  Home about the week, and one in the first draft room about running out of time. Each is
  remembered on the phone once dismissed.

So this plan extends two things that exist: the popup gains more pages and opens by
itself once; the "shown once" memory gains more keys.

## How it works

- **When.** The first time a manager opens the screen in a league. It waits until the
  screen has loaded, so it never covers a spinner.
- **What.** Two to four pages, each one line and one picture, in the popup the app has.
  Dots turn the page, a swipe turns the page, the x closes it. It never asks a question
  and never blocks a tap that matters: closing it is always one tap.
- **For your league.** Each walkthrough has a version for each format the screen behaves
  differently in: a budget, price tiers, equal dollars per pick; with category slots or
  without. A manager sees only the version for the league they are in.
- **Once per format.** A manager who joins a second league with a different format sees
  that format's version the first time they open the screen there. The same format again
  shows nothing.
- **Bringing it back.** An information button on the screen opens the same walkthrough
  at its first page. Where it sits is the Design Lead's to draw: every tab has the same
  bar today, the league on the left and the manager's mark on the right, and that rule
  stands.
- **Remembered on the phone**, as the tips are. A new phone shows them again, once. A
  read of that memory that fails shows nothing, as the tips do: never nag because storage
  failed.

## The four

What each one covers. The lines are not written; the approved format lines are reused
where they say it already.

| Screen | Why it needs one | Covers |
|---|---|---|
| Stocks | In fantasy football you add a player when you like. Here it depends on the hour. | Buy while the market is open; claim while it is closed, settled the next morning in waiver order; what you drop to make room; your league's rule (the budget, or the tier) |
| Draft room | A pick has a rule that depends on the league. | How a pick works in your format; what happens when your clock runs out |
| Matchup | Points do not add up game by game. | Your week runs Monday's open to Friday's close; the bigger dollar gain wins |
| Portfolio | Selling does something different in each format. | What a sale does here: cash back to the budget, a slot freed, or proceeds to reinvest |

**The two tips fold in.** The week line becomes part of Matchup's walkthrough and the
out-of-time line part of the draft room's, with the same words. They stop appearing as
lines on the screen, so nothing is explained twice.

## Words

Every line is his to approve. Reused, already approved as written: the four format lines
in the information popup; "Your week runs Monday's open to Friday's close. Best
performance wins."; "Out of time? We pick for you: your queue first, then the best stock
that fits your league's rules." New ones come on the Design Lead's boards, and the count
of new words is shown on each board so that it can be seen to be small.

## Open questions

1. ANSWERED 2026-12-01: all four, in build 18 ("all four, approved").
2. ANSWERED 2026-12-01 (`#call-walkthrough-form`: "pop up A, info C"): the walkthrough
   is the popup as it is; the button is an "i" in the top bar, left of the manager's
   mark, on the tabs that have a walkthrough and in the same corner of the draft room.
   The league and the mark do not move between tabs. Still the Design Lead's, per screen:
   what the pictures show, and the words.

## Scope

**In:** the four walkthroughs, one version per format; opening once; the button that
brings each back; folding in the two tips.

**Out:** a tour that points at parts of the screen; anything on League or Home; anything
before a manager has a league; the three cards on a cold install; a walkthrough for
crests (the Crests screen explains itself when a crest is tapped).

## Risks

- **It grows.** Four screens times several formats is a dozen versions. Each stays two to
  four pages, and a version exists only where the screen truly behaves differently.
- **It gets in the way.** A popup on a first visit is a tap between a manager and what
  they came to do. So it opens only after the screen has loaded, never in the middle of
  an action (never over a draft pick being made, never over a buy being reviewed), and in
  the draft room it waits for a moment that is not the manager's turn.
- **The wrong version.** A walkthrough that explains a budget to a tier league is worse
  than none. The version is chosen from the league's own settings by one function, and a
  test covers every format.
- **Build 18 gets later.** Twelve versions to draw, word and approve is real work on top
  of the claims app. If the boards run long, that comes back to him as a question, not a
  quiet delay.

## Workstreams

With Part 3 of the Stocks tab, before build 18. The Orchestrator sets the order.

| # | Workstream | Model | His steps after it |
|---|---|---|---|
| 1 | Boards: the walkthrough's form and the button, then each screen's pages and words, per format | Design Lead | his picks and his words |
| 2 | Build: the popup with more pages and opening once; the per-format choice; the button; the two tips folded in | Sonnet, Design Lead gate | none (in build 18) |

## Done means

1. A new manager opening Stocks, the draft room, Matchup or Portfolio for the first time
   in a league sees that screen's walkthrough for that league's format, once.
2. Closing it takes one tap from any page, and the screen underneath is as it was.
3. The information button opens the same walkthrough again.
4. A second league with the same format shows nothing; one with a different format shows
   that format's version.
5. In the draft room it never opens by itself on the manager's own turn. (Wording put
   right 2026-12-05 after the review of PR #667 asked: the line was about the automatic
   open, as Risks says, "it waits for a moment that is not the manager's turn". A tap on
   the "i" opens it at any time, the manager's own turn included: "Bringing it back" has
   no exception, the board he approved shows the "i" in the bar on his turn, and one tap
   closes it. The Planner's reading of its own line, his to overrule.)
6. The two old tips no longer appear as lines on Home and in the draft room.
7. Checked in both themes, at the largest text size, with Reduce Motion on.
