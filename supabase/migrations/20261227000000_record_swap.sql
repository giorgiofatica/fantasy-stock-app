-- ============================================================================
-- record_swap: sell one holding and buy another stock in ONE transaction
-- ============================================================================
-- Plan: docs/plans/2026-12-17-sell-and-buy-in-one-go.md (Giorgio, 2026-12-17). With the market open and
-- no room for a stock, adding it asks which holding to sell, then does both on one confirm. Both happen
-- or neither does. record_trade_atomic writes ONE row per call, and two calls from the edge function
-- are two transactions, which could leave a sale without its buy. This function calls it twice in one.
-- record_trade_atomic itself does not change.
--
-- WHO CALLS IT: supabase/functions/record-trade (action 'swap', swap.ts) and nothing else. Every game
-- rule is decided there by the code every trade uses (decideTrade); every check that has to hold under
-- concurrency is record_trade_atomic's own, run for each half.
--
-- THE ROLLBACK IS EXPLICIT, AND IT HAS TO BE. record_trade_atomic RETURNS {ok:false, reason} for a
-- refusal; it does not raise. If this function just returned the buy's refusal, the call would succeed,
-- the transaction would COMMIT, and the sale already inserted would stay. So both halves run in an inner
-- BEGIN ... EXCEPTION block (a subtransaction): a refusal raises P0S01, which undoes everything written
-- in the block, and the handler returns the refusal. PL/pgSQL variables are not rolled back, so v_res
-- still holds that half's own answer, unchanged ('reason', and 'changed' for ledger_changed). Only
-- P0S01 is caught: any other error (a CHECK, a lock timeout) aborts the whole call, sale included.
-- Same shape as commit_claims_run (P0C01, 20261225000000).
--
-- THE COMPARE-AND-SWAP, for the two halves:
--   * the sale: the trades and drafts the server saw. No rules or slots, as for any sale (it reads neither);
--   * the buy: the same list PLUS the sale just written (record_trade_atomic counts every trade of the
--     league, and this transaction sees its own sale), the same drafts, and the rules and slots.
-- A commissioner's rule edit is therefore seen by the BUY half, after the sale was written: it comes back
-- as ledger_changed with the sale undone, and record-trade reads again and retries (commit.ts).
-- p_rules and p_slots are required here (NULL is bad_request): without them the buy half would skip those
-- two comparisons.
--
-- WHICH SALE PAID: the buy names this sale in funded_by_trade_id ONLY in an equal-stakes league
-- (fixed_notional), where a buy is sized from one sale's proceeds. In the other modes it stays NULL, as
-- for any buy there. The mode is read from p_rules, which the buy half compares with the live league row,
-- so it cannot disagree with the league, and the caller passes no id to get wrong.
--
-- LOCKS: the league row FOR KEY SHARE first, then (inside record_trade_atomic) the advisory lock
-- 'record-trade:L'. The same order as every other holder (20261226000000 has the argument). The first
-- half takes the advisory lock and it is held to the end of the transaction, so nobody can take the stock
-- between the two halves; the second half's request for it is this transaction's own lock and never waits.
-- On a refusal the subtransaction's rollback releases it, with nothing left to protect.
-- lock_timeout is 5s, as for record_trade_atomic.
--
-- TIME: both rows carry the same created_at (now() is the transaction's start), as a filled claim's two
-- rows do. fixedNotionalFunding (_shared/draft-validation.ts) already handles that pair in either order.
--
-- SECURITY INVOKER, as record_trade_atomic: called as service_role. If EXECUTE ever leaked to a client
-- role, trades has no INSERT policy for it, so the call would still write nothing.
--
-- GRANTS (CLAUDE.md "Postgres function grants"): a new function is born with EXECUTE for PUBLIC and, by
-- Supabase's default privileges, for anon, authenticated and service_role by name. All are revoked by name;
-- only service_role is granted back. Expected proacl: {postgres=X/postgres,service_role=X/postgres}.
--
-- THE CLI SPLITTER: record_trade_atomic is always quoted in code (a bare "atomic" reads as BEGIN ATOMIC).
--
-- HUMAN ACTIONS (Giorgio):
--   1. ORDER: this migration BEFORE the record-trade deploy that adds the swap action (the function
--      calls record_swap), and both before any build that sends it. Applied alone it changes nothing:
--      nobody calls it yet. It touches no table and no existing function, so any time of day is fine.
--   2. From the deploy checkout only (CLAUDE.md): refresh local/deploy to origin/main, then
--      `supabase db push --dry-run` (EXPECT exactly 20261227000000), then `supabase db push`.
--   3. POST-PUSH CHECKS: docs/security/2026-12-27-record-swap-checks.sql in the SQL editor, each statement
--      on its own; every EXPECT line must hold, and the effect block must say PASS.
--   4. Refresh docs/architecture/db-snapshot.json afterwards (a new function and its grants).
-- ============================================================================

create or replace function public.record_swap(
  p_league_id         uuid,
  p_user_id           uuid,
  p_sell_symbol       text,
  p_sell_quantity     numeric,
  p_sell_price        numeric,
  p_sell_total_value  numeric,
  p_buy_symbol        text,
  p_buy_quantity      numeric,
  p_buy_price         numeric,
  p_buy_total_value   numeric,
  p_buy_slot_id       uuid,     -- slotted leagues: the slot the buy takes (else null)
  p_seen_trade_ids    uuid[],   -- the league's trades as the server read them, without the sale
  p_seen_draft_ids    text[],
  p_rules             jsonb,
  p_slots             jsonb
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
set lock_timeout = '5s'
as $$
declare
  v_res     jsonb;  -- the answer of the half that ran last
  v_sale    jsonb;
  v_sale_id uuid;
begin
  -- The buy half needs both to compare against (header). jsonb 'null' is "not given", as in
  -- record_trade_atomic; every other malformed argument is refused there.
  if nullif(p_rules, 'null'::jsonb) is null or nullif(p_slots, 'null'::jsonb) is null
     or p_sell_symbol is null or p_buy_symbol is null
     or upper(p_sell_symbol) = upper(p_buy_symbol) then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;

  -- The league row FIRST, before the advisory lock the first half takes (20261226000000).
  perform 1 from public.leagues l where l.id = p_league_id for key share;

  begin  -- a subtransaction: a refusal of either half undoes everything written in here
    v_res := public."record_trade_atomic"(
      p_league_id, p_user_id, p_sell_symbol, 'sell',
      p_sell_quantity, p_sell_price, p_sell_total_value,
      null, p_seen_trade_ids, p_seen_draft_ids, null, null, null);
    if (v_res ->> 'ok')::boolean is not true then
      raise exception 'swap refused' using errcode = 'P0S01';
    end if;
    v_sale := v_res -> 'trade';
    v_sale_id := (v_sale ->> 'id')::uuid;

    v_res := public."record_trade_atomic"(
      p_league_id, p_user_id, p_buy_symbol, 'buy',
      p_buy_quantity, p_buy_price, p_buy_total_value,
      case when p_rules ->> 'stake_mode' = 'fixed_notional' then v_sale_id end,
      p_seen_trade_ids || v_sale_id, p_seen_draft_ids, p_rules, p_slots, p_buy_slot_id);
    if (v_res ->> 'ok')::boolean is not true then
      raise exception 'swap refused' using errcode = 'P0S01';
    end if;
  exception when sqlstate 'P0S01' then
    return v_res;  -- that half's own refusal, as it gave it
  end;

  return jsonb_build_object('ok', true, 'trade', v_res -> 'trade', 'sale', v_sale);
end;
$$;

revoke all on function public.record_swap(
  uuid, uuid, text, numeric, numeric, numeric, text, numeric, numeric, numeric, uuid, uuid[], text[], jsonb, jsonb) from public;
revoke all on function public.record_swap(
  uuid, uuid, text, numeric, numeric, numeric, text, numeric, numeric, numeric, uuid, uuid[], text[], jsonb, jsonb) from anon, authenticated, service_role;
grant execute on function public.record_swap(
  uuid, uuid, text, numeric, numeric, numeric, text, numeric, numeric, numeric, uuid, uuid[], text[], jsonb, jsonb) to service_role;
