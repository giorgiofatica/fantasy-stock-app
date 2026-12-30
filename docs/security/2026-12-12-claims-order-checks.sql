-- Post-push checks for 20261212300000_claims_order.sql (claims: the manager's own order, one sale
-- for two claims, the Activity and Claims report reads: Stocks tab plan part 3, points 10 and 11)
-- AND 20261212500000_claims_order_fixes.sql (the day picker; the commit's lock set; a void's reason;
-- the Activity cursor over NULL times; an ACTIVE seat for the three reads). Both are applied by the
-- same push: run this after it.
-- Run in the Supabase SQL editor AFTER the real `supabase db push`; submit each statement on its own.
-- All are read-only: the effect block (F) ALWAYS ends in RAISE, so everything it writes rolls back.
-- It is 2026-12-11-claims-checks.sql's effect block (a-g; g now sends the plan's claim_orders, which
-- the commit requires) plus h-r for this migration, and works at ANY hour: only c reads the clock.
-- supabase/tests/claims.pglite.test.ts runs it at ET midnight, the open, the close and a Saturday;
-- supabase/tests/claims_order.pglite.test.ts runs it once more and checks every query below.

-- A. The functions this migration adds or re-creates (A2 below asserts the same) (CLAUDE.md: proacl, never the migration's word).
--    EXPECT twelve rows, every prosecdef t, proconfig {"search_path=public, pg_temp"}, and proacl:
--    _is_active_member, claims_before_insert, claims_before_update, claims_close_order_gap
--                                    {postgres=X/postgres}
--    cancel_claim, get_claims_report, get_claims_report_days, get_league_activity, place_claim,
--    set_claim_order
--                                    {postgres=X/postgres,authenticated=X/postgres}
--    claims_run_state, commit_claims_run
--                                    {postgres=X/postgres,service_role=X/postgres}
--    No anon entry anywhere; no PUBLIC entry (one starting "=").
SELECT proname, prosecdef, proconfig, proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND proname IN ('_is_active_member', 'claims_before_insert', 'claims_before_update', 'claims_close_order_gap', 'cancel_claim',
                   'get_claims_report', 'get_claims_report_days', 'get_league_activity', 'place_claim', 'set_claim_order',
                   'claims_run_state', 'commit_claims_run')
 ORDER BY proname;

-- A2. The same, as an ASSERTION (nobody has to diff A by eye). EXPECT zero rows: each listed function
--     exists once, is definer with the pinned path, and its proacl is EXACTLY the expected one.
SELECT e.proname, e.want, p.proacl::text AS got, p.prosecdef, p.proconfig
  FROM (VALUES ('_is_active_member', '{postgres=X/postgres}'),
               ('claims_before_insert', '{postgres=X/postgres}'),
               ('claims_before_update', '{postgres=X/postgres}'),
               ('claims_close_order_gap', '{postgres=X/postgres}'),
               ('cancel_claim', '{postgres=X/postgres,authenticated=X/postgres}'),
               ('get_claims_report', '{postgres=X/postgres,authenticated=X/postgres}'),
               ('get_claims_report_days', '{postgres=X/postgres,authenticated=X/postgres}'),
               ('get_league_activity', '{postgres=X/postgres,authenticated=X/postgres}'),
               ('place_claim', '{postgres=X/postgres,authenticated=X/postgres}'),
               ('set_claim_order', '{postgres=X/postgres,authenticated=X/postgres}'),
               ('claims_run_state', '{postgres=X/postgres,service_role=X/postgres}'),
               ('commit_claims_run', '{postgres=X/postgres,service_role=X/postgres}')) AS e(proname, want)
  LEFT JOIN (pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public')
    ON p.proname = e.proname
 WHERE p.oid IS NULL
    OR p.proacl::text IS DISTINCT FROM e.want
    OR p.prosecdef IS NOT TRUE
    OR p.proconfig::text IS DISTINCT FROM '{"search_path=public, pg_temp"}'
    OR (SELECT count(*) FROM pg_proc p2 JOIN pg_namespace n2 ON n2.oid = p2.pronamespace
         WHERE n2.nspname = 'public' AND p2.proname = e.proname) <> 1;

-- B. The sale index is GONE and the order is structural. EXPECT:
--    no row named claims_one_pending_per_sale among the indexes;
--    claims_claim_order_shape | CHECK ((((status = 'pending'::text) = (claim_order IS NOT NULL)) AND ((claim_order IS NULL) OR ((claim_order >= 1) AND (claim_order <= 5)))))
--    claims_pending_order_key | UNIQUE (league_id, user_id, claim_order) DEFERRABLE
--    claims_status_check      | CHECK ((status = ANY (ARRAY['pending'::text, 'won'::text, 'lost'::text, 'failed'::text, 'void'::text, 'cancelled'::text])))
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'claims' ORDER BY indexname;
SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
 WHERE conrelid = 'public.claims'::regclass
   AND conname IN ('claims_claim_order_shape', 'claims_pending_order_key', 'claims_status_check')
 ORDER BY conname;

-- C. The triggers, all enabled (O). EXPECT four rows:
--    trg_claims_before_insert, trg_claims_before_update, trg_claims_close_order_gap_delete,
--    trg_claims_close_order_gap_update
--    (Scoped to the claims feature's own trg_claims_* triggers since 20261216000004 added
--    trg_crests_enqueue_claim_won on this table; docs/security/2026-12-16-crests-checks.sql D checks that one.)
SELECT tgname, tgenabled FROM pg_trigger WHERE tgrelid = 'public.claims'::regclass AND NOT tgisinternal
   AND tgname LIKE 'trg\_claims\_%' ORDER BY tgname;

-- D. The run row's new count. EXPECT one row: claims_void | integer | NO | 0
SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'claims_runs' AND column_name = 'claims_void';

-- E. The backfill, BY DATA, per manager (CLAUDE.md partial-state: a count against the expected set).
--    EXPECT zero rows: every manager's pending claims in every league hold places exactly 1..n.
SELECT c.league_id, c.user_id, count(*) AS pending, min(c.claim_order) AS lo, max(c.claim_order) AS hi,
       count(DISTINCT c.claim_order) AS places
  FROM public.claims c
 WHERE c.status = 'pending'
 GROUP BY c.league_id, c.user_id
HAVING min(c.claim_order) IS DISTINCT FROM 1
    OR max(c.claim_order) IS DISTINCT FROM count(*)
    OR count(DISTINCT c.claim_order) <> count(*);

-- E2. trades.created_at is nullable (DEFAULT now(); record_trade_atomic never writes it). EXPECT one
--     row, 0: no trade without a time. A non-zero count is not a fault of the reads (20261212500000
--     pages through such rows), but says something wrote an explicit NULL: find it.
SELECT count(*) AS trades_without_created_at FROM public.trades WHERE created_at IS NULL;

-- EFFECT BLOCK
-- F. EFFECT, as real accounts, everything rolled back. In one drafted, unfinished league with no
--    pending claims and two active signed-in members (P and Q):
--      a-g as 2026-12-11-claims-checks.sql (the claim, BLIND, place_claim by the clock, the cap,
--          cancel, grants, the run's commit failing P's claims with no notice), g's plan now with
--          claim_orders;
--      h. three new claims go last (1, 2, 3); P sets the whole order (3, 1, 2);
--      i. a partial list is claims_changed, a doubled one invalid; nothing changes;
--      j. Q reads none of P's claims and cannot reorder them;
--      k. cancelling the middle claim closes the gap; no ended claim keeps a place;
--      l. two pending claims of P naming the same sale are both accepted; the old index is gone;
--      m. a shared place or a place of 6 is refused by the table itself (as the owner);
--      n. from the open of the claims' run date the order is locked (claim_locked), unchanged;
--      g. also (20261212500000, B): a claim of Q for a LATER session is row-locked by the commit;
--      o. the commit refuses a changed place (claims_changed, claim_order) and a void with no won claim
--         of P selling the same stock (bad_plan, void); nothing written;
--      p. Claims report: a won claim shows with its STORED place (2) and served (1), to Q and to P;
--         P's pending, failed and cancelled claims never appear; the day picker lists the fill's day
--         (its other claims still pending: the partial day), not the days without a fill (A);
--      q. Activity: only the league's trades, no draft pick, newest first, at most 50 by default;
--         two trades with no time are paged through once, and paging stops (D);
--      r. a signed-in stranger reads nothing from the three reads; Q reads all three while live and
--         nothing with the seat hidden or deleted (E); anon cannot call the reads or the reorder;
--      s. the twelve functions' proacl EXACTLY as A2 expects; authenticated cannot read the run's
--         state; service_role cannot call set_claim_order, cancel_claim or any of the three reads.
--    The verdict is the error text: 'PASS: CLAIMS EFFECT TEST ...' or 'FAIL: CLAIMS EFFECT TEST: ...'.
do $$
declare
  v_league uuid;
  v_p      text;
  v_q      text;
  v_syms   text[];
  v_run    date := current_date + 3650;  -- a date no real run uses
  v_res    jsonb;
  v_n      int;
  v_msg    text;
  v_mkt    text;
  v_next   timestamptz;
  v_ids    jsonb;
  v_order  jsonb;
  v_before jsonb;
  v_plan   jsonb;
  v_fail   text := '';
  v_corders jsonb;
  v_stranger text := gen_random_uuid()::text;
  v_past   date := current_date - 3650;  -- a run date whose open has passed: the gate is shut
  v_won    uuid;
  v_txt    text;
  v_days   date[];
  v_f      uuid;
  v_seen   uuid[] := '{}';
  v_cur_at timestamptz;
  v_cur_id uuid;
  v_page   int;
  v_i      int;
begin
  -- The clock, first: it decides c's branch and which league can take a claim now.
  select s.status, s.next_open_at into v_mkt, v_next from public.market_session_status(now()) s;
  if v_mkt is distinct from 'open' and (v_mkt is distinct from 'closed' or v_next is null) then
    raise exception 'CLAIMS EFFECT TEST: SETUP FAIL -- the market calendar does not say open or closed with a next session now (status %, next open %): check market_calendar_coverage / refresh-market-calendar, then re-run',
      coalesce(v_mkt, 'null'), coalesce(v_next::text, 'null');
  end if;
  select l.id into v_league
    from leagues l
   where l.draft_status = 'completed' and l.season_status is distinct from 'completed'
     -- Still running at the session a claim placed now would fill at (place_claim's own date test).
     and (public._claims_season_end(l.id) is null
          or public._claims_season_end(l.id) >= greatest(now(), coalesce(v_next, now())))
     and not exists (select 1 from claims c where c.league_id = l.id and c.status = 'pending')
     and (select count(*) from league_members m
           where m.league_id = l.id and m.hidden_at is null and m.deleted_at is null
             and m.user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') >= 2
   order by l.id limit 1;
  if v_league is null then
    raise exception 'CLAIMS EFFECT TEST: SETUP FAIL -- no drafted league still running at the next session with two active signed-in members and no pending claims';
  end if;
  select array_agg(m.user_id order by m.user_id) into v_syms
    from league_members m
   where m.league_id = v_league and m.hidden_at is null and m.deleted_at is null
     and m.user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_p := v_syms[1];
  v_q := v_syms[2];
  -- Seven draftable stocks nobody in the league holds.
  select array_agg(s.symbol order by s.symbol) into v_syms
    from (select y.symbol from symbols y
           where y.is_draftable is true and y.symbol = upper(y.symbol) and length(y.symbol) between 1 and 12
             and not exists (select 1 from public.league_held_positions(v_league) h where h.symbol = y.symbol)
           order by y.symbol limit 7) s;
  if coalesce(cardinality(v_syms), 0) < 7 then
    raise exception 'CLAIMS EFFECT TEST: SETUP FAIL -- fewer than 7 free draftable symbols';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position), '[]'::jsonb)
    into v_before from waiver_order w where w.league_id = v_league;

  -- a. One pending claim for P, through the trigger.
  insert into public.claims (league_id, user_id, symbol, funded_by, run_date)
  values (v_league, v_p, v_syms[1], 'cash', v_run);

  -- b. BLIND.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_q, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_q, true);
  select count(*) into v_n from public.claims where user_id <> v_q;
  if v_n <> 0 then v_fail := v_fail || ' b:q-sees-others(' || v_n || ')'; end if;
  select count(*) into v_n from public.claims where symbol = v_syms[1] and user_id <> v_q;
  if v_n <> 0 then v_fail := v_fail || ' b:q-sees-p-by-symbol'; end if;
  begin
    perform public.claims_hold_active(v_league);
    v_fail := v_fail || ' f:hold-callable-by-member';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.commit_claims_run(v_league, v_run, '{}'::jsonb);
    v_fail := v_fail || ' f:commit-callable-by-member';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_p, true);
  select count(*) into v_n from public.claims where league_id = v_league and status = 'pending';
  if v_n <> 1 then v_fail := v_fail || ' b:p-reads-own(' || v_n || ')'; end if;

  -- c. place_claim as P, by the clock.
  v_res := public.place_claim(v_league, v_syms[2], null);
  if v_mkt = 'open' then
    if v_res ->> 'reason' is distinct from 'claim_market_open' then v_fail := v_fail || ' c:open-not-refused(' || v_res::text || ')'; end if;
  else  -- closed, with a next session (checked at the top)
    if not coalesce((v_res ->> 'ok')::boolean, false) then
      v_fail := v_fail || ' c:closed-refused(' || v_res::text || ')';
    elsif v_res -> 'claim' ->> 'run_date' is distinct from (v_next at time zone 'America/New_York')::date::text then
      v_fail := v_fail || ' c:wrong-run-date(' || v_res::text || ')';
    end if;
  end if;

  -- d. The cap (as the owner: the trigger, whatever the clock).
  perform set_config('role', 'postgres', true);
  insert into public.claims (league_id, user_id, symbol, funded_by, run_date)
  select v_league, v_p, x.s, 'cash', v_run
    from unnest(v_syms[3:7]) as x(s)
   where (select count(*) from public.claims c where c.league_id = v_league and c.user_id = v_p and c.status = 'pending') < 5
   limit 5 - (select count(*)::int from public.claims c where c.league_id = v_league and c.user_id = v_p and c.status = 'pending');
  select count(*) into v_n from public.claims where league_id = v_league and user_id = v_p and status = 'pending';
  if v_n <> 5 then v_fail := v_fail || ' d:not-five(' || v_n || ')'; end if;
  begin
    insert into public.claims (league_id, user_id, symbol, funded_by, run_date) values (v_league, v_p, v_syms[7], 'cash', v_run);
    v_fail := v_fail || ' d:sixth-accepted';
  exception when check_violation or unique_violation then
    get stacked diagnostics v_msg = message_text;
    if v_msg not like 'claim_limit%' and v_msg not like '%claims_one_pending_per_stock%' then
      v_fail := v_fail || ' d:wrong-refusal(' || v_msg || ')';
    end if;
  end;

  -- e. cancel as P.
  perform set_config('role', 'authenticated', true);
  v_res := public.cancel_claim(v_league, lower(v_syms[1]));
  if not coalesce((v_res ->> 'cancelled')::boolean, false) then v_fail := v_fail || ' e:cancel(' || v_res::text || ')'; end if;
  v_res := public.cancel_claim(v_league, v_syms[1]);
  if coalesce((v_res ->> 'cancelled')::boolean, true) then v_fail := v_fail || ' e:second-cancel(' || v_res::text || ')'; end if;

  -- f. anon.
  perform set_config('role', 'anon', true);
  begin
    perform public.place_claim(v_league, v_syms[1], null);
    v_fail := v_fail || ' f:anon-place';
  exception when insufficient_privilege then null;
  end;

  -- g. The run's commit, as service_role: fail every pending claim of the league due by v_run.
  --    (The plan's inputs are read as the owner: service_role holds no table grant on claims, by design.)
  perform set_config('role', 'postgres', true);
  select coalesce(jsonb_agg(c.id order by c.id), '[]'::jsonb) into v_ids
    from public.claims c where c.league_id = v_league and c.status = 'pending' and c.run_date <= v_run;
  select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position), '[]'::jsonb)
    into v_order from public.waiver_order w where w.league_id = v_league;
  select coalesce(jsonb_object_agg(c.id::text, c.claim_order), '{}'::jsonb) into v_corders
    from public.claims c where c.league_id = v_league and c.status = 'pending' and c.run_date <= v_run;
  v_plan := jsonb_build_object(
    'claim_ids', v_ids, 'claim_orders', v_corders, 'order', v_order, 'steps', '[]'::jsonb,
    -- A claim due before v_run (c's, placed for the next session) can only fail as missed_run.
    'outcomes', (select jsonb_agg(jsonb_build_object('claim_id', c.id, 'status', 'failed',
                                    'reason', case when c.run_date < v_run then 'missed_run' else 'effect_test' end,
                                    'detail', '{}'::jsonb))
                   from public.claims c where c.id in (select x::uuid from jsonb_array_elements_text(v_ids) x)));
  -- (20261212500000, B) A claim of Q for a LATER session than v_run: not in the run's due set, but
  -- the commit must lock it too (every pending claim of the league, by id: the shared lock order).
  insert into public.claims (league_id, user_id, symbol, funded_by, run_date)
  values (v_league, v_q, v_syms[6], 'cash', v_run + 2)
  returning id into v_f;
  perform set_config('role', 'service_role', true);
  v_res := public.commit_claims_run(v_league, v_run, v_plan);
  if not coalesce((v_res ->> 'ok')::boolean, false) then v_fail := v_fail || ' g:commit(' || v_res::text || ')'; end if;
  perform set_config('role', 'postgres', true);
  -- A row locked FOR UPDATE by this transaction carries this transaction's id in xmax.
  if not exists (select 1 from public.claims c where c.id = v_f and c.status = 'pending'
                    and c.xmax::text = (pg_current_xact_id()::text::numeric % 4294967296)::text) then
    v_fail := v_fail || ' g:later-claim-not-locked';
  end if;
  delete from public.claims where id = v_f;
  select count(*) into v_n from public.claims where league_id = v_league and status = 'pending' and run_date <= v_run;
  if v_n <> 0 then v_fail := v_fail || ' g:still-pending(' || v_n || ')'; end if;
  select count(*) into v_n from public.claims_runs where league_id = v_league and run_date = v_run;
  if v_n <> 1 then v_fail := v_fail || ' g:no-run-row'; end if;
  -- EVERY claim in the plan is failed with the reason the plan gave it, on its own row (counted
  -- against the plan, never "at least one").
  select count(*) into v_n from public.claims c
   where c.id in (select x::uuid from jsonb_array_elements_text(v_ids) x)
     and c.status = 'failed' and c.resolved_at is not null
     and c.reason = case when c.run_date < v_run then 'missed_run' else 'effect_test' end;
  if v_n <> jsonb_array_length(v_ids) then
    v_fail := v_fail || ' g:reason-on-row(' || v_n || '/' || jsonb_array_length(v_ids) || ')';
  end if;
  -- Point 11: a claim that did not fill writes NO notice. Counted over every claim_ notice this
  -- transaction wrote in the league (created_at defaults to now(), the transaction's start), so a
  -- stray row is caught whatever its detail holds.
  select count(*) into v_n from public.league_notifications
   where league_id = v_league and kind like 'claim%' and created_at >= now();
  if v_n <> 0 then v_fail := v_fail || ' g:notice-for-unfilled(' || v_n || ')'; end if;
  if (select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position), '[]'::jsonb)
        from waiver_order w where w.league_id = v_league) is distinct from v_before then
    v_fail := v_fail || ' g:order-moved';
  end if;
  perform set_config('role', 'service_role', true);
  v_res := public.commit_claims_run(v_league, v_run, '{"claim_ids":[],"claim_orders":{},"order":[],"steps":[],"outcomes":[]}'::jsonb);
  if v_res ->> 'reason' is distinct from 'already_ran' then v_fail := v_fail || ' g:second-commit(' || v_res::text || ')'; end if;

  -- ===== 20261212300000: the manager's own order, one sale for two claims, the two reads =====

  -- h. THE ORDER. Three claims for P (owner path, through the trigger), due on a day far ahead (its
  --    open is far off, so the gate is open whatever the hour): each new claim goes LAST.
  perform set_config('role', 'postgres', true);
  insert into public.claims (league_id, user_id, symbol, funded_by, run_date)
  values (v_league, v_p, v_syms[1], 'cash', v_run + 1);
  insert into public.claims (league_id, user_id, symbol, funded_by, run_date)
  values (v_league, v_p, v_syms[2], 'cash', v_run + 1);
  insert into public.claims (league_id, user_id, symbol, funded_by, run_date)
  values (v_league, v_p, v_syms[3], 'cash', v_run + 1);
  select string_agg(c.symbol || '=' || c.claim_order, ',' order by c.claim_order) into v_txt
    from public.claims c where c.league_id = v_league and c.user_id = v_p and c.status = 'pending';
  if v_txt is distinct from v_syms[1] || '=1,' || v_syms[2] || '=2,' || v_syms[3] || '=3' then
    v_fail := v_fail || ' h:new-goes-last(' || coalesce(v_txt, 'null') || ')';
  end if;
  --    P sets the whole order: 3, 1, 2.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_p, true);
  v_res := public.set_claim_order(v_league, array[lower(v_syms[3]), v_syms[1], v_syms[2]]);
  if v_res -> 'order' is distinct from jsonb_build_array(v_syms[3], v_syms[1], v_syms[2]) then
    v_fail := v_fail || ' h:reorder(' || v_res::text || ')';
  end if;

  -- i. A partial, stale or doubled list is refused and changes nothing.
  v_res := public.set_claim_order(v_league, array[v_syms[1], v_syms[2]]);
  if v_res ->> 'reason' is distinct from 'claims_changed' then v_fail := v_fail || ' i:partial(' || v_res::text || ')'; end if;
  v_res := public.set_claim_order(v_league, array[v_syms[1], v_syms[1], v_syms[2]]);
  if v_res ->> 'reason' is distinct from 'invalid' then v_fail := v_fail || ' i:doubled(' || v_res::text || ')'; end if;

  -- j. BLIND: Q reads nothing of P's order and cannot reorder P's claims (only ever the caller's own).
  perform set_config('request.jwt.claims', json_build_object('sub', v_q, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_q, true);
  select count(*) into v_n from public.claims where user_id = v_p;
  if v_n <> 0 then v_fail := v_fail || ' j:q-sees-p(' || v_n || ')'; end if;
  v_res := public.set_claim_order(v_league, array[v_syms[1], v_syms[2], v_syms[3]]);
  if v_res ->> 'reason' is distinct from 'claims_changed' then v_fail := v_fail || ' j:q-reorders(' || v_res::text || ')'; end if;
  perform set_config('role', 'postgres', true);
  select string_agg(c.symbol, ',' order by c.claim_order) into v_txt
    from public.claims c where c.league_id = v_league and c.user_id = v_p and c.status = 'pending';
  if v_txt is distinct from v_syms[3] || ',' || v_syms[1] || ',' || v_syms[2] then
    v_fail := v_fail || ' j:p-order-moved(' || coalesce(v_txt, 'null') || ')';
  end if;

  -- k. Cancelling the middle claim closes the gap.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_p, true);
  v_res := public.cancel_claim(v_league, v_syms[1]);
  if not coalesce((v_res ->> 'cancelled')::boolean, false) then v_fail := v_fail || ' k:cancel(' || v_res::text || ')'; end if;
  perform set_config('role', 'postgres', true);
  select string_agg(c.symbol || '=' || c.claim_order, ',' order by c.claim_order) into v_txt
    from public.claims c where c.league_id = v_league and c.user_id = v_p and c.status = 'pending';
  if v_txt is distinct from v_syms[3] || '=1,' || v_syms[2] || '=2' then
    v_fail := v_fail || ' k:gap(' || coalesce(v_txt, 'null') || ')';
  end if;
  select count(*) into v_n from public.claims where league_id = v_league and user_id = v_p and status <> 'pending' and claim_order is not null;
  if v_n <> 0 then v_fail := v_fail || ' k:ended-keeps-place(' || v_n || ')'; end if;

  -- l. One sale, two claims: two pending claims of P naming the same sale are both accepted.
  insert into public.claims (league_id, user_id, symbol, sell_symbol, funded_by, run_date)
  values (v_league, v_p, v_syms[4], v_syms[7], 'sale', v_run + 1);
  begin
    insert into public.claims (league_id, user_id, symbol, sell_symbol, funded_by, run_date)
    values (v_league, v_p, v_syms[5], v_syms[7], 'sale', v_run + 1);
  exception when unique_violation then
    get stacked diagnostics v_msg = message_text;
    v_fail := v_fail || ' l:second-claim-on-sale-refused(' || v_msg || ')';
  end;
  if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'claims_one_pending_per_sale') then
    v_fail := v_fail || ' l:index-still-there';
  end if;

  -- m. The place is STRUCTURAL: two pending claims of one manager cannot share a place, nor sit
  --    outside 1..5 (as the owner, past every function).
  begin
    update public.claims set claim_order = 1
     where league_id = v_league and user_id = v_p and status = 'pending' and symbol = v_syms[2];
    v_fail := v_fail || ' m:duplicate-place-accepted';
  exception when unique_violation then null;
  end;
  begin
    update public.claims set claim_order = 6
     where league_id = v_league and user_id = v_p and status = 'pending' and symbol = v_syms[2];
    v_fail := v_fail || ' m:place-6-accepted';
  exception when check_violation then null;
  end;

  -- n. The gate: from the open of the claims' run date, the order is locked (cancel_claim's gate).
  update public.claims set run_date = v_past where league_id = v_league and user_id = v_p and status = 'pending';
  perform set_config('role', 'authenticated', true);
  v_res := public.set_claim_order(v_league, array[v_syms[2], v_syms[3], v_syms[4], v_syms[5]]);
  if v_res ->> 'reason' is distinct from 'claim_locked' then v_fail := v_fail || ' n:not-locked(' || v_res::text || ')'; end if;
  perform set_config('role', 'postgres', true);
  select string_agg(c.symbol, ',' order by c.claim_order) into v_txt
    from public.claims c where c.league_id = v_league and c.user_id = v_p and c.status = 'pending';
  if v_txt is distinct from v_syms[3] || ',' || v_syms[2] || ',' || v_syms[4] || ',' || v_syms[5] then
    v_fail := v_fail || ' n:order-changed(' || coalesce(v_txt, 'null') || ')';
  end if;

  -- o. The commit (service_role), on P's four claims due by v_run + 1:
  --    a changed place is claims_changed (detail claim_order); a VOID with no won claim of P selling the
  --    same stock in the plan is bad_plan (detail void). Nothing is written by either.
  select coalesce(jsonb_agg(c.id order by c.id), '[]'::jsonb) into v_ids
    from public.claims c where c.league_id = v_league and c.status = 'pending' and c.run_date <= v_run + 1;
  select coalesce(jsonb_object_agg(c.id::text, c.claim_order), '{}'::jsonb) into v_corders
    from public.claims c where c.league_id = v_league and c.status = 'pending' and c.run_date <= v_run + 1;
  select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'position', w.position) order by w.position), '[]'::jsonb)
    into v_order from public.waiver_order w where w.league_id = v_league;
  v_plan := jsonb_build_object(
    'claim_ids', v_ids, 'claim_orders', v_corders, 'order', v_order, 'steps', '[]'::jsonb,
    'outcomes', (select jsonb_agg(jsonb_build_object('claim_id', c.id,
                                    'status', case when c.symbol = v_syms[4] then 'void' else 'failed' end,
                                    'reason', case when c.symbol = v_syms[4] then 'sale_used' else 'effect_test' end,
                                    'detail', '{}'::jsonb))
                   from public.claims c where c.id in (select x::uuid from jsonb_array_elements_text(v_ids) x)));
  perform set_config('role', 'service_role', true);
  v_res := public.commit_claims_run(v_league, v_run + 1, v_plan);
  if v_res ->> 'detail' is distinct from 'void' then v_fail := v_fail || ' o:unbacked-void(' || v_res::text || ')'; end if;
  v_res := public.commit_claims_run(v_league, v_run + 1,
             jsonb_set(v_plan, '{claim_orders}', (select jsonb_object_agg(k, 5) from jsonb_object_keys(v_corders) k)));
  if v_res ->> 'reason' is distinct from 'claims_changed' or v_res ->> 'detail' is distinct from 'claim_order' then
    v_fail := v_fail || ' o:order-cas(' || v_res::text || ')';
  end if;
  perform set_config('role', 'postgres', true);
  select count(*) into v_n from public.claims where league_id = v_league and user_id = v_p and status = 'pending';
  if v_n <> 4 then v_fail := v_fail || ' o:wrote(' || v_n || ')'; end if;

  -- p. Claims report: FILLED claims only, with the place stored at the run. P's v_syms[3] claim is made
  --    'won' by hand (as the owner) with a stored place of 2; the order row says something else.
  --    Filled on v_past itself: 20270104000000 lists a claim under the Eastern date it filled.
  update public.claims
     set status = 'won', pending_slot = null, buy_trade_id = gen_random_uuid(),
         resolved_at = (v_past + time '12:00') at time zone 'America/New_York',
         outcome = '{"position": 2, "served": 1}'::jsonb
   where league_id = v_league and user_id = v_p and status = 'pending' and symbol = v_syms[3]
  returning id into v_won;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_q, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_q, true);
  select string_agg(r.symbol || '@' || r.position || '#' || r.served, ',') into v_txt
    from public.get_claims_report(v_league, v_past) r;
  if v_txt is distinct from v_syms[3] || '@2#1' then v_fail := v_fail || ' p:report-q(' || coalesce(v_txt, 'none') || ')'; end if;
  --    The claimant reads the same: their pending (and earlier failed / cancelled) claims never appear.
  perform set_config('request.jwt.claims', json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_p, true);
  select count(*) into v_n from public.get_claims_report(v_league, v_past) r where r.symbol <> v_syms[3];
  if v_n <> 0 then v_fail := v_fail || ' p:report-shows-unfilled(' || v_n || ')'; end if;
  select count(*) into v_n from public.get_claims_report(v_league, v_run);
  if v_n <> 0 then v_fail := v_fail || ' p:report-shows-failed(' || v_n || ')'; end if;
  --    (20261212500000, A) The day picker: the day of the fill, other claims of that day still
  --    pending (the PARTIAL day), is listed; v_run (only failed claims) and v_run + 1 (nothing filled)
  --    are not; every listed day has a fill, counted as the owner (P's RLS hides others' claims).
  select count(*) into v_n from public.get_claims_report_days(v_league) d where d.run_date = v_past;
  if v_n <> 1 then v_fail := v_fail || ' p:days-misses-fill-day(' || v_n || ')'; end if;
  select count(*) into v_n from public.get_claims_report_days(v_league) d where d.run_date in (v_run, v_run + 1);
  if v_n <> 0 then v_fail := v_fail || ' p:days-lists-unfilled-day(' || v_n || ')'; end if;
  select coalesce(array_agg(d.run_date), '{}') into v_days from public.get_claims_report_days(v_league) d;
  perform set_config('role', 'postgres', true);
  select count(*) into v_n from unnest(v_days) x(day)
   where not exists (select 1 from public.claims c where c.league_id = v_league and c.status = 'won'
                      -- the fill's Eastern date; before 20270104000000, the run date
                      and x.day in (c.run_date, (c.resolved_at at time zone 'America/New_York')::date));
  if v_n <> 0 then v_fail := v_fail || ' p:days-without-fill(' || v_n || ')'; end if;
  perform set_config('role', 'authenticated', true);

  -- q. Activity: only the league's trades (no draft pick), newest first, at most the page size.
  --    (20261212500000, D) Two trades with NO time (as the owner): paging by (created_at, id) walks
  --    the whole feed, NULL tail included, once, and stops.
  perform set_config('role', 'postgres', true);
  insert into public.trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
  values (v_league, v_p::uuid, v_syms[6], 'buy', 1, 1, 1, null), (v_league, v_p::uuid, v_syms[6], 'sell', 1, 1, 1, null);
  select count(*) into v_i from public.trades where league_id = v_league;
  perform set_config('role', 'authenticated', true);
  v_page := 0;
  loop
    v_page := v_page + 1;
    exit when v_page > v_i / 100 + 3;
    select count(*), (array_agg(r.created_at order by r.k desc))[1], (array_agg(r.id order by r.k desc))[1],
           v_seen || coalesce(array_agg(r.id), '{}')
      into v_n, v_cur_at, v_cur_id, v_seen
      from public.get_league_activity(v_league, v_cur_at, v_cur_id, 100)
           with ordinality as r(id, user_id, symbol, action, quantity, price, total_value, created_at, k);
    exit when v_n = 0;
  end loop;
  if v_page > v_i / 100 + 3 then v_fail := v_fail || ' q:pages-forever'; end if;
  if cardinality(v_seen) <> v_i or (select count(distinct x) from unnest(v_seen) x) <> v_i then
    v_fail := v_fail || ' q:paging(' || cardinality(v_seen) || ' rows, ' || v_i || ' trades)';
  end if;
  select count(*) into v_n from public.get_league_activity(v_league) r
   where not exists (select 1 from public.trades t where t.id = r.id and t.league_id = v_league);
  if v_n <> 0 then v_fail := v_fail || ' q:not-a-trade(' || v_n || ')'; end if;
  select count(*) into v_n from public.get_league_activity(v_league) r
   where exists (select 1 from public.drafts d where d.id::text = r.id::text);
  if v_n <> 0 then v_fail := v_fail || ' q:draft-pick(' || v_n || ')'; end if;
  select count(*) into v_n from (
    select r.created_at, r.id, lag(r.created_at) over (order by r.k) pc, lag(r.id) over (order by r.k) pi
      from public.get_league_activity(v_league, null, null, 100)
           with ordinality as r(id, user_id, symbol, action, quantity, price, total_value, created_at, k)) x
   where x.pc is not null and (coalesce(x.created_at, '-infinity'), x.id) > (coalesce(x.pc, '-infinity'), x.pi);
  if v_n <> 0 then v_fail := v_fail || ' q:not-newest-first(' || v_n || ')'; end if;
  perform set_config('role', 'postgres', true);
  select least(count(*), 50) into v_n from public.trades where league_id = v_league;
  perform set_config('role', 'authenticated', true);
  if (select count(*) from public.get_league_activity(v_league)) <> v_n then v_fail := v_fail || ' q:page-size'; end if;

  -- r. Members only: a signed-in stranger reads nothing from either; anon cannot call them.
  perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_stranger, true);
  if (select count(*) from public.get_claims_report(v_league, v_past)) <> 0 then v_fail := v_fail || ' r:stranger-report'; end if;
  if (select count(*) from public.get_league_activity(v_league)) <> 0 then v_fail := v_fail || ' r:stranger-activity'; end if;
  if (select count(*) from public.get_claims_report_days(v_league)) <> 0 then v_fail := v_fail || ' r:stranger-days'; end if;
  --    (20261212500000, E) An ACTIVE seat: Q reads all three while live, nothing once the seat is
  --    hidden (left) or deleted (as the owner, rolled back with the rest).
  perform set_config('request.jwt.claims', json_build_object('sub', v_q, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_q, true);
  for v_i in 1..3 loop
    perform set_config('role', 'postgres', true);
    update public.league_members
       set hidden_at = case when v_i = 2 then now() end, deleted_at = case when v_i = 3 then now() end
     where league_id = v_league and user_id = v_q;
    perform set_config('role', 'authenticated', true);
    select (select count(*) from public.get_league_activity(v_league))
         + (select count(*) from public.get_claims_report(v_league, v_past))
         + (select count(*) from public.get_claims_report_days(v_league)) into v_n;
    if v_i = 1 and v_n < 3 then v_fail := v_fail || ' r:live-seat-refused(' || v_n || ')'; end if;
    if v_i = 2 and v_n <> 0 then v_fail := v_fail || ' r:hidden-seat-reads(' || v_n || ')'; end if;
    if v_i = 3 and v_n <> 0 then v_fail := v_fail || ' r:deleted-seat-reads(' || v_n || ')'; end if;
  end loop;
  perform set_config('role', 'postgres', true);
  update public.league_members set hidden_at = null, deleted_at = null where league_id = v_league and user_id = v_q;
  perform set_config('role', 'anon', true);
  begin
    perform public.get_league_activity(v_league);
    v_fail := v_fail || ' r:anon-activity';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.get_claims_report(v_league, v_past);
    v_fail := v_fail || ' r:anon-report';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.get_claims_report_days(v_league);
    v_fail := v_fail || ' r:anon-days';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_claim_order(v_league, array[]::text[]);
    v_fail := v_fail || ' r:anon-reorder';
  exception when insufficient_privilege then null;
  end;
  perform set_config('role', 'postgres', true);

  -- s. GRANTS, by proacl, exactly (the A2 assertion, inside the verdict), and by calling as the roles
  --    that must be refused: authenticated cannot read the run's state; service_role cannot call the
  --    member functions (they read auth.uid(); the run has no use for them).
  select count(*) into v_n
    from (values ('_is_active_member', '{postgres=X/postgres}'),
                 ('claims_before_insert', '{postgres=X/postgres}'),
                 ('claims_before_update', '{postgres=X/postgres}'),
                 ('claims_close_order_gap', '{postgres=X/postgres}'),
                 ('cancel_claim', '{postgres=X/postgres,authenticated=X/postgres}'),
                 ('get_claims_report', '{postgres=X/postgres,authenticated=X/postgres}'),
                 ('get_claims_report_days', '{postgres=X/postgres,authenticated=X/postgres}'),
                 ('get_league_activity', '{postgres=X/postgres,authenticated=X/postgres}'),
                 ('place_claim', '{postgres=X/postgres,authenticated=X/postgres}'),
                 ('set_claim_order', '{postgres=X/postgres,authenticated=X/postgres}'),
                 ('claims_run_state', '{postgres=X/postgres,service_role=X/postgres}'),
                 ('commit_claims_run', '{postgres=X/postgres,service_role=X/postgres}')) as e(proname, want)
   where (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = e.proname
             and p.proacl::text = e.want and p.prosecdef
             and p.proconfig::text = '{"search_path=public, pg_temp"}') <> 1;
  if v_n <> 0 then v_fail := v_fail || ' s:proacl(' || v_n || ' of 12 not exact)'; end if;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_p, true);
  begin
    perform public.claims_run_state(v_league, v_run);
    v_fail := v_fail || ' s:member-reads-run-state';
  exception when insufficient_privilege then null;
  end;
  perform set_config('role', 'service_role', true);
  begin
    perform public.set_claim_order(v_league, array[]::text[]);
    v_fail := v_fail || ' s:service-reorder';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.get_league_activity(v_league);
    v_fail := v_fail || ' s:service-activity';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.get_claims_report(v_league, v_past);
    v_fail := v_fail || ' s:service-report';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.get_claims_report_days(v_league);
    v_fail := v_fail || ' s:service-days';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cancel_claim(v_league, v_syms[1]);
    v_fail := v_fail || ' s:service-cancel';
  exception when insufficient_privilege then null;
  end;
  perform set_config('role', 'postgres', true);

  if v_fail = '' then
    raise exception 'PASS: CLAIMS EFFECT TEST (league %, market %; 20261212300000 order, void, reads + 20261212500000 fixes included) -- rolled back', v_league, v_mkt;
  end if;
  raise exception 'FAIL: CLAIMS EFFECT TEST:%', v_fail;
end $$;
