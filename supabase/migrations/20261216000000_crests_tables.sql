-- ============================================================================
-- Crests (1/9): the catalogue, the holdings, the takeover record, the award queue
-- ============================================================================
-- Plan: docs/plans/2026-11-25-crests.md (workstream 3, the server), with
-- "Settled during the build", "Amended 2026-11-25: the list is his, and it is
-- 21" and "Settled from the second report (2026-11-26)". Research:
-- docs/research/2026-11-25-crests-awards-feasibility.md and -2.md.
--
-- WHAT THIS FILE DOES (schema only; nothing is granted to a client role)
--   1. crests: the catalogue, as DATA. One row per crest, keyed by a stable
--      slug that is independent of the display words (the names are still an
--      open board call; words and art live in the app). friend_joined is in
--      the set with awardable = false: it has NO award path in this build (it
--      waits on Giorgio's ruling about personal invites) and the collection
--      shows it locked.
--   2. crest_holdings: (user_id, crest_id) is the primary key, which is what
--      makes every award idempotent (ON CONFLICT DO NOTHING). user_id
--      references user_profiles ON DELETE CASCADE, so the account-deletion
--      scrub (which deletes the profile) removes a deleted manager's crests
--      structurally; scrub_deleted_manager is not edited. league_id /
--      season_number / week_number / detail are "why you got it" (Giorgio,
--      2026-11-30: tapping a crest shows its name and why you have it).
--      revealed_at NULL = not yet shown by the reveal.
--   3. league_seat_takeovers: WHEN a seat changed hands (ruling 1: only what
--      happens at or after it counts for the manager who took it). Written by
--      a trigger on the seat_taken_over notice (20261216000002), so
--      take_over_team itself is unchanged. Its own table, not a league_members
--      column: no client can insert or forge it, and leaguemates cannot read it.
--   4. crest_award_requests: an APPEND-ONLY queue of "look at this league".
--      Triggers only ever INSERT here (never update a shared row), so a
--      scoring write never waits on the sweep's locks. The sweep deletes the
--      rows it can see before it runs a league; a row committed during the
--      run is not deleted and is picked up next time.
--   5. crest_league_runs: one row per league with the last run's report
--      (what it looked at, what it gave, what it held back and why) and the
--      last error. Only the sweep writes it.
--   6. crest_backfill: a one-row marker written by the LAST migration
--      (20261216000008) after the backfill. The sweep is a no-op without it,
--      so no award can be written before the backfill marks history as shown
--      (ruling 6: an existing account gets one reveal, not a queue).
--
-- SECURITY. RLS on every table with NO policy for any client role, and an
-- explicit REVOKE ALL from anon and authenticated (Supabase's default
-- privileges grant every new table to anon/authenticated/service_role, and
-- RLS alone is the only thing standing between those grants and the rows; we
-- remove the grants too, CLAUDE.md). Clients reach crests only through the
-- definer RPCs in 20261216000005 and the name reads in 20261216000006.
-- service_role is revoked too: every crest write is owner code (definer functions, the
-- pg_cron sweep), so no edge function holding a service key needs these tables.
--
-- PROVISIONAL TIMESTAMPS 20261216000000-08, after 20261215000000 (#646). Re-stamped from 20261213* on
-- 2026-11-30 so db push will take them: it refuses a file older than the newest applied version.
-- ============================================================================

-- ---- 1. the catalogue -----------------------------------------------------------
create table if not exists public.crests (
  id         text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  kind       text not null check (kind in ('standard', 'first', 'in_season', 'end_of_season', 'across_seasons')),
  awardable  boolean not null default true,
  params     jsonb not null default '{}'::jsonb,
  sort       smallint not null,
  created_at timestamptz not null default now()
);

comment on table public.crests is
  'Crests (2026-11-25): the catalogue as DATA. id is a stable slug, independent of the display words (which live in '
  'the app). awardable = false means in the set but with no award path (friend_joined, pending a ruling).';

insert into public.crests (id, kind, awardable, params, sort) values
  ('standard',         'standard',       true,  '{}', 1),
  ('first_draft',      'first',          true,  '{}', 10),
  ('first_week_won',   'first',          true,  '{}', 11),
  ('first_claim_won',  'first',          true,  '{}', 12),
  ('started_league',   'first',          true,  '{}', 13),
  ('friend_joined',    'first',          false, '{}', 14),
  ('best_week',        'in_season',      true,  '{}', 20),
  ('biggest_margin',   'in_season',      true,  '{}', 21),
  ('beat_first_place', 'in_season',      true,  '{}', 22),
  ('worst_week',       'in_season',      true,  '{}', 23),
  ('champion',         'end_of_season',  true,  '{}', 30),
  ('runner_up',        'end_of_season',  true,  '{}', 31),
  ('made_playoffs',    'end_of_season',  true,  '{}', 32),
  ('top_seed',         'end_of_season',  true,  '{}', 33),
  ('top_scorer',       'end_of_season',  true,  '{}', 34),
  ('unbeaten',         'end_of_season',  true,  '{}', 35),
  ('last_place',       'end_of_season',  true,  '{}', 36),
  ('back_to_back',     'across_seasons', true,  '{}', 40),
  ('three_seasons',    'across_seasons', true,  '{"n": 3}', 41),
  ('two_leagues',      'across_seasons', true,  '{"n": 2}', 42),
  -- Seven GROUPS, not seven tickers: Alphabet has two share classes.
  ('mag7',             'across_seasons', true,
     '{"groups": [["AAPL"], ["MSFT"], ["GOOGL", "GOOG"], ["AMZN"], ["NVDA"], ["META"], ["TSLA"]]}', 43)
on conflict (id) do nothing;

-- ---- 2. holdings ------------------------------------------------------------------
create table if not exists public.crest_holdings (
  user_id       uuid not null references public.user_profiles(id) on delete cascade,
  crest_id      text not null references public.crests(id),
  earned_at     timestamptz not null default now(),
  source        text not null check (source in ('signup', 'created', 'award', 'backfill')),
  league_id     uuid references public.leagues(id) on delete set null,
  league_name   text,
  season_number int,
  week_number   int,
  detail        jsonb not null default '{}'::jsonb,
  revealed_at   timestamptz,
  primary key (user_id, crest_id)
);

comment on table public.crest_holdings is
  'Crests (2026-11-25): a crest a manager holds. The primary key makes every award idempotent. Never deleted except '
  'by the profile cascade (account deletion). league_id/league_name/season_number/week_number/detail = why it was '
  'earned; league_name is the name AT THAT TIME, so a former member never reads a later rename. '
  'revealed_at NULL = the reveal has not shown it yet.';

create index if not exists crest_holdings_unrevealed_idx
  on public.crest_holdings (user_id) where revealed_at is null;

-- ---- 3. when a seat changed hands --------------------------------------------------
create table if not exists public.league_seat_takeovers (
  league_id  uuid not null references public.leagues(id) on delete cascade,
  user_id    text not null,
  taken_at   timestamptz not null,
  source     text not null check (source in ('take_over_team', 'notice_backfill', 'record_start')),
  created_at timestamptz not null default now(),
  primary key (league_id, user_id)
);

comment on table public.league_seat_takeovers is
  'Crests ruling 1 (2026-11-25): when a manager took over a deleted seat. Only what happens at or after taken_at '
  'counts toward their crests. source record_start: a takeover whose time was lost (its notice went with an account '
  'deletion); taken_at is the day the record starts, set on the seat (or seats) that could be it, never on the league.';

-- ---- 4. the award queue (append-only) ------------------------------------------------
create table if not exists public.crest_award_requests (
  id           bigint generated always as identity primary key,
  league_id    uuid not null,
  reason       text not null,
  requested_at timestamptz not null default now()
);

comment on table public.crest_award_requests is
  'Crests: "look at this league" requests from the enqueue triggers. Append-only from the writers; the sweep deletes '
  'the rows it can see, in the same subtransaction as the league''s award run. No foreign key on purpose: an insert '
  'here must never fail the write that made it.';

create index if not exists crest_award_requests_league_idx on public.crest_award_requests (league_id);

-- ---- 5. per-league run state ----------------------------------------------------------
create table if not exists public.crest_league_runs (
  league_id     uuid primary key,
  last_run_at   timestamptz,
  last_full_at  timestamptz,
  last_report   jsonb,
  last_error    text,
  last_error_at timestamptz,
  error_count   int not null default 0
);

comment on table public.crest_league_runs is
  'Crests: the last award run per league. last_report = what it looked at, gave and held back (and why), so a run '
  'that gives nothing is never read as "nothing earned". Only crest_award_sweep writes it.';

-- ---- 6. the backfill marker -------------------------------------------------------------
create table if not exists public.crest_backfill (
  id           boolean primary key default true check (id),
  completed_at timestamptz not null default now(),
  summary      jsonb not null default '{}'::jsonb
);

comment on table public.crest_backfill is
  'Crests: one row once 20261216000008 has backfilled existing accounts. crest_award_sweep does nothing without it.';

-- ---- grants: no client role touches any of these tables ----------------------------------
alter table public.crests                enable row level security;
alter table public.crest_holdings        enable row level security;
alter table public.league_seat_takeovers enable row level security;
alter table public.crest_award_requests  enable row level security;
alter table public.crest_league_runs     enable row level security;
alter table public.crest_backfill        enable row level security;

revoke all on table public.crests                from public, anon, authenticated, service_role;
revoke all on table public.crest_holdings        from public, anon, authenticated, service_role;
revoke all on table public.league_seat_takeovers from public, anon, authenticated, service_role;
revoke all on table public.crest_award_requests  from public, anon, authenticated, service_role;
revoke all on table public.crest_league_runs     from public, anon, authenticated, service_role;
revoke all on table public.crest_backfill        from public, anon, authenticated, service_role;
-- The identity column's sequence: Supabase's default privileges cover sequences too.
revoke all on sequence public.crest_award_requests_id_seq from public, anon, authenticated, service_role;
