-- Post-push checks for 20261215000000_draft_notice_context_active_seat.sql (a draft notice needs an
-- ACTIVE seat: league_members.hidden_at and deleted_at both NULL).
-- Run in the Supabase SQL editor AFTER the real `supabase db push`; submit each statement on its own.
-- A and A2 are read-only. The effect block ALWAYS ends in RAISE, so everything it writes rolls back.
-- supabase/tests/draft_notice_context_active_seat.pglite.test.ts runs all three, and shows the effect
-- block says FAIL against the old function.

-- A. The function (CLAUDE.md: proacl, never the migration's word). EXPECT one row: prosecdef t,
--    proconfig {"search_path=public, pg_temp"}, proacl {postgres=X/postgres,service_role=X/postgres}.
--    No anon or authenticated entry, no PUBLIC entry (one starting "=").
SELECT proname, prosecdef, proconfig, proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND proname = 'draft_notice_context';

-- A2. The same as an ASSERTION, plus the guard's text. EXPECT zero rows.
SELECT e.proname, p.proacl::text AS got, p.prosecdef, p.proconfig
  FROM (VALUES ('draft_notice_context')) AS e(proname)
  LEFT JOIN (pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public')
    ON p.proname = e.proname
 WHERE p.oid IS NULL
    OR p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
    OR p.prosecdef IS NOT TRUE
    OR p.proconfig::text IS DISTINCT FROM '{"search_path=public, pg_temp"}'
    OR position('m.hidden_at is null and m.deleted_at is null' IN p.prosrc) = 0
    OR (SELECT count(*) FROM pg_proc p2 JOIN pg_namespace n2 ON n2.oid = p2.pronamespace
         WHERE n2.nspname = 'public' AND p2.proname = e.proname) <> 1;

-- EFFECT BLOCK
-- B. EFFECT, as service_role (how draft-order-notify reads it), everything rolled back. In one real
--    league with TWO active human seats, P and Q, each gets a test notice (born 'skipped', so no run
--    could ever send it). P's seat is changed; Q's never is:
--      a. both read is_member true while active;
--      b. P hidden: P false, Q still true;
--      c. P marked deleted: P false, Q still true;
--      d. P true again with both markers cleared;
--      e. anon and authenticated cannot call the function.
--    A lock it cannot get within 3 s aborts the block (no verdict: run it again).
--    The verdict is the error text: 'PASS: DRAFT NOTICE ACTIVE SEAT EFFECT TEST ...' or
--    'FAIL: DRAFT NOTICE ACTIVE SEAT EFFECT TEST: ...'.
do $$
declare
  v_league  uuid;
  v_p       text;
  v_q       text;
  v_notice  uuid;
  v_other   uuid;
  v_got     text;
  v_role    text;
  v_fail    text := '';
begin
  perform set_config('lock_timeout', '3s', true);

  select m.league_id, (array_agg(m.user_id order by m.user_id))[1], (array_agg(m.user_id order by m.user_id))[2]
    into v_league, v_p, v_q
    from public.league_members m
   where m.hidden_at is null and m.deleted_at is null and m.user_id not like 'bot-%'
   group by m.league_id
  having count(*) >= 2
   order by m.league_id
   limit 1;
  if v_league is null then
    raise exception 'DRAFT NOTICE ACTIVE SEAT EFFECT TEST: SETUP FAIL -- no league with two active human seats';
  end if;

  insert into public.league_notifications (league_id, user_id, kind, push_status)
  values (v_league, v_p, 'draft_time_set', 'skipped')
  returning id into v_notice;
  insert into public.league_notifications (league_id, user_id, kind, push_status)
  values (v_league, v_q, 'draft_time_set', 'skipped')
  returning id into v_other;

  -- a. both active
  perform set_config('role', 'service_role', true);
  v_got := concat_ws('/', coalesce(public.draft_notice_context(v_notice) ->> 'is_member', 'null'),
                          coalesce(public.draft_notice_context(v_other) ->> 'is_member', 'null'));
  perform set_config('role', 'postgres', true);
  if v_got <> 'true/true' then v_fail := v_fail || ' active:not-member(' || v_got || ')'; end if;

  -- b. P hidden
  update public.league_members set hidden_at = now() where league_id = v_league and user_id = v_p;
  perform set_config('role', 'service_role', true);
  v_got := public.draft_notice_context(v_notice) ->> 'is_member';
  if v_got is distinct from 'false' then v_fail := v_fail || ' hidden:still-member'; end if;
  v_got := public.draft_notice_context(v_other) ->> 'is_member';
  if v_got is distinct from 'true' then v_fail := v_fail || ' hidden:other-seat-refused'; end if;
  perform set_config('role', 'postgres', true);

  -- c. P deleted (and not hidden)
  update public.league_members set hidden_at = null, deleted_at = now()
   where league_id = v_league and user_id = v_p;
  perform set_config('role', 'service_role', true);
  v_got := public.draft_notice_context(v_notice) ->> 'is_member';
  if v_got is distinct from 'false' then v_fail := v_fail || ' deleted:still-member'; end if;
  v_got := public.draft_notice_context(v_other) ->> 'is_member';
  if v_got is distinct from 'true' then v_fail := v_fail || ' deleted:other-seat-refused'; end if;
  perform set_config('role', 'postgres', true);

  -- d. both cleared: the refusals above came from the markers
  update public.league_members set deleted_at = null where league_id = v_league and user_id = v_p;
  perform set_config('role', 'service_role', true);
  v_got := public.draft_notice_context(v_notice) ->> 'is_member';
  perform set_config('role', 'postgres', true);
  if v_got is distinct from 'true' then v_fail := v_fail || ' restored:not-member(' || coalesce(v_got, 'null') || ')'; end if;

  -- e. grants
  foreach v_role in array array['anon', 'authenticated'] loop
    perform set_config('role', v_role, true);
    begin
      perform public.draft_notice_context(v_notice);
      v_fail := v_fail || ' grants:' || v_role || '-can-call';
    exception when insufficient_privilege then null;
    end;
    perform set_config('role', 'postgres', true);
  end loop;

  if v_fail = '' then
    raise exception 'PASS: DRAFT NOTICE ACTIVE SEAT EFFECT TEST (league %) -- rolled back', v_league;
  end if;
  raise exception 'FAIL: DRAFT NOTICE ACTIVE SEAT EFFECT TEST:%', v_fail;
end $$;
