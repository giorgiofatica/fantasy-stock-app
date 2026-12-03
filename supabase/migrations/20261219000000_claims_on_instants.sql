-- The trading-hours switch, pull request 2: claims on instants.
-- Spec: docs/plans/2026-12-02-market-hours-switch-build-spec.md, section 3; plan:
-- docs/plans/2026-12-02-follow-the-markets-hours.md. Approved to build by Giorgio 2026-12-02 (server
-- work, pull requests 1 to 3). Builds on 20261218000000 (pull request 1, applied): its
-- trading_window_status() columns trading_day / next_trading_day and trading_window_bounds(day).
-- No second copy of the window arithmetic is written here.
--
-- A CLAIM'S run_date IS ITS TRADING DAY, under every schedule: the day D whose window the claim runs
--   in, not the Eastern date of the instant that window opens. Under `regular` the two are the same
--   date, so no stored row changes and nothing is backfilled. Under `extended` a claim placed on a
--   Saturday runs when Monday's window opens (Sunday 21:00 Eastern) and carries Monday. Keyed on the
--   trading day, a pending claim carries the same date under either schedule, so it runs at the next
--   opening whichever way the switch went, and is never failed as missed_run by a switch
--   (claims-run/plan.ts fails a claim whose run_date is before the run's date).
--
-- WHAT CHANGES (all CREATE OR REPLACE, signatures, volatility, SECURITY DEFINER and the search_path
--   pin unchanged; no grant statement, so every ACL is the one before this migration, by proacl in
--   supabase/tests/claims_on_instants.pglite.test.ts and docs/security/2026-12-19-claims-on-instants-checks.sql):
--   place_claim         run_date := next_trading_day of trading_window_status(now()), in place of the
--                       Eastern date of next_open_at. Refuses calendar_unavailable if it is null.
--   claims_run_day      the day is trading_day of the open window, in place of the Eastern date of
--   claims_hold_active  session_open_at. Not open (claims_run_day: open false / hold: false) if it is
--                       null. claims_run_day's reply keeps its shape: session_date now carries the
--                       trading day and session_open_at the window's opening instant; claims-run is
--                       unchanged (it passes the date through and compares claims against it).
--   cancel_claim        a claim locks at trading_window_bounds(run_date).opens_at, in place of
--   set_claim_order     run_date + market_calendar.open_et. THE FALLBACK FOR A NULL IS KEPT: the run
--                       date's Eastern midnight. Null means the run date has no window that can be
--                       judged: no market_calendar row (the day became a holiday after the claim was
--                       placed), outside market_calendar_coverage, or no schedule in force. In those
--                       states the run cannot start either (claims_run_day answers open false when the
--                       status is unknown), and the claim's row lock already orders a cancel against
--                       the run's commit; the midnight lock only stops a manager editing a claim on
--                       or after its own day. The one state that answers differently from before under
--                       `regular`: a run date that HAS a calendar row but lies outside coverage (or no
--                       in-force row) used to lock at its open_et and now locks at its midnight, i.e.
--                       earlier, never later. A pending claim's run date is inside coverage when it is
--                       placed, so this needs a calendar refresh that drops coverage of a future day.
--
-- SAME ANSWERS UNDER `regular`: the test keeps today's bodies (read from 20261211000000 and
--   20261212300000) as a reference and compares every reply of the five functions at 13+ months of
--   instants (every open and close +-1 s, midnight, noon and 20:30 of every day, holidays, half days,
--   both clock changes, the coverage edges). Equal everywhere. "Today" is main after 20261218000000:
--   the reference bodies read the PR 1 wrapper, so PR 1's one intended difference (closed, not open,
--   at the exact close instant; that migration's header) is in both sides and not re-proven here.
--
-- WHEN TO SWITCH (spec section 3): with run_date as the trading day, pending claims do not stand in
--   the way of a switch. A switch made inside an open window could leave a league whose claims already
--   ran for that trading day not running again that day, so switch only while the market is closed
--   under BOTH schedules: Friday 20:00 to Sunday 21:00 Eastern. Nothing enforces it.
--
-- PRICING IS NOT CHANGED: claims-run prices a claim from claims_run_day's session_open_at (the window's
--   opening instant); under `regular` that instant is 09:30 as today.
--
-- The CLI splitter: no bare "atomic" outside quotes in this file.
--
-- HUMAN ACTIONS (Giorgio): this migration, then ONE draft-order-notify deploy (its claim-push day check,
--   draft-order-notify/plan.ts, is "not later than the run date"). Order is safe either way under
--   `regular`: both checks give the same answer for every claim a run can win. POST-PUSH checks:
--   docs/security/2026-12-19-claims-on-instants-checks.sql.

create or replace function public.place_claim(
  p_league_id   uuid,
  p_symbol      text,
  p_sell_symbol text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid      uuid := auth.uid();
  v_me       text;
  v_sym      text := upper(btrim(coalesce(p_symbol, '')));
  v_sell     text := nullif(upper(btrim(coalesce(p_sell_symbol, ''))), '');
  v_hidden   timestamptz;
  v_deleted  timestamptz;
  v_league   record;
  v_mkt      record;
  v_run_date date;
  v_end      timestamptz;
  v_draftable boolean;
  v_count    integer;
  v_claim    public.claims%rowtype;
  v_constraint text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_authenticated');
  end if;
  v_me := v_uid::text;
  -- Every call is counted first, refusals included (the security review: a refusal scanned the
  -- league's ledger for free). 60 a minute across place and cancel, per person.
  if public.check_and_bump_rate_limit('claims-write-min', 'user:' || v_me, 60, 60) is not true then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  if p_league_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_a_member');
  end if;
  -- The seat lock the trigger takes too: one manager's claim writes in a league queue.
  select m.hidden_at, m.deleted_at into v_hidden, v_deleted
    from public.league_members m
   where m.league_id = p_league_id and m.user_id = v_me
     for no key update;
  if not found or v_hidden is not null or v_deleted is not null then
    return jsonb_build_object('ok', false, 'reason', 'not_a_member');
  end if;
  if v_sym = '' or v_sym = v_sell then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  -- Only while the market is closed, and only toward a session the calendar vouches for.
  -- 20261219000000: run_date is the TRADING DAY of the window that opens next (next_trading_day),
  -- not the Eastern date of the instant it opens. Under `regular` they are the same date.
  select s.status, s.next_open_at, s.next_trading_day into v_mkt from public.trading_window_status(now()) s;
  if v_mkt.status = 'open' then
    return jsonb_build_object('ok', false, 'reason', 'claim_market_open');
  end if;
  if v_mkt.status is distinct from 'closed' or v_mkt.next_open_at is null or v_mkt.next_trading_day is null then
    return jsonb_build_object('ok', false, 'reason', 'calendar_unavailable');
  end if;
  v_run_date := v_mkt.next_trading_day;

  select l.draft_status, l.season_status, l.allow_undraftable into v_league
    from public.leagues l where l.id = p_league_id;
  if v_league.draft_status is distinct from 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'draft_not_completed');
  end if;
  -- A finished season is closed to buying and selling (2026-11-18), by flag or by date; a claim
  -- that would fill after the season's end is refused now, not failed at the open.
  v_end := public._claims_season_end(p_league_id);
  if v_league.season_status is not distinct from 'completed'
     or (v_end is not null and (now() > v_end or v_mkt.next_open_at > v_end)) then
    return jsonb_build_object('ok', false, 'reason', 'season_completed');
  end if;

  if length(v_sym) > 12 or (v_sell is not null and length(v_sell) > 12) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_symbol');
  end if;
  select coalesce(s.is_draftable, false) into v_draftable from public.symbols s where s.symbol = v_sym;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_symbol');
  end if;
  if v_draftable is not true and v_league.allow_undraftable is not true then
    return jsonb_build_object('ok', false, 'reason', 'not_draftable');
  end if;
  if exists (select 1 from public.league_held_positions(p_league_id) h where h.symbol = v_sym) then
    return jsonb_build_object('ok', false, 'reason', 'symbol_owned');
  end if;
  if v_sell is not null and not exists (
    select 1 from public.league_held_positions(p_league_id, v_me) h where h.symbol = v_sell
  ) then
    return jsonb_build_object('ok', false, 'reason', 'not_owned');
  end if;

  if exists (select 1 from public.claims c where c.league_id = p_league_id and c.user_id = v_me
                and c.status = 'pending' and c.symbol = v_sym) then
    return jsonb_build_object('ok', false, 'reason', 'already_claimed');
  end if;
  select count(*) into v_count from public.claims c
   where c.league_id = p_league_id and c.user_id = v_me and c.status = 'pending';
  if v_count >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'claim_limit', 'max', 5);
  end if;

  -- Paced per person across leagues (hygiene: a claim discloses nothing a member cannot already
  -- read, but a write loop should not be free). A refusal adds nothing.
  if public.check_and_bump_rate_limit('claims-place-min', 'user:' || v_me, 30, 60) is not true
     or public.check_and_bump_rate_limit('claims-place-day', 'user:' || v_me, 200, 86400) is not true then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;

  begin
    insert into public.claims (league_id, user_id, symbol, sell_symbol, funded_by, run_date)
    values (p_league_id, v_me, v_sym, v_sell, case when v_sell is null then 'cash' else 'sale' end, v_run_date)
    returning * into v_claim;
  exception
    when unique_violation then
      -- A concurrent twin of this call won (the checks above are re-made by the indexes).
      -- Matched by index NAME, so a future unique index cannot be mislabelled.
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'claims_one_pending_per_stock' then
        return jsonb_build_object('ok', false, 'reason', 'already_claimed');
      end if;
      if v_constraint = 'claims_pending_slot_key' then
        return jsonb_build_object('ok', false, 'reason', 'claim_limit', 'max', 5);
      end if;
      raise;
    when check_violation then
      if sqlerrm like 'claim_limit%' then
        return jsonb_build_object('ok', false, 'reason', 'claim_limit', 'max', 5);
      end if;
      raise;
  end;

  select count(*) into v_count from public.claims c
   where c.league_id = p_league_id and c.user_id = v_me and c.status = 'pending';
  return jsonb_build_object(
    'ok', true,
    'claim', jsonb_build_object('id', v_claim.id, 'symbol', v_claim.symbol, 'sell_symbol', v_claim.sell_symbol,
                                'funded_by', v_claim.funded_by, 'run_date', v_claim.run_date,
                                'placed_at', v_claim.placed_at),
    'pending', v_count);
end;
$$;

create or replace function public.cancel_claim(p_league_id uuid, p_symbol text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_sym   text := upper(btrim(coalesce(p_symbol, '')));
  v_id    uuid;
  v_run   date;
  v_open  timestamptz;
  v_count integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_authenticated');
  end if;
  if public.check_and_bump_rate_limit('claims-write-min', 'user:' || v_uid::text, 60, 60) is not true then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  -- 20261212300000: cancelling now moves the manager's OTHER pending claims up (the gap trigger), so
  -- the cancel takes the same locks as every other writer of them, in the same order: the seat
  -- (FOR NO KEY UPDATE, as place_claim and set_claim_order), then ALL the caller's pending claims in
  -- the league by id (as set_claim_order and commit_claims_run lock them). Without this, a cancel
  -- holding one claim and a commit holding another each waited on the other (both reviews of this
  -- migration). Membership is unchanged: any seat row (a hidden or deleted seat may still cancel).
  if p_league_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_a_member');
  end if;
  perform 1 from public.league_members m
   where m.league_id = p_league_id and m.user_id = v_uid::text
     for no key update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_a_member');
  end if;
  perform 1 from public.claims c
   where c.league_id = p_league_id and c.user_id = v_uid::text and c.status = 'pending'
   order by c.id
     for update;
  -- The row lock first (the run's commit locks the same rows; taken above with its siblings), then the gate.
  select c.id, c.run_date into v_id, v_run
    from public.claims c
   where c.league_id = p_league_id and c.user_id = v_uid::text and c.symbol = v_sym and c.status = 'pending'
     for update;
  if v_id is not null then
    -- 20261219000000: the claim locks when its trading day's window opens, under the schedule in
    -- force (trading_window_bounds, the one copy of the window arithmetic). Null (the day has no
    -- window: no calendar row, outside coverage, no schedule in force) keeps the old fallback, the
    -- run date's Eastern midnight.
    select b.opens_at into v_open from public.trading_window_bounds(v_run) b;
    v_open := coalesce(v_open, v_run::timestamp at time zone 'America/New_York');
    if now() >= v_open then
      return jsonb_build_object('ok', false, 'reason', 'claim_locked', 'run_date', v_run);
    end if;
    update public.claims c
       set status = 'cancelled', pending_slot = null, resolved_at = now(), reason = 'cancelled'
     where c.id = v_id and c.status = 'pending';
  end if;
  select count(*) into v_count from public.claims c
   where c.league_id = p_league_id and c.user_id = v_uid::text and c.status = 'pending';
  return jsonb_build_object('ok', true, 'cancelled', v_id is not null, 'pending', v_count);
end;
$$;

create or replace function public.set_claim_order(p_league_id uuid, p_symbols text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_me    text;
  v_want  text[];
  v_have  text[];
  v_run   date;
  v_open  timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_authenticated');
  end if;
  v_me := v_uid::text;
  if public.check_and_bump_rate_limit('claims-write-min', 'user:' || v_me, 60, 60) is not true then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  -- The seat lock first (place, cancel and the insert trigger take it too). Membership as
  -- cancel_claim: any seat row of the caller.
  if p_league_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_a_member');
  end if;
  perform 1 from public.league_members m
   where m.league_id = p_league_id and m.user_id = v_me
     for no key update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_a_member');
  end if;
  if p_symbols is null or cardinality(p_symbols) > 5 or array_position(p_symbols, null) is not null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  select coalesce(array_agg(upper(btrim(s)) order by o), '{}') into v_want
    from unnest(p_symbols) with ordinality as u(s, o);
  if array_position(v_want, '') is not null
     or (select count(distinct s) from unnest(v_want) s) <> cardinality(v_want) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  -- The row locks first (the run's commit locks the same rows), then the gate.
  select coalesce(array_agg(x.symbol order by x.symbol), '{}'), min(x.run_date) into v_have, v_run
    from (select c.symbol, c.run_date from public.claims c
           where c.league_id = p_league_id and c.user_id = v_me and c.status = 'pending'
           order by c.id for update) x;
  if v_run is not null then
    -- 20261219000000: the claim locks when its trading day's window opens, under the schedule in
    -- force (trading_window_bounds, the one copy of the window arithmetic). Null (the day has no
    -- window: no calendar row, outside coverage, no schedule in force) keeps the old fallback, the
    -- run date's Eastern midnight.
    select b.opens_at into v_open from public.trading_window_bounds(v_run) b;
    v_open := coalesce(v_open, v_run::timestamp at time zone 'America/New_York');
    if now() >= v_open then
      return jsonb_build_object('ok', false, 'reason', 'claim_locked', 'run_date', v_run);
    end if;
  end if;
  if v_have is distinct from (select coalesce(array_agg(s order by s), '{}') from unnest(v_want) s) then
    return jsonb_build_object('ok', false, 'reason', 'claims_changed');
  end if;

  update public.claims c
     set claim_order = u.o
    from unnest(v_want) with ordinality as u(s, o)
   where c.league_id = p_league_id and c.user_id = v_me and c.status = 'pending'
     and c.symbol = u.s and c.claim_order is distinct from u.o;

  return jsonb_build_object('ok', true, 'order', (
    select coalesce(jsonb_agg(c.symbol order by c.claim_order), '[]'::jsonb)
      from public.claims c
     where c.league_id = p_league_id and c.user_id = v_me and c.status = 'pending'));
end;
$$;

create or replace function public.claims_run_day()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_mkt  record;
  v_date date;
  v_due  jsonb;
begin
  -- 20261219000000: the day is the open window's TRADING DAY (trading_day), not the Eastern date of
  -- the instant it opened. Under `regular` they are the same date.
  select s.status, s.session_open_at, s.trading_day into v_mkt from public.trading_window_status(now()) s;
  if v_mkt.status is distinct from 'open' or v_mkt.session_open_at is null or v_mkt.trading_day is null then
    return jsonb_build_object('open', false, 'session_date', null, 'session_open_at', null, 'due', '[]'::jsonb);
  end if;
  v_date := v_mkt.trading_day;
  select coalesce(jsonb_agg(x.league_id order by x.league_id), '[]'::jsonb) into v_due
    from (select distinct c.league_id from public.claims c
           where c.status = 'pending' and c.run_date <= v_date
             and not exists (select 1 from public.claims_runs r where r.league_id = c.league_id and r.run_date = v_date)) x;
  return jsonb_build_object('open', true, 'session_date', v_date, 'session_open_at', v_mkt.session_open_at, 'due', v_due);
end;
$$;

create or replace function public.claims_hold_active(p_league_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_mkt  record;
  v_date date;
begin
  -- 20261219000000: the day is the open window's TRADING DAY (trading_day), not the Eastern date of
  -- the instant it opened. Under `regular` they are the same date.
  select s.status, s.session_open_at, s.trading_day into v_mkt from public.trading_window_status(now()) s;
  if v_mkt.status is distinct from 'open' or v_mkt.session_open_at is null or v_mkt.trading_day is null then
    return false;
  end if;
  if now() >= v_mkt.session_open_at + interval '10 minutes' then
    return false;
  end if;
  v_date := v_mkt.trading_day;
  if exists (select 1 from public.claims_runs r where r.league_id = p_league_id and r.run_date = v_date) then
    return false;
  end if;
  return exists (select 1 from public.claims c
                  where c.league_id = p_league_id and c.status = 'pending' and c.run_date <= v_date);
end;
$$;
