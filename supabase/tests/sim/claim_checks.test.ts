/**
 * The claim checks on one small, hand-made league (no database, so the default `deno test supabase/` runs
 * it). The league as written holds every rule; each break must fail for its own rule and no other.
 *
 * Three managers hold one stock each: u1 A, u2 B, u3 C. They drafted in that order, so the line is u3, u2,
 * u1. On Sunday u1 claims X for A, then u2 claims X for B, and Y for B as well. At Monday's opening u2 is
 * nearer the front, so X is theirs and they go to the back; u1 loses and keeps A; u2's second claim is
 * void, because B already paid for the first.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { Rubric } from './rubric_checks.ts';
import type { LedgerRow, TradeCall } from './trading_checks.ts';
import { checkBlind, checkBlocks, checkClaims, checkOneTradeEach, type Claim, type ClaimBook, type ClaimCall, type ClaimRun, type ClaimTape, type Game, standings, untriedFor } from './claim_checks.ts';

const MIN = 60_000, DAY = 86_400_000;
const SUN = Date.parse('2027-01-03T23:00:00Z'), MON = Date.parse('2027-01-04T14:30:00Z'), RUN = MON + MIN;
const PRICE: Record<string, number> = { A: 50, B: 80, C: 150, X: 60, Y: 125 };
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const openOn = (date: string) => Date.parse(`${date}T14:30:00Z`);
const tapeWith = (over: Partial<ClaimTape> = {}): ClaimTape => {
  const marketOpen = (t: number) => { const wd = new Date(t).getUTCDay(), o = openOn(day(t)); return wd > 0 && wd < 6 && t >= o && t < o + 390 * MIN; };
  return {
    marketOpen,
    sessionAt: (t) => (marketOpen(t) ? { date: day(t), open: openOn(day(t)), close: openOn(day(t)) + 390 * MIN } : null),
    nextSession: (t) => { for (let d = t; ; d += DAY) { const o = openOn(day(d)); if (o > t && marketOpen(o)) return { date: day(o), open: o }; } },
    regular: (date) => ({ open: openOn(date), close: openOn(date) + 390 * MIN }),
    firstPrice: (s, date) => ({ at: openOn(date), price: PRICE[s] }),
    // unless a test says otherwise a stock trades from its first price on, and nothing else prices it
    lastTradeAt: (s, t) => { const x = (over.firstPrice ?? ((y: string, d: string) => ({ at: openOn(d), price: PRICE[y] })))(s, day(t)); return x && x.at <= t ? x : { at: openOn(day(t)) - DAY, price: PRICE[s] }; },
    middle: () => null, minuteClose: () => null, liveQuote: () => null,
    savedPrice: (s) => PRICE[s],
    priceAt: (s) => PRICE[s],
    readBroken: () => false,
    ...over,
  };
};

const claim = (id: string, user: string, symbol: string, sell: string, order: number): Claim =>
  ({ id, user, symbol, sell, runDate: '2027-01-04', status: 'pending', reason: null, order, buy: null, sale: null });
const c1 = claim('c1', 'u1', 'X', 'A', 1), c2 = claim('c2', 'u2', 'X', 'B', 1), c3 = claim('c3', 'u2', 'Y', 'B', 2);
const ends = (c: Claim, status: string, reason: string | null = null, over: Partial<Claim> = {}): Claim => ({ ...c, status, reason, order: null, ...over });
interface Case { book: ClaimBook; calls: ClaimCall[]; tape: ClaimTape; runs?: ClaimRun[] }
/** The job every minute for eight days: in `off` it could not do its work (or, `there` false, it never ran). */
const everyMinute = (off: Array<{ from: number; to: number }> = [], there = true): ClaimRun[] =>
  Array.from({ length: 8 * 1440 }, (_, i) => MON - 4 * DAY + i * MIN).map((at) => ({ at, able: !off.some((o) => at >= o.from && at < o.to) })).filter((r) => there || r.able);

/** The league above, at a run at `t`. Fresh objects each time, for a test to break. */
function good(t = RUN): Case {
  const asked = (at: number, user: string, symbol: string, pending: number): ClaimCall => ({ at, user, fn: 'place_claim', symbol, ok: true, pending, shape: 'same' });
  return {
    book: {
      leagueId: 'L', draftOrder: ['u1', 'u2', 'u3'], members: ['u1', 'u2', 'u3'].map((user, i) => ({ user, joined: i })), gone: [], games: [], weeks: 4, end: t + DAY,
      events: [
        { at: SUN - DAY, line: ['u3', 'u2', 'u1'] },
        { at: SUN, claim: c1, was: null },
        { at: SUN + 10_000, claim: c2, was: null },
        { at: SUN + 20_000, claim: c3, was: null },
        { at: t, claim: ends(c2, 'won', null, { buy: 'buyX', sale: 'sellB' }), was: c2 },
        { at: t, claim: ends(c1, 'lost', 'waiver_order'), was: c1 },
        { at: t, claim: ends(c3, 'void', 'sale_used'), was: c3 },
        { at: t, line: ['u3', 'u1', 'u2'] },
      ],
      ledger: {
        leagueId: 'L', mode: 'budget_cap', rounds: 1, budget: 400, slots: [],
        rows: [
          ...[['u1', 'A'], ['u2', 'B'], ['u3', 'C']].map(([user, symbol]) => ({ id: `p${symbol}`, t: SUN - DAY, user, symbol, kind: 'pick' as const, qty: 1, price: PRICE[symbol], slot: null })),
          { id: 'sellB', t, user: 'u2', symbol: 'B', kind: 'sell', qty: 1, price: 80, total: 80, slot: null, claim: true },
          { id: 'buyX', t, user: 'u2', symbol: 'X', kind: 'buy', qty: 1, price: 60, total: 60, slot: null, claim: true },
        ],
      },
    },
    calls: [asked(SUN, 'u1', 'X', 1), asked(SUN + 10_000, 'u2', 'X', 1), asked(SUN + 20_000, 'u2', 'Y', 2)],
    tape: tapeWith(),
  };
}
const found = ({ book, calls, tape, runs }: Case) => {
  const r = new Rubric();
  checkClaims(r, book, calls, tape, runs);
  return r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`);
};
const broken = (change: (c: Case) => void, t?: number) => { const c = good(t); change(c); return found(c); };
/** Replace the last event about this claim. */
const endAs = (c: Case, id: string, now: Claim | null) => {
  for (const e of c.book.events) if (!('line' in e) && e.was?.id === id) e.claim = now;
};

Deno.test('the league as written holds every claim rule', () => {
  assertEquals(found(good()), []);
  const r = new Rubric(), g = good();
  checkClaims(r, g.book, g.calls, g.tape);
  assertEquals(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8'].filter((id) => !r.counts.get(id)), [], 'and every one of them was looked at');
});
Deno.test('C1 fails on a claim taken while the market is open, and on a refusal for another reason', () => {
  const at = MON - 3 * DAY + 60 * MIN; // the Friday before, 10:30 AM ET
  assertEquals(broken((c) => { c.book.events.splice(1, 0, { at, claim: { ...claim('c0', 'u3', 'Y', 'C', 1) }, was: null }, { at, claim: ends(claim('c0', 'u3', 'Y', 'C', 1), 'cancelled'), was: claim('c0', 'u3', 'Y', 'C', 1) }); })[0],
    `C1: claims only while the market is closed | placed at ${new Date(at).toISOString()}`);
  const call: ClaimCall = { at, user: 'u3', fn: 'place_claim', symbol: 'Y', ok: false, reason: 'symbol_owned' };
  assertEquals(broken((c) => { c.calls.push(call); }), ['C1: refused: claim_market_open | refused: symbol_owned']);
  assertEquals(broken((c) => { c.calls.push({ ...call, reason: 'claim_market_open' }); }), []);
});
Deno.test('C2 allows a run that could not be saved, but only right after it could be again', () => {
  const at = (t: number, held: Array<{ from: number; to: number }>) => broken((c) => { c.runs = everyMinute(held); }, t).map((x) => x.slice(0, 2));
  const block = [{ from: MON, to: MON + 20 * MIN }];
  assertEquals(at(MON + 20 * MIN, block), []);
  assertEquals(at(MON + 30 * MIN, block), ['C2'], 'ten minutes after the block is late');
  assertEquals(at(MON + 20 * MIN, [{ from: MON - 60 * MIN, to: MON - 30 * MIN }]), ['C2'], 'a block that was over before the open excuses nothing');
});
Deno.test('C2 fails on a run twenty minutes late, and allows one that waited for a late price', () => {
  const at = MON + 20 * MIN;
  assertEquals(found(good(at)), [`C2: won at ${new Date(RUN).toISOString()}: first in line who could have it | still waiting`]);
  const late = (t: number) => { const c = good(t); c.tape = tapeWith({ firstPrice: (s, d) => ({ at: openOn(d) + (s === 'X' ? 5 * MIN : 0), price: PRICE[s] }) }); return found(c); };
  assertEquals(late(MON + 5 * MIN), []);
  assertEquals(late(MON + 9 * MIN).map((x) => x.slice(0, 2)), ['C2']);
});
Deno.test('C2 fails on a claim set for the wrong day', () => {
  assertEquals(broken((c) => {
    for (const e of c.book.events) if (!('line' in e)) for (const x of ['claim', 'was'] as const) if (e[x]?.id === 'c1') e[x] = { ...e[x]!, runDate: '2027-01-05' };
  }), ['C2: the next opening, 2027-01-04 | 2027-01-05', 'C2: 2027-01-05 | 2027-01-04']);
});
Deno.test('C3 fails on an answer that counts, or hints at, other claims', () => {
  assertEquals(broken((c) => { c.calls[1].pending = 2; }), ['C3: 1 waiting | 2']);
  assertEquals(broken((c) => { c.calls[1].shape = 'someone else wants it'; }), ['C3: same | someone else wants it']);
});
Deno.test('C4 fails when the first to ask wins, though further back', () => {
  assertEquals(broken((c) => {
    endAs(c, 'c1', ends(c1, 'won', null, { buy: 'buyX', sale: 'sellA' }));
    endAs(c, 'c2', ends(c2, 'lost', 'waiver_order'));
    c.book.ledger.rows.splice(3, 2, { id: 'sellA', t: RUN, user: 'u1', symbol: 'A', kind: 'sell', qty: 1, price: 50, slot: null, claim: true }, { id: 'buyX', t: RUN, user: 'u1', symbol: 'X', kind: 'buy', qty: 1, price: 60, slot: null, claim: true });
  }), ['C4: won: first in line who could have it | lost: waiver_order']);
});
Deno.test('C4 fails on a wrong starting order, a winner left in place, and an order that moves by itself', () => {
  assertEquals(broken((c) => { c.book.draftOrder = ['u2', 'u1', 'u3']; }), ['C4: u3, u1, u2 | u3, u2, u1']);
  assertEquals(broken((c) => { c.book.events.pop(); }), ['C4: u3, u1, u2 | u3, u2, u1']);
  assertEquals(broken((c) => { c.book.events.push({ at: RUN + MIN, line: ['u2', 'u3', 'u1'] }); }), ['C4: u3, u1, u2 | u2, u3, u1']);
});
const played = (g1: number, g2: number, at: number | null): Game[] => [{ week: 1, playoff: false, t1: 'u1', t2: 'u2', g1, g2, winner: g1 === g2 ? null : g1 > g2 ? 'u1' : 'u2', at }, { week: 1, playoff: false, t1: 'u3', t2: null, g1: 5, g2: null, winner: null, at }];
Deno.test('C4: after a scored week the order is the standings upside down', () => {
  const sat = MON + 5 * DAY;
  // u1 beat u2, u3 had a bye: u1 leads, then u3 and u2 without a win, u3 on dollar gain
  const after = (line: string[]) => broken((c) => { c.book.games = played(10, -2, sat); c.book.events.push({ at: sat, line }); });
  assertEquals(after(['u2', 'u3', 'u1']), []);
  assertEquals(after(['u1', 'u3', 'u2']), ['C4: u2, u3, u1 | u1, u3, u2']);
  // a run that comes before the reset is itself the fault
  assertEquals(broken((c) => { c.book.games = played(10, -2, SUN - 60 * MIN); c.book.events[0].at = SUN - DAY; })[0], 'C4: u2, u3, u1 | u3, u2, u1');
});
Deno.test('C5 fails when a losing claim sells its stock', () => {
  assertEquals(broken((c) => { c.book.ledger.rows.push({ id: 'sellA', t: RUN, user: 'u1', symbol: 'A', kind: 'sell', qty: 1, price: 50, slot: null, claim: true }); }), ['C5: A kept | sold']);
});
Deno.test('C6 fails on a claim deleted, left out, wrongly ended, or never kept', () => {
  assertEquals(broken((c) => { endAs(c, 'c1', null); }), ['C6: every claim kept, with how it ended | a pending claim is gone',  'C6: lost: u2 was served first | still waiting']);
  assertEquals(broken((c) => { c.book.events = c.book.events.filter((e) => 'line' in e || e.was?.id !== 'c1'); }), ['C6: lost: u2 was served first | still waiting']);
  assertEquals(broken((c) => { endAs(c, 'c3', ends(c3, 'failed', 'no_price')); }), ['C6: void: the sale of B already paid for an earlier claim | failed: no_price']);
  assertEquals(broken((c) => { c.calls.push({ at: SUN + 30_000, user: 'u3', fn: 'place_claim', symbol: 'Y', ok: true, pending: 1, shape: 'same' }); }), ['C6: a waiting claim | none']);
  // a deleted account's claims go with it
  assertEquals(broken((c) => { c.book.gone = ['u3']; const x = claim('c9', 'u3', 'Y', 'C', 1); c.book.events.splice(4, 0, { at: SUN + 40_000, claim: x, was: null }, { at: SUN + 50_000, claim: null, was: x }); }), []);
});
Deno.test('C6: a claim given up as "no price" while its stock did trade that day is a fault', () => {
  const c = good(MON + 3 * MIN);
  c.tape = tapeWith({ firstPrice: (s, d) => ({ at: openOn(d) + (s === 'Y' ? 30 * MIN : 0), price: PRICE[s] }) });
  c.book.events.splice(3, 1); c.calls.pop();
  const y = claim('c9', 'u3', 'Y', 'C', 1);
  c.book.events = c.book.events.filter((e) => 'line' in e || e.was?.id !== 'c3');
  c.book.events.splice(3, 0, { at: SUN + 40_000, claim: y, was: null });
  c.book.events.splice(4, 0, { at: MON + 3 * MIN, claim: ends(y, 'failed', 'no_price'), was: y });
  assertEquals(found(c), ['C6: waiting: Y has no price yet | failed: no_price']);
});
Deno.test('C6: a price of zero is no price, for the stock claimed and for the stock sold', () => {
  for (const [zero, buy, sell] of [['Y', 'Y', 'C'], ['C', 'Y', 'C']]) {
    const t = MON + 3 * MIN, c = good(t), x = claim('c9', 'u3', buy, sell, 1);
    c.tape = tapeWith({ firstPrice: (s, d) => ({ at: openOn(d), price: s === zero ? 0.004 : PRICE[s] }) });
    c.book.events = c.book.events.filter((e) => 'line' in e || (e.was?.id ?? e.claim?.id) !== 'c3');
    c.calls.pop();
    c.book.events.splice(3, 0, { at: SUN + 40_000, claim: x, was: null }, { at: t, claim: ends(x, 'failed', 'no_price'), was: x });
    assertEquals(found(c), [`C6: waiting: ${zero} has no price yet | failed: no_price`]);
  }
});
/** u2's first claim, which would have won, fails instead; their second and u1's then win. */
const failsFirst = (reason: string, offList?: Map<string, number>) => {
  const c = good(), t = RUN;
  c.book.offList = offList;
  endAs(c, 'c2', ends(c2, 'failed', reason));
  endAs(c, 'c3', ends(c3, 'won', null, { buy: 'buyY', sale: 'sellB' }));
  endAs(c, 'c1', ends(c1, 'won', null, { buy: 'buyX', sale: 'sellA' }));
  c.book.events[c.book.events.length - 1] = { at: t, line: ['u3', 'u2', 'u1'] };
  const row = (id: string, user: string, symbol: string, kind: 'sell' | 'buy') => ({ id, t, user, symbol, kind, qty: 1, price: PRICE[symbol], total: PRICE[symbol], slot: null, claim: true });
  c.book.ledger.rows.splice(3, 2, row('sellB', 'u2', 'B', 'sell'), row('buyY', 'u2', 'Y', 'buy'), row('sellA', 'u1', 'A', 'sell'), row('buyX', 'u1', 'X', 'buy'));
  const r = new Rubric();
  checkClaims(r, c.book, c.calls, c.tape);
  return { broke: r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`), notes: r.notes.length, c6: r.counts.get('C6') };
};
Deno.test('C6: a claim that ends because the league is not in a season is a fault in mid-season', () => {
  for (const why of ['draft_not_completed', 'season_completed']) {
    assertEquals(failsFirst(why).broke, [`C6: won: first in line who could have it | failed: ${why}`]);
    assertEquals(extra(why).broke, [`C6: failed: the roster is full | failed: ${why}`], 'also for a claim that had to fail');
  }
});
Deno.test('C6: once the season is over every claim ends for that, and for nothing else', () => {
  const play = (over: number, end: (c: Claim) => Claim = (x) => ends(x, 'failed', 'season_completed')) => {
    const c = good();
    c.tape = lateX(30); c.calls = []; c.book.end = RUN + 5 * MIN; c.book.over = over; c.runs = everyMinute();
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    c.book.events = [...c.book.events.slice(0, 4), ...[c1, c2, c3].map((x) => ({ at: MON, claim: end(x), was: x })).filter((e) => e.claim.status !== 'pending')];
    return found(c);
  };
  assertEquals(play(SUN + 60 * MIN), [], 'it ended after they were placed, and no price is waited for');
  assertEquals(play(MON), play(Infinity), 'at the very end of the last week it is not over yet');
  assertEquals(rulesOf(play(Infinity)), ['C2', 'C6']);
  const over = 'C6: failed: the season is over | ';
  // a listed reason, ones no rule lists, a server error's, and none at all
  for (const why of ['roster_full', 'league_not_found', 'not_a_member', 'unhandled', 'a_new_reason']) assertEquals(play(SUN + 60 * MIN, (x) => ends(x, 'failed', why)), [`${over}failed: ${why}`], why);
  for (const why of ['', null]) assertEquals(play(SUN + 60 * MIN, (x) => ends(x, 'failed', why)), [`${over}failed`], 'no reason');
  assertEquals(play(SUN + 60 * MIN, (x) => (x.id === 'c1' ? x : ends(x, 'failed', 'season_completed')))[0], `${over}still waiting`);
  assertEquals(play(SUN + 60 * MIN, (x) => x)[0], `C6: failed at ${new Date(MON).toISOString()}: the season is over | still waiting`);
});
Deno.test('C6: a claim fails as not_draftable only once its stock has left the list, and then it has to', () => {
  const said = ['C6: won: first in line who could have it | failed: not_draftable'];
  assertEquals(failsFirst('not_draftable').broke, said);
  assertEquals(failsFirst('not_draftable', new Map([['Y', SUN]])).broke, said, 'another stock left');
  assertEquals(failsFirst('not_draftable', new Map([['X', RUN + MIN]])).broke, said, 'it left after the run');
  const gone = new Map([['X', SUN]]);
  // both claims on X have to end so; u1 has it though it left
  assertEquals(failsFirst('not_draftable', gone).broke, ["C6: failed: X has left the league's list | won"]);
  assertEquals(failsFirst('over_budget', gone).broke[0], "C6: failed: X has left the league's list | failed: over_budget");
  // with no price as well: it does not wait for one
  const c = good(MON + 3 * MIN);
  c.tape = lateX(9999); c.runs = everyMinute(); c.calls = []; c.book.offList = gone; c.book.end = MON + 20 * MIN;
  c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
  c.book.events = [c.book.events[0], { at: SUN, claim: c1, was: null }];
  assertEquals(found(c), [`C6: failed at ${new Date(MON + 3 * MIN).toISOString()}: X has left the league's list | still waiting`]);
  c.book.events.push({ at: MON + 3 * MIN, claim: ends(c1, 'failed', 'not_draftable'), was: c1 });
  assertEquals(found(c), []);
});
Deno.test('C6: a claim that should have won is a fault when the app names a reason nobody knows', () => {
  assertEquals(failsFirst('a_new_reason').broke, ['C6: won: first in line who could have it | failed: a_new_reason']);
});
/** u1 also claims Y with no sale, though their one slot stays full. */
const extra = (reason: string, at = RUN, mode?: 'fixed_notional') => {
  const c = good(), x: Claim = { ...claim('c9', 'u1', 'Y', 'A', 2), sell: null };
  c.book.events.splice(4, 0, { at: SUN + 40_000, claim: x, was: null });
  if (mode) c.book.ledger.mode = mode;
  c.book.events.splice(at === RUN ? 7 : c.book.events.length, 0, { at, claim: ends(x, 'failed', reason), was: x });
  const r = new Rubric();
  checkClaims(r, c.book, c.calls, c.tape);
  return { broke: r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`), notes: r.notes, c6: r.counts.get('C6') };
};
Deno.test('C6: an ending nobody has ruled is reported as not judged, and is not counted', () => {
  const ruled = extra('roster_full'), not = extra('a_new_reason');
  assertEquals([ruled.broke, ruled.notes], [[], []]);
  assertEquals(not.broke, []);
  assertEquals(not.notes.length, 1);
  assertEquals(not.c6, ruled.c6! - 1);
});
Deno.test('C6: a reason that was not true is a fault, though the claim had to fail', () => {
  assertEquals(extra('over_budget').broke, ['C6: failed: the roster is full | failed: over_budget']);
  assertEquals(extra('symbol_owned').broke, ['C6: failed: the roster is full | failed: symbol_owned']);
});
Deno.test('C6: with no sale to pay for it a claim fails as no_proceeds, never as proceeds_unavailable', () => {
  assertEquals(extra('no_proceeds', RUN, 'fixed_notional').broke, []);
  assertEquals(extra('proceeds_unavailable', RUN, 'fixed_notional').broke, ['C6: failed: the roster is full, and no sale pays for it | failed: proceeds_unavailable']);
});
Deno.test('C6: no price, or a price of zero, is a fault even for a claim that could not have been filled', () => {
  for (const why of ['no_price', 'invalid_price']) assertEquals(extra(why).broke, [`C6: failed: the roster is full | failed: ${why}`]);
});
Deno.test('C6: a claim may not end because its day passed with no run, whatever kept the run away', () => {
  const c = good(), x = claim('c9', 'u3', 'Y', 'C', 1);
  // the claim was for the Friday before, and nothing ran it
  x.runDate = '2027-01-01';
  c.book.events.splice(1, 0, { at: MON - 4 * DAY + 8 * 60 * MIN, claim: x, was: null });
  c.book.events.splice(5, 0, { at: RUN, claim: ends(x, 'failed', 'missed_run'), was: x });
  const play = (tape: ClaimTape) => {
    const r = new Rubric();
    checkClaims(r, c.book, c.calls, tape, everyMinute([{ from: MON - 4 * DAY, to: MON - DAY }], false));
    assertEquals(r.notes, []);
    return r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`);
  };
  const ended = 'C6: moved to the next opening | failed: missed_run';
  assertEquals(play(c.tape), [ended, 'C2: run at the opening on 2027-01-01 | no run that day']);
  assertEquals(play(tapeWith({ readBroken: (_s, from) => from < MON })), [ended], 'no price could be read that morning: no fault of the job, and still no way for a claim to end');
});
Deno.test('C4: an order that moves by itself fails also at the moment a missed claim ends', () => {
  const missedAt = RUN + DAY, x = { ...claim('c9', 'u3', 'Y', 'C', 1), runDate: '2027-01-05' };
  const at = (line: string[]) => { const c = good(); c.runs = everyMinute([{ from: RUN + 10 * MIN, to: missedAt + DAY }], false); c.book.events.push({ at: RUN + 10 * 60 * MIN, claim: x, was: null }, { at: missedAt + DAY, claim: ends(x, 'failed', 'missed_run'), was: x }, { at: missedAt + DAY, line }); return found(c); };
  const ended = 'C6: moved to the next opening | failed: missed_run';
  assertEquals(at(['u3', 'u1', 'u2']), [ended, 'C2: run at the opening on 2027-01-05 | no run that day']);
  assertEquals(at(['u2', 'u3', 'u1']), [ended, 'C2: run at the opening on 2027-01-05 | no run that day', 'C4: u3, u1, u2 | u2, u3, u1']);
});
Deno.test('C7 fails on a sixth waiting claim', () => {
  assertEquals(broken((c) => {
    for (let i = 0; i < 6; i++) { const x = claim(`d${i}`, 'u3', `Z${i}`, 'C', i + 1); c.book.events.splice(4 + i, 0, { at: SUN + 30_000 + i, claim: x, was: null }); }
    for (let i = 0; i < 6; i++) { const x = claim(`d${i}`, 'u3', `Z${i}`, 'C', i + 1); c.book.events.splice(10 + i, 0, { at: SUN + 40_000, claim: ends(x, 'cancelled'), was: x }); }
  }), ['C7: at most 5 | 6']);
});
Deno.test('C8 fails on a buy or a sale a cent off the first price', () => {
  assertEquals(broken((c) => { c.book.ledger.rows[4].price = 60.01; }), [`C8: $60.00, its price at ${new Date(MON).toISOString()} | $60.01`]);
  assertEquals(broken((c) => { c.book.ledger.rows[3].price = 79.99; }), [`C8: $80.00, its price at ${new Date(MON).toISOString()} | $79.99`]);
});
Deno.test('C3 fails on a reading that changed, and on an answer that carries someone else\'s claim', () => {
  const id = '11111111-2222-4333-8444-555555555555', g = good();
  g.book.events[1] = { at: SUN, claim: { ...c1, id }, was: null };
  const blind = (after: string, body: string, user = 'u2') => {
    const r = new Rubric();
    checkBlind(r, [g.book], [{ at: SUN, league: 'L', reader: 'u3', did: 'u1 claimed X', before: new Map([['claims', '[]']]), after: new Map([['claims', after]]) }], [{ at: SUN, user, what: 'claims', body }]);
    return r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`);
  };
  assertEquals(blind('[]', `{"id":"${id}"}`, 'u1'), []); // their own
  assertEquals(blind('[1]', ''), ['C3: [] | [1]']);
  assertEquals(blind('[]', `{"id":"${id}"}`), ['C3: no trace of it | a claim of u1']);
});
Deno.test('C3: a claim that wins is public from its fill, not before', () => {
  const id = '11111111-2222-4333-8444-555555555555', mine = { ...c1, id }, g = good();
  g.book.events[1] = { at: SUN, claim: mine, was: null };
  g.book.events.push({ at: RUN, claim: ends(mine, 'won'), was: mine });
  const told = (at: number) => {
    const r = new Rubric();
    checkBlind(r, [g.book], [], [{ at, user: 'u2', what: 'claims', body: `{"id":"${id}"}` }]);
    return r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`);
  };
  assertEquals(told(SUN), ['C3: no trace of it | a claim of u1']);
  assertEquals(told(RUN - 1), ['C3: no trace of it | a claim of u1']);
  assertEquals(told(RUN), []);
});
Deno.test('the standings: win percentage, then the games among the tied, then dollar gain, then who joined first', () => {
  const m = ['a', 'b', 'c', 'd'].map((user, joined) => ({ user, joined }));
  const g = (week: number, t1: string, t2: string | null, g1: number, g2: number | null): Game => ({ week, playoff: false, t1, t2, g1, g2, winner: g2 === null || g1 === g2 ? null : g1 > g2 ? t1 : t2, at: 0 });
  // b beat a, and both are one and one: b is ahead although a gained more
  assertEquals(standings([g(1, 'a', 'b', 5, 6), g(1, 'c', 'd', 1, 2), g(2, 'a', 'c', 90, 0), g(2, 'b', 'd', 0, 1)], m, 2), ['d', 'b', 'a', 'c']);
  // nobody has met: dollar gain, then the seat taken first
  assertEquals(standings([g(1, 'a', null, 1, null), g(1, 'b', null, 3, null)], m, 1), ['b', 'a', 'c', 'd']);
  // a tie counts half, and a later week is not looked at
  assertEquals(standings([g(1, 'a', 'b', 5, 5), g(1, 'c', 'd', 2, 1), g(2, 'd', 'c', 9, 0)], m, 1), ['c', 'a', 'b', 'd']);
  // level on dollars and won on percent is a win, not a tie (trading seed 7): the winner c is ahead of a, who gained as much
  assertEquals(standings([{ ...g(1, 'a', 'c', 13.45, 13.45), winner: 'c' }, g(1, 'b', 'd', 2.61, 2.49)], m, 1), ['c', 'b', 'a', 'd']);
});

// ── claims that wait ────────────────────────────────────────────────────────────────────────
/** X has no trade before `from` minutes after the open; every other stock trades from the open. */
const lateX = (from: number, over: Partial<ClaimTape> = {}) => tapeWith({ firstPrice: (s, d) => ({ at: openOn(d) + (s === 'X' ? from * MIN : 0), price: PRICE[s] }), ...over });
const rulesOf = (xs: string[]) => xs.map((x) => x.slice(0, x.indexOf(':')));
Deno.test('C2 and C8: a claim that waited fills in the first run that has its price, at the price of that run', () => {
  const at = MON + 30 * MIN;
  const play = (t: number, price = 60) => { const c = good(t); c.tape = lateX(30); c.book.ledger.rows[4].price = price; return found(c); };
  assertEquals(play(at), []);
  assertEquals(rulesOf(play(at + MIN)), ['C2'], 'a minute late');
  assertEquals(rulesOf(play(at - MIN)), ['C8'], 'before there was a price');
  assertEquals(rulesOf(play(at, 60.5)), ['C8'], 'at another price');
});
Deno.test('C2: the 9:30 opening settles nobody while a claimed stock has no price yet, for three minutes', () => {
  // u1's Y has its opening price at 9:31; u2's X first trades at 9:31, so its price is there at 9:32
  const play = (yAt: number, xAt: number, from = 1, end = xAt) => {
    const c = good(), y = claim('e1', 'u1', 'Y', 'A', 1), one = yAt === xAt;
    c.tape = lateX(from); c.runs = everyMinute(); c.calls = []; c.book.end = MON + end * MIN + 1;
    c.book.events = [c.book.events[0], { at: SUN, claim: y, was: null }, { at: SUN + 1000, claim: c2, was: null }];
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    const row = (t: number, k: Claim, symbol: string, kind: 'sell' | 'buy') => ({ id: `${kind}${k.id}`, t, user: k.user, symbol, kind, qty: 1, price: PRICE[symbol], total: PRICE[symbol], slot: null, claim: true });
    const fill = (k: Claim, m: number) => {
      c.book.events.push({ at: MON + m * MIN, claim: ends(k, 'won', null, { buy: `buy${k.id}`, sale: `sell${k.id}` }), was: k });
      c.book.ledger.rows.push(row(MON + m * MIN, k, k.sell!, 'sell'), row(MON + m * MIN, k, k.symbol, 'buy'));
    };
    if (one) { fill(c2, xAt); fill(y, yAt); c.book.events.push({ at: MON + yAt * MIN, line: ['u3', 'u2', 'u1'] }); }
    else { fill(y, yAt); c.book.events.push({ at: MON + yAt * MIN, line: ['u3', 'u2', 'u1'] }); fill(c2, xAt); c.book.events.push({ at: MON + xAt * MIN, line: ['u3', 'u1', 'u2'] }); }
    return found(c);
  };
  assertEquals(play(2, 2), []);
  assertEquals(play(1, 2), [`C2: nothing before ${new Date(MON + 3 * MIN).toISOString()}: X has no price yet | 1 claims ended`]);
  assertEquals(play(3, 30, 30), [], 'after the three minutes the others are settled');
  assertEquals(rulesOf(play(2, 30, 30)), ['C2']);
});
Deno.test('C2: ... and for ten when a price could not be read, unless the app had it from somewhere', () => {
  const play = (t: number, over: Partial<ClaimTape>) => { const c = good(t); c.tape = tapeWith(over); return found(c); };
  const down = (s: string): Partial<ClaimTape> => ({ readBroken: (x, a) => x === s && a < MON + 20 * MIN });
  // Y is u2's second choice, and only it could not be read
  assertEquals(play(MON + 9 * MIN, down('Y')).slice(0, 1), [`C2: nothing before ${new Date(MON + 10 * MIN).toISOString()}: Y could not be read | 3 claims ended`]);
  assertEquals(rulesOf(play(MON + 10 * MIN, down('Y'))).filter((x) => x === 'C2'), []);
  assertEquals(play(MON + 9 * MIN, down('X')), [], 'X was filled, so it was read');
});
Deno.test('C8: an opening that runs late takes no price from after 9:40, and the next run takes the price of its minute', () => {
  const first = (m: number, over: Partial<ClaimTape> = {}) => lateX(m, { lastTradeAt: (s, t) => ({ at: Math.max(MON + (s === 'X' ? m : 0) * MIN, t - (t % MIN)), price: PRICE[s] }), ...over });
  const block = [{ from: MON, to: MON + 20 * MIN }]; // nothing can be saved until 9:50
  const play = (t: number, tape: ClaimTape) => { const c = good(t); c.runs = everyMinute(block); c.tape = tape; return rulesOf(found(c)); };
  assertEquals(play(MON + 20 * MIN, first(0)), [], 'the opening price of 9:30');
  assertEquals(play(MON + 20 * MIN, first(10)), [], 'and one of 9:40 still is one');
  assertEquals(play(MON + 20 * MIN, first(13)), ['C8'], 'its first trade was at 9:43');
  assertEquals(play(MON + 21 * MIN, first(13)), [], 'so it waits for the next run');
  assertEquals(play(MON + 20 * MIN, lateX(300, { middle: () => 60 })), ['C8'], 'and so does a quote of 9:50');
});
Deno.test('C8: a claim that waited takes a tight quote from 9:32, then a minute on all exchanges from 9:47, and never yesterday\'s price', () => {
  const quiet = (over: Partial<ClaimTape>) => lateX(300, over);
  const play = (t: number, tape: ClaimTape) => { const c = good(t); c.tape = tape; return rulesOf(found(c)); };
  const quote = quiet({ middle: () => 60 });
  assertEquals(play(MON + 2 * MIN, quote), []);
  const history = quiet({ minuteClose: (_, from, to) => (to >= from ? { at: from, price: 60 } : null) });
  assertEquals(play(MON + 17 * MIN, history), []);
  assertEquals(play(MON + 16 * MIN, history), ['C8'], 'before the history can hold a whole minute of the session');
  assertEquals(play(MON + 10 * MIN, quiet({})), ['C8'], 'only a trade of the day before');
});
Deno.test('C2: a failed read holds the 9:30 opening for ten minutes, and after that only the claim it was for', () => {
  // u1 claims Y, u2 claims X, and X cannot be read until `until` minutes after the open
  const play = (until: number, yAt: number, xAt: number, over: Partial<ClaimTape> = {}) => {
    const c = good(), y = claim('e1', 'u1', 'Y', 'A', 1), from = (m: number) => MON + m * MIN;
    c.tape = tapeWith({ readBroken: (s, a, b) => s === 'X' && a < from(until) && b >= MON, ...over });
    c.runs = everyMinute();
    c.calls = [];
    c.book.end = from(xAt) + 5 * MIN;
    const fill = (k: Claim, at: number, id: string) => { c.book.events.push({ at: from(at), claim: ends(k, 'won', null, { buy: `b${id}`, sale: `s${id}` }), was: k }); c.book.ledger.rows.push({ id: `s${id}`, t: from(at), user: k.user, symbol: k.sell!, kind: 'sell', qty: 1, price: PRICE[k.sell!], total: PRICE[k.sell!], slot: null, claim: true }, { id: `b${id}`, t: from(at), user: k.user, symbol: k.symbol, kind: 'buy', qty: 1, price: PRICE[k.symbol], total: PRICE[k.symbol], slot: null, claim: true }); };
    c.book.events = [c.book.events[0], { at: SUN, claim: y, was: null }, { at: SUN + 1000, claim: c2, was: null }];
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    fill(y, yAt, '1');
    c.book.events.push({ at: from(yAt), line: ['u3', 'u2', 'u1'] });
    fill(c2, xAt, '2');
    c.book.events.push({ at: from(xAt), line: ['u3', 'u1', 'u2'] });
    return rulesOf(found(c));
  };
  assertEquals(play(20, 10, 20), []);
  assertEquals(play(20, 11, 20), ['C2'], 'the other claim waits on after the ten minutes');
  assertEquals(play(20, 10, 21), ['C2'], 'the claim waits on after its stock can be read');
  // a cap, or one bad name in a shared request, leaves a stock for the next run; any other claim goes on
  const left = (until: number): Partial<ClaimTape> => ({ readBroken: () => false, leftUnread: (s, at) => s === 'X' && at < MON + until * MIN });
  assertEquals(play(0, 10, 12, left(12)), []);
  assertEquals(play(0, 10, 13, left(12)), ['C2']);
});
Deno.test('two runs in one minute are judged one by one: what the first leaves waiting is the second one\'s to end', () => {
  // nothing can be saved until 9:50. u1's Y has its opening price; u2's X first trades at 9:43, so the opening leaves it waiting
  const M = MON + 20 * MIN, y = claim('e1', 'u1', 'Y', 'A', 1);
  /** `by`: which run of the minutes from 9:50 on fills it (0 and 1 share 9:50; 2 is 9:51's). */
  const play = (yBy: number, xBy: number) => {
    const c = good(), at = [M, M, M + MIN];
    c.tape = lateX(13, { lastTradeAt: (s, t) => ({ at: Math.max(MON + (s === 'X' ? 13 : 0) * MIN, t - (t % MIN)), price: PRICE[s] }) });
    c.calls = []; c.book.end = M + 5 * MIN;
    c.book.events = [{ id: 1, ...c.book.events[0] }, { id: 2, at: SUN, claim: y, was: null }, { id: 3, at: SUN + 1000, claim: c2, was: null }];
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    let id = 3, line = ['u3', 'u2', 'u1'];
    const wrote = at.map((t, k) => {
      const from = id;
      for (const [who, x] of [[yBy, y], [xBy, c2]] as const) {
        if (who !== k) continue;
        c.book.events.push({ id: ++id, at: t, claim: ends(x, 'won', null, { buy: `b${x.id}`, sale: `s${x.id}` }), was: x });
        for (const [kind, symbol] of [['sell', x.sell!], ['buy', x.symbol]] as const) c.book.ledger.rows.push({ id: `${kind[0]}${x.id}`, t, user: x.user, symbol, kind, qty: 1, price: PRICE[symbol], total: PRICE[symbol], slot: null, claim: true });
        line = [...line.filter((u) => u !== x.user), x.user];
      }
      if (id > from) c.book.events.push({ id: ++id, at: t, line });
      return [from, id] as [number, number];
    });
    c.runs = [...everyMinute([{ from: MON, to: M }]).filter((r) => r.at < M), ...at.map((t, k) => ({ at: t, able: true, no: k, wrote: wrote[k] })), { at: M + 2 * MIN, able: true, no: 3, wrote: [id, id] }];
    return rulesOf(found(c));
  };
  assertEquals(play(0, 1), []);
  assertEquals(play(0, 2), ['C2'], 'the second run of the minute passed it over');
  assertEquals(play(0, 0), ['C8'], 'an opening takes no price from after 9:40, whoever runs next');
  assertEquals(play(1, 2), ['C2', 'C2'], 'the first run settled nothing');
});
Deno.test('two runs in one minute: the second starts from what the first one filled', () => {
  // u2's Y came up in the first run, so B is sold; their X, paid by B too, is void in the second one, and B is no sale of X's
  const c = good(), [y, x] = [claim('f1', 'u2', 'Y', 'B', 1), claim('f2', 'u3', 'Y', 'C', 1)];
  c.calls = []; c.book.end = RUN + MIN;
  c.book.events = [{ id: 1, ...c.book.events[0] }, { id: 2, at: SUN, claim: y, was: null }, { id: 3, at: SUN + 1000, claim: x, was: null },
    { id: 4, at: RUN, claim: ends(x, 'won', null, { buy: 'by', sale: 'sc' }), was: x }, { id: 5, at: RUN, line: ['u2', 'u1', 'u3'] }, { id: 6, at: RUN, claim: ends(y, 'failed', 'symbol_owned'), was: y }];
  const row = (id: string, symbol: string, kind: 'sell' | 'buy') => ({ id, t: RUN, user: 'u3', symbol, kind, qty: 1, price: PRICE[symbol], total: PRICE[symbol], slot: null, claim: true });
  c.book.ledger.rows = [...c.book.ledger.rows.slice(0, 3), row('sc', 'C', 'sell'), row('by', 'Y', 'buy')];
  c.runs = [{ at: RUN, able: true, no: 7, wrote: [3, 5] }, { at: RUN, able: true, no: 8, wrote: [5, 6] }];
  // (and what a run left undone is kept under its own number)
  const idle = good();
  idle.book.events = idle.book.events.slice(0, 4).map((e, k) => ({ id: k + 1, ...e })); idle.book.end = RUN + MIN;
  idle.book.ledger.rows = idle.book.ledger.rows.slice(0, 3);
  idle.runs = [{ at: RUN, able: true, no: 7, wrote: [4, 4] }, { at: RUN, able: true, no: 8, wrote: [4, 4] }];
  assertEquals([...checkClaims(new Rubric(), idle.book, [], idle.tape, idle.runs).undone].map(([no, left]) => [no, left.length]), [[7, 3], [8, 3]]);
  // the first run left Y's other claim behind, and that is the only fault: by the second one Y has an owner
  assertEquals(found(c), ['C6: lost: u3 was served first | still waiting']);
});
Deno.test('C2: an opening settled too early is a fault also when it ended nothing and left every claim waiting', () => {
  const play = (m: number, stage = 'waiting', over: Partial<ClaimTape> = {}) => {
    const c = good();
    c.tape = lateX(30, over); c.runs = everyMinute(); c.calls = []; c.book.end = MON + 20 * MIN;
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    c.book.events = [c.book.events[0], { at: SUN, claim: c1, was: null }, { at: MON + m * MIN, claim: { ...c1, stage }, was: { ...c1, stage: 'queued' } }];
    return found(c);
  };
  assertEquals(play(1), [`C2: nothing before ${new Date(MON + 3 * MIN).toISOString()}: X has no price yet | every claim was left waiting`]);
  assertEquals(play(3), []);
  assertEquals(play(1, 'queued'), [], 'nothing was settled');
  const down: Partial<ClaimTape> = { readBroken: (s, a) => s === 'X' && a < MON + 20 * MIN };
  assertEquals(play(5, 'waiting', down), [`C2: nothing before ${new Date(MON + 10 * MIN).toISOString()}: X could not be read | every claim was left waiting`]);
  assertEquals(play(10, 'waiting', down), []);
});
Deno.test('C2: an opening in which every claim has to wait settles at 9:33, and is not put off again', () => {
  // each run says what it wrote: `m` minutes after 9:30 one leaves the claim waiting (none: every run puts the opening off)
  const play = (m: number | null, over: Partial<ClaimTape> = {}, off: Array<{ from: number; to: number }> = []) => {
    const c = good();
    c.tape = lateX(30, over); c.calls = []; c.book.end = MON + 20 * MIN;
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    c.book.events = [{ ...c.book.events[0], id: 1 }, { id: 2, at: SUN, claim: c1, was: null }, ...(m === null ? [] : [{ id: 3, at: MON + m * MIN, claim: { ...c1, stage: 'waiting' }, was: { ...c1, stage: 'queued' } }])];
    c.runs = Array.from({ length: 20 }, (_, i) => ({ at: MON + i * MIN, no: i, able: !off.some((o) => i >= o.from && i < o.to), wrote: m === null || i < m ? [2, 2] : i === m ? [2, 3] : [3, 3] }));
    return found(c);
  };
  const late = (m: number) => [`C2: every claim left waiting for itself at ${new Date(MON + m * MIN).toISOString()} | the whole league still waits`];
  assertEquals(play(3), []);
  assertEquals(play(4), late(3));
  assertEquals(play(null), late(3), 'it never settled');
  // a read that failed may hold it for ten minutes, and a run that could not save anything for as long as that lasts
  const down: Partial<ClaimTape> = { readBroken: (s, a) => s === 'X' && a < MON + 20 * MIN };
  assertEquals([play(10, down), play(11, down)], [[], late(10)]);
  assertEquals([play(8, {}, [{ from: 0, to: 8 }]), play(9, {}, [{ from: 0, to: 8 }])], [[], late(8)]);
});
Deno.test('C2: a claim that ended in no run of the job is a fault', () => {
  const play = (wrote: [number, number], at = RUN) => {
    const c = good();
    c.book.events = c.book.events.map((e, i) => ({ ...e, id: i + 1 })); c.book.end = RUN + 2 * MIN;
    c.runs = [{ at: MON, no: 1, able: false, wrote: [4, 4] }, { at, no: 2, able: true, wrote }];
    return found(c);
  };
  assertEquals(play([4, 8]), []);
  assertEquals(play([8, 8])[0], 'C2: a claim ends in a run of the claims job | X won, X lost, Y void', 'something else wrote it before the run began');
});
/** u3, first in line, claims Y for C and then X, or X with the place they have free. */
const two = (second: Partial<Claim>, change: (c: Case) => void = () => {}) => {
  const c = good(), y = claim('d1', 'u3', 'Y', 'C', 1), x = { ...claim('d2', 'u3', 'X', 'C', 2), ...second };
  c.tape = tapeWith({ firstPrice: (s, d) => ({ at: openOn(d) + (s === 'Y' ? 60 * MIN : 0), price: PRICE[s] }) });
  c.runs = everyMinute();
  c.calls = [];
  c.book.end = MON + 20 * MIN;
  c.book.events = [c.book.events[0], { at: SUN, claim: y, was: null }, { at: SUN + 1000, claim: x, was: null }];
  const settle = (t: number, status: string, reason: string | null = null) => {
    c.book.events.push({ at: t, claim: ends(x, status, reason, status === 'won' ? { buy: 'bx', sale: x.sell ? 'sx' : null } : {}), was: x });
    if (status !== 'won') return;
    c.book.events.push({ at: t, line: ['u2', 'u1', 'u3'] });
    if (x.sell) c.book.ledger.rows.push({ id: 'sx', t, user: 'u3', symbol: x.sell, kind: 'sell', qty: 1, price: PRICE[x.sell], total: PRICE[x.sell], slot: null, claim: true });
    c.book.ledger.rows.push({ id: 'bx', t, user: 'u3', symbol: 'X', kind: 'buy', qty: 1, price: 60, total: 60, slot: null, claim: true });
  };
  c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
  change(c);
  return { c, settle };
};
const AT = MON + 3 * MIN;
Deno.test('C10: two claims on one sale never both run, so the second waits for the first', () => {
  const waits = two({});
  assertEquals(found(waits.c), []);
  const ran = two({}); ran.settle(AT, 'won');
  assertEquals(rulesOf(found(ran.c)), ['C10']);
  const failed = two({}); failed.settle(AT, 'failed', 'over_budget');
  assertEquals(rulesOf(found(failed.c)), ['C10'], 'and it is not failed either');
});
Deno.test('C10: a later claim runs when there is clearly room, and waits when there is not', () => {
  const room = (rounds: number, budget: number) => (c: Case) => { c.book.ledger.rounds = rounds; c.book.ledger.budget = budget; };
  // a second place and money for twice Y's saved price (125): 150 spent, 60 for X, 250 kept
  const fits = two({ sell: null }, room(2, 460));
  assertEquals(rulesOf(found(fits.c)), ['C2'], 'held back for no reason');
  fits.settle(AT, 'won');
  assertEquals(found(fits.c), []);
  const dear = two({ sell: null }, room(2, 459));
  assertEquals(found(dear.c), []);
  dear.settle(AT, 'won');
  assertEquals(rulesOf(found(dear.c)), ['C10']);
});
Deno.test('C10: a later claim that cost an earlier one its fill is found from what came of it', () => {
  // it ran though it had to wait (named once), and an hour later Y finds the money gone
  const { c, settle } = two({ sell: null }, (x) => { x.book.ledger.rounds = 2; x.book.ledger.budget = 160; x.book.end = MON + 70 * MIN; });
  settle(AT, 'won');
  const y = claim('d1', 'u3', 'Y', 'C', 1);
  c.book.events.push({ at: MON + 60 * MIN, claim: ends(y, 'failed', 'over_budget'), was: y });
  const out = found(c);
  assertEquals(rulesOf(out), ['C10', 'C10']);
  assertEquals(out[1], 'C10: won: without X it would have | failed: over_budget');
});
Deno.test('C4: whoever is behind a claim that waits for its price waits too, and wins nothing meanwhile', () => {
  // u2 (ahead) sells B, which has no price; u1 could pay for X now
  const c = good(AT);
  c.tape = tapeWith({ firstPrice: (s, d) => ({ at: openOn(d) + (s === 'B' ? 60 * MIN : 0), price: PRICE[s] }) });
  c.runs = everyMinute();
  c.book.end = MON + 20 * MIN;
  const idle = c.book.events.filter((e) => e.at < AT);
  assertEquals(found({ ...c, book: { ...c.book, events: idle, ledger: { ...c.book.ledger, rows: c.book.ledger.rows.slice(0, 3) } } }), []);
  const row = (id: string, symbol: string, kind: 'sell' | 'buy') => ({ id, t: AT, user: 'u1', symbol, kind, qty: 1, price: PRICE[symbol], total: PRICE[symbol], slot: null, claim: true });
  const events = [...idle, { at: AT, claim: ends(c1, 'won', null, { buy: 'bx', sale: 'sa' }), was: c1 }, { at: AT, claim: ends(c2, 'lost', 'waiver_order'), was: c2 }, { at: AT, line: ['u3', 'u2', 'u1'] }];
  assertEquals(rulesOf(found({ ...c, book: { ...c.book, events, ledger: { ...c.book.ledger, rows: [...c.book.ledger.rows.slice(0, 3), row('sa', 'A', 'sell'), row('bx', 'X', 'buy')] } } })), ['C4']);
});
Deno.test('C2: at the close a claim that waited is moved to the next opening, not before it and not to another day', () => {
  const play = (at: number, to: string | null) => {
    const c = good();
    c.tape = lateX(9999); c.runs = everyMinute(); c.calls = [];
    c.book.end = MON + DAY + 20 * MIN;
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    c.book.events = [c.book.events[0], { at: SUN, claim: c1, was: null }, ...(to ? [{ at, claim: { ...c1, runDate: to }, was: c1 }] : [])];
    return found(c);
  };
  const close = MON + 390 * MIN;
  assertEquals(play(close + MIN, '2027-01-05'), []);
  assertEquals(rulesOf(play(close - MIN, '2027-01-05')), ['C2', 'C2'], 'before its day was over, so also to the wrong day');
  assertEquals(play(close + MIN, '2027-01-06'), ['C2: the next opening, 2027-01-05 | 2027-01-06']);
  assertEquals(play(0, null), ['C2: due on 2027-01-05 | still due on 2027-01-04']);
});
Deno.test('C2: a claim is moved without a run on its day only when every request to the claims function was lost', () => {
  const close = MON + 390 * MIN, lost = (m: number): ClaimRun => ({ at: MON + m * MIN, able: false, wrote: [0, 0] });
  const play = (runs: ClaimRun[], to: string) => {
    const c = good();
    c.runs = [...runs, { at: MON + DAY, able: true }]; c.calls = [];
    c.book.end = MON + DAY - MIN;
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    c.book.events = [c.book.events[0], { at: SUN, claim: c1, was: null }, { at: close + MIN, claim: { ...c1, runDate: to }, was: c1 }];
    return found(c);
  };
  assertEquals(play([lost(0), lost(15), lost(20)], '2027-01-05'), []);
  assertEquals(play([lost(0), lost(15)], '2027-01-06'), ['C2: the next opening, 2027-01-05 | 2027-01-06']);
  assertEquals(play([], '2027-01-05'), ['C2: run at the opening on 2027-01-04 | moved to 2027-01-05'], 'nobody even tried');
  assertEquals(play([{ ...lost(-60) }], '2027-01-05'), ['C2: run at the opening on 2027-01-04 | moved to 2027-01-05'], 'tried only before the opening');
});
Deno.test('C2: a claims job that refuses its calls through a fault of its own is excused for nothing', () => {
  const close = MON + 390 * MIN, refused = (at: number): ClaimRun => ({ at, able: true, refused: true, wrote: [0, 0] }), all = everyMinute().filter((x) => x.at >= MON && x.at < close);
  const play = (runs: ClaimRun[], tape?: ClaimTape) => {
    const c = good();
    c.runs = [...runs, { at: MON + DAY, able: true }]; c.calls = []; if (tape) c.tape = tape;
    c.book.end = MON + DAY - MIN;
    c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
    c.book.events = [c.book.events[0], { at: SUN, claim: c1, was: null }, { at: close + MIN, claim: { ...c1, runDate: '2027-01-05' }, was: c1 }];
    return found(c);
  };
  const unrun = 'C2: run at the opening on 2027-01-04 | moved to 2027-01-05';
  const ready = play(all.map((x) => refused(x.at)));
  assertEquals([ready.length, ready[1]], [2, unrun], 'its claim could be filled at the opening, and the day went by');
  assert(ready[0].startsWith('C2: won at '), ready[0]);
  // a stock with no price all day: the claim is moved as on any day, but only by a job that looked
  assertEquals(play(all.map((x) => refused(x.at)), lateX(9999)), [unrun]);
  assertEquals(play(all.map((x) => (x.at < MON + 60 * MIN ? { at: x.at, able: false } : refused(x.at))), lateX(9999)), [unrun], 'an hour of it was planted, the rest was not');
  assertEquals(play(all.map((x) => ({ at: x.at, able: true })), lateX(9999)), []);
  // it looked at the opening and refused from 10:30 to 11:30: a claim that waits is not tried by a refusal
  const gap = play(all.map((x) => (x.at >= MON + 60 * MIN && x.at < MON + 120 * MIN ? refused(x.at) : { at: x.at, able: true })), lateX(9999));
  assertEquals(gap, [`C2: a try within 1 minutes of ${new Date(MON + 59 * MIN).toISOString()} | none until ${new Date(MON + 120 * MIN).toISOString()}`]);
});
Deno.test('C2: how long a waiting claim may go untried is worked out from what stood still, minute by minute', () => {
  const at = (m: number) => MON + m * MIN, stop = (job: string, from: number, to: number) => ({ job, from: at(from), to: at(to) });
  const may = (stops: Parameters<typeof untriedFor>[0], from: number) => untriedFor(stops)(at(from)) / MIN;
  assertEquals(may([], 0), 1);
  // the job stands still from minute 10 to 30, and its check calls every five minutes
  const job = [stop('claims_run', 10, 30)];
  assertEquals([5, 8, 9, 12, 25, 27, 29, 30].map((m) => may(job, m)), [1, 1, 5, 5, 5, 3, 1, 1], 'before it, in it, and up to the minute it is back');
  assertEquals(may([{ fn: 'claims-run', from: at(0), to: at(60) }], 9), 1, 'the job fires; its calls are lost, which is not this rule\'s');
  // with the check still too, nobody calls until the first of the two is back
  assertEquals([9, 12, 29].map((m) => may([...job, stop('claims_run_check', 0, 60)], m)), [21, 18, 1]);
  assertEquals([9, 20].map((m) => may([...job, stop('claims_run_check', 12, 17)], m)), [8, 5], 'the check is back first');
  assertEquals(untriedFor(job)(at(5) + 40_000), MIN, 'a job that started late in its minute');
});
Deno.test('C2 and J2: a stock the supplier leaves out of its answers looks like one with no price, so its claim may wait', () => {
  const out = (until: number) => {
    const c = good(MON + 12 * MIN);
    c.runs = everyMinute();
    c.tape = tapeWith({ leftOut: (s, at) => s === 'X' && at < MON + until * MIN, firstPrice: (s, d) => ({ at: openOn(d), price: PRICE[s] }) });
    const r = new Rubric(), walk = checkClaims(r, c.book, c.calls, c.tape, c.runs);
    return { broke: r.violations.map((v) => v.rule), undone: walk.undone.size };
  };
  assertEquals(out(12), { broke: [], undone: 0 });
  assertEquals([out(9).broke.includes('C2'), out(9).undone > 0], [true, true], 'the supplier names it again, and the claim waits on');
});
Deno.test('C9: nobody buys a stock a claim waits on for its price, and its manager cannot sell what pays for it', () => {
  const c = good();
  c.tape = lateX(9999); c.runs = everyMinute(); c.calls = [];
  c.book.end = MON + 60 * MIN;
  c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
  c.book.events = [c.book.events[0], { at: SUN, claim: c1, was: null }];
  const T = MON + 30 * MIN;
  const play = (call: Partial<TradeCall> | null, row?: Partial<LedgerRow>, at = T) => {
    const r = new Rubric(), L = { ...c.book.ledger, rows: [...c.book.ledger.rows, ...(row ? [{ id: 'z', t: at, user: 'u3', symbol: 'X', kind: 'buy' as const, qty: 1, price: 60, slot: null, ...row }] : [])] };
    const walk = checkClaims(r, c.book, c.calls, c.tape, c.runs);
    checkBlocks(r, L, call ? [{ at, user: 'u3', action: 'buy', symbol: 'X', status: 200, ok: false, ...call }] : [], walk, c.tape);
    return r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`);
  };
  assertEquals(play({ reason: 'no_price' }), []);
  assertEquals(play({ reason: 'roster_full' }), [], 'another rule answers first');
  const blind = 'C3: what a stock nobody claimed would be answered | refused: ';
  assertEquals(play({ reason: 'stock_claimed' }), [`${blind}stock_claimed`], 'a word no other rule has');
  assertEquals(play({ reason: undefined }), [`${blind}HTTP 200`], 'and no word at all');
  assertEquals(play({ reason: 'symbol_owned' }), [`${blind}symbol_owned`], 'nobody owns it');
  // every other word it could borrow has to be true as well: the market is open, X is on the list, the season runs, nothing else was written
  const borrowed = ['market_closed', 'not_draftable', 'trade_conflict', 'season_completed', 'draft_not_completed', 'league_not_found', 'not_a_member', 'over_budget', 'no_eligible_slot', 'no_proceeds', 'proceeds_unavailable', 'invalid_price'];
  for (const reason of borrowed) assertEquals(play({ reason }), [`${blind}${reason}`], reason);
  for (const reason of ['unknown_symbol', 'budget_reserve', 'would_strand_slot', 'price_unavailable']) assertEquals(play({ reason }), [`${blind}${reason}`], `${reason}: only a draft pick is told that`);
  assertEquals(play({ action: 'swap', sellSymbol: 'C', reason: 'roster_full' }), [`${blind}roster_full`], 'the sale makes the place');
  assertEquals(play({ reason: 'trade_conflict' }, { symbol: 'Y' }), [], 'another trade got in between');
  assertEquals(play({ user: 'stranger', reason: 'not_a_member' }), []);
  // each word it could borrow is let through where it is true
  assertEquals(play({ reason: 'symbol_owned' }, { t: SUN, kind: 'pick', user: 'u2' }), [], 'somebody drafted it');
  c.book.over = T - MIN;
  assertEquals(play({ reason: 'season_completed' }).filter((x) => x.startsWith('C3')), [], 'the season is over');
  delete c.book.over;
  // the money of a sale: only for a sale the manager named and does not have, or one their own buy of that moment took
  c.book.ledger.mode = 'fixed_notional';
  const money = (call: Partial<TradeCall>, row?: Partial<LedgerRow>) => play({ reason: 'proceeds_unavailable', ...call }, row), sold = { t: T - 5 * MIN, kind: 'sell' as const, symbol: 'C' }, lie = [`${blind}proceeds_unavailable`];
  assertEquals([money({}), money({}, { symbol: 'Y', user: 'u2' }), money({ sale: 'z' }, sold)], [lie, lie, lie], 'none named, another manager bought, and theirs to spend');
  assertEquals([money({}, { symbol: 'Y' }), money({ sale: 'gone' }), money({ sale: 'z' }, { ...sold, user: 'u2', symbol: 'B' })], [[], [], []], 'their own buy took it, no such sale, and another manager\'s');
  assertEquals(money({ sale: 'gone', action: 'swap', sellSymbol: 'C' }), lie, 'a swap pays for itself');
  c.book.ledger.mode = 'budget_cap';
  assertEquals([money({ sale: 'gone' }), money({}, { symbol: 'Y' })], [lie, lie], 'only Equal stakes spends a sale');
  c.book.offList = new Map([['X', T - MIN]]);
  assertEquals(play({ reason: 'not_draftable' }).filter((x) => x.startsWith('C3')), [], 'it has left the list');
  delete c.book.offList;
  c.book.ledger.budget = 200;
  assertEquals([play({ action: 'swap', sellSymbol: 'C', reason: 'over_budget' }), play({ reason: 'over_budget' })], [[`${blind}over_budget`], []], 'C pays for it, and without that sale there is not enough');
  c.book.ledger.budget = 400;
  assertEquals([play({ status: 429, reason: 'rate_limited' }), play({ status: 503, reason: 'calendar_unavailable' }), play({ reason: 'rate_limited' })], [[], [], [`${blind}rate_limited`]], 'answers given before the stock is looked at');
  assertEquals(play({ action: 'swap', sellSymbol: 'C', reason: 'not_owned' }), [`${blind}not_owned`], 'it is theirs');
  assertEquals(play({ action: 'swap', sellSymbol: 'B', reason: 'not_owned' }), [], 'it is not');
  assertEquals(play(null, {}), ['C9: refused | it went through']);
  assertEquals(play({ reason: 'no_live_price' }), ['C3: refused: no_price | refused: no_live_price'], 'a stock without a price is answered otherwise at that hour');
  assertEquals(play(null, { symbol: 'Y' }), [], 'any other stock');
  // the sale that pays: refused for its manager, whoever else may sell
  assertEquals(play({ user: 'u1', action: 'sell', symbol: 'A', reason: 'claim_locked' }), []);
  assertEquals(play({ user: 'u1', action: 'sell', symbol: 'A', reason: 'claims_processing' }), ['O4: refused: claim_locked | refused: claims_processing'], 'the hold was over');
  assertEquals(play({ user: 'u1', action: 'sell', symbol: 'A', reason: 'no_price' }), ['C9: refused: claim_locked | refused: no_price']);
  assertEquals(play(null, { user: 'u1', symbol: 'A', kind: 'sell' }), ['C9: refused | it went through']);
  assertEquals(play({ user: 'u3', action: 'sell', symbol: 'C', reason: 'claim_locked' }), ['C3: an answer that names no claim | refused: claim_locked']);
  // the league's hold, until its claims are settled
  assertEquals(play({ reason: 'claims_processing' }, undefined, MON + 2 * MIN), []);
  assertEquals(play({ reason: 'claims_processing' }, undefined, MON + 11 * MIN), ['O4: an answer about this trade | refused: claims_processing']);
  // and only in a league that has claims to process that day, with the market open
  const none = ['O4: an answer about this trade | refused: claims_processing'];
  assertEquals(play({ reason: 'claims_processing' }, undefined, MON - MIN), none, 'before the opening');
  c.book.events.push({ at: MON - 60 * MIN, claim: ends(c1, 'cancelled'), was: c1 });
  assertEquals(play({ reason: 'claims_processing' }, undefined, MON + 2 * MIN), none, 'the only claim was cancelled');
  c.book.events.splice(1);
  assertEquals(play({ reason: 'claims_processing' }, undefined, MON + 2 * MIN), none, 'no claim at all');
});
Deno.test('C9 counts as tried only where a claim stood in the way, and gave the answer', () => {
  const c = good();
  c.tape = lateX(9999); c.runs = everyMinute(); c.calls = []; c.book.end = MON + 60 * MIN;
  c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
  let stopped = { buys: 0, sales: 0 };
  const tried = (claims: Claim[], call: Partial<TradeCall>, row: Partial<LedgerRow> = {}) => {
    c.book.events = [c.book.events[0], ...claims.map((x) => ({ at: SUN, claim: x, was: null }))];
    const r = new Rubric(), t = MON + 30 * MIN;
    stopped = checkBlocks(r, { ...c.book.ledger, rows: [...c.book.ledger.rows, { id: 'z', t, user: 'u3', symbol: 'Y', kind: 'buy', qty: 1, price: 125, slot: null, ...row }] }, [{ at: t, user: 'u3', action: 'buy', symbol: 'X', status: 200, ok: false, ...call }], checkClaims(new Rubric(), c.book, [], c.tape, c.runs), c.tape);
    return r.counts.get('C9') ?? 0;
  };
  assertEquals(tried([], { reason: 'no_price' }), 0, 'no claim waits');
  assertEquals(tried([c1], { reason: 'no_price' }), 1);
  assertEquals(tried([c1], { reason: 'roster_full' }), 0, 'another rule answered');
  assertEquals(tried([c1], { reason: 'no_price' }, { symbol: 'X' }), 2, 'and a buy that went through');
  // buys and sales are told apart, and one that another rule stopped is neither
  const by = (call: Partial<TradeCall>) => { tried([c1], call); return [stopped.buys, stopped.sales]; };
  assertEquals([by({ reason: 'no_price' }), by({ user: 'u1', action: 'sell', symbol: 'A', reason: 'claim_locked' }), by({ reason: 'roster_full' })], [[1, 0], [0, 1], [0, 0]]);
  // a stock without a price is refused whoever claimed it
  for (const [none, n] of [['X', 0], ['C', 0], ['Y', 1]] as const) {
    c.tape = lateX(9999, { tradable: (s) => s !== none });
    assertEquals(tried([c1], { reason: 'no_price', action: 'swap', sellSymbol: 'C' }), n, `${none} has no price`);
  }
});
Deno.test('C9: a claim that waits only behind its own manager\'s earlier claim blocks no buy, but keeps its sale', () => {
  const { c } = two({ sell: 'C' });
  const r = new Rubric(), walk = checkClaims(r, c.book, c.calls, c.tape, c.runs);
  const buy = (symbol: string): LedgerRow => ({ id: symbol, t: MON + 10 * MIN, user: 'u1', symbol, kind: 'buy', qty: 1, price: PRICE[symbol], slot: null });
  checkBlocks(r, { ...c.book.ledger, rows: [...c.book.ledger.rows, buy('X')] }, [], walk, c.tape);
  assertEquals(r.violations, []);
  checkBlocks(r, { ...c.book.ledger, rows: [...c.book.ledger.rows, buy('Y')] }, [], walk, c.tape);
  assertEquals(r.violations.map((v) => v.rule), ['C9']);
});
Deno.test('C6: every trade belongs to one accepted request or to one claim that won', () => {
  const play = (change: (rows: LedgerRow[], calls: TradeCall[]) => void) => {
    const g = good(), rows = [...g.book.ledger.rows], calls: TradeCall[] = [], r = new Rubric();
    change(rows, calls);
    checkOneTradeEach(r, { ...g.book.ledger, rows }, g.book, calls);
    return r.violations.map((v) => `${v.rule}: ${v.found}`);
  };
  const own: LedgerRow = { id: 'own', t: MON + DAY, user: 'u3', symbol: 'Y', kind: 'buy', qty: 1, price: 125, slot: null };
  const asked: TradeCall = { at: MON + DAY, user: 'u3', action: 'buy', symbol: 'Y', status: 200, ok: true };
  assertEquals(play(() => {}), []);
  assertEquals(play((rows, calls) => { rows.push(own); calls.push(asked); }), []);
  assertEquals(play((rows) => { rows.push(own); }), ['C6: neither']);
  assertEquals(play((rows, calls) => { rows.push(own, { ...own, id: 'twice' }); calls.push(asked); }), ['C6: neither'], 'one request, two trades');
  assertEquals(play((rows, calls) => { rows.push(own); calls.push({ ...asked, ok: false }); }), ['C6: neither'], 'it was refused');
});
/** The 23-hour day: Monday's window opens on Sunday at 9 PM ET, and only `live` stocks are quoted at night. */
Deno.test('the 23-hour day: the 9 PM opening fills on a live quote at once, and never on the last trade', () => {
  const NIGHT = Date.parse('2027-01-04T02:00:00Z'), end = Date.parse('2027-01-05T01:00:00Z');
  const night = (live: string[]) => tapeWith({
    marketOpen: (t) => t >= NIGHT && t < end, sessionAt: (t) => (t >= NIGHT && t < end ? { date: '2027-01-04', open: NIGHT, close: end } : null),
    nextSession: () => ({ date: '2027-01-04', open: NIGHT }), liveQuote: (s, t) => (t < NIGHT + 7 * 60 * MIN && live.includes(s) ? PRICE[s] : null),
  });
  const play = (t: number, live: string[]) => { const c = good(t); c.tape = night(live); c.book.end = t + 1; return rulesOf(found(c)); };
  const all = Object.keys(PRICE);
  assertEquals(play(NIGHT, all), []);
  assertEquals(play(NIGHT + MIN, all), ['C2'], 'there is no three-minute wait at night');
  assertEquals(play(NIGHT, all.filter((s) => s !== 'X')), ['C8']);
  assertEquals(play(NIGHT, all.filter((s) => s !== 'B')), ['C8'], 'the sale needs its price as well');
  // and from 9:30 AM it is filled on the day's own trade
  assertEquals(play(MON, all.filter((s) => s !== 'X')), []);
});

Deno.test('C2: a claim that waits is tried every minute, and every five minutes while the claims job stands still', () => {
  // X has a price from 10:05; the claim fills then, or not at all that day
  const play = (step: number, every?: number, fills = true) => {
    const c = good(MON + 35 * MIN), t = new Rubric();
    c.tape = lateX(33);
    c.runs = everyMinute().filter((r) => r.at < MON || (r.at - MON) % (step * MIN) === 0);
    if (!fills) {
      c.book.end = MON + DAY - MIN; c.calls = [];
      c.book.ledger.rows = c.book.ledger.rows.slice(0, 3);
      c.book.events = [c.book.events[0], { at: SUN, claim: c1, was: null }, { at: MON + 391 * MIN, claim: { ...c1, runDate: '2027-01-05' }, was: c1 }];
    }
    checkClaims(t, c.book, c.calls, c.tape, c.runs, every === undefined ? undefined : () => every * MIN);
    return [...new Set(t.violations.map((v) => `${v.rule} ${v.what}`).filter((v) => v.includes('on X')))]; // (Y waits behind it)
  };
  const slow = 'C2 The claim on X waited longer than it may for its next try.', left = 'C2 The claim on X was still waiting after a run that had to end it.';
  assertEquals(play(5, 5), [], 'the job stands still: a price at 10:03, a call at 10:05, filled then');
  assertEquals(play(5), [slow], 'the job runs, and only every five minutes');
  assertEquals(play(7, 5), [slow], 'the job stands still, and the calls are seven minutes apart');
  assertEquals(play(5, 5, false), [left], 'a call that found a price filled nothing, and the claim was carried at the close');
  assertEquals(play(1, 1, false), [left]);
});
