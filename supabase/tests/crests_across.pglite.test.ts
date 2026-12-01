/**
 * award_crests (20261216000003): first_claim_won, unbeaten, and the across-season crests
 * (back_to_back, three_seasons, two_leagues, mag7), earn and hold-back.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/crests_across.pglite.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { crestsDb, lid, uid } from './crests_harness.ts';

const [A, B, C, D] = [1, 2, 3, 4].map(uid);

Deno.test({
  name: 'crests: claims, unbeaten and the across-season crests',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const h = await crestsDb();
    const { q, award, crestsOf } = h;
    for (const [u, n] of [[A, 'ann'], [B, 'bob'], [C, 'cat'], [D, 'dan']]) await h.user(u, n);

    /** A 4-team season (a renewal needs 4 seats): A never loses (unbeaten); A wins the final when aWins. */
    const season = async (L: string, prev: string | undefined, aWins: boolean) => {
      await h.league(L, A, [A, B, C, D], { previous: prev, weeks: 2, playoffTeams: 2 });
      await h.game(L, { week: 1, t1: { u: A, g: 10 }, t2: { u: B, g: 5 } });
      await h.game(L, { week: 1, t1: { u: C, g: 1 }, t2: { u: D, g: 2 } });
      await h.game(L, { week: 2, t1: { u: B, g: 6 }, t2: { u: A, g: 6, pct: 0.007 } }); // a tie: does not break unbeaten
      await h.game(L, { week: 2, t1: { u: C, g: 3 }, t2: { u: D, g: 2 } });
      await q(`update leagues set season_status = 'playoffs' where id = $1`, [L]);
      await h.game(L, { week: 3, t1: { u: A, g: aWins ? 9 : 1 }, t2: { u: B, g: 3 }, playoff: { round: 1, pos: 0, seed1: 1, seed2: 2 } });
      await h.complete(L, aWins ? A : B, aWins ? B : A);
    };

    await t.step('unbeaten: no loss, and a tie does not break it', async () => {
      const L = lid(1);
      await season(L, undefined, true);
      await award(L);
      assert((await crestsOf(A)).includes('unbeaten'));
      assertFalse((await crestsOf(B)).includes('unbeaten'));
      assert((await crestsOf(A)).includes('champion'));
    });

    await t.step('back_to_back: the same champion of a league and its renewal', async () => {
      const L1 = lid(1), L2 = lid(2);
      await season(L2, L1, true);
      await award(L2);
      assert((await crestsOf(A)).includes('back_to_back'));
      assertFalse((await crestsOf(B)).includes('back_to_back'));
    });

    await t.step('three_seasons: any three real seasons; two_leagues: titles in two lineages', async () => {
      assertFalse((await crestsOf(A)).includes('three_seasons'), 'two seasons so far');
      const L3 = lid(3);
      await season(L3, undefined, false); // a separate league: B wins it
      await award(L3);
      assert((await crestsOf(A)).includes('three_seasons'));
      assert((await crestsOf(B)).includes('three_seasons'));
      assertFalse((await crestsOf(B)).includes('two_leagues'), 'B has one title');
      assertFalse((await crestsOf(A)).includes('two_leagues'), 'A\'s two titles are one lineage (back to back)');
      const L4 = lid(4);
      await season(L4, undefined, true);
      await award(L4);
      assert((await crestsOf(A)).includes('two_leagues'), 'a title in L1\'s lineage and in L4');
    });

    await t.step('mag7: all seven groups by a pick or a buy; a skipped pick does not count; GOOG stands for Alphabet', async () => {
      const L = lid(5);
      await h.league(L, C, [C, B]);
      let pick = 10;
      for (const [s, src] of [['AAPL', 'manual'], ['MSFT', 'auto_best'], ['AMZN', 'auto_queue'], ['NVDA', 'manual'],
        ['META', 'auto_skip'], ['TSLA', 'manual']]) {
        await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, pick_source)
                 values ($1, $2, $3, 1, 1, 2, $4, $5)`, [L, C, s, pick++, src]);
      }
      await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value)
               values ($1, $2, 'GOOG', 'buy', 1, 1, 1)`, [L, C]);
      await award(L);
      assertFalse((await crestsOf(C)).includes('mag7'), 'META was an auto_skip: not a pick');
      await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value)
               values ($1, $2, 'META', 'sell', 1, 1, 1)`, [L, C]);
      await award(L);
      assertFalse((await crestsOf(C)).includes('mag7'), 'a sell is not a pick or a buy');
      await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value)
               values ($1, $2, 'meta', 'buy', 1, 1, 1)`, [L, C]);
      await award(L);
      assert((await crestsOf(C)).includes('mag7'));
    });

    await t.step('first_claim_won: a won claim earns it; one placed before a takeover does not', async () => {
      const L = lid(5);
      // Direct state for a won claim (the claims run writes it with its buy); the CHECKs need a buy id.
      const [buy] = await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value)
                             values ($1, $2, 'IBM', 'buy', 1, 1, 1) returning id`, [L, B]);
      await q(`alter table claims disable trigger user`);
      await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date, status, resolved_at, buy_trade_id, placed_at)
               values ($1, $2, 'IBM', 'cash', current_date, 'won', now(), $3, now() - interval '5 days')`, [L, B, buy.id]);
      await q(`alter table claims enable trigger user`);
      await q(`insert into league_seat_takeovers (league_id, user_id, taken_at, source) values ($1, $2, now() - interval '1 day', 'notice_backfill')`, [L, B]);
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status, kind, seat_user_id)
               values ($1, $2, 'takeover', 'TKCLAIM001', 'accepted', 'takeover', $3)`, [L, C, uid(98)]);
      await award(L);
      assertFalse((await crestsOf(B)).includes('first_claim_won'), 'placed before B held the seat');
      await q(`update league_seat_takeovers set taken_at = now() - interval '9 days' where league_id = $1`, [L]);
      await award(L);
      assert((await crestsOf(B)).includes('first_claim_won'));
    });
  },
});
