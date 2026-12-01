-- ============================================================================
-- Crests (4/9): award_crests(league), worked out from the record
-- ============================================================================
-- Plan: docs/plans/2026-11-25-crests.md, "How it works": "Awards are worked out
-- from the record, not fired as events. One function, given a league, reads what
-- has been recorded and writes any crest a manager has earned and does not hold.
-- It can be run again at any time and writes nothing twice." The readings are
-- the plan's rulings (Settled during the build 1-8, Settled from the second
-- report 1-10 and its three corrections) and the Orchestrator's answers of
-- 2026-11-30 (hold back on doubt; an unattributed takeover holds the league).
--
-- CONVENTIONS EVERY CREST BELOW USES
--   * Earner (_crest_earners): a uuid id with a user_profiles row, no
--     account_deletions row, and a league_members row in THIS league with
--     deleted_at NULL (a hidden leaver after the season still earns). Bots,
--     test ids and deleted seats are compared like anyone and earn nothing.
--   * Takeover cut-off T (ruling 1): league_seat_takeovers.taken_at for the
--     earner in this league, NULL for a seat never taken over. A week counts
--     only if week_start >= T; an act (a claim, a pick, a buy) only if its own
--     time >= T; the champion/runner-up/playoffs/finishing go to whoever holds
--     the seat when they happen; top seed, top scorer, unbeaten and last place
--     only to a seat held all regular season (T <= the first regular week).
--   * A takeover whose time was lost (more accepted takeover codes in a league
--     than league_seat_takeovers rows: its notice went with an account
--     deletion) affects ONLY the seat that was taken, and only before the day
--     the record starts (ruling 1, the Planner's correction of 2026-11-30):
--     _crest_resolve_unattributed records that seat with taken_at = the record
--     start (the backfill's day; for a gap first seen later, the run that sees
--     it) and source record_start. The accepted code names only the OLD seat id
--     (take_over_team rewrites every row to the new one), so the seat is found
--     from the record: a member whose account (auth.users) was created AFTER their seat's
--     joined_at can only have taken it over. If that does not account for every
--     lost takeover, every seat that COULD be it gets the cut-off (each member
--     with no takeover row, except the league's proven creator), never the
--     whole league. Every run reports each such seat as unattributed_takeover.
--     A league whose gap is not resolved yet is left out of OTHER leagues'
--     across-season reads until its own run resolves it.
--   * Week complete (_crest_league_weeks): every regular row of that week is
--     scored AND the week's teams are exactly the schedule's seats, each once.
--     The expected set comes from the SCHEDULE (the ids on the regular-season
--     matchups), never from league_members: a deleted seat keeps playing under
--     its id, and take_over_team rewrites a seat's id on every row, so the
--     schedule is the set that stays self-consistent. A week that is not
--     complete holds its weekly crests back; it is never skipped.
--   * Places are worked out from matchups (_crest_rank feeds
--     _league_standings_rank_core a roster taken from the schedule), never read
--     from league_standings. End-of-season places also require a REAL season
--     (_crest_season: completed by complete_league_season, season_number =
--     the league row's, a scored final whose winner/loser are the stored
--     champion/runner-up) and must agree with final_standings, else held back
--     as final_standings_mismatch.
--   * Weekly ties: dollars, then percent to split ONLY when every tied side
--     has a percent (a NULL percent is "no stocks" or "before 2026-11-20", never
--     0); still level, each earns.
--
-- WHAT A RUN RETURNS (and the sweep stores in crest_league_runs.last_report):
--   {league_id, status, backfill, looked_at{...}, given[{crest,user_id,week}],
--    held_back[{crest, reason, ...}]}
-- so a run that writes nothing says why, and every verdict names its scope.
--
-- SNAPSHOTS: award_crests is volatile plpgsql, so each statement reads a fresh snapshot. Each crest's
-- guard and candidates are ONE statement (one consistent view); a scoring or takeover commit landing
-- between two statements can give one crest a later view than another. Every such case errs toward
-- holding back (a week seen incomplete waits for the next run), never toward a wrong grant.
--
-- IDEMPOTENT: every candidate goes through one INSERT ... ON CONFLICT
-- (user_id, crest_id) DO NOTHING. A second run writes nothing. Nothing is ever
-- deleted or taken back.
--
-- SECURITY. Every function SECURITY DEFINER, search_path pinned, owner only
-- (REVOKE from public, anon, authenticated, service_role). Only the sweep (pg_cron,
-- running as the owner) and the backfill call award_crests.
-- ============================================================================

-- ---- helpers --------------------------------------------------------------------------

-- WHEN A MATCHUP ROW IS SCORED: the rule PR #649 settled for process-week-results (Copilot on #650).
--   regular season: team1_gain set AND (a bye, team2 NULL, OR team2_gain set): a two-sided row with only
--                   team1_gain is HALF-WRITTEN, not scored (the CLAUDE.md partial-state family);
--   playoffs:       both teams AND both gains. A NULL team2 in the playoffs is a placeholder slot, never a
--                   bye (isByeWeek = !team2_user_id && !is_playoff, index.ts:960; isScoreableNow drops
--                   null-slot playoff rows, playoff-progression.ts:314-318).
-- Every "scored" test in this file goes through it.
create or replace function public._crest_scored(p_is_playoff boolean, p_team1 text, p_team2 text,
                                                p_gain1 numeric, p_gain2 numeric)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when coalesce(p_is_playoff, false) then p_team1 is not null and p_team2 is not null
                                            and p_gain1 is not null and p_gain2 is not null
    else p_team1 is not null and p_gain1 is not null and (p_team2 is null or p_gain2 is not null)
  end
$$;

-- How many accepted takeovers of this league have no recorded time (their notice went with an account deletion).
create or replace function public._crest_lost_takeovers(p_league_id uuid)
returns int
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select greatest(
    (select count(*) from public.league_invites i
      where i.league_id = p_league_id and i.kind = 'takeover' and i.status = 'accepted')
  - (select count(*) from public.league_seat_takeovers t where t.league_id = p_league_id), 0)::int
$$;

-- Every LIVE seat that could be a lost takeover: a uuid member, not a deleted seat, with no recorded takeover,
-- and not the league's proven creator (never handed over, their row made with the league). A deleted seat is
-- left out on purpose: it earns nothing, so no crest can be wrongly given through it.
create or replace function public._crest_lost_takeover_candidates(p_league_id uuid)
returns table(user_id text, proven boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select lower(m.user_id),
         -- PROVEN: the account (auth.users, never user_profiles: the 2026-10-05 profile backfill stamped
         -- every older profile with that day) is newer than the seat it holds.
         coalesce(au.created_at > m.joined_at, false)
    from public.league_members m
    join public.leagues l on l.id = m.league_id
    left join auth.users au on au.id = public._crest_uuid(m.user_id)
   where m.league_id = p_league_id
     and m.deleted_at is null
     and m.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and not exists (select 1 from public.league_seat_takeovers t
                      where t.league_id = m.league_id and t.user_id = lower(m.user_id))
     and not (lower(m.user_id) = lower(l.commissioner_id)
              and l.previous_league_id is null
              and not exists (select 1 from public.league_notifications n
                               where n.league_id = l.id and n.kind = 'commissioner_transferred')
              and m.joined_at between l.created_at - interval '10 minutes' and l.created_at + interval '10 minutes')
$$;

-- A lost takeover that is NOT yet resolved: there is one, and a live seat could still be it. Other
-- leagues' across-season reads leave such a league out (and say so) until its own run resolves it.
create or replace function public._crest_league_unattributed(p_league_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public._crest_lost_takeovers(p_league_id) > 0
     and exists (select 1 from public._crest_lost_takeover_candidates(p_league_id))
$$;

-- Records the seat(s) of a lost takeover with the record-start cut-off. Idempotent; returns the seats it recorded.
create or replace function public._crest_resolve_unattributed(p_league_id uuid, p_record_start timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_missing int := public._crest_lost_takeovers(p_league_id);
  v_proven  int;
  v_out     jsonb;
begin
  if v_missing <= 0 then
    return '[]'::jsonb;
  end if;
  select count(*) filter (where c.proven) into v_proven from public._crest_lost_takeover_candidates(p_league_id) c;
  -- Enough proven seats: exactly those. Otherwise every live seat that could be it (never the whole league).
  with ins as (
    insert into public.league_seat_takeovers (league_id, user_id, taken_at, source)
    select p_league_id, c.user_id, p_record_start, 'record_start'
      from public._crest_lost_takeover_candidates(p_league_id) c
     where c.proven or v_proven < v_missing
    on conflict (league_id, user_id) do nothing
    returning user_id, taken_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('user_id', ins.user_id, 'counts_from', ins.taken_at)), '[]'::jsonb)
    into v_out from ins;
  if v_out <> '[]'::jsonb then
    raise warning 'crests: league % has % takeover(s) whose time was lost; seats cut off from %: %',
      p_league_id, v_missing, p_record_start, v_out;
  end if;
  return v_out;
end;
$$;

create or replace function public._crest_earners(p_league_id uuid)
returns table(user_id text, uid uuid, taken_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select lower(m.user_id), public._crest_uuid(m.user_id),
         (select t.taken_at from public.league_seat_takeovers t
           where t.league_id = m.league_id and t.user_id = lower(m.user_id))
    from public.league_members m
   where m.league_id = p_league_id
     and m.deleted_at is null
     and m.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and exists (select 1 from public.user_profiles p where p.id = public._crest_uuid(m.user_id))
     and not exists (select 1 from public.account_deletions d where d.user_id = public._crest_uuid(m.user_id))
$$;

-- One row per regular-season week the league SHOULD have: 1..leagues.num_weeks (the schedule's length,
-- written by finalize_league_draft), plus any week that has rows beyond it. A week with NO rows is a row
-- here too (total 0, complete false): judging completeness only over weeks that have rows would read a
-- wholly missing week as "every week complete" (supabase-reviewer MEDIUM-1, the CLAUDE.md partial-state
-- family). When num_weeks is NULL the expected set falls back to 1..the highest week with rows, so a
-- gap inside it is still caught; season-level crests additionally require num_weeks (award_crests).
create or replace function public._crest_league_weeks(p_league_id uuid)
returns table(week_number int, week_start timestamptz, week_end timestamptz, total int, scored int,
              not_recorded int, roster_ok boolean, complete boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with reg as (
    select m.* from public.matchups m
     where m.league_id = p_league_id and coalesce(m.is_playoff, false) = false
  ),
  expected as (
    select generate_series(1, greatest(coalesce((select l.num_weeks from public.leagues l where l.id = p_league_id), 0),
                                       coalesce((select max(r.week_number) from reg r), 0)))::int as week_number
  ),
  seats as (
    select lower(r.team1_user_id) as u from reg r where r.team1_user_id is not null
    union
    select lower(r.team2_user_id) from reg r where r.team2_user_id is not null
  ),
  appearances as (
    select r.week_number, lower(r.team1_user_id) as u from reg r where r.team1_user_id is not null
    union all
    select r.week_number, lower(r.team2_user_id) from reg r where r.team2_user_id is not null
  ),
  roster as (
    select a.week_number,
           count(*)::int as n_app,
           count(distinct a.u)::int as n_distinct,
           count(distinct a.u) filter (where a.u in (select s.u from seats s))::int as n_known
      from appearances a group by a.week_number
  ),
  per_week as (
    select r.week_number::int as week_number,
           min(r.week_start) as week_start, max(r.week_end) as week_end,
           count(*)::int as total,
           count(*) filter (where public._crest_scored(r.is_playoff, r.team1_user_id, r.team2_user_id,
                                                      r.team1_gain, r.team2_gain))::int as scored,
           count(*) filter (where r.outcome_reason = 'not_recorded')::int as not_recorded
      from reg r group by r.week_number
  )
  select e.week_number,
         pw.week_start, pw.week_end,
         coalesce(pw.total, 0), coalesce(pw.scored, 0), coalesce(pw.not_recorded, 0),
         coalesce(ro.n_app = (select count(*) from seats) and ro.n_distinct = ro.n_app and ro.n_known = ro.n_app, false),
         coalesce(pw.total, 0) > 0 and pw.total = pw.scored
           and coalesce(ro.n_app = (select count(*) from seats) and ro.n_distinct = ro.n_app and ro.n_known = ro.n_app, false)
    from expected e
    left join per_week pw on pw.week_number = e.week_number
    left join roster ro on ro.week_number = e.week_number
$$;

-- Standings through a week, from matchups only (the 2-argument
-- league_standings_ranked's tally, with the ROSTER taken from the schedule
-- instead of the league_standings table, its known gap).
create or replace function public._crest_rank(p_league_id uuid, p_through_week int)
returns table(user_id text, rank int, wins numeric, losses numeric, ties numeric, points_for numeric)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_rows  jsonb;
  v_games jsonb;
begin
  with scored as (
    select lower(m.team1_user_id) as t1, lower(m.team2_user_id) as t2, m.team1_gain, m.team2_gain,
           lower(m.winner_user_id) as w, coalesce(m.is_tie, false) as is_tie
      from public.matchups m
     where m.league_id = p_league_id and m.week_number <= p_through_week
       and coalesce(m.is_playoff, false) = false and public._crest_scored(m.is_playoff, m.team1_user_id, m.team2_user_id, m.team1_gain, m.team2_gain)
  ),
  sides as (
    select sc.t1 as u, sc.team1_gain as gf, coalesce(sc.team2_gain, 0) as ga,
           (sc.t2 is not null and sc.w = sc.t1) as won,
           (sc.t2 is not null and sc.w = sc.t2) as lost,
           (sc.t2 is not null and sc.is_tie) as tied
      from scored sc
    union all
    select sc.t2, coalesce(sc.team2_gain, 0), sc.team1_gain, (sc.w = sc.t2), (sc.w = sc.t1), sc.is_tie
      from scored sc where sc.t2 is not null
  ),
  tally as (
    select sd.u,
           sum(case when sd.won  then 1 else 0 end)::numeric as wins,
           sum(case when sd.lost then 1 else 0 end)::numeric as losses,
           sum(case when sd.tied then 1 else 0 end)::numeric as ties,
           sum(sd.gf)::numeric as pf, sum(sd.ga)::numeric as pa
      from sides sd group by sd.u
  ),
  roster as (
    select distinct lower(x.u) as u from (
      select m.team1_user_id as u from public.matchups m
       where m.league_id = p_league_id and coalesce(m.is_playoff, false) = false and m.team1_user_id is not null
      union
      select m.team2_user_id from public.matchups m
       where m.league_id = p_league_id and coalesce(m.is_playoff, false) = false and m.team2_user_id is not null
    ) x
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', r.u, 'wins', coalesce(t.wins, 0), 'losses', coalesce(t.losses, 0),
           'ties', coalesce(t.ties, 0), 'points_for', coalesce(t.pf, 0), 'points_against', coalesce(t.pa, 0),
           'joined_at', (select lm.joined_at from public.league_members lm
                          where lm.league_id = p_league_id and lower(lm.user_id) = r.u limit 1))), '[]'::jsonb)
    into v_rows
    from roster r left join tally t on t.u = r.u;

  select coalesce(jsonb_agg(jsonb_build_object(
           't1', lower(m.team1_user_id), 't2', lower(m.team2_user_id), 'w', lower(m.winner_user_id))), '[]'::jsonb)
    into v_games
    from public.matchups m
   where m.league_id = p_league_id and m.week_number <= p_through_week
     and coalesce(m.is_playoff, false) = false and m.team2_user_id is not null
     and public._crest_scored(m.is_playoff, m.team1_user_id, m.team2_user_id, m.team1_gain, m.team2_gain);

  return query
  select c.user_id, c.rank, c.wins, c.losses, c.ties, c.points_for
    from public._league_standings_rank_core(v_rows, v_games) c;
end;
$$;

-- The league row's own season, and whether it is REAL (second report, correction 1).
create or replace function public._crest_season(p_league_id uuid)
returns table(ok boolean, reason text, season_number int, completed_at timestamptz,
              champion text, runner_up text, final_standings jsonb, final_week_start timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_l      record;
  v_s      record;
  v_round  int;
  v_n      int;
  v_win    text;
  v_lose   text;
  v_scored boolean;
  v_start  timestamptz;
begin
  select l.season_number into v_l from public.leagues l where l.id = p_league_id;
  if not found then
    ok := false; reason := 'no_league'; return next; return;
  end if;
  select s.* into v_s from public.league_seasons s
   where s.league_id = p_league_id and s.season_number = v_l.season_number;
  if not found then
    ok := false; reason := 'no_season'; return next; return;
  end if;
  season_number   := v_s.season_number;
  completed_at    := v_s.completed_at;
  champion        := lower(v_s.champion_user_id);
  runner_up       := lower(v_s.runner_up_user_id);
  final_standings := v_s.final_standings;
  if v_s.completed_at is null then
    ok := false; reason := 'season_not_completed'; return next; return;
  end if;
  select max(m.playoff_round_number) into v_round
    from public.matchups m where m.league_id = p_league_id and m.is_playoff is true;
  if v_round is null then
    ok := false; reason := 'no_playoff_final'; return next; return;
  end if;
  select count(*)::int, max(lower(m.winner_user_id)),
         max(case when lower(m.winner_user_id) = lower(m.team1_user_id) then lower(m.team2_user_id)
                  else lower(m.team1_user_id) end),
         bool_and(public._crest_scored(m.is_playoff, m.team1_user_id, m.team2_user_id, m.team1_gain, m.team2_gain)), min(m.week_start)
    into v_n, v_win, v_lose, v_scored, v_start
    from public.matchups m
   where m.league_id = p_league_id and m.is_playoff is true
     and m.playoff_round_number = v_round and m.bracket_position = 0;
  final_week_start := v_start;
  if v_n <> 1 or not v_scored or v_win is null then
    ok := false; reason := 'no_scored_final'; return next; return;
  end if;
  if v_win is distinct from lower(v_s.champion_user_id) or v_lose is distinct from lower(v_s.runner_up_user_id) then
    ok := false; reason := 'champion_mismatch'; return next; return;
  end if;
  ok := true;
  return next;
end;
$$;

-- Seed 1 worked out from matchups, checked against the bracket.
create or replace function public._crest_top_seed(p_league_id uuid)
returns table(user_id text, ok boolean, reason text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_weeks   int;
  v_incompl int;
  v_r1      text;
  v_b1      text;
begin
  select count(*) filter (where not w.complete)::int, max(w.week_number)::int
    into v_incompl, v_weeks
    from public._crest_league_weeks(p_league_id) w;
  if (select l.num_weeks from public.leagues l where l.id = p_league_id) is null then
    ok := false; reason := 'num_weeks_unknown'; return next; return;
  end if;
  if v_weeks is null or v_incompl > 0 then
    ok := false; reason := 'regular_season_incomplete'; return next; return;
  end if;
  select r.user_id into v_r1 from public._crest_rank(p_league_id, v_weeks) r where r.rank = 1;
  select case when m.team1_seed = 1 then lower(m.team1_user_id) else lower(m.team2_user_id) end into v_b1
    from public.matchups m
   where m.league_id = p_league_id and m.is_playoff is true and (m.team1_seed = 1 or m.team2_seed = 1)
   order by m.playoff_round_number, m.bracket_position
   limit 1;
  if v_b1 is null then
    ok := false; reason := 'no_bracket_seed_1'; return next; return;
  end if;
  if v_r1 is distinct from v_b1 then
    ok := false; reason := 'seed_mismatch'; return next; return;
  end if;
  user_id := v_r1; ok := true;
  return next;
end;
$$;

-- ---- the award ------------------------------------------------------------------------

create or replace function public.award_crests(p_league_id uuid, p_backfill boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_league    record;
  v_cand      jsonb := '[]'::jsonb;
  v_held      jsonb := '[]'::jsonb;
  v_given     jsonb;
  v_x         jsonb;
  v_season    record;
  v_seed      record;
  v_weeks     int;
  v_incompl   int;
  v_first_reg timestamptz;
  v_first_po  timestamptz;
  v_last_pick timestamptz;
  v_mismatch  int;
  v_looked    jsonb;
  v_src       text := case when p_backfill then 'backfill' else 'award' end;
  v_rev       timestamptz := case when p_backfill then now() end;
begin
  select l.id, l.name, l.draft_status, l.season_status, l.season_number, l.previous_league_id, l.num_weeks,
         coalesce(l.lineage_id, l.id) as lineage
    into v_league
    from public.leagues l where l.id = p_league_id;
  if not found then
    return jsonb_build_object('league_id', p_league_id, 'status', 'no_league', 'given', '[]'::jsonb,
                              'held_back', '[]'::jsonb);
  end if;
  if v_league.draft_status is distinct from 'completed' then
    return jsonb_build_object('league_id', p_league_id, 'status', 'draft_not_completed', 'given', '[]'::jsonb,
                              'held_back', '[]'::jsonb);
  end if;
  -- A takeover whose time was lost: cut off only the seat(s) it could be, from now (the backfill
  -- has already done this from the record-start day for every gap that existed at the push).
  perform public._crest_resolve_unattributed(p_league_id, now());
  -- Every such seat stays visible in every run's report.
  select coalesce(jsonb_agg(jsonb_build_object('crest', '*', 'reason', 'unattributed_takeover',
                                               'user_id', t.user_id, 'counts_from', t.taken_at) order by t.user_id),
                  '[]'::jsonb)
    into v_x
    from public.league_seat_takeovers t where t.league_id = p_league_id and t.source = 'record_start';
  v_held := v_held || v_x;
  -- A lost takeover that no live seat can be (e.g. its manager later deleted their account too): nothing is
  -- held, but it is said, so the count never reads as clean.
  if public._crest_lost_takeovers(p_league_id) > 0 and not public._crest_league_unattributed(p_league_id) then
    v_held := v_held || jsonb_build_array(jsonb_build_object('crest', '*', 'reason', 'lost_takeover_no_live_seat',
                                                             'count', public._crest_lost_takeovers(p_league_id)));
  end if;
  -- Other leagues of these managers with a lost takeover not yet resolved: left out of the across-season
  -- reads below until their own run resolves them. Named, so the verdict's scope matches its evidence.
  select coalesce(jsonb_agg(jsonb_build_object('crest', 'across_seasons', 'reason', 'other_league_unresolved_takeover',
                                               'league_id', u.league_id)), '[]'::jsonb)
    into v_x
    from (select distinct x.league_id
            from public._crest_earners(p_league_id) e
            join public.league_members x on lower(x.user_id) = e.user_id
           where x.league_id <> p_league_id and public._crest_league_unattributed(x.league_id)) u;
  v_held := v_held || v_x;

  select count(*) filter (where not w.complete)::int, max(w.week_number)::int, min(w.week_start)
    into v_incompl, v_weeks, v_first_reg
    from public._crest_league_weeks(p_league_id) w;
  select min(m.week_start) into v_first_po
    from public.matchups m where m.league_id = p_league_id and m.is_playoff is true;
  select max(d.recorded_at) into v_last_pick from public.drafts d where d.league_id = p_league_id;
  select * into v_season from public._crest_season(p_league_id);
  select * into v_seed from public._crest_top_seed(p_league_id);

  select jsonb_build_object(
           'earners', (select count(*) from public._crest_earners(p_league_id)),
           'regular_weeks', coalesce(v_weeks, 0),
           'complete_weeks', (select coalesce(jsonb_agg(w.week_number order by w.week_number), '[]'::jsonb)
                                from public._crest_league_weeks(p_league_id) w where w.complete),
           'playoff_rows', (select count(*) from public.matchups m
                             where m.league_id = p_league_id and m.is_playoff is true),
           'season_status', v_league.season_status,
           'real_season', v_season.ok,
           'season_reason', v_season.reason,
           'top_seed', v_seed.reason)
    into v_looked;

  -- Weeks that are due (started) but not complete: every weekly crest holds them back.
  select coalesce(jsonb_agg(jsonb_build_object('crest', 'weekly', 'reason', 'week_incomplete',
           'week', w.week_number, 'scored', w.scored, 'total', w.total, 'roster_ok', w.roster_ok)
           order by w.week_number), '[]'::jsonb)
    into v_x
    from public._crest_league_weeks(p_league_id) w
   where not w.complete
     and (w.scored > 0 or w.week_start <= now()
          -- a week with no rows at all, before a week that has some: missing, not just "not yet"
          or (w.total = 0 and exists (select 1 from public.matchups m where m.league_id = p_league_id
                                        and coalesce(m.is_playoff, false) = false and m.week_number > w.week_number)));
  v_held := v_held || v_x;

  -- ---- first_draft (ruling 2: auto-picks count) -------------------------------------
  select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'first_draft', 'o', 0)), '[]'::jsonb) into v_x
    from public._crest_earners(p_league_id) e
   where e.taken_at is null or (v_last_pick is not null and e.taken_at <= v_last_pick);
  v_cand := v_cand || v_x;

  -- ---- first_week_won (ruling 3), regular and playoffs ---------------------------------
  select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'first_week_won', 'w', m.week_number,
                                               'o', m.week_number)), '[]'::jsonb) into v_x
    from public.matchups m
    join public._crest_earners(p_league_id) e on e.user_id = lower(m.winner_user_id)
   where m.league_id = p_league_id
     and public._crest_scored(m.is_playoff, m.team1_user_id, m.team2_user_id, m.team1_gain, m.team2_gain)
     and m.team1_user_id is not null and m.team2_user_id is not null
     and m.outcome_reason is distinct from 'bye_no_result'
     and m.outcome_reason is distinct from 'playoff_no_opponent'
     and m.outcome_reason is distinct from 'both_empty_playoff_seed_tiebreak'
     and m.outcome_reason is distinct from 'both_empty_tie'
     and (e.taken_at is null or m.week_start >= e.taken_at);
  v_cand := v_cand || v_x;

  -- ---- first_claim_won (correction 3: claims move with a takeover) -----------------------
  select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'first_claim_won', 'o', 0,
                                               'd', jsonb_build_object('symbol', c.symbol, 'run_date', c.run_date))),
                  '[]'::jsonb) into v_x
    from public.claims c
    join public._crest_earners(p_league_id) e on e.user_id = lower(c.user_id)
   where c.league_id = p_league_id and c.status = 'won'
     and (e.taken_at is null or c.placed_at >= e.taken_at);
  v_cand := v_cand || v_x;

  -- ---- best_week and worst_week (ruling 5): complete regular weeks -----------------------
  with wk as (select w.week_number from public._crest_league_weeks(p_league_id) w where w.complete),
  sides as (
    select m.week_number, m.week_start, lower(m.team1_user_id) as u, m.team1_gain as g, m.team1_percent_gain as pct
      from public.matchups m
     where m.league_id = p_league_id and coalesce(m.is_playoff, false) = false
       and m.week_number in (select wk.week_number from wk)
    union all
    select m.week_number, m.week_start, lower(m.team2_user_id), m.team2_gain, m.team2_percent_gain
      from public.matchups m
     where m.league_id = p_league_id and coalesce(m.is_playoff, false) = false and m.team2_user_id is not null
       and m.week_number in (select wk.week_number from wk)
  ),
  ext as (select s.week_number, max(s.g) as hi, min(s.g) as lo from sides s group by s.week_number),
  best as (select s.* from sides s join ext x on x.week_number = s.week_number where s.g = x.hi),
  worst as (select s.* from sides s join ext x on x.week_number = s.week_number where s.g = x.lo),
  best_t as (select b.week_number, count(*) as n, bool_and(b.pct is not null) as allpct, max(b.pct) as p
               from best b group by b.week_number),
  worst_t as (select b.week_number, count(*) as n, bool_and(b.pct is not null) as allpct, min(b.pct) as p
                from worst b group by b.week_number),
  winners as (
    select 'best_week'::text as c, b.week_number, b.week_start, b.u
      from best b join best_t t on t.week_number = b.week_number
     where t.n = 1 or not t.allpct or b.pct = t.p
    union all
    select 'worst_week', b.week_number, b.week_start, b.u
      from worst b join worst_t t on t.week_number = b.week_number
     where t.n = 1 or not t.allpct or b.pct = t.p
  )
  select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', wn.c, 'w', wn.week_number, 'o', wn.week_number)),
                  '[]'::jsonb) into v_x
    from winners wn
    join public._crest_earners(p_league_id) e on e.user_id = wn.u
   where e.taken_at is null or wn.week_start >= e.taken_at;
  v_cand := v_cand || v_x;

  -- ---- biggest_margin (second report Q4: only matchups both managers played) -------------
  -- A complete week with any 'not_recorded' row is held back: before 2026-11-20 a
  -- forfeit cannot be told from a played week (Orchestrator, 2026-11-30, Q3).
  select coalesce(jsonb_agg(jsonb_build_object('crest', 'biggest_margin', 'reason', 'not_recorded', 'week', w.week_number)
           order by w.week_number), '[]'::jsonb)
    into v_x
    from public._crest_league_weeks(p_league_id) w where w.complete and w.not_recorded > 0;
  v_held := v_held || v_x;

  with wk as (select w.week_number from public._crest_league_weeks(p_league_id) w
               where w.complete and w.not_recorded = 0),
  played as (
    select m.week_number, m.week_start, lower(m.winner_user_id) as u,
           abs(m.team1_gain - m.team2_gain) as margin
      from public.matchups m
     where m.league_id = p_league_id and coalesce(m.is_playoff, false) = false
       and m.week_number in (select wk.week_number from wk)
       and m.team2_user_id is not null and m.winner_user_id is not null
       and m.outcome_reason in ('dollar_gain', 'percent_tiebreak')
       and public._crest_scored(m.is_playoff, m.team1_user_id, m.team2_user_id, m.team1_gain, m.team2_gain)
  ),
  top as (select p.week_number, max(p.margin) as mx from played p group by p.week_number)
  select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'biggest_margin', 'w', p.week_number,
                                               'o', p.week_number)), '[]'::jsonb) into v_x
    from played p
    join top t on t.week_number = p.week_number and p.margin = t.mx
    join public._crest_earners(p_league_id) e on e.user_id = p.u
   where e.taken_at is null or p.week_start >= e.taken_at;
  v_cand := v_cand || v_x;

  -- ---- beat_first_place, regular season (second report: W >= 2, every week <= W complete) ---
  with wk as (select w.week_number, w.complete from public._crest_league_weeks(p_league_id) w),
  ready as (
    select w.week_number from wk w
     where w.week_number >= 2
       and not exists (select 1 from wk x where x.week_number <= w.week_number and not x.complete)
  ),
  firsts as (
    select r.week_number, f.user_id as first_u
      from ready r cross join lateral (
        select k.user_id from public._crest_rank(p_league_id, r.week_number - 1) k where k.rank = 1) f
  ),
  beats as (
    select m.week_number, m.week_start, lower(m.winner_user_id) as u
      from public.matchups m
      join firsts f on f.week_number = m.week_number
     where m.league_id = p_league_id and coalesce(m.is_playoff, false) = false
       and m.team2_user_id is not null and m.winner_user_id is not null
       and public._crest_scored(m.is_playoff, m.team1_user_id, m.team2_user_id, m.team1_gain, m.team2_gain)
       and f.first_u in (lower(m.team1_user_id), lower(m.team2_user_id))
       and lower(m.winner_user_id) <> f.first_u
  )
  select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'beat_first_place', 'w', b.week_number,
                                               'o', b.week_number)), '[]'::jsonb) into v_x
    from beats b join public._crest_earners(p_league_id) e on e.user_id = b.u
   where e.taken_at is null or b.week_start >= e.taken_at;
  v_cand := v_cand || v_x;

  -- ... and in the playoffs: a playoff win over seed 1 (second report, Q5) ------------------
  if v_first_po is not null then
    if v_seed.ok then
      select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'beat_first_place', 'w', m.week_number,
                                                   'o', m.week_number, 'd', jsonb_build_object('playoff', true))),
                      '[]'::jsonb) into v_x
        from public.matchups m
        join public._crest_earners(p_league_id) e on e.user_id = lower(m.winner_user_id)
       where m.league_id = p_league_id and m.is_playoff is true
         and public._crest_scored(m.is_playoff, m.team1_user_id, m.team2_user_id, m.team1_gain, m.team2_gain)
         and m.team1_user_id is not null and m.team2_user_id is not null
         and v_seed.user_id in (lower(m.team1_user_id), lower(m.team2_user_id))
         and lower(m.winner_user_id) <> v_seed.user_id
         and m.outcome_reason is distinct from 'both_empty_playoff_seed_tiebreak'
         and (e.taken_at is null or m.week_start >= e.taken_at);
      v_cand := v_cand || v_x;
    else
      v_held := v_held || jsonb_build_array(jsonb_build_object('crest', 'beat_first_place', 'reason', v_seed.reason,
                                                               'scope', 'playoffs'));
    end if;
  end if;

  -- ---- made_playoffs: every round (bye seeds sit in round 2) --------------------------------
  if v_league.season_status in ('playoffs', 'completed') and v_first_po is not null then
    select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'made_playoffs', 'o', 0)), '[]'::jsonb) into v_x
      from (select lower(m.team1_user_id) as u from public.matchups m
             where m.league_id = p_league_id and m.is_playoff is true and m.team1_user_id is not null
            union
            select lower(m.team2_user_id) from public.matchups m
             where m.league_id = p_league_id and m.is_playoff is true and m.team2_user_id is not null) po
      join public._crest_earners(p_league_id) e on e.user_id = po.u
     where e.taken_at is null or e.taken_at <= v_first_po;
    v_cand := v_cand || v_x;
  end if;

  -- ---- the end of a REAL season ---------------------------------------------------------
  if v_season.ok then
    -- champion and runner_up: whoever holds the seat when it completes (ruling 1).
    select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', x.c, 'o', 0)), '[]'::jsonb) into v_x
      from (values ('champion', v_season.champion), ('runner_up', v_season.runner_up)) as x(c, u)
      join public._crest_earners(p_league_id) e on e.user_id = x.u
     where e.taken_at is null or e.taken_at <= v_season.completed_at;
    v_cand := v_cand || v_x;

    -- Places worked out from matchups must agree with final_standings, user by user.
    select count(*)::int into v_mismatch
      from (select r.user_id, r.rank from public._crest_rank(p_league_id, coalesce(v_weeks, 0)) r) ours
      full join (select lower(e ->> 'user_id') as user_id, (e ->> 'rank')::int as rank
                   from jsonb_array_elements(case when jsonb_typeof(v_season.final_standings) = 'array'
                                                  then v_season.final_standings else '[]'::jsonb end) e) theirs
        on theirs.user_id = ours.user_id
     where ours.rank is distinct from theirs.rank;

    if v_league.num_weeks is null then
      v_held := v_held || jsonb_build_array(jsonb_build_object('crest', 'season_places', 'reason', 'num_weeks_unknown'));
    elsif coalesce(v_incompl, 1) > 0 or v_weeks is null then
      v_held := v_held || jsonb_build_array(jsonb_build_object('crest', 'season_places',
                                                               'reason', 'regular_season_incomplete'));
    elsif v_mismatch > 0 then
      v_held := v_held || jsonb_build_array(jsonb_build_object('crest', 'season_places',
                                                               'reason', 'final_standings_mismatch',
                                                               'differences', v_mismatch));
    else
      -- top_scorer, unbeaten, last_place: only a seat held all regular season (second report Q1).
      with rk as (select * from public._crest_rank(p_league_id, v_weeks)),
      places as (
        select 'top_scorer'::text as c, rk.user_id from rk where rk.points_for = (select max(points_for) from rk)
        union all
        select 'unbeaten', rk.user_id from rk where rk.losses = 0 and rk.wins + rk.ties > 0
        union all
        select 'last_place', rk.user_id from rk where rk.rank = (select max(rank) from rk)
      )
      select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', p.c, 'o', 0)), '[]'::jsonb) into v_x
        from places p join public._crest_earners(p_league_id) e on e.user_id = p.user_id
       where e.taken_at is null or e.taken_at <= v_first_reg;
      v_cand := v_cand || v_x;

      if v_seed.ok then
        select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'top_seed', 'o', 0)), '[]'::jsonb) into v_x
          from public._crest_earners(p_league_id) e
         where e.user_id = v_seed.user_id and (e.taken_at is null or e.taken_at <= v_first_reg);
        v_cand := v_cand || v_x;
      else
        v_held := v_held || jsonb_build_array(jsonb_build_object('crest', 'top_seed', 'reason', v_seed.reason));
      end if;
    end if;
  elsif v_league.season_status = 'completed' or v_season.reason in ('champion_mismatch', 'no_scored_final') then
    v_held := v_held || jsonb_build_array(jsonb_build_object('crest', 'season_end', 'reason', v_season.reason));
  end if;

  -- ---- across seasons: back_to_back (this league as the second season) ----------------------
  if v_season.ok and v_league.previous_league_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('u', e.uid, 'c', 'back_to_back', 'o', 0,
                                                 'd', jsonb_build_object('previous_league_id', v_league.previous_league_id))),
                    '[]'::jsonb) into v_x
      from public._crest_earners(p_league_id) e
      cross join lateral (select * from public._crest_season(v_league.previous_league_id)) ps
     where e.user_id = v_season.champion
       and (e.taken_at is null or e.taken_at <= v_season.completed_at)
       and ps.ok and ps.champion = e.user_id
       and not public._crest_league_unattributed(v_league.previous_league_id)
       and exists (select 1 from public._crest_earners(v_league.previous_league_id) pe
                    where pe.user_id = e.user_id and (pe.taken_at is null or pe.taken_at <= ps.completed_at));
    v_cand := v_cand || v_x;
  end if;

  -- ---- across seasons: three_seasons and two_leagues, over every league of each earner -------
  with mine as (
    select e.uid, e.user_id, x.league_id, coalesce(l.lineage_id, l.id) as lineage, s.ok, s.champion,
           s.completed_at, t.taken_at
      from public._crest_earners(p_league_id) e
      join public.league_members x on lower(x.user_id) = e.user_id and x.deleted_at is null
      join public.leagues l on l.id = x.league_id
      left join public.league_seat_takeovers t on t.league_id = x.league_id and t.user_id = e.user_id
      cross join lateral (select * from public._crest_season(x.league_id)) s
     where not public._crest_league_unattributed(x.league_id)
  ),
  done as (select * from mine m where m.ok and (m.taken_at is null or m.taken_at <= m.completed_at))
  select coalesce(jsonb_agg(z.j), '[]'::jsonb) into v_x from (
    select jsonb_build_object('u', d.uid, 'c', 'three_seasons', 'o', 0,
                              'd', jsonb_build_object('seasons', count(*))) as j
      from done d group by d.uid
    having count(*) >= (select coalesce((k.params ->> 'n')::int, 3) from public.crests k where k.id = 'three_seasons')
    union all
    select jsonb_build_object('u', d.uid, 'c', 'two_leagues', 'o', 0,
                              'd', jsonb_build_object('leagues', count(distinct d.lineage)))
      from done d where d.champion = d.user_id group by d.uid
    having count(distinct d.lineage) >= (select coalesce((k.params ->> 'n')::int, 2) from public.crests k
                                          where k.id = 'two_leagues')
  ) z;
  v_cand := v_cand || v_x;

  -- ---- across seasons: mag7, by a pick (every non-skip pick, Q10) or a buy, in any league ----
  with grp as (
    select g.ord, array(select upper(jsonb_array_elements_text(g.tickers))) as tickers
      from public.crests k,
           jsonb_array_elements(k.params -> 'groups') with ordinality as g(tickers, ord)
     where k.id = 'mag7'
  ),
  syms as (
    select e.uid, upper(d.symbol) as sym
      from public._crest_earners(p_league_id) e
      join public.drafts d on lower(d.user_id) = e.user_id
      left join public.league_seat_takeovers t on t.league_id = d.league_id and t.user_id = e.user_id
     where d.symbol is not null and d.pick_source not in ('skip', 'auto_skip')
       and (t.taken_at is null or d.recorded_at >= t.taken_at)
       and not public._crest_league_unattributed(d.league_id)
    union
    select e.uid, upper(tr.symbol)
      from public._crest_earners(p_league_id) e
      join public.trades tr on tr.user_id = e.uid
      left join public.league_seat_takeovers t on t.league_id = tr.league_id and t.user_id = e.user_id
     where tr.action = 'buy'
       and (t.taken_at is null or tr.created_at >= t.taken_at)
       and not public._crest_league_unattributed(tr.league_id)
  )
  select coalesce(jsonb_agg(jsonb_build_object('u', h.uid, 'c', 'mag7', 'o', 0)), '[]'::jsonb) into v_x
    from (select s.uid from syms s join grp g on s.sym = any(g.tickers)
           group by s.uid
          having count(distinct g.ord) = (select count(*) from grp) and (select count(*) from grp) > 0) h;
  v_cand := v_cand || v_x;

  -- ---- write: one statement, idempotent ----------------------------------------------------
  with c as (
    select distinct on (c.u, c.c) c.u, c.c, c.w, c.d
      from jsonb_to_recordset(v_cand) as c(u uuid, c text, w int, d jsonb, o int)
     order by c.u, c.c, c.o nulls last
  ),
  ins as (
    insert into public.crest_holdings (user_id, crest_id, source, earned_at, league_id, league_name, season_number,
                                       week_number, detail, revealed_at)
    select c.u, c.c, v_src, now(), p_league_id, v_league.name, v_league.season_number, c.w, coalesce(c.d, '{}'::jsonb), v_rev
      from c
     where exists (select 1 from public.crests k where k.id = c.c and k.awardable)
       and exists (select 1 from public.user_profiles p where p.id = c.u)
    on conflict (user_id, crest_id) do nothing
    returning user_id, crest_id, week_number
  )
  select coalesce(jsonb_agg(jsonb_build_object('crest', ins.crest_id, 'user_id', ins.user_id, 'week', ins.week_number)
                            order by ins.crest_id, ins.user_id), '[]'::jsonb)
    into v_given
    from ins;

  return jsonb_build_object(
    'league_id', p_league_id,
    'status', 'ok',
    'backfill', p_backfill,
    'looked_at', v_looked,
    'candidates', jsonb_array_length(v_cand),
    'given', v_given,
    'held_back', v_held);
end;
$$;

comment on function public.award_crests(uuid, boolean) is
  'Crests (2026-11-25): works out from the record every crest the managers of one league have earned and do not '
  'hold, and writes them (idempotent). Returns what it looked at, gave and held back. p_backfill marks what it gives '
  'as already revealed (ruling 6). Owner only: run by crest_award_sweep and the backfill.';

revoke all on function public._crest_league_unattributed(uuid)  from public, anon, authenticated, service_role;
revoke all on function public._crest_scored(boolean, text, text, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function public._crest_lost_takeovers(uuid)       from public, anon, authenticated, service_role;
revoke all on function public._crest_lost_takeover_candidates(uuid) from public, anon, authenticated, service_role;
revoke all on function public._crest_resolve_unattributed(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public._crest_earners(uuid)              from public, anon, authenticated, service_role;
revoke all on function public._crest_league_weeks(uuid)         from public, anon, authenticated, service_role;
revoke all on function public._crest_rank(uuid, int)            from public, anon, authenticated, service_role;
revoke all on function public._crest_season(uuid)               from public, anon, authenticated, service_role;
revoke all on function public._crest_top_seed(uuid)             from public, anon, authenticated, service_role;
revoke all on function public.award_crests(uuid, boolean)       from public, anon, authenticated, service_role;
