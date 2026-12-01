/**
 * Crests: the enqueue triggers, the sweep, and the backfill ORDER (20261216000004 + 20261216000008).
 *
 *   - Before 20261216000008 the sweep is a no-op ('waiting_for_backfill') and no cron job exists, so no award can
 *     reach an existing account before the backfill marks its history shown (ruling 6: one reveal, not a queue).
 *   - The backfill: the standard crest unrevealed (the one reveal), history revealed, started_league exact-only,
 *     the marker, and the cron job LAST.
 *   - After it: scoring a week enqueues; the sweep drains and gives unrevealed crests; a broken queue never fails the
 *     scoring write; a league whose award fails stays queued with its error recorded, and the next sweep heals it.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/crests_sweep.pglite.test.ts
 *
 * NOT covered hermetically (PGlite is one session): two transactions racing. The queue's correctness under a
 * concurrent commit rests on READ COMMITTED: the sweep's DELETE removes only request rows visible to it, and a
 * request row is committed in the same transaction as the write it reports, so every DELETEd request's data is
 * visible to the award statements that follow; a request committed later is not DELETEd and runs next time.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { applyFrom } from './full_chain.ts';
import { canonicalSeason, crestsDb, lid, type Row, uid } from './crests_harness.ts';

const [A, B, C, D, E] = [1, 2, 3, 4, 5].map(uid);

Deno.test({
  name: 'crests: enqueue, sweep, and the backfill order',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const h = await crestsDb({ untilBefore: '20261216000008' });
    const { q, one } = h;
    for (const [u, n] of [[A, 'ann'], [B, 'bob'], [C, 'cat'], [D, 'dan'], [E, 'eve']]) await h.user(u, n);
    const L = lid(1);

    await t.step('before the backfill: events enqueue, but the sweep does nothing and is not scheduled', async () => {
      await canonicalSeason(h, L, [A, B, C, D]);
      await h.complete(L, B, A);
      assertEquals(await q(`select jobname from cron.job where jobname = 'crest_award_sweep'`), []);
      assertEquals((await one(`select public.crest_award_sweep() r`)).r, { status: 'waiting_for_backfill' });
      const reasons = (await q(`select distinct reason from crest_award_requests where league_id = $1 order by 1`, [L]))
        .map((r: Row) => r.reason);
      assertEquals(reasons, ['league_seasons', 'leagues'], 'status changes enqueued (the season fixture inserts rows already scored)');
      assertEquals(Number((await one(`select count(*) n from crest_holdings where crest_id <> 'standard' and crest_id <> 'started_league'`)).n), 0,
        'nothing awarded before the backfill');
    });

    await t.step('the backfill: standard unrevealed (one reveal), history revealed, marker, then the schedule', async () => {
      // A league A made before crests existed, never handed over; one C made and then handed to D.
      await q(`alter table leagues disable trigger trg_crests_on_league_insert`);
      const P1 = lid(2), P2 = lid(3);
      await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, created_at)
               values ($1, 'Old', $2, 'OLDLEAGUE1', 8, 'matchup', now() - interval '60 days'),
                      ($3, 'Gone', $4, 'OLDLEAGUE2', 8, 'matchup', now() - interval '60 days')`, [P1, E, P2, D]);
      await q(`alter table leagues enable trigger trg_crests_on_league_insert`);
      await q(`insert into league_members (league_id, user_id, role, joined_at) values
                 ($1, $2, 'commissioner', now() - interval '60 days'),
                 ($3, $4, 'commissioner', now() - interval '60 days')`, [P1, E, P2, D]);
      // D created P2 AND still commissions it, but a commissioner_transferred notice exists (say D handed it
      // over and got it back): the record cannot prove who created it, so no crest. Only the notice rule stops it.
      await q(`insert into league_notifications (league_id, user_id, kind) values ($1, $2, 'commissioner_transferred')`, [P2, D]);
      // Only A's own league-insert trigger gave started_league so far (lid 1, made by the fixture).
      await q(`update user_profiles set worn_crest_id = null where id = $1`, [E]);
      await q(`delete from crest_holdings where crest_id = 'standard' and user_id = $1`, [E]);
      // A league whose takeover notice is gone: the new manager's account is newer than the seat (proven).
      const P3 = lid(8), N = uid(30);
      await h.user(N, 'newbie', `now() - interval '2 days'`);
      await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type)
               values ($1, 'Lost', $2, 'LOSTNOTICE', 8, 'matchup')`, [P3, C]);
      await q(`insert into league_members (league_id, user_id, role, joined_at) values
                 ($1, $2, 'commissioner', now() - interval '60 days'), ($1, $3, 'member', now() - interval '59 days')`, [P3, C, N]);
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status, kind, seat_user_id)
               values ($1, $2, 'takeover', 'TKLOST0003', 'accepted', 'takeover', $3)`, [P3, C, uid(97)]);
      // A deleting account that holds the standard crest and wears nothing: the backfill must not dress it.
      const Y2 = uid(42);
      await h.user(Y2, 'yul');
      await q(`update user_profiles set worn_crest_id = null where id = $1`, [Y2]);
      await q(`insert into account_deletions (user_id, stage) values ($1, 'requested')`, [Y2]);
      await applyFrom(h.db, '20261216000008');
      assertEquals((await one(`select worn_crest_id w from user_profiles where id = $1`, [Y2])).w, null, 'backfill: a deleting account is not made to wear');
      assertEquals(await q(`select user_id, source, taken_at = date_trunc('day', now(), 'UTC') as at_record_start
                              from league_seat_takeovers where league_id = $1`, [P3]),
        [{ user_id: N, source: 'record_start', at_record_start: true }], '2b: only the proven seat, from the record start');
      const marker = await one(`select summary from crest_backfill`);
      assert(marker, 'the marker exists');
      assertEquals(marker.summary.leagues, 1);
      assertEquals(marker.summary.record_start_seats, 1);
      assertEquals((await q(`select jobname, command from cron.job where jobname = 'crest_award_sweep'`)).length, 1);
      // Standard: E's restored, unrevealed.
      const es = await one(`select source, revealed_at from crest_holdings where user_id = $1 and crest_id = 'standard'`, [E]);
      assertEquals(es, { source: 'backfill', revealed_at: null });
      // History: revealed already.
      const hist = await q(`select crest_id, revealed_at from crest_holdings where user_id = $1 and source = 'backfill'`, [B]);
      assert(hist.some((r: Row) => r.crest_id === 'champion'));
      assert(hist.every((r: Row) => r.revealed_at !== null), 'what history earned is already in the collection');
      // started_league: exact only (E's untouched league yes; D's handed-over league no).
      const st = await one(`select revealed_at from crest_holdings where user_id = $1 and crest_id = 'started_league'`, [E]);
      assert(st && st.revealed_at !== null);
      assertEquals(await q(`select 1 from crest_holdings where user_id = $1 and crest_id = 'started_league'`, [D]), []);
      // Unrevealed for B is exactly the standard crest.
      assertEquals((await h.as('authenticated', B, () => q(`select crest_id from public.get_unrevealed_crests()`))).map((r: Row) => r.crest_id),
        ['standard']);
    });

    await t.step('after: a scored week enqueues, the sweep drains and gives an UNREVEALED crest', async () => {
      const L2 = lid(4);
      await h.league(L2, C, [C, D, E, A]);
      const m1 = await h.game(L2, { week: 1, t1: { u: E, g: 0 }, t2: { u: C, g: 0 }, scored: false });
      const m2 = await h.game(L2, { week: 1, t1: { u: D, g: 0 }, t2: { u: A, g: 0 }, scored: false });
      await q(`delete from crest_award_requests`);
      await h.score(m1, 70, 10, E);
      await h.score(m2, 1, 2, A);
      assertEquals(Number((await one(`select count(*) n from crest_award_requests where league_id = $1 and reason = 'matchups'`, [L2])).n), 2);
      const s = await one(`select public.crest_award_sweep() r`);
      assertEquals(s.r.status, 'ok');
      assertEquals(s.r.errors, 0);
      assertEquals(Number((await one(`select count(*) n from crest_award_requests`)).n), 0, 'drained');
      const eb = await one(`select revealed_at, week_number from crest_holdings where user_id = $1 and crest_id = 'best_week'`, [E]);
      assertEquals(eb, { revealed_at: null, week_number: 1 });
      const run = await one(`select last_report from crest_league_runs where league_id = $1`, [L2]);
      assert(run.last_report.given.some((g: Row) => g.crest === 'best_week' && g.user_id === E));
      assertEquals(run.last_report.looked_at.complete_weeks, [1]);
    });

    await t.step('a broken queue never fails the scoring write', async () => {
      const L3 = lid(5);
      await h.league(L3, A, [A, B, C, D]);
      const m = await h.game(L3, { week: 1, t1: { u: A, g: 0 }, t2: { u: B, g: 0 }, scored: false });
      await q(`alter table crest_award_requests rename to crest_award_requests_x`);
      try {
        await h.score(m, 5, 4, A); // must not throw
        assertEquals(Number((await one(`select team1_gain g from matchups where id = $1`, [m])).g), 5, 'the score was written');
      } finally {
        await q(`alter table crest_award_requests_x rename to crest_award_requests`);
      }
    });

    await t.step('a league whose award fails stays queued with its error; the next sweep heals it', async () => {
      const L4 = lid(6);
      await h.league(L4, A, [A, B, C, D]);
      const m = await h.game(L4, { week: 1, t1: { u: C, g: 0 }, t2: { u: D, g: 0 }, scored: false });
      await q(`alter function public._crest_season(uuid) rename to _crest_season_ok`);
      await q(`create function public._crest_season(p uuid) returns table(ok boolean, reason text, season_number int,
                 completed_at timestamptz, champion text, runner_up text, final_standings jsonb, final_week_start timestamptz)
               language plpgsql as $$ begin if p = '${L4}' then raise exception 'boom'; end if;
                 return query select * from public._crest_season_ok(p); end $$`);
      await h.score(m, 9, 1, C);
      const s = await one(`select public.crest_award_sweep() r`);
      // Two leagues fail: L4 itself, and lid(5), whose members also play in L4 (its three_seasons read calls
      // _crest_season(L4)). Every other league still ran: one league's failure is contained to its subtransaction.
      assertEquals((await q(`select league_id from crest_league_runs where last_error is not null order by 1`)).map((r: Row) => r.league_id),
        [lid(5), L4]);
      assertEquals(s.r.errors, 2);
      assert(Number((await one(`select count(*) n from crest_award_requests where league_id = $1`, [L4])).n) > 0, 'still queued');
      const err = await one(`select last_error, error_count from crest_league_runs where league_id = $1`, [L4]);
      assert(err.last_error.includes('boom'));
      await q(`drop function public._crest_season(uuid)`);
      await q(`alter function public._crest_season_ok(uuid) rename to _crest_season`);
      const s2 = await one(`select public.crest_award_sweep() r`);
      assertEquals(s2.r.errors, 0);
      assertEquals(Number((await one(`select count(*) n from crest_award_requests where league_id = $1`, [L4])).n), 0);
      assertEquals((await one(`select error_count from crest_league_runs where league_id = $1`, [L4])).error_count, 0);
    });

    await t.step('a league that keeps failing backs off; a run stops starting leagues past its time budget', async () => {
      const L5 = lid(9);
      await h.league(L5, A, [A, B, C, D]);
      await q(`delete from crest_award_requests`);
      await q(`insert into crest_award_requests (league_id, reason) values ($1, 'test')`, [L5]);
      await q(`insert into crest_league_runs (league_id, last_error, last_error_at, error_count) values ($1, 'x', now(), 3)
               on conflict (league_id) do update set last_error = 'x', last_error_at = now(), error_count = 3`, [L5]);
      const s1 = (await one(`select public.crest_award_sweep() r`)).r;
      assert(s1.backed_off >= 1, JSON.stringify(s1));
      assertEquals(Number((await one(`select count(*) n from crest_award_requests where league_id = $1`, [L5])).n), 1, 'still queued');
      await q(`update crest_league_runs set error_count = 0 where league_id = $1`, [L5]);
      const s2 = (await one(`select public.crest_award_sweep(25, interval '0 seconds') r`)).r;
      assertEquals([s2.stopped_on_budget, s2.leagues_run], [true, 0]);
      const s3 = (await one(`select public.crest_award_sweep() r`)).r;
      assertEquals(s3.stopped_on_budget, false);
      assertEquals(Number((await one(`select count(*) n from crest_award_requests where league_id = $1`, [L5])).n), 0);
    });

    await t.step('a league queued on every run is still evaluated whole: a Mag 7 buy (never queued) is found', async () => {
      // Copilot on #650 read last_full_at on a queued run as starving the daily pass. award_crests has ONE mode,
      // so a queued run IS the league's full evaluation. Pinned: the buy enqueues nothing, the league is kept busy
      // with matchup events, and its queued runs still give the crest.
      const L6 = lid(10);
      await h.league(L6, A, [A, B, C, D], { weeks: 3 });
      await q(`delete from crest_holdings where crest_id = 'mag7'`);
      let pick = 50;
      for (const s of ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'NVDA', 'META']) {
        await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number) values ($1, $2, $3, 1, 1, 3, $4)`,
          [L6, A, s, pick++]);
      }
      const ws = [];
      for (const w of [1, 2, 3]) ws.push(await h.game(L6, { week: w, t1: { u: C, g: 0 }, t2: { u: D, g: 0 }, scored: false }));
      await q(`delete from crest_award_requests`);
      await h.score(ws[0], 1, 2, D);
      await one(`select public.crest_award_sweep() r`);
      const full1 = (await one(`select last_full_at from crest_league_runs where league_id = $1`, [L6])).last_full_at;
      await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value) values ($1, $2, 'TSLA', 'buy', 1, 1, 1)`, [L6, A]);
      assertEquals(Number((await one(`select count(*) n from crest_award_requests where league_id = $1`, [L6])).n), 0, 'a buy enqueues nothing');
      await h.score(ws[1], 3, 2, C); // keeps the league queued
      await one(`select public.crest_award_sweep() r`);
      assert((await h.crestsOf(A)).includes('mag7'), 'the queued run evaluated the whole league');
      const full2 = (await one(`select last_full_at from crest_league_runs where league_id = $1`, [L6])).last_full_at;
      assert(full2 >= full1);
    });

    await t.step('the top-up skips an account whose deletion is requested (its profile still exists until the scrub)', async () => {
      // scrub_deleted_manager deletes the profile (20261125000005:214), but between account_deletion_open
      // (stage 'requested') and the scrub the profile and the ledger row coexist: the guard is live there.
      const Z = uid(40);
      await h.user(Z, 'zed');
      await q(`update user_profiles set worn_crest_id = null where id = $1`, [Z]);
      await q(`delete from crest_holdings where user_id = $1`, [Z]);
      await q(`insert into account_deletions (user_id, stage) values ($1, 'requested')`, [Z]);
      const s = (await one(`select public.crest_award_sweep() r`)).r;
      assertEquals(s.status, 'ok');
      assertEquals(await q(`select crest_id from crest_holdings where user_id = $1`, [Z]), [], 'no standard crest for a deleting account');
      assertEquals((await one(`select worn_crest_id w from user_profiles where id = $1`, [Z])).w, null);
      // ...and one that still HOLDS the standard crest but wears nothing is not made to wear it.
      const Y = uid(41);
      await h.user(Y, 'yan');
      await q(`update user_profiles set worn_crest_id = null where id = $1`, [Y]);
      await q(`insert into account_deletions (user_id, stage) values ($1, 'requested')`, [Y]);
      await one(`select public.crest_award_sweep() r`);
      assertEquals((await one(`select worn_crest_id w from user_profiles where id = $1`, [Y])).w, null, 'a deleting account is not made to wear');
    });

    await t.step('the sweep tops up a missing standard crest and wears it', async () => {
      await q(`update user_profiles set worn_crest_id = null where id = $1`, [D]);
      await q(`delete from crest_holdings where user_id = $1 and crest_id = 'standard'`, [D]);
      const s = await one(`select public.crest_award_sweep() r`);
      assertEquals(s.r.standard_topped_up, 1);
      assert((await h.crestsOf(D)).includes('standard'));
    });
  },
});
