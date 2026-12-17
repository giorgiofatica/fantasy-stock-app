-- Post-push checks for 20261227000000_record_swap.sql (sell one holding and buy another stock in one transaction).
-- Run in the Supabase SQL editor AFTER the real `supabase db push`; submit each statement on its own.
-- A to C are read-only. D writes two trades inside a block that ALWAYS ends in an error, so they are rolled back.
--
-- prosrc KEEPS comments, so B searches the body with its line comments removed, for whole statements.
-- supabase/tests/record_swap.pglite.test.ts runs this whole file on the migration chain, with decoys.

-- A. The ACL and settings (CLAUDE.md: proacl, never the migration's word).
--    EXPECT one row: record_swap  prosecdef f  proconfig {"search_path=public, pg_temp",lock_timeout=5s}
--    proacl {postgres=X/postgres,service_role=X/postgres}. No anon, no authenticated, no PUBLIC ("=") entry.
SELECT proname, prosecdef, proconfig, proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND proname = 'record_swap';

-- A2. The same, as an assertion: exactly one overload, and who can really call it (has_function_privilege also sees
--    a grant that arrives through role membership, which proacl does not). EXPECT zero rows.
SELECT p.proname, p.proacl::text AS got, p.prosecdef, p.provolatile::text, p.proconfig::text
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'record_swap'
   AND (p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
        OR has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
        OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
        OR p.prosecdef OR p.provolatile <> 'v'
        OR p.proconfig::text IS DISTINCT FROM '{"search_path=public, pg_temp",lock_timeout=5s}'
        OR (SELECT count(*) FROM pg_proc p2 JOIN pg_namespace n2 ON n2.oid = p2.pronamespace
             WHERE n2.nspname = 'public' AND p2.proname = 'record_swap') <> 1)
UNION ALL
SELECT 'record_swap missing', NULL, NULL, NULL, NULL
 WHERE to_regproc('public.record_swap') IS NULL;

-- B. The body: the league key share, then the sale, then the buy, and the handler that undoes a refusal; and both
--    halves raise on a refusal. EXPECT one row: all_found t, in_order t.
SELECT position(k.share in s.src) > 0 AND position(k.sale in s.src) > 0 AND position(k.buy in s.src) > 0
       AND position(k.undo in s.src) > 0
       AND (length(s.src) - length(replace(s.src, k.refuse, ''))) / length(k.refuse) = 2 AS all_found,
       position(k.share in s.src) > 0
       AND position(k.share in s.src) < position(k.sale in s.src)
       AND position(k.sale in s.src) < position(k.refuse in s.src)
       AND position(k.refuse in s.src) < position(k.buy in s.src)
       AND position(k.buy in s.src) < position(k.undo in s.src) AS in_order
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN LATERAL (SELECT regexp_replace(p.prosrc, '--[^\n]*', '', 'g') AS src) s
  CROSS JOIN (SELECT 'perform 1 from public.leagues l where l.id = p_league_id for key share;' AS share,
                     'p_league_id, p_user_id, p_sell_symbol, ''sell'',' AS sale,
                     'p_league_id, p_user_id, p_buy_symbol, ''buy'',' AS buy,
                     'raise exception ''swap refused'' using errcode = ''P0S01'';' AS refuse,
                     'exception when sqlstate ''P0S01'' then' AS undo) k
 WHERE n.nspname = 'public' AND p.proname = 'record_swap';

-- C. The migration is recorded (schema_migrations is the deploy truth). EXPECT one row.
SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261227000000';

-- D. THE EFFECT, on a real league, all of it rolled back. It ALWAYS ends in an error: read the verdict in the text.
--    EXPECT 'RECORD_SWAP EFFECT TEST: PASS ...'.
--    It takes the first league in season with a manager who holds a stock, and as that manager:
--      1. swaps it for the made-up stock SWAPTEST while claiming a wrong rule (num_rounds + 1). Only the buy half
--         compares rules, so the refusal comes AFTER the sale was written: the trades count must not move;
--      2. swaps it with the true rules: two rows, and the buy names the sale only in an equal-stakes league;
--      3. raises the verdict, which undoes step 2.
--    'SETUP FAIL' or 'RUN AGAIN' (someone traded during it) says nothing about the function.
--    It holds that league's trade lock for a few milliseconds.
DO $swap$
DECLARE
  v_l       record;
  v_trades  uuid[];
  v_drafts  text[];
  v_rules   jsonb;
  v_slots   jsonb;
  v_before  bigint;
  v_after   bigint;
  v_res     jsonb;
  v_fund    uuid;
  v_fail    text := '';
BEGIN
  SELECT h.league_id, h.user_id, h.symbol, h.qty, l.stake_mode, l.budget_amount, l.notional_per_slot, l.num_rounds,
         l.allow_undraftable,
         (SELECT s.id FROM league_draft_slots s WHERE s.league_id = l.id ORDER BY s.slot_index LIMIT 1) AS slot_id
    INTO v_l
    FROM (SELECT x.league_id, x.user_id, x.symbol, sum(x.q) AS qty
            FROM (SELECT d.league_id, d.user_id::text AS user_id, upper(d.symbol) AS symbol, d.quantity::numeric AS q FROM drafts d
                  UNION ALL
                  SELECT t.league_id, t.user_id::text, upper(t.symbol),
                         CASE WHEN t.action = 'buy' THEN t.quantity::numeric ELSE -t.quantity::numeric END FROM trades t) x
           WHERE x.symbol <> 'SKIP'
           GROUP BY 1, 2, 3 HAVING round(sum(x.q), 6) > 0) h
    JOIN leagues l ON l.id = h.league_id
    JOIN league_members m ON m.league_id = h.league_id AND m.user_id = h.user_id
   WHERE l.draft_status = 'completed' AND l.season_status IS DISTINCT FROM 'completed'
     AND h.user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     -- not over BY DATE either (record_trade_atomic's own rule)
     AND NOT COALESCE((SELECT count(*) FILTER (WHERE g.is_playoff) > 0 AND count(*) FILTER (WHERE g.week_end IS NULL) = 0
                              AND now() > max(g.week_end)
                         FROM matchups g WHERE g.league_id = l.id), false)
   ORDER BY h.league_id, h.user_id, h.symbol
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RECORD_SWAP EFFECT TEST: SETUP FAIL -- no league in season with a manager who holds a stock';
  END IF;

  SELECT COALESCE(array_agg(t.id), '{}'), count(*) INTO v_trades, v_before FROM trades t WHERE t.league_id = v_l.league_id;
  SELECT COALESCE(array_agg(d.id::text), '{}') INTO v_drafts FROM drafts d WHERE d.league_id = v_l.league_id;
  v_rules := jsonb_build_object('stake_mode', v_l.stake_mode, 'budget_amount', v_l.budget_amount,
    'notional_per_slot', v_l.notional_per_slot, 'num_rounds', v_l.num_rounds, 'allow_undraftable', v_l.allow_undraftable);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'slot_index', s.slot_index, 'slot_count', s.slot_count,
           'price_min', s.price_min, 'price_max', s.price_max, 'category_id', s.category_id)), '[]'::jsonb)
    INTO v_slots FROM league_draft_slots s WHERE s.league_id = v_l.league_id;

  -- 1. the buy refused after the sale was written
  v_res := public.record_swap(v_l.league_id, v_l.user_id::uuid, v_l.symbol, round(v_l.qty, 6), 1, 1, 'SWAPTEST', 1, 1, 1, v_l.slot_id,
    v_trades, v_drafts, jsonb_set(v_rules, '{num_rounds}', to_jsonb(v_l.num_rounds + 1)), v_slots);
  IF v_res ->> 'changed' IN ('trades', 'drafts', 'slots') THEN
    RAISE EXCEPTION 'RECORD_SWAP EFFECT TEST: RUN AGAIN -- the league moved during the test (%)', v_res;
  END IF;
  IF v_res IS DISTINCT FROM '{"ok": false, "reason": "ledger_changed", "changed": "rules"}'::jsonb THEN
    v_fail := v_fail || format(' the wrong rule was answered with %s;', v_res);
  END IF;
  SELECT count(*) INTO v_after FROM trades t WHERE t.league_id = v_l.league_id;
  IF v_after <> v_before THEN
    v_fail := v_fail || format(' the sale stayed after its buy was refused (trades %s -> %s);', v_before, v_after);
  END IF;

  -- 2. the swap itself
  IF v_fail = '' THEN
    v_res := public.record_swap(v_l.league_id, v_l.user_id::uuid, v_l.symbol, round(v_l.qty, 6), 1, 1, 'SWAPTEST', 1, 1, 1, v_l.slot_id,
      v_trades, v_drafts, v_rules, v_slots);
    IF v_res ->> 'changed' IN ('trades', 'drafts', 'slots') THEN
      RAISE EXCEPTION 'RECORD_SWAP EFFECT TEST: RUN AGAIN -- the league moved during the test (%)', v_res;
    END IF;
    SELECT count(*) INTO v_after FROM trades t WHERE t.league_id = v_l.league_id;
    SELECT t.funded_by_trade_id INTO v_fund FROM trades t WHERE t.id = (v_res -> 'trade' ->> 'id')::uuid;
    IF (v_res ->> 'ok')::boolean IS NOT TRUE OR v_after <> v_before + 2 THEN
      v_fail := v_fail || format(' the swap answered %s (trades %s -> %s, want +2);', v_res, v_before, v_after);
    ELSIF v_fund IS DISTINCT FROM (CASE WHEN v_l.stake_mode = 'fixed_notional' THEN (v_res -> 'sale' ->> 'id')::uuid END) THEN
      v_fail := v_fail || format(' the buy names %s as its sale in a %s league;', v_fund, v_l.stake_mode);
    END IF;
  END IF;

  -- 3. the verdict: an error either way, so nothing above is kept
  IF v_fail <> '' THEN
    RAISE EXCEPTION 'RECORD_SWAP EFFECT TEST: FAIL --%', v_fail;
  END IF;
  RAISE EXCEPTION 'RECORD_SWAP EFFECT TEST: PASS -- a refused buy leaves no sale; a swap writes both rows (% league; all rolled back)', v_l.stake_mode;
END $swap$;
