-- ============================================================================
-- Crests (2/9): the worn crest, the avatar write closed, the leaver's frozen
-- crest, and one helper for a manager's name AND crest
-- ============================================================================
-- Plan: docs/plans/2026-11-25-crests.md, "Settled during the build" ruling 7:
-- the old avatar is replaced, not reused. The worn crest is a new pointer the
-- database will not let point at a crest the manager does not hold; a leaver's
-- crest is frozen beside their frozen name; a manager who left before crests
-- existed has none. user_profiles.avatar and league_members.frozen_avatar are
-- NOT dropped here: they go later, with the paused web code that reads them.
--
-- WHAT THIS FILE DOES
--   1. user_profiles.worn_crest_id + a composite foreign key
--      (id, worn_crest_id) -> crest_holdings (user_id, crest_id). MATCH SIMPLE:
--      a NULL worn crest is "wearing none"; a non-NULL one must be held.
--   2. user_profiles_guard_crest_columns (BEFORE INSERT OR UPDATE): when the
--      ROLE RUNNING THE WRITE is a client role (anon/authenticated):
--        - UPDATE: changing avatar or worn_crest_id is REFUSED (42501). Every
--          other column (username, notifications_enabled, ...) is untouched:
--          the guard compares OLD and NEW for these two columns only.
--        - INSERT: a client-supplied avatar or worn crest is IGNORED (reset to
--          the column default / NULL), never refused. Profiles are made by the
--          signup trigger anyway. (An UPSERT onto an EXISTING row takes the
--          UPDATE path, so one that sends a changed avatar is refused there.)
--      Definer code (set_worn_crest, the signup chain, the award) runs as the
--      function owner, so current_user is not a client role there and the
--      guard lets it through. That is the ONLY way worn_crest_id changes.
--      LIMIT (security review): the guard is keyed on the ROLE, so any FUTURE
--      owner-run definer function that copies client input into user_profiles
--      would pass it. The composite foreign key still refuses an unheld crest;
--      the avatar would not be protected. Any such function must check itself.
--   3. league_members.frozen_crest_id, frozen by league_members_freeze_leaver
--      exactly like frozen_username (re-created here: same branches, plus the
--      crest). A deleted seat holds none, ever.
--   4. league_participant_mark(league, user) -> (display_name, crest_id): the
--      ONE place a manager's league-scoped identity is decided (bot, deleted
--      seat, hidden leaver, live). league_participant_display_name becomes a
--      thin wrapper over it (same outputs, byte for byte), and
--      league_participant_crest is its twin. So no read can show a crest by a
--      different rule than the name beside it.
--
-- SECURITY. All functions SECURITY DEFINER with search_path pinned (except the
-- guard, an invoker trigger: it must see the CALLER's role). Owner-only
-- execute on the helpers and trigger functions: explicit REVOKE from public,
-- anon, authenticated, service_role (CLAUDE.md: REVOKE FROM PUBLIC alone
-- leaves Supabase's per-role grants).
-- ============================================================================

-- ---- 0. the one safe text -> uuid cast ----------------------------------------------
-- Copilot on #650: "x ~* '<uuid re>' and x::uuid" in one predicate is NOT safe: Postgres does not
-- promise to evaluate AND / join conditions in order, and a CASE is not enough either inside
-- plpgsql (a custom plan can fold a constant 'bot-1'::uuid at plan time). So every text -> uuid
-- cast in the crests migrations goes through this function, which tests before it casts: a bot
-- id ('bot-1'), a test id or NULL is NULL, never 22P02. Folding a call to it is safe.
create or replace function public._crest_uuid(p_text text)
returns uuid
language plpgsql
immutable
set search_path = public, pg_temp
as $$
begin
  if p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return lower(p_text)::uuid;
  end if;
  return null;
end;
$$;

comment on function public._crest_uuid(text) is
  'Crests: a text id as uuid, or NULL when it is not uuid-shaped (bots, test ids). The only text->uuid cast the '
  'crests migrations use (Postgres does not order AND predicates). Internal: no API role.';

revoke all on function public._crest_uuid(text) from public, anon, authenticated, service_role;

-- ---- 1. the worn crest -----------------------------------------------------------
alter table public.user_profiles
  add column if not exists worn_crest_id text;

alter table public.user_profiles drop constraint if exists user_profiles_worn_crest_held;
alter table public.user_profiles
  add constraint user_profiles_worn_crest_held
  foreign key (id, worn_crest_id) references public.crest_holdings (user_id, crest_id);

comment on column public.user_profiles.worn_crest_id is
  'Crests (2026-11-25): the crest this manager wears, or NULL for none. The foreign key refuses a crest they do not '
  'hold. Client roles cannot write it directly; set_worn_crest is the only path.';

-- ---- 2. the guard -------------------------------------------------------------------
create or replace function public.user_profiles_guard_crest_columns()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  -- current_user, not session_user: inside a SECURITY DEFINER function (the signup
  -- trigger, set_worn_crest) it is the owner, which is exactly what must pass.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- Ignored, not refused: the column default stands and no crest is worn.
    new.avatar        := '📊';
    new.worn_crest_id := null;
    return new;
  end if;
  if new.avatar is distinct from old.avatar then
    raise exception 'user_profiles.avatar cannot be changed' using errcode = '42501';
  end if;
  if new.worn_crest_id is distinct from old.worn_crest_id then
    raise exception 'user_profiles.worn_crest_id is set by set_worn_crest only' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.user_profiles_guard_crest_columns() from public, anon, authenticated, service_role;

drop trigger if exists trg_user_profiles_guard_crest_columns on public.user_profiles;
create trigger trg_user_profiles_guard_crest_columns
  before insert or update on public.user_profiles
  for each row execute function public.user_profiles_guard_crest_columns();

-- ---- 3. the leaver's frozen crest ------------------------------------------------------
alter table public.league_members
  add column if not exists frozen_crest_id text;

comment on column public.league_members.frozen_crest_id is
  'Crests (2026-11-25): the crest this manager wore when they left this league (hidden_at set), fixed while hidden. '
  'NULL for a current member, a deleted seat, and a leaver who left before crests existed.';

-- 20261125000001's body, with frozen_crest_id handled exactly as frozen_avatar (marked 20261216000001).
create or replace function public.league_members_freeze_leaver()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.deleted_at is not null then
    -- 20261125000001: a deleted manager's seat keeps NO name or avatar, hidden
    -- or not (the account-deletion scrub). Checked first, so the "still hidden:
    -- keep the snapshot" branch below can never restore one.
    new.frozen_username := null;
    new.frozen_avatar   := null;
    new.frozen_crest_id := null;   -- 20261216000001
    new.frozen_at       := null;
  elsif new.hidden_at is null then
    -- Not hidden (a current member, or unhidden again): nothing frozen.
    new.frozen_username := null;
    new.frozen_avatar   := null;
    new.frozen_crest_id := null;   -- 20261216000001
    new.frozen_at       := null;
  elsif tg_op = 'INSERT' or old.hidden_at is null then
    -- The moment they leave: their profile as it is NOW.
    new.frozen_username := null;
    new.frozen_avatar   := null;
    new.frozen_crest_id := null;   -- 20261216000001
    -- uuid-shaped ids only reach the ::uuid cast (the #36 22P02 lesson).
    if new.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select p.username, p.avatar, p.worn_crest_id   -- 20261216000001: + worn_crest_id
        into new.frozen_username, new.frozen_avatar, new.frozen_crest_id
        from public.user_profiles p where p.id = new.user_id::uuid;
    end if;
    new.frozen_at := now();
  else
    -- Still hidden: the snapshot is fixed.
    new.frozen_username := old.frozen_username;
    new.frozen_avatar   := old.frozen_avatar;
    new.frozen_crest_id := old.frozen_crest_id;   -- 20261216000001
    new.frozen_at       := old.frozen_at;
  end if;
  return new;
end;
$$;

revoke all on function public.league_members_freeze_leaver() from public, anon, authenticated, service_role;

-- 20261216000001: frozen_crest_id joins the column list, so a forged write to it is reset too.
drop trigger if exists trg_league_members_freeze_leaver on public.league_members;
create trigger trg_league_members_freeze_leaver
  before insert or update of hidden_at, deleted_at, frozen_username, frozen_avatar, frozen_crest_id, frozen_at
  on public.league_members
  for each row execute function public.league_members_freeze_leaver();

-- ---- 4. one helper for the name and the crest -------------------------------------------
-- The branches of 20261125000001's league_participant_display_name, verbatim, each now
-- also deciding the crest:
--   deleted seat in that league  -> (deleted_manager_label(), NULL)
--   hidden leaver in that league -> (frozen name or 'Player XXXX', frozen_crest_id)
--   anyone else                  -> (participant_display_name(id), the live worn crest;
--                                    NULL for a bot, a test id or an id with no profile)
create or replace function public.league_participant_mark(p_league_id uuid, p_user_id text)
returns table(display_name text, crest_id text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_name  text;
  v_crest text;
  v_uuid  boolean := p_user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if p_league_id is not null and v_uuid then
    if exists (select 1 from public.league_members m
                where m.league_id = p_league_id and lower(m.user_id) = lower(p_user_id)
                  and m.deleted_at is not null) then
      display_name := public.deleted_manager_label();
      crest_id     := null;
      return next;
      return;
    end if;
    select m.frozen_username, m.frozen_crest_id into v_name, v_crest
      from public.league_members m
     where m.league_id = p_league_id and lower(m.user_id) = lower(p_user_id) and m.hidden_at is not null;
    if found then
      if v_name is not null and length(trim(v_name)) > 0 then
        display_name := v_name;
      else
        display_name := 'Player ' || upper(left(p_user_id, 4));
      end if;
      crest_id := v_crest;
      return next;
      return;
    end if;
  end if;
  display_name := public.participant_display_name(p_user_id);
  crest_id     := case when v_uuid
                       then (select p.worn_crest_id from public.user_profiles p where p.id = public._crest_uuid(p_user_id))
                  end;
  return next;
end;
$$;

comment on function public.league_participant_mark(uuid, text) is
  'Crests (2026-11-25): a manager''s league-scoped name AND worn crest, decided by one set of branches (deleted seat, '
  'hidden leaver, live). league_participant_display_name and league_participant_crest read it. Internal: no API role.';

revoke all on function public.league_participant_mark(uuid, text) from public, anon, authenticated, service_role;

create or replace function public.league_participant_display_name(p_league_id uuid, p_user_id text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select mk.display_name from public.league_participant_mark(p_league_id, p_user_id) mk
$$;

comment on function public.league_participant_display_name(uuid, text) is
  'Frozen leaver names (2026-10-11), deleted seats (2026-10-21): the name half of league_participant_mark '
  '(20261216000001). Internal: no API role may execute it.';

revoke all on function public.league_participant_display_name(uuid, text) from public, anon, authenticated, service_role;

create or replace function public.league_participant_crest(p_league_id uuid, p_user_id text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select mk.crest_id from public.league_participant_mark(p_league_id, p_user_id) mk
$$;

comment on function public.league_participant_crest(uuid, text) is
  'Crests (2026-11-25): the crest half of league_participant_mark: the crest shown beside the name '
  'league_participant_display_name returns for the same (league, user). Internal: no API role may execute it.';

revoke all on function public.league_participant_crest(uuid, text) from public, anon, authenticated, service_role;
