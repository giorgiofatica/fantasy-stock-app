-- ============================================================================
-- Crests (5/9): the enqueue triggers and the sweep (NOT scheduled here)
-- ============================================================================
-- Plan: the award "is run after a week is scored, after a draft finishes, when
-- playoffs are set and when a season completes; and a missed run is made good
-- by the next one", and it "can never fail scoring".
--
-- HOW: the writes that mark those moments only ENQUEUE (one INSERT into the
-- append-only crest_award_requests, inside a begin/exception block that
-- swallows any error), and crest_award_sweep runs the award AFTER they commit,
-- in its own transaction, one league per subtransaction. So nothing about
-- crests runs inside a scoring transaction, and a scoring write never waits on
-- the sweep's locks (it only inserts new rows). Why not run the award inside
-- the trigger: a statement_timeout or a cancel is not caught by WHEN OTHERS
-- and would roll scoring back.
--   matchups       a gain is written on a row (team1_gain, or team2_gain once team1_gain is set)
--   leagues        draft_status -> 'completed'; season_status -> 'playoffs' / 'completed'
--   league_seasons completed_at NULL -> NOT NULL
--   claims         status -> 'won' (only changes timing: the daily pass finds it too)
-- A buy is NOT enqueued (record-trade's path stays as it is); the Mag 7 crest
-- reaches a manager who bought their last one through the daily full pass.
--
-- THE SWEEP (crest_award_sweep), run by pg_cron as the owner. The schedule is
-- in 20261216000008, AFTER the backfill, and the sweep is a no-op until the
-- crest_backfill marker exists: db push applies these files one transaction at
-- a time, and an award written before the backfill would reach existing
-- accounts unrevealed (ruling 6: one reveal, not a queue).
--   1. Advisory lock: one sweep at a time; a second returns 'busy'. UNTESTED GUARD:
--      PGlite runs one connection, so no suite can stage two overlapping sweeps
--      (the Orchestrator's mutant that drops the lock survives). Overlap is
--      unlikely (runs are 10 minutes apart and bounded by the 60 s budget), and
--      if it did happen every write is ON CONFLICT DO NOTHING and the queue
--      DELETE takes only rows it can see, so a double run duplicates no crest.
--   2. Standard crest top-up: every live profile (no account_deletions row)
--      holds 'standard', and wears it if it wears nothing.
--   3. Leagues: those with queued requests first, then a daily full pass over
--      every league whose draft is completed (last_full_at older than 23 h),
--      at most p_max_leagues (25) per run, and no new league after p_budget
--      (60 s): a statement timeout is not caught by WHEN OTHERS and would roll
--      back every league of the run. A league that failed 3+ times in a row
--      waits 6 h between tries (reported as backed_off). The run is one
--      transaction (pg_cron), so its row locks (holdings' FK share locks on
--      profiles) last until it ends; the small batch keeps that short. A
--      deadlock with an account scrub aborts one side: if it is the sweep's
--      league, its subtransaction catches it and the league stays queued.
--   4. Each league in its own subtransaction: delete the requests it can SEE,
--      run award_crests, record the report. A request committed during the
--      run was not visible to that DELETE, so it stays and the league runs
--      again next time. On an error the subtransaction (and its DELETE) rolls
--      back, so the league stays queued, and the error is recorded.
-- ============================================================================

-- ---- the enqueue trigger -------------------------------------------------------------
create or replace function public.crests_enqueue()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_league uuid;
begin
  begin
    -- An IF, never a CASE over both fields: a CASE is prepared as one expression, so on
    -- a leagues row "new.league_id" raises (no such field) whichever branch is taken, and
    -- the handler below would swallow it on every league status change.
    if tg_table_name = 'leagues' then
      v_league := new.id;
    else
      v_league := new.league_id;
    end if;
    insert into public.crest_award_requests (league_id, reason) values (v_league, tg_table_name);
  exception when others then
    raise warning 'crests_enqueue: % not queued (%): %', tg_table_name, sqlstate, sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.crests_enqueue() from public, anon, authenticated, service_role;

-- Either gain changing on a row that has a team1_gain: so a row whose halves were written apart
-- (never by today's scorer, which writes both in one update) is queued again when it completes.
drop trigger if exists trg_crests_enqueue_matchup_scored on public.matchups;
create trigger trg_crests_enqueue_matchup_scored
  after update of team1_gain, team2_gain on public.matchups
  for each row when (new.team1_gain is not null
                     and (old.team1_gain is distinct from new.team1_gain
                          or old.team2_gain is distinct from new.team2_gain))
  execute function public.crests_enqueue();

drop trigger if exists trg_crests_enqueue_league_status on public.leagues;
create trigger trg_crests_enqueue_league_status
  after update of draft_status, season_status on public.leagues
  for each row when (
    (new.draft_status is distinct from old.draft_status and new.draft_status = 'completed')
    or (new.season_status is distinct from old.season_status and new.season_status in ('playoffs', 'completed')))
  execute function public.crests_enqueue();

drop trigger if exists trg_crests_enqueue_season_completed on public.league_seasons;
create trigger trg_crests_enqueue_season_completed
  after update of completed_at on public.league_seasons
  for each row when (old.completed_at is null and new.completed_at is not null)
  execute function public.crests_enqueue();

drop trigger if exists trg_crests_enqueue_claim_won on public.claims;
create trigger trg_crests_enqueue_claim_won
  after update of status on public.claims
  for each row when (new.status is distinct from old.status and new.status = 'won')
  execute function public.crests_enqueue();

-- ---- the sweep ---------------------------------------------------------------------------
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
  v_t0       timestamptz := clock_timestamp();
begin
  if not exists (select 1 from public.crest_backfill) then
    return jsonb_build_object('status', 'waiting_for_backfill');
  end if;
  if not pg_try_advisory_xact_lock(hashtext('crest_award_sweep')) then
    return jsonb_build_object('status', 'busy');
  end if;

  -- 2. the standard crest, for anyone the signup trigger missed.
  insert into public.crest_holdings (user_id, crest_id, source, earned_at)
  select p.id, 'standard', 'award', now()
    from public.user_profiles p
   where not exists (select 1 from public.crest_holdings h where h.user_id = p.id and h.crest_id = 'standard')
     and not exists (select 1 from public.account_deletions d where d.user_id = p.id)
  on conflict (user_id, crest_id) do nothing;
  get diagnostics v_topped = row_count;
  update public.user_profiles p set worn_crest_id = 'standard'
   where p.worn_crest_id is null
     and exists (select 1 from public.crest_holdings h where h.user_id = p.id and h.crest_id = 'standard')
     and not exists (select 1 from public.account_deletions d where d.user_id = p.id);   -- not a deleting account
  get diagnostics v_worn = row_count;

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
                            'standard_topped_up', v_topped, 'standard_worn', v_worn);
end;
$$;

comment on function public.crest_award_sweep(int, interval) is
  'Crests: runs award_crests for queued leagues, then a daily full pass; tops up the standard crest. A no-op until '
  'the crest_backfill marker exists. Owner only: pg_cron runs it (scheduled by 20261216000008).';

revoke all on function public.crest_award_sweep(int, interval) from public, anon, authenticated, service_role;
