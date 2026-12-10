# Build spec: personal invites (server)

**Status:** Built, merged (#685, #687) and live since 2026-12-03 (Recorder). When written:
ready for a worker. It carries out an approved plan: Giorgio approved
[`2026-12-03-personal-invites.md`](2026-12-03-personal-invites.md) on 2026-12-03 ("approved,
yes to both lines"). Written by the Planner the same day. It specifies workstream 2 of that
plan (the server) and the hold on workstream 4 (switching Recruiter on).

**Read first:** the plan above, and CLAUDE.md's sections on Postgres function grants,
partial state, and success signals. Code references are `main` @ `d119efca`. Start every
`CREATE OR REPLACE` from the **newest** definition on `main` at the time of building, found
by grep, not from the line numbers here.

**What this builds:** each member's own invite code; a join that records whose code was
used; the Recruiter crest's award path (switched off until the app knows the crest); and an
invite page that names the member who sent the link. One migration and one function deploy
(`preview-league`).

**What it does not build:** any app change (workstream 3); the switch (workstream 4, one
held migration, written here and parked); anything that shows who invited whom.

**Two corrections to the plan's wording, found while reading the code.** Neither changes
anything a manager sees. The plan file is corrected in the same commit as this spec.

1. *The plan said a member's code row is "retired when its owner leaves".* This spec gives
   the row **no status at all**. Whether a code works is read from the member list at the
   moment it is used, and from nowhere else. A status on the row would be a second answer to
   the same question, and the two could disagree (CLAUDE.md, partial state). A member who
   leaves and comes back before the draft has the same code again.
2. *The plan said Recruiter is given by "the crests' own award function".* `award_crests`
   returns early for a league whose draft is not completed
   (`20261216000003_crests_award.sql:477`), and **every invite join happens before the
   draft**. So Recruiter is given by the crests' **sweep** instead, in a step of its own
   that looks at credits and not at leagues (section 5). It keeps what the plan promised:
   it can run again at any time and gives nothing twice, and the join never fails because
   of a crest.

## 1. The model

A code that lets someone into a league is one of four kinds, and after this build each is
read in exactly one place:

| Kind | Where it lives | Who it credits | Who the invite page names |
|---|---|---|---|
| A league's own code | `leagues.invite_code` | nobody | nobody |
| An old invite row | `league_invites`, `kind = 'invite'` | nobody | nobody |
| **A member's code (new)** | `league_member_invites` | that member | that member |
| A takeover code | `league_invites`, `kind = 'takeover'` | the commissioner who made it | unchanged |

The first three join through `join_league_by_code`. The fourth takes over a seat through
`take_over_team` and is never read by the join or by either invite preview. That separation
exists today (`20261125000008`) and must still hold after this build.

**The inviter always comes from the row of the code that was used.** No function takes an
inviter's id as an argument, and none reads it from the caller.

## 2. Data

### 2a. `league_member_invites`

| Column | Type | Notes |
|---|---|---|
| `league_id` | `uuid not null` | references `leagues(id) on delete cascade` |
| `user_id` | `uuid not null` | references `user_profiles(id) on delete cascade` |
| `code` | `text not null unique` | `check (code ~ '^[A-HJ-NP-Z2-9]{10}$')` |
| `created_at` | `timestamptz not null default now()` | |

Primary key `(league_id, user_id)`. No status column, no expiry.

The cascade from `user_profiles` is how account deletion removes a member's codes:
`scrub_deleted_manager` deletes the profile, so it is **not** re-created (the same choice
`crest_holdings` made, `20261216000000_crests_tables.sql:18`).

### 2b. `league_invite_credits`

| Column | Type | Notes |
|---|---|---|
| `id` | `bigint generated always as identity primary key` | |
| `league_id` | `uuid` | references `leagues(id) on delete set null` |
| `joiner_id` | `uuid not null` | **no foreign key** |
| `inviter_id` | `uuid not null` | references `user_profiles(id) on delete cascade` |
| `source` | `text not null` | `check (source in ('member_code', 'takeover'))` |
| `created_at` | `timestamptz not null default now()` | |

`check (inviter_id <> joiner_id)`.

Why the keys differ. A credit is the fact "a friend joined from your invite", and Giorgio's
rule is that it is never taken back. So it must outlive the friend leaving, the friend
deleting their account (no key on `joiner_id`), and the league being deleted before its
draft (`set null`, not cascade). It goes only when the **inviter's** account goes.

### 2c. Access

Both tables: row level security on, **no policy for any role**, and
`revoke all ... from public, anon, authenticated, service_role`. Supabase's default
privileges grant new tables to all three API roles, so the revoke is by name and the result
is shown by `relacl`, not assumed. Not even `service_role` reads them directly: every read
and write goes through the functions below. (Same shape as `takeover_guess_limits`,
`20261125000006`.)

### 2d. One code never means two things

A member's code must never equal a league's code or a `league_invites` code, and the other
way round. Each table keeps its own unique constraint; this adds the check **across** them.
It works in two ways, by who chose the code.

**A code the server made** (a member's code, a takeover code, a renewed league's code, any
write by a definer function or the service role, and every update):

- A trigger on each of the three tables, `before insert or update of` its code column. It
  takes `pg_advisory_xact_lock(hashtextextended('join-code:' || <the code>, 0))`, then
  raises `unique_violation` (errcode `23505`) if the code exists in either of the other two
  tables.
- The lock is why this is safe: without it, two transactions writing the same code into two
  different tables at the same moment would each look, see nothing, and both commit.
  **Untested guard:** PGlite has one connection, so no suite can stage that race. Say so in
  the header, as the sweep's header does for its own lock.
- `security definer`, `search_path` pinned: the person creating a league cannot read
  `league_member_invites`, and the trigger must. Execute revoked from every role.
- Write it as one function per table, or one function that branches with `IF` on
  `tg_table_name`. **Never a `CASE` over `NEW` fields:** PL/pgSQL prepares a `CASE` as one
  expression, so it raises on the tables that lack the field (the comment inside
  `crests_enqueue`, `20261216000004:54`).
- `_renewal_invite_code()` (`20261115000003:35`) is the server's one code generator. It is
  re-created with a third `not exists` (member codes), and it makes member codes too. Its
  three existing callers get the wider check for free.

**A code a client chose** (decided 2026-12-03, after the security reviewer rated the first
draft of this section a MEDIUM blocker). Two paths let a signed-in user send a code of
their own choosing: a direct insert into `leagues`, and a direct insert into
`league_invites` of kind `invite`. On those two paths **the server never keeps the code it
was sent. It always stores one from the generator.**

- Why: refusing a clash would tell any signed-in user that the code they sent is live,
  whatever kind it is, a takeover code included. Each try would be free and uncounted, so
  it would go round the takeover limiter, whose whole point is to bound the tries.
- Why **always**, and not only on a clash (the Planner's amendment to the Orchestrator's
  "fix A"): every client reads the stored code back, so replacing only on a clash tells
  the sender exactly what the error told them, "the code you sent is in use", by the code
  coming back different. Replaced every time, the answer is the same whatever was sent.
- "A direct client write" is `current_user in ('anon', 'authenticated')`, tested in a
  `security invoker` trigger function, the way `enforce_leagues_server_columns` does it
  (`20261205000100:146`). A definer function runs as its owner and keeps the code it made:
  `run_it_back` returns its own `v_code`, so its code must not be swapped under it.
- The generator is not executable by `authenticated`, and must stay that way. One shape
  that needs no new grant: the invoker trigger sets the code to null on a direct client
  insert, and a later definer trigger fills any null from the generator (`before` triggers
  run before the `not null` check). The worker may choose another shape; the two
  constraints are this bullet's first sentence and the one above.
- What a client sees: creating a league can no longer fail on a clash, and the code is the
  server's. Every client already shows the stored code, checked on `main` and on build 17
  (`6bc490db`): `apps/mobile/app/create-league.tsx:257`, and on the web
  `apps/web/src/hooks/useLeagues.js:143` (league) and `:222` (invite row).
- No client can change a code afterwards: `invite_code` is a server column on update
  (`20261205000100:173`), and `league_invites` has no update policy.
- This also closes a hole that was there before this work: a commissioner could test
  takeover codes by inserting `league_invites` rows of kind `invite`.

## 3. A member's code: `my_league_invite(p_league_id uuid) returns jsonb`

`security definer`, `search_path = public, pg_temp`. The caller is `auth.uid()`; the
function takes no user id.

- No caller: raise `42501`.
- The league does not exist, **or** the caller has no `league_members` row there with
  `deleted_at is null` (compare `lower(user_id)`): the **same** answer for both,
  `{"status":"refused","reason":"not_member"}`. No existence oracle.
- The caller is in `account_deletions`, or has no `user_profiles` row: refused, never a raw
  foreign-key error.
- Otherwise: return the caller's row if there is one. If not, make a code with the
  generator, `insert ... on conflict (league_id, user_id) do nothing`, and read the row
  back, so two calls at once from two phones get the same code. A `23505` on the code is
  retried a bounded number of times.
- Answer: `{"status":"ok","code":"..."}` and nothing else.

Grants: `revoke all ... from public, anon, service_role`; `grant execute ... to
authenticated`. Shown by `proacl`.

It answers for any live member, whatever the league's state. Whether Share is offered is
the app's rule today (`inviteShareShownFor`), and the join refuses on its own.

## 4. The join

### 4a. One resolver

Today the lookup "league code first, else an invite row" is written out twice in SQL
(`join_league_by_code`, `invite_preview_lookup`) and a third time in TypeScript
(`preview-league/index.ts:79`). Add one internal function, for example
`_join_code_resolve(p_code text)`, returning the kind (`league`, `invite`, `member`), the
league id, the `league_invites` id when there is one, and the code owner's id when the kind
is `member`. Order: a league's code, then `league_invites` with `kind = 'invite'`, then a
member's code. It never returns a takeover row. Internal: execute revoked from every role.
Both SQL callers use it.

### 4b. `join_league_by_code`

Re-created from the newest body (`20261128000000:275`). The diff is these three things and
nothing else; the reviewers diff the body against the previous one.

1. The code is resolved by the resolver.
2. **Under the league row lock**, where `invite_expired` is checked today: when the kind is
   `member`, the owner must have a `league_members` row in that league with
   `deleted_at is null`. If not, the answer is `invalid_code`, exactly as for a code that
   never existed. This is the check that matters; nothing else decides whether a member's
   code works.
3. After the membership insert, when the kind is `member`: one `league_invite_credits` row
   (this league, the joiner, the owner, `member_code`). It is **not** wrapped in an
   exception block. If it fails, the join fails and the membership is rolled back with it:
   together or neither (the plan, 2b).

Things to hold:

- Every existing refusal, its order and its wording stay. The lock stays.
- A member using their own code is refused as `already_member` before any write. The
  `check (inviter_id <> joiner_id)` is the backstop.
- The joiner's id arrives as text. Cast it with the test-then-cast helper (`_crest_uuid`,
  `20261216000001:55`), not a bare `::uuid` beside a regex (the two are not ordered).
- The function has a `unique_violation` handler that reports a duplicate membership. Make
  sure nothing added here can raise `23505` inside its scope and be reported as
  `already_member`.
- Grants unchanged (`service_role` only). `CREATE OR REPLACE` does not reset privileges in
  either direction: show `proacl`.

`join-league` (the edge function) needs **no change**: it passes any non-takeover code to
this function (`join-league/index.ts:187`). Confirm that by reading it, and say so in the
hand-off.

### 4c. `take_over_team`

Re-created from the newest body (`20261125000006:458`) with one added statement, after the
invite is marked accepted: a credit (this league, the new manager, the **`inviter_id` of the
takeover invite row that was used**, `takeover`).

- The inviter is the commissioner who made the link, read from the invite row. It is not
  "the league's commissioner now": the role may have been handed on in between.
- Written only when that inviter still has a profile, is not in `account_deletions`, and is
  not the new manager. A takeover whose link-maker is gone writes no credit and still
  succeeds.
- `inviter_id` on `league_invites` is text: the same test-then-cast helper.
- *For the reviewers:* the insert is in the takeover's transaction and not swallowed. The
  alternative is a `begin ... exception` block so a credit can never fail a takeover. The
  Planner's recommendation is as written, because the conditions above remove the known
  ways it could fail. It is the reviewers' call.

The whole existing takeover suite must pass unchanged.

## 5. Recruiter

`crests.friend_joined` stays `awardable = false` in this migration.

**The step.** `crest_award_sweep` (`20261216000004:113`) is re-created with one added step
beside the standard crest's top-up: give `friend_joined` to every profile that is the
`inviter_id` of at least one credit, is not in `account_deletions`, and does not hold it,
**where the crest is awardable**. One `insert ... select ... on conflict (user_id,
crest_id) do nothing`, `source = 'award'`. The holding's league columns come from that
inviter's earliest credit when its league still exists, else null.

- It reads credits, not leagues, so it reaches a league that has not drafted, a league that
  was deleted, and a friend who has since left.
- It compares the whole expected set against holdings on every run. That is what makes a
  missed award heal on the next run (every ten minutes), with no queue to lose.
- It sits in its **own** `begin ... exception` block. An error in it must not stop the
  leagues' awards, and must not be silent: the sweep's return value gains
  `"recruiter": {"given": n}` or `{"error": "<sqlstate>"}`.
- A joiner can never be a bot: bots are `bot-N`, never sign in, and `joiner_id` is a uuid.
  The type is the guard; no bot test is added to the SQL.
- "Given at the join" therefore means within one sweep, as for every crest the sweep gives.

**`awardable` is read in exactly one other place,** the award's write
(`20261216000003:841`). The app cannot read it today: `crests` has no client grant and no
function returns it. The set of crests, their words and art live in the app.

**How the app learns Recruiter can be given (added 2026-12-03).** Giorgio ruled the same
day that the crest screens go in build 18 ("crests should be in build 18"), which will be
out before the switch. His standing rule for the time before it: "the app does not show
it, and the collection counts 20". So build 18 knows Recruiter and hides it, and it needs
a way to stop hiding it that is not another app build.

- Add `crests_awardable() returns text[]`: the ids in `crests` with `awardable = true`.
  `security definer`, `stable`, `search_path` pinned. `revoke all ... from public, anon,
  service_role`; `grant execute ... to authenticated`. It returns ids only, the same for
  every caller.
- The app shows Recruiter, locked or held, and counts 21, **only when** the answer
  contains `friend_joined`. An error, or the function not existing yet (build 18 may be
  out before this migration is applied), means hidden and 20. It fails towards hidden.
- So the switch needs no app build: the held migration flips the flag, the server starts
  giving, and the same flag makes the crest appear.

**The switch (workstream 4), written now and parked.** One migration:
`update public.crests set awardable = true where id = 'friend_joined';`. It goes in
`supabase/migrations/deferred/`, with its precondition in that directory's README: *an app
build that knows Recruiter (name, icon, both lines), reads `crests_awardable`, and shares
each member's own code is out.* Without the last part the crest would show locked while
only a takeover link could earn it. A header comment holds nothing (`db push` applies every file in
`supabase/migrations/`); the directory does. When it is applied, the next sweep gives
Recruiter to everyone with a credit since this build went live.

## 6. The invite page

### 6a. `invite_preview_lookup` (no sign-in)

Re-created from the newest body (`20261125000008:149`):

- The code is resolved by the resolver.
- Kind `member`, owner a live member: `inviter` is the **owner's** username.
- Kind `member`, owner not a live member: the same answer as a code that never existed, and
  **counted as a miss** by the limiter in the same way. A dead code must not be tellable
  from an unknown one.
- Kind `league` or `invite`: `inviter` is null. **This changes today's answer**, which is
  the commissioner's username. It is the plan's section 2d and Giorgio's rule "the inviter
  only, nobody else".
- The limiter, the shape check on the code, and every returned field stay as they are. No
  crest is ever returned.

`invite-preview` (the edge function) should need no change. Confirm `respond.ts` passes a
null inviter through for a found league, and say so.

### 6b. `preview-league` (signed in)

This function resolves codes itself with the service key (`index.ts:79`). The service role
cannot read `league_member_invites`, on purpose, so:

- Add one function for it, service-role only, for example
  `member_invite_resolve(p_code text) returns jsonb`: the league id and the owner's id when
  the code is a member's and the owner is a live member; null otherwise.
- `preview-league` calls it after its two existing lookups miss. **Destructure and check
  `{ data, error }`** (CLAUDE.md, success signals #5): an error is the function's generic
  500, never "invalid code".
- The inviter is the owner's username for a member's code, through the existing reader in
  `inviter.ts`. For a league's code or an old invite row it is **null**: stop passing
  `league.commissioner_id`.
- A dead member's code reads as `invalid_code`, with no league name.
- Change only `preview-league`'s own files. Nothing under `_shared/`, and no file another
  function imports. `supabase/tests/preview_league_names_nobody.test.ts` must keep proving
  that the handler itself looks nobody up.

## 7. What limits the join today

The plan requires this to be stated, not left unsaid.

- **`join-league`:** 10 tries a minute per signed-in user and 30 a minute per IP
  (`check_and_bump_rate_limit`). It **fails open**: if the limiter errors, the join goes
  ahead. There is no count of wrong codes in the database for ordinary join codes.
- **By contrast:** takeover codes have a per-user lockout after 10 misses an hour and a
  ceiling for everyone, checked in SQL, failing closed. The no-sign-in invite page counts
  misses per IP and for everyone in SQL.
- **What that means for member codes.** A code is 10 characters from 32 letters: 2^50,
  about 1.1 × 10^15. With 100,000 live codes, one guess in about 11 billion is right. At 10
  tries a minute, one account would expect its first hit after roughly 2,000 years. What a
  hit gets is a seat in a stranger's league that has not drafted and is not full.
- Member codes raise the number of live codes by about the size of a league. They do not
  change the kind of exposure the league's code has today.

The Planner's recommendation: no new limiter in this build. If the reviewers want misses
counted for the join as they are for takeovers, that is a separate finding with its own
change, since it would alter a function every join goes through.

## 8. Tests that must exist before hand-back

PGlite for the SQL (`supabase/tests/`), Deno for `preview-league`. Each "refused" case also
asserts that **nothing was written**.

**The member's code**
- A member gets a code; asking again returns the same one; the code matches the shape.
- Another member, the commissioner, a signed-out caller and a member of a different league
  each get nothing for someone else's code. Direct reads of both tables as `anon`,
  `authenticated` and `service_role` are refused.
- A missing league and a league the caller is not in give the same answer.
- A member in two leagues has two different codes.

**One code, one meaning**
- Server-made codes, all six directions: each of the three tables refuses a code that
  exists in each of the other two, on insert as a definer or the service role, and on
  update.
- Client-chosen codes: as `authenticated`, insert a league, and an invite row, sending in
  turn a live member's code, a live takeover code, another league's code, and a code
  nobody uses. All eight inserts succeed, and in all eight the stored code is not the one
  sent. No error and no other difference tells the four cases apart.
- A definer function's own code is kept: `run_it_back` returns the code that is stored.

**The join**
- Through a member's code: membership and credit together. Force the credit insert to fail
  (a test-only trigger): no membership.
- The owner has left, has a deleted seat, or deleted their account: `invalid_code`, no
  membership, no credit. The owner leaves and comes back: the same code works again.
- Two friends, one last seat, two different members' codes: one joins, one is `league_full`,
  exactly one credit.
- A league's code and an old invite row still join and write no credit.
- A takeover code through the join is `invalid_code`; a member's code through
  `take_over_team` is refused. Every function that reads a code is listed in the test file.

**Takeover**
- The credit goes to the invite row's maker, shown with a commissioner change in between.
- The maker has deleted their account: no credit, and the takeover succeeds.

**Recruiter**
- `awardable` false: a sweep gives nothing. Set it true: the next sweep gives it once; the
  one after gives nothing more.
- Given for a league that has not drafted, for a league deleted after the credit, and after
  the friend has left.
- Not given to an inviter in `account_deletions`.
- The step raises (a test-only break): the sweep reports the error and the leagues' awards
  still run.
- `crests_awardable()` leaves out `friend_joined` before the switch and contains it after;
  `anon` cannot call it.

**The invite page**
- A member's code names that member, in both previews. A league's code and an old invite
  row name nobody, in both.
- A dead member's code reads as unknown in both, and counts as a miss on the no-sign-in
  page.
- Neither answer carries a crest or any field beyond today's.
- Parity: one code of each kind gives the same league, or the same refusal, from the join,
  from `invite_preview_lookup` and from `preview-league`.

**Account deletion**
- `scrub_deleted_manager` passes its own verify step for a code owner, for a credited
  inviter, and for a joiner who has a credit. The joiner's credit is still there afterwards.

**Mutations that a test must catch**
- Removing the owner-is-a-live-member check.
- Removing either direction of the cross-table check.
- Replacing a client's code only when it clashes (the unused-code case above must fail).
- Taking the takeover credit's inviter from the league's current commissioner.
- Removing `kind = 'invite'` from the resolver.

**Standing checks:** the migration splitter (`migration_cli_split.test.ts`; no bare
`atomic`), `node scripts/gen-architecture.mjs`, and a checks file
`docs/security/personal-invites-effect-test.sql` for the SQL editor: `proacl` for every new
or re-created function, `relacl` and the policy count (zero) for both tables, and the three
triggers.

## 9. Release (Giorgio's to run)

One migration (the Orchestrator gives the timestamp, after the hours work's) and one
function deploy. No cron is added, so no timeout to set.

1. `supabase db push` from the deploy checkout, refreshed first.
2. Deploy `preview-league`; download it and compare it byte for byte.
3. Check by data, not by the commands' output: the checks file above; both tables hold zero
   rows; a known league's link shows "You're invited to {league}" with no name; the next
   sweep's report carries `"recruiter": {"given": 0}`.
4. Re-capture `docs/architecture/db-snapshot.json` (grants and policies changed).

It can be run at any hour: nothing here is on the trading path. Between steps 1 and 2 no
member has a code yet (nothing calls `my_league_invite` until the app build), so the old
`preview-league` still answers every code that exists.

An older app on the new server keeps sharing the league's code. That keeps working and
credits nobody, so nothing breaks before the app build is out.

## 10. What the app will need (workstream 3, not built here)

- `supabase.rpc('my_league_invite', { p_league_id })`, with `{ data, error }` checked, and
  `data.status === 'ok'` checked too. Anything else is the usual "couldn't load, try again"
  state. **No fallback to the league's code.**
- The four Share call sites: `app/create-league.tsx:603`, `app/league-settings.tsx:671`,
  `components/home/PreDraftCard.tsx:105`, `lib/game/useDraftAutoStart.ts:184`.
- The link's shape does not change.
- Recruiter's visibility: `supabase.rpc('crests_awardable')`, `{ data, error }` checked.
  Shown and counted only when `data` contains `friend_joined`; hidden on an error or a
  missing function (section 5). This part belongs to the crest screens, which are in
  build 18.
- **The Share change above is in build 18 too** (Giorgio, 2026-12-03: "build 18").
  Because there is no fallback to the league's code, sections 2 to 6 must be live in
  production and checked by data before build 18 is submitted. If they run late, build 18
  waits.

## 11. Not to be done here

- The `league_invites` policies. There are two today, both the commissioner's (read, and
  insert of kind `invite`); no client can update or delete a row. They are not touched.
- `scrub_deleted_manager`, the leave functions, `join-league`, `invite-preview`, the web
  app.
- Any new limiter (section 7).
- Applying the switch.
- Showing who invited whom, letting a member replace their code, or retiring the league's
  code (the plan, section 7).

## 12. For the worker's hand-off

Opus. Both reviewers (`supabase-reviewer`, `security-reviewer`) before it comes back. Hand
back to the Orchestrator with:

- The diff of each re-created function against the definition it replaced:
  `join_league_by_code`, `take_over_team`, `invite_preview_lookup`, `crest_award_sweep`,
  `_renewal_invite_code`.
- The reviewers' answers on the points marked *for the reviewers*. Section 2d is decided
  (above). The Orchestrator relayed the security reviewer's answers on the other two,
  2026-12-03: the takeover's credit stays unwrapped (4c), and no new limiter (7).
- Confirmation, by reading, that `join-league` and `invite-preview` need no change.
- The test command and its result, and the mutation results.
- Anything in this spec that the code contradicts. Ask the Planner; do not work around it.
