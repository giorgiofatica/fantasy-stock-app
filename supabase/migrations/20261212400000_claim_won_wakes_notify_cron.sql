-- ============================================================================
-- The draft-order-notify post guard wakes for a pending claim_won push
-- ============================================================================
-- WHY. draft-order-notify now delivers 'claim_won' (plan.ts CLAIM_KINDS): the
-- one notice the claims run (20261211000000 commit_claims_run) writes, to the
-- claimant whose claim FILLED at the open. Giorgio, 2026-11-23: "there should be
-- a notification when a stock is successfully claimed the next morning". The
-- draft_order_notify cron (20261111000003) posts ONLY when
-- public.draft_room_notices_due() is true, and its notice arm lists the kinds by
-- hand (20261204000000: DELIVERED_KINDS + RENEWAL_KINDS). Without this file a
-- pending claim_won row would wait for some unrelated draft-room or renewal
-- event to wake the cron, so "the next morning" would become "whenever". The
-- function sends a claim_won only on the run's own Eastern day (plan.ts
-- decideClaimWon), so a late wake would mean NO push at all, not a late one.
--
-- THE CHANGE. The same function, with 'claim_won' added to the notice arm's
-- kind list. Every other line is byte-identical to 20261204000000
-- (supabase/tests/claim_won_wakes_notify_cron.pglite.test.ts proves it by
-- undoing the marked line). Same signature, LANGUAGE sql STABLE SECURITY
-- INVOKER, same search_path pin, same stale interval ('10 minutes' = plan.ts
-- STALE_SENDING_MS).
--
-- NO OTHER CLAIM KIND. A claim that did not go through gets no notification
-- (PRODUCT_RULES 2026-11-23), and league_notifications_kind_check has no kind
-- for one, so there is nothing else to wake for.
--
-- GRANTS. CREATE OR REPLACE keeps the existing ACL (postgres + service_role
-- only, 20261111000000), so this file grants nothing.
--
-- ORDER. Push this BEFORE (or with) the draft-order-notify deploy that knows
-- claim_won. Pushed first, a pending claim_won row only wakes the old function,
-- which selects nothing for it: an idle post per minute until the deploy, and
-- no wrong push.
--
-- HUMAN ACTION after `supabase db push` (from the deploy checkout):
--   SELECT position('claim_won' in prosrc) > 0 AS widened, prosecdef, proconfig
--     FROM pg_proc WHERE proname = 'draft_room_notices_due';
--   -- widened = t, prosecdef = f, proconfig = {"search_path=public, pg_temp"}
--   SELECT proname, proacl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public' AND proname = 'draft_room_notices_due';
--   -- {postgres=X/postgres,service_role=X/postgres}: no anon=, no authenticated=, no =X
-- ============================================================================

create or replace function public.draft_room_notices_due()
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select exists (
           select 1
             from public.leagues l
             join public.draft_start_watch w on w.league_id = l.id and w.draft_date = l.draft_date
            where l.draft_status = 'not_started'
              and now() >= l.draft_date - make_interval(secs => (public.draft_start_policy()->>'room_lead_s')::int)
              and w.gate_cleared_at is not null
              and w.room_opened_at is null
              and not exists (select 1 from public.draft_postponements x where x.league_id = l.id))
      or exists (
           select 1
             from public.draft_start_watch w
             join public.leagues l on l.id = w.league_id and l.draft_date = w.draft_date
             join public.league_draft_order o on o.league_id = w.league_id
            where l.draft_status = 'not_started'
              and w.room_opened_at is not null
              and o.user_id not like 'bot-%'
              and not exists (select 1 from public.league_notifications x
                               where x.league_id = o.league_id and x.user_id = o.user_id
                                 and x.kind = 'draft_room_open' and x.created_at >= w.room_opened_at))
      or exists (
           select 1 from public.league_notifications n
            where n.kind in ('draft_room_open', 'draft_started', 'draft_at_risk', 'draft_at_risk_reminder',
                             'draft_postponed', 'draft_time_set',   -- = plan.ts DELIVERED_KINDS
                             'renewal_invite', 'renewal_reply', 'renewal_nudge', 'renewal_removed',
                             'season_set',   -- 20261204000000: + plan.ts RENEWAL_KINDS
                             'claim_won')   -- 20261212400000: + plan.ts CLAIM_KINDS
              and (n.push_status = 'pending'
                   or (n.push_status = 'sending' and n.push_attempted_at < now() - interval '10 minutes')));
$$;
