-- The Claims report lists each claim under the New York (Eastern) date it FILLED.
-- Plan: docs/plans/2026-12-18-claims-wait-at-regular-open-plan.md, section 11, "The Claims report".
--
-- WHY. Ruled 2026-12-05: "The Claims report lists a claim under the day it happened". Until now a report
--   was one claims.run_date. With claims that wait, one trading day's claims can fill on two dates: under
--   the longer hours Monday's window opens Sunday evening, so a claim that fills on Monday morning sat in
--   the report labelled Sunday.
--
-- WHAT IT DOES. Same names, arguments, return columns, member gate and won-only filter.
--   get_claims_report_days  run_date is now the fill's Eastern date, one row per date; filled_at is the
--                           first fill of that date.
--   get_claims_report       p_run_date is now matched to the fill's Eastern date. Order: the real run date,
--                           then `served` as before (one date can hold the end of one run and the start of
--                           the next, and `served` starts at 1 in each).
--   The app sends back whatever run_date the first one listed (apps/mobile/lib/activity), so no app change.
--
-- UNCHANGED for every claim that filled on its run date, which is every fill made inside the regular
--   session. Won claims always have a resolved_at (claims_resolved_shape), so none can drop out.
-- GRANTS: CREATE OR REPLACE keeps them (authenticated only). The checks file reads them back.
--
-- HUMAN ACTIONS (Giorgio), after merge:
--   1. `supabase db push` from the deploy checkout, AFTER 20270103000000 and 20270103000001. `--dry-run`
--      first: exactly this file. Any time: it changes two reads. If those two are still pending the same
--      push applies all three, in order, and THEIR hours rule holds (20270103000000's header).
--   2. docs/security/2027-01-04-claims-report-fill-day-checks.sql.
--   No function deploy, secret or vault change.

create or replace function public.get_claims_report_days(p_league_id uuid)
returns table (run_date date, filled_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (c.resolved_at at time zone 'America/New_York')::date, min(c.resolved_at)
    from public.claims c
   where c.league_id = p_league_id
     and c.status = 'won'
     -- 20261212500000 (E): an ACTIVE seat, not merely a seat row.
     and public._is_active_member(p_league_id)
   group by 1
   order by 1 desc;
$$;

create or replace function public.get_claims_report(p_league_id uuid, p_run_date date)
returns table (
  served        integer,
  "position"    integer,
  user_id       text,
  symbol        text,
  quantity      numeric,
  price         numeric,
  sell_symbol   text,
  sell_quantity numeric,
  sell_price    numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when (c.outcome ->> 'served') ~ '^[0-9]{1,6}$' then (c.outcome ->> 'served')::int end,
         case when (c.outcome ->> 'position') ~ '^[0-9]{1,6}$' then (c.outcome ->> 'position')::int end,
         c.user_id, c.symbol, b.quantity::numeric, b.price::numeric,
         c.sell_symbol, s.quantity::numeric, s.price::numeric
    from public.claims c
    left join public.trades b on b.id = c.buy_trade_id and b.league_id = c.league_id
    left join public.trades s on s.id = c.sell_trade_id and s.league_id = c.league_id
   where c.league_id = p_league_id
     -- The same date get_claims_report_days lists it under.
     and (c.resolved_at at time zone 'America/New_York')::date = p_run_date
     and c.status = 'won'
     -- 20261212500000 (E): an ACTIVE seat, not merely a seat row.
     and public._is_active_member(p_league_id)
   order by c.run_date, 1 nulls last, 2 nulls last, c.id;
$$;
