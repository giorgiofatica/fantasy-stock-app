/**
 * award_crests (20261216000003): every in-league crest's EARN and HOLD-BACK case, on the whole chain.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/crests_award.pglite.test.ts
 *
 * The canonical season (crests_harness.ts canonicalSeason) and what it must give:
 *   standard        everyone (signup)            started_league  A (league insert)
 *   first_draft     A B C D                      first_week_won  A D (W1), C B (W2), B (final)
 *   best_week       A (W1, W3), B (W2)           worst_week      C (W1), D (W2), B (W3, percent split)
 *   biggest_margin  A + D (W1 tie), B (W2), A    beat_first_place C (W2 beat A), B (final beat seed 1 A)
 *   made_playoffs   A B                          champion B, runner_up A
 *   top_seed A, top_scorer B, last_place D, unbeaten nobody.
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { canonicalSeason, crestsDb, lid, type Row, uid } from './crests_harness.ts';

const [A, B, C, D, E, F] = [1, 2, 3, 4, 5, 6].map(uid);
const BOT = 'bot-1';

Deno.test({
  name: 'crests: award_crests earns and holds back',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const h = await crestsDb();
    const { q, one, award, crestsOf, holders, count } = h;
    for (const [u, n] of [[A, 'ann'], [B, 'bob'], [C, 'cat'], [D, 'dan'], [E, 'eve'], [F, 'fox']]) await h.user(u, n);

    await t.step('the canonical season gives exactly the expected crests', async () => {
      const L = lid(1);
      await canonicalSeason(h, L, [A, B, C, D]);
      await h.complete(L, B, A);
      const r = await award(L);
      assertEquals(r.status, 'ok');
      assertEquals(await holders('first_draft'), [A, B, C, D].sort());
      assertEquals(await holders('first_week_won'), [A, B, C, D].sort());
      assertEquals(await holders('best_week'), [A, B].sort());
      assertEquals(await holders('worst_week'), [B, C, D].sort());
      assertEquals(await holders('biggest_margin'), [A, B, D].sort());
      assertEquals(await holders('beat_first_place'), [B, C].sort());
      assertEquals(await holders('made_playoffs'), [A, B].sort());
      assertEquals(await holders('champion'), [B]);
      assertEquals(await holders('runner_up'), [A]);
      assertEquals(await holders('top_seed'), [A]);
      assertEquals(await holders('top_scorer'), [B]);
      assertEquals(await holders('last_place'), [D]);
      assertEquals(await holders('unbeaten'), []);
      assertEquals(await holders('started_league'), [A]);
      assertEquals(await holders('standard'), [A, B, C, D, E, F].sort());
      // why: the week is kept, and the earliest week for a crest earned twice.
      assertEquals((await one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'best_week'`, [A])).w, 1);
      assertEquals((await one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'beat_first_place'`, [C])).w, 2);
      assertEquals((await one(`select league_id l, revealed_at from crest_holdings where user_id = $1 and crest_id = 'champion'`, [B])).l, L);
      assertEquals((await one(`select revealed_at from crest_holdings where user_id = $1 and crest_id = 'champion'`, [B])).revealed_at, null,
        'a normal run leaves it for the reveal');
      // the report names what it gave
      assert(r.given.some((g: Row) => g.crest === 'champion' && g.user_id === B));
      assertEquals(r.held_back, []);
      // "Why you got it" keeps the league's name as it was: a later rename does not reach the holding.
      const name = (await one(`select name from leagues where id = $1`, [L])).name;
      await q(`update leagues set name = 'Renamed later' where id = $1`, [L]);
      const mine = await h.as('authenticated', B, () => q(`select league_name from public.get_my_crests() where crest_id = 'champion'`));
      assertEquals(mine[0].league_name, name);
    });

    await t.step('running twice writes nothing', async () => {
      const before = await count();
      const snap = JSON.stringify(await q(`select * from crest_holdings order by user_id, crest_id`));
      const r = await award(lid(1));
      assertEquals(r.given, []);
      assertEquals(await count(), before);
      assertEquals(JSON.stringify(await q(`select * from crest_holdings order by user_id, crest_id`)), snap);
    });

    await t.step('a half-scored week holds its weekly crests back, then gives them when complete', async () => {
      const L = lid(2);
      await h.league(L, C, [C, D, E, F]);
      await h.game(L, { week: 1, t1: { u: E, g: 70 }, t2: { u: F, g: 10 } });
      const open = await h.game(L, { week: 1, t1: { u: C, g: 0 }, t2: { u: D, g: 0 }, scored: false });
      const r1 = await award(L);
      assert(r1.held_back.some((x: Row) => x.reason === 'week_incomplete' && x.week === 1 && x.scored === 1 && x.total === 2),
        JSON.stringify(r1.held_back));
      assertFalse((await crestsOf(E)).includes('best_week'), 'E is best of the SCORED rows but the week is not complete');
      assertFalse((await crestsOf(F)).includes('worst_week'));
      assert((await crestsOf(E)).includes('first_week_won'), 'a scored win is a win at once');
      // C then scores 90 (the real best), D -5 (the real worst).
      await h.score(open, 90, -5, C);
      const r2 = await award(L);
      assertEquals(r2.held_back.filter((x: Row) => x.reason === 'week_incomplete'), []);
      assert((await crestsOf(C)).includes('best_week'));
      assert((await crestsOf(D)).includes('worst_week'));
      assertFalse((await crestsOf(E)).includes('best_week'), 'never given on the partial view');
      assertFalse((await crestsOf(F)).includes('worst_week'));
    });

    await t.step('a half-made draft gives nothing; the finished draft gives first_draft', async () => {
      const L = lid(3);
      await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks)
               values ($1, 'Half', $2, 'HALFDRAFT1', 8, 'matchup', 3)`, [L, A]);
      for (const [i, u] of [A, E].entries()) {
        await q(`insert into league_members (league_id, user_id, role, joined_at) values ($1, $2, $3, now() - interval '1 day' + ($4 || ' min')::interval)`,
          [L, u, u === A ? 'commissioner' : 'member', String(i)]);
      }
      await q(`update leagues set draft_status = 'in_progress', draft_started_at = now() where id = $1`, [L]);
      await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number) values ($1, $2, 'AAPL', 1, 1, 1, 1)`, [L, A]);
      // E holds no first_draft from anywhere yet: E's only other league (lid 2) did finish its draft, so use a fresh check.
      const r = await award(L);
      assertEquals(r.status, 'draft_not_completed');
      assertEquals(r.given, []);
      await q(`update leagues set draft_status = 'completed' where id = $1`, [L]);
      const r2 = await award(L);
      assertEquals(r2.status, 'ok');
    });

    await t.step('a season that fails to complete once: nothing season-end until it completes', async () => {
      const L = lid(4);
      await h.league(L, E, [E, F]);
      await h.game(L, { week: 1, t1: { u: E, g: 10 }, t2: { u: F, g: 5 } });
      await h.game(L, { week: 2, t1: { u: F, g: 10 }, t2: { u: E, g: 5 } });
      await h.game(L, { week: 3, t1: { u: E, g: 10 }, t2: { u: F, g: 50 } });
      await q(`update leagues set season_status = 'playoffs' where id = $1`, [L]);
      await h.game(L, { week: 4, t1: { u: F, g: 1 }, t2: { u: E, g: 9 }, playoff: { round: 1, pos: 0, seed1: 1, seed2: 2 } });
      // The final is scored, but complete_league_season failed: completed_at NULL, status still 'playoffs'.
      const r1 = await award(L);
      assertFalse((await crestsOf(E)).includes('champion'));
      assertFalse((await crestsOf(F)).includes('runner_up'));
      assertFalse((await crestsOf(F)).includes('top_seed'), 'season places wait for a real completed season');
      assert((await crestsOf(E)).includes('made_playoffs') && (await crestsOf(F)).includes('made_playoffs'));
      assertEquals(r1.looked_at.season_reason, 'season_not_completed');
      // The heal completes it.
      await h.complete(L, E, F);
      await award(L);
      assert((await crestsOf(E)).includes('champion'));
      assert((await crestsOf(F)).includes('runner_up'));
      assert((await crestsOf(F)).includes('top_seed'));
    });

    await t.step('a fabricated season (no final behind it) gives no champion', async () => {
      const L = lid(5);
      await h.league(L, A, [A, C]);
      await h.game(L, { week: 1, t1: { u: A, g: 1 }, t2: { u: C, g: 2 } });
      await q(`update league_seasons set completed_at = now(), champion_user_id = $2, runner_up_user_id = $3,
                 final_standings = '[]' where league_id = $1`, [L, A, C]);
      await q(`update leagues set season_status = 'completed' where id = $1`, [L]);
      const before = (await crestsOf(A)).includes('champion');
      const r = await award(L);
      assertEquals(r.looked_at.real_season, false);
      assertEquals(r.looked_at.season_reason, 'no_playoff_final');
      assert(r.held_back.some((x: Row) => x.crest === 'season_end' && x.reason === 'no_playoff_final'));
      assertEquals((await crestsOf(A)).includes('champion'), before);
    });

    await t.step('final_standings that disagree with the matchups hold the season places back', async () => {
      const L = lid(6);
      await canonicalSeason(h, L, [C, D, E, F]);
      // Stored standings with C and D swapped (the standings table lagged).
      const fs = [{ user_id: C, rank: 1 }, { user_id: D, rank: 2 }, { user_id: E, rank: 4 }, { user_id: F, rank: 3 }];
      await h.complete(L, D, C, fs);
      const before = { topScorer: await holders('top_scorer'), last: await holders('last_place') };
      const r = await award(L);
      assert(r.held_back.some((x: Row) => x.reason === 'final_standings_mismatch'), JSON.stringify(r.held_back));
      assertEquals(await holders('top_scorer'), before.topScorer);
      assertEquals(await holders('last_place'), before.last);
      assert((await crestsOf(D)).includes('champion'), 'the champion does not depend on the places');
    });

    await t.step('a dollar tie for the best week with a NULL percent gives it to each; a bot best week gives nobody', async () => {
      const L = lid(7);
      const G = uid(7), H = uid(8);
      await h.user(G, 'gil'); await h.user(H, 'hal');
      await h.league(L, G, [G, H, BOT, E]);
      await h.game(L, { week: 1, t1: { u: G, g: 50, pct: null }, t2: { u: H, g: 50, pct: 0.5 } });
      await h.game(L, { week: 1, t1: { u: BOT, g: 1 }, t2: { u: E, g: 2 } });
      await h.game(L, { week: 2, t1: { u: G, g: 1 }, t2: { u: BOT, g: 900 } });
      await h.game(L, { week: 2, t1: { u: H, g: 2 }, t2: { u: E, g: 3 } });
      await award(L);
      assert((await crestsOf(G)).includes('best_week') && (await crestsOf(H)).includes('best_week'),
        'a NULL percent never splits a tie');
      const w2 = await q(`select user_id from crest_holdings where crest_id = 'best_week' and league_id = $1 and week_number = 2`, [L]);
      assertEquals(w2, [], 'the bot had the best week 2: nobody earns it');
      assertEquals(await q(`select 1 from crest_holdings where user_id::text like 'bot%'`), []);
    });

    await t.step('biggest_margin holds back a week with a not_recorded row', async () => {
      const L = lid(8);
      // Fresh managers: nobody here holds biggest_margin yet, so the hold is the only thing that can stop it.
      const [P, Q, R, S] = [61, 62, 63, 64].map(uid);
      for (const [u, n] of [[P, 'pam'], [Q, 'quiz'], [R, 'ria'], [S, 'stu']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R, S]);
      await h.game(L, { week: 1, t1: { u: P, g: 500 }, t2: { u: Q, g: 0 }, reason: 'not_recorded' });
      await h.game(L, { week: 1, t1: { u: R, g: 3 }, t2: { u: S, g: 2 } });
      const r = await award(L);
      assert(r.held_back.some((x: Row) => x.crest === 'biggest_margin' && x.reason === 'not_recorded' && x.week === 1));
      assertEquals(await q(`select 1 from crest_holdings where crest_id = 'biggest_margin' and league_id = $1`, [L]), []);
    });

    await t.step('a deleted seat mid-season: its weeks still complete and the others earn', async () => {
      const L = lid(9);
      const G = uid(9), H = uid(10), I = uid(11), Z = uid(12);
      for (const [u, n] of [[G, 'gwen'], [H, 'huw'], [I, 'ida'], [Z, 'zed']]) await h.user(u, n);
      await h.league(L, G, [G, H, I, Z]);
      await h.game(L, { week: 1, t1: { u: G, g: 10 }, t2: { u: Z, g: 5 } });
      await h.game(L, { week: 1, t1: { u: H, g: 1 }, t2: { u: I, g: 2 } });
      // Z deletes their account after week 1 (the scrub: ledger row, profile gone, seat marked deleted).
      await q(`insert into account_deletions (user_id, stage) values ($1, 'scrubbed')`, [Z]);
      await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L, Z]);
      await q(`delete from user_profiles where id = $1`, [Z]);
      await h.game(L, { week: 2, t1: { u: Z, g: 400 }, t2: { u: H, g: 3 } });
      await h.game(L, { week: 2, t1: { u: G, g: 7 }, t2: { u: I, g: 8 } });
      await h.game(L, { week: 3, t1: { u: I, g: 9 }, t2: { u: Z, g: -9 } });
      await h.game(L, { week: 3, t1: { u: G, g: 30 }, t2: { u: H, g: 1 } });
      const r = await award(L);
      assertEquals(r.looked_at.complete_weeks, [1, 2, 3], 'the deleted seat still plays: every week completes');
      assert((await crestsOf(G)).includes('best_week'), 'G best in weeks 1 and 3');
      assertEquals((await h.one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'biggest_margin'`, [G])).w, 1,
        'G won week 1 by the widest margin (5 over 1) and week 3 (29 over 18)');
      assertEquals(await q(`select 1 from crest_holdings where crest_id = 'biggest_margin' and league_id = $1 and week_number = 2`, [L]), [],
        'the deleted seat won week 2 by the most: nobody earns it');
      assertEquals(await q(`select 1 from crest_holdings where user_id = $1`, [Z]), [], 'the deleted manager earns nothing');
      assertEquals(await q(`select 1 from crest_holdings where crest_id = 'best_week' and league_id = $1 and week_number = 2`, [L]), [],
        'the deleted seat had the best week 2: nobody earns it');
    });

    await t.step('a lost takeover time cuts off ONLY that seat, before the record start; everyone else earns', async () => {
      const L = lid(10);
      const [P, Q, R, T] = [81, 82, 83, 84].map(uid);
      for (const [u, n] of [[P, 'pel'], [Q, 'qat'], [R, 'rho']]) await h.user(u, n);
      await h.user(T, 'tak', `now() - interval '5 days'`); // T's account is newer than the seat T holds: a takeover
      await h.league(L, P, [P, Q, R, T], { picksAt: `now() - interval '80 days'` }); // drafted before week 1
      // The accepted code (it names only the OLD seat id); its notice is gone.
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status, kind, seat_user_id)
               values ($1, $2, 'takeover', 'TKLOST0001', 'accepted', 'takeover', $3)`, [L, P, uid(99)]);
      await h.game(L, { week: 1, t1: { u: T, g: 900 }, t2: { u: P, g: 1 } }); // the seat's best week, BEFORE T's record
      await h.game(L, { week: 1, t1: { u: R, g: 3 }, t2: { u: Q, g: 2 } });
      await h.game(L, { week: 2, t1: { u: Q, g: 500 }, t2: { u: P, g: 0 } }); // Q's best week
      await h.game(L, { week: 2, t1: { u: R, g: 4 }, t2: { u: T, g: 2 } });
      await h.game(L, { week: 3, t1: { u: T, g: 80 }, t2: { u: Q, g: 10 } }); // T's best week, AFTER the record start
      await h.game(L, { week: 3, t1: { u: P, g: 5 }, t2: { u: R, g: 6 } });
      await q(`update leagues set season_status = 'playoffs' where id = $1`, [L]);
      await h.game(L, { week: 4, t1: { u: R, g: 1 }, t2: { u: Q, g: 9 }, playoff: { round: 1, pos: 0, seed1: 1, seed2: 2 } });
      await h.complete(L, Q, R);
      // The backfill's step 2b, with the record starting between weeks 2 and 3.
      const rec = await one(`select public._crest_resolve_unattributed($1, ${h.weekStart(3)} - interval '1 day') r`, [L]);
      assertEquals(rec.r.map((x: Row) => x.user_id), [T], 'only the proven seat');
      const r = await award(L);
      assertEquals(r.status, 'ok');
      assert(r.held_back.some((x: Row) => x.reason === 'unattributed_takeover' && x.user_id === T), JSON.stringify(r.held_back));
      assertEquals((await one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'best_week'`, [Q])).w, 2,
        'another manager\'s best week is given');
      assert((await crestsOf(Q)).includes('champion'), 'and their championship');
      assertEquals((await one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'best_week'`, [T])).w, 3,
        'the taken seat earns from the record start, not its week-1 best');
      assertFalse((await crestsOf(T)).includes('first_draft'), 'the draft was before the record start');
      assertFalse((await crestsOf(T)).includes('top_scorer') || (await crestsOf(T)).includes('last_place'),
        'season-long places need the seat held all regular season');
      assertEquals(await q(`select 1 from crest_holdings where league_id = $1 and week_number = 1 and crest_id = 'best_week'`, [L]), [],
        'week 1 best belonged to the seat before T\'s record: nobody');
      assert((await crestsOf(R)).includes('first_draft') && (await crestsOf(P)).includes('first_draft'), 'the others untouched');
    });

    await t.step('a lost takeover whose seat cannot be proven: every seat that could be it, never the creator', async () => {
      const L = lid(16);
      const [P, Q, R, S] = [91, 92, 93, 94].map(uid);
      for (const [u, n] of [[P, 'pom'], [Q, 'qua'], [R, 'rum'], [S, 'sid']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R, S]);
      // P made the league and its row with it (the proven creator); nobody's account is newer than their seat.
      await q(`update league_members set joined_at = (select created_at from leagues where id = $1) where league_id = $1 and user_id = $2`, [L, P]);
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status, kind, seat_user_id)
               values ($1, $2, 'takeover', 'TKLOST0002', 'accepted', 'takeover', $3)`, [L, P, uid(98)]);
      await h.game(L, { week: 1, t1: { u: P, g: 70 }, t2: { u: Q, g: 1 } });
      await h.game(L, { week: 1, t1: { u: R, g: 3 }, t2: { u: S, g: 2 } });
      const r = await award(L);
      const held = r.held_back.filter((x: Row) => x.reason === 'unattributed_takeover').map((x: Row) => x.user_id).sort();
      assertEquals(held, [Q, R, S].sort(), 'the three seats that could be it, cut off from this run');
      assert((await crestsOf(P)).includes('best_week'), 'the creator is untouched');
      assertFalse((await crestsOf(R)).includes('first_week_won'), 'R\'s week-1 win was before the record start');
      assertEquals((await award(L)).given, [], 'idempotent');
    });

    await t.step('a wholly missing regular week is NOT complete: nothing that depends on it is given', async () => {
      const L = lid(17);
      const [P, Q, R, S] = [101, 102, 103, 104].map(uid);
      for (const [u, n] of [[P, 'pua'], [Q, 'qeb'], [R, 'rix'], [S, 'sab']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R, S]); // num_weeks 3
      await h.game(L, { week: 1, t1: { u: P, g: 50 }, t2: { u: Q, g: 1 } });
      await h.game(L, { week: 1, t1: { u: R, g: 3 }, t2: { u: S, g: 2 } });
      // week 2 has NO rows at all
      await h.game(L, { week: 3, t1: { u: Q, g: 9 }, t2: { u: P, g: 1 } }); // Q beats first place (P, after week 1)
      await h.game(L, { week: 3, t1: { u: S, g: 3 }, t2: { u: R, g: 2 } });
      await q(`update leagues set season_status = 'playoffs' where id = $1`, [L]);
      await h.game(L, { week: 4, t1: { u: P, g: 9 }, t2: { u: S, g: 1 }, playoff: { round: 1, pos: 0, seed1: 1, seed2: 2 } });
      await h.complete(L, P, S);
      const r = await award(L);
      assert(r.held_back.some((x: Row) => x.reason === 'week_incomplete' && x.week === 2 && x.total === 0), JSON.stringify(r.held_back));
      assertFalse((await crestsOf(Q)).includes('beat_first_place'), 'week 3 rests on a missing week 2');
      assert(r.held_back.some((x: Row) => x.crest === 'season_places' && x.reason === 'regular_season_incomplete'));
      assertFalse((await crestsOf(P)).includes('top_seed') || (await crestsOf(P)).includes('top_scorer'));
      assert((await crestsOf(P)).includes('champion'), 'the scored final still stands');
      assert((await crestsOf(Q)).includes('best_week'), 'week 3 itself is complete');
    });

    await t.step('a lost takeover no live seat can be: reported, nothing held, nothing excluded elsewhere', async () => {
      const L = lid(18);
      const [P, Q, R, S] = [111, 112, 113, 114].map(uid);
      for (const [u, n] of [[P, 'pov'], [Q, 'qip'], [R, 'rad'], [S, 'sly']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R, S]);
      await q(`update league_members set joined_at = (select created_at from leagues where id = $1) where league_id = $1 and user_id = $2`, [L, P]);
      // Q, R hold recorded takeovers; S's seat is deleted (its manager deleted their account too).
      for (const u of [Q, R]) {
        await q(`insert into league_seat_takeovers (league_id, user_id, taken_at, source) values ($1, $2, now() - interval '300 days', 'notice_backfill')`, [L, u]);
        await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status, kind, seat_user_id)
                 values ($1, $2, 'takeover', $3, 'accepted', 'takeover', $4)`, [L, P, 'TKREC' + u.slice(-5), uid(96)]);
      }
      await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L, S]);
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status, kind, seat_user_id)
               values ($1, $2, 'takeover', 'TKNOSEAT01', 'accepted', 'takeover', $3)`, [L, P, uid(95)]);
      await h.game(L, { week: 1, t1: { u: P, g: 70 }, t2: { u: Q, g: 1 } });
      await h.game(L, { week: 1, t1: { u: R, g: 3 }, t2: { u: S, g: 2 } });
      const r = await award(L);
      assert(r.held_back.some((x: Row) => x.reason === 'lost_takeover_no_live_seat' && x.count === 1), JSON.stringify(r.held_back));
      assertEquals((await one(`select public._crest_league_unattributed($1) u`, [L])).u, false);
      assertEquals(await q(`select 1 from league_seat_takeovers where league_id = $1 and source = 'record_start'`, [L]), []);
      assert((await crestsOf(P)).includes('best_week'));
    });

    await t.step('a manager on a bye is in the running for the best and the worst week; an unscored bye holds its week', async () => {
      // process-week-results writes a bye's team1_gain as the manager's REAL weekly gain (index.ts:1046-1054), or
      // refuses the row and leaves it NULL when that manager cannot be scored (index.ts:929-946). Both cases here.
      const L = lid(19);
      const [P, Q, R] = [121, 122, 123].map(uid);
      for (const [u, n] of [[P, 'pyx'], [Q, 'qor'], [R, 'ram']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R]); // three teams: one bye a week
      await h.game(L, { week: 1, t1: { u: P, g: 10 }, t2: { u: Q, g: 5 } });
      await h.game(L, { week: 1, t1: { u: R, g: -500 } }); // R's bye: the worst week of week 1
      await h.game(L, { week: 2, t1: { u: P, g: 30 }, t2: { u: R, g: 20 } });
      await h.game(L, { week: 2, t1: { u: Q, g: 900 } }); // Q's bye: the best week of week 2
      await h.game(L, { week: 3, t1: { u: Q, g: 1 }, t2: { u: R, g: 2 } });
      await h.game(L, { week: 3, t1: { u: P, g: 0 }, scored: false }); // P's bye, refused by the scorer: NULL
      const r = await award(L);
      assertEquals((await one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'worst_week'`, [R])).w, 1,
        'the bye manager had the worst week');
      assertEquals((await one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'best_week'`, [Q])).w, 2,
        'the bye manager had the best week');
      assert(r.held_back.some((x: Row) => x.reason === 'week_incomplete' && x.week === 3 && x.scored === 1 && x.total === 2),
        JSON.stringify(r.held_back));
      assertEquals(await q(`select crest_id from crest_holdings where league_id = $1 and week_number = 3
                              and crest_id in ('best_week', 'worst_week', 'biggest_margin', 'beat_first_place')`, [L]), [],
        'no whole-week crest for a week whose bye is not scored');
      // (R's week-3 win is its own scored row: first_week_won counts at once, by design.)
      assertEquals(r.looked_at.complete_weeks, [1, 2]);
    });

    await t.step('a bye is never a win, even in an old row written under the bye-as-win rule', async () => {
      // Today the scorer writes a NULL winner on a bye (playoff-progression.ts:158 -> index.ts:1051). Before
      // 2026-09-29 a bye WAS a win, and such rows survive with outcome_reason 'not_recorded'
      // (20261011000000_league_standings_ranked.sql:35). A crest is never taken back, so the guard must hold on them.
      const L = lid(20);
      const [P, Q, R] = [131, 132, 133].map(uid);
      for (const [u, n] of [[P, 'pli'], [Q, 'qeu'], [R, 'rok']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R]);
      await h.game(L, { week: 1, t1: { u: R, g: 40 }, reason: 'not_recorded' }); // R's bye...
      await q(`update matchups set winner_user_id = $2 where league_id = $1 and week_number = 1 and team2_user_id is null`, [L, R]); // ...as an old "win"
      await h.game(L, { week: 1, t1: { u: P, g: 9 }, t2: { u: Q, g: 1 }, reason: 'not_recorded' });
      await h.game(L, { week: 2, t1: { u: Q, g: 3 }, reason: 'bye_no_result' });
      await q(`update matchups set winner_user_id = $2 where league_id = $1 and week_number = 2 and team2_user_id is null`, [L, Q]); // hand-written
      await h.game(L, { week: 2, t1: { u: R, g: 1 }, t2: { u: P, g: 2 } });
      await award(L);
      assertFalse((await crestsOf(R)).includes('first_week_won'), 'an old bye "win" is not a win');
      assertFalse((await crestsOf(Q)).includes('first_week_won'), 'a bye_no_result row with a winner is not a win');
      await h.game(L, { week: 3, t1: { u: Q, g: 8 }, t2: { u: R, g: 2 } }); // Q's first real win
      await h.game(L, { week: 3, t1: { u: P, g: 0 }, reason: 'bye_no_result' });
      await award(L);
      assertEquals((await one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'first_week_won'`, [Q])).w, 3);
      assertFalse((await crestsOf(R)).includes('first_week_won'));
    });

    await t.step('a half-written two-sided row is not scored; a playoff placeholder (team2 NULL) is not scored', async () => {
      // The rule PR #649 settled for process-week-results (Copilot on #650): regular season, team1_gain AND (a bye OR
      // team2_gain); playoffs, both teams and both gains.
      const L = lid(21);
      const [P, Q, R, S] = [141, 142, 143, 144].map(uid);
      for (const [u, n] of [[P, 'pen'], [Q, 'quo'], [R, 'ren'], [S, 'sam2']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R, S], { weeks: 1, playoffTeams: 2 });
      const half = await h.game(L, { week: 1, t1: { u: P, g: 900 }, t2: { u: Q, g: 0 }, scored: false });
      await q(`update matchups set team1_gain = 900, winner_user_id = $2, outcome_reason = 'dollar_gain' where id = $1`, [half, P]); // team2_gain NULL
      await h.game(L, { week: 1, t1: { u: R, g: 3 }, t2: { u: S, g: 2 } });
      const r1 = await award(L);
      assert(r1.held_back.some((x: Row) => x.reason === 'week_incomplete' && x.week === 1 && x.scored === 1 && x.total === 2),
        JSON.stringify(r1.held_back));
      assertFalse((await crestsOf(P)).includes('best_week'), 'week-level crests wait for the other half');
      assertFalse((await crestsOf(P)).includes('first_week_won'), 'a half-written row is not a win yet');
      assert((await crestsOf(R)).includes('first_week_won'), 'the whole row beside it is');
      // The other half lands: the week completes (the enqueue trigger fires on team2_gain too).
      await q(`delete from crest_award_requests where league_id = $1`, [L]);
      await q(`update matchups set team2_gain = 5, team1_percent_gain = 0.9, team2_percent_gain = 0.005 where id = $1`, [half]);
      assertEquals(Number((await one(`select count(*) n from crest_award_requests where league_id = $1`, [L])).n), 1);
      await award(L);
      assert((await crestsOf(P)).includes('best_week') && (await crestsOf(P)).includes('first_week_won'));
      // Playoffs: a final with an EMPTY slot and a gain on team1 is a placeholder, not a scored final.
      await q(`update leagues set season_status = 'playoffs' where id = $1`, [L]);
      await h.game(L, { week: 2, t1: { u: R, g: 50 }, playoff: { round: 1, pos: 0, seed1: 1 } });
      await q(`update matchups set winner_user_id = $2, outcome_reason = 'playoff_no_opponent'
                where league_id = $1 and is_playoff`, [L, R]);
      await q(`update league_seasons set completed_at = now(), champion_user_id = $2, runner_up_user_id = null,
                 final_standings = '[]' where league_id = $1`, [L, R]);
      const r2 = await award(L);
      assertEquals(r2.looked_at.season_reason, 'no_scored_final', 'a placeholder final is not a scored final');
      assertFalse((await crestsOf(R)).includes('champion'));
    });

    await t.step('a manager mid-deletion (ledger row, profile not yet scrubbed) earns nothing', async () => {
      const L = lid(11);
      const [P, Q, R, S] = [31, 32, 33, 34].map(uid);
      for (const [u, n] of [[P, 'pia'], [Q, 'quin'], [R, 'rex'], [S, 'sol']]) await h.user(u, n);
      await q(`insert into account_deletions (user_id, stage) values ($1, 'requested')`, [Q]);
      await h.league(L, P, [P, Q, R, S]);
      await h.game(L, { week: 1, t1: { u: Q, g: 900 }, t2: { u: P, g: 1 } });
      await h.game(L, { week: 1, t1: { u: R, g: 3 }, t2: { u: S, g: 2 } });
      await award(L);
      // Both standard crests came at signup (20270102000000 added Navy), before the ledger row.
      assertEquals((await crestsOf(Q)).filter((c: string) => c !== 'standard' && c !== 'standard_navy'), [], 'the ledger row alone stops every award');
      assert((await crestsOf(R)).includes('first_week_won'));
    });

    await t.step('beat_first_place cannot be earned in week 1 (first place is only join order then)', async () => {
      const L = lid(12);
      const [P, Q, R, S] = [41, 42, 43, 44].map(uid);
      for (const [u, n] of [[P, 'pat'], [Q, 'quill'], [R, 'rue'], [S, 'sam']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R, S]); // P joined first: "first" through week 0
      await h.game(L, { week: 1, t1: { u: P, g: 1 }, t2: { u: Q, g: 9 } }); // Q beats P in week 1
      await h.game(L, { week: 1, t1: { u: R, g: 3 }, t2: { u: S, g: 2 } });
      await award(L);
      assertFalse((await crestsOf(Q)).includes('beat_first_place'));
    });

    await t.step('made_playoffs reads every round: a seed with a bye (round 2 only) earns it', async () => {
      const L = lid(13);
      const [P, Q, R, S] = [51, 52, 53, 54].map(uid);
      for (const [u, n] of [[P, 'pip'], [Q, 'quinn'], [R, 'roy'], [S, 'sue']]) await h.user(u, n);
      await h.league(L, P, [P, Q, R, S], { weeks: 1, playoffTeams: 3 });
      await h.game(L, { week: 1, t1: { u: P, g: 9 }, t2: { u: Q, g: 1 } });
      await h.game(L, { week: 1, t1: { u: R, g: 5 }, t2: { u: S, g: 2 } });
      await q(`update leagues set season_status = 'playoffs' where id = $1`, [L]);
      // 3-team bracket: seeds 2 and 3 meet in round 1; seed 1 (P) waits in its round-2 slot.
      await h.game(L, { week: 2, t1: { u: R, g: 4 }, t2: { u: Q, g: 3 }, playoff: { round: 1, pos: 0, seed1: 2, seed2: 3 } });
      await h.game(L, { week: 3, t1: { u: P, g: 0 }, t2: { u: R, g: 0 }, scored: false, playoff: { round: 2, pos: 0, seed1: 1, seed2: 2 } });
      await award(L);
      assert((await crestsOf(P)).includes('made_playoffs'), 'the top seed, round 2 only');
      assert((await crestsOf(R)).includes('made_playoffs'));
      assert((await crestsOf(Q)).includes('made_playoffs'));
      assertFalse((await crestsOf(S)).includes('made_playoffs'));
    });

    await t.step('running a league back is not starting one (no started_league for the renewal\'s commissioner)', async () => {
      const [P, Q, R, S] = [71, 72, 73, 74].map(uid);
      for (const [u, n] of [[P, 'pax'], [Q, 'quip'], [R, 'rod'], [S, 'sky']]) await h.user(u, n);
      const L1 = lid(14), L2 = lid(15);
      await h.league(L1, P, [P, Q, R, S]);
      assert((await crestsOf(P)).includes('started_league'), 'P made L1');
      await h.league(L2, Q, [P, Q, R, S], { previous: L1 }); // Q runs it back (as after a handover)
      assertFalse((await crestsOf(Q)).includes('started_league'));
    });
  },
});

Deno.test({
  name: 'crests: a takeover mid-season counts only from the time the seat was taken',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const h = await crestsDb();
    const { q, award, crestsOf } = h;
    for (const [u, n] of [[A, 'ann'], [B, 'bob'], [C, 'cat'], [D, 'dan'], [E, 'eve']]) await h.user(u, n);
    const L = lid(20);
    // Draft long before week 1, so the takeover is after the last pick.
    await h.league(L, A, [A, B, C, D], { picksAt: `now() - interval '80 days'` });
    // B wins week 1 with the best week and the biggest margin; then B's account is deleted.
    await h.game(L, { week: 1, t1: { u: B, g: 900 }, t2: { u: A, g: 1 } });
    await h.game(L, { week: 1, t1: { u: C, g: 3 }, t2: { u: D, g: 2 } });
    await q(`insert into account_deletions (user_id, stage) values ($1, 'scrubbed')`, [B]);
    await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L, B]);
    await q(`delete from user_profiles where id = $1`, [B]);
    // E takes the seat over through the real path: a takeover code from the commissioner, then take_over_team.
    const code = (await h.as('authenticated', A, () => h.one(`select public.create_takeover_invite($1, $2) r`, [L, B]))).r;
    const taken = await h.as('service_role', null, () => h.one(`select public.take_over_team($1, $2) r`, [code.code ?? code, E]));
    assertEquals(taken.r.status, 'taken_over', JSON.stringify(taken.r));
    const tk = await h.one(`select user_id, source from league_seat_takeovers where league_id = $1`, [L]);
    assertEquals(tk, { user_id: E, source: 'take_over_team' }, 'the notice trigger recorded when the seat changed hands');
    // Put the takeover between week 1 and week 2 (the fixture's weeks are in the past).
    await q(`update league_seat_takeovers set taken_at = ${h.weekStart(2)} - interval '1 day' where league_id = $1`, [L]);
    // Week 2: E (the seat) wins with the best week. Week 3: E loses.
    await h.game(L, { week: 2, t1: { u: E, g: 50 }, t2: { u: C, g: 10 } });
    await h.game(L, { week: 2, t1: { u: A, g: 4 }, t2: { u: D, g: 5 } });
    await h.game(L, { week: 3, t1: { u: E, g: 1 }, t2: { u: D, g: 80 } });
    await h.game(L, { week: 3, t1: { u: A, g: 6 }, t2: { u: C, g: 7 } });
    await q(`update leagues set season_status = 'playoffs' where id = $1`, [L]);
    await h.game(L, { week: 4, t1: { u: E, g: 10 }, t2: { u: D, g: 2 }, playoff: { round: 1, pos: 0, seed1: 1, seed2: 2 } });
    await h.complete(L, E, D);
    const r = await award(L);
    assertEquals(r.status, 'ok');
    const e = await crestsOf(E);
    assertFalse(e.includes('first_draft'), 'the draft finished before E held the seat');
    assertEquals((await h.one(`select week_number w from crest_holdings where user_id = $1 and crest_id = 'biggest_margin'`, [E])).w, 2,
      'E earns week 2\'s margin; week 1\'s (899) was B\'s');
    assert(e.includes('best_week'), 'week 2 began after the takeover: E\'s');
    assert(e.includes('first_week_won'));
    assert(e.includes('champion'), 'a season that completes while E holds the seat is E\'s to win');
    assert(e.includes('made_playoffs'));
    assertFalse(e.includes('top_seed') || e.includes('top_scorer') || e.includes('last_place'),
      'season-long places only for a seat held all regular season');
    const wk1 = await q(`select 1 from crest_holdings where league_id = $1 and week_number = 1 and crest_id in ('best_week','biggest_margin')`, [L]);
    assertEquals(wk1, [], 'week 1 belonged to the deleted manager: nobody earns it');
  },
});
