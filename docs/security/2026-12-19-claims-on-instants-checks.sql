-- Post-push checks for 20261219000000_claims_on_instants.sql (the trading-hours switch, pull request 2:
-- claims on instants; docs/plans/2026-12-02-market-hours-switch-build-spec.md section 3). Run in the
-- Supabase SQL editor AFTER the real `supabase db push`, and B again after the draft-order-notify
-- deploy if you like (it reads nothing that deploy changes). Submit each statement on its own. All are
-- read-only: the effect block (C) ALWAYS ends in RAISE, so nothing it does is kept.
-- supabase/tests/claims_on_instants.pglite.test.ts runs A-C on the full migration chain.

-- A. The five functions (CLAUDE.md: proacl, never the migration's word). CREATE OR REPLACE keeps each
--    ACL, so EXPECT exactly what was there before the push:
--    cancel_claim       | p_league_id uuid, p_symbol text                       | t | v | {"search_path=public, pg_temp"} | {postgres=X/postgres,authenticated=X/postgres}
--    claims_hold_active | p_league_id uuid                                      | t | s | {"search_path=public, pg_temp"} | {postgres=X/postgres,service_role=X/postgres}
--    claims_run_day     |                                                       | t | v | {"search_path=public, pg_temp"} | {postgres=X/postgres,service_role=X/postgres}
--    place_claim        | p_league_id uuid, p_symbol text, p_sell_symbol text   | t | v | {"search_path=public, pg_temp"} | {postgres=X/postgres,authenticated=X/postgres}
--    set_claim_order    | p_league_id uuid, p_symbols text[]                    | t | v | {"search_path=public, pg_temp"} | {postgres=X/postgres,authenticated=X/postgres}
--  i.e. no anon entry and no PUBLIC entry (one starting "="), SECURITY DEFINER with the pin kept, one
--  overload each.
SELECT proname, pg_get_function_identity_arguments(p.oid) AS args, prosecdef, provolatile, proconfig, proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND proname IN ('place_claim', 'cancel_claim', 'set_claim_order', 'claims_run_day', 'claims_hold_active')
 ORDER BY proname;

-- B. The bodies prod HAS: each reads the window (trading_window_status / trading_window_bounds) and
--    none reads market_calendar.open_et any more. EXPECT five rows, all reads_window t, reads_open_et f.
SELECT proname, position('trading_window_' IN prosrc) > 0 AS reads_window, position('open_et' IN prosrc) > 0 AS reads_open_et
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND proname IN ('place_claim', 'cancel_claim', 'set_claim_order', 'claims_run_day', 'claims_hold_active')
 ORDER BY proname;

-- C. EFFECT BLOCK. On prod's own calendar and claims, compares the new answers with the ones the old
--    bodies computed, under the schedule in force (EXPECTED `regular`):
--      1. every covered trading day: trading_window_bounds(day).opens_at = day + open_et (the lock);
--      2. every PENDING claim: its new lock (opens_at, or its run date's Eastern midnight) = the old one;
--      3. at now(), and at every open and close +-1 s and midnight and noon of every covered day:
--         next_trading_day = the Eastern date of next_open_at (place_claim's run_date), and while open
--         trading_day = the Eastern date of session_open_at (claims_run_day / claims_hold_active's day).
--    The verdict is the error text: 'CLAIMS ON INSTANTS EFFECT TEST: PASS ...' or '... FAIL ...' with
--    the counts. The pending-claim count is for the record (a claim whose run date has no window keeps
--    the midnight fallback, as before). With pending=0 comparison 2 compares nothing: 1 and 3 still
--    run, and the count says so. Run it before any switch: under `extended` it FAILs by design.
do $$
declare
  v_sched    text;
  v_days     int;
  v_day_bad  int;
  v_claims   int;
  v_no_win   int;
  v_lock_bad int;
  v_inst     int;
  v_date_bad int;
begin
  select f.schedule into v_sched from public.trading_schedule_in_force f where f.id = true;

  select count(*), count(*) filter (where b.opens_at is distinct from (mc.session_date + mc.open_et) at time zone 'America/New_York')
    into v_days, v_day_bad
    from public.market_calendar mc
    join public.market_calendar_coverage c on c.id = true and mc.session_date between c.covered_from and c.covered_through,
         lateral public.trading_window_bounds(mc.session_date) b;

  select count(*),
         count(*) filter (where b.opens_at is null),
         count(*) filter (where coalesce(b.opens_at, cl.run_date::timestamp at time zone 'America/New_York')
                          is distinct from coalesce((select (m.session_date + m.open_et) at time zone 'America/New_York'
                                                       from public.market_calendar m where m.session_date = cl.run_date),
                                                    cl.run_date::timestamp at time zone 'America/New_York'))
    into v_claims, v_no_win, v_lock_bad
    from public.claims cl, lateral public.trading_window_bounds(cl.run_date) b
   where cl.status = 'pending';

  with inst as (
    select now() as ts
    union
    select ((mc.session_date + x.t) at time zone 'America/New_York') + o * interval '1 second'
      from public.market_calendar mc, lateral (values (mc.open_et), (mc.close_et)) x(t), unnest(array[-1, 0, 1]) o
    union
    select ((d::date + t) at time zone 'America/New_York')
      from public.market_calendar_coverage c,
           generate_series(c.covered_from, c.covered_through, interval '1 day') d,
           unnest(array['00:00', '12:00']::time[]) t
  )
  select count(*),
         count(*) filter (where (w.next_open_at is not null
                                 and w.next_trading_day is distinct from (w.next_open_at at time zone 'America/New_York')::date)
                             or (w.status = 'open'
                                 and w.trading_day is distinct from (w.session_open_at at time zone 'America/New_York')::date))
    into v_inst, v_date_bad
    from inst i, lateral public.trading_window_status(i.ts) w;

  if v_sched is distinct from 'regular' or v_day_bad > 0 or v_lock_bad > 0 or v_date_bad > 0 or v_days = 0 then
    raise exception 'CLAIMS ON INSTANTS EFFECT TEST: FAIL schedule=% days=% day_lock_differs=% pending=% pending_lock_differs=% instants=% date_differs=%',
      coalesce(v_sched, '(none)'), v_days, v_day_bad, v_claims, v_lock_bad, v_inst, v_date_bad;
  end if;
  raise exception 'CLAIMS ON INSTANTS EFFECT TEST: PASS schedule=regular days=% pending=% (no window: %) instants=% (0 differ)',
    v_days, v_claims, v_no_win, v_inst;
end $$;
