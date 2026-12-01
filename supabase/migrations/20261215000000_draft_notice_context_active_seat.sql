-- ============================================================================
-- draft_notice_context: a draft notice needs an ACTIVE seat
-- ============================================================================
-- AUTHORED, NOT APPLIED. PROVISIONAL TIMESTAMP.
--
-- THE GAP: is_member was a bare "a league_members row exists". That ignores both
-- soft-delete markers: hidden_at (the manager left a finished league) and
-- deleted_at (a deleted account). draft-order-notify reads this function at SEND
-- time, and decideNotice refuses ('not_in_order') on is_member = false.
--
-- REACH BEFORE THIS FIX:
--   * DELETED seat: scrub_deleted_manager KEEPS the seat once the order is set.
--     The writers (open_due_draft_rooms' late-joiner insert, start_league_draft,
--     postpone_league_draft, the draft-date trigger) then still create notices
--     for it, and this function called it a member, so a push was built. What
--     stood between that and a device was a missing push token: the scrub (a
--     different function) deletes it. That is NOT airtight. Until the auth user
--     is deleted too (a later step; longer if it fails and waits for a retry),
--     push_tokens still lets its owner insert a row, and the app re-registers
--     silently on launch while it has a session (SessionProvider.tsx). The
--     insert is shown by this migration's test; the whole path was never
--     exercised on a device. Now the seat is refused here whatever the token
--     says: 'not_in_order' / 'skipped'.
--   * HIDDEN seat: not reachable today (hidden_at is set only after the season;
--     these notices are written before the draft or at its start). Defence in
--     depth, and the same rule run.ts uses for claim_won (#638).
-- NOT closed: a run that read a token before the scrub committed can still send
-- (the context is read before the token). The writers still insert rows for
-- deleted seats; this fix stops the send, not the insert.
--
-- _is_active_member (20261212500000) is deliberately NOT used: it reads
-- auth.uid(), and this runs as service_role, where that is NULL (every seat
-- would read inactive). The notice's own user_id is checked instead.
--
-- The body is 20261111000000's with ONLY the marked lines added
-- (supabase/tests/draft_notice_context_active_seat.pglite.test.ts diffs it).
-- Same signature and return shape. CREATE OR REPLACE keeps the ACL; the
-- revoke/grant lines are restated anyway. No edge function changes.
--
-- POST-PUSH CHECKS (HUMAN ACTION, SQL editor):
--   docs/security/2026-12-15-draft-notice-active-seat-checks.sql
--   proacl EXPECT {postgres=X/postgres,service_role=X/postgres}.
-- ============================================================================

create or replace function public.draft_notice_context(p_notice_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'kind',              n.kind,
    'league_id',         n.league_id,
    'user_id',           n.user_id,
    'created_at',        n.created_at,
    'league_name',       l.name,
    'draft_status',      l.draft_status,
    'draft_date',        l.draft_date,
    'draft_order_mode',  l.draft_order_mode,
    'is_member',         exists (select 1 from public.league_members m
                                  where m.league_id = n.league_id and m.user_id = n.user_id
                                    -- 20261215000000: an ACTIVE seat. A row alone is not one: leaving a
                                    -- finished league keeps it with hidden_at set, a deleted account with deleted_at.
                                    and m.hidden_at is null and m.deleted_at is null),
    'is_commissioner',   l.commissioner_id = n.user_id,
    'commissioner_name', public.participant_display_name(l.commissioner_id),
    'position',          (select o.position from public.league_draft_order o
                           where o.league_id = n.league_id and o.user_id = n.user_id),
    -- 'draft_time_set': has this member been told a draft time for this league
    -- before? ("The draft is now ..." vs the first-set "The draft is set for ...")
    'told_time_before',  exists (select 1 from public.league_notifications x
                                  where x.league_id = n.league_id and x.user_id = n.user_id
                                    and x.kind = 'draft_time_set' and x.id <> n.id
                                    and x.push_status in ('sent', 'no_device', 'failed')),
    'watch',             (select jsonb_build_object('draft_date', w.draft_date, 'blocked', w.blocked,
                                                    'blockers', w.blockers, 'room_opened_at', w.room_opened_at)
                            from public.draft_start_watch w where w.league_id = n.league_id),
    'postponement',      (select jsonb_build_object('postponed_from', p.postponed_from, 'stage', p.stage,
                                                    'reason', p.reason, 'blockers', p.blockers)
                            from public.draft_postponements p where p.league_id = n.league_id))
    from public.league_notifications n
    join public.leagues l on l.id = n.league_id
   where n.id = p_notice_id
$$;

revoke all on function public.draft_notice_context(uuid) from public;
revoke all on function public.draft_notice_context(uuid) from anon, authenticated;
grant execute on function public.draft_notice_context(uuid) to service_role;
