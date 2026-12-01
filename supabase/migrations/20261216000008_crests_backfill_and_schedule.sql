-- ============================================================================
-- Crests (9/9): existing accounts, then the marker, then the schedule
-- ============================================================================
-- Plan: "Existing accounts get a starter and whatever their recorded history has
-- earned, by the same function, run once for every league" (now: the standard
-- crest, Amended 2026-11-25), and ruling 6: "An existing account gets one reveal,
-- not a queue. When crests arrive, its starter is revealed on the next open;
-- anything its history has earned is already in the collection."
--
-- ORDER (all in this one transaction; the triggers of 20261216000002 are already
-- live, so nothing made during the push is missed, and ON CONFLICT absorbs the
-- overlap):
--   1. The standard crest for every live profile, UNREVEALED (it is their one
--      reveal), and worn by anyone wearing nothing.
--   2. league_seat_takeovers from the seat_taken_over notices (every takeover
--      since 20261125000006 left one). 2b: a takeover whose notice is gone gets
--      the record-start cut-off (today) on ONLY the seat that was taken, or on
--      the seats that could be it (_crest_resolve_unattributed); the PRE-PUSH
--      query in docs/security/2026-12-16-crests-checks.sql counts those, expected 0.
--   3. started_league, ONLY where the record shows exactly who created the
--      league (second report; never a guess): no previous_league_id, no
--      commissioner_transferred notice ever in that league, and the
--      commissioner's own member row joined within 10 minutes of the league's
--      creation (the create flow inserts the league, then that row). Marked
--      revealed: it is history.
--   4. award_crests(league, true) for every league whose draft is completed:
--      everything history has earned, marked revealed.
--   4b. Everything held before this point except the standard crest is marked shown.
--   5. The crest_backfill marker (the sweep is a no-op without it).
--   6. LAST: the sweep's cron job. db push applies each file in its own
--      transaction, so a job scheduled in an earlier file could run before this
--      backfill and hand existing accounts a queue of reveals.
--
-- NO per-league exception block on purpose: if award_crests fails on any league
-- here, this whole file rolls back (no marker, no schedule, the sweep stays a
-- no-op) and db push reports it. The same bug would otherwise fail in the sweep
-- for ever, and that league's history would later arrive unrevealed.
--
-- POST-PUSH: docs/security/2026-12-16-crests-checks.sql.
-- ============================================================================

do $$
declare
  v_standard  int;
  v_worn      int;
  v_takeovers int;
  v_started   int;
  v_leagues   int := 0;
  v_given     int := 0;
  v_held      int := 0;
  v_l         uuid;
  v_r         jsonb;
  v_lost      int := 0;
begin
  -- 1. the standard crest: their one reveal (revealed_at NULL).
  insert into public.crest_holdings (user_id, crest_id, source, earned_at)
  select p.id, 'standard', 'backfill', now()
    from public.user_profiles p
   where not exists (select 1 from public.account_deletions d where d.user_id = p.id)
  on conflict (user_id, crest_id) do nothing;
  get diagnostics v_standard = row_count;
  update public.user_profiles p set worn_crest_id = 'standard'
   where p.worn_crest_id is null
     and exists (select 1 from public.crest_holdings h where h.user_id = p.id and h.crest_id = 'standard')
     and not exists (select 1 from public.account_deletions d where d.user_id = p.id);   -- not a deleting account
  get diagnostics v_worn = row_count;

  -- 2. when each past takeover happened.
  insert into public.league_seat_takeovers (league_id, user_id, taken_at, source)
  select n.league_id, lower(n.subject_user_id), min(n.created_at), 'notice_backfill'
    from public.league_notifications n
   where n.kind = 'seat_taken_over' and n.subject_user_id is not null
   group by n.league_id, lower(n.subject_user_id)
  on conflict (league_id, user_id) do nothing;
  get diagnostics v_takeovers = row_count;

  -- 2b. A takeover whose notice is gone (the commissioner who received it deleted their account):
  -- only the seat that was taken, or the seats that could be it, count from the day the record
  -- starts (today). Never the whole league; each such seat stays in every run's report.
  for v_l in select distinct i.league_id from public.league_invites i
              where i.kind = 'takeover' and i.status = 'accepted' loop
    v_r := public._crest_resolve_unattributed(v_l, date_trunc('day', now(), 'UTC'));   -- the push's UTC day
    v_lost := v_lost + jsonb_array_length(v_r);
  end loop;

  -- 3. started_league, exact only.
  insert into public.crest_holdings (user_id, crest_id, source, earned_at, league_id, league_name, season_number, revealed_at)
  select p.id, 'started_league', 'backfill', now(), l.id, l.name, l.season_number, now()
    from public.leagues l
    join public.user_profiles p on p.id = public._crest_uuid(l.commissioner_id)
   where l.previous_league_id is null
     and not exists (select 1 from public.account_deletions d where d.user_id = p.id)
     and not exists (select 1 from public.league_notifications n
                      where n.league_id = l.id and n.kind = 'commissioner_transferred')
     and exists (select 1 from public.league_members m
                  where m.league_id = l.id and lower(m.user_id) = lower(l.commissioner_id)
                    and m.joined_at between l.created_at - interval '10 minutes' and l.created_at + interval '10 minutes')
   order by l.created_at
  on conflict (user_id, crest_id) do nothing;
  get diagnostics v_started = row_count;

  -- 4. history, by the same function the sweep runs.
  for v_l in select l.id from public.leagues l where l.draft_status = 'completed' order by l.created_at loop
    v_r := public.award_crests(v_l, true);
    v_leagues := v_leagues + 1;
    v_given := v_given + coalesce(jsonb_array_length(v_r -> 'given'), 0);
    v_held  := v_held  + coalesce(jsonb_array_length(v_r -> 'held_back'), 0);
    insert into public.crest_league_runs (league_id, last_run_at, last_full_at, last_report)
    values (v_l, now(), now(), v_r)
    on conflict (league_id) do update
      set last_run_at = excluded.last_run_at, last_full_at = excluded.last_full_at, last_report = excluded.last_report;
  end loop;

  -- 4b. Ruling 6, made whole: anything held before this point other than the standard crest is
  -- history (e.g. a started_league the league-insert trigger gave between 20261216000002 and this
  -- file), so it is already in the collection, not a second reveal.
  update public.crest_holdings set revealed_at = now()
   where revealed_at is null and crest_id <> 'standard';

  -- 5. the marker.
  insert into public.crest_backfill (id, completed_at, summary)
  values (true, now(), jsonb_build_object(
    'standard', v_standard, 'worn', v_worn, 'takeovers', v_takeovers, 'record_start_seats', v_lost,
    'started_league', v_started,
    'leagues', v_leagues, 'given', v_given, 'held_back_entries', v_held))
  on conflict (id) do nothing;

  raise notice 'crests backfill: standard %, worn %, takeovers %, started_league %, leagues %, given %, held_back entries %',
    v_standard, v_worn, v_takeovers, v_started, v_leagues, v_given, v_held;
end;
$$;

-- 6. LAST: the sweep, every 10 minutes at :x4 (clear of the :x0 posts). Pure SQL,
-- no net.http_post, so there is no HTTP timeout to set. cron.schedule with an
-- existing name updates that job in place.
select cron.schedule(
  'crest_award_sweep',
  '4,14,24,34,44,54 * * * *',
  $$ select public.crest_award_sweep() $$
);
