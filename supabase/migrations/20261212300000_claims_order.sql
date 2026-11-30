-- Claims: the manager's own order, one sale for two claims, and the two member reads
-- (Stocks tab plan docs/plans/2026-11-18-stocks-tab.md, part 3, points 10 and 11, server side;
-- Giorgio's rulings of 2026-11-23 in docs/PRODUCT_RULES.md: "a manager sets the order of their own
-- claims; two of their claims may name the same stock to sell; if the first fills, the second is
-- void"; "Claims are reordered by dragging (A); a claim that did not go through gets no notification
-- and no message"; "What went through is shown on two screens, as ESPN does (A)").
-- Research: docs/research/2026-11-23-espn-waiver-claim-ordering.md.
-- Builds on 20261211000000_claims.sql (applied). Every function it re-creates is that migration's
-- body with the changes marked "20261212300000" and nothing else (built by copying the applied text).
--
-- WHAT IT CHANGES
--   claims.claim_order        the claim's place 1..5 in its manager's OWN list, per league, while
--                             pending (NULL once it leaves pending). A new claim goes last.
--                             STRUCTURAL: CHECK (pending <=> set, 1..5) and a UNIQUE constraint on
--                             (league_id, user_id, claim_order), DEFERRABLE INITIALLY IMMEDIATE, so a
--                             whole reorder or a gap shift is ONE statement checked at its end (a plain
--                             unique index checks row by row and a permutation would collide midway).
--                             NULL rows are not compared, so only pending claims compete for a place.
--   gap trigger               a claim leaving pending (cancel, the run, any future path) or deleted
--                             while pending closes its gap: the list stays 1..n by the table's own rule.
--   set_claim_order(league, symbols[])   the ONE write of the order (authenticated): the WHOLE list of
--                             the caller's pending claims in that league, in the new order. Refused
--                             (claim_locked) from the open of the claims' run date: cancel_claim's gate.
--   claims_one_pending_per_sale   DROPPED. place_claim no longer refuses 'sale_in_use'.
--   claims.status 'void'      the run's ending for a claim whose named sale was used by another claim
--                             of the same manager that FILLED earlier in the same run: nothing bought,
--                             nothing sold, the order unchanged, NO notice (only claim_won notifies;
--                             claim_lost / claim_failed are not kinds). Reason 'sale_used' on the row.
--                             If the earlier claim did not fill, the later one runs normally.
--   claims_runs.claims_void   the run row's count of void claims.
--   cancel_claim              re-created with the shared LOCK ORDER (the seat, then the caller's pending
--                             claims by id), which place_claim's trigger and set_claim_order also
--                             follow, so two writes by one manager queue and the run's commit (rows
--                             by id, never the seat) cannot deadlock with them.
--   claims_run_state          + claim_order on each claim (the run's managerClaimOrder reads it).
--   commit_claims_run         + the order CAS (plan.claim_orders, exactly, under the row locks),
--                             + 'void' outcomes, VERIFIED here (a won claim of the same manager selling
--                               the same stock must be in the same plan), never taken on the plan's word,
--                             + outcome.served on each filled claim (1, 2, ... in the order served).
--   get_league_activity(league, before_at, before_id, limit)   member read: the league's BUYS AND SELLS
--                             (trades, which include filled claims), newest first, keyset-paged. No
--                             draft picks: it reads trades, never the league_activity view (which
--                             unions drafts in).
--   get_claims_report(league, run_date)   member read: that day's FILLED claims only, in the order
--                             served, each with its served place (claims.outcome->>'position', stored
--                             by the run; never the current waiver_order), the stock bought and the
--                             stock sold. Nothing about a pending, lost, failed or void claim, to
--                             anyone, the claimant included.
--
-- BLIND, still: claims keeps its ONE policy (your own rows). The order is a column of your own rows,
--   so nobody else can read it; set_claim_order only ever touches the caller's own rows (user_id =
--   auth.uid(), never a parameter). The two reads return only what the league can already see: trades
--   (member-readable by RLS today) and the claims that became trades.
--
-- GRANTS (CLAUDE.md "Postgres function grants"): every function SECURITY DEFINER, search_path pinned,
--   EXECUTE revoked BY NAME from public, anon, authenticated and service_role, then granted to exactly
--   one role. Verified by proacl in supabase/tests/claims_order.pglite.test.ts and the checks SQL.
--
-- ROLL-FORWARD ONLY: once two pending claims share a sale or a claim is 'void', the old index and
--   status CHECK cannot come back as they were.
-- NOT TESTABLE HERE: PGlite is one connection, so the lock order is argued, not exercised.
-- RELEASE ORDER: this migration and the claims-run deploy go out together, while the market is CLOSED
--   (the run only works between the open and the end of the session). commit_claims_run now requires
--   plan.claim_orders, so a claims-run still on the old code gets bad_plan (the league is reported
--   failed and retried each minute) instead of committing a plan made in the old order.
--
-- The CLI splitter: no bare "atomic" outside quotes (record_trade_atomic is always quoted).
-- POST-PUSH CHECKS: docs/security/2026-12-12-claims-order-checks.sql (read-only; its effect block ends
--   in RAISE, so it rolls back, and works at any hour).

-- 1. The order column, filled for any claim pending now, then its rules -------------------------

alter table public.claims add column claim_order smallint;
comment on column public.claims.claim_order is
  'The claim''s place (1..5) in its manager''s own list for this league, while pending; NULL otherwise. A new claim goes last; set_claim_order sets the whole list; a claim leaving pending closes its gap. The run takes each manager''s claims in this order. Owner-only, like the row.';

-- Claims pending at the push keep the order they were placed in (the run's rule until now).
update public.claims c
   set claim_order = r.n
  from (select x.id, row_number() over (partition by x.league_id, x.user_id order by x.placed_at, x.id) as n
          from public.claims x where x.status = 'pending') r
 where c.id = r.id;

alter table public.claims
  add constraint claims_claim_order_shape
  check ((status = 'pending') = (claim_order is not null) and (claim_order is null or claim_order between 1 and 5));
alter table public.claims
  add constraint claims_pending_order_key unique (league_id, user_id, claim_order)
  deferrable initially immediate;

-- 2. One sale may fund two claims; the run decides (void) -----------------------------------------

drop index public.claims_one_pending_per_sale;

alter table public.claims drop constraint claims_status_check;
alter table public.claims
  add constraint claims_status_check check (status in ('pending', 'won', 'lost', 'failed', 'void', 'cancelled'));

alter table public.claims_runs add column claims_void integer not null default 0;

-- 3. The triggers that keep the order dense -------------------------------------------------------

-- 20261211000000's trigger function (seat, bot, cap), plus the new claim's place: last.
create or replace function public.claims_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hidden  timestamptz;
  v_deleted timestamptz;
  v_free    smallint;
  v_order   smallint;
begin
  select m.hidden_at, m.deleted_at into v_hidden, v_deleted
    from public.league_members m
   where m.league_id = new.league_id and m.user_id = new.user_id
     for no key update;
  if not found then
    raise exception 'claims: not a member of this league' using errcode = '42501';
  end if;
  if v_hidden is not null or v_deleted is not null then
    raise exception 'claims: this seat is no longer active' using errcode = '42501';
  end if;
  new.status := 'pending';
  new.resolved_at := null;
  new.reason := null;
  new.outcome := '{}'::jsonb;
  new.buy_trade_id := null;
  new.sell_trade_id := null;
  new.placed_at := now();
  select min(g)::smallint into v_free
    from generate_series(1, 5) as g
   where not exists (select 1 from public.claims c
                      where c.league_id = new.league_id and c.user_id = new.user_id
                        and c.status = 'pending' and c.pending_slot = g);
  if v_free is null then
    raise exception 'claim_limit: at most 5 pending claims per league' using errcode = '23514';
  end if;
  new.pending_slot := v_free;
  -- 20261212300000: a new claim goes LAST in the manager's own order; the gap trigger keeps the order
  -- dense 1..n. The seat lock above queues this behind place, cancel and set_claim_order of the same
  -- seat. The run's commit does not take the seat, so the pending rows are locked too (in id order,
  -- as every claim writer locks them): a writer holding them makes this wait and then read the rows
  -- as committed (ended claims drop out, moved places are seen), never a stale max (the reviews of
  -- this migration: a stale max left 1, 2, 4).
  select coalesce(max(x.claim_order), 0) + 1 into v_order
    from (select c.claim_order from public.claims c
           where c.league_id = new.league_id and c.user_id = new.user_id and c.status = 'pending'
           order by c.id for update) x;
  new.claim_order := v_order;
  return new;
end;
$$;

-- A claim that leaves pending gives up its place (the CHECK requires it). Every writer that ends a
-- claim (cancel_claim, commit_claims_run) sets the status; this trigger does the rest.
create or replace function public.claims_before_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status <> 'pending' then
    new.claim_order := null;
  end if;
  return new;
end;
$$;

-- The gap closes: the manager's remaining pending claims in the league are renumbered 1..n in their
-- current order (a full renumber, not "minus one", so any gap, however it came, heals here). One
-- statement; the deferrable-immediate unique constraint checks it at its end. Every writer that ends
-- a claim already holds these rows (cancel_claim and commit_claims_run lock them all, by id).
create or replace function public.claims_close_order_gap()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.claims c
     set claim_order = r.n
    from (select x.id, row_number() over (order by x.claim_order, x.id) as n
            from public.claims x
           where x.league_id = old.league_id and x.user_id = old.user_id and x.status = 'pending') r
   where c.id = r.id and c.claim_order is distinct from r.n;
  return null;
end;
$$;

create trigger trg_claims_before_update
  before update on public.claims
  for each row execute function public.claims_before_update();
create trigger trg_claims_close_order_gap_update
  after update of status on public.claims
  for each row when (old.status = 'pending' and new.status <> 'pending')
  execute function public.claims_close_order_gap();
create trigger trg_claims_close_order_gap_delete
  after delete on public.claims
  for each row when (old.status = 'pending')
  execute function public.claims_close_order_gap();

-- 4. The writes -----------------------------------------------------------------------------------

-- place_claim: 20261211000000's body without the 'sale_in_use' refusal (its check and its unique
-- index catch). Its reasons are now: not_authenticated | not_a_member | claim_market_open |
-- calendar_unavailable | draft_not_completed | season_completed | unknown_symbol | not_draftable |
-- symbol_owned | not_owned | already_claimed | claim_limit (max 5) | invalid | rate_limited.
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
  select s.status, s.next_open_at into v_mkt from public.market_session_status(now()) s;
  if v_mkt.status = 'open' then
    return jsonb_build_object('ok', false, 'reason', 'claim_market_open');
  end if;
  if v_mkt.status is distinct from 'closed' or v_mkt.next_open_at is null then
    return jsonb_build_object('ok', false, 'reason', 'calendar_unavailable');
  end if;
  v_run_date := (v_mkt.next_open_at at time zone 'America/New_York')::date;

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

-- cancel_claim: 20261211000000's body plus its locks (marked 20261212300000).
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
    select (m.session_date + m.open_et) at time zone 'America/New_York' into v_open
      from public.market_calendar m where m.session_date = v_run;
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

-- set_claim_order(league, symbols) -> jsonb
--   {ok:true, order:[symbol, ...]}   the caller's pending claims in that league, in their new order
--   {ok:false, reason: not_authenticated | rate_limited | not_a_member | invalid |
--                      claims_changed (the list is not exactly your pending claims: re-read) |
--                      claim_locked (run_date: the run can start; nothing changed)}
-- The list must name EVERY pending claim of the caller in the league once (by stock: one pending claim
-- per stock per manager), so a stale screen cannot write a partial order. The gate is cancel_claim's:
-- the claim rows are locked FIRST, then now() (the transaction's start) is compared with the open of
-- their run date, so a reorder and the run's commit never overlap (the commit locks the same rows and
-- compares plan.claim_orders under them). LOCK ORDER, shared by every writer of a manager's claims:
-- the seat (not the commit, which never takes it), then the pending claims by id. Counted in cancel
-- and place's per-person bucket.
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
    select (m.session_date + m.open_et) at time zone 'America/New_York' into v_open
      from public.market_calendar m where m.session_date = v_run;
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

-- 5. The run's read and commit ----------------------------------------------------------------------

create or replace function public.claims_run_state(p_league_id uuid, p_run_date date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if p_league_id is null or p_run_date is null then
    raise exception 'claims_run_state: league and date required' using errcode = '22023';
  end if;
  perform public._waiver_order_fill(p_league_id);
  return jsonb_build_object(
    'already_ran', exists (select 1 from public.claims_runs r where r.league_id = p_league_id and r.run_date = p_run_date),
    'claims', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'user_id', c.user_id, 'symbol', c.symbol, 'sell_symbol', c.sell_symbol,
               'funded_by', c.funded_by, 'run_date', c.run_date, 'placed_at', c.placed_at,
               'claim_order', c.claim_order)
             order by c.placed_at, c.id)
        from public.claims c
       where c.league_id = p_league_id and c.status = 'pending' and c.run_date <= p_run_date), '[]'::jsonb),
    'order', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position)
        from public.waiver_order w where w.league_id = p_league_id), '[]'::jsonb));
end;
$$;

-- commit_claims_run: 20261211000000's body plus, marked 20261212300000:
--   p_plan.claim_orders: {claim_id: claim_order} for every pending claim the plan saw, compared
--     EXACTLY under the row locks (a difference is claims_changed, detail claim_order: re-plan);
--   outcome status 'void' (reason from the plan, 'sale_used'), allowed only when another claim of the
--     same manager that names the same sale is WON in the same plan (else bad_plan, detail void); no
--     steps, no move in the order, no notice; counted in claims_runs.claims_void and the reply's void;
--   outcome.served on each won claim's row: 1, 2, ... in the order they were served (win order).
create or replace function public.commit_claims_run(p_league_id uuid, p_run_date date, p_plan jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_claim_ids uuid[];
  v_seen_ids  uuid[];
  v_order     jsonb;
  v_steps     jsonb := coalesce(p_plan -> 'steps', '[]'::jsonb);
  v_outcomes  jsonb := coalesce(p_plan -> 'outcomes', '[]'::jsonb);
  v_refs      jsonb := '{}'::jsonb;
  v_step      jsonb;
  v_out       jsonb;
  v_claim     public.claims%rowtype;
  v_res       jsonb;
  v_i         integer;
  v_sym       text;
  v_funded    uuid;
  v_seen_t    uuid[];
  v_detail    text;
  v_queue     text[];
  v_status    text;
  v_buy       uuid;
  v_sell      uuid;
  v_buy_row   public.trades%rowtype;
  v_sell_row  public.trades%rowtype;
  v_won int := 0; v_lost int := 0; v_failed int := 0; v_missed int := 0; v_void int := 0;
  v_claim_detail jsonb;
  v_n int;
begin
  if p_league_id is null or p_run_date is null or p_plan is null or jsonb_typeof(p_plan) <> 'object'
     or jsonb_typeof(v_steps) <> 'array' or jsonb_typeof(v_outcomes) <> 'array'
     or jsonb_typeof(p_plan -> 'claim_ids') is distinct from 'array'
     or jsonb_typeof(p_plan -> 'order') is distinct from 'array'
     or jsonb_typeof(p_plan -> 'claim_orders') is distinct from 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'shape');
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'commit_claims_run requires READ COMMITTED, got %', current_setting('transaction_isolation');
  end if;

  -- Locks, always in this order: the run, the order, then (inside record_trade_atomic) the trades.
  perform pg_advisory_xact_lock(hashtextextended('claims-run:' || p_league_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('waiver-order:' || p_league_id::text, 0));

  if exists (select 1 from public.claims_runs r where r.league_id = p_league_id and r.run_date = p_run_date) then
    return jsonb_build_object('ok', false, 'reason', 'already_ran');
  end if;

  -- CAS: the pending claim set, exactly (and locked, so a cancel waits for this transaction).
  select coalesce(array_agg(x::uuid order by x::uuid), '{}') into v_claim_ids
    from jsonb_array_elements_text(p_plan -> 'claim_ids') x;
  select coalesce(array_agg(c.id order by c.id), '{}') into v_seen_ids
    from (select c.id from public.claims c
           where c.league_id = p_league_id and c.status = 'pending' and c.run_date <= p_run_date
           order by c.id for update) c;
  if v_seen_ids is distinct from v_claim_ids then
    return jsonb_build_object('ok', false, 'reason', 'claims_changed');
  end if;
  -- 20261212300000 CAS: each pending claim's place in its manager's order, exactly as the plan saw it
  -- (the rows are locked above, so a reorder that began before the open waits for this transaction,
  -- or this one waited for it and now sees its result and re-plans).
  if (select coalesce(jsonb_object_agg(c.id::text, c.claim_order), '{}'::jsonb)
        from public.claims c
       where c.league_id = p_league_id and c.status = 'pending' and c.run_date <= p_run_date)
     is distinct from (p_plan -> 'claim_orders') then
    return jsonb_build_object('ok', false, 'reason', 'claims_changed', 'detail', 'claim_order');
  end if;

  -- CAS: the waiver order, exactly.
  select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position), '[]'::jsonb)
    into v_order from public.waiver_order w where w.league_id = p_league_id;
  if v_order is distinct from (
       select coalesce(jsonb_agg(jsonb_build_object('user_id', e ->> 'user_id', 'position', (e ->> 'position')::int)
                                 order by (e ->> 'position')::int), '[]'::jsonb)
         from jsonb_array_elements(p_plan -> 'order') e) then
    return jsonb_build_object('ok', false, 'reason', 'order_changed');
  end if;

  -- The plan's shape against the claims: one outcome per claim, exactly; steps only for won claims;
  -- a won claim has exactly its buy, preceded by its sale when it is funded by one. (What happens to a
  -- claim whose day passed with no run is decided in ONE place, claims-run/plan.ts onMissedDay; the
  -- commit does not second-guess it.)
  if jsonb_array_length(v_outcomes) <> cardinality(v_claim_ids)
     or (select count(distinct (o ->> 'claim_id')) from jsonb_array_elements(v_outcomes) o) <> cardinality(v_claim_ids)
     or exists (select 1 from jsonb_array_elements(v_outcomes) o
                 where (o ->> 'claim_id') is null or not ((o ->> 'claim_id')::uuid = any (v_claim_ids))
                    or (o ->> 'status') is null or (o ->> 'status') not in ('won', 'lost', 'failed', 'void')
                    or nullif(o ->> 'reason', '') is null and (o ->> 'status') <> 'won') then
    return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'outcomes');
  end if;
  -- Every step belongs to a claim of THIS plan (so to a pending claim of this league, locked above),
  -- is a sell or a buy, and carries a positive quantity and price (the security review: a step for a
  -- claim outside the plan was otherwise never rejected).
  if exists (select 1 from jsonb_array_elements(v_steps) e
              where jsonb_typeof(e) <> 'object'
                 or (e ->> 'claim_id') is null
                 or (e ->> 'claim_id') !~ '^[0-9a-fA-F-]{36}$'
                 or not ((e ->> 'claim_id')::uuid = any (v_claim_ids))
                 or (e ->> 'action') is distinct from 'buy' and (e ->> 'action') is distinct from 'sell'
                 or jsonb_typeof(e -> 'quantity') is distinct from 'number' or (e ->> 'quantity')::numeric <= 0
                 or jsonb_typeof(e -> 'price') is distinct from 'number' or (e ->> 'price')::numeric <= 0
                 or jsonb_typeof(e -> 'total_value') is distinct from 'number' or (e ->> 'total_value')::numeric <= 0) then
    return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'step_shape');
  end if;
  for v_out in select * from jsonb_array_elements(v_outcomes) loop
    select * into v_claim from public.claims c where c.id = (v_out ->> 'claim_id')::uuid;
    select count(*) into v_n from jsonb_array_elements(v_steps) s where s ->> 'claim_id' = v_claim.id::text;
    if (v_out ->> 'status') = 'won' then
      if v_n <> (case when v_claim.funded_by = 'sale' then 2 else 1 end)
         or not exists (select 1 from jsonb_array_elements(v_steps) with ordinality s(e, i)
                         where e ->> 'claim_id' = v_claim.id::text and e ->> 'action' = 'buy'
                           and (v_claim.funded_by = 'cash' or exists (
                                 select 1 from jsonb_array_elements(v_steps) with ordinality s2(e2, i2)
                                  where e2 ->> 'claim_id' = v_claim.id::text and e2 ->> 'action' = 'sell' and i2 < s.i))) then
        return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'won_steps', 'claim_id', v_claim.id);
      end if;
    elsif v_n <> 0 then
      return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'steps_for_unwon', 'claim_id', v_claim.id);
    elsif (v_out ->> 'status') = 'void' and (
            v_claim.sell_symbol is null
            or not exists (select 1 from jsonb_array_elements(v_outcomes) o2
                             join public.claims c2 on c2.id = (o2 ->> 'claim_id')::uuid
                            where o2 ->> 'status' = 'won' and c2.id <> v_claim.id
                              and c2.user_id = v_claim.user_id and c2.sell_symbol = v_claim.sell_symbol
                              and c2.claim_order < v_claim.claim_order)) then
      -- VOID (20261212300000) is only "your named sale was used by an EARLIER claim of yours (in your
      -- own order, checked current by the CAS above) that FILLED in this run": the commit checks that
      -- fact itself instead of taking the plan's word for it.
      return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'void', 'claim_id', v_claim.id);
    end if;
  end loop;

  begin  -- a subtransaction: any refusal below rolls ALL of it back
    v_i := 0;
    for v_step in select * from jsonb_array_elements(v_steps) loop
      v_i := v_i + 1;
      select * into v_claim from public.claims c where c.id = (v_step ->> 'claim_id')::uuid;
      v_sym := case v_step ->> 'action' when 'buy' then v_claim.symbol when 'sell' then v_claim.sell_symbol end;
      if v_sym is null or (v_step ->> 'ref') is null or (v_step ->> 'ref') not like 'ref:%' or v_refs ? (v_step ->> 'ref') then
        raise exception 'bad step' using errcode = 'P0C01',
          detail = jsonb_build_object('reason', 'bad_plan', 'detail', 'step', 'step', v_i)::text;
      end if;
      v_funded := case
        when (v_step ->> 'funded_by') is null then null
        when (v_step ->> 'funded_by') like 'ref:%' then (v_refs ->> (v_step ->> 'funded_by'))::uuid
        else (v_step ->> 'funded_by')::uuid end;
      if (v_step ->> 'funded_by') like 'ref:%' and v_funded is null then
        raise exception 'unknown ref' using errcode = 'P0C01',
          detail = jsonb_build_object('reason', 'bad_plan', 'detail', 'funded_by_ref', 'step', v_i)::text;
      end if;
      -- A named sale is a BUY's own claimant's SELL in this league (security review: a stray uuid
      -- would otherwise burn another manager's proceeds through the unique funded_by index).
      if v_funded is not null and (v_step ->> 'action') = 'buy' and not exists (
        select 1 from public.trades t
         where t.id = v_funded and t.league_id = p_league_id and t.action = 'sell'
           and t.user_id::text = v_claim.user_id) then
        raise exception 'foreign sale' using errcode = 'P0C01',
          detail = jsonb_build_object('reason', 'bad_plan', 'detail', 'funded_by_not_own_sale', 'step', v_i)::text;
      end if;
      select coalesce(array_agg(case when x like 'ref:%' then (v_refs ->> x)::uuid else x::uuid end order by o), '{}')
        into v_seen_t
        from jsonb_array_elements_text(coalesce(v_step -> 'seen_trade_ids', '[]'::jsonb)) with ordinality t(x, o);
      if array_position(v_seen_t, null) is not null then
        raise exception 'unknown ref' using errcode = 'P0C01',
          detail = jsonb_build_object('reason', 'bad_plan', 'detail', 'seen_ref', 'step', v_i)::text;
      end if;

      v_res := public."record_trade_atomic"(
        p_league_id,
        v_claim.user_id::uuid,
        v_sym,
        v_step ->> 'action',
        (v_step ->> 'quantity')::numeric,
        (v_step ->> 'price')::numeric,
        (v_step ->> 'total_value')::numeric,
        v_funded,
        v_seen_t,
        coalesce((select array_agg(x order by o) from jsonb_array_elements_text(coalesce(v_step -> 'seen_draft_ids', '[]'::jsonb)) with ordinality t(x, o)), '{}'),
        v_step -> 'rules',
        v_step -> 'slots',
        nullif(v_step ->> 'slot_id', '')::uuid);
      if coalesce((v_res ->> 'ok')::boolean, false) is not true then
        raise exception 'step refused' using errcode = 'P0C01',
          detail = jsonb_build_object('reason', 'step_refused', 'step', v_i, 'claim_id', v_claim.id,
                                      'refusal', v_res ->> 'reason', 'changed', v_res -> 'changed')::text;
      end if;
      v_refs := v_refs || jsonb_build_object(v_step ->> 'ref', v_res -> 'trade' ->> 'id');
    end loop;

    -- Outcomes, in the plan's order (won ones in win order).
    select coalesce(array_agg(w.user_id order by w.position), '{}') into v_queue
      from public.waiver_order w where w.league_id = p_league_id;
    for v_out in select * from jsonb_array_elements(v_outcomes) loop
      select * into v_claim from public.claims c where c.id = (v_out ->> 'claim_id')::uuid;
      v_status := v_out ->> 'status';
      v_buy := null; v_sell := null;
      if v_status = 'won' then
        select (v_refs ->> (e ->> 'ref'))::uuid into v_buy from jsonb_array_elements(v_steps) e
         where e ->> 'claim_id' = v_claim.id::text and e ->> 'action' = 'buy';
        select (v_refs ->> (e ->> 'ref'))::uuid into v_sell from jsonb_array_elements(v_steps) e
         where e ->> 'claim_id' = v_claim.id::text and e ->> 'action' = 'sell';
        select * into v_buy_row from public.trades t where t.id = v_buy;
        v_sell_row := null;
        if v_sell is not null then
          select * into v_sell_row from public.trades t where t.id = v_sell;
        end if;
        -- The ending's facts come from the rows written, not from the plan.
        v_out := jsonb_set(v_out, '{detail}', coalesce(v_out -> 'detail', '{}'::jsonb) || jsonb_build_object(
          'price', v_buy_row.price, 'quantity', v_buy_row.quantity, 'slot_id', v_buy_row.slot_id,
          'sell_price', v_sell_row.price, 'sell_quantity', v_sell_row.quantity));
        v_won := v_won + 1;
        -- 20261212300000: the claim's own record also keeps WHEN it was served in this run (1, 2, ...),
        -- the Claims report's order. Only on the claims row: the claim_won notice keeps its keys.
        v_claim_detail := coalesce(v_out -> 'detail', '{}'::jsonb) || jsonb_build_object('served', v_won);
        -- Any won claim moves the winner to the back, in the order they won.
        v_queue := array_remove(v_queue, v_claim.user_id) || v_claim.user_id;
      elsif v_status = 'lost' then
        v_lost := v_lost + 1;
      elsif v_status = 'void' then
        -- Nothing bought, nothing sold, the order unchanged, no notice: only the row records it.
        v_void := v_void + 1;
      elsif (v_out ->> 'reason') = 'missed_run' then
        v_missed := v_missed + 1;
      else
        v_failed := v_failed + 1;
      end if;

      if v_status <> 'won' then
        v_claim_detail := coalesce(v_out -> 'detail', '{}'::jsonb);
      end if;
      update public.claims c
         set status = v_status,
             reason = case when v_status = 'won' then null else v_out ->> 'reason' end,
             outcome = v_claim_detail,
             pending_slot = null,
             resolved_at = now(),
             buy_trade_id = v_buy,
             sell_trade_id = v_sell
       where c.id = v_claim.id and c.status = 'pending';
      get diagnostics v_n = row_count;
      if v_n <> 1 then
        raise exception 'claim moved' using errcode = 'P0C01',
          detail = jsonb_build_object('reason', 'claims_changed', 'claim_id', v_claim.id)::text;
      end if;

      -- A notice ONLY for a claim that FILLED (point 11). Lost, failed and missed claims write
      -- nothing here or anywhere else; their status and reason are on the claims row above.
      if v_status = 'won' then
        insert into public.league_notifications (league_id, user_id, kind, detail)
        values (p_league_id, v_claim.user_id, 'claim_won',
                coalesce(v_out -> 'detail', '{}'::jsonb) || jsonb_build_object(
                  'claim_id', v_claim.id, 'symbol', v_claim.symbol, 'sell_symbol', v_claim.sell_symbol,
                  'run_date', p_run_date));
      end if;
    end loop;

    if v_won > 0 then
      delete from public.waiver_order where league_id = p_league_id;
      insert into public.waiver_order (league_id, user_id, position)
      select p_league_id, u, i::int from unnest(v_queue) with ordinality as t(u, i);
    end if;

    insert into public.claims_runs (league_id, run_date, claims_won, claims_lost, claims_failed, claims_missed, claims_void)
    values (p_league_id, p_run_date, v_won, v_lost, v_failed, v_missed, v_void);
  exception when sqlstate 'P0C01' then
    get stacked diagnostics v_detail = pg_exception_detail;
    return jsonb_build_object('ok', false) || v_detail::jsonb;
  end;

  return jsonb_build_object('ok', true, 'won', v_won, 'lost', v_lost, 'failed', v_failed, 'missed', v_missed,
                            'void', v_void);
end;
$$;

-- 6. The two member reads ---------------------------------------------------------------------------

-- get_league_activity(league, before_at, before_id, limit) -> the league's buys and sells, newest
-- first. Draft picks are NOT included (only trades are read). Members only (is_member: the caller's
-- own seat row); anyone else gets no rows. KEYSET: pass the last row's (created_at, id) to get the
-- rows after it (a time with no id: strictly older than that time); limit 1..100 (default 50).
-- Sorting on the coalesce cannot use trades_league_created_idx for the order; a league's trades are
-- few (it still filters by league_id through it). If trades.created_at becomes NOT NULL, drop it. Rows order by (created_at, id) descending; a NULL
-- created_at (never written by record_trade_atomic) sorts last, as -infinity.
create or replace function public.get_league_activity(
  p_league_id uuid,
  p_before_at timestamptz default null,
  p_before_id uuid        default null,
  p_limit     integer     default 50
)
returns table (
  id          uuid,
  user_id     text,
  symbol      text,
  action      text,
  quantity    numeric,
  price       numeric,
  total_value numeric,
  created_at  timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select t.id, t.user_id::text, t.symbol, t.action, t.quantity::numeric, t.price::numeric,
         t.total_value::numeric, t.created_at
    from public.trades t
   where t.league_id = p_league_id
     and public.is_member(p_league_id)
     and (p_before_at is null
          or coalesce(t.created_at, '-infinity'::timestamptz) < p_before_at
          or (coalesce(t.created_at, '-infinity'::timestamptz) = p_before_at
              and t.id < p_before_id))
   order by coalesce(t.created_at, '-infinity'::timestamptz) desc, t.id desc
   limit greatest(1, least(coalesce(p_limit, 50), 100));
$$;

-- get_claims_report(league, run_date) -> that day's FILLED claims, in the order served.
--   served    1, 2, ... (claims.outcome->>'served', written by the run; NULL for a claim filled before
--             20261212300000, which then sorts by position)
--   position  the place in the waiver order the claim was served from, AT THE RUN
--             (claims.outcome->>'position'): never the current waiver_order, which has moved since
--   user_id, symbol (bought), quantity, price; sell_symbol, sell_quantity, sell_price (NULL for cash)
-- status = 'won' ONLY: nothing about a pending, lost, failed or void claim reaches anyone, the
-- claimant included, so a gap in the places tells a reader nothing. Members only (is_member).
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
     and c.run_date = p_run_date
     and c.status = 'won'
     and public.is_member(p_league_id)
   order by 1 nulls last, 2 nulls last, c.id;
$$;

-- 7. Grants (CLAUDE.md: REVOKE FROM PUBLIC leaves Supabase's explicit per-role grants) -------------
-- CREATE OR REPLACE keeps an existing function's ACL; restated for every function this file touches.

revoke all on function public.claims_before_insert()                     from public, anon, authenticated, service_role;
revoke all on function public.claims_before_update()                     from public, anon, authenticated, service_role;
revoke all on function public.claims_close_order_gap()                   from public, anon, authenticated, service_role;
revoke all on function public.place_claim(uuid, text, text)              from public, anon, authenticated, service_role;
revoke all on function public.cancel_claim(uuid, text)                   from public, anon, authenticated, service_role;
revoke all on function public.set_claim_order(uuid, text[])              from public, anon, authenticated, service_role;
revoke all on function public.claims_run_state(uuid, date)               from public, anon, authenticated, service_role;
revoke all on function public.commit_claims_run(uuid, date, jsonb)       from public, anon, authenticated, service_role;
revoke all on function public.get_league_activity(uuid, timestamptz, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_claims_report(uuid, date)              from public, anon, authenticated, service_role;

grant execute on function public.place_claim(uuid, text, text)           to authenticated;
grant execute on function public.cancel_claim(uuid, text)                to authenticated;
grant execute on function public.set_claim_order(uuid, text[])           to authenticated;
grant execute on function public.get_league_activity(uuid, timestamptz, uuid, integer) to authenticated;
grant execute on function public.get_claims_report(uuid, date)           to authenticated;
grant execute on function public.claims_run_state(uuid, date)            to service_role;
grant execute on function public.commit_claims_run(uuid, date, jsonb)    to service_role;
