-- ============================================================================
-- CLAIMS WAIT FOR A PRICE, THE DATABASE PART: POST-PUSH CHECKS
-- (supabase/migrations/20270103000000_claims_wait_at_open.sql, 20270103000001_schedule_claims_run_waiting.sql)
--
-- HUMAN ACTIONS (Giorgio), in the Supabase SQL editor, right after the real `supabase db push`:
--   WHEN to push: the market closed under the regular schedule, Tuesday to Thursday, after 1:00 PM PT and
--   before 5:00 PM PT. Never near an open, the claims run, or the Friday close and Saturday heal.
--   A push stopped by a deadlock (40P01) with the every-minute jobs has changed nothing: run it again.
--   1. Run the QUERY (part 1). It only reads. The result is ONE JSON cell: "pass" must be true.
--   2. Run the EFFECT BLOCK (part 2) by itself, in the same hours. It always ends in an error, so nothing it
--      does is kept: the error must start "PASS". For the second it runs it holds one league's claims and
--      today's calendar row.
--   3. Re-capture docs/architecture/db-snapshot.json (docs/architecture/db-snapshot.sql), then
--      `node scripts/gen-architecture.mjs`.
--
-- supabase/tests/claims_wait_checks.pglite.test.ts runs both parts on the whole migration chain.
--
-- WHAT THE QUERY SHOULD SAY ("pass" covers every line but the last two)
--   recorded            2      both migrations are in schema_migrations
--   columns             11     3 new on claims, 8 on claims_runs
--   constraints         5      the four new CHECKs on claims and repair_log's kinds (the two new and the three
--                              old), each with exactly the definition pushed, all validated
--   functions           nine rows. overloads 1, config search_path=public, pg_temp, and
--                         proacl  {postgres=X/postgres,service_role=X/postgres} for claims_hold_active,
--                                 claims_run_day, claims_run_state, claims_trade_hold, commit_claims_run;
--                                 {postgres=X/postgres} for the other four
--                         definer true for all but _claims_wait_stale_leagues
--                         new_body true: prod holds this migration's body (lines of its code, looked for with
--                                 comments taken out and spacing evened). claims_hold_active was not changed: null there.
--   claims_access       authenticated reads claims by column: table_select false, wrong_columns null (every
--                       column readable but wait_reason: claims are blind), can_write false; anon false;
--                       service_role true
--   cron                one claims_run job, every minute, active, its whole command as pushed (spacing aside)
--   waiting_claims      information: 0 until the claims-run that can make a claim wait is deployed
--   stalls              information: claims_wait_stale rows still open. 0 until then.
-- ============================================================================

-- ---- 1. THE QUERY (read-only) ----
WITH expected_functions(name, sig, acl, definer, code) AS (
  VALUES
    ('_claims_move_league', 'public._claims_move_league(uuid,text,date,date,date,timestamptz)', 'owner', true,
      ARRAY['stage = ''queued'', waiting_since = null, wait_reason = null', 'select ''claims_carried_no_price'', p_league_id']),
    ('_claims_wait_stale_leagues', 'public._claims_wait_stale_leagues(timestamptz)', 'owner', false,
      ARRAY['p_now >= r.wait_bad_since + interval ''5 minutes''']),
    ('claims_before_update', 'public.claims_before_update()', 'owner', true,
      ARRAY['new.stage := ''queued''', 'new.wait_reason := null']),
    ('claims_hold_active', 'public.claims_hold_active(uuid)', 'service', true, NULL),
    ('claims_run_check', 'public.claims_run_check(timestamptz)', 'owner', true,
      ARRAY['set worked = x.today and x.clean_pass', 'select ''claims_wait_stale'', l.league_id', 'return v_n + v_stale;']),
    ('claims_run_day', 'public.claims_run_day()', 'service', true,
      ARRAY['''waiting'', v_waiting, ''schedule'', v_mkt.schedule', '''regular_open_at'', v_reg.opens_at']),
    ('claims_run_state', 'public.claims_run_state(uuid,date)', 'service', true,
      ARRAY['''stage'', c.stage, ''waiting_since'', c.waiting_since, ''wait_reason'', c.wait_reason', '''wait_detail'', coalesce(']),
    ('claims_trade_hold', 'public.claims_trade_hold(uuid,text,text,text)', 'service', true,
      ARRAY['c.sell_symbol = upper(btrim(p_sell_symbol))) then v_waiting := ''sale''; elsif', 'c.wait_reason = ''price''', '''waiting'', v_waiting)']),
    ('commit_claims_run', 'public.commit_claims_run(uuid,date,jsonb)', 'service', true,
      ARRAY['if v_status = ''wait'' then', '''reason'', ''window_closed''', '''fill'', v_fill, ''waited_since'', v_claim.waiting_since',
            'claims_waiting   = v_waiting'])
),
functions AS (
  SELECT e.name,
         (SELECT count(*) FROM pg_proc o WHERE o.pronamespace = 'public'::regnamespace AND o.proname = e.name) AS overloads,
         p.proacl::text AS proacl, p.prosecdef AS definer, p.proconfig::text AS config,
         CASE WHEN e.code IS NOT NULL THEN coalesce(
           (SELECT bool_and(position(regexp_replace(c.line, '\s+', ' ', 'g')
                             IN regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g')) > 0) FROM unnest(e.code) c(line)), false)
         END AS new_body,
         coalesce(p.prosecdef = e.definer AND p.proconfig::text = '{"search_path=public, pg_temp"}'
           AND p.proacl::text = CASE e.acl WHEN 'service' THEN '{postgres=X/postgres,service_role=X/postgres}'
                                           ELSE '{postgres=X/postgres}' END, false) AS closed
    FROM expected_functions e
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.sig)
),
access AS (
  SELECT has_table_privilege('authenticated', 'public.claims', 'SELECT') AS table_select,
         (SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) FROM pg_attribute a
           WHERE a.attrelid = 'public.claims'::regclass AND a.attnum > 0 AND NOT a.attisdropped
             AND has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT') <> (a.attname <> 'wait_reason')) AS wrong_columns,
         has_any_column_privilege('authenticated', 'public.claims', 'INSERT, UPDATE')
           OR has_table_privilege('authenticated', 'public.claims', 'DELETE') AS can_write,
         has_any_column_privilege('anon', 'public.claims', 'SELECT, INSERT, UPDATE') AS anon,
         has_table_privilege('service_role', 'public.claims', 'SELECT') AS service_role
),
cron AS (
  SELECT count(*) AS jobs,
         coalesce(bool_and(j.schedule = '* * * * *' AND j.active), false) AS every_minute,
         coalesce(bool_and(btrim(regexp_replace(j.command, '\s+', ' ', 'g')) = btrim(regexp_replace($cmd$
  select net.http_post(
    url     := 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/claims-run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_apikey' limit 1)
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 180000
  )
  where exists (select 1 from public.claims_run_day() d
                 where (d ->> 'open')::boolean
                   and (jsonb_array_length(d -> 'due') > 0 or jsonb_array_length(d -> 'waiting') > 0));
  $cmd$, '\s+', ' ', 'g'))), false) AS command_as_pushed
    FROM cron.job j WHERE j.jobname = 'claims_run'
),
expected_constraints(tbl, name, def) AS (
  VALUES
    ('claims', 'claims_stage_check', $d$CHECK ((stage = ANY (ARRAY['queued'::text, 'waiting'::text])))$d$),
    ('claims', 'claims_wait_reason_check', $d$CHECK ((wait_reason = ANY (ARRAY['price'::text, 'claim_ahead'::text, 'own_claim'::text])))$d$),
    ('claims', 'claims_waiting_is_pending', $d$CHECK (((stage <> 'waiting'::text) OR (status = 'pending'::text)))$d$),
    ('claims', 'claims_waiting_shape', $d$CHECK ((((stage = 'waiting'::text) = (wait_reason IS NOT NULL)) AND ((stage = 'waiting'::text) = (waiting_since IS NOT NULL))))$d$),
    ('repair_log', 'repair_log_kind_check', $d$CHECK ((kind = ANY (ARRAY['claims_moved'::text, 'claims_run_late'::text, 'claims_move_failed'::text, 'claims_carried_no_price'::text, 'claims_wait_stale'::text])))$d$)
),
facts AS (
  SELECT
    (SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version IN ('20270103000000', '20270103000001')) AS recorded,
    (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (table_name = 'claims' AND column_name IN ('stage', 'waiting_since', 'wait_reason')
          OR table_name = 'claims_runs' AND column_name IN ('claims_waiting', 'wait_checked_at', 'wait_passes', 'wait_bad_passes',
               'wait_bad_since', 'wait_longest_gap', 'wait_longest_bad', 'wait_detail'))) AS columns,
    (SELECT count(*) FROM expected_constraints e
       JOIN pg_constraint c ON c.conrelid = to_regclass('public.' || e.tbl) AND c.conname = e.name
      WHERE pg_get_constraintdef(c.oid) = e.def) AS constraints
)
SELECT jsonb_build_object(
  -- coalesce: a NULL anywhere is a fail, never a blank.
  'pass', coalesce(f.recorded = 2 AND f.columns = 11 AND f.constraints = 5
          AND (SELECT count(*) = 9 AND bool_and(x.overloads = 1 AND x.closed AND (x.new_body OR x.name = 'claims_hold_active')) FROM functions x)
          AND NOT a.table_select AND a.wrong_columns IS NULL AND NOT a.can_write AND NOT a.anon AND a.service_role
          AND c.jobs = 1 AND c.every_minute AND c.command_as_pushed, false),
  'recorded', f.recorded,
  'columns', f.columns,
  'constraints', f.constraints,
  'functions', (SELECT jsonb_agg(to_jsonb(x) - 'closed' ORDER BY x.name) FROM functions x),
  'claims_access', to_jsonb(a),
  'cron', to_jsonb(c),
  'waiting_claims', (SELECT count(*) FROM public.claims WHERE stage = 'waiting'),
  'stalls', (SELECT count(*) FROM public.repair_log WHERE kind = 'claims_wait_stale' AND worked IS NULL)
) AS check_result
  FROM facts f, access a, cron c;

-- ---- 2. EFFECT BLOCK ----
-- NOT read-only, but it ALWAYS ends in RAISE, so everything it writes is rolled back. Run it by itself.
-- In one unfinished drafted league with two active signed-in members (P, Q) and no pending claims, and with
-- today's session made to run all day inside this transaction only:
--   a. two claims of P and one of Q wait after the open pass; the hold lifts; the league is listed as waiting;
--      claims_run_day and claims_run_state answer with every key claims-run reads
--   b. P reads their own claims as the app does, and `stage`; wait_reason and select * are refused; Q reads
--      none of P's
--   c. a 'wait' with no `why` is refused
--   d. a wait pass ends Q's claim and leaves P's waiting, and writes its record
--   e. a live buy of the stock P waits for is blocked, and P's own live sale of the claim's sale stock; a swap
--      that is both answers 'sale' (with 'buy' it would tell P which stocks are claimed)
--   f. six minutes with no pass is a stall
--   g. after the close a wait pass is refused, and P's claims move to the next session as ordinary claims,
--      with the carry logged
-- Not covered here: a claim that fills (it would need a price and a trade). The tests cover it.
-- EXPECT: ERROR: PASS -- claims wait effect test, rolled back
-- Every test in it is written so that a NULL (a key missing from a reply) fails.
-- "FAIL -- ..." names the lines that went wrong. "SETUP FAIL -- ..." tested nothing and says what is missing.
do $$
declare
  v_league uuid;
  v_p      text;
  v_q      text;
  v_ids    text[];
  v_syms   text[];
  v_day    date := (now() at time zone 'America/New_York')::date;
  v_c      uuid[];
  v_plan   jsonb;
  v_res    jsonb;
  v_txt    text;
  v_n      int;
  v_fail   text := '';
begin
  insert into public.market_calendar (session_date, open_et, close_et) values (v_day, '00:00', '23:59')
  on conflict (session_date) do update set open_et = excluded.open_et, close_et = excluded.close_et;
  select concat_ws(' ', s.schedule, s.status, s.trading_day) into v_txt from public.trading_window_status(now()) s;
  if v_txt is distinct from 'regular open ' || v_day then
    raise exception 'SETUP FAIL -- the trading window reads "%" with today''s session made to run all day: check trading_schedule_in_force and market_calendar_coverage', coalesce(v_txt, 'null');
  end if;

  select l.id into v_league
    from public.leagues l
   where l.draft_status = 'completed' and l.season_status is distinct from 'completed'
     and not exists (select 1 from public.claims c where c.league_id = l.id and c.status = 'pending')
     and (select count(*) from public.league_members m
           where m.league_id = l.id and m.hidden_at is null and m.deleted_at is null
             and m.user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') >= 2
   order by l.id limit 1;
  if v_league is null then
    raise exception 'SETUP FAIL -- no drafted, unfinished league with two active signed-in members and no pending claims';
  end if;
  select array_agg(m.user_id order by m.user_id) into v_ids
    from public.league_members m
   where m.league_id = v_league and m.hidden_at is null and m.deleted_at is null
     and m.user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_p := v_ids[1];
  v_q := v_ids[2];
  select array_agg(s.symbol order by s.symbol) into v_syms
    from (select y.symbol from public.symbols y
           where y.is_draftable is true and y.symbol = upper(y.symbol) and length(y.symbol) between 1 and 12
             and not exists (select 1 from public.league_held_positions(v_league) h where h.symbol = y.symbol)
           order by y.symbol limit 4) s;
  if coalesce(cardinality(v_syms), 0) < 4 then
    raise exception 'SETUP FAIL -- fewer than 4 free draftable symbols';
  end if;

  -- P: stock 1 with cash, then stock 2 paid by selling stock 4. Q: stock 3.
  delete from public.claims_runs r where r.league_id = v_league and r.run_date = v_day;
  insert into public.claims (league_id, user_id, symbol, funded_by, run_date) values (v_league, v_p, v_syms[1], 'cash', v_day);
  insert into public.claims (league_id, user_id, symbol, sell_symbol, funded_by, run_date) values (v_league, v_p, v_syms[2], v_syms[4], 'sale', v_day);
  insert into public.claims (league_id, user_id, symbol, funded_by, run_date) values (v_league, v_q, v_syms[3], 'cash', v_day);
  select array_agg(c.id order by array_position(v_syms, c.symbol)) into v_c
    from public.claims c where c.league_id = v_league and c.status = 'pending';

  -- a.
  perform set_config('role', 'service_role', true);
  v_res := public.claims_run_day();
  if (v_res -> 'due' ? v_league::text) is not true then v_fail := v_fail || ' a:not-due'; end if;
  if (v_res -> 'waiting' ? v_league::text) is not false then v_fail := v_fail || ' a:waiting-before-the-run'; end if;
  if (v_res ->> 'open') is distinct from 'true' or (v_res ->> 'session_date') is distinct from v_day::text
     or (v_res ->> 'schedule') is distinct from 'regular'
     or (v_res ->> 'session_open_at')::timestamptz is distinct from (v_day + time '00:00') at time zone 'America/New_York'
     or (v_res ->> 'regular_open_at')::timestamptz is distinct from (v_day + time '00:00') at time zone 'America/New_York'
     or (v_res ->> 'regular_close_at')::timestamptz is distinct from (v_day + time '23:59') at time zone 'America/New_York' then
    v_fail := v_fail || ' a:run-day(' || coalesce(v_res::text, 'null') || ')';
  end if;
  v_res := public.claims_run_state(v_league, v_day);
  if (v_res ->> 'already_ran') is distinct from 'false' or (v_res -> 'wait_detail') is distinct from '{}'::jsonb
     or (select count(*) from jsonb_array_elements(v_res -> 'claims') c
          where c ->> 'id' = any (v_c::text[]) and c ->> 'claim_order' is not null and c ->> 'stage' = 'queued' and c -> 'waiting_since' = 'null'::jsonb and c -> 'wait_reason' = 'null'::jsonb) <> 3 then
    v_fail := v_fail || ' a:run-state(' || coalesce(v_res::text, 'null') || ')';
  end if;
  v_plan := jsonb_build_object(
    'claim_ids', to_jsonb(v_c), 'order', v_res -> 'order', 'steps', '[]'::jsonb,
    'claim_orders', (select jsonb_object_agg(c ->> 'id', c -> 'claim_order') filter (where c ->> 'id' is not null) from jsonb_array_elements(v_res -> 'claims') c),
    'outcomes', jsonb_build_array(
      jsonb_build_object('claim_id', v_c[1], 'status', 'wait', 'why', 'price'),
      jsonb_build_object('claim_id', v_c[2], 'status', 'wait', 'why', 'own_claim'),
      jsonb_build_object('claim_id', v_c[3], 'status', 'wait', 'why', 'price')));
  v_res := public.commit_claims_run(v_league, v_day, v_plan);
  if v_res is distinct from '{"ok": true, "won": 0, "lost": 0, "failed": 0, "missed": 0, "void": 0}'::jsonb then
    v_fail := v_fail || ' a:open-commit(' || coalesce(v_res::text, 'null') || ')';
  end if;
  if public.claims_hold_active(v_league) is distinct from false then v_fail := v_fail || ' a:still-held'; end if;
  v_res := public.claims_run_day();
  if (v_res -> 'due' ? v_league::text) is not false or (v_res -> 'waiting' ? v_league::text) is not true then
    v_fail := v_fail || ' a:not-listed-waiting';
  end if;
  v_res := public.claims_run_state(v_league, v_day);
  select string_agg(concat_ws(' ', c ->> 'stage', c ->> 'wait_reason', case when c ->> 'waiting_since' is not null then 'since' end), ', '
                    order by array_position(v_c, (c ->> 'id')::uuid)) into v_txt
    from jsonb_array_elements(v_res -> 'claims') c;
  if (v_res ->> 'already_ran') is distinct from 'true' or v_txt is distinct from 'waiting price since, waiting own_claim since, waiting price since' then
    v_fail := v_fail || ' a:run-state-waiting(' || coalesce(v_txt, 'null') || ')';
  end if;
  -- The rest builds on this part.
  if v_fail is distinct from '' then
    raise exception 'FAIL --%', coalesce(v_fail, ' (a report was null)');
  end if;

  -- b.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_p, true);
  select string_agg(x.symbol, ',') into v_txt
    from (select symbol, sell_symbol, run_date, claim_order from public.claims
           where league_id = v_league and status = 'pending' order by claim_order) x;
  if v_txt is distinct from v_syms[1] || ',' || v_syms[2] then v_fail := v_fail || ' b:app-read(' || coalesce(v_txt, 'null') || ')'; end if;
  select count(*) into v_n from public.claims where league_id = v_league and stage = 'waiting' and waiting_since is not null;
  if v_n <> 2 then v_fail := v_fail || ' b:stage(' || v_n || ')'; end if;
  begin
    perform wait_reason from public.claims where league_id = v_league;
    v_fail := v_fail || ' b:wait-reason-readable';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'select * from public.claims limit 1';
    v_fail := v_fail || ' b:select-star-allowed';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_q, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_q, true);
  select count(*) into v_n from public.claims where league_id = v_league and user_id <> v_q;
  if v_n <> 0 then v_fail := v_fail || ' b:q-sees-p(' || v_n || ')'; end if;
  begin
    perform public.claims_trade_hold(v_league, v_q, v_syms[1], null);
    v_fail := v_fail || ' b:hold-callable-by-member';
  exception when insufficient_privilege then null;
  end;

  -- c, d.
  perform set_config('role', 'service_role', true);
  v_plan := v_plan || '{"pass": "wait", "bad_pass": true, "wait_detail": {"no_price": 1}}'::jsonb;
  v_res := public.commit_claims_run(v_league, v_day, v_plan #- '{outcomes,0,why}');
  if v_res ->> 'detail' is distinct from 'outcomes' then v_fail := v_fail || ' c:no-why(' || coalesce(v_res::text, 'null') || ')'; end if;
  v_plan := jsonb_set(v_plan, '{outcomes,2}', jsonb_build_object('claim_id', v_c[3], 'status', 'failed', 'reason', 'effect_test'));
  v_res := public.commit_claims_run(v_league, v_day, v_plan);
  if v_res is distinct from '{"ok": true, "won": 0, "lost": 0, "failed": 1, "missed": 0, "void": 0}'::jsonb then
    v_fail := v_fail || ' d:wait-commit(' || coalesce(v_res::text, 'null') || ')';
  end if;
  perform set_config('role', 'postgres', true);
  select concat_ws(' ', r.claims_waiting, r.claims_failed, r.wait_passes, r.wait_bad_passes, r.wait_bad_since is not null, r.wait_detail)
    into v_txt from public.claims_runs r where r.league_id = v_league and r.run_date = v_day;
  if v_txt is distinct from '2 1 1 1 t {"no_price": 1}' then v_fail := v_fail || ' d:record(' || coalesce(v_txt, 'null') || ')'; end if;
  select string_agg(concat_ws(' ', c.status, c.stage, coalesce(c.wait_reason, '-')), ', ' order by array_position(v_c, c.id)) into v_txt
    from public.claims c where c.id = any (v_c);
  if v_txt is distinct from 'pending waiting price, pending waiting own_claim, failed queued -' then
    v_fail := v_fail || ' d:claims(' || coalesce(v_txt, 'null') || ')';
  end if;

  -- e.
  perform set_config('role', 'service_role', true);
  select string_agg(t.r::text, ' ' order by t.i) into v_txt
    from (values (1, public.claims_trade_hold(v_league, v_q, v_syms[1], null)),
                 (2, public.claims_trade_hold(v_league, v_p, null, v_syms[4])),
                 (3, public.claims_trade_hold(v_league, v_q, v_syms[2], v_syms[4])),
                 (4, public.claims_trade_hold(v_league, v_p, v_syms[1], v_syms[4]))) t(i, r);
  if v_txt is distinct from '{"hold": false, "waiting": "buy"} {"hold": false, "waiting": "sale"} {"hold": false, "waiting": null} {"hold": false, "waiting": "sale"}' then
    v_fail := v_fail || ' e:trade-hold(' || coalesce(v_txt, 'null') || ')';
  end if;

  -- f.
  perform set_config('role', 'postgres', true);
  if exists (select 1 from public._claims_wait_stale_leagues(now()) l where l.league_id = v_league) then v_fail := v_fail || ' f:stale-at-once'; end if;
  select l.cause into v_txt from public._claims_wait_stale_leagues(now() + interval '6 minutes') l where l.league_id = v_league;
  if v_txt is distinct from 'no_pass' then v_fail := v_fail || ' f:not-stale(' || coalesce(v_txt, 'null') || ')'; end if;

  -- g. Today's session, ended a minute ago.
  update public.market_calendar set close_et = ((now() - interval '1 minute') at time zone 'America/New_York')::time where session_date = v_day;
  v_plan := v_plan || jsonb_build_object('claim_ids', to_jsonb(v_c[1:2]), 'outcomes', (v_plan -> 'outcomes') - 2,
                                         'claim_orders', (v_plan -> 'claim_orders') - v_c[3]::text);
  v_res := public.commit_claims_run(v_league, v_day, v_plan);
  if v_res ->> 'reason' is distinct from 'window_closed' then v_fail := v_fail || ' g:after-close(' || coalesce(v_res::text, 'null') || ')'; end if;
  perform public.claims_move_unrun_league(v_league, now());
  select count(*) into v_n from public.claims c
   where c.id = any (v_c[1:2]) and c.status = 'pending' and c.stage = 'queued' and c.wait_reason is null and c.waiting_since is null and c.run_date > v_day;
  if v_n <> 2 then v_fail := v_fail || ' g:carried(' || v_n || ')'; end if;
  select g.detail ->> 'claims' into v_txt from public.repair_log g
   where g.kind = 'claims_carried_no_price' and g.league_id = v_league and g.trading_day = v_day;
  if v_txt is distinct from '2' then v_fail := v_fail || ' g:carry-log(' || coalesce(v_txt, 'null') || ')'; end if;

  if v_fail is distinct from '' then
    raise exception 'FAIL --%', coalesce(v_fail, ' (a report was null)');
  end if;
  raise exception 'PASS -- claims wait effect test, rolled back';
end;
$$;
