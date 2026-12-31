# Claims report: one card per claim, numbered in the order served

Status: the Planner's plan, 2026-12-30, from Giorgio's pick the same day. Built the same
day (`feat/claims-report-one-card`, at `20532b8b`; read by the Planner and as planned).
On main as pull request 827 (`768d0468`), merged 2026-12-30; the Design Lead passed
the captures (the Orchestrator's account). In no build yet.
For the Orchestrator. The app only: no migration, no function, no deploy.

## What he ruled

`docs/PRODUCT_RULES.md`, Trading, under "What went through is shown on two screens, as
ESPN does (A)":

- 2026-12-30: "So I would take a look at how like ESPN fantasy football does the claim
  system. Let's try to model it off of that."
- 2026-12-30, on a sketch of one card per manager (A) beside one card per claim (B):
  "Yeah, let's do B. Let's keep it kind of consistent with what we've seen elsewhere."

His own ESPN Waiver Report screenshot (2026-11-23, kept outside the repo) reads
"Priority: 1st" to "6th" down the page, no number twice, and shows one team on two cards
(`docs/research/2026-12-30-espn-waiver-report-number.md`, the Researcher's branch
`research/espn-waiver-report-number` at `3f582b8b`).

## What the screen does after this

1. Every row the server returns for the date is one card, in the server's order.
2. Each card's number is its place in that list: the first card "Priority: 1st", the
   second "Priority: 2nd", and so on. No number repeats on a date and none is skipped.
3. A manager who won twice on the date has two cards. Each has its own number and its
   own Bought line, and its own Sold line when that claim named a sale.
4. The words do not change: "Priority: 1st" (2nd, 3rd...), "Bought", "Sold", "Claims
   report", the date and its list of days.

## What it does today (main `a69374af`, read by the Planner)

- `apps/mobile/lib/activity/activity.ts`, `reportCards`: one card per manager. A second
  row for the same manager is pushed onto that manager's first card. The number is the
  server's `position` on the manager's first row.
- The server's `position` is the manager's place in the waiver order at the moment that
  claim filled (`supabase/functions/claims-run/plan.ts`, `placeOf` at the win). A winner
  moves to the back at once, so the manager who was 1st and the manager who was 2nd can
  both read "Priority: 1st" on one day.
- `apps/mobile/components/game/ClaimsReportScreen.tsx:111-112`: the cards are keyed by
  `c.userId`.

## The change

- `reportCards` (`apps/mobile/lib/activity/activity.ts`): return one card per row, in
  the rows' order, with `place = ordinal(i + 1)` for the row at index `i`. A card always
  has a number, so `place` is no longer nullable. Stop reading `position` for the label;
  remove it from `ReportRow` if nothing else reads it (nothing does on `a69374af`).
- `ClaimsReportScreen.tsx`: two cards can now belong to one manager, so the key must not
  be `c.userId`. The reply carries no claim id; key by the card's index in the list.
  Update the file's header comment ("one card per manager").
- The fixture (`apps/mobile/lib/claims/seamClaims.ts`, `get_claims_report`): include a
  day on which one manager wins twice with another manager served in between, so the
  device pass and the Design Lead's captures show two cards for one manager.
- Tests (`apps/mobile/tests-deno/claims-activity.test.ts:76-81`): one card per row; the
  numbers are 1st, 2nd, 3rd by place in the list whatever `position` says; the same
  manager twice gives two cards; an empty reply gives no cards. Replace the "no place is
  guessed" case, which pinned a null number from a missing `position`.
- A screen reader hears each card with its own number, as it hears a card today.

## Why the app and not the server

`get_claims_report` already returns the date's rows in the order served
(`20270104000000_claims_report_fill_day.sql`: by the day the claim was due, then the
count of that opening's wins). The simulator judges that order as rule C13. A place in a
list that is already in the right order needs no new column, and a server count would
start again at 1 for a date's second run on the longer hours. The reply's `position` and
`served` stay as they are, unread by this screen.

## The longer hours

One date can hold two runs (Monday morning's late fills and Monday evening's run). The
cards count straight through both, so the date's numbers never repeat. This replaces the
Design Lead's accepted note that two managers can each read "1st" on such a date.

## Not in this

- The waiver order itself, who wins, and when the order resets: unchanged (rules C4, his
  2026-10-08 ruling). The Claims tab still shows the manager's place in the waiver order
  ("Waiver order", "3rd of 6").
- Activity, notifications, and the report's date list.
- Any server or simulator change. The simulator needs no new rule for the number.

## Gate

The Design Lead gates captures of a date with a two-win manager, at the default size and
the largest, Light and Dark. The card is the one the report already uses; a card with a
Bought line and no Sold line already exists (a claim paid from cash).
