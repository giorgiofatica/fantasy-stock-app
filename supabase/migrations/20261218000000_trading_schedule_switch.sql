-- The trading-hours switch, pull request 1: the switch and the one answer.
-- Spec: docs/plans/2026-12-02-market-hours-switch-build-spec.md, section 2 (2a to 2f), at b71efc8a
-- or later; plan: docs/plans/2026-12-02-follow-the-markets-hours.md. Approved to build by Giorgio
-- 2026-12-02 (PRODUCT_RULES, "The app follows the market's hours"). It ships on TODAY's hours.
--
-- WHAT IT ADDS
--   public.trading_schedules            the schedules, as data: `regular` (today's hours) and
--                                       `extended` (the exchanges' announced 23-hour day).
--   public.trading_schedule_in_force    ONE row: the schedule in force. Ships naming `regular`.
--   public.trading_window_bounds(day)   THE ONLY copy of the window arithmetic: trading day `day`'s
--                                       window [opens_at, closes_at) under the schedule in force,
--                                       or both null when it cannot be judged.
--   public.trading_window_status(now)   the one answer for every reader: is the window open, its
--                                       bounds, the next opening, the schedule it used, and the
--                                       trading day of the open window / of the next opening.
--   public.market_session_status(now)   CREATE OR REPLACE, never dropped: now a thin wrapper over
--                                       trading_window_status. Same name, argument, eight columns
--                                       in the same order; its grants survive the replace. The app,
--                                       place_claim, cancel_claim, set_claim_order, claims_run_day,
--                                       claims_hold_active and the rank_top_movers cron follow the
--                                       switch through it with no change of their own.
--
-- THE MODEL (spec section 1). market_calendar is NOT touched: it stays the list of trading days (and
--   half days, recognised by a 13:00 close), guarded by refresh-market-calendar. The schedule in
--   force derives each trading day D's one window from it (Eastern wall clock):
--     regular   D open_et .. D close_et                         (today's behaviour)
--     extended  D-1 21:00 .. D 20:00; on a 13:00-close day, .. D 17:00
--   A day with no row (weekend, holiday) has no window; the evening pause is the gap between D's
--   window ending at 20:00 and D+1's starting at 21:00. Saturday never has a row, so Saturday night
--   is always closed and no window spans a clock change (both are 1-3 AM on a Sunday).
--   THE 17:00 HALF-DAY CLOSE is from the research (2026-12-01, section D3), where the three sources
--   do not agree. It is DATA in the `extended` row (early_close_et), to be corrected there by one
--   UPDATE if the exchanges publish otherwise; no code holds it.
--
-- THE ONE INTENDED DIFFERENCE UNDER `regular` (spec 2c). The old market_session_status was open AT
--   the close instant (`p_now <= close`); record-trade's gate was not (`now < close`,
--   _shared/market-hours.ts). Both are now one rule: a window is open for opens_at <= now <
--   closes_at. So at the single instant of each close, market_session_status now says `closed`
--   (reason after_hours, next_open_at the next opening) where it said `open`. Every other instant
--   answers exactly as before (supabase/tests/trading_schedule_switch.pglite.test.ts compares every
--   column against the old body, kept in that test, over 13+ months of instants).
--
-- FAIL CLOSED (spec 2b rules 1 and 3; plan 2c). No in-force row, a schedule that cannot be read, no
--   coverage, or today outside coverage: status 'unknown', reason 'no_coverage'. Never `regular` by
--   default and never `open`. Coverage is judged PER CANDIDATE DAY, not for the set: under a schedule
--   whose window opens the evening before its day, when today's window is over (or today has none)
--   and tomorrow lies past covered_through, the answer is 'unknown', not 'closed': we cannot say
--   whether a window opens tonight. Reasons are ONLY today's values (the app in the field hides
--   "+$ today" by a fixed list of reasons): open is regular_session under every schedule; closed is
--   pre_market / after_hours (the evening pause included) / weekend / holiday.
--
-- THE PRICE CONDITION IS STRUCTURAL (spec 2a). A schedule can be put in force only while its
--   price_ready is true, and the in-force schedule's price_ready cannot be turned off: the in-force
--   row carries price_ready (CHECK true) and a composite foreign key to trading_schedules
--   (name, price_ready). No trigger decides it. `extended` ships with price_ready = false, so
--     update public.trading_schedule_in_force set schedule = 'extended';
--   fails (23503) until workstream 3's migration turns `extended` ready. Nothing here puts it in force.
--
-- ACCESS (spec 2a, 2b; CLAUDE.md "Postgres function grants"). The two tables are read like
--   market_calendar: RLS on, SELECT for authenticated only, no client write (ACL revoked BY NAME from
--   public, anon AND authenticated, then SELECT granted back). The switch is changed by `postgres` in
--   the SQL editor; no function writes it. The two new functions match market_session_status:
--   SECURITY INVOKER, STABLE, search_path pinned; EXECUTE revoked by name from public and anon,
--   granted to authenticated and service_role (record-trade calls trading_window_status as the
--   service role). market_session_status is CREATE OR REPLACE, so its ACL is untouched. The
--   changed_at trigger function is executable by nobody (a trigger needs no EXECUTE to fire).
--
-- HUMAN ACTIONS (Giorgio; spec 2f): this migration, then ONE record-trade deploy, back to back,
--   outside trading hours, with nothing touching the switch in between. Order is safe: until the
--   deploy the old record-trade reads market_calendar directly (untouched), and its gate is already
--   exclusive at the close, so both gates agree at every instant from this migration on.
--   POST-PUSH checks: docs/security/2026-12-18-trading-schedule-switch-checks.sql.

-- 1. The schedules ---------------------------------------------------------------------------------
create table public.trading_schedules (
  name               text    primary key,
  -- true: the window IS the trading day's own open_et .. close_et (today's hours).
  follows_scored_day boolean not null,
  -- the rest: Eastern wall-clock times, required exactly when follows_scored_day is false.
  open_prev_day_et   time,   -- the window opens on the day BEFORE its trading day, at this time
  close_et           time,   -- it closes on its trading day at this time
  early_close_et     time,   -- ... or at this time on a half day (market_calendar close_et 13:00)
  -- false until a price source current in every hour of this schedule's window exists (plan
  -- section 3). The in-force row's foreign key reads it.
  price_ready        boolean not null default false,
  constraint trading_schedules_times_iff_own_hours check (
    (follows_scored_day and open_prev_day_et is null and close_et is null and early_close_et is null)
    or (not follows_scored_day and open_prev_day_et is not null and close_et is not null and early_close_et is not null)
  ),
  -- the target of the in-force row's composite foreign key.
  constraint trading_schedules_name_price_ready_key unique (name, price_ready)
);
comment on table public.trading_schedules is
  'Trading-window schedules (data, not code). follows_scored_day: the window is the trading day''s '
  'own market_calendar open_et..close_et. Otherwise trading day D''s window is (D-1 + open_prev_day_et) '
  '.. (D + close_et), or (D + early_close_et) on a 13:00-close half day, Eastern wall clock. '
  'price_ready gates trading_schedule_in_force by foreign key.';

insert into public.trading_schedules (name, follows_scored_day, open_prev_day_et, close_et, early_close_et, price_ready)
values
  ('regular',  true,  null,    null,    null,    true),
  -- 17:00 half-day close: research 2026-12-01 section D3 (the sources disagree); correct it here.
  ('extended', false, '21:00', '20:00', '17:00', false);

-- 2. The switch ------------------------------------------------------------------------------------
create table public.trading_schedule_in_force (
  -- Constant-TRUE id: at most one row (market_calendar_coverage's pattern).
  id          boolean     primary key default true check (id),
  schedule    text        not null,
  -- Always true; the foreign key below then requires the named schedule's price_ready to be true.
  price_ready boolean     not null default true check (price_ready),
  changed_at  timestamptz not null default now(),
  constraint trading_schedule_in_force_price_ready_fkey
    foreign key (schedule, price_ready) references public.trading_schedules (name, price_ready)
);
comment on table public.trading_schedule_in_force is
  'The ONE schedule in force (at most one row). The switch: '
  'update public.trading_schedule_in_force set schedule = ''<name>''; (changed_at is stamped by trigger). '
  'Refused by foreign key unless that schedule''s price_ready is true. No row = every reader answers unknown.';

insert into public.trading_schedule_in_force (id, schedule) values (true, 'regular');

-- changed_at says when the switch last moved, whoever forgets to set it.
create function public.trading_schedule_in_force_touch()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  new.changed_at := now();
  return new;
end;
$$;

create trigger trading_schedule_in_force_touch
  before update on public.trading_schedule_in_force
  for each row execute function public.trading_schedule_in_force_touch();

-- 3. RLS and table grants (market_calendar's) ------------------------------------------------------
alter table public.trading_schedules         enable row level security;
alter table public.trading_schedule_in_force enable row level security;

create policy trading_schedules_select_authenticated
  on public.trading_schedules for select
  to authenticated
  using (true);

create policy trading_schedule_in_force_select_authenticated
  on public.trading_schedule_in_force for select
  to authenticated
  using (true);

-- Supabase's default privileges grant ALL on a new table to anon, authenticated and service_role:
-- revoke BY NAME, then grant back only the read.
revoke all on table public.trading_schedules         from public, anon, authenticated;
revoke all on table public.trading_schedule_in_force from public, anon, authenticated;
grant select on table public.trading_schedules         to authenticated;
grant select on table public.trading_schedule_in_force to authenticated;

-- 4. trading_window_bounds: THE window arithmetic (the only copy) ------------------------------------
-- One row, always. Both null when p_day has no market_calendar row, lies outside coverage, or no
-- schedule in force can be read: never a guessed time. Pull requests 2 and 3 read windows through it.
create function public.trading_window_bounds(p_day date)
returns table (
  opens_at  timestamptz,
  closes_at timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select
    case
      when s.follows_scored_day then (mc.session_date + mc.open_et) at time zone 'America/New_York'
      else ((mc.session_date - 1) + s.open_prev_day_et) at time zone 'America/New_York'
    end,
    case
      when s.follows_scored_day          then (mc.session_date + mc.close_et)      at time zone 'America/New_York'
      when mc.close_et = time '13:00'    then (mc.session_date + s.early_close_et) at time zone 'America/New_York'
      else                                    (mc.session_date + s.close_et)       at time zone 'America/New_York'
    end
  from (select 1) as one_row
  left join public.trading_schedule_in_force f  on f.id = true
  left join public.trading_schedules         s  on s.name = f.schedule
  left join public.market_calendar_coverage  c  on c.id = true
  -- The day's row is used only when a schedule was read AND the day is inside coverage; otherwise mc
  -- is null and both bounds are null.
  left join public.market_calendar           mc on mc.session_date = p_day
                                               and s.name is not null
                                               and c.id is not null
                                               and p_day between c.covered_from and c.covered_through
$$;

-- 5. trading_window_status: the one answer ----------------------------------------------------------
-- The eight columns market_session_status has always returned, then: schedule (the name it used),
-- trading_day (set only while open: the trading day whose window is open) and next_trading_day (set
-- whenever next_open_at is: the trading day of the window that opens then). Under `regular` each is
-- the Eastern date of its instant; under `extended` the window opening Sunday 21:00 is Monday's.
-- These two dates ship now although pull request 2 reads them first: return columns cannot be added
-- by CREATE OR REPLACE, and a drop would lose the grants.
create function public.trading_window_status(p_now timestamptz default now())
returns table (
  status            text,          -- 'open' | 'closed' | 'unknown'
  reason            text,          -- 'regular_session' | 'pre_market' | 'after_hours' | 'weekend' |
                                   -- 'holiday' | 'no_coverage' (today's values only)
  session_open_at   timestamptz,   -- set only when status = 'open'
  session_close_at  timestamptz,   -- set only when status = 'open' (exclusive)
  next_open_at      timestamptz,   -- earliest window start after p_now among covered days
  next_open_et      text,          -- e.g. 'Mon 2026-10-05 09:30'
  coverage_through  date,
  as_of             timestamptz,
  schedule          text,          -- the schedule this answer used (null when none could be read)
  trading_day       date,          -- set only when status = 'open'
  next_trading_day  date           -- set whenever next_open_at is
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_sched       public.trading_schedules%rowtype;
  v_sched_found boolean;
  v_cov         public.market_calendar_coverage%rowtype;
  v_cov_found   boolean;
  v_today       date;
  v_tomorrow    date;
  v_t_open      timestamptz;   -- today's window (null: today is no trading day)
  v_t_close     timestamptz;
  v_m_open      timestamptz;   -- tomorrow's window
  v_m_close     timestamptz;
  v_day         date;
  v_b_open      timestamptz;
  v_next_open   timestamptz;
  v_next_day    date;
begin
  -- Rule 1: the in-force row and its schedule. Unreadable is unknown, never `regular`, never open.
  select s.* into v_sched
    from public.trading_schedule_in_force f
    join public.trading_schedules s on s.name = f.schedule
   where f.id = true;
  v_sched_found := found;

  select c.* into v_cov from public.market_calendar_coverage c where c.id = true;
  v_cov_found := found;

  v_today    := (p_now at time zone 'America/New_York')::date;
  v_tomorrow := v_today + 1;

  -- Rule 3, today: a day outside the last refresh's stated window cannot be judged.
  if not v_sched_found or not v_cov_found
     or v_today < v_cov.covered_from or v_today > v_cov.covered_through then
    return query select
      'unknown'::text, 'no_coverage'::text,
      null::timestamptz, null::timestamptz,
      null::timestamptz, null::text,
      v_cov.covered_through, p_now,
      v_sched.name, null::date, null::date;
    return;
  end if;

  -- Rule 2: the candidates are today's and tomorrow's trading days. Close is exclusive.
  select b.opens_at, b.closes_at into v_t_open, v_t_close from public.trading_window_bounds(v_today) b;
  if v_t_open is not null and p_now >= v_t_open and p_now < v_t_close then
    return query select
      'open'::text, 'regular_session'::text,
      v_t_open, v_t_close,
      null::timestamptz, null::text,
      v_cov.covered_through, p_now,
      v_sched.name, v_today, null::date;
    return;
  end if;

  -- Tomorrow's window can contain p_now only under a schedule whose window opens the day before
  -- its trading day. Rule 3, per day: if tomorrow lies past coverage and today's window is over (or
  -- today has none), whether a window opens tonight cannot be judged: unknown, not closed.
  if not v_sched.follows_scored_day then
    if v_tomorrow > v_cov.covered_through then
      if v_t_open is null or p_now >= v_t_close then
        return query select
          'unknown'::text, 'no_coverage'::text,
          null::timestamptz, null::timestamptz,
          null::timestamptz, null::text,
          v_cov.covered_through, p_now,
          v_sched.name, null::date, null::date;
        return;
      end if;
    else
      select b.opens_at, b.closes_at into v_m_open, v_m_close from public.trading_window_bounds(v_tomorrow) b;
      if v_m_open is not null and p_now >= v_m_open and p_now < v_m_close then
        return query select
          'open'::text, 'regular_session'::text,
          v_m_open, v_m_close,
          null::timestamptz, null::text,
          v_cov.covered_through, p_now,
          v_sched.name, v_tomorrow, null::date;
        return;
      end if;
    end if;
  end if;

  -- Rule 4: the earliest window start after p_now among covered days (windows open in day order,
  -- so the first trading day from today whose window has not yet opened). Null if there is none.
  for v_day in
    select mc.session_date
      from public.market_calendar mc
     where mc.session_date >= v_today
       and mc.session_date <= v_cov.covered_through
     order by mc.session_date asc
  loop
    select b.opens_at into v_b_open from public.trading_window_bounds(v_day) b;
    if v_b_open is not null and v_b_open > p_now then
      v_next_open := v_b_open;
      v_next_day  := v_day;
      exit;
    end if;
  end loop;

  -- Rule 5: closed, named by where p_now sits relative to today's trading day, as before.
  return query select
    'closed'::text,
    case
      when v_t_open is not null and p_now <  v_t_open  then 'pre_market'
      when v_t_open is not null and p_now >= v_t_close then 'after_hours'
      when extract(dow from v_today) in (0, 6)         then 'weekend'
      else                                                  'holiday'
    end,
    null::timestamptz, null::timestamptz,
    v_next_open,
    -- 'Dy' is locale-dependent (English 3-letter abbreviations on this deployment), as before.
    case when v_next_open is not null
      then to_char(v_next_open at time zone 'America/New_York', 'Dy YYYY-MM-DD HH24:MI')
      else null
    end,
    v_cov.covered_through, p_now,
    v_sched.name, null::date, v_next_day;
end;
$$;

-- 6. market_session_status: the wrapper (CREATE OR REPLACE: the ACL survives; NEVER drop it) --------
create or replace function public.market_session_status(p_now timestamptz default now())
returns table (
  status            text,
  reason            text,
  session_open_at   timestamptz,
  session_close_at  timestamptz,
  next_open_at      timestamptz,
  next_open_et      text,
  coverage_through  date,
  as_of             timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select w.status, w.reason, w.session_open_at, w.session_close_at,
         w.next_open_at, w.next_open_et, w.coverage_through, w.as_of
    from public.trading_window_status(p_now) w
$$;

-- 7. Function grants (CLAUDE.md: REVOKE FROM PUBLIC leaves Supabase's explicit per-role grants) ----
revoke all on function public.trading_window_bounds(date)              from public, anon;
revoke all on function public.trading_window_status(timestamptz)       from public, anon;
grant execute on function public.trading_window_bounds(date)           to authenticated, service_role;
grant execute on function public.trading_window_status(timestamptz)    to authenticated, service_role;
revoke all on function public.trading_schedule_in_force_touch()        from public, anon, authenticated, service_role;
-- market_session_status(timestamptz): untouched (authenticated + service_role, no anon), by proacl.
