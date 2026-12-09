-- Claims fix themselves, workstream 2, PART A: the move to the next open, the check that the run
-- happened, and the log of repairs. Plan: docs/plans/2026-11-23-claims-fix-themselves.md (approved by
-- Giorgio 2026-11-23), sections 2 and 4; build note (the Planner, 2026-12-09):
-- docs/plans/2026-12-09-claims-run-check-and-move-build-note.md, which settles every detail below.
-- PROVISIONAL TIMESTAMP (range 20261224000000..09): the Orchestrator re-stamps before release.
--
-- DATABASE ONLY. No file of claims-run changes and nothing is deployed. Part B (the notice to Giorgio,
-- the log rows from enrich-symbols and claims-run) is not here.
--
-- WHAT IT ADDS
--   public.repair_log                    one row per repair per league and trading day; written by
--                                        the server only (RLS on, no policy, no grant to any API
--                                        role). Unique (kind, league, trading day) + ON CONFLICT DO
--                                        NOTHING: each repair, run twice, does its work once.
--   public._claims_move_rule(...)        THE MOVE'S RULE, pure: from the window's status, which claims
--                                        move (run_date before move_before) and to which day (move_to).
--   public._claims_day_after(close)      the trading day of the first window after a close.
--   public._claims_move_league(...)      the move for ONE league: its locks, then one statement that
--                                        moves the claims and writes the log rows together.
--   public.claims_move_unrun(now)        every league (the cron). Each league in its own subtransaction,
--                                        so one league that fails never holds up the rest; a failure
--                                        is written as a `claims_move_failed` row (worked = false).
--   public.claims_move_unrun_league(league, now)
--                                        one league, errors raised (the run's read calls it).
--   public._claims_run_late_leagues(now) THE CHECK'S RULE: the leagues whose run is late right now.
--   public._claims_repair_settle()       a late row's `worked` set true once its run is recorded.
--   public._claims_post_due(last, now)   THE POST'S RULE: due when never posted, or 5+ minutes since.
--   public.claims_run_check(now)         the check: settles, logs each late league once, then marks
--                                        each league still late and due a post; returns how many were
--                                        due (the cron posts to claims-run if > 0).
--   cron claims_move_unrun               every minute, database only (no post).
--   cron claims_run_check                every minute; posts to claims-run when a late league is due:
--                                        its first late minute, then every 5 minutes while it stays
--                                        late (the post in its own subtransaction: a failed post never
--                                        rolls back the late row).
-- WHAT IT RE-CREATES
--   public.claims_run_state(league, date) 20261212300000's body, plus ONE line: the move for its league
--                                        first. CREATE OR REPLACE: signature, volatility (VOLATILE),
--                                        SECURITY DEFINER, the search_path pin and the ACL
--                                        (service_role only) are unchanged.
--
-- THE MOVE. A claim's run_date is its trading day (20261219000000). The target is read from
--   trading_window_status(now), NEVER from trading_window_bounds(run_date): a run date whose day became
--   a holiday, or left the calendar's coverage, has no bounds and would wait for ever.
--     unknown  nothing moves, nothing is written (a calendar that cannot be read is never filled in).
--     closed   every pending claim with run_date before next_trading_day moves to it. Null: nothing.
--     open T   a pending claim with run_date before T moves to T if its league has no claims_runs row
--              for T, else to the trading day after T (_claims_day_after of T's close). A claim with
--              run_date = T is never touched: it is in the run's hands.
--   Only run_date changes. The claim stays pending, keeps its claim_order (the gap trigger fires only
--   on a change of status) and its pending_slot. One `claims_moved` row per league and day it LEFT, in
--   the SAME statement as the update. A `claims_run_late` row of that league for a day before the
--   target that never got its run is settled worked = false in that statement too.
--   After this, no path writes missed_run: the run's read (claims_run_state) moves its league's claims
--   before it reads, so claims-run/plan.ts onMissedDay becomes a guard nothing reaches. It stays.
--
-- LOCKS (the order every claim writer shares; 20261212500000 B). The move takes, per league, in this
--   order: the advisory lock 'claims-run:<league>' (commit_claims_run's FIRST lock), then EVERY pending
--   claim of the league, by id (commit_claims_run's row lock, cancel_claim's and set_claim_order's after
--   their seat). It never takes the seat and never the 'waiver-order:' lock before the claims.
--     vs commit_claims_run (claims-run, waiver-order, claims): both start at claims-run, so they queue;
--       a commit in flight finishes first and its claims are no longer pending when the move reads.
--     vs cancel_claim / set_claim_order / the insert trigger (seat, claims by id): the move holds no
--       seat; on the claims both lock in id order.
--     claims_run_state: the move (claims-run, claims), THEN _waiver_order_fill (waiver-order). Never
--       waiver-order before claims-run: the commit takes them the other way round.
--   The cron walks the leagues in id order, so two moves never wait on each other in a cycle. The
--   decision (has this league run today?) is made AFTER the locks, so it reads any commit that held
--   them.
--
-- THE CHECK. A league is late when the window is open, it opened at least 15 minutes ago (the hold on
--   live trading lifts at 10), the league has a pending claim due (run_date <= the trading day: the
--   run's own due test, claims_run_day; with the move working every such claim already carries the
--   day), and it has no claims_runs row for that day. One `claims_run_late` row per league and day.
--   The cron posts to claims-run when a league is due a post: in the minute its row is first logged,
--   then again every 5 minutes for as long as it stays late (still on _claims_run_late_leagues for that
--   same day, so a day passed by never posts again), because pg_net reports success on enqueue and one
--   post that 401s or 5xxs would otherwise be the only one that day. 5 minutes, not every minute: a
--   slow claims-run must not stack posts behind it (pg_net head-of-line blocking). Each post is counted
--   on the late row: detail.posts and detail.last_post_at (the minute it was due; a post that raised
--   is counted too, its WARNING is the trace). The post goes as the claims_run cron's does: the key
--   from vault.decrypted_secrets ('cron_apikey'), never a literal; timeout_milliseconds 180000
--   (cron_timeouts guard). The every-minute claims_run cron already calls the run again; this post is
--   for the day that cron is unscheduled or inactive. `worked`: null until known; true once a
--   claims_runs row for that league and day exists (settled by the check every minute); false when the
--   move takes the league's claims past that day.
--   KNOWN, tied to the price spec (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md section 6):
--   if "the claim waits for a live price" is picked, a league can rightly have no run for hours under
--   the longer hours. The rule is re-read when that server work is built; the app is on regular hours.
--
-- GRANTS (CLAUDE.md "Postgres function grants"): every new function is revoked BY NAME from public,
--   anon, authenticated and service_role and granted to NO role: only the cron (the job owner) and the
--   definer functions (as their owner) call them. repair_log and its sequence: every privilege revoked
--   from the same four. Part B grants what its notice needs when it is built.
--
-- The CLI splitter (CLAUDE.md): this file has no bare transaction keyword of the BEGIN-block kind.
--
-- HUMAN ACTIONS (Giorgio), after merge: ONE `supabase db push` from the deploy checkout WHILE THE MARKET
--   IS CLOSED; then docs/security/2026-12-24-claims-run-check-and-move-checks.sql in the SQL editor.
--   No deploy, no setting.

-- 1. The log of repairs -------------------------------------------------------------------------------

create table public.repair_log (
  id          bigint      generated always as identity primary key,
  kind        text        not null,
  league_id   uuid        not null references public.leagues (id) on delete cascade,
  trading_day date        not null,
  happened_at timestamptz not null default now(),
  worked      boolean,
  detail      jsonb       not null default '{}'::jsonb,
  constraint repair_log_kind_check check (kind in ('claims_moved', 'claims_run_late', 'claims_move_failed')),
  constraint repair_log_once unique (kind, league_id, trading_day)
);
comment on table public.repair_log is
  'One row per repair the server made, per league and trading day (claims fix themselves, part 4). '
  'Written only by the server (claims_move_unrun, claims_run_check); readable by no manager. worked: '
  'null until known. The record a dashboard is later built on.';
comment on column public.repair_log.trading_day is
  'claims_moved: the day the claims LEFT. claims_run_late: the trading day whose run was late. '
  'claims_move_failed: the cut the move could not bring the league up to (worked = false).';

alter table public.repair_log enable row level security;
-- No policy: RLS on with none denies every API role. Supabase's default privileges grant ALL on a new
-- table (and its identity sequence) to anon, authenticated and service_role: revoke BY NAME.
revoke all on table public.repair_log from public, anon, authenticated, service_role;
revoke all on sequence public.repair_log_id_seq from public, anon, authenticated, service_role;

-- 2. The move's rule (pure) ---------------------------------------------------------------------------

-- _claims_move_rule(status, trading_day, next_trading_day, day_after, league_ran)
--   -> (move_before, move_to): a pending claim with run_date < move_before moves to move_to.
-- Either null: nothing moves. `league_ran` is read only when the window is open.
create or replace function public._claims_move_rule(
  p_status           text,
  p_trading_day      date,
  p_next_trading_day date,
  p_day_after        date,
  p_league_ran       boolean
)
returns table (move_before date, move_to date)
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select
    case p_status
      when 'closed' then p_next_trading_day
      when 'open'   then p_trading_day
    end,
    case p_status
      when 'closed' then p_next_trading_day
      when 'open'   then case when p_league_ran is true then p_day_after else p_trading_day end
    end
$$;

-- _claims_day_after(close) -> the trading day of the first window that opens after a window's close,
-- read from trading_window_status at the close instant (closed: next_trading_day; a schedule whose
-- next window opened at that very instant: that window's day). Null when it cannot be judged.
create or replace function public._claims_day_after(p_close timestamptz)
returns date
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select case when p_close is null then null else (
    select case s.status when 'closed' then s.next_trading_day when 'open' then s.trading_day end
      from public.trading_window_status(p_close) s
  ) end
$$;

-- 3. The move for one league --------------------------------------------------------------------------

-- _claims_move_league(league, status, trading_day, next_trading_day, day_after, at) -> claims moved.
-- The window's facts are passed in (read once by the caller). Locks first (header, LOCKS), then the
-- decision, then ONE statement: the update, the claims_moved rows and the late rows' worked = false
-- happen together or not at all.
create or replace function public._claims_move_league(
  p_league_id        uuid,
  p_status           text,
  p_trading_day      date,
  p_next_trading_day date,
  p_day_after        date,
  p_at               timestamptz
)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_before date;
  v_to     date;
  v_ran    boolean;
  v_n      integer;
begin
  if p_league_id is null then
    return 0;
  end if;
  -- Nothing can move unless a pending claim sits before the cut that holds for every league.
  select r.move_before into v_before
    from public._claims_move_rule(p_status, p_trading_day, p_next_trading_day, p_day_after, false) r;
  if v_before is null or not exists (
       select 1 from public.claims c
        where c.league_id = p_league_id and c.status = 'pending' and c.run_date < v_before) then
    return 0;
  end if;

  -- The commit's locks, in the commit's order: the run first, then every pending claim by id.
  perform pg_advisory_xact_lock(hashtextextended('claims-run:' || p_league_id::text, 0));
  -- The league row BEFORE the claims (PR #705 review): repair_log's foreign key takes a key-share lock
  -- on this league when the move is logged, and scrub_deleted_manager / take_over_team lock the league
  -- row first and the claims after. Taking the league here, before any claim, gives every writer the
  -- same order (league, then claims), so neither can hold one while waiting on the other.
  perform 1 from public.leagues l where l.id = p_league_id for key share;
  perform 1 from public.claims c
   where c.league_id = p_league_id and c.status = 'pending'
   order by c.id
     for update;

  -- Decided under the locks: a commit that held them has committed, and its claims_runs row is seen.
  v_ran := p_status = 'open' and exists (
    select 1 from public.claims_runs r where r.league_id = p_league_id and r.run_date = p_trading_day);
  select r.move_before, r.move_to into v_before, v_to
    from public._claims_move_rule(p_status, p_trading_day, p_next_trading_day, p_day_after, v_ran) r;
  if v_before is null or v_to is null then
    return 0;
  end if;

  with src as (
    select c.id, c.run_date
      from public.claims c
     where c.league_id = p_league_id and c.status = 'pending' and c.run_date < v_before
     order by c.id
       for update
  ), moved as (
    update public.claims c
       set run_date = v_to
      from src
     where c.id = src.id and c.status = 'pending'
    returning c.id
  ), logged as (
    insert into public.repair_log (kind, league_id, trading_day, happened_at, worked, detail)
    select 'claims_moved', p_league_id, s.run_date, p_at, true,
           jsonb_build_object('to', v_to, 'claims', count(*))
      from src s
     group by s.run_date
    on conflict (kind, league_id, trading_day) do nothing
    returning 1
  ), late as (
    update public.repair_log g
       set worked = false
     where g.kind = 'claims_run_late' and g.league_id = p_league_id and g.worked is null
       and g.trading_day < v_to
       and exists (select 1 from src)
       and not exists (select 1 from public.claims_runs r
                        where r.league_id = g.league_id and r.run_date = g.trading_day)
    returning 1
  )
  select count(*)::integer into v_n from moved;
  return v_n;
end;
$$;

-- 4. The two callers' entry points --------------------------------------------------------------------

-- claims_move_unrun(now) -> {moved, leagues, failed[]}: every league with a claim to move. The window is
-- read ONCE. Each league runs in its own subtransaction: a league that fails is rolled back whole (no
-- claim of it moved, no row of it written) and reported, and the others still move. In league id order.
create or replace function public.claims_move_unrun(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_st      record;
  v_after   date;
  v_before  date;
  v_league  uuid;
  v_k       integer;
  v_moved   integer := 0;
  v_leagues integer := 0;
  v_failed  jsonb := '[]'::jsonb;
begin
  select s.status, s.trading_day, s.next_trading_day, s.session_close_at into v_st
    from public.trading_window_status(p_now) s;
  if v_st.status = 'open' then
    v_after := public._claims_day_after(v_st.session_close_at);
  end if;
  select r.move_before into v_before
    from public._claims_move_rule(v_st.status, v_st.trading_day, v_st.next_trading_day, v_after, false) r;
  if v_before is null then
    return jsonb_build_object('moved', 0, 'leagues', 0, 'failed', v_failed);
  end if;

  for v_league in
    select distinct c.league_id from public.claims c
     where c.status = 'pending' and c.run_date < v_before
     order by c.league_id
  loop
    begin
      v_k := public._claims_move_league(v_league, v_st.status, v_st.trading_day, v_st.next_trading_day, v_after, p_now);
      v_moved := v_moved + v_k;
      if v_k > 0 then
        v_leagues := v_leagues + 1;
      end if;
    exception when others then
      -- The league's subtransaction is rolled back (nothing of it moved, no row of it written). The
      -- failure itself is written here, OUTSIDE that subtransaction, so it survives: a cron's return
      -- value and a WARNING reach no one (CLAUDE.md, success signals). Once per league and cut.
      raise warning 'claims_move_unrun: league % failed: % (%)', v_league, sqlerrm, sqlstate;
      v_failed := v_failed || jsonb_build_object('league_id', v_league, 'error', sqlerrm, 'code', sqlstate);
      insert into public.repair_log (kind, league_id, trading_day, happened_at, worked, detail)
      values ('claims_move_failed', v_league, v_before, p_now, false,
              jsonb_build_object('error', sqlerrm, 'code', sqlstate))
      on conflict (kind, league_id, trading_day) do nothing;
    end;
  end loop;
  return jsonb_build_object('moved', v_moved, 'leagues', v_leagues, 'failed', v_failed);
end;
$$;

-- claims_move_unrun_league(league, now) -> claims moved. The run's read calls it: an error RAISES (the
-- run's attempt fails and is retried), never a read of claims that should have moved.
create or replace function public.claims_move_unrun_league(p_league_id uuid, p_now timestamptz default now())
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_st    record;
  v_after date;
begin
  select s.status, s.trading_day, s.next_trading_day, s.session_close_at into v_st
    from public.trading_window_status(p_now) s;
  if v_st.status = 'open' then
    v_after := public._claims_day_after(v_st.session_close_at);
  end if;
  return public._claims_move_league(p_league_id, v_st.status, v_st.trading_day, v_st.next_trading_day, v_after, p_now);
end;
$$;

-- 5. The run's read: 20261212300000's body plus the move ---------------------------------------------

create or replace function public.claims_run_state(p_league_id uuid, p_run_date date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if p_league_id is null or p_run_date is null then
    raise exception 'claims_run_state: league and date required' using errcode = '22023';
  end if;
  -- 20261224000000: the move for this league FIRST, so the run is never handed a claim of an earlier
  -- day (it would fail it as missed_run). Its locks (claims-run, then the claims) come before
  -- _waiver_order_fill's waiver-order lock, the order commit_claims_run takes them in.
  perform public.claims_move_unrun_league(p_league_id, now());
  perform public._waiver_order_fill(p_league_id);
  return jsonb_build_object(
    'already_ran', exists (select 1 from public.claims_runs r where r.league_id = p_league_id and r.run_date = p_run_date),
    'claims', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'user_id', c.user_id, 'symbol', c.symbol, 'sell_symbol', c.sell_symbol,
               'funded_by', c.funded_by, 'run_date', c.run_date, 'placed_at', c.placed_at,
               'claim_order', c.claim_order)
             order by c.placed_at, c.id)
        from public.claims c
       where c.league_id = p_league_id and c.status = 'pending' and c.run_date <= p_run_date), '[]'::jsonb),
    'order', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position)
        from public.waiver_order w where w.league_id = p_league_id), '[]'::jsonb));
end;
$$;

-- 6. The check that the run happened ------------------------------------------------------------------

-- _claims_run_late_leagues(now) -> (league_id, trading_day): the window open for 15 minutes or more, a
-- pending claim due (run_date <= the trading day), and no claims_runs row for that league and day.
create or replace function public._claims_run_late_leagues(p_now timestamptz default now())
returns table (league_id uuid, trading_day date)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select distinct c.league_id, s.trading_day
    from public.trading_window_status(p_now) s
    join public.claims c on c.status = 'pending' and c.run_date <= s.trading_day
   where s.status = 'open'
     and s.session_open_at is not null
     and p_now >= s.session_open_at + interval '15 minutes'
     and not exists (select 1 from public.claims_runs r
                      where r.league_id = c.league_id and r.run_date = s.trading_day)
$$;

-- _claims_repair_settle() -> rows settled: a late row whose run is now recorded worked.
create or replace function public._claims_repair_settle()
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer;
begin
  update public.repair_log g
     set worked = true
   where g.kind = 'claims_run_late' and g.worked is null
     and exists (select 1 from public.claims_runs r
                  where r.league_id = g.league_id and r.run_date = g.trading_day);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- _claims_post_due(last_post_at, now) -> a late league is due a post: never posted, or the last post
-- 5 minutes ago or more.
create or replace function public._claims_post_due(p_last_post_at timestamptz, p_now timestamptz)
returns boolean
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select p_last_post_at is null or p_now >= p_last_post_at + interval '5 minutes'
$$;

-- claims_run_check(now) -> how many late leagues are due a post in this call: each league in its first
-- late minute, then every 5 minutes while it stays late (0 in between, and 0 once its run is recorded or
-- its day has passed). Each one due has detail.posts and detail.last_post_at bumped. The cron posts to
-- claims-run when this is above 0.
create or replace function public.claims_run_check(p_now timestamptz default now())
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer;
begin
  perform public._claims_repair_settle();
  insert into public.repair_log (kind, league_id, trading_day, happened_at, detail)
  select 'claims_run_late', l.league_id, l.trading_day, p_now, '{}'::jsonb
    from public._claims_run_late_leagues(p_now) l
   order by l.league_id
  on conflict (kind, league_id, trading_day) do nothing;
  -- The rows due a post: unsettled, STILL late now for that same day (the join), and due by the rule.
  update public.repair_log g
     set detail = g.detail || jsonb_build_object(
                    'last_post_at', p_now,
                    'posts', coalesce((g.detail ->> 'posts')::integer, 0) + 1)
    from public._claims_run_late_leagues(p_now) l
   where g.kind = 'claims_run_late' and g.worked is null
     and g.league_id = l.league_id and g.trading_day = l.trading_day
     and public._claims_post_due((g.detail ->> 'last_post_at')::timestamptz, p_now);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- 7. Grants ---------------------------------------------------------------------------------------------

revoke all on function public._claims_move_rule(text, date, date, date, boolean)            from public, anon, authenticated, service_role;
revoke all on function public._claims_day_after(timestamptz)                                from public, anon, authenticated, service_role;
revoke all on function public._claims_move_league(uuid, text, date, date, date, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.claims_move_unrun(timestamptz)                                from public, anon, authenticated, service_role;
revoke all on function public.claims_move_unrun_league(uuid, timestamptz)                   from public, anon, authenticated, service_role;
revoke all on function public._claims_run_late_leagues(timestamptz)                         from public, anon, authenticated, service_role;
revoke all on function public._claims_repair_settle()                                       from public, anon, authenticated, service_role;
revoke all on function public._claims_post_due(timestamptz, timestamptz)                    from public, anon, authenticated, service_role;
revoke all on function public.claims_run_check(timestamptz)                                 from public, anon, authenticated, service_role;
-- claims_run_state(uuid, date): CREATE OR REPLACE keeps its ACL (service_role only); checked by proacl.

-- 8. The two crons --------------------------------------------------------------------------------------

-- The move, every minute (under the longer hours Monday's close is one hour before Tuesday's open).
-- Database only: no post, no key.
select cron.unschedule('claims_move_unrun')
 where exists (select 1 from cron.job where jobname = 'claims_move_unrun');

select cron.schedule(
  'claims_move_unrun',
  '* * * * *',
  $$ select public.claims_move_unrun(); $$
);

-- The check, every minute. It posts to claims-run when a late league is due a post (its first late
-- minute, then every 5 minutes while it stays late). The post sits in its own subtransaction: if it raises (a missing vault key, a pg_net error), the late
-- row the check just wrote is KEPT, and the failure is a WARNING, not a rolled-back record.
select cron.unschedule('claims_run_check')
 where exists (select 1 from cron.job where jobname = 'claims_run_check');

select cron.schedule(
  'claims_run_check',
  '* * * * *',
  $cmd$
  do $do$
  begin
    if public.claims_run_check() > 0 then
      begin
        perform net.http_post(
          url     := 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/claims-run',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_apikey' limit 1)
          ),
          body    := '{}'::jsonb,
          timeout_milliseconds := 180000
        );
      exception when others then
        raise warning 'claims_run_check: the post to claims-run failed: % (%)', sqlerrm, sqlstate;
      end;
    end if;
  end
  $do$;
  $cmd$
);
