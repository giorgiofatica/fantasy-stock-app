-- The standard crest in Navy, a second crest every account holds. Plan: docs/plans/2026-12-25-standard-crest-white-and-navy.md.
--
-- WHY. Ruled 2026-12-25: the standard crest is offered in White and in Navy; the player picks one, neither
--   is earned. White keeps the id `standard` (the app draws it; the server stores no colour), so nobody's
--   stored crest changes. Navy is a second catalogue row of kind `standard` that everyone holds, so
--   set_worn_crest, the worn-crest foreign key and every name read accept and carry it unchanged.
--
-- WHAT IT DOES
--   1. crests: the row standard_navy (kind standard, awardable, sort 2: right after White).
--   2. Gives Navy to every account that holds `standard`, except one in account_deletions: source backfill,
--      earned_at copied from its `standard` row.
--   3. crests_on_profile_insert: a new account gets both. It still wears `standard`.
--      The body is 20261216000002's; only the insert changed.
--   4. crest_award_sweep: step 2 tops up both, each per account that lacks THAT crest (an account can hold
--      White and not Navy if it signed up while this file was being applied). The body is 20261221000000's;
--      only step 2 changed. standard_topped_up now counts holdings added, not accounts.
--   5. Checks the grants of the two replaced functions. create or replace keeps them; no grant is changed.
--
-- MARKED AS SHOWN ON PURPOSE. Every Navy holding has revealed_at set: the app plays a reveal for any held
--   crest without it, and Navy is not earned. Nobody's worn crest is changed.
--
-- INERT until the app ships: today's app leaves out a crest id it does not know, in the collection and in
--   the count.
--
-- HUMAN ACTIONS (Giorgio):
--   1. `supabase db push` from the deploy checkout (check `--dry-run` lists this file and nothing unexpected
--      first). No function deploy, no secret, no vault change.
--   TIMING: no rule; safe at any hour.
--   2. After the push: run docs/security/2027-01-02-standard-crest-navy-checks.sql (read-only, one JSON
--      cell, expect "pass": true), BEFORE the app build that offers Navy goes out. Then re-capture
--      docs/architecture/db-snapshot.json.

-- ---- 1. the catalogue row --------------------------------------------------------------------------
insert into public.crests (id, kind, awardable, params, sort) values
  ('standard_navy', 'standard', true, '{}', 2)
on conflict (id) do nothing;

-- ---- 2. every account that holds White ------------------------------------------------------------
insert into public.crest_holdings (user_id, crest_id, source, earned_at, revealed_at)
select h.user_id, 'standard_navy', 'backfill', h.earned_at, now()
  from public.crest_holdings h
 where h.crest_id = 'standard'
   and not exists (select 1 from public.account_deletions d where d.user_id = h.user_id)
on conflict (user_id, crest_id) do nothing;

-- ---- 3. a new account (20261216000002) -------------------------------------------------------------
create or replace function public.crests_on_profile_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- An account in the deletion ledger earns nothing (security review: a stale token could re-insert a
  -- profile between the scrub and the auth user's deletion).
  if exists (select 1 from public.account_deletions d where d.user_id = new.id) then
    return null;
  end if;
  begin
    -- 20270102000000: both standard crests. Navy is not earned, so it is marked shown (no reveal).
    insert into public.crest_holdings (user_id, crest_id, source, earned_at, revealed_at)
    values (new.id, 'standard', 'signup', now(), null),
           (new.id, 'standard_navy', 'signup', now(), now())
    on conflict (user_id, crest_id) do nothing;
    update public.user_profiles
       set worn_crest_id = 'standard'
     where id = new.id and worn_crest_id is null;
  exception when others then
    raise warning 'crests_on_profile_insert: standard crest not granted (%): %', sqlstate, sqlerrm;
  end;
  return null;
end;
$$;

-- ---- 4. the sweep (20261221000000) --------------------------------------------------------------------
create or replace function public.crest_award_sweep(p_max_leagues int default 25, p_budget interval default interval '60 seconds')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_league   uuid;
  v_full     boolean;
  v_report   jsonb;
  v_topped   int := 0;
  v_worn     int := 0;
  v_ran      int := 0;
  v_given    int := 0;
  v_errors   int := 0;
  v_backoff  int := 0;
  v_stopped  boolean := false;
  v_recruiter jsonb;      -- 20261221000000: the Recruiter step's report
  v_recruits  int := 0;   -- 20261221000000
  v_t0       timestamptz := clock_timestamp();
begin
  if not exists (select 1 from public.crest_backfill) then
    return jsonb_build_object('status', 'waiting_for_backfill');
  end if;
  if not pg_try_advisory_xact_lock(hashtext('crest_award_sweep')) then
    return jsonb_build_object('status', 'busy');
  end if;

  -- 2. the standard crests, for anyone the signup trigger missed.
  -- 20270102000000: White and Navy, each given to whoever lacks THAT one. Navy is marked shown.
  -- standard_topped_up counts holdings added, so an account that lacked both counts twice.
  insert into public.crest_holdings (user_id, crest_id, source, earned_at, revealed_at)
  select p.id, s.id, 'award', now(), s.shown_at
    from public.user_profiles p
   cross join (values ('standard', null::timestamptz), ('standard_navy', now())) as s(id, shown_at)
   where not exists (select 1 from public.crest_holdings h where h.user_id = p.id and h.crest_id = s.id)
     and not exists (select 1 from public.account_deletions d where d.user_id = p.id)
  on conflict (user_id, crest_id) do nothing;
  get diagnostics v_topped = row_count;
  update public.user_profiles p set worn_crest_id = 'standard'
   where p.worn_crest_id is null
     and exists (select 1 from public.crest_holdings h where h.user_id = p.id and h.crest_id = 'standard')
     and not exists (select 1 from public.account_deletions d where d.user_id = p.id);   -- not a deleting account
  get diagnostics v_worn = row_count;

  -- 2b. 20261221000000: Recruiter (friend_joined), from the CREDITS, not from leagues: so it reaches a
  -- league that has not drafted, a league deleted since, and a friend who has left. Every inviter of at
  -- least one credit who is not deleting their account and does not hold it, while the crest is
  -- awardable (the one switch, held in supabase/migrations/deferred/). The whole expected set is compared
  -- with holdings on every run, so a missed award heals on the next one. The holding's league columns come
  -- from the inviter's EARLIEST credit when its league still exists, else null. Its own exception block:
  -- an error here never stops the leagues' awards below, and is reported, never silent.
  begin
    insert into public.crest_holdings (user_id, crest_id, source, earned_at, league_id, league_name, season_number)
    select c.inviter_id, 'friend_joined', 'award', now(), l.id, l.name, l.season_number
      from (select distinct on (k.inviter_id) k.inviter_id, k.league_id
              from public.league_invite_credits k
             order by k.inviter_id, k.created_at, k.id) c
      left join public.leagues l on l.id = c.league_id
     where exists (select 1 from public.crests r where r.id = 'friend_joined' and r.awardable)
       and not exists (select 1 from public.account_deletions d where d.user_id = c.inviter_id)
       and not exists (select 1 from public.crest_holdings h where h.user_id = c.inviter_id and h.crest_id = 'friend_joined')
    on conflict (user_id, crest_id) do nothing;
    get diagnostics v_recruits = row_count;
    v_recruiter := jsonb_build_object('given', v_recruits);
  exception when others then
    v_recruiter := jsonb_build_object('error', sqlstate);
    raise warning 'crest_award_sweep: recruiter step failed (%): %', sqlstate, sqlerrm;
  end;

  -- 3. queued leagues first, then the daily full pass.
  for v_league, v_full in
    select x.league_id, x.full from (
      select q.league_id, false as full, 0 as pri, min(q.requested_at) as t
        from public.crest_award_requests q group by q.league_id
      union all
      select l.id, true, 1, coalesce(r.last_full_at, '-infinity'::timestamptz)
        from public.leagues l
        left join public.crest_league_runs r on r.league_id = l.id
       where l.draft_status = 'completed'
         and (r.last_full_at is null or r.last_full_at < now() - interval '23 hours')
         and not exists (select 1 from public.crest_award_requests q where q.league_id = l.id)
    ) x
    -- Backoff: a league that failed 3+ times in a row waits 6 hours between tries, so a few broken
    -- leagues can never starve the healthy ones (it is counted in 'backed_off' and its error kept).
    where not exists (select 1 from public.crest_league_runs b
                       where b.league_id = x.league_id and b.error_count >= 3
                         and b.last_error_at > now() - interval '6 hours')
    order by x.pri, x.t
    limit greatest(coalesce(p_max_leagues, 25), 1)
  loop
    -- A time budget: stop starting leagues well before any statement timeout could cancel the whole
    -- run (a cancel is not caught by WHEN OTHERS and would roll every league back). The rest wait.
    if clock_timestamp() - v_t0 >= p_budget then
      v_stopped := true;
      exit;
    end if;
    begin
      delete from public.crest_award_requests q where q.league_id = v_league;
      v_report := public.award_crests(v_league, false);
      -- last_full_at moves on a QUEUED run too, on purpose: award_crests has one mode. A queued run of a
      -- league evaluates exactly what its daily pass would (every crest, the across-season ones and the
      -- Mag 7 over all its managers' leagues included), so it IS that league's full pass for the day.
      -- (Copilot on #650 asked to keep it for v_full only; crests_sweep pins the equivalence: a league
      -- queued on every run still gets a Mag 7 crest from a buy that enqueued nothing.)
      insert into public.crest_league_runs as r (league_id, last_run_at, last_full_at, last_report, error_count)
      values (v_league, now(), now(), v_report, 0)
      on conflict (league_id) do update
        set last_run_at  = excluded.last_run_at,
            last_full_at = excluded.last_full_at,
            last_report  = excluded.last_report,
            error_count  = 0;
      v_ran   := v_ran + 1;
      v_given := v_given + coalesce(jsonb_array_length(v_report -> 'given'), 0);
    exception when others then
      v_errors := v_errors + 1;
      insert into public.crest_league_runs as r (league_id, last_error, last_error_at, error_count)
      values (v_league, left(sqlstate || ': ' || sqlerrm, 500), now(), 1)
      on conflict (league_id) do update
        set last_error = excluded.last_error, last_error_at = excluded.last_error_at,
            error_count = r.error_count + 1;
      raise warning 'crest_award_sweep: league % failed (%): %', v_league, sqlstate, sqlerrm;
    end;
  end loop;

  select count(*)::int into v_backoff from public.crest_league_runs b
   where b.error_count >= 3 and b.last_error_at > now() - interval '6 hours';
  return jsonb_build_object('status', 'ok', 'leagues_run', v_ran, 'crests_given', v_given, 'errors', v_errors,
                            'backed_off', v_backoff, 'stopped_on_budget', v_stopped,
                            'standard_topped_up', v_topped, 'standard_worn', v_worn,
                            'recruiter', v_recruiter);   -- 20261221000000
end;
$$;

-- ---- 5. grants unchanged: both owner-only, as 20261216000002 and 20261221000000 left them ------------
do $$
declare
  v_sig text;
  v_acl text;
begin
  foreach v_sig in array array['public.crests_on_profile_insert()', 'public.crest_award_sweep(integer,interval)'] loop
    select p.proacl::text into v_acl from pg_proc p where p.oid = v_sig::regprocedure;
    if v_acl is distinct from '{postgres=X/postgres}' then
      raise exception '% must be owner-only, its proacl is %', v_sig, coalesce(v_acl, 'default (PUBLIC)');
    end if;
  end loop;
end;
$$;
