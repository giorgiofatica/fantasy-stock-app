-- ============================================================================
-- Crests (8/9): the worn crest beside the name in get_home_league and
-- get_portfolio_ledger too
-- ============================================================================
-- The Planner, 2026-11-30 (through the Orchestrator): "a crest must never show by
-- a different rule than its name (frozen leaver, deleted manager), so the app must
-- not join two reads that could disagree." Both reads name managers ONLY through
-- public.get_league_display_names (dn), which since 20261216000006 returns
-- crest_id from the same league_participant_mark as display_name. So each read
-- gains one key, 'crest_id', dn.crest_id, taken from the SAME dn row as the name
-- beside it: the two cannot follow different rules.
--
-- EACH BODY IS ITS LATEST SOURCE VERBATIM PLUS THE LINES MARKED 20261216000007
-- (get_home_league: 20261126000000; get_portfolio_ledger: 20261113000000);
-- supabase/tests/crests_name_reads.test.ts diffs both. Strictly additive: a new
-- jsonb key, every existing key and its value unchanged. Same signature and
-- return type, so CREATE OR REPLACE keeps each ACL; the sources' grants are
-- restated anyway: EXECUTE for authenticated only.
--
-- POST-PUSH: docs/security/2026-12-16-crests-checks.sql, B and H.
-- ============================================================================

-- ---- get_home_league: 20261126000000 + the crest -------------------------------
create or replace function public.get_home_league(p_league_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller text := auth.uid()::text;
  v_league record;
  -- Typed row variable, NOT plain `record` (security review, 2026-09-29):
  -- an untyped `record` that a 0-row `SELECT ... INTO` never assigns has
  -- "no substructure", and any later `.field` access on it raises "record
  -- ... is not assigned yet" -- an ERROR, not the "bye -> empty
  -- current_week arrays" behavior this function's header promises. A
  -- typed `matchups%rowtype` variable has a fixed substructure up front,
  -- so a 0-row SELECT INTO leaves every field NULL instead, and
  -- `v_matchup.week_start`/`week_end` below degrade to NULL comparisons
  -- (the intended, tested "no matchup this week -> empty" behavior) for
  -- every caller with no current-week row: a bye, a playoff bye, an
  -- eliminated team, or a league whose schedule hasn't been generated yet.
  v_matchup matchups%rowtype;
  v_opponent text;
  v_result jsonb;
begin
  if v_caller is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if not public.is_member(p_league_id) then
    return null;
  end if;

  select id, current_week into v_league from leagues where id = p_league_id;
  if not found then
    return null;
  end if;

  -- The caller's current-week matchup (if any), to find the opponent.
  select mu.* into v_matchup
  from matchups mu
  where mu.league_id = p_league_id
    and mu.week_number = v_league.current_week
    and (mu.team1_user_id = v_caller or mu.team2_user_id = v_caller)
  order by coalesce(mu.is_playoff, false) desc, mu.id
  limit 1;

  v_opponent := case
    when v_matchup is null then null
    when v_matchup.team1_user_id = v_caller then v_matchup.team2_user_id
    else v_matchup.team1_user_id
  end;

  select jsonb_build_object(
    'my_ledger', jsonb_build_object(
      'drafts', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'symbol', d.symbol, 'entry_price', d.entry_price, 'quantity', d.quantity,
          'created_at', d.created_at
        ) order by d.created_at), '[]'::jsonb)
        from drafts d
        where d.league_id = p_league_id and d.user_id = v_caller
      ),
      'trades', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'symbol', t.symbol, 'action', t.action, 'quantity', t.quantity, 'price', t.price,
          'created_at', t.created_at
        ) order by t.created_at), '[]'::jsonb)
        from trades t
        where t.league_id = p_league_id and t.user_id::text = v_caller
      )
    ),
    'current_week', jsonb_build_object(
      'week_number', v_league.current_week,
      'my_snapshots', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'symbol', s.symbol, 'quantity', s.quantity, 'week_start_price', s.week_start_price,
          'entered_mid_week', s.entered_mid_week
        ) order by s.symbol), '[]'::jsonb)
        from week_snapshots s
        where s.league_id = p_league_id and s.week_number = v_league.current_week and s.user_id::text = v_caller
      ),
      -- Both bounds, mirroring opponent_trades below: a lower bound alone
      -- would let a trade dated after v_matchup.week_end (e.g. once
      -- current_week has rolled over) into a field documented as "this
      -- week only" (security review, 2026-09-29). When v_matchup IS NULL
      -- (no matchup this week: a bye or a playoff gap), both bounds are
      -- NULL and the comparison is NULL for every row, so this correctly
      -- returns empty -- there is no "this week" to scope to without a
      -- matchup row's own week_start/week_end.
      'my_trades', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'symbol', t.symbol, 'action', t.action, 'quantity', t.quantity, 'price', t.price,
          'created_at', t.created_at
        ) order by t.created_at), '[]'::jsonb)
        from trades t
        where t.league_id = p_league_id and t.user_id::text = v_caller
          and t.created_at >= v_matchup.week_start and t.created_at <= v_matchup.week_end
      ),
      -- Opponent's data, THIS WEEK ONLY -- see the header's "one
      -- deliberate NARROWING" note. NULL opponent -> empty arrays, never
      -- another member's row leaking through a NULL comparison.
      'opponent_snapshots', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'symbol', s.symbol, 'quantity', s.quantity, 'week_start_price', s.week_start_price,
          'entered_mid_week', s.entered_mid_week
        ) order by s.symbol), '[]'::jsonb)
        from week_snapshots s
        where s.league_id = p_league_id and s.week_number = v_league.current_week
          and v_opponent is not null and s.user_id::text = v_opponent
      ),
      'opponent_trades', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'symbol', t.symbol, 'action', t.action, 'quantity', t.quantity, 'price', t.price,
          'created_at', t.created_at
        ) order by t.created_at), '[]'::jsonb)
        from trades t
        where t.league_id = p_league_id and v_opponent is not null and t.user_id::text = v_opponent
          and t.created_at >= v_matchup.week_start and t.created_at <= v_matchup.week_end
      )
    ),
    'matchups', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'week_number', mu.week_number, 'week_start', mu.week_start, 'week_end', mu.week_end,
        'is_playoff', mu.is_playoff,
        'team1_user_id', mu.team1_user_id, 'team2_user_id', mu.team2_user_id,
        'team1_gain', mu.team1_gain, 'team2_gain', mu.team2_gain,
        'winner_user_id', mu.winner_user_id, 'is_tie', mu.is_tie
      ) order by mu.week_number), '[]'::jsonb)
      from matchups mu
      where mu.league_id = p_league_id
        and (mu.team1_user_id = v_caller or mu.team2_user_id = v_caller)
    ),
    'standings', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', r.user_id, 'rank', r.rank, 'wins', r.wins, 'losses', r.losses, 'ties', r.ties,
        'points_for', r.points_for,
        'display_name', dn.display_name, 'is_bot', dn.is_bot,
        'crest_id', dn.crest_id   -- 20261216000007
      ) order by r.rank), '[]'::jsonb)
      from public.league_standings_ranked(p_league_id) r
      left join public.get_league_display_names(p_league_id) dn on dn.user_id = r.user_id
    )
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_home_league(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_home_league(uuid) to authenticated;

-- ---- get_portfolio_ledger: 20261113000000 + the crest -------------------------
create or replace function public.get_portfolio_ledger(p_league_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_activity     jsonb;
  v_symbol_names jsonb;
  v_members      jsonb;
begin
  -- Explicit membership gate (see SECURITY above). Without it, the members
  -- read below would raise 42501 for a non-member instead of returning empty.
  if not public.is_member(p_league_id) then
    return jsonb_build_object(
      'activity',     '[]'::jsonb,
      'symbol_names', '{}'::jsonb,
      'members',      '[]'::jsonb);
  end if;

  -- Activity: select from the view, do not re-implement the drafts/trades
  -- union. Explicit column list keeps the payload shape fixed. The tiebreak
  -- keys make the order deterministic when two rows share occurred_at.
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'kind',        a.kind,
             'id',          a.id,
             'league_id',   a.league_id,
             'user_id',     a.user_id,
             'symbol',      a.symbol,
             'action',      a.action,
             'quantity',    a.quantity,
             'price',       a.price,
             'total_value', a.total_value,
             'occurred_at', a.occurred_at,
             'round',       a.round,
             'pick_number', a.pick_number)
           order by a.occurred_at, a.kind, a.id
         ), '[]'::jsonb)
    into v_activity
    from public.league_activity a
   where a.league_id = p_league_id;

  -- Names for exactly the symbols the caller's activity mentions.
  select coalesce(jsonb_object_agg(s.symbol, s.name), '{}'::jsonb)
    into v_symbol_names
    from public.symbols s
   where s.symbol in (
           select x.symbol
             from public.league_activity x
            where x.league_id = p_league_id
         );

  -- Current members only. get_league_display_names also names participants
  -- who have LEFT the league (standings, matchups, picks, trades), so the
  -- join to league_members is what restricts this to the roster.
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'user_id',      dn.user_id,
             'display_name', dn.display_name,
             'is_bot',       dn.is_bot,
             'crest_id',     dn.crest_id)   -- 20261216000007
           order by dn.display_name, dn.user_id
         ), '[]'::jsonb)
    into v_members
    from public.get_league_display_names(p_league_id) dn
    join public.league_members m
      on m.league_id = p_league_id
     and m.user_id   = dn.user_id;

  return jsonb_build_object(
    'activity',     v_activity,
    'symbol_names', v_symbol_names,
    'members',      v_members);
end;
$$;

revoke all on function public.get_portfolio_ledger(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_portfolio_ledger(uuid) to authenticated;
