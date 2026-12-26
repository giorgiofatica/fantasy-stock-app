-- Claims wait for a price: the database part (pull request 1).
-- Plan: docs/plans/2026-12-18-claims-wait-at-regular-open-plan.md, revision 10, sections 3, 4 and 6.
--
-- WHY. Ruled 2026-12-18: a claim whose stock has no price at the open keeps waiting and fills the minute
--   a price appears; with no price all day it is carried to the next open. Today it ends no_price.
--
-- INERT until claims-run sends a 'wait' outcome, which the one in prod never does. A plan with no `pass`
--   key is the open pass and gets today's reply; claims_hold_active is not touched.
--   The one thing that shows: every fill now records detail.fill and detail.waited_since.
--
-- WHAT IT DOES (each re-created body is its newest one, byte for byte, plus parts marked 20270103000000)
--   claims              stage, waiting_since, wait_reason. authenticated's SELECT becomes per column: every
--                       column but wait_reason
--   claims_runs         claims_waiting and the wait passes' record (wait_*)
--   repair_log          two new kinds: claims_carried_no_price, claims_wait_stale
--   claims_before_update (20261212300000)  a claim that ends stops waiting
--   commit_claims_run    (20261225000000)  the 'wait' outcome, and the wait pass
--   claims_run_day       (20261219000000)  + waiting, schedule, regular_open_at, regular_close_at
--   claims_run_state     (20261224000000)  + stage, waiting_since, wait_reason per claim; + wait_detail
--   _claims_move_league  (20261224000000)  a carried claim is queued again, and the carry is logged
--   _claims_wait_stale_leagues (new), claims_run_check (20261224000000)  the stale arm
--   claims_trade_hold    (new)  what record-trade will ask instead of claims_hold_active
--
-- THE PLAN'S NEW KEYS (commit_claims_run's p_plan)
--   pass         'open' | 'wait'; absent = 'open'
--   outcomes[]   status 'wait' with why: 'price' | 'claim_ahead' | 'own_claim'
--   bad_pass     boolean, required in a wait pass: a read a waiting claim needs failed, or one of its
--                stocks went 5 minutes unread
--   wait_detail  object, required in a wait pass: no_price, fetch_failed, not_read
--   A wait pass can also answer window_closed (nothing written).
--
-- LOCKS: unchanged, in the same order (commit_claims_run_lock_order.test.ts).
--
-- HUMAN ACTIONS (Giorgio), after merge:
--   1. `supabase db push` from the deploy checkout. `--dry-run` first: exactly 20270103000000 and
--      20270103000001.
--      WHEN: the market closed under the regular schedule, Tuesday to Thursday, after 1:00 PM PT and
--      before 5:00 PM PT. Never near an open, the claims run, or the Friday close and Saturday heal.
--      A push stopped by a deadlock (40P01) with the every-minute jobs has changed nothing: run it again.
--   2. docs/security/2027-01-03-claims-wait-checks.sql. Then re-capture docs/architecture/db-snapshot.json.
--   No function deploy, secret or vault change.

-- ---- 1. columns -------------------------------------------------------------------------------------

alter table public.claims
  add column stage         text not null default 'queued',
  add column waiting_since timestamptz,
  add column wait_reason   text,
  add constraint claims_stage_check check (stage in ('queued', 'waiting')),
  add constraint claims_wait_reason_check check (wait_reason in ('price', 'claim_ahead', 'own_claim')),
  add constraint claims_waiting_is_pending check (stage <> 'waiting' or status = 'pending'),
  add constraint claims_waiting_shape check ((stage = 'waiting') = (wait_reason is not null)
                                         and (stage = 'waiting') = (waiting_since is not null));
comment on column public.claims.stage is
  'queued, or waiting: its day''s open pass ran and it is tried again every minute. Read this, never a null, to tell the two apart.';
comment on column public.claims.wait_reason is
  'price: one of its two stocks has no price. claim_ahead: a manager ahead claimed the same stock and waits for a price. '
  'own_claim: an earlier claim of the same manager waits and needs what this one would take. Only price blocks a live buy.';

-- Claims are blind: 'claim_ahead' would tell a manager that someone ahead claimed the same stock. So
-- authenticated reads this table BY COLUMN, every column but wait_reason; `select *` is refused. A column
-- added later is unreadable until it is granted here by name.
revoke select on table public.claims from public, anon, authenticated;
grant select (id, league_id, user_id, symbol, sell_symbol, funded_by, run_date, status, pending_slot, reason,
              outcome, placed_at, resolved_at, buy_trade_id, sell_trade_id, claim_order, stage, waiting_since)
  on table public.claims to authenticated;

alter table public.claims_runs
  add column claims_waiting   integer     not null default 0,
  add column wait_checked_at  timestamptz,
  add column wait_passes      integer     not null default 0,
  add column wait_bad_passes  integer     not null default 0,
  add column wait_bad_since   timestamptz,
  add column wait_longest_gap interval    not null default '0',
  add column wait_longest_bad interval    not null default '0',
  add column wait_detail      jsonb       not null default '{}'::jsonb;
comment on table public.claims_runs is
  'One row per (league, trading day) whose open pass COMMITTED, written only inside commit_claims_run in the same transaction as the trades and outcomes. Lifts the hold (claims_hold_active). Claims can still be waiting: claims.stage is the truth, the counts here are a report. Service only.';
comment on column public.claims_runs.wait_checked_at is
  'The last pass over this league''s waiting claims (the open pass, if any claim waited after it).';
comment on column public.claims_runs.wait_bad_since is
  'Start of the present unbroken run of bad passes; null after a clean one.';

alter table public.repair_log drop constraint repair_log_kind_check;
alter table public.repair_log add constraint repair_log_kind_check
  check (kind in ('claims_moved', 'claims_run_late', 'claims_move_failed', 'claims_carried_no_price', 'claims_wait_stale'));

-- ---- 2. a claim that ends stops waiting (20261212300000) ----------------------------------------------

create or replace function public.claims_before_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status <> 'pending' then
    new.claim_order := null;
    new.stage := 'queued';         -- 20270103000000
    new.waiting_since := null;
    new.wait_reason := null;
  end if;
  return new;
end;
$$;

-- ---- 3. the commit (20261225000000) -------------------------------------------------------------------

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
  -- 20270103000000
  v_pass    text := coalesce(p_plan ->> 'pass', 'open');
  v_run     public.claims_runs%rowtype;
  v_fill    text;
  v_waiting int := 0;
begin
  if p_league_id is null or p_run_date is null or p_plan is null or jsonb_typeof(p_plan) <> 'object'
     or jsonb_typeof(v_steps) <> 'array' or jsonb_typeof(v_outcomes) <> 'array'
     or jsonb_typeof(p_plan -> 'claim_ids') is distinct from 'array'
     or jsonb_typeof(p_plan -> 'order') is distinct from 'array'
     or jsonb_typeof(p_plan -> 'claim_orders') is distinct from 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'shape');
  end if;
  -- 20270103000000: no `pass` key is the open pass (the claims-run from before this file). A wait pass
  -- must say whether its reads were bad: a missing answer is refused, never read as clean.
  if v_pass not in ('open', 'wait')
     or jsonb_typeof(coalesce(p_plan -> 'wait_detail', '{}'::jsonb)) <> 'object'
     or v_pass = 'wait' and (jsonb_typeof(p_plan -> 'bad_pass') is distinct from 'boolean' or not p_plan ? 'wait_detail') then
    return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'pass');
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'commit_claims_run requires READ COMMITTED, got %', current_setting('transaction_isolation');
  end if;

  -- 20261225000000: the league row FIRST, before any other lock. scrub_deleted_manager (then the
  -- pending claims) and finalize_league_draft (then 'waiver-order:') lock the league FOR UPDATE and
  -- then want what this commit holds; every write below takes this key share through its foreign key.
  perform 1 from public.leagues l where l.id = p_league_id for key share;

  -- Locks, always in this order: the run, the order, then (inside record_trade_atomic) the trades.
  perform pg_advisory_xact_lock(hashtextextended('claims-run:' || p_league_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('waiver-order:' || p_league_id::text, 0));

  -- 20270103000000: the open pass writes the row, a wait pass needs it.
  select * into v_run from public.claims_runs r where r.league_id = p_league_id and r.run_date = p_run_date;
  if v_pass = 'open' and v_run.league_id is not null then
    return jsonb_build_object('ok', false, 'reason', 'already_ran');
  end if;
  if v_pass = 'wait' and v_run.league_id is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_plan', 'detail', 'no_run');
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

  -- 20270103000000: a wait pass fills only inside its own day's window. clock_timestamp(), not now():
  -- now() is when this transaction began, which can be before the close while the locks came after it.
  if v_pass = 'wait' and not exists (
       select 1 from public.trading_window_status(clock_timestamp()) s
        where s.status = 'open' and s.trading_day = p_run_date) then
    return jsonb_build_object('ok', false, 'reason', 'window_closed');
  end if;

  -- 20270103000000: 'open' = filled at the opening, 'late' = at a later minute's price (the push says
  -- "at the open" from it). Decided here, never by the plan. Unreadable schedule or opening: 'late'.
  select case
           when v_pass = 'wait' or f.schedule is null or b.opens_at is null then 'late'
           when f.schedule = 'regular' then 'open'   -- the open pass fills at the opening price, however late it runs
           when now() < b.opens_at + interval '10 minutes' then 'open'
           else 'late'
         end
    into v_fill
    from public.trading_window_bounds(p_run_date) b
    left join public.trading_schedule_in_force f on f.id = true;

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
                    or (o ->> 'status') is null or (o ->> 'status') not in ('won', 'lost', 'failed', 'void', 'wait')
                    or nullif(o ->> 'reason', '') is null and (o ->> 'status') not in ('won', 'wait')
                    -- 20270103000000: a claim that waits says why.
                    or (o ->> 'status') = 'wait' and coalesce(o ->> 'why', '') not in ('price', 'claim_ahead', 'own_claim')) then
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
            -- 20261212500000: a void carries the one reason a void has (Copilot 4744525202 on #637).
            (v_out ->> 'reason') is distinct from 'sale_used'
            or v_claim.sell_symbol is null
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
      -- 20270103000000: a claim that waits stays pending; waiting_since keeps its first moment, and the
      -- reason is this pass's.
      if v_status = 'wait' then
        update public.claims c
           set stage = 'waiting', waiting_since = coalesce(c.waiting_since, now()), wait_reason = v_out ->> 'why'
         where c.id = v_claim.id and c.status = 'pending';
        v_waiting := v_waiting + 1;
        continue;
      end if;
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
          'sell_price', v_sell_row.price, 'sell_quantity', v_sell_row.quantity,
          'fill', v_fill, 'waited_since', v_claim.waiting_since));   -- 20270103000000
        v_won := v_won + 1;
        -- 20261212300000: the claim's own record also keeps WHEN it was served in this run (1, 2, ...),
        -- the Claims report's order. Only on the claims row: the claim_won notice keeps its keys.
        v_claim_detail := coalesce(v_out -> 'detail', '{}'::jsonb) || jsonb_build_object(
          'served', coalesce(v_run.claims_won, 0) + v_won);   -- 20270103000000: a wait pass goes on counting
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

    -- 20270103000000
    if v_pass = 'open' then
      insert into public.claims_runs (league_id, run_date, claims_won, claims_lost, claims_failed, claims_missed, claims_void,
                                      claims_waiting, wait_checked_at, wait_detail)
      values (p_league_id, p_run_date, v_won, v_lost, v_failed, v_missed, v_void,
              v_waiting, case when v_waiting > 0 then now() end, coalesce(p_plan -> 'wait_detail', '{}'::jsonb));
    else
      -- greatest() skips a null: no bad run open adds nothing.
      update public.claims_runs r
         set claims_won       = r.claims_won + v_won,
             claims_lost      = r.claims_lost + v_lost,
             claims_failed    = r.claims_failed + v_failed,
             claims_missed    = r.claims_missed + v_missed,
             claims_void      = r.claims_void + v_void,
             claims_waiting   = v_waiting,
             wait_passes      = r.wait_passes + 1,
             wait_longest_gap = greatest(r.wait_longest_gap, now() - coalesce(r.wait_checked_at, r.finished_at)),
             wait_checked_at  = greatest(r.wait_checked_at, now()),
             wait_bad_passes  = r.wait_bad_passes + (p_plan ->> 'bad_pass')::boolean::int,
             wait_longest_bad = greatest(r.wait_longest_bad, now() - r.wait_bad_since),
             wait_bad_since   = case when (p_plan ->> 'bad_pass')::boolean then coalesce(r.wait_bad_since, now()) end,
             wait_detail      = p_plan -> 'wait_detail'
       where r.league_id = p_league_id and r.run_date = p_run_date;
    end if;
  exception when sqlstate 'P0C01' then
    get stacked diagnostics v_detail = pg_exception_detail;
    return jsonb_build_object('ok', false) || v_detail::jsonb;
  end;

  return jsonb_build_object('ok', true, 'won', v_won, 'lost', v_lost, 'failed', v_failed, 'missed', v_missed,
                            'void', v_void);
end;
$$;

-- ---- 4. what is due, and what waits (20261219000000) --------------------------------------------------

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
  v_waiting jsonb;   -- 20270103000000
  v_reg     record;
begin
  -- 20261219000000: the day is the open window's TRADING DAY (trading_day), not the Eastern date of
  -- the instant it opened. Under `regular` they are the same date.
  select s.status, s.session_open_at, s.trading_day, s.schedule into v_mkt from public.trading_window_status(now()) s;
  if v_mkt.status is distinct from 'open' or v_mkt.session_open_at is null or v_mkt.trading_day is null then
    return jsonb_build_object('open', false, 'session_date', null, 'session_open_at', null, 'due', '[]'::jsonb,
                              'waiting', '[]'::jsonb, 'schedule', v_mkt.schedule,
                              'regular_open_at', null, 'regular_close_at', null);
  end if;
  v_date := v_mkt.trading_day;
  select coalesce(jsonb_agg(x.league_id order by x.league_id), '[]'::jsonb) into v_due
    from (select distinct c.league_id from public.claims c
           where c.status = 'pending' and c.run_date <= v_date
             and not exists (select 1 from public.claims_runs r where r.league_id = c.league_id and r.run_date = v_date)) x;
  -- 20270103000000: leagues whose open pass is done and that still have a pending claim due, whatever its
  -- stage (a claim whose placing raced the open pass is processed, not stranded).
  select coalesce(jsonb_agg(x.league_id order by x.league_id), '[]'::jsonb) into v_waiting
    from (select distinct c.league_id from public.claims c
           where c.status = 'pending' and c.run_date <= v_date
             and exists (select 1 from public.claims_runs r where r.league_id = c.league_id and r.run_date = v_date)) x;
  -- The day's regular session, whatever schedule is in force; both null when the day has no calendar row.
  select (mc.session_date + mc.open_et)  at time zone 'America/New_York' as opens_at,
         (mc.session_date + mc.close_et) at time zone 'America/New_York' as closes_at
    into v_reg from public.market_calendar mc where mc.session_date = v_date;
  return jsonb_build_object('open', true, 'session_date', v_date, 'session_open_at', v_mkt.session_open_at, 'due', v_due,
                            'waiting', v_waiting, 'schedule', v_mkt.schedule,
                            'regular_open_at', v_reg.opens_at, 'regular_close_at', v_reg.closes_at);
end;
$$;

-- ---- 5. the run's read (20261224000000) ---------------------------------------------------------------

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
  -- 20261224000000: the move for this league FIRST, so the run is never handed a claim of an earlier
  -- day (it would fail it as missed_run). Its locks (claims-run, then the claims) come before
  -- _waiver_order_fill's waiver-order lock, the order commit_claims_run takes them in.
  perform public.claims_move_unrun_league(p_league_id, now());
  perform public._waiver_order_fill(p_league_id);
  return jsonb_build_object(
    'already_ran', exists (select 1 from public.claims_runs r where r.league_id = p_league_id and r.run_date = p_run_date),
    -- 20270103000000: what the last pass could not read, so the next asks for it first.
    'wait_detail', coalesce((select r.wait_detail from public.claims_runs r
                              where r.league_id = p_league_id and r.run_date = p_run_date), '{}'::jsonb),
    'claims', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'user_id', c.user_id, 'symbol', c.symbol, 'sell_symbol', c.sell_symbol,
               'funded_by', c.funded_by, 'run_date', c.run_date, 'placed_at', c.placed_at,
               'claim_order', c.claim_order,
               'stage', c.stage, 'waiting_since', c.waiting_since, 'wait_reason', c.wait_reason)   -- 20270103000000
             order by c.placed_at, c.id)
        from public.claims c
       where c.league_id = p_league_id and c.status = 'pending' and c.run_date <= p_run_date), '[]'::jsonb),
    'order', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position)
        from public.waiver_order w where w.league_id = p_league_id), '[]'::jsonb));
end;
$$;

-- ---- 6. the carry (20261224000000) --------------------------------------------------------------------

create or replace function public._claims_move_league(
  p_league_id        uuid,
  p_status           text,
  p_trading_day      date,
  p_next_trading_day date,
  p_day_after        date,
  p_at               timestamptz
)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_before date;
  v_to     date;
  v_ran    boolean;
  v_n      integer;
begin
  if p_league_id is null then
    return 0;
  end if;
  -- Nothing can move unless a pending claim sits before the cut that holds for every league.
  select r.move_before into v_before
    from public._claims_move_rule(p_status, p_trading_day, p_next_trading_day, p_day_after, false) r;
  if v_before is null or not exists (
       select 1 from public.claims c
        where c.league_id = p_league_id and c.status = 'pending' and c.run_date < v_before) then
    return 0;
  end if;

  -- The commit's locks, in the commit's order: the run first, then every pending claim by id.
  perform pg_advisory_xact_lock(hashtextextended('claims-run:' || p_league_id::text, 0));
  -- The league row BEFORE the claims (PR #705 review): repair_log's foreign key takes a key-share lock
  -- on this league when the move is logged, and scrub_deleted_manager / take_over_team lock the league
  -- row first and the claims after. Taking the league here, before any claim, gives every writer the
  -- same order (league, then claims), so neither can hold one while waiting on the other.
  perform 1 from public.leagues l where l.id = p_league_id for key share;
  perform 1 from public.claims c
   where c.league_id = p_league_id and c.status = 'pending'
   order by c.id
     for update;

  -- Decided under the locks: a commit that held them has committed, and its claims_runs row is seen.
  v_ran := p_status = 'open' and exists (
    select 1 from public.claims_runs r where r.league_id = p_league_id and r.run_date = p_trading_day);
  select r.move_before, r.move_to into v_before, v_to
    from public._claims_move_rule(p_status, p_trading_day, p_next_trading_day, p_day_after, v_ran) r;
  if v_before is null or v_to is null then
    return 0;
  end if;

  with src as (
    select c.id, c.run_date,
           c.symbol, c.sell_symbol, c.stage, c.waiting_since, c.wait_reason   -- 20270103000000
      from public.claims c
     where c.league_id = p_league_id and c.status = 'pending' and c.run_date < v_before
     order by c.id
       for update
  ), moved as (
    update public.claims c
       set run_date = v_to,
           stage = 'queued', waiting_since = null, wait_reason = null   -- 20270103000000: an ordinary claim again
      from src
     where c.id = src.id and c.status = 'pending'
    returning c.id
  ), logged as (
    insert into public.repair_log (kind, league_id, trading_day, happened_at, worked, detail)
    select 'claims_moved', p_league_id, s.run_date, p_at, true,
           jsonb_build_object('to', v_to, 'claims', count(*))
      from src s
     group by s.run_date
    on conflict (kind, league_id, trading_day) do nothing
    returning 1
  ), carried as (
    -- 20270103000000: claims that waited all day. worked = false only when, for more than 5 minutes at a
    -- stretch, no pass ran or every pass was bad, each counted up to the day's close. No row for the day
    -- says nothing, so it is false too.
    insert into public.repair_log (kind, league_id, trading_day, happened_at, worked, detail)
    select 'claims_carried_no_price', p_league_id, w.run_date, p_at,
           r.league_id is not null
             and greatest(r.wait_longest_gap, w.closed_at - coalesce(r.wait_checked_at, r.finished_at)) <= interval '5 minutes'
             and greatest(r.wait_longest_bad, w.closed_at - r.wait_bad_since) <= interval '5 minutes',
           jsonb_build_object(
             'to', v_to, 'claims', w.claims, 'waiting', w.waiting,
             'longest_gap', greatest(r.wait_longest_gap, w.closed_at - coalesce(r.wait_checked_at, r.finished_at)),
             'longest_bad', greatest(r.wait_longest_bad, w.closed_at - r.wait_bad_since),
             'run', to_jsonb(r) - 'league_id' - 'run_date')
      from (select s.run_date, count(*) as claims,
                   jsonb_agg(jsonb_build_object('claim_id', s.id, 'symbol', s.symbol, 'sell_symbol', s.sell_symbol,
                                                'wait_reason', s.wait_reason, 'waiting_since', s.waiting_since) order by s.id) as waiting,
                   coalesce((select b.closes_at from public.trading_window_bounds(s.run_date) b), p_at) as closed_at
              from src s
             where s.stage = 'waiting'
             group by s.run_date) w
      left join public.claims_runs r on r.league_id = p_league_id and r.run_date = w.run_date
    on conflict (kind, league_id, trading_day) do nothing
    returning 1
  ), late as (
    update public.repair_log g
       set worked = false
     where g.kind = 'claims_run_late' and g.league_id = p_league_id and g.worked is null
       and g.trading_day < v_to
       and exists (select 1 from src)
       and not exists (select 1 from public.claims_runs r
                        where r.league_id = g.league_id and r.run_date = g.trading_day)
    returning 1
  )
  select count(*)::integer into v_n from moved;
  return v_n;
end;
$$;

-- ---- 7. nobody is checking, or the reads stay bad (20261224000000) -------------------------------------

-- Leagues with claims waiting whose last pass, or whose run of bad passes, is 5 minutes old or more.
create or replace function public._claims_wait_stale_leagues(p_now timestamptz default now())
returns table (league_id uuid, trading_day date, cause text, checked_at timestamptz)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select r.league_id, s.trading_day,
         case when p_now >= x.checked_at + interval '5 minutes' then 'no_pass' else 'reads_bad' end,
         x.checked_at
    from public.trading_window_status(p_now) s
    join public.claims_runs r on r.run_date = s.trading_day
    cross join lateral (select coalesce(r.wait_checked_at, r.finished_at) as checked_at) x
   where s.status = 'open'
     and (p_now >= x.checked_at + interval '5 minutes' or p_now >= r.wait_bad_since + interval '5 minutes')
     and exists (select 1 from public.claims c
                  where c.league_id = r.league_id and c.status = 'pending' and c.stage = 'waiting'
                    and c.run_date <= s.trading_day)
$$;

create or replace function public.claims_run_check(p_now timestamptz default now())
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer;
  v_stale integer;   -- 20270103000000
  v_day   date;
begin
  perform public._claims_repair_settle();
  insert into public.repair_log (kind, league_id, trading_day, happened_at, detail)
  select 'claims_run_late', l.league_id, l.trading_day, p_now, '{}'::jsonb
    from public._claims_run_late_leagues(p_now) l
   order by l.league_id
  on conflict (kind, league_id, trading_day) do nothing;
  -- The rows due a post: unsettled, STILL late now for that same day (the join), and due by the rule.
  update public.repair_log g
     set detail = g.detail || jsonb_build_object(
                    'last_post_at', p_now,
                    'posts', coalesce((g.detail ->> 'posts')::integer, 0) + 1)
    from public._claims_run_late_leagues(p_now) l
   where g.kind = 'claims_run_late' and g.worked is null
     and g.league_id = l.league_id and g.trading_day = l.trading_day
     and public._claims_post_due((g.detail ->> 'last_post_at')::timestamptz, p_now);
  get diagnostics v_n = row_count;

  -- 20270103000000: the stale arm. First the open stalls that are over:
  --   its day's window is not open now       false: nothing more can be tried that day
  --   a clean pass has run since it was logged (checked_at moved)   true
  --   no claim of the league waits any more  false, unless that clean pass ran
  -- checked_at is compared as fixed-width UTC text, never cast: a malformed one cannot raise in here, which
  -- would take the late arm down too.
  select s.trading_day into v_day from public.trading_window_status(p_now) s where s.status = 'open';
  update public.repair_log g
     set worked = x.today and x.clean_pass
    from (select o.id,
                 o.trading_day is not distinct from v_day as today,
                 coalesce(r.wait_bad_since is null
                   and to_char(coalesce(r.wait_checked_at, r.finished_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                       > (o.detail ->> 'checked_at') collate "C", false) as clean_pass,
                 exists (select 1 from public.claims c
                          where c.league_id = o.league_id and c.status = 'pending' and c.stage = 'waiting'
                            and c.run_date <= o.trading_day) as waits
            from public.repair_log o
            left join public.claims_runs r on r.league_id = o.league_id and r.run_date = o.trading_day
           where o.kind = 'claims_wait_stale' and o.worked is null) x
   where g.id = x.id and (not x.today or x.clean_pass or not x.waits);
  -- One row per league and day: a second stall reopens it and is counted.
  insert into public.repair_log as g (kind, league_id, trading_day, happened_at, detail)
  select 'claims_wait_stale', l.league_id, l.trading_day, p_now,
         jsonb_build_object('cause', l.cause, 'stalls', 1,
                            'checked_at', to_char(l.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
    from public._claims_wait_stale_leagues(p_now) l
   order by l.league_id
  on conflict (kind, league_id, trading_day) do update
     set worked = null,
         detail = g.detail || excluded.detail
                    || jsonb_build_object('stalls', coalesce((g.detail ->> 'stalls')::integer, 0) + 1)
   where g.worked is not null;
  update public.repair_log g
     set detail = g.detail || jsonb_build_object(
                    'cause', l.cause,
                    'last_post_at', p_now,
                    'posts', coalesce((g.detail ->> 'posts')::integer, 0) + 1)
    from public._claims_wait_stale_leagues(p_now) l
   where g.kind = 'claims_wait_stale' and g.worked is null
     and g.league_id = l.league_id and g.trading_day = l.trading_day
     and public._claims_post_due((g.detail ->> 'last_post_at')::timestamptz, p_now);
  get diagnostics v_stale = row_count;
  return v_n + v_stale;
end;
$$;

-- ---- 8. what record-trade will ask before a live trade -----------------------------------------------

-- claims_trade_hold(league, user, buy symbol, sell symbol) -> {hold, waiting}. Either symbol may be null.
--   hold     the league hold (claims_hold_active)
--   waiting  'sale' the caller's own waiting claim, whatever its reason, sells that stock
--            'buy'  a claim in this league, anyone's, waits for a price to buy that stock
--            null   neither
--            When both are true, 'sale': claims are blind. With 'buy' first, a manager whose waiting claim
--            sells K could try swapping K for any stock and learn from the refusal which ones are claimed.
-- Only claims of the trading day whose window is open count: one left on an old date blocks nothing.
create or replace function public.claims_trade_hold(p_league_id uuid, p_user_id text, p_buy_symbol text, p_sell_symbol text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_day     date;
  v_waiting text;
begin
  select s.trading_day into v_day from public.trading_window_status(now()) s where s.status = 'open';
  if exists (select 1 from public.claims c
              where c.league_id = p_league_id and c.status = 'pending' and c.run_date = v_day
                and c.stage = 'waiting' and c.user_id = p_user_id
                and c.sell_symbol = upper(btrim(p_sell_symbol))) then
    v_waiting := 'sale';
  elsif exists (select 1 from public.claims c
                 where c.league_id = p_league_id and c.status = 'pending' and c.run_date = v_day
                   and c.stage = 'waiting' and c.wait_reason = 'price'
                   and c.symbol = upper(btrim(p_buy_symbol))) then
    v_waiting := 'buy';
  end if;
  return jsonb_build_object('hold', public.claims_hold_active(p_league_id), 'waiting', v_waiting);
end;
$$;

-- ---- 9. grants ----------------------------------------------------------------------------------------
-- By name: REVOKE FROM PUBLIC alone leaves Supabase's per-role grants (CLAUDE.md).

revoke all on function public.claims_before_update()                         from public, anon, authenticated, service_role;
revoke all on function public.commit_claims_run(uuid, date, jsonb)           from public, anon, authenticated, service_role;
revoke all on function public.claims_run_day()                               from public, anon, authenticated, service_role;
revoke all on function public.claims_run_state(uuid, date)                   from public, anon, authenticated, service_role;
revoke all on function public._claims_move_league(uuid, text, date, date, date, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public._claims_wait_stale_leagues(timestamptz)        from public, anon, authenticated, service_role;
revoke all on function public.claims_run_check(timestamptz)                  from public, anon, authenticated, service_role;
revoke all on function public.claims_trade_hold(uuid, text, text, text)      from public, anon, authenticated, service_role;

grant execute on function public.commit_claims_run(uuid, date, jsonb)        to service_role;
grant execute on function public.claims_run_day()                            to service_role;
grant execute on function public.claims_run_state(uuid, date)                to service_role;
grant execute on function public.claims_trade_hold(uuid, text, text, text)   to service_role;

do $$
declare
  v_owner   constant text := '{postgres=X/postgres}';
  v_service constant text := '{postgres=X/postgres,service_role=X/postgres}';
  v_f   record;
  v_acl text;
  v_bad text;
begin
  for v_f in
    select * from (values
      ('public.commit_claims_run(uuid, date, jsonb)', v_service),
      ('public.claims_run_day()', v_service),
      ('public.claims_run_state(uuid, date)', v_service),
      ('public.claims_trade_hold(uuid, text, text, text)', v_service),
      ('public.claims_hold_active(uuid)', v_service),
      ('public.claims_run_check(timestamptz)', v_owner),
      ('public._claims_wait_stale_leagues(timestamptz)', v_owner),
      ('public._claims_move_league(uuid, text, date, date, date, timestamptz)', v_owner),
      ('public.claims_before_update()', v_owner)
    ) t(sig, want)
  loop
    select p.proacl::text into v_acl from pg_proc p where p.oid = v_f.sig::regprocedure;
    if v_acl is distinct from v_f.want then
      raise exception '%: proacl is %, expected %', v_f.sig, coalesce(v_acl, 'default (PUBLIC)'), v_f.want;
    end if;
  end loop;

  -- The columns authenticated can read are exactly all but wait_reason, by column and not by table.
  select string_agg(a.attname, ', ') into v_bad
    from pg_attribute a
   where a.attrelid = 'public.claims'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT') <> (a.attname <> 'wait_reason');
  if v_bad is not null or has_table_privilege('authenticated', 'public.claims', 'SELECT') then
    raise exception 'public.claims: authenticated''s SELECT is wrong (%)', coalesce(v_bad, 'granted on the whole table');
  end if;
  if has_any_column_privilege('anon', 'public.claims', 'SELECT')
     or has_any_column_privilege('authenticated', 'public.claims', 'INSERT, UPDATE')
     or not has_table_privilege('service_role', 'public.claims', 'SELECT') then
    raise exception 'public.claims: a grant to anon, authenticated or service_role is not what this file expects';
  end if;
end;
$$;
