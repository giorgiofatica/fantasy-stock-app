-- ============================================================================
-- Personal invites (the server): each member's own code, a join that records whose code was used,
-- Recruiter's award path (switched OFF), and an invite page that names the member who sent the link.
-- ============================================================================
-- Spec: docs/plans/2026-12-03-personal-invites-build-spec.md (workstream 2). Plan:
-- docs/plans/2026-12-03-personal-invites.md, approved by Giorgio 2026-12-03 ("approved, yes to both
-- lines"). Rulings: docs/PRODUCT_RULES.md, Onboarding (personal invites, the crest list).
--
-- THE MODEL. A code that lets someone into a league is one of four kinds, each read in ONE place:
--   a league's own code     leagues.invite_code                  credits nobody, names nobody
--   an old invite row       league_invites, kind = 'invite'      credits nobody, names nobody
--   a member's code (NEW)   league_member_invites                credits that member, names that member
--   a takeover code         league_invites, kind = 'takeover'    credits the commissioner who MADE it
-- The first three join through join_league_by_code, resolved by _join_code_resolve (in that order;
-- never a takeover row). A takeover code is read only by _takeover_check (unchanged). The inviter is
-- ALWAYS read on the server from the row of the code that was used: no function here takes an inviter
-- id, and none reads one from the caller.
--
-- WHAT THIS FILE DOES
--   1. league_member_invites (league, member, code): one code per member per league, made on the
--      server by _renewal_invite_code. NO status: whether a code works is read from league_members
--      (deleted_at is null) at the moment it is used, and from nowhere else.
--   2. league_invite_credits: "a friend joined from your invite". Never taken back: it outlives the
--      friend leaving or deleting their account (no key on joiner_id) and the league's deletion (set
--      null); it goes only with the INVITER's profile (cascade).
--   3. Both tables: RLS on, NO policy, revoked from public, anon, authenticated AND service_role. Every
--      read and write goes through the definer functions below.
--   4. One code never means two things, in two ways by WHO CHOSE THE CODE (spec 2d):
--      a. A code the server made (a definer function, the service role, every UPDATE): a trigger on
--         each of leagues.invite_code, league_invites.code and league_member_invites.code refuses
--         (23505) a code that exists in either of the other two. It takes pg_advisory_xact_lock on the
--         code first, so two transactions writing one code into two tables are serialized and the
--         second sees the first. UNTESTED GUARD: PGlite has one connection, so no suite can stage that
--         race (the same as the crest sweep's lock).
--      b. A code a CLIENT chose (a direct insert by anon/authenticated into leagues or league_invites):
--         the server NEVER keeps it. A security-invoker trigger (current_user is the client only there)
--         nulls it, and the definer trigger above fills every null from _renewal_invite_code, under the
--         same lock, checked against all three tables. A client's change of a code on UPDATE is refused
--         (42501) by that same invoker trigger, and the across-tables triggers carry a WHEN that a client's
--         statement passes only with a null code. So no answer depends on the code sent: a refusal
--         would tell a signed-in user "that code is live" (a takeover code included) for free, round
--         the takeover limiter, and so would a code swapped only on a clash (security-reviewer MEDIUM,
--         2026-12-03; the Planner's amendment). Every client reads the stored code back. A definer
--         function keeps the code it made (renew_league returns its own v_code). The "a" refusal stays
--         for those: their codes come from the generator, so a clash there is only a race.
--   5. _renewal_invite_code: re-created with a third NOT EXISTS (member codes); it makes member codes too.
--   6. _join_code_resolve(code): the ONE resolver (kind, league, invite row, owner). Internal.
--   7. my_league_invite(league): the caller's own code (auth.uid(); takes no user id). AUTHENTICATED.
--   8. join_league_by_code: re-created; resolves by 6; under the league lock a member's code needs its
--      owner to be a live member (else 'invalid_code', first under the lock); writes the credit with the
--      membership, unwrapped (together or neither). SERVICE ROLE only, unchanged.
--   9. take_over_team: re-created; one credit to the link's MAKER (league_invites.inviter_id of the row
--      used), when that account is live and is not the new manager. SERVICE ROLE only, unchanged.
--  10. invite_preview_lookup: re-created; resolves by 6; names the member for a member's code and
--      NOBODY for a league's code or an old invite row (it named the commissioner until now: the plan's
--      2d); a dead member's code is a miss, counted. SERVICE ROLE only, unchanged.
--  11. member_invite_resolve(code): for preview-league (whose service key cannot read the new table):
--      the league and owner of a LIVE member's code, else null. SERVICE ROLE only.
--  12. crest_award_sweep: re-created with one step of its own (2b) that gives friend_joined from the
--      credits WHEN the crest is awardable. crests.friend_joined stays awardable = false here; the switch
--      is supabase/migrations/deferred/20261222000000_recruiter_switch_on.sql. Owner only, unchanged.
--  13. crests_awardable(): the ids of the crests the server gives. The app shows Recruiter only when the
--      answer contains friend_joined, so the held switch needs no app build. AUTHENTICATED only.
-- Every re-created body is its newest source with only the lines marked "20261221000000" changed;
-- CREATE OR REPLACE keeps each ACL, and the grants are re-asserted verbatim from the source files.
--
-- WHAT LIMITS THE JOIN (spec section 7, stated for the reviewers): join-league allows 10 tries a minute
-- per user and 30 per IP (check_and_bump_rate_limit), failing OPEN; nothing in SQL counts wrong join
-- codes. A member's code is 10 symbols of 32 (2^50); with 100,000 live codes one guess in ~11 billion
-- hits, about 2,000 years at 10 a minute for one account. No new limiter here.
--
-- POST-PUSH CHECKS: docs/security/personal-invites-effect-test.sql (proacl, relacl, policies, the three
-- triggers, the bodies, and an effect block that ends in RAISE).
-- Tests: supabase/tests/personal_invites.pglite.test.ts, personal_invites_checks_sql.pglite.test.ts,
-- preview_league_member_code.test.ts.
-- ============================================================================

-- ---- 1. league_member_invites ---------------------------------------------------------------
create table if not exists public.league_member_invites (
  league_id  uuid not null references public.leagues(id) on delete cascade,
  -- ON DELETE CASCADE: scrub_deleted_manager deletes the profile, so a deleted account's codes go with
  -- it (the crest_holdings choice, 20261216000000); the scrub is not re-created.
  user_id    uuid not null references public.user_profiles(id) on delete cascade,
  code       text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  created_at timestamptz not null default now(),
  primary key (league_id, user_id)
);
create index if not exists league_member_invites_user_idx on public.league_member_invites (user_id);

comment on table public.league_member_invites is
  'Personal invites (2026-12-03): each member''s own invite code for a league. No status: a code works while its '
  'owner is a live member of the league (league_members.deleted_at is null), read at use. No client access; '
  'my_league_invite (the caller''s own) and the join/preview functions only.';

-- ---- 2. league_invite_credits ---------------------------------------------------------------
create table if not exists public.league_invite_credits (
  id         bigint generated always as identity primary key,
  league_id  uuid references public.leagues(id) on delete set null,   -- outlives a league deleted before its draft
  joiner_id  uuid not null,                                            -- NO key: outlives the friend's account
  inviter_id uuid not null references public.user_profiles(id) on delete cascade,
  source     text not null check (source in ('member_code', 'takeover')),
  created_at timestamptz not null default now(),
  constraint league_invite_credits_not_self check (inviter_id <> joiner_id)
);
create index if not exists league_invite_credits_inviter_idx on public.league_invite_credits (inviter_id, created_at, id);
create index if not exists league_invite_credits_league_idx on public.league_invite_credits (league_id);

comment on table public.league_invite_credits is
  'Personal invites (2026-12-03): a friend joined from this inviter''s invite (a member''s code, or a takeover link '
  'the inviter made). Never taken back: no key on joiner_id, league set null; gone only with the inviter''s profile. '
  'Read by crest_award_sweep (Recruiter). No client access.';

-- ---- 3. access: RLS on, no policy, no API role ----------------------------------------------
alter table public.league_member_invites enable row level security;
alter table public.league_invite_credits enable row level security;
revoke all on table public.league_member_invites from public, anon, authenticated, service_role;
revoke all on table public.league_invite_credits from public, anon, authenticated, service_role;
revoke all on sequence public.league_invite_credits_id_seq from public, anon, authenticated, service_role;

-- ---- 4. one code never means two things -----------------------------------------------------
-- ONE function, branching with IF on tg_table_name. Never a CASE over NEW's fields: PL/pgSQL prepares a
-- CASE as one expression, so "new.code" would raise on leagues (no such field) whichever branch is
-- taken (crests_enqueue, 20261216000004). An UPDATE that does not change the code is let through
-- unchecked, so a row written before this file is never refused for a value it already had.
create or replace function public._join_code_unique_across()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text;
begin
  if tg_table_name = 'leagues' then
    if tg_op = 'UPDATE' and new.invite_code is not distinct from old.invite_code then
      return new;
    end if;
    v_code := new.invite_code;
  elsif tg_table_name = 'league_invites' then
    if tg_op = 'UPDATE' and new.code is not distinct from old.code then
      return new;
    end if;
    v_code := new.code;
  elsif tg_table_name = 'league_member_invites' then
    if tg_op = 'UPDATE' and new.code is not distinct from old.code then
      return new;
    end if;
    v_code := new.code;
  else
    raise exception '_join_code_unique_across: unexpected table %', tg_table_name using errcode = 'P0001';
  end if;
  if v_code is null then
    if tg_op = 'UPDATE' or tg_table_name = 'league_member_invites' then
      return new;   -- NOT NULL; the constraint reports it (my_league_invite always sends a code)
    end if;
    -- 4b: a client's code, nulled by _join_code_client_reset (or any writer that sent none). Fill it
    -- from the generator, under the lock, checked against ALL THREE tables (its own included: the
    -- unique index would raise 23505 only AFTER the row-level-security check, too late to matter, but
    -- a fresh code is never in use anyway). Nothing here depends on the code the client sent.
    for i in 1 .. 5 loop
      v_code := public._renewal_invite_code();
      perform pg_advisory_xact_lock(hashtextextended('join-code:' || v_code, 0));
      if not exists (select 1 from public.leagues l where l.invite_code = v_code)
         and not exists (select 1 from public.league_invites x where x.code = v_code)
         and not exists (select 1 from public.league_member_invites m where m.code = v_code) then
        if tg_table_name = 'leagues' then
          new.invite_code := v_code;
        else
          new.code := v_code;
        end if;
        return new;
      end if;
    end loop;
    raise exception 'invite_code_exhausted' using errcode = '53000';
  end if;

  -- Serialize every writer of THIS code, in any of the three tables, then look (each statement below
  -- reads a fresh snapshot under READ COMMITTED, so it sees a writer that committed while we waited).
  perform pg_advisory_xact_lock(hashtextextended('join-code:' || v_code, 0));

  if tg_table_name <> 'leagues'
     and exists (select 1 from public.leagues l where l.invite_code = v_code) then
    raise exception 'join code already in use' using errcode = '23505';
  end if;
  if tg_table_name <> 'league_invites'
     and exists (select 1 from public.league_invites i where i.code = v_code) then
    raise exception 'join code already in use' using errcode = '23505';
  end if;
  if tg_table_name <> 'league_member_invites'
     and exists (select 1 from public.league_member_invites m where m.code = v_code) then
    raise exception 'join code already in use' using errcode = '23505';
  end if;
  return new;
end;
$$;

comment on function public._join_code_unique_across() is
  'Personal invites (2026-12-03): refuses (23505) a join code that exists in another of leagues.invite_code, '
  'league_invites.code and league_member_invites.code, under an advisory lock on the code; fills a null code '
  '(a client''s, nulled by _join_code_client_reset) from the generator. Trigger only.';

revoke all on function public._join_code_unique_across() from public, anon, authenticated, service_role;

-- 4b. A client's code is never kept, and a client never hears "in use". SECURITY INVOKER on purpose:
-- current_user is the client only here (inside a definer trigger it is the owner), the way
-- enforce_leagues_server_columns tells them apart (20261205000100). It touches no table and calls
-- nothing, so it needs no privilege of its own.
--   INSERT: it nulls the code; _join_code_unique_across fills it. league_invites: EVERY direct client
--     insert, whatever its kind. The policy lets a client insert kind 'invite' only, but row-level
--     security is checked AFTER the before-row triggers, so a kind 'takeover' row with a guessed code
--     would otherwise reach a 23505 before the policy's 42501.
--   UPDATE of the code: refused, 42501, whatever the new value. A commissioner may update their own
--     league, and the code is already a server column on update (enforce_leagues_server_columns), but
--     the across-tables check sorted first and answered 23505 for a live code (42501 for a free one):
--     security re-review, 2026-12-03. This refusal does not lean on that other trigger.
-- The across-tables triggers on these two tables carry a WHEN: a client's statement reaches them only
-- with a null code (the fill), never with a code of its own. A trigger's WHEN is evaluated as the
-- statement's role, so it needs no definer. So no answer depends on trigger ORDER: were this reset to
-- fire after the fill, a client insert would fail NOT NULL for every code (closed, and the tests fail)
-- rather than reopen the oracle. The order is still asserted (trg_*_client_reset sorts first, c < u).
create or replace function public._join_code_client_reset()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  -- IF on tg_table_name, never one expression over NEW (leagues has no "code", league_invites no
  -- "invite_code").
  if tg_table_name = 'leagues' then
    if tg_op = 'INSERT' then
      new.invite_code := null;
    elsif new.invite_code is distinct from old.invite_code then
      raise exception 'league_column_server_only: only the server writes these league columns (invite_code)'
        using errcode = '42501';
    end if;
  elsif tg_table_name = 'league_invites' then
    if tg_op = 'INSERT' then
      new.code := null;
    elsif new.code is distinct from old.code then
      raise exception 'league_invites_code_server_only: only the server writes an invite code'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

comment on function public._join_code_client_reset() is
  'Personal invites (2026-12-03): on a direct client (anon/authenticated) insert into leagues or league_invites, '
  'drops the code sent (_join_code_unique_across fills it); refuses a client''s change of the code on update. '
  'Trigger only.';

revoke all on function public._join_code_client_reset() from public, anon, authenticated, service_role;

drop trigger if exists trg_leagues_join_code_client_reset on public.leagues;
create trigger trg_leagues_join_code_client_reset
  before insert or update of invite_code on public.leagues
  for each row execute function public._join_code_client_reset();

drop trigger if exists trg_league_invites_join_code_client_reset on public.league_invites;
create trigger trg_league_invites_join_code_client_reset
  before insert or update of code on public.league_invites
  for each row execute function public._join_code_client_reset();

drop trigger if exists trg_leagues_join_code_unique_across on public.leagues;
create trigger trg_leagues_join_code_unique_across
  before insert or update of invite_code on public.leagues
  for each row
  when (current_user not in ('anon', 'authenticated') or new.invite_code is null)
  execute function public._join_code_unique_across();

drop trigger if exists trg_league_invites_join_code_unique_across on public.league_invites;
create trigger trg_league_invites_join_code_unique_across
  before insert or update of code on public.league_invites
  for each row
  when (current_user not in ('anon', 'authenticated') or new.code is null)
  execute function public._join_code_unique_across();

-- No client can write league_member_invites at all (revoked above; my_league_invite is a definer).
drop trigger if exists trg_league_member_invites_join_code_unique_across on public.league_member_invites;
create trigger trg_league_member_invites_join_code_unique_across
  before insert or update of code on public.league_member_invites
  for each row execute function public._join_code_unique_across();

-- ---- 5. _renewal_invite_code (20261115000003) -------------------------------------------------
create or replace function public._renewal_invite_code()
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code  text;
  v_tries int := 0;
begin
  loop
    v_code := '';
    for i in 1..10 loop
      v_code := v_code || substr(c_alphabet,
        (get_byte(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 0) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.leagues where invite_code = v_code)
          and not exists (select 1 from public.league_invites where code = v_code)
          and not exists (select 1 from public.league_member_invites where code = v_code);   -- 20261221000000
    v_tries := v_tries + 1;
    if v_tries > 20 then
      raise exception 'invite_code_exhausted' using errcode = '53000';
    end if;
  end loop;
  return v_code;
end;
$$;

revoke all on function public._renewal_invite_code() from public, anon, authenticated, service_role;

-- ---- 6. the one resolver -----------------------------------------------------------------------
-- A code EXACTLY as given (callers normalize first, as before). Order: a league's own code, then a
-- league_invites row of kind 'invite' (any status: join_league_by_code reports a dead one as
-- invite_expired, the previews treat it as a miss), then a member's code. NEVER a takeover row. It does
-- not judge whether a member's code still works: each caller checks the owner against league_members
-- itself (the join under its league lock).
create or replace function public._join_code_resolve(p_code text)
returns table (code_kind text, code_league_id uuid, code_invite_id uuid, code_owner_id uuid)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_code is null then
    return;
  end if;
  return query select 'league'::text, l.id, null::uuid, null::uuid
                 from public.leagues l where l.invite_code = p_code;
  if found then
    return;
  end if;
  return query select 'invite'::text, i.league_id, i.id, null::uuid
                 from public.league_invites i where i.code = p_code and i.kind = 'invite';
  if found then
    return;
  end if;
  return query select 'member'::text, m.league_id, null::uuid, m.user_id
                 from public.league_member_invites m where m.code = p_code;
end;
$$;

comment on function public._join_code_resolve(text) is
  'Personal invites (2026-12-03): the one join-code resolver: a league''s code, then an invite row of kind invite, '
  'then a member''s code (with its owner). Never a takeover code. Internal: no API role.';

revoke all on function public._join_code_resolve(text) from public, anon, authenticated, service_role;

-- ---- 7. my_league_invite: the caller's own code ----------------------------------------------
create or replace function public.my_league_invite(p_league_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_code  text;
  v_tries int := 0;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- A missing league and a league the caller is not a live member of get the SAME answer: no
  -- existence oracle.
  if p_league_id is null
     or not exists (select 1 from public.league_members m
                     where m.league_id = p_league_id
                       and lower(m.user_id) = lower(v_uid::text)
                       and m.deleted_at is null) then
    return jsonb_build_object('status', 'refused', 'reason', 'not_member');
  end if;
  -- A deleting account, or one with no profile: refused, never a raw foreign-key error.
  if not exists (select 1 from public.user_profiles p where p.id = v_uid)
     or exists (select 1 from public.account_deletions d where d.user_id = v_uid) then
    return jsonb_build_object('status', 'refused', 'reason', 'not_eligible');
  end if;

  select i.code into v_code from public.league_member_invites i
   where i.league_id = p_league_id and i.user_id = v_uid;
  if found then
    return jsonb_build_object('status', 'ok', 'code', v_code);
  end if;

  -- First ask: make it. ON CONFLICT on the (league, member) key, then read back, so two calls at once
  -- (two phones) get the same code. A clash on the CODE (the unique key, or the across-tables trigger)
  -- is 23505 and is retried with a fresh code, a bounded number of times.
  loop
    begin
      insert into public.league_member_invites (league_id, user_id, code)
      values (p_league_id, v_uid, public._renewal_invite_code())
      on conflict (league_id, user_id) do nothing;
      exit;
    exception when unique_violation then
      v_tries := v_tries + 1;
      if v_tries >= 5 then
        raise exception 'invite_code_exhausted' using errcode = '53000';
      end if;
    end;
  end loop;

  select i.code into v_code from public.league_member_invites i
   where i.league_id = p_league_id and i.user_id = v_uid;
  if not found then
    raise exception 'my_league_invite: no code after insert' using errcode = 'P0001';
  end if;
  return jsonb_build_object('status', 'ok', 'code', v_code);
end;
$$;

comment on function public.my_league_invite(uuid) is
  'Personal invites (2026-12-03): the caller''s own invite code for a league they are a live member of, made on '
  'first ask. Caller = auth.uid(); takes no user id. {"status":"ok","code":...} or {"status":"refused",...}.';

revoke all on function public.my_league_invite(uuid) from public, anon, service_role;
grant execute on function public.my_league_invite(uuid) to authenticated;

-- ---- 8. join_league_by_code (20261128000000) ----------------------------------------------------
create or replace function join_league_by_code(p_code text, p_user_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_league      leagues%rowtype;
  v_invite      league_invites%rowtype;
  v_from_invite boolean := false;
  v_code        record;             -- 20261221000000: the resolver's answer
  v_from_member boolean := false;   -- 20261221000000: a member's code
  v_owner       uuid;               -- 20261221000000: that code's owner, read from its row (never from the caller)
  v_count       int;
  v_cleared     boolean := false;   -- 20261128000000: either deletion below removed the reconfirm
begin
  -- 20261221000000: resolve code through the ONE resolver: leagues.invite_code FIRST, else a
  -- league_invites row of kind 'invite' (never a takeover code, 20261125000008), else a member's code.
  select * into v_code from public._join_code_resolve(p_code);
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;
  if v_code.code_kind = 'invite' then
    select * into v_invite from league_invites where id = v_code.code_invite_id;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'invalid_code');
    end if;
    v_from_invite := true;
  elsif v_code.code_kind = 'member' then
    v_from_member := true;
    v_owner := v_code.code_owner_id;
  end if;
  select * into v_league from leagues where id = v_code.code_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;

  -- LOCK the league row -> serialize concurrent joins (last-seat capacity race fix)
  -- and concurrent draft-starts (see header comment above).
  select * into v_league from leagues where id = v_league.id for update;

  -- 20261221000000: a member's code works only while its owner is a live member of THIS league,
  -- read here, under the lock, from the member list and from nowhere else (the code's row has no
  -- status). Otherwise the answer is exactly an unknown code's, and it comes FIRST under the lock so
  -- no later refusal (season_completed included) can tell a dead code from one that never existed.
  if v_from_member and not exists (select 1 from league_members m
                                    where m.league_id = v_league.id
                                      and lower(m.user_id) = lower(v_owner::text)
                                      and m.deleted_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;

  -- re-validate under the lock (season_status now: 'active'|'playoffs'|'completed')
  if v_league.season_status = 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'season_completed');
  end if;

  if v_from_invite and (v_invite.status <> 'pending'
       or (v_invite.expires_at is not null and v_invite.expires_at < now())) then
    return jsonb_build_object('ok', false, 'reason', 'invite_expired');
  end if;

  if exists (select 1 from league_members
             where league_id = v_league.id and user_id = p_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'already_member',
      'league', jsonb_build_object('id', v_league.id, 'name', v_league.name));
  end if;

  -- draft_status != 'not_started' -> refuse. Distinct reason so clients can
  -- surface "This league's draft has already started" instead of a generic
  -- failure. See header comment for why this sits here (after the lock and
  -- after already_member) and why 'completed' is refused too.
  -- 20261123000000: so is a league whose draft room has opened (T-1h). Same
  -- clock as the room, the order and the leave window: _draft_order_is_due.
  -- A postponed draft has no draft_date, so it stays joinable.
  if v_league.draft_status <> 'not_started'
     or public._draft_order_is_due(v_league.draft_date) then
    return jsonb_build_object('ok', false, 'reason', 'draft_started',
      'league', jsonb_build_object('id', v_league.id, 'name', v_league.name));
  end if;

  select count(*) into v_count from league_members where league_id = v_league.id;
  if v_count >= v_league.num_participants then
    return jsonb_build_object('ok', false, 'reason', 'league_full');
  end if;

  insert into league_members (league_id, user_id, role)
  values (v_league.id, p_user_id, 'member');

  -- 20261221000000: a join through a member's code writes its credit in THIS transaction, NOT in an
  -- exception block: if the credit fails, the join fails and the membership rolls back with it
  -- (together or neither). It cannot raise unique_violation (its only unique key is an identity), so
  -- the handler at the end never reports a credit failure as 'already_member'. The joiner's text id
  -- goes through the test-then-cast helper; the CHECK inviter_id <> joiner_id backs up already_member.
  -- Only a real user earns a credit: a bot ('bot-...', not uuid-shaped, so _crest_uuid gives null) joins
  -- through a member's code and writes none, instead of failing joiner_id NOT NULL and rolling back.
  if v_from_member and public._crest_uuid(p_user_id) is not null then
    insert into public.league_invite_credits (league_id, joiner_id, inviter_id, source)
    values (v_league.id, public._crest_uuid(p_user_id), v_owner, 'member_code');
  end if;

  if v_from_invite then
    update league_invites set status = 'accepted' where id = v_invite.id;
  end if;

  -- 20261128000000: a rejoiner is never named as having left (Giorgio, 2026-11-10),
  -- at any size and whatever the choice. Their entry leaves `departed`; when no
  -- one else is in it the row goes (departed may not be empty). A LIST test per
  -- entry: an entry that is not the joiner's (a missing user_id included) is kept.
  -- Never for a bot: leave_league refuses bots, so none is ever in departed.
  if p_user_id not like 'bot-%' then
    delete from league_roster_reconfirm r
     where r.league_id = v_league.id
       and not exists (select 1 from jsonb_array_elements(r.departed) e
                        where lower(e ->> 'user_id') is distinct from lower(p_user_id));
    v_cleared := found;
    update league_roster_reconfirm r
       set departed = (select jsonb_agg(e order by o)
                         from jsonb_array_elements(r.departed) with ordinality as x(e, o)
                        where lower(e ->> 'user_id') is distinct from lower(p_user_id)),
           updated_at = now()
     where r.league_id = v_league.id
       and exists (select 1 from jsonb_array_elements(r.departed) e
                    where lower(e ->> 'user_id') = lower(p_user_id));
  end if;

  -- 20261107000005: "Invite someone new" was waiting for exactly this.
  delete from league_roster_reconfirm r
   where r.league_id = v_league.id
     -- 20261128000000: below four the invite is implicit, and four in is ready
     -- (v_count was read before this member's insert, so v_count + 1 is the count
     -- now, bots included, as draft-control counts it). At four or more, only an
     -- explicit 'invite' is answered by a join; a 'pending' one never is.
     and ((r.below_floor and v_count + 1 >= 4)
          or (not r.below_floor and r.choice = 'invite'))
     and p_user_id not like 'bot-%'
     and (v_league.league_type is distinct from 'matchup'
          or v_league.playoff_teams is null
          or v_league.playoff_teams <= v_count + 1);   -- v_count was read before this member's insert
  v_cleared := v_cleared or found;   -- 20261128000000
  if v_cleared then   -- 20261128000000: was `if found`
    -- Its own exception scope: the function-wide unique_violation handler below
    -- must not report a finalize failure as 'already_member' (security review).
    -- A failed finalize rolls back only itself; the join and the clear stand,
    -- and the order is set lazily by the next read or cron tick (every finalize
    -- path re-runs _draft_order_sync), so the gap is recoverable, not permanent.
    begin
      perform _draft_order_sync(v_league.id, false);   -- we hold the league row lock
    exception when others then
      raise warning 'join_league_by_code: deferred draft-order finalize for % (%: %)', v_league.id, sqlstate, sqlerrm;
    end;
  end if;

  return jsonb_build_object('ok', true,
    'league', jsonb_build_object('id', v_league.id, 'name', v_league.name));

exception
  -- composite PK (league_id, user_id): a concurrent same-user double-submit that
  -- slipped past the pre-check -> resolve to a clean already_member, not a 500.
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_member',
      'league', jsonb_build_object('id', v_league.id, 'name', v_league.name));
end;
$$;

revoke all on function join_league_by_code(text, text) from public;
revoke all on function join_league_by_code(text, text) from anon;
revoke all on function join_league_by_code(text, text) from authenticated;
grant execute on function join_league_by_code(text, text) to service_role;

-- ---- 9. take_over_team (20261125000006) ------------------------------------------------------
create or replace function public.take_over_team(p_code text, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_chk    jsonb;
  v_lg     uuid;
  v_new    text;
  v_old    text;
  v_notice uuid;
  v_left   int;
begin
  v_chk := public._takeover_check(p_code, p_user_id, true);
  if not (v_chk ->> 'ok')::boolean then
    return jsonb_build_object('status', 'refused', 'reason', v_chk ->> 'reason');
  end if;

  -- Every refusal is above this line: nothing has been written yet.
  v_lg  := (v_chk ->> 'league_id')::uuid;
  v_new := lower(p_user_id::text);
  v_old := v_chk ->> 'seat_user_id';

  -- The order row FIRST, while the seat is still marked deleted (the trigger's
  -- one allowed transition).
  update public.league_draft_order set user_id = v_new
   where league_id = v_lg and lower(user_id) = lower(v_old);

  update public.league_members
     set user_id = v_new, deleted_at = null, role = 'member'
   where league_id = v_lg and user_id = v_old;

  update public.matchups
     set team1_user_id  = case when lower(team1_user_id)  = lower(v_old) then v_new else team1_user_id  end,
         team2_user_id  = case when lower(team2_user_id)  = lower(v_old) then v_new else team2_user_id  end,
         winner_user_id = case when lower(winner_user_id) = lower(v_old) then v_new else winner_user_id end
   where league_id = v_lg
     and (lower(team1_user_id) = lower(v_old) or lower(team2_user_id) = lower(v_old)
          or lower(winner_user_id) = lower(v_old));
  update public.league_standings set user_id = v_new
   where league_id = v_lg and lower(user_id) = lower(v_old);
  update public.week_snapshots set user_id = v_new
   where league_id = v_lg and lower(user_id) = lower(v_old);
  update public.drafts set user_id = v_new
   where league_id = v_lg and lower(user_id) = lower(v_old);
  update public.trades set user_id = p_user_id
   where league_id = v_lg and user_id::text = lower(v_old);
  update public.league_seasons
     set champion_user_id  = case when lower(champion_user_id)  = lower(v_old) then v_new else champion_user_id  end,
         runner_up_user_id = case when lower(runner_up_user_id) = lower(v_old) then v_new else runner_up_user_id end
   where league_id = v_lg
     and (lower(champion_user_id) = lower(v_old) or lower(runner_up_user_id) = lower(v_old));
  -- The waiver-wire plan's per-league tables, when they exist ("waiver position").
  if to_regclass('public.waiver_order') is not null then
    -- %L: an untyped literal, so a text or a uuid user_id column both accept it.
    execute format('update public.waiver_order set user_id = %L where league_id = $1 and lower(user_id::text) = lower($2)', v_new)
      using v_lg, v_old;
  end if;
  if to_regclass('public.claims') is not null then
    execute format('update public.claims set user_id = %L where league_id = $1 and lower(user_id::text) = lower($2)', v_new)
      using v_lg, v_old;
  end if;

  update public.league_invites set status = 'accepted' where id = (v_chk ->> 'invite_id')::uuid;

  -- 20261221000000: a credit to the commissioner who MADE this takeover link: inviter_id of the
  -- invite row that was used (text: the test-then-cast helper), not the league's commissioner now
  -- (the role may have moved since). Only for a live account that is not the new manager: a link
  -- whose maker is gone writes no credit, and the takeover still succeeds. In the takeover's
  -- transaction and not swallowed (the build spec's recommendation, section 4c).
  insert into public.league_invite_credits (league_id, joiner_id, inviter_id, source)
  select v_lg, p_user_id, x.inviter, 'takeover'
    from (select public._crest_uuid(i.inviter_id) as inviter
            from public.league_invites i where i.id = (v_chk ->> 'invite_id')::uuid) x
   where x.inviter is not null
     and x.inviter <> p_user_id
     and exists (select 1 from public.user_profiles p where p.id = x.inviter)
     and not exists (select 1 from public.account_deletions d where d.user_id = x.inviter);

  insert into public.league_notifications (league_id, user_id, kind, subject_user_id)
  values (v_lg, v_chk ->> 'commissioner_id', 'seat_taken_over', v_new)
  returning id into v_notice;

  -- VERIFY: nothing of the old id is left in this league.
  select (select count(*) from public.league_members   where league_id = v_lg and lower(user_id) = lower(v_old))
       + (select count(*) from public.league_draft_order where league_id = v_lg and lower(user_id) = lower(v_old))
       + (select count(*) from public.matchups where league_id = v_lg
            and (lower(team1_user_id) = lower(v_old) or lower(team2_user_id) = lower(v_old)
                 or lower(winner_user_id) = lower(v_old)))
       + (select count(*) from public.league_standings where league_id = v_lg and lower(user_id) = lower(v_old))
       + (select count(*) from public.week_snapshots   where league_id = v_lg and lower(user_id) = lower(v_old))
       + (select count(*) from public.drafts           where league_id = v_lg and lower(user_id) = lower(v_old))
       + (select count(*) from public.trades           where league_id = v_lg and user_id::text = lower(v_old))
       + (select count(*) from public.league_seasons where league_id = v_lg
            and (lower(champion_user_id) = lower(v_old) or lower(runner_up_user_id) = lower(v_old)))
       + (select count(*) from public.leagues where id = v_lg and lower(commissioner_id) = lower(v_old))
    into v_left;
  if v_left <> 0 then
    -- No id or code in the message (it can reach logs).
    raise exception 'take_over_team: % rows of the old seat remain', v_left using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'status', 'taken_over',
    'league_id', v_lg,   -- the app opens the league; the push deep-links into it
    -- For the edge function's push only; it never forwards these to the client.
    'notice_id', v_notice,
    'notify_user_id', v_chk ->> 'commissioner_id',
    'league_name', v_chk ->> 'league_name',
    'new_name', public.participant_display_name(v_new),
    'seat_label', public.deleted_manager_label());
end;
$$;

revoke all on function public.take_over_team(text, uuid) from public, anon, authenticated;
grant execute on function public.take_over_team(text, uuid) to service_role;

-- ---- 10. invite_preview_lookup (20261125000008) -----------------------------------------------
create or replace function public.invite_preview_lookup(p_code text, p_ip text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
set lock_timeout = '1s'
as $$
declare
  -- 20261221000000: c_uuid removed; its one use (the commissioner's uuid cast) is gone.
  v_salt   text := public.invite_preview_ip_salt();
  v_ip     text;
  v_minute timestamptz := date_trunc('minute', now());
  v_hour   timestamptz := date_trunc('hour', now());
  v_code   text := upper(btrim(coalesce(p_code, '')));
  v_n      int;
  v_all    int;
  v_mine   int;
  v_league public.leagues%rowtype;
  v_invite public.league_invites%rowtype;
  v_found  boolean := false;
  v_inviter text;
  v_res    record;   -- 20261221000000: the resolver's answer
  v_owner  uuid;     -- 20261221000000: a member's code: its owner, the one person this page may name
begin
  -- FAIL CLOSED: no usable salt means no way to key the limiter safely, so nothing is looked up or recorded.
  if v_salt is null or length(v_salt) < 16 then
    return jsonb_build_object('status', 'rate_limited', 'limit', 'salt');
  end if;
  v_ip := encode(sha256(convert_to(v_salt || ':' || coalesce(p_ip, ''), 'utf8')), 'hex');

  -- One caller at a time through the check-then-bump below. Under READ COMMITTED a burst would otherwise all read
  -- "9 misses" before any of them commits its miss, and overshoot the ceilings by the burst size. The function is a
  -- few indexed statements, and the edge function's 400 ms response floor is slept OUTSIDE the database call, so
  -- the lock is held for milliseconds. A TRY lock: a caller that cannot have it now is refused, not queued.
  -- Transaction-scoped: released at commit, never leaks.
  if not public.invite_preview_try_lock() then
    return jsonb_build_object('status', 'rate_limited', 'limit', 'contention');
  end if;

  -- Self-pruning: every window older than two hours is dead (the longest is one hour).
  delete from public.invite_preview_limits where window_start < now() - interval '2 hours';

  -- The miss ceilings come FIRST and do not bump: a refused caller cannot spend more of the budget.
  select coalesce(sum(hits), 0) into v_all
    from public.invite_preview_limits where subject = 'miss-all' and window_start = v_hour;
  select coalesce(sum(hits), 0) into v_mine
    from public.invite_preview_limits where subject = 'miss-ip:' || v_ip and window_start = v_hour;
  if v_all >= 300 or v_mine >= 10 then
    return jsonb_build_object('status', 'rate_limited', 'limit', case when v_all >= 300 then 'miss-all' else 'miss-ip' end);
  end if;

  insert into public.invite_preview_limits (subject, window_start, hits)
  values ('ip:' || v_ip, v_minute, 1)
  on conflict (subject, window_start) do update set hits = public.invite_preview_limits.hits + 1
  returning hits into v_n;
  if v_n > 30 then
    return jsonb_build_object('status', 'rate_limited', 'limit', 'ip');
  end if;

  insert into public.invite_preview_limits (subject, window_start, hits)
  values ('req-all', v_minute, 1)
  on conflict (subject, window_start) do update set hits = public.invite_preview_limits.hits + 1
  returning hits into v_n;
  if v_n > 600 then
    return jsonb_build_object('status', 'rate_limited', 'limit', 'req-all');
  end if;

  -- Resolve the code: leagues.invite_code first, else a PENDING, unexpired league_invites.code, else a member's
  -- code whose owner is a live member (20261221000000: through the one resolver join_league_by_code uses). A
  -- malformed code skips the lookup and is a miss. A dead member's code is a miss too, counted the same way.
  if v_code ~ '^[A-Z0-9]{4,12}$' then
    select * into v_res from public._join_code_resolve(v_code);
    if found then
      if v_res.code_kind = 'league' then
        select * into v_league from public.leagues where id = v_res.code_league_id;
        v_found := found;
      elsif v_res.code_kind = 'invite' then
        select * into v_invite from public.league_invites
         where id = v_res.code_invite_id and status = 'pending' and (expires_at is null or expires_at > now())
           and kind = 'invite';   -- 20261125000008: a takeover code is a MISS here
        if found then
          select * into v_league from public.leagues where id = v_invite.league_id;
          v_found := found;
        end if;
      elsif v_res.code_kind = 'member'
            and exists (select 1 from public.league_members m
                         where m.league_id = v_res.code_league_id
                           and lower(m.user_id) = lower(v_res.code_owner_id::text)
                           and m.deleted_at is null) then
        select * into v_league from public.leagues where id = v_res.code_league_id;
        v_found := found;
        v_owner := v_res.code_owner_id;
      end if;
    end if;
  end if;

  if not v_found then
    insert into public.invite_preview_limits (subject, window_start, hits)
    values ('miss-all', v_hour, 1), ('miss-ip:' || v_ip, v_hour, 1)
    on conflict (subject, window_start) do update set hits = public.invite_preview_limits.hits + 1;
    return jsonb_build_object('status', 'not_found');
  end if;

  -- 20261221000000: the INVITER only: the owner's username for a member's code (nothing else of the profile),
  -- blank treated as none. A league's own code or an old invite row has no known sender: null, never the
  -- commissioner (PRODUCT_RULES, "the inviter only, nobody else").
  if v_owner is not null then
    select nullif(btrim(p.username), '') into v_inviter
      from public.user_profiles p where p.id = v_owner;
  end if;

  return jsonb_build_object(
    'status', 'found',
    'name', v_league.name,
    'inviter', v_inviter,
    'season_status', v_league.season_status,
    'draft_status', v_league.draft_status,
    'draft_date', v_league.draft_date,
    'current_members', (select count(*) from public.league_members m where m.league_id = v_league.id),
    'num_participants', v_league.num_participants
  );
end;
$$;

revoke all on function public.invite_preview_lookup(text, text) from public;
revoke all on function public.invite_preview_lookup(text, text) from anon;
revoke all on function public.invite_preview_lookup(text, text) from authenticated;
grant execute on function public.invite_preview_lookup(text, text) to service_role;

-- ---- 11. member_invite_resolve: for preview-league ----------------------------------------------
-- preview-league resolves a league's code and an old invite row itself with the service key; the
-- service role cannot read league_member_invites (on purpose), so this answers for a member's code only:
-- the league and the owner when the owner is a live member of it, else null (a dead code and an
-- unknown one are the same null).
create or replace function public.member_invite_resolve(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_res record;
begin
  select * into v_res from public._join_code_resolve(p_code);
  if not found or v_res.code_kind is distinct from 'member' then
    return null;
  end if;
  if not exists (select 1 from public.league_members m
                  where m.league_id = v_res.code_league_id
                    and lower(m.user_id) = lower(v_res.code_owner_id::text)
                    and m.deleted_at is null) then
    return null;
  end if;
  return jsonb_build_object('league_id', v_res.code_league_id, 'owner_id', v_res.code_owner_id);
end;
$$;

comment on function public.member_invite_resolve(text) is
  'Personal invites (2026-12-03): for preview-league: {league_id, owner_id} of a member''s code whose owner is a live '
  'member, else null. Service role only.';

revoke all on function public.member_invite_resolve(text) from public, anon, authenticated;
grant execute on function public.member_invite_resolve(text) to service_role;

-- ---- 12. crest_award_sweep (20261216000004) -----------------------------------------------------
-- crests.friend_joined stays awardable = false in THIS file: the new step gives nothing until the held
-- switch (deferred/20261222000000) is applied, after the app build that knows Recruiter.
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

comment on function public.crest_award_sweep(int, interval) is
  'Crests: runs award_crests for queued leagues, then a daily full pass; tops up the standard crest; gives Recruiter '
  'from the invite credits while it is awardable (20261221000000). A no-op until the crest_backfill marker exists. '
  'Owner only: pg_cron runs it (scheduled by 20261216000008).';

revoke all on function public.crest_award_sweep(int, interval) from public, anon, authenticated, service_role;

-- ---- 13. crests_awardable: how the app learns Recruiter can be given ------------------------------
-- The app shows Recruiter (locked or held) and counts 21 ONLY when this answer contains friend_joined;
-- an error, or this function not existing yet, means hidden and 20 (spec section 5, 2026-12-03). So the
-- held switch (deferred/20261222000000) flips one flag and the server starts giving AND the crest appears,
-- with no app build. Ids only, the same for every caller: the catalogue is not per-user.
create or replace function public.crests_awardable()
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(c.id order by c.sort, c.id), '{}'::text[])
    from public.crests c
   where c.awardable;
$$;

comment on function public.crests_awardable() is
  'Personal invites (2026-12-03): the ids of the crests the server gives (crests.awardable = true). The app shows '
  'Recruiter only when the answer contains friend_joined. Authenticated only.';

revoke all on function public.crests_awardable() from public, anon, service_role;
grant execute on function public.crests_awardable() to authenticated;
