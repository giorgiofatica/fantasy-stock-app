-- ============================================================================
-- Crests (3/9): the three records that must be made AT THE MOMENT
-- ============================================================================
-- docs/research/2026-11-25-crests-awards-feasibility-2.md: two crests cannot be
-- worked out later from the record, and one fact the awards need is not
-- recorded today:
--   1. standard: "an account is made". AFTER INSERT on user_profiles, the
--      table the one writer (handle_new_user_profile, on auth.users) fills, so
--      every way an account is made (Apple, Google, email) reaches it. It
--      grants the holding and wears it. Existing accounts: 20261216000008, and
--      the sweep tops up any live profile missing it.
--   2. started_league: "you create a league". AFTER INSERT on leagues: the
--      insert policy pins commissioner_id to the caller at that moment, and a
--      later transfer or succession rewrites it, and a league deleted before
--      its draft leaves nothing to read later. A renewal (previous_league_id
--      set) is not starting a league (second report, Q2). Existing accounts:
--      20261216000008, only where the record shows exactly who created it.
--   3. league_seat_takeovers: AFTER INSERT on league_notifications for kind
--      'seat_taken_over'. take_over_team writes that notice in the same
--      transaction as the takeover, with subject_user_id = the new manager,
--      so take_over_team itself is not re-created.
--
-- NONE OF THESE MAY FAIL THE WRITE THAT FIRES THEM. A signup, a league create
-- and a takeover are worth more than a crest. Each body is one
-- begin/exception block that swallows every error (WHEN OTHERS) and RAISEs a
-- WARNING to the log instead. What is lost that way is recoverable: the sweep
-- tops up the standard crest; a missing takeover row makes the league's crests
-- HELD BACK (unattributed_takeover), never wrongly given; a missed
-- started_league is the one that is not recoverable, and is reported in the
-- log line.
--
-- SECURITY. SECURITY DEFINER (they write tables no client may touch),
-- search_path pinned, owner-only execute.
-- ============================================================================

-- ---- 1. the standard crest, at account creation ------------------------------------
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
    insert into public.crest_holdings (user_id, crest_id, source, earned_at)
    values (new.id, 'standard', 'signup', now())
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

revoke all on function public.crests_on_profile_insert() from public, anon, authenticated, service_role;

drop trigger if exists trg_crests_on_profile_insert on public.user_profiles;
create trigger trg_crests_on_profile_insert
  after insert on public.user_profiles
  for each row execute function public.crests_on_profile_insert();

-- ---- 2. started a league, when the league is made ---------------------------------------
create or replace function public.crests_on_league_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.previous_league_id is not null
     or new.commissioner_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  begin
    insert into public.crest_holdings (user_id, crest_id, source, earned_at, league_id, league_name, season_number)
    select p.id, 'started_league', 'created', now(), new.id, new.name, new.season_number
      from public.user_profiles p
     where p.id = public._crest_uuid(new.commissioner_id)
       and not exists (select 1 from public.account_deletions d where d.user_id = p.id)
    on conflict (user_id, crest_id) do nothing;
  exception when others then
    raise warning 'crests_on_league_insert: started_league not granted for league % (%): %', new.id, sqlstate, sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.crests_on_league_insert() from public, anon, authenticated, service_role;

drop trigger if exists trg_crests_on_league_insert on public.leagues;
create trigger trg_crests_on_league_insert
  after insert on public.leagues
  for each row execute function public.crests_on_league_insert();

-- ---- 3. when a seat changed hands --------------------------------------------------------
create or replace function public.crests_on_seat_taken_over()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    if new.subject_user_id is not null then
      insert into public.league_seat_takeovers (league_id, user_id, taken_at, source)
      values (new.league_id, lower(new.subject_user_id), new.created_at, 'take_over_team')
      on conflict (league_id, user_id) do nothing;
    end if;
  exception when others then
    raise warning 'crests_on_seat_taken_over: takeover time not recorded for league % (%): %',
      new.league_id, sqlstate, sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.crests_on_seat_taken_over() from public, anon, authenticated, service_role;

drop trigger if exists trg_crests_on_seat_taken_over on public.league_notifications;
create trigger trg_crests_on_seat_taken_over
  after insert on public.league_notifications
  for each row when (new.kind = 'seat_taken_over')
  execute function public.crests_on_seat_taken_over();
