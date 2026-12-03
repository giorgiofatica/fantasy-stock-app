# Personal invites

**Status:** Approved by Giorgio, 2026-12-03 (typed in the Planner's chat: "approved, yes to
both lines"). Written by the Planner the same day. Nothing here is merged, applied or deployed. The
server (workstream 1) is built by its worker and handed off on an unpushed branch, not yet
verified by the Orchestrator; nothing of the app side has been reported built (Recorder,
2026-12-03; see `docs/STATUS.md` §1 and item 55 for the current state). The server's
build spec (workstream 1) is written:
[`2026-12-03-personal-invites-build-spec.md`](2026-12-03-personal-invites-build-spec.md).
Three sentences below were corrected when it was written (marked "Corrected"); none changes
anything a manager sees.

**What it is for:** the app cannot tell whose invite a new manager used. A league has one
invite code, every member can share it, and a join does not record who shared it. Two
things follow today: the Recruiter crest cannot be given, and the invite page names the
commissioner whoever sent the link.

**The rulings this plan carries out** (all 2026-12-03, typed in the Planner's chat; the
full record is in `docs/PRODUCT_RULES.md`, Onboarding, under the crest list):

1. Recruiter is earned through a personal invite: "A".
2. "other 20 now and we work on the invite system in conjuction": the 20 crests do not
   wait for this, and this is not put off until they are out.
3. Each member has their own code and link: "A". The screen looks as it does today; only
   the code's value differs from one member to the next. His share sentence ("Join my
   league with code ...") is unchanged.

**Two readings of the Planner's, told to him and not objected to:** links and codes already
sent keep working, and a join through a league's old code credits nobody; a takeover link
counts, so someone joining through a commissioner's takeover link is a friend joining from
that commissioner's invite.

**Facts this plan stands on:** the Researcher's
`docs/research/2026-11-25-crests-awards-feasibility-2.md` (the section on "A friend
joined"), and the Planner's own reading of `main` @ `b2128d12` and later. File and line
references are to `main` on 2026-12-03.

## 1. Where we are today

- **One code per league.** `leagues.invite_code`, ten characters, made on the phone
  (`apps/mobile/lib/inviteCode.ts`). Every member's phone reads it from the league's row and
  shows it; Share sends "Join my league with code {code}" and the link
  (`apps/mobile/lib/invite/inviteLink.ts:46`). Four places call Share: the screen after
  creating a league, League settings, the pre-draft card on Home, and the draft's
  auto-start helper.
- **A join does not know the sender.** `join_league_by_code`
  (`20261128000000_reconfirm_clears_at_four.sql:275`) finds the league by
  `leagues.invite_code` first, then by a `league_invites` row of kind `invite`. Neither
  path records who shared the code.
- **The invite page names the commissioner.** `invite_preview_lookup`
  (`20261125000008_takeover_codes_not_join_codes.sql`) returns the commissioner's username
  as "inviter" for any code of the league. The app already has words for a link with no
  known sender: "You're invited to {league}" (`apps/mobile/lib/invite/arrivalView.ts:11`).
- **`league_invites` is not the home for personal codes.** It has two client policies
  today, both for the commissioner: read every row of the league, and insert rows of kind
  `invite`. A member's personal code kept there could be read by the commissioner. No
  client can update or delete a row there; accepts go through `join_league_by_code`. The
  new table goes one step further: no client policy at all. *Corrected 2026-12-03:* an
  earlier draft said any member could mark an invite row accepted. That policy
  (`league_invites_update_accept`, July) was dropped by
  `20260717000000_drop_i7_league_invites_accept.sql`, and the live snapshot of 2026-12-01
  shows it gone. The Orchestrator checked it; the Planner confirmed it by reading both.
- **Takeover codes** are `league_invites` rows of kind `takeover`, made by the commissioner
  (`20261125000006_take_over_team.sql`). The join and the preview both refuse them as
  ordinary invite codes, on purpose.
- **The crest is waiting.** `crests.friend_joined` exists with `awardable = false`
  (`20261216000000_crests_tables.sql:75`): the server lists it and never gives it, and the
  app does not show it.

## 2. The design

### 2a. A member's code

- A new table, `league_member_invites`: one row per league and member, holding that
  member's code. Row level security on, **no policy for any app role at all**: no client
  reads it or writes it. It is touched only by the functions below.
- A member gets their code from one function, `my_league_invite(p_league_id)`. It answers
  for the signed-in caller only (it takes no user id, so nobody can ask for someone
  else's), only if the caller is a human member of that league, and it makes the code the
  first time it is asked. Asking again returns the same code.
- The code is made on the server, from the same 32-letter alphabet and the same length as
  a league's code, so it looks the same on screen.
- **One code can never mean two things.** A member's code must never equal any league's
  code, any `league_invites` code, or another member's code, now or later. The database
  never lets the clash exist, in either direction. *Corrected 2026-12-03 (security
  review):* a code the server makes is refused if it clashes; a code sent by a phone, for
  a new league, is always replaced by one the server makes, so that nobody can learn which
  codes are live by trying them. Creating a league can no longer fail on a clash. A length or a prefix that sets them apart is not enough by
  itself: the screen is to look as it does today.
- A member's code works for as long as they are a member of that league. It is checked
  **at the moment of the join**, against the member list: a code whose owner has left,
  been removed or deleted their account lets nobody in. *Corrected 2026-12-03 (build
  spec):* the code's row carries no status of its own. An earlier draft retired the row
  when its owner left; that would have been a second answer to the same question, and the
  two could disagree. A member who leaves and comes back before the draft has the same
  code again.
- A code is reusable. It is not used up by the first friend.

### 2b. A join through a member's code

- `join_league_by_code` looks a code up in this order: a league's code, an old
  `league_invites` code of kind `invite`, a member's code. Every existing refusal stays as
  it is (full, draft started, room open, already a member, season over). The league row
  lock that makes two joins for the last seat safe stays.
- When the code is a member's, the join also writes one **credit**: this league, this new
  manager, invited by that member, at this time. The credit is written in the same
  transaction as the membership, so there is never a join without its credit or a credit
  without its join. It is kept in its own table, with no client access, and it is not
  deleted when the new manager later leaves.
- A join through a league's old code or an old `league_invites` code writes no credit.
- `take_over_team` writes a credit to the commissioner whose takeover link was used.
- Nothing new is shown anywhere about who invited whom. That was not asked for.

### 2c. The crest

- Recruiter is given to the inviter when a credit exists where the inviter is a human
  other than the new manager, and the new manager is not a bot.
- It is given by the crests' sweep, in a step of its own that reads the credits. It can be
  run again at any time and gives nothing twice, so a crest that failed to be given at the
  moment of the join is given on the next run (every ten minutes). The join itself never
  fails because of a crest. *Corrected 2026-12-03 (build spec):* an earlier draft named
  the per-league award function, which skips a league whose draft is not completed, and
  every invite join happens before the draft.
- It is given at the join and never taken back: a friend who leaves before the draft does
  not undo it.
- One held migration sets `awardable` to true, and from then the server gives it.
  *Corrected 2026-12-03 (build spec):* the app could not read that flag. The build spec
  adds one small read so it can: the app knows Recruiter from build 18, hides it, and
  shows it locked with the count at 21 from the day the flag is set, with no new app
  build.
- Nothing is given for the past. No earlier join can be attributed.

### 2d. The invite page

- A link or code that is a member's shows that member's username as the inviter. The page
  then says "{name} invited you to {league}", and it is true.
- A league's old code has no known sender, so the page shows no name and says "You're
  invited to {league}", words the app already has. **This changes what an old link shows
  today** (the commissioner's name). It follows the rule under Onboarding, "the inviter
  only, nobody else".
- Before sign-in the page still shows only the league's name and the inviter, and never a
  crest (his rulings). The limits on how often codes can be tried stay as they are and
  cover member codes too.
- **One consequence to know:** today only a commissioner's username can appear on a page
  seen by someone who is not signed in. After this, any member's username appears on the
  page their own link opens. The member sent that link themselves.

### 2e. The app

- The code shown and the code Share sends come from `my_league_invite`, in the four places
  that use the league's code today. Nothing else on those screens changes.
- If the code cannot be fetched, the app shows its usual "couldn't load, try again" state.
  It does **not** fall back to the league's code: that would look like success and credit
  nobody.
- The link's shape (`/join/{code}`) does not change, so the web join page and the app's
  link reader need no change.
- The Recruiter crest's name, icon and two lines are in the app before the server lets it
  be given.

## 3. Security

This is security work: a code lets its holder into a league. It is built on Opus and goes
to both reviewers before it is handed back.

- No client can read or write a member's code except its own, through one function that
  answers for the caller only. Checked by test: another member, the commissioner, a
  signed-out caller and a member of a different league each get nothing.
- Every new function is locked down by name for `anon` and, where it is server-only, for
  `authenticated`, and the result is shown by `proacl`, not assumed (CLAUDE.md, Postgres
  function grants).
- A takeover code never joins as an invite code, and a member's code never takes over a
  seat. Every place that reads a code is listed and checked on purpose.
- The existing `league_invites` policies are not widened, and not touched.
- More codes per league means more valid codes to guess. A member's code is never
  shorter or drawn from fewer letters than a league's code is today (ten characters from
  32 letters). The limits on wrong tries at the invite page cover member codes. The build
  spec states what limits the join itself has today, and they must cover member codes
  too; if the join has none, that is said to the reviewers, not left unsaid.
- **The inviter is never taken from the caller.** A credit's inviter is read on the server
  from the row of the code that was used. No function takes an inviter's id as an
  argument. (`join_league_by_code` once took a forgeable user id; CLAUDE.md, Postgres
  function grants.)
- **An old code has no owner.** A league's own code, and an old `league_invites` code of
  kind `invite`, resolve to "no inviter": no credit, and no name on the invite page. They
  never resolve to the commissioner. A credit to a commissioner comes only from that
  commissioner's own member code or their takeover link.
- A manager could make spare accounts to earn Recruiter. It is a crest with no money
  value; this plan does not try to prevent it.

## 4. Tests that must exist before hand-back

- A join through a member's code: membership and credit together, or neither.
- The owner has left, was removed, or deleted their account: the code is refused.
- A member's code from league A does not join league B.
- Two friends, one last seat, two different members' codes: one joins, one is refused as
  full, and exactly one credit is written.
- A league's old code and an old `league_invites` code still join, and write no credit.
- A code that equals another code of any kind cannot exist, in either direction; and a
  code sent by a client is always replaced, whatever it was.
- Recruiter: given once; not given for a bot, for oneself, or through an old code; given
  on a later run when the first attempt failed; not taken back when the friend leaves.
- The invite page: a member's code names that member; an old league code names nobody.
- The repo's standing checks: the migration splitter, the architecture map, a checks file
  under `docs/security/`.

## 5. Workstreams and order

| # | Workstream | Who | His steps after it |
|---|---|---|---|
| 1 | Build spec for the server | the Planner | his approval of this plan first |
| 2 | Server: the table, the two functions' changes, the credit, the award, the preview | Opus, both reviewers | `db push`, the function deploys, checks by data |
| 3 | App: the four places use the member's code; the failure state | Sonnet, Design Lead gate | none (in an app build) |
| 4 | Switch Recruiter on | with 2 or after it | one migration, once the app build that knows Recruiter is out |

Release order: the server first, then the app build, then the switch. An older app on the
new server keeps sharing the league's code, which keeps working and credits nobody, so
nothing breaks in between.

## 6. Still his to decide

1. ~~Recruiter's two lines.~~ **Approved 2026-12-03** ("yes to both lines"), fixed words
   as he ruled: "A friend joined from your invite." when held, and "Have a friend join
   from your invite." when locked.
2. **Which app build carries the app side.** The Orchestrator's to propose with the build
   18 order.

## 7. Not in this plan

- Showing who invited whom, anywhere.
- Letting a member replace their own code. Not asked for; it can be added later without
  changing this design.
- Retiring the league's own code. It keeps working.
- Any change to takeover links beyond the credit.
