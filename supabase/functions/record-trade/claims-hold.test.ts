// Hermetic: record-trade's claims hold (claims-hold.ts). The rule itself (the league hold, which
// claim blocks which stock, fallbacks, other leagues) is SQL, claims_trade_hold, and is tested on
// real Postgres in supabase/tests/; here, how record-trade asks it and words its answer.
//   deno test supabase/functions/record-trade/claims-hold.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import { CLAIM_LOCKED, CLAIMS_PROCESSING, claimsHoldRefusal, type HeldTrade } from './claims-hold.ts';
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

const reply = (hold: boolean, waiting: 'buy' | 'sale' | null) => () => Promise.resolve({ data: { hold, waiting }, error: null });

const BUY: HeldTrade = { leagueId: 'L1', userId: 'U1', action: 'buy', symbol: 'AMD' };
const SELL: HeldTrade = { leagueId: 'L1', userId: 'U1', action: 'sell', symbol: 'KO' };
const SWAP: HeldTrade = { leagueId: 'L1', userId: 'U1', action: 'swap', symbol: 'AMD', sellSymbol: 'KO' };

const args = (buy: string | null, sell: string | null): Array<[string, unknown]> => [['claims_trade_hold', {
  p_league_id: 'L1', p_user_id: 'U1', p_buy_symbol: buy, p_sell_symbol: sell,
}]];

Deno.test('league held: claims_processing (a 200 game-flow refusal body)', async () => {
  assertEquals(await claimsHoldRefusal(admin(reply(true, null)), BUY), CLAIMS_PROCESSING);
  assertEquals(CLAIMS_PROCESSING, { ok: false, reason: 'claims_processing' });
});

Deno.test('not held, nothing waiting: the trade goes on', async () => {
  for (const trade of [BUY, SELL, SWAP]) assertEquals(await claimsHoldRefusal(admin(reply(false, null)), trade), null);
});

Deno.test('each action is asked about the right leg, in one call: a sale is never checked as a buy', async () => {
  for (const [trade, expected] of [[BUY, args('AMD', null)], [SELL, args(null, 'KO')], [SWAP, args('AMD', 'KO')]] as const) {
    const a = admin(reply(false, null));
    await claimsHoldRefusal(a, trade);
    assertEquals(a.calls, expected, trade.action);
  }
});

Deno.test('a live buy of a stock whose claim waits for a price is refused no_live_price with its symbol, never claims_processing', async () => {
  const refused = await claimsHoldRefusal(admin(reply(false, 'buy')), BUY);
  assertEquals(refused, { ok: false, reason: 'no_live_price', symbol: 'AMD', last_trade_at: null });
  // The same reply, key for key, that a stock with no live price gets (live-price.ts), so it names no claim.
  const real = tradePriceStep('AMD', { ok: true, value: { state: 'waiting', tradable: false, price: 1, source: 's', asOf: null } } as never);
  assert(!real.ok);
  assertEquals(refused, real.reply.body as unknown);
});

Deno.test('the claimant\'s live sale of the claim\'s sale stock is refused claim_locked', async () => {
  assertEquals(await claimsHoldRefusal(admin(reply(false, 'sale')), SELL), CLAIM_LOCKED);
  assertEquals(CLAIM_LOCKED, { ok: false, reason: 'claim_locked' });
});

Deno.test('a swap is checked on both legs and names the leg: the buy leg by its symbol, the sale leg as claim_locked', async () => {
  assertEquals(await claimsHoldRefusal(admin(reply(false, 'buy')), SWAP), { ok: false, reason: 'no_live_price', symbol: 'AMD', last_trade_at: null });
  assertEquals(await claimsHoldRefusal(admin(reply(false, 'sale')), SWAP), CLAIM_LOCKED);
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
    assertEquals(await claimsHoldRefusal(admin(r), trade, (...a) => logged.push(a)), null, why);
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
      assertEquals(await claimsHoldRefusal(admin(data(true, waiting)), trade, (...a) => logged.push(a)), CLAIMS_PROCESSING, why);
      assertEquals(logged.length, 0, why);
    }
  }
});

Deno.test('not held: each waiting value gets its own answer, and a malformed one lets the trade through and logs', async () => {
  const noPrice = { ok: false, reason: 'no_live_price', symbol: 'AMD', last_trade_at: null } as const;
  for (const trade of [BUY, SELL, SWAP]) {
    for (const waiting of WAITING) {
      const logged: unknown[] = [];
      const why = `${trade.action} ${JSON.stringify(waiting)}`;
      const buyOfNothing = waiting === 'buy' && trade === SELL;
      const expected = waiting === 'sale' ? CLAIM_LOCKED : waiting === 'buy' && !buyOfNothing ? noPrice : null;
      assertEquals(await claimsHoldRefusal(admin(data(false, waiting)), trade, (...a) => logged.push(a)), expected, why);
      assertEquals(logged.length, expected === null && waiting !== null ? 1 : 0, why);
    }
  }
});
