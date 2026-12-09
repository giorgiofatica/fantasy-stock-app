-- commit_claims_run takes the league row (FOR KEY SHARE) FIRST, before any other lock.
--
-- PUSH ORDER: apply AFTER #705's 20261224000000_claims_run_check_and_move. `supabase db push` refuses a
-- pending file older than the latest applied one, so pushing this first would strand 20261224000000.
--
-- Body: 20261212500000_claims_order_fixes.sql's commit_claims_run, copied byte for byte, plus ONE
-- statement (and its comment), marked "20261225000000", right before the two advisory locks.
-- The commit's lock order is now: the league row, 'claims-run:', 'waiver-order:', the pending
-- claims by id, then (inside record_trade_atomic) 'record-trade:' and the trades.
--
-- Cycle 1, scrub_deleted_manager (the #705 review finding, Copilot on _claims_move_league): every commit
-- writes rows with a foreign key to public.leagues AFTER it locks the league's pending claims:
-- claims_runs (always), league_notifications (each won claim) and trades (record_trade_atomic, each
-- step). Each of those inserts takes FOR KEY SHARE on the league row through the foreign key, so
-- the commit took claims -> league. scrub_deleted_manager takes league -> claims: step 2 locks every
-- league the account sits in FOR UPDATE, then step 5 deletes that account's pending claims. FOR
-- UPDATE conflicts with FOR KEY SHARE, so:
--   A (commit, league L)                  B (scrub, a manager M of L)
--   advisory claims-run:L, waiver-order:L
--                                         select ... from leagues where id = L for update   (held)
--   pending claims of L for update (held,
--     M's pending claim C among them)
--   insert claims_runs / trades / notice
--     -> FOR KEY SHARE on L: waits for B
--                                         delete from claims where user = M and pending
--                                           -> waits for C, held by A: DEADLOCK (40P01)
-- Postgres aborts one of them after deadlock_timeout: the run fails, or the account deletion does.
--
-- Cycle 2, finalize_league_draft: it locks the league FOR UPDATE, then _waiver_order_fill takes the
-- advisory 'waiver-order:L' (also on its already_finalized path). The commit held 'waiver-order:L'
-- when its first foreign-key write asked for the key share, so:
--   A (commit) holds waiver-order:L, waits for the key share on L;
--   F (finalize) holds L FOR UPDATE, waits for waiver-order:L: DEADLOCK.
--
-- Cycle 2 has two more members (PR #707 review, Copilot): _waiver_order_fill (from claims_run_state, outside
-- finalize) and reset_due_waiver_orders both hold 'waiver-order:L' and then insert waiver_order_meta, whose
-- foreign key takes the key share on L. Both are re-created below with the same league-first statement.
-- Every holder of 'waiver-order:L' now takes the league row before it.
--
-- With the league taken first, the commit holds NOTHING while it waits for the league: B or F
-- finishes, then A goes on (A's due-set CAS answers claims_changed if B deleted a claim). Or A holds
-- the key share and B's / F's FOR UPDATE waits until A commits. Nothing that holds 'claims-run:L' or
-- 'waiver-order:L' (the commit, _waiver_order_fill, reset_due_waiver_orders, claims_run_state, #705's
-- _claims_move_league) later asks for the league FOR UPDATE, FOR NO KEY UPDATE or DELETE (their only later
-- league lock is a foreign key's key share, which is why each now takes it FIRST), so taking
-- the league ahead of them adds no cycle. complete_league_season takes the league FOR UPDATE and THEN
-- 'record-trade:L', the same order as here. FOR KEY SHARE, not FOR SHARE: it does not block the
-- plain UPDATEs of leagues (FOR NO KEY UPDATE) the rest of the app makes, only FOR UPDATE and DELETE.
-- take_over_team also takes the league FOR UPDATE (_takeover_check, p_lock) before it updates claims,
-- but it only touches the seat's own claims, and a deleted seat has no pending ones (scrub deletes
-- them in the transaction that marks the seat deleted, and the insert trigger refuses a deleted
-- seat), so it never waited on a claim the commit holds. It now waits at the league row instead.
--
-- GRANTS (CLAUDE.md "Postgres function grants"): CREATE OR REPLACE keeps the ACL; restated anyway,
--   revoked BY NAME from public, anon, authenticated and service_role, granted to service_role only.
-- The CLI splitter: no bare "atomic" outside quotes (record_trade_atomic is always quoted).
-- POST-PUSH CHECKS: docs/security/2026-12-25-commit-claims-run-league-lock-checks.sql.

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

  -- 20261225000000: the league row FIRST, before any other lock. scrub_deleted_manager (then the
  -- pending claims) and finalize_league_draft (then 'waiver-order:') lock the league FOR UPDATE and
  -- then want what this commit holds; every write below takes this key share through its foreign key.
  perform 1 from public.leagues l where l.id = p_league_id for key share;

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

-- Grants (CLAUDE.md: REVOKE FROM PUBLIC leaves Supabase's explicit per-role grants) -----------------
-- CREATE OR REPLACE keeps the existing ACL; restated.

revoke all on function public.commit_claims_run(uuid, date, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.commit_claims_run(uuid, date, jsonb) to service_role;

-- _waiver_order_fill and reset_due_waiver_orders (PR #707 review) -------------------------------------
-- Bodies: 20261211000000_claims.sql's, byte for byte, plus the league-first statement and its comment.

create or replace function public._waiver_order_fill(p_league_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_want text[];
  v_have text[];
begin
  -- 20261225000000: the league row FIRST (PR #707 review). The waiver_order_meta insert below takes the key
  -- share through its foreign key, and finalize_league_draft holds the league FOR UPDATE before calling here.
  -- From claims_run_state (no league lock held) the old order was waiver-order -> league: a cycle with finalize.
  -- Under finalize this is the same transaction's own row lock, so it never waits.
  perform 1 from public.leagues l where l.id = p_league_id for key share;
  perform pg_advisory_xact_lock(hashtextextended('waiver-order:' || p_league_id::text, 0));

  select coalesce(array_agg(w.user_id order by w.position), '{}') into v_have
    from public.waiver_order w where w.league_id = p_league_id;

  select coalesce(array_agg(x.uid order by x.k1, x.k2, x.k3 collate "C"), '{}') into v_want
    from (
      select m.user_id as uid,
             case when w.position is not null then 0 else 1 end as k1,
             coalesce(w.position, -coalesce(o.position, -2147483647)) as k2,
             m.user_id as k3
        from public.league_members m
        left join public.waiver_order w on w.league_id = m.league_id and w.user_id = m.user_id
        left join public.league_draft_order o on o.league_id = m.league_id and o.user_id = m.user_id
       where m.league_id = p_league_id
    ) x;

  if v_want is distinct from v_have then
    delete from public.waiver_order where league_id = p_league_id;
    insert into public.waiver_order (league_id, user_id, position)
    select p_league_id, u, i::int from unnest(v_want) with ordinality as t(u, i);
  end if;

  insert into public.waiver_order_meta (league_id) values (p_league_id) on conflict (league_id) do nothing;
  return cardinality(v_want);
end;
$$;

create or replace function public.reset_due_waiver_orders()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_l      record;
  v_w      integer;
  v_done   integer;
  v_order  text[];
  v_reset  integer := 0;
  v_failed jsonb := '[]'::jsonb;
begin
  for v_l in
    select l.id, l.num_weeks from public.leagues l
     where l.draft_status = 'completed' and l.season_status is distinct from 'completed'
       and l.league_type = 'matchup'
     order by l.id
  loop
    begin
      -- 20261225000000: the league row FIRST (PR #707 review): the waiver_order_meta upsert below takes the key
      -- share through its foreign key, and finalize_league_draft holds the league FOR UPDATE, then wants waiver-order.
      perform 1 from public.leagues l where l.id = v_l.id for key share;
      perform pg_advisory_xact_lock(hashtextextended('waiver-order:' || v_l.id::text, 0));
      -- The first week with ANY game not fully scored; W is the week before it (or the last week).
      select coalesce(min(m.week_number) filter (
                        where m.team1_gain is null
                           or (m.team2_user_id is not null and m.team2_gain is null)) - 1,
                      max(m.week_number))
        into v_w from public.matchups m where m.league_id = v_l.id;
      select coalesce(max(wm.reset_through_week), 0) into v_done from public.waiver_order_meta wm where wm.league_id = v_l.id;
      if v_w is null or v_w <= v_done then
        continue;
      end if;
      select coalesce(array_agg(x.uid order by x.k1, x.k2, x.k3 collate "C"), '{}') into v_order
        from (
          select m.user_id as uid,
                 case when r.rank is not null then 0 else 1 end as k1,
                 coalesce(-r.rank, -coalesce(o.position, -2147483647)) as k2,
                 m.user_id as k3
            from public.league_members m
            left join public.league_standings_ranked(v_l.id, least(v_w, coalesce(v_l.num_weeks, v_w))) r
              on r.user_id = m.user_id
            left join public.league_draft_order o on o.league_id = m.league_id and o.user_id = m.user_id
           where m.league_id = v_l.id
        ) x;
      delete from public.waiver_order where league_id = v_l.id;
      insert into public.waiver_order (league_id, user_id, position)
      select v_l.id, u, i::int from unnest(v_order) with ordinality as t(u, i);
      insert into public.waiver_order_meta (league_id, reset_through_week, updated_at)
      values (v_l.id, v_w, now())
      on conflict (league_id) do update set reset_through_week = excluded.reset_through_week, updated_at = now();
      v_reset := v_reset + 1;
    exception when others then
      v_failed := v_failed || jsonb_build_object('league_id', v_l.id, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('reset', v_reset, 'failed', v_failed);
end;
$$;

-- CREATE OR REPLACE keeps the ACL; restated as 20261211000000 states it (fill: no one; reset: service_role).
revoke all on function public._waiver_order_fill(uuid)      from public, anon, authenticated, service_role;
revoke all on function public.reset_due_waiver_orders()     from public, anon, authenticated, service_role;
grant execute on function public.reset_due_waiver_orders()  to service_role;
