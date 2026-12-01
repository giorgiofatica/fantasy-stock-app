-- ============================================================================
-- Crests (6/9): the caller's own collection, the reveal pair, and wearing one
-- ============================================================================
-- Plan: "A manager's collection is read by that manager only. The reveal is
-- driven by which held crests have not been shown yet, and showing one marks it
-- shown." and "Nothing about crests can be written from the app except which
-- one is worn, and the database itself refuses a crest the manager does not
-- hold."
--
--   get_my_crests()              every crest the caller holds, with why (league,
--                                season, week, detail) and whether it is worn.
--   get_unrevealed_crests()      the held crests not yet shown, oldest first.
--   mark_crests_revealed(ids)    marks those of the caller's that are unshown;
--                                returns how many it marked.
--   set_worn_crest(id)           wears a crest the caller holds. The composite
--                                foreign key on user_profiles is the backstop.
--
-- None takes a user id: the caller is auth.uid(), always. Locked crests are not
-- returned; the app knows the set (crest ids are stable slugs) and draws the
-- rest grey.
--
-- SECURITY. SECURITY DEFINER, search_path pinned. EXECUTE for authenticated
-- ONLY: explicit REVOKE from public, anon and service_role (CLAUDE.md).
-- ============================================================================

create or replace function public.get_my_crests()
returns table(crest_id text, kind text, earned_at timestamptz, league_id uuid, league_name text,
              season_number int, week_number int, detail jsonb, revealed_at timestamptz, is_worn boolean)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_caller uuid := auth.uid();
begin
  if v_caller is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  return query
  -- league_name is the holding's own snapshot (the name when it was earned): no join to leagues,
  -- so a former member never reads a later rename.
  select h.crest_id, k.kind, h.earned_at, h.league_id, h.league_name, h.season_number, h.week_number, h.detail,
         h.revealed_at, (p.worn_crest_id is not distinct from h.crest_id)
    from public.crest_holdings h
    join public.crests k on k.id = h.crest_id
    left join public.user_profiles p on p.id = h.user_id
   where h.user_id = v_caller
   order by k.sort, h.earned_at;
end;
$$;

create or replace function public.get_unrevealed_crests()
returns table(crest_id text, kind text, earned_at timestamptz, league_id uuid, league_name text,
              season_number int, week_number int, detail jsonb)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_caller uuid := auth.uid();
begin
  if v_caller is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  return query
  select h.crest_id, k.kind, h.earned_at, h.league_id, h.league_name, h.season_number, h.week_number, h.detail
    from public.crest_holdings h
    join public.crests k on k.id = h.crest_id
   where h.user_id = v_caller and h.revealed_at is null
   order by h.earned_at, k.sort;
end;
$$;

create or replace function public.mark_crests_revealed(p_crest_ids text[])
returns int
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller uuid := auth.uid();
  v_n      int;
begin
  if v_caller is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_crest_ids is null or cardinality(p_crest_ids) = 0 then
    return 0;
  end if;
  if cardinality(p_crest_ids) > 50 then
    raise exception 'mark_crests_revealed: at most 50 ids' using errcode = '22023';
  end if;
  update public.crest_holdings h
     set revealed_at = now()
   where h.user_id = v_caller and h.revealed_at is null and h.crest_id = any(p_crest_ids);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.set_worn_crest(p_crest_id text)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller uuid := auth.uid();
begin
  if v_caller is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_crest_id is null or not exists (select 1 from public.crest_holdings h
                                        where h.user_id = v_caller and h.crest_id = p_crest_id) then
    raise exception 'set_worn_crest: not a crest you hold' using errcode = '22023';
  end if;
  update public.user_profiles set worn_crest_id = p_crest_id where id = v_caller;
  if not found then
    raise exception 'set_worn_crest: no profile' using errcode = '42501';
  end if;
  return p_crest_id;
end;
$$;

revoke all on function public.get_my_crests()               from public, anon, authenticated, service_role;
revoke all on function public.get_unrevealed_crests()       from public, anon, authenticated, service_role;
revoke all on function public.mark_crests_revealed(text[])  from public, anon, authenticated, service_role;
revoke all on function public.set_worn_crest(text)          from public, anon, authenticated, service_role;
grant execute on function public.get_my_crests()               to authenticated;
grant execute on function public.get_unrevealed_crests()       to authenticated;
grant execute on function public.mark_crests_revealed(text[])  to authenticated;
grant execute on function public.set_worn_crest(text)          to authenticated;
