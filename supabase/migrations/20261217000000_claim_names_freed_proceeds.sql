-- Claims: a claim names the freed proceeds that pay for it, and a skipped pick's stake never pays
-- (Stocks tab plan docs/plans/2026-11-18-stocks-tab.md, part 3, point 13, the Planner 2026-12-01:
-- "In a per-slot league a claim is paid by the freed slot the manager picks"; "A draft pick that was
-- skipped is not money for a claim"). Giorgio's standing rule: "the user picks which freed slot funds
-- a buy". Builds on 20261212300000 + 20261212500000 (both applied). Every function it re-creates is
-- the latest applied body, copied, with the changes marked "20261217000000" and nothing else.
--
-- WHAT IT CHANGES
--   claims.proceeds_trade_id  the freed proceeds (a SELL in trades) the manager chose to pay for a claim
--                             with no sale, in a fixed_notional (per-slot) league. NULL = none chosen:
--                             the run takes the oldest open proceeds, exactly as before this file; every
--                             existing row keeps NULL. CHECK: set only on a claim paid from cash
--                             (funded_by = 'cash', no sell_symbol). NO foreign key, on purpose: ON DELETE
--                             SET NULL would turn "he chose X" into "the oldest" (CLAUDE.md, overloaded
--                             NULLs); a trade that vanishes makes the run void the claim instead.
--   _claims_open_proceeds(league, user) -> uuid[]   the user's OPEN sale proceeds in the league, oldest
--                             first: the SQL twin of _shared/draft-validation.ts fixedNotionalFunding's
--                             `open` (sales named by a buy's funded_by_trade_id are spent whatever the
--                             order; each NULL-funded buy, in (created_at, id) order with a NULL time
--                             first, takes the oldest still open). claim_freed_proceeds.pglite.test.ts
--                             runs the SAME ledgers through both and asserts the same sets. Private:
--                             SECURITY INVOKER, granted to no API role; only the definer functions below
--                             call it (place_claim always with the caller's own auth.uid()).
--   place_claim(league, symbol, sell_symbol, sold_trade_id)   + p_sold_trade_id uuid DEFAULT NULL (the
--                             live buy's `sold_trade_id`, which the app takes from record-trade's preview
--                             `sources[].trade_id`). DROP + CREATE (a new argument is a new overload, and
--                             two overloads with defaults make a 3-argument call ambiguous). With none
--                             given, the body is the old one. With one: 'invalid' unless the league is
--                             fixed_notional and no sell_symbol is given; 'proceeds_unavailable' unless it
--                             is one of the CALLER's open proceeds in that league (checked here, under the
--                             seat lock, never taken from the request). Two pending claims may name the
--                             same proceeds (as two may name one sale, point 10): the run decides.
--                             The reply's claim gains proceeds_trade_id.
--   claims_run_state          + proceeds_trade_id on each claim; + void_reasons, the void reasons THIS
--                             commit verifies (the run sends a void only with a reason listed there, so
--                             a new claims-run deployed before this push sends 'failed' instead of a void
--                             the old commit would refuse: see RELEASE ORDER).
--   commit_claims_run         three new void reasons, each VERIFIED here, never taken on the plan's word:
--                               proceeds_used       the claim's named proceeds are spent by the buy step of
--                                                   ANOTHER won claim of the same manager in this plan;
--                               proceeds_gone       the named proceeds are spent by no step of this plan
--                                                   and are not open after the steps (gone before the run);
--                               unfilled_slot_only  no sale and no proceeds named, a fixed_notional league,
--                                                   and the manager has no open proceeds after the steps
--                                                   (D3: a skipped pick's stake is never cash for a claim);
--                             and two guards on a WON claim with no sale in a fixed_notional league: its buy
--                             must be funded by a sale (funded_by NOT NULL: a plan paying it from an unfilled
--                             slot is bad_plan), and by exactly the named proceeds when it names some.
--
-- GRANTS (CLAUDE.md "Postgres function grants"): place_claim is DROPPED and created anew, so it is born
--   with Supabase's default grants; it is revoked BY NAME from public, anon, authenticated and
--   service_role and granted to authenticated only (the old 3-argument ACL exactly). claims_run_state and
--   commit_claims_run keep their ACLs (CREATE OR REPLACE), restated: service_role only.
--   _claims_open_proceeds: revoked from all four, granted to none. Verified by proacl in
--   supabase/tests/claim_freed_proceeds.pglite.test.ts and docs/security/2026-12-17-claim-freed-proceeds-checks.sql.
--
-- RELEASE ORDER: claims-run FIRST, then this push, both while the market is CLOSED (not a Friday
--   afternoon). A new claims-run against the old database reads no void_reasons, so it treats only
--   'sale_used' as a void and sends the other three as 'failed' (no notice either way): the old commit
--   accepts that, and no claim can name proceeds before this push. The other order has a sharp edge:
--   the old claims-run against this database pays a no-sale claim from an unfilled slot (now bad_plan)
--   and ignores named proceeds (bad_plan), so that league's whole run is refused every minute.
-- ROLL-FORWARD ONLY once a claim names proceeds.
-- The CLI splitter: no bare "atomic" outside quotes (record_trade_atomic is always quoted).
-- POST-PUSH CHECKS: docs/security/2026-12-17-claim-freed-proceeds-checks.sql (read-only).

-- 1. The chosen proceeds on the claim, and the open-proceeds rule in SQL ---------------------------

alter table public.claims add column proceeds_trade_id uuid;
comment on column public.claims.proceeds_trade_id is
  'The freed sale proceeds (a SELL in trades) the manager chose to pay for this claim, in a per-slot (fixed_notional) league. NULL = none chosen: the run takes the oldest open proceeds. Checked at placement to be the caller''s own and open; at the run, gone proceeds make the claim void (never another slot). No foreign key on purpose: a vanished trade voids the claim, it never turns into "the oldest".';
alter table public.claims
  add constraint claims_proceeds_shape
  check (proceeds_trade_id is null or (funded_by = 'cash' and sell_symbol is null));

-- The SQL twin of fixedNotionalFunding's `open` (_shared/draft-validation.ts), oldest first. The TS walk
-- sorts the user's trades by created_at with a missing time read as 0 (the epoch) and the read order
-- (created_at, id) breaking ties; a sale named by ANY of the user's buys is spent whatever the order;
-- each buy with funded_by_trade_id NULL takes the oldest open proceeds at its moment (else an unfilled
-- slot, which is not proceeds). Any change to the TS rule must change this too:
-- claim_freed_proceeds.pglite.test.ts runs the same ledgers through both.
create or replace function public._claims_open_proceeds(p_league_id uuid, p_user_id text)
returns uuid[]
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_open uuid[] := '{}';
  r      record;
begin
  for r in
    select t.id, t.action, t.funded_by_trade_id
      from public.trades t
     where t.league_id = p_league_id and t.user_id::text = p_user_id
     order by coalesce(t.created_at, 'epoch'::timestamptz), t.id
  loop
    if r.action = 'sell' then
      if not exists (select 1 from public.trades b
                      where b.league_id = p_league_id and b.user_id::text = p_user_id
                        and b.action = 'buy' and b.funded_by_trade_id = r.id) then
        v_open := v_open || r.id;
      end if;
    elsif r.action = 'buy' and r.funded_by_trade_id is null and cardinality(v_open) > 0 then
      v_open := v_open[2:];
    end if;
  end loop;
  return v_open;
end;
$$;

-- 2. place_claim: 20261212300000's body, copied, with the changes marked 20261217000000. ---------------

-- Reasons: 20261212300000's, plus proceeds_unavailable (the named proceeds are not the caller's own
-- open proceeds in this league). 'invalid' also covers a named proceeds with a sell symbol, or in a
-- league that is not per-slot (fixed_notional).
drop function public.place_claim(uuid, text, text);

create or replace function public.place_claim(
  p_league_id   uuid,
  p_symbol      text,
  p_sell_symbol text default null,
  -- 20261217000000: the freed proceeds that pay (a SELL's trade id, record-trade preview sources[].trade_id).
  p_sold_trade_id uuid default null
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
  -- 20261217000000: a claim that sells a stock is paid by that sale; it names no other proceeds.
  if p_sold_trade_id is not null and v_sell is not null then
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

  select l.draft_status, l.season_status, l.allow_undraftable, l.stake_mode into v_league
    from public.leagues l where l.id = p_league_id;
  if v_league.draft_status is distinct from 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'draft_not_completed');
  end if;
  -- 20261217000000: only a per-slot league pays a buy from a freed slot's proceeds.
  if p_sold_trade_id is not null and v_league.stake_mode is distinct from 'fixed_notional' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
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
  -- 20261217000000: the named proceeds are one of the CALLER's own (v_me, never a parameter) OPEN
  -- proceeds in this league, by the database's own reading of the ledger (_claims_open_proceeds, the
  -- twin of the run's rule). Someone else's, a spent one, a buy, another league's: all the same refusal.
  if p_sold_trade_id is not null
     and not (p_sold_trade_id = any (public._claims_open_proceeds(p_league_id, v_me))) then
    return jsonb_build_object('ok', false, 'reason', 'proceeds_unavailable');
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
    insert into public.claims (league_id, user_id, symbol, sell_symbol, funded_by, run_date, proceeds_trade_id)
    values (p_league_id, v_me, v_sym, v_sell, case when v_sell is null then 'cash' else 'sale' end, v_run_date,
            p_sold_trade_id)  -- 20261217000000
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
                                'placed_at', v_claim.placed_at,
                                'proceeds_trade_id', v_claim.proceeds_trade_id),  -- 20261217000000
    'pending', v_count);
end;
$$;

-- 3. claims_run_state: 20261212300000's body plus proceeds_trade_id on each claim and void_reasons. --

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
               'claim_order', c.claim_order,
               'proceeds_trade_id', c.proceeds_trade_id)  -- 20261217000000
             order by c.placed_at, c.id)
        from public.claims c
       where c.league_id = p_league_id and c.status = 'pending' and c.run_date <= p_run_date), '[]'::jsonb),
    'order', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position)
        from public.waiver_order w where w.league_id = p_league_id), '[]'::jsonb),
    -- 20261217000000: the void reasons commit_claims_run verifies. The run sends a void only with one of
    -- these; any other void it would have sent goes as 'failed' with the same reason.
    'void_reasons', jsonb_build_array('sale_used', 'proceeds_used', 'proceeds_gone', 'unfilled_slot_only'));
end;
$$;

-- 4. commit_claims_run: 20261212500000's body, copied, with the changes marked 20261217000000. ------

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
  v_stake     text;   -- 20261217000000
  v_buy_fund  text;   -- 20261217000000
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

  -- 20261212500000: lock EVERY pending claim of the league, by id, before any other row lock. The
  -- shared lock order is "the pending claims by id" (cancel_claim, set_claim_order and the insert
  -- trigger lock all of one manager's pending claims that way), and the gap trigger below updates
  -- every remaining pending claim of a winning manager, not only the due ones. Locking only the due
  -- set (run_date <= p_run_date) let a claim placed for the NEXT session (after the close, while a
  -- late commit was still running) sort between them: a reorder held it and waited on a due claim,
  -- the commit held that claim and its gap trigger waited on it (Copilot 4744525134 on #637). The
  -- commit still never takes the seat lock; the due-set CAS below is unchanged.
  perform 1 from public.claims c
   where c.league_id = p_league_id and c.status = 'pending'
   order by c.id
     for update;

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
  -- 20261217000000: the league's stake mode, for the per-slot guards below.
  select l.stake_mode into v_stake from public.leagues l where l.id = p_league_id;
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
      -- 20261217000000: in a per-slot league a claim with no sale is paid by freed proceeds, never by a
      -- skipped pick's stake (D3: an unfilled slot is never cash): its buy names a sale. And when the
      -- claim names proceeds, the buy is paid by exactly those, never by another slot's sum.
      if v_stake = 'fixed_notional' and v_claim.funded_by = 'cash' then
        select e ->> 'funded_by' into v_buy_fund from jsonb_array_elements(v_steps) e
         where e ->> 'claim_id' = v_claim.id::text and e ->> 'action' = 'buy';
        if v_buy_fund is null
           or (v_claim.proceeds_trade_id is not null and v_buy_fund is distinct from v_claim.proceeds_trade_id::text) then
          return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'won_funding', 'claim_id', v_claim.id);
        end if;
      end if;
    elsif v_n <> 0 then
      return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'steps_for_unwon', 'claim_id', v_claim.id);
    elsif (v_out ->> 'status') = 'void' and (v_out ->> 'reason') = 'sale_used' and (
            -- 20261212500000: a void carries the one reason a void has (Copilot 4744525202 on #637).
            -- (20261217000000: one of the four reasons below; the other three are checked after them.)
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
    elsif (v_out ->> 'status') = 'void' and (v_out ->> 'reason') = 'proceeds_used' and (
            -- 20261217000000: the claim's named proceeds are paid out by the BUY of another claim of the
            -- same manager that is WON in this plan, earlier in his own order (served before it).
            v_claim.proceeds_trade_id is null
            or not exists (select 1 from jsonb_array_elements(v_outcomes) o2
                             join public.claims c2 on c2.id = (o2 ->> 'claim_id')::uuid
                             join lateral jsonb_array_elements(v_steps) e2 on e2 ->> 'claim_id' = c2.id::text
                            where o2 ->> 'status' = 'won' and c2.id <> v_claim.id
                              and c2.user_id = v_claim.user_id and c2.claim_order < v_claim.claim_order
                              and e2 ->> 'action' = 'buy'
                              and e2 ->> 'funded_by' = v_claim.proceeds_trade_id::text)) then
      return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'void', 'claim_id', v_claim.id);
    elsif (v_out ->> 'status') = 'void' and (v_out ->> 'reason') = 'proceeds_gone' and (
            -- 20261217000000: gone BEFORE the run: no step of this plan pays with them (and, after the
            -- steps, they are not open: checked below).
            v_claim.proceeds_trade_id is null
            or exists (select 1 from jsonb_array_elements(v_steps) e2
                        where e2 ->> 'funded_by' = v_claim.proceeds_trade_id::text)) then
      return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'void', 'claim_id', v_claim.id);
    elsif (v_out ->> 'status') = 'void' and (v_out ->> 'reason') = 'unfilled_slot_only' and (
            -- 20261217000000: no sale and no proceeds named, in a per-slot league (and, after the steps,
            -- the manager has no open proceeds: checked below).
            v_stake is distinct from 'fixed_notional'
            or v_claim.funded_by is distinct from 'cash'
            or v_claim.proceeds_trade_id is not null) then
      return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'void', 'claim_id', v_claim.id);
    elsif (v_out ->> 'status') = 'void'
          and (v_out ->> 'reason') not in ('sale_used', 'proceeds_used', 'proceeds_gone', 'unfilled_slot_only') then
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

    -- 20261217000000: the two voids that rest on the ledger, read AFTER the steps. During a run a
    -- manager's open proceeds only shrink (every sale a claim makes is paid out by that claim's own
    -- buy), so proceeds open now were open when the claim was judged: such a void is refused.
    --   proceeds_gone       the named proceeds are not open now;
    --   unfilled_slot_only  the manager has no open proceeds now.
    if exists (select 1 from jsonb_array_elements(v_outcomes) o
                 join public.claims c on c.id = (o ->> 'claim_id')::uuid
                where o ->> 'status' = 'void'
                  and ((o ->> 'reason') = 'proceeds_gone'
                         and c.proceeds_trade_id = any (public._claims_open_proceeds(p_league_id, c.user_id))
                       or (o ->> 'reason') = 'unfilled_slot_only'
                         and cardinality(public._claims_open_proceeds(p_league_id, c.user_id)) > 0)) then
      raise exception 'void not backed' using errcode = 'P0C01',
        detail = jsonb_build_object('reason', 'bad_plan', 'detail', 'void_ledger')::text;
    end if;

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

-- 5. Grants (CLAUDE.md: REVOKE FROM PUBLIC leaves Supabase's explicit per-role grants) -------------
-- place_claim is new (DROP + CREATE): born with the default grants, so every role is revoked by name.
-- CREATE OR REPLACE keeps the other two functions' ACLs; restated.

revoke all on function public._claims_open_proceeds(uuid, text)               from public, anon, authenticated, service_role;
revoke all on function public.place_claim(uuid, text, text, uuid)             from public, anon, authenticated, service_role;
revoke all on function public.claims_run_state(uuid, date)                    from public, anon, authenticated, service_role;
revoke all on function public.commit_claims_run(uuid, date, jsonb)            from public, anon, authenticated, service_role;

grant execute on function public.place_claim(uuid, text, text, uuid)          to authenticated;
grant execute on function public.claims_run_state(uuid, date)                 to service_role;
grant execute on function public.commit_claims_run(uuid, date, jsonb)         to service_role;

