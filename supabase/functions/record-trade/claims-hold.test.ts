// Hermetic: record-trade's claims hold (claims-hold.ts). The rule itself (the league hold, which
// claim blocks which stock, fallbacks, other leagues) is SQL, claims_trade_hold, and is tested on
// real Postgres in supabase/tests/; here, how record-trade asks it and words its answer.
//   deno test supabase/functions/record-trade/claims-hold.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import { CLAIM_LOCKED, CLAIMS_PROCESSING, claimedBuyReply, type ClaimsHold, type HeldTrade, readClaimsHold } from './claims-hold.ts';
import { tradePriceStep } from './live-price.ts';

const admin = (reply: () => Promise<{ data: unknown; error: unknown }>) => {
  const calls: Array<[string, unknown]> = [];
  return {
    calls,
    rpc: (fn: string, args: unknown) => {
      calls.push([fn, args]);
      return reply();
    },
  };
};

const PASS: ClaimsHold = { refusal: null, buyWaits: false };
const PROCESSING: ClaimsHold = { refusal: CLAIMS_PROCESSING, buyWaits: false };
const LOCKED: ClaimsHold = { refusal: CLAIM_LOCKED, buyWaits: false };
const BUY_WAITS: ClaimsHold = { refusal: null, buyWaits: true };
const reply = (hold: boolean, waiting: 'buy' | 'sale' | null) => () => Promise.resolve({ data: { hold, waiting }, error: null });

const BUY: HeldTrade = { leagueId: 'L1', userId: 'U1', action: 'buy', symbol: 'AMD' };
const SELL: HeldTrade = { leagueId: 'L1', userId: 'U1', action: 'sell', symbol: 'KO' };
const SWAP: HeldTrade = { leagueId: 'L1', userId: 'U1', action: 'swap', symbol: 'AMD', sellSymbol: 'KO' };

const args = (buy: string | null, sell: string | null): Array<[string, unknown]> => [['claims_trade_hold', {
  p_league_id: 'L1', p_user_id: 'U1', p_buy_symbol: buy, p_sell_symbol: sell,
}]];

Deno.test('league held: claims_processing (a 200 game-flow refusal body)', async () => {
  assertEquals(await readClaimsHold(admin(reply(true, null)), BUY), PROCESSING);
  assertEquals(CLAIMS_PROCESSING, { ok: false, reason: 'claims_processing' });
});

Deno.test('not held, nothing waiting: the trade goes on', async () => {
  for (const trade of [BUY, SELL, SWAP]) assertEquals(await readClaimsHold(admin(reply(false, null)), trade), PASS);
});

Deno.test('each action is asked about the right leg, in one call: a sale is never checked as a buy', async () => {
  for (const [trade, expected] of [[BUY, args('AMD', null)], [SELL, args(null, 'KO')], [SWAP, args('AMD', 'KO')]] as const) {
    const a = admin(reply(false, null));
    await readClaimsHold(a, trade);
    assertEquals(a.calls, expected, trade.action);
  }
});

Deno.test('a buy of a stock whose claim waits for a price is not answered here: it is carried to the write', async () => {
  assertEquals(await readClaimsHold(admin(reply(false, 'buy')), BUY), BUY_WAITS);
});

Deno.test('the refusal of a claimed buy is the one a stock with no price gets under the rule in force, never a made-up time', () => {
  // Under the `regular` rule a read never answers no_live_price, so that reason would name the claim.
  const regular = tradePriceStep('AMD', { ok: false, error: 'x' } as never);
  assert(!regular.ok);
  assertEquals(claimedBuyReply('AMD', 'regular'), regular.reply);
  const live = tradePriceStep('AMD', { ok: true, value: { state: 'waiting', tradable: false, price: 1, source: 's', asOf: null } } as never);
  assert(!live.ok);
  assertEquals(claimedBuyReply('AMD', 'data'), live.reply);
});

Deno.test('the claimant\'s live sale of the claim\'s sale stock is refused claim_locked', async () => {
  assertEquals(await readClaimsHold(admin(reply(false, 'sale')), SELL), LOCKED);
  assertEquals(CLAIM_LOCKED, { ok: false, reason: 'claim_locked' });
});

Deno.test('a swap is checked on both legs: the buy leg is carried to the write, the sale leg answers claim_locked', async () => {
  assertEquals(await readClaimsHold(admin(reply(false, 'buy')), SWAP), BUY_WAITS);
  assertEquals(await readClaimsHold(admin(reply(false, 'sale')), SWAP), LOCKED);
});

Deno.test('a read error lets the trade through and logs: a resolved error, a wrong shape or a throw never holds trading', async () => {
  const cases: Array<[string, HeldTrade, () => Promise<{ data: unknown; error: unknown }>]> = [
    // function missing (deploy before push)
    ['resolved error', BUY, () => Promise.resolve({ data: null, error: { code: '42883' } })],
    ['error beside a holding reply', BUY, () => Promise.resolve({ data: { hold: true, waiting: null }, error: { code: 'X' } })],
    ['the old boolean', BUY, () => Promise.resolve({ data: true, error: null })],
    ['null', BUY, () => Promise.resolve({ data: null, error: null })],
    ['hold not a boolean', BUY, () => Promise.resolve({ data: { hold: 'yes', waiting: null }, error: null })],
    ['hold missing', BUY, () => Promise.resolve({ data: { waiting: 'sale' }, error: null })],
    ['not held, waiting unknown', BUY, () => Promise.resolve({ data: { hold: false, waiting: 'both' }, error: null })],
    ['not held, waiting missing', BUY, () => Promise.resolve({ data: { hold: false }, error: null })],
    ['buy waiting on a sale', SELL, reply(false, 'buy')],
    ['throw', BUY, () => Promise.reject(new Error('network'))],
  ];
  for (const [why, trade, r] of cases) {
    const logged: unknown[] = [];
    assertEquals(await readClaimsHold(admin(r), trade, (...a) => logged.push(a)), PASS, why);
    assertEquals(logged.length, 1, why);
    assert(!/AMD|KO|L1|U1/.test(JSON.stringify(logged)), `${why}: the log names no stock, manager or league`);
  }
});

// The waiting values a reply can carry: the three of the contract, then malformed ones ('missing' = no key).
const WAITING: unknown[] = [null, 'buy', 'sale', 'missing', 'both', true, ['sale']];
const data = (hold: boolean, waiting: unknown) => () =>
  Promise.resolve({ data: waiting === 'missing' ? { hold } : { hold, waiting }, error: null });

Deno.test('a true league hold answers claims_processing for every waiting value, malformed included, on every trade', async () => {
  for (const trade of [BUY, SELL, SWAP]) {
    for (const waiting of WAITING) {
      const logged: unknown[] = [];
      const why = `${trade.action} ${JSON.stringify(waiting)}`;
      assertEquals(await readClaimsHold(admin(data(true, waiting)), trade, (...a) => logged.push(a)), PROCESSING, why);
      assertEquals(logged.length, 0, why);
    }
  }
});

Deno.test('not held: each waiting value gets its own answer, and a malformed one lets the trade through and logs', async () => {
  for (const trade of [BUY, SELL, SWAP]) {
    for (const waiting of WAITING) {
      const logged: unknown[] = [];
      const why = `${trade.action} ${JSON.stringify(waiting)}`;
      const expected = waiting === 'sale' ? LOCKED : waiting === 'buy' && trade !== SELL ? BUY_WAITS : PASS;
      assertEquals(await readClaimsHold(admin(data(false, waiting)), trade, (...a) => logged.push(a)), expected, why);
      assertEquals(logged.length, expected === PASS && waiting !== null ? 1 : 0, why);
    }
  }
});
