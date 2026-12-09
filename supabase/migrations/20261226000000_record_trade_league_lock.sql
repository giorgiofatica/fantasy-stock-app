-- ============================================================================
-- record_trade_atomic takes the league row (FOR KEY SHARE) BEFORE 'record-trade:'
-- ============================================================================
-- Found during the commit_claims_run lock-order work (PR #707, 20261225000000).
--
-- THE CYCLE. record_trade_atomic (20261207000000) took the advisory lock
-- 'record-trade:L' first, and its trades INSERT then took FOR KEY SHARE on the
-- league row through the foreign key trades.league_id -> leagues (20250118000000).
-- complete_league_season (20261115000007) takes the league row FOR UPDATE and THEN
-- 'record-trade:L'. FOR UPDATE conflicts with FOR KEY SHARE, so:
--   T (record_trade_atomic, league L)       C (complete_league_season, L)
--   advisory record-trade:L          (held)
--                                           select ... from leagues where id = L for update   (held)
--                                           advisory record-trade:L -> waits for T
--   insert into trades
--     -> FOR KEY SHARE on L: waits for C:  DEADLOCK (40P01)
-- Postgres aborts one of them after deadlock_timeout: the trade fails, or the season
-- completion does (process-week-results' heal retries it on its next run).
-- 20261115000007's comment said record_trade_atomic "never waits on the row lock"; it
-- missed the foreign key. How reachable: C runs only for a league whose final is
-- scored, and by then record_trade_atomic's date gate (20261207000000) refuses most
-- trades BEFORE the INSERT, so the window is narrow (a schedule with a NULL week_end,
-- no playoff rows, a heal or a manual call while trading is still open). Latent, not
-- observed; the fix is one indexed row lock and removes the cycle for good.
--
-- THE FIX. One statement, marked "20261226000000", right before the advisory lock:
--   perform 1 from public.leagues l where l.id = p_league_id for key share;
-- The order is now the same in both functions: the league row, then 'record-trade:L'.
-- A trade that meets a completion waits at the league row while holding NOTHING, then
-- reads season_status on a fresh snapshot under the advisory lock and refuses
-- (season_completed). Or the trade holds the key share and C's FOR UPDATE waits until
-- the trade commits. The INSERT's own foreign-key check then finds the key share
-- already held by this transaction and does not wait.
--
-- EVERY HOLDER OF 'record-trade:L' (grep "record-trade:" in supabase/migrations/):
--   * record_trade_atomic itself (this file);
--   * complete_league_season: league FOR UPDATE, then the advisory key (the same order);
--   * commit_claims_run, which reaches the key only INSIDE record_trade_atomic, and since
--     20261225000000 takes the league FOR KEY SHARE before every other lock.
-- None of them, once holding 'record-trade:L', later asks for the league FOR UPDATE,
-- FOR NO KEY UPDATE or DELETE: record_trade_atomic only reads leagues; the commit
-- writes no leagues row; complete_league_season's UPDATE leagues is on the row it
-- already holds FOR UPDATE. The trades AFTER INSERT trigger (watchlist_leaves_on_holding)
-- deletes watchlist rows with SKIP LOCKED and swallows its errors. So taking the league
-- ahead of the key adds no cycle.
--
-- WHAT FOR KEY SHARE BLOCKS. Only FOR UPDATE and DELETE of that leagues row (and an
-- UPDATE that changes a unique column, leagues.invite_code, which takes FOR UPDATE).
-- Not the app's ordinary leagues UPDATEs (they take FOR NO KEY UPDATE), not other
-- trades (key shares are compatible). Every trade that reached the INSERT already took
-- this exact lock; it is now taken a few statements earlier, and also on the refusals
-- that come after the advisory lock.
--
-- COST ON THE TRADE PATH: one primary-key lookup on leagues and one tuple lock, per
-- call. The INSERT's foreign-key check finds the lock already held and writes nothing
-- more, so the net cost is roughly one extra index probe (microseconds), against a
-- function that already counts the league's trades and drafts under its lock.
-- lock_timeout = '5s' (unchanged) bounds this wait as it bounded the advisory one.
-- PRIVILEGE NOTE: record_trade_atomic is SECURITY INVOKER, called as service_role, and
-- a row lock needs UPDATE privilege on leagues (prod: service_role=arwdDxtm, the
-- 2026-12-09 db-snapshot). Revoking UPDATE on leagues from service_role would break trades.
--
-- BODIES. record_trade_atomic: 20261207000000's, byte for byte, plus the statement above
-- (with its comment) and one word in the next comment ("The ONE lock" -> "The ONE
-- advisory lock"). complete_league_season: 20261115000007's, byte for byte, except its
-- lock-order comment, corrected. Same signatures, volatility, security, proconfig.
--
-- GRANTS (CLAUDE.md "Postgres function grants"): CREATE OR REPLACE keeps the ACL; both
-- are restated exactly as their latest definitions did (revoked from PUBLIC, anon,
-- authenticated; granted to service_role). Expected proacl for BOTH, as prod has it
-- (2026-12-09 db-snapshot): {postgres=X/postgres,service_role=X/postgres}.
--
-- The CLI splitter: no bare "atomic" outside quotes (record_trade_atomic is always
-- quoted in code; see a02bf46).
--
-- HUMAN ACTIONS (Giorgio):
--   1. PUSH ORDER: after 20261225000000 (applied 2026-12-09). Nothing pending is older.
--   2. TIMING: push OUTSIDE Fri 21:15Z-22:15Z and the Saturday heal, the only times
--      complete_league_season runs (bar a manual call; make none during the push). The
--      market may be open. Why the window matters: CREATE OR REPLACE does not wait for
--      callers, so a trade already running when the push commits finishes on the OLD
--      body, still in the old order (advisory key, then the league key share at its
--      INSERT). For those milliseconds today's cycle is still possible against a
--      completion that starts then. Outside the completion windows nothing starts one.
--      No NEW cycle exists across the two bodies: old and new record_trade_atomic calls
--      meet only on key shares, which never block each other. If the old cycle did fire,
--      it is today's failure (Copilot on #715): one side gets 40P01, the heal retries the
--      completion, the trade can be retried. The complete_league_season change is a
--      comment, so the order of the two replacements does not matter.
--   3. From the deploy checkout only (CLAUDE.md): refresh local/deploy to origin/main,
--      `supabase db push --dry-run` (EXPECT exactly 20261226000000), then `supabase db push`.
--   4. POST-PUSH CHECKS: docs/security/2026-12-26-record-trade-league-lock-checks.sql in
--      the SQL editor, each statement on its own; every EXPECT line must hold.
--   5. Refresh docs/architecture/db-snapshot.json afterwards (grant/function change).
-- ============================================================================

create or replace function public."record_trade_atomic"(
  p_league_id          uuid,
  p_user_id            uuid,
  p_symbol             text,
  p_action             text,
  p_quantity           numeric,
  p_price              numeric,
  p_total_value        numeric,
  p_funded_by_trade_id uuid,
  p_seen_trade_ids     uuid[],
  p_seen_draft_ids     text[],
  p_rules              jsonb,
  p_slots              jsonb,
  p_slot_id            uuid default null  -- slotted-league BUY: the slot it takes
)
returns jsonb
language plpgsql
volatile          -- LOAD-BEARING: see "WHY THE CHECK SEES THE WINNER'S ROW"
security invoker
set search_path = public, pg_temp
set lock_timeout = '5s'  -- a stuck holder can't queue edge workers forever
as $$
declare
  v_league     record;
  v_n          bigint;
  v_seen       bigint;
  v_trade      trades%rowtype;
  v_constraint text;
  v_playoff_rows bigint;
  v_null_ends    bigint;
  v_season_end   timestamptz;
begin
  -- A JSON null that arrives as the jsonb literal 'null' (rather than SQL
  -- NULL) means "not given" -- a sell passes no rules/slots, and the meaning
  -- must not depend on how the transport binds JSON null.
  p_rules := nullif(p_rules, 'null'::jsonb);
  p_slots := nullif(p_slots, 'null'::jsonb);

  if p_league_id is null or p_user_id is null or p_symbol is null or p_action is null
     or p_seen_trade_ids is null or p_seen_draft_ids is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  -- A NULL element would make any "is this row in the seen set?" test NULL
  -- rather than false -- fail-OPEN. The arrays are built server-side from
  -- non-NULL ids, so this is a caller bug, refused outright.
  if array_position(p_seen_trade_ids, null) is not null
     or array_position(p_seen_draft_ids, null) is not null then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  if p_rules is not null and not (
       jsonb_typeof(p_rules) = 'object'
       and p_rules ?& array['stake_mode', 'budget_amount', 'notional_per_slot', 'num_rounds', 'allow_undraftable']
     ) then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  if p_slots is not null and (case
       when jsonb_typeof(p_slots) <> 'array' then true  -- CASE: never expand a non-array
       else exists (
         select 1 from jsonb_array_elements(p_slots) e
         where jsonb_typeof(e) <> 'object'
            or not (e ?& array['id', 'slot_index', 'slot_count', 'price_min', 'price_max', 'category_id'])
       )
     end) then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;

  -- A slot only ever rides on a BUY (trades_slot_id_buy_only enforces the
  -- same at the table; refusing here gives the caller a refusal, not a 500).
  if p_slot_id is not null and p_action <> 'buy' then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;

  -- The fresh-snapshot argument (header) holds ONLY under READ COMMITTED.
  -- Under REPEATABLE READ / SERIALIZABLE the CAS would read a snapshot taken
  -- before the lock wait and pass a stale ledger, silently. Fail closed.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'record_trade_atomic requires READ COMMITTED, got %',
      current_setting('transaction_isolation');
  end if;

  -- 20261226000000: the league row FIRST, before the advisory lock. The trades INSERT below
  -- takes FOR KEY SHARE on this row through trades.league_id's foreign key, and
  -- complete_league_season holds the row FOR UPDATE and then asks for 'record-trade:'. Taken
  -- here, the key share is waited for while this call holds nothing (the header has the cycle).
  -- FOR KEY SHARE, not stronger: it does not block the plain UPDATEs of leagues.
  perform 1 from public.leagues l where l.id = p_league_id for key share;

  -- The ONE advisory lock. Everything below reads AFTER it, on fresh snapshots.
  perform pg_advisory_xact_lock(hashtextextended('record-trade:' || p_league_id::text, 0));

  select l.draft_status, l.season_status, l.stake_mode, l.budget_amount, l.notional_per_slot,
         l.num_rounds, l.allow_undraftable
    into v_league
    from leagues l
   where l.id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'league_not_found');
  end if;
  if v_league.draft_status is distinct from 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'draft_not_completed');
  end if;
  -- Run it back: a completed season is frozen. Checked HERE, under the lock, so a
  -- season completed between record-trade's pre-read and this call is still refused.
  if v_league.season_status is not distinct from 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'season_completed');
  end if;
  -- A season is also finished BY DATE once its last scoring window has closed
  -- (header). Counted, not EXISTS: the end is defined only over the WHOLE
  -- schedule -- a bracket present AND no row with an unknown end.
  select count(*) filter (where m.is_playoff is true),
         count(*) filter (where m.week_end is null),
         max(m.week_end)
    into v_playoff_rows, v_null_ends, v_season_end
    from matchups m
   where m.league_id = p_league_id;
  if v_playoff_rows > 0 and v_null_ends = 0 and v_season_end is not null
     and now() > v_season_end then
    return jsonb_build_object('ok', false, 'reason', 'season_completed');
  end if;
  if not exists (
    select 1 from league_members m
     where m.league_id = p_league_id and m.user_id = p_user_id::text
  ) then
    return jsonb_build_object('ok', false, 'reason', 'not_a_member');
  end if;

  -- CAS 1: trades, exact set. With no NULL elements (guarded above):
  --   v_n    = rows in the table for this league
  --   v_seen = how many of those rows have their id in the DISTINCT seen set
  -- v_seen = v_n says every row was seen; cardinality = v_n then says the
  -- seen array has no extra or duplicated element (pigeonhole) -- so the seen
  -- set is exactly the table's, whatever order or page boundaries produced
  -- it. A join on the distinct unnested set (not `<> ALL (array)`, which is
  -- rows x array-length under the lock) lets the planner hash it.
  select count(*) into v_n from trades t where t.league_id = p_league_id;
  select count(*) into v_seen
    from trades t
    join (select distinct x from unnest(p_seen_trade_ids) x) s on s.x = t.id
   where t.league_id = p_league_id;
  if v_n <> cardinality(p_seen_trade_ids) or v_seen <> v_n then
    return jsonb_build_object('ok', false, 'reason', 'ledger_changed', 'changed', 'trades');
  end if;

  -- CAS 2: drafts, exact set (same argument). Compared as TEXT on purpose:
  -- drafts has no CREATE TABLE in this repo (a prod-only table), so its id
  -- type is inferred (uuid, from the league_activity UNION with trades.id),
  -- not declared. A uuid[] parameter would raise at EXECUTION time if that
  -- inference were ever wrong (PL/pgSQL defers resolution -- CLAUDE.md);
  -- text works for either.
  select count(*) into v_n from drafts d where d.league_id = p_league_id;
  select count(*) into v_seen
    from drafts d
    join (select distinct x from unnest(p_seen_draft_ids) x) s on s.x = d.id::text
   where d.league_id = p_league_id;
  if v_n <> cardinality(p_seen_draft_ids) or v_seen <> v_n then
    return jsonb_build_object('ok', false, 'reason', 'ledger_changed', 'changed', 'drafts');
  end if;

  -- CAS 3: league rules (buy only). Compared by VALUE after casting the seen
  -- side to the column's type, so 10000 and 10000.00 are equal.
  if p_rules is not null and (
       v_league.stake_mode        is distinct from (p_rules ->> 'stake_mode')
    or v_league.budget_amount     is distinct from (p_rules ->> 'budget_amount')::numeric
    or v_league.notional_per_slot is distinct from (p_rules ->> 'notional_per_slot')::numeric
    or v_league.num_rounds        is distinct from (p_rules ->> 'num_rounds')::int
    or v_league.allow_undraftable is distinct from (p_rules ->> 'allow_undraftable')::boolean
  ) then
    return jsonb_build_object('ok', false, 'reason', 'ledger_changed', 'changed', 'rules');
  end if;

  -- CAS 4: slot definitions (buy only). Both sides are normalised through
  -- the same jsonb_build_object with typed values and ordered by id, so the
  -- comparison is by value, independent of key order or numeric formatting.
  if p_slots is not null and
     coalesce((
       select jsonb_agg(jsonb_build_object(
                'id', s.id::text, 'slot_index', s.slot_index, 'slot_count', s.slot_count,
                'price_min', s.price_min, 'price_max', s.price_max, 'category_id', s.category_id::text)
              order by s.id::text)
         from league_draft_slots s
        where s.league_id = p_league_id
     ), '[]'::jsonb)
     is distinct from
     coalesce((
       select jsonb_agg(jsonb_build_object(
                'id', e ->> 'id', 'slot_index', (e ->> 'slot_index')::int,
                'slot_count', (e ->> 'slot_count')::int,
                'price_min', (e ->> 'price_min')::numeric, 'price_max', (e ->> 'price_max')::numeric,
                'category_id', e ->> 'category_id')
              order by e ->> 'id')
         from jsonb_array_elements(p_slots) e
     ), '[]'::jsonb)
  then
    return jsonb_build_object('ok', false, 'reason', 'ledger_changed', 'changed', 'slots');
  end if;

  -- SLOT GUARDS. After CAS 4 on purpose: a slot edited or deleted since the
  -- validator read is ledger_changed above (re-read and retry), so reaching
  -- here with a slot that is not this league's is a caller bug, not a race.
  --   * the slot must belong to THIS league;
  --   * a BUY in a league that HAS slots must carry one. This is what keeps
  --     the NULL discipline true going forward: a NULL trades.slot_id on a
  --     buy then means exactly one thing, "pre-fix row, derive its slot at
  --     read time" (see slotOccupancy in _shared/draft-validation.ts).
  if p_slot_id is not null and not exists (
    select 1 from league_draft_slots s
     where s.id = p_slot_id and s.league_id = p_league_id
  ) then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  if p_action = 'buy' and p_slot_id is null and exists (
    select 1 from league_draft_slots s where s.league_id = p_league_id
  ) then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;

  begin
    insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, funded_by_trade_id, slot_id)
    values (p_league_id, p_user_id, p_symbol, p_action, p_quantity, p_price, p_total_value, p_funded_by_trade_id, p_slot_id)
    returning * into v_trade;
  exception when unique_violation then
    -- Matched by name, not bare SQLSTATE, so a FUTURE unique index on trades
    -- can't be mislabeled as this refusal (same rule record-trade applied).
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'trades_funded_by_trade_id_unique' then
      return jsonb_build_object('ok', false, 'reason', 'proceeds_unavailable');
    end if;
    raise;
  when foreign_key_violation then
    -- The slot was deleted between the guard/CAS reads above and this INSERT
    -- (a commissioner's slot edit takes no lock). Nothing was written; the
    -- slot set the validator read is stale, which is exactly ledger_changed:
    -- record-trade re-reads and re-validates. Matched by NAME so a future FK
    -- on trades can't be mislabeled.
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'trades_slot_id_fkey' then
      return jsonb_build_object('ok', false, 'reason', 'ledger_changed', 'changed', 'slots');
    end if;
    raise;
  end;

  return jsonb_build_object('ok', true, 'trade', to_jsonb(v_trade));
end;
$$;

revoke all on function public."record_trade_atomic"(
  uuid, uuid, text, text, numeric, numeric, numeric, uuid, uuid[], text[], jsonb, jsonb, uuid) from public;
revoke all on function public."record_trade_atomic"(
  uuid, uuid, text, text, numeric, numeric, numeric, uuid, uuid[], text[], jsonb, jsonb, uuid) from anon, authenticated;
grant execute on function public."record_trade_atomic"(
  uuid, uuid, text, text, numeric, numeric, numeric, uuid, uuid[], text[], jsonb, jsonb, uuid) to service_role;

-- ----------------------------------------------------------------------------
-- complete_league_season: 20261115000007's body with ONLY its lock-order comment
-- corrected (it claimed record_trade_atomic never waits on the row lock).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION complete_league_season(
  p_league_id UUID,
  p_champion_user_id TEXT,
  p_runner_up_user_id TEXT
) RETURNS void AS $$
DECLARE
  v_league        leagues%ROWTYPE;
  v_season_id     UUID;
  v_existing      RECORD;
  v_final_round   INT;
  v_final_count   INT;
  v_final         RECORD;
  v_expected_runner_up TEXT;
  v_standings     JSONB;
  v_updated       INT;
BEGIN
  -- Lock the league row FIRST: a concurrent caller for the SAME league (the
  -- in-loop call racing the heal, or two overlapping heal runs) blocks here
  -- until this call commits or rolls back, so every check below sees a
  -- consistent, serialized view rather than racing the writes at the bottom.
  SELECT * INTO v_league FROM leagues WHERE id = p_league_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'League % not found', p_league_id;
  END IF;

  -- Run it back (security review, MEDIUM): take the record-trade advisory lock
  -- too. record_trade_atomic reads season_status under THIS key and refuses a
  -- trade in a completed season; without the lock, a trade that read 'active' could
  -- commit into a season that completes after its read. Lock order: this row lock,
  -- then the advisory key. record_trade_atomic takes the SAME order (20261226000000):
  -- the league row FOR KEY SHARE first, then the advisory key. It must: its trades
  -- INSERT takes that key share through the foreign key, so a call that took the
  -- advisory key first would wait here for this row lock while this call waits for
  -- its key (deadlock).
  PERFORM pg_advisory_xact_lock(hashtextextended('record-trade:' || p_league_id::text, 0));

  v_season_id := v_league.current_season_id;
  IF v_season_id IS NULL THEN
    RAISE EXCEPTION 'League has no active season';
  END IF;

  -- Idempotent re-call, keyed on the RESULT, not just "is it done": the heal
  -- calls this rpc on every run for every league still in 'playoffs' with a
  -- scored final, so a season completed on an earlier run must be a safe
  -- no-op here -- but only for the SAME result. A different champion/runner-up
  -- would silently overwrite final_standings and the podium, so that refuses.
  SELECT completed_at, champion_user_id, runner_up_user_id
    INTO v_existing
    FROM league_seasons
   WHERE id = v_season_id;

  IF v_existing.completed_at IS NOT NULL THEN
    IF v_existing.champion_user_id = p_champion_user_id
       AND v_existing.runner_up_user_id = p_runner_up_user_id THEN
      RETURN; -- already completed with this exact result -- a harmless retry
    END IF;
    RAISE EXCEPTION
      'League % season already completed with a different result (champion %, runner-up %)',
      p_league_id, v_existing.champion_user_id, v_existing.runner_up_user_id;
  END IF;

  IF v_league.season_status IS DISTINCT FROM 'playoffs' THEN
    RAISE EXCEPTION 'League % is not in playoffs (season_status=%)', p_league_id, v_league.season_status;
  END IF;

  -- Verify champion/runner-up against the SCORED FINAL: the single is_playoff
  -- row at this league's highest playoff_round_number, found BY ADDRESS (never
  -- by the playoff_round label) -- same discipline as
  -- advancePlayoffWinner/planAdvance and this migration's TS twin,
  -- decideSeasonCompletion (process-week-results/season-completion.ts).
  SELECT max(playoff_round_number) INTO v_final_round
    FROM matchups WHERE league_id = p_league_id AND is_playoff;

  IF v_final_round IS NULL THEN
    RAISE EXCEPTION 'League % has no playoff rows to complete from', p_league_id;
  END IF;

  SELECT count(*) INTO v_final_count
    FROM matchups
   WHERE league_id = p_league_id AND is_playoff AND playoff_round_number = v_final_round;
  IF v_final_count <> 1 THEN
    RAISE EXCEPTION 'League % has % rows at the final round % (expected exactly 1)',
      p_league_id, v_final_count, v_final_round;
  END IF;

  SELECT team1_user_id, team2_user_id, winner_user_id
    INTO v_final
    FROM matchups
   WHERE league_id = p_league_id AND is_playoff AND playoff_round_number = v_final_round;

  IF v_final.winner_user_id IS NULL THEN
    RAISE EXCEPTION 'League % final (round %) is not scored yet (no winner)', p_league_id, v_final_round;
  END IF;
  -- Checked as an explicit IS NULL guard, not `winner_user_id NOT IN (t1, t2)`:
  -- NOT IN with a NULL list element evaluates to NULL/UNKNOWN, which an IF
  -- treats as not-true and would silently skip the refusal below (the same
  -- "overloaded NULL" trap CLAUDE.md documents for application code).
  IF v_final.team1_user_id IS NULL OR v_final.team2_user_id IS NULL THEN
    RAISE EXCEPTION 'League % final (round %) has an empty slot', p_league_id, v_final_round;
  END IF;
  IF v_final.winner_user_id <> v_final.team1_user_id AND v_final.winner_user_id <> v_final.team2_user_id THEN
    RAISE EXCEPTION 'League % final winner % is not a participant', p_league_id, v_final.winner_user_id;
  END IF;

  -- IS DISTINCT FROM, not <>: p_champion_user_id/p_runner_up_user_id are
  -- caller-supplied and a plain <> against a NULL parameter evaluates to
  -- NULL/UNKNOWN, which an IF treats as not-true and would let a NULL
  -- champion/runner-up slip past this refusal and get written below -- the
  -- exact NULL-vs-UNKNOWN trap this migration already guards against for
  -- v_final.winner_user_id above, just one step earlier in the chain
  -- (security review, F-B).
  IF p_champion_user_id IS DISTINCT FROM v_final.winner_user_id THEN
    RAISE EXCEPTION 'League % champion % does not match the scored final winner %',
      p_league_id, p_champion_user_id, v_final.winner_user_id;
  END IF;
  v_expected_runner_up := CASE WHEN v_final.winner_user_id = v_final.team1_user_id
                                THEN v_final.team2_user_id ELSE v_final.team1_user_id END;
  IF p_runner_up_user_id IS DISTINCT FROM v_expected_runner_up THEN
    RAISE EXCEPTION 'League % runner-up % does not match the scored final loser %',
      p_league_id, p_runner_up_user_id, v_expected_runner_up;
  END IF;

  -- Snapshot final standings. Rank source: public.league_standings_ranked
  -- (20261011000000) -- unchanged from 20261011000002.
  SELECT json_agg(row_data ORDER BY rnk) INTO v_standings
  FROM (
    SELECT json_build_object(
      'user_id', r.user_id,
      'rank', r.rank,
      'wins', r.wins,
      'losses', r.losses,
      'ties', r.ties,
      'points_for', r.points_for,
      'points_against', r.points_against
    ) AS row_data,
    r.rank AS rnk
    FROM public.league_standings_ranked(p_league_id) r
  ) ranked;

  UPDATE league_seasons
  SET
    champion_user_id = p_champion_user_id,
    runner_up_user_id = p_runner_up_user_id,
    completed_at = now(),
    final_standings = v_standings
  WHERE id = v_season_id AND completed_at IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'League % season completion update affected % rows (expected 1)', p_league_id, v_updated;
  END IF;

  UPDATE leagues
  SET season_status = 'completed'
  WHERE id = p_league_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public;

REVOKE ALL ON FUNCTION complete_league_season(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION complete_league_season(uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION complete_league_season(uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION complete_league_season(uuid, text, text) TO service_role;
