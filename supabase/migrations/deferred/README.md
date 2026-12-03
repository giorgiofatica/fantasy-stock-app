# Deferred migrations — authored but NOT in the apply path

Files in this directory are **intentionally held out of `supabase db push`.** The
Supabase CLI applies only the timestamped `.sql` files directly in
`supabase/migrations/`; anything in this subdirectory is ignored by `db push`.
Do **not** move a file back to the parent directory until its stated precondition
is met.

**Currently held:** 2 files (see *Held* below): `20261116000002_revoke_anon_default_grants.sql` (a PROPOSAL awaiting Giorgio's go-ahead) and `20261222000000_recruiter_switch_on.sql` (personal invites, workstream 4: waits on the app build that knows Recruiter).

## How to use it

1. Put a migration here when it is correct but its precondition is not yet met
   (a client release, a data cleanup, a deploy it depends on).
2. Add a section below naming the file, the precondition, the query that proves the
   precondition, and the effect-verification query to run after applying.
3. When the precondition is met, `git mv` it into `supabase/migrations/`, apply as a
   HUMAN ACTION, effect-verify, and move its section to *History*.

## Held

### `20261116000002_revoke_anon_default_grants.sql` — PROPOSAL (lockdown audit #7)

Revokes every anon privilege on public tables, views and sequences, anon/PUBLIC
EXECUTE on public functions, and the default privileges that hand both to
objects migrations create later (ruling 2026-10-08, nothing scrapable). Today
RLS is the only gate between anon and most tables; this removes the other.
Not yet decided: it is held for Giorgio's go-ahead as well as its preconditions.

**Preconditions (all four):**
1. `security/lockdown-symbols` stage 1 (PR #175) is **deployed** — before it,
   `symbols-search` / `symbol-name` read `symbols` as anon. Prove it by source:
   `supabase functions download symbols-search` contains
   `req.headers.get('Authorization')`.
2. `20261116000000_scrape_hardening.sql` is applied:
   `SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261116000000';`
3. A fresh `db-snapshot.json` captured with the 2026-10-08 `db-snapshot.sql`, read
   for `storageBuckets` (no public bucket relying on anon table access) and
   `defaultPrivileges` (the postgres/public rules this edits are present).
4. The header's read-only function query (precondition 4) has been read row by
   row: no public function an API role calls relies on the PUBLIC grant.
   Known limits (header): supabase_admin's own default rules are not edited, and
   a later `CREATE EXTENSION` as postgres needs explicit grants.

**Product impact (checked 2026-10-08):** none. No pre-sign-in screen reads a
table or calls an RPC; the one anon write (the `user_profiles` upsert after a
session-less `signUp`) already fails today with 42501 and fails with the same
SQLSTATE after. **Process change:** every new function must `GRANT EXECUTE`
explicitly (already the repo convention) — forgetting now fails loudly instead
of exposing the function. Tested: `supabase/tests/revoke_anon_default_grants.pglite.test.ts`.

**After applying:** run the header's three checks (no anon table/sequence
privilege, no anon-callable function, the default-privilege rules), then the
signed-in app end to end and a signed-out `GET /rest/v1/<table>` → 401/42501.

### `20261222000000_recruiter_switch_on.sql` — personal invites, workstream 4 (switch Recruiter on)

One statement: `update public.crests set awardable = true where id = 'friend_joined';`. The award path
(`crest_award_sweep` step 2b, from `league_invite_credits`) shipped switched off in
`20261221000000_personal_invites.sql`; this flag is the only thing that turns it on. Spec:
`docs/plans/2026-12-03-personal-invites-build-spec.md` section 5.

**Precondition:** an app build that knows Recruiter (name, icon, both lines), reads
`crests_awardable`, and shares each member's own code is out. The lines are "A friend joined from
your invite." when held and "Have a friend join from your invite." when locked (approved 2026-12-03).
Without the last part the crest would show locked while only a takeover link could earn it. Prove it
by the build: its build number, and its commit containing (1) the Recruiter entry in the app's crest
list, (2) the `supabase.rpc('crests_awardable')` read that shows Recruiter only when the answer contains
`friend_joined`, and (3) Share sending `my_league_invite`'s code in all four places.
Also: `20261221000000` is applied
(`SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261221000000';`).

**Promote:** `git mv` it into `supabase/migrations/` under a timestamp newer than the newest applied
version, `db push` as a HUMAN ACTION.

**After applying (by data):** `SELECT awardable FROM public.crests WHERE id = 'friend_joined';` is
`t`; after the next sweep (or `SELECT public.crest_award_sweep() -> 'recruiter';`, never
`{"error": ...}`), the number of `friend_joined` holdings equals the number of distinct live inviters
in `league_invite_credits` (the queries are in the file's header).

## History

- 2026-11-16: `20261205000400_symbols_column_grant.sql` (S1 CONTRACT) promoted as `20261206000000_symbols_column_grant.sql`. Proof: stage 1 `20261205000300` applied (verified by query 2026-11-13); build 1.3.0 (16), cut from `ba1be61c`, contains PR #456's merge commit `fdd35af7` (`git merge-base --is-ancestor`); every signed-in read of `symbols` in that build and in the edge functions uses only `symbol, name, is_draftable` (wider reads go through the admin client); Giorgio: "im the only phone" (2026-11-16), on build 16. After applying: PART B of `docs/security/2026-11-13-symbols-column-grant-checks.sql`, the in-app checks, a db-snapshot re-capture.

- 2026-10-12: promoted after 1.1.0 was retired (Giorgio, the only 1.1.0 user, is on 1.2.0; his go: "go with your recommendation" on the release-now recommendation, with an explicit go at db push): `20261115000008_drop_start_new_league_season.sql` → `20261121000000_drop_start_new_league_season.sql`; `20260929000000_drop_I6_I2b.sql` → `20261121000001_drop_I6_I2b.sql`. Post-apply checks: the function and both policies are gone; drafting is re-verified on a fresh test league (Giorgio's 1.2.0 walkthrough draft).

- 2026-10-10: `20261118000001_user_profiles_self_only.sql` (audit #8 stage 2) promoted to the apply path. Giorgio is the only 1.1.0 user and accepted its degradation ("just me on 1.1.0, go with C").

| File | Held for | Resolution |
|---|---|---|
| `20260808000001_drop_broker_credentials.sql` | `quote` still read `broker_credentials`; dropping it would have broken live prices app-wide | `quote` rewired onto the app key (Workstream A); promoted and applied 2026-08-10 |
| `20260810000007_drafts_league_id_set_not_null.sql` | Orphan `drafts` rows with NULL `league_id` would abort the push | Zero NULL rows verified in prod; promoted in `4b3eba2` and applied |
| `20260926000001_drop_client_schedule_insert_policies.sql` | Server-side finalize (PR #14) not yet deployed and effect-verified; web schedule writers still live | Verified by two prod test drafts (test_0925; test_09_25_v2 fully on mobile, PR #20); promoted 2026-09-25 as `20261002000000_drop_client_schedule_insert_policies.sql` (closes F10, retires [I8]/[I9]) |
| `20261013000001_schedule_draft_order_notify.sql` | `draft-order-notify` not yet deployed/effect-verified | **Promoted 2026-10-06 by draft auto-start** as `20261111000003_schedule_draft_order_notify.sql` (re-stamped; guard widened with `draft_room_notices_due()`; `timeout_milliseconds := 180000` per `20261108000000`). The "draft room is open" push rides it. Its deploy + byte-verify precondition moved into that file's header and `docs/migrations/DRAFT_AUTO_START_PLAN.md`. |
| `20261005000003_schedule_refresh_market_calendar.sql` | `refresh-market-calendar` not yet deployed/effect-verified; scheduling the cron first would have called a function that didn't exist yet | **Promoted 2026-09-29**, timestamp unchanged (no migration newer than it was applied yet, so no rename needed). All three preconditions met: (1) `20261005000000`–`20261005000002` applied, proacl/relacl verified — `market_session_status` authenticated-only, `apply_market_calendar` service_role-only, `market_calendar`/`market_calendar_coverage` grant `authenticated=r` with no `anon`; (2) `refresh-market-calendar` deployed and byte-identical to `main`, a no-credential POST returned the function's own `401 {"error":"Unauthorized"}` (not the gateway's generic 401), and a manual run via `net.http_post` with the vault `cron_apikey` populated `market_calendar_coverage` `2026-09-22..2026-12-28` (68 sessions), `refreshed_at` 2026-09-29 01:53 UTC — `market_session_status` correctly read "closed / next open: Tue 2026-09-29 09:30"; (3) `docs/security/game-data-asks-effect-test.sql` section #7 gates the push (run after merge, before `db push`, per the Orchestrator). Pushed together with `20261005000004_backfill_missing_user_profiles.sql` in one `db push`, no `--include-all` needed. |
| `20261010000001_schedule_draft_autopick_sweep.sql` | Live test of the sweep (precondition 5) | **Promoted as `20261106000000` (applied: PENDING the HUMAN ACTION `db push`; record the date here once it is)** (stall throttle + explicit 180000 ms timeout added), together with `20261106000001_purge_cron_run_details.sql` (new) and the SKIP trigger below, after the live test in `docs/migrations/AUTOPICK_CRON_LIVE.md`. Verification and the post-promotion data check are in that runbook. |
| `20261101000002_drafts_refuse_new_skip.sql` | The sweep cron had to be live first (stall recovery for bots relies on it), and had to be re-stamped later than prod's latest applied migration | **Promoted as `20261106000002` (applied: PENDING `db push`)**, body unchanged, in the same release as the cron. Effect check: `docs/security/refuse-new-skip-effect-test.sql`. |

Note that "held for the mobile release" migrations were not always parked here:
`20260811000009_drop_leagues_salary_cap_limit.sql` sat in the apply path with a
"hold" header and was applied by a later `db push`. **A header comment does not hold
a migration — only this directory does.**
