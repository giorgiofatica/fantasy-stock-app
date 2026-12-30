/**
 * The scoring and season checks on a small, hand-made season (no database, so the default
 * `deno test supabase/` runs it). The right season passes, and each way of breaking it is reported by the
 * rule it breaks and by no other.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { type Event, Rubric } from './rubric_checks.ts';
import { checkScores, decide, finishedOrder, type Game, type Met, rank, type SeasonBook, shown, type Side } from './score_checks.ts';
import { levelCents } from './scenario_scoring.ts';
import type { World } from './world.ts';

const DAY = 86_400_000, WEEK = 7 * DAY;
const MON = Date.parse('2027-01-04T14:30:00Z'), DRAFT = MON - DAY;
const start = (wk: number) => MON + (wk - 1) * WEEK, end = (wk: number) => start(wk) + 4 * DAY + 6.5 * 3_600_000, run = (wk: number) => end(wk) + 15 * 60_000;

// a, b, c and d each hold ten shares of their own stock, bought at $10 and worth $10 at every open; the close is set by week
const CLOSE: Record<string, number[]> = { A: [11, 12, 10, 10], B: [10, 10, 12, 13], C: [12, 11, 9, 10], D: [9, 10, 9, 10] };
const prices = {
  weekStartPrice: () => 10,
  weekEndPrice: (s: string, _from: number, to: number) => CLOSE[s]?.[Math.floor((to - 60_000 - MON) / WEEK)] ?? 10,
} as unknown as World['prices'];
const seat = (u: string, i: number) => ({ user: u, joined: i, left: false });
const pick = (user: string): Event => ({ t: DRAFT, user, symbol: user.toUpperCase(), kind: 'pick', qty: 10, price: 10, tie: 1 });

/** Weeks 1 and 2 are the regular season (a beats b, c beats d; a beats c, b ties d), week 3 the semifinals, week 4 the final. */
function season(): SeasonBook {
  const gain = (u: string, wk: number) => shown(10 * (CLOSE[u.toUpperCase()][wk - 1] - 10));
  const game = (wk: number, t1: string, t2: string, winner: string | null, more: Partial<Game> = {}): Game => ({
    id: `${wk}${t1}`, week: wk, playoff: wk > 2, round: wk > 2 ? wk - 2 : null, pos: null, t1, t2, s1: null, s2: null,
    g1: gain(t1, wk), g2: gain(t2, wk), p1: gain(t1, wk) / 100, p2: gain(t2, wk) / 100, winner, tie: winner === null,
    reason: winner === null ? 'regular_season_true_tie' : 'dollar_gain', start: start(wk), end: end(wk), ...more,
  });
  const all = [
    game(1, 'a', 'b', 'a'), game(1, 'c', 'd', 'c'), game(2, 'a', 'c', 'a'), game(2, 'b', 'd', null),
    game(3, 'a', 'd', 'a', { s1: 1, s2: 4 }), game(3, 'c', 'b', 'b', { s1: 2, s2: 3, pos: 1 }), game(4, 'a', 'b', 'b', { s1: 1, s2: 3 }),
  ];
  const at = (wk: number): Game[] => all.filter((g) => g.week <= 2 || wk >= 2).map((g) => (g.week <= wk ? g : {
    ...g, g1: null, g2: null, p1: null, p2: null, winner: null, tie: false, reason: null, ...(g.round === 2 && wk < 3 ? { t1: null, t2: null, s1: null, s2: null } : {}),
  }));
  const row = (user: string, wins: number, losses: number, ties: number, dollars: number) => ({ user, wins, losses, ties, gain: dollars * 100 });
  const one = [row('a', 1, 0, 0, 10), row('b', 0, 1, 0, 0), row('c', 1, 0, 0, 20), row('d', 0, 1, 0, -10)];
  const two = () => [row('a', 2, 0, 0, 30), row('b', 0, 1, 1, 0), row('c', 1, 1, 0, 30), row('d', 0, 1, 1, -10)];
  const ORDER = ['a', 'c', 'b', 'd'];
  return {
    league: 'L', playoffTeams: 4, draftDates: [{ at: 0, date: DRAFT }], finishedAt: run(4), boss: 'a', members: ['a', 'b', 'c', 'd'].map(seat),
    shots: [
      { at: run(1), status: 'active', games: at(1), table: one, order: ['c', 'a', 'b', 'd'] }, { at: run(2), status: 'playoffs', games: at(2), table: two(), order: ORDER },
      { at: run(3), status: 'playoffs', games: at(3), table: two(), order: ORDER }, { at: run(4), status: 'completed', games: at(4), table: two(), order: ORDER },
    ],
    scoredAt: new Map(all.map((g) => [g.id, run(g.week)])), runs: [1, 2, 3, 4].flatMap((wk) => [{ at: run(wk), n: 3 * wk + 1, faulted: false }, { at: run(wk) + 45 * 60_000, n: 3 * wk + 2, faulted: false }]),
    closes: [1, 2, 3, 4].map((wk) => ({ at: run(wk) - 10 * 60_000, n: 3 * wk, faulted: false, unsaved: [] })), wait: () => 0, caught: () => false,
    events: ['a', 'b', 'c', 'd'].map(pick), leaves: [{ at: DRAFT - 1_800_000, user: 'b', ok: false }, { at: start(2), user: 'a', ok: false }], handovers: [],
    renewals: [{ at: run(4) + DAY, user: 'b', ok: false }, { at: run(4) + DAY, user: 'a', ok: true }],
    results: { then: { matchups: 'x', trades: 'y' }, now: { matchups: 'x', trades: 'y' } },
    final: { frozen: ORDER, places: ['b', 'a', 'c', 'd'].map((user, i) => ({ user, place: i + 1 })), medals: true },
  };
}
function broken(change: (b: SeasonBook) => void = () => {}, met?: Set<Met>): string[] {
  const r = new Rubric(), b = season();
  change(b);
  checkScores(r, b, prices, met);
  return r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`);
}
const rules = (change: (b: SeasonBook) => void) => [...new Set(broken(change).map((v) => v.split(':')[0]))];
/** Change one game in every picture that has it scored. */
const edit = (b: SeasonBook, id: string, more: Partial<Game>) => { for (const s of b.shots) for (const g of s.games) if (g.id === id && g.g1 !== null) Object.assign(g, more); };

Deno.test('a right season breaks no rule, and every rule was looked at', () => {
  const r = new Rubric();
  checkScores(r, season(), prices);
  assertEquals(r.violations, []);
  for (const id of ['W2', 'W3', 'W6', 'W7', 'W8', 'W9', 'W10', 'S1', 'S3', 'S4', 'S5']) assert((r.counts.get(id) ?? 0) > 0, `${id} was not looked at`);
});

// ── W6 ──
const side = (user: string, cents: number, hundredths: number, more: Partial<Side> = {}): Side => ({ user, cents, hundredths, hand: 'stocks', seed: null, ...more });
Deno.test('W6: dollars, then percent, then a tie or the higher seed', () => {
  const by = (a: Side, b: Side, playoff = false) => { const v = decide(a, b, playoff); return `${v.tie ? 'tie' : v.winner} on ${v.by}`; };
  assertEquals(by(side('a', 101, 1), side('b', 100, 900)), 'a on dollars');
  assertEquals(by(side('a', 100, 74), side('b', 100, 176)), 'b on percent');
  assertEquals(by(side('a', -100, -176), side('b', -100, -74)), 'b on percent');
  assertEquals(by(side('a', 100, 176), side('b', 100, 176)), 'tie on tie');
  assertEquals(by(side('a', 100, 176, { seed: 4 }), side('b', 100, 176, { seed: 2 }), true), 'b on seed');
  assertEquals(by(side('a', 0, 0, { hand: 'none' }), side('b', -500, -9)), 'b on no stocks');
  assertEquals(by(side('a', 0, 0, { hand: 'none', seed: 1 }), side('b', 0, 0, { hand: 'none', seed: 2 }), true), 'a on seed');
});
Deno.test('W6: what a manager sees, half away from zero', () => {
  assertEquals([1.7649, 1.765, -1.7649, -0.001].map(shown), [176, 177, -176, 0]);
});
Deno.test('W6 fails on the wrong winner, on a tie that was not one, and on the wrong reason', () => {
  assertEquals(broken((b) => edit(b, '4a', { winner: 'a' })).slice(0, 1), ['W6: won by b, on dollars | won by a']);
  assertEquals(rules((b) => edit(b, '3a', { winner: null, tie: true })).includes('W6'), true);
  assertEquals(broken((b) => edit(b, '3a', { reason: 'percent_tiebreak' })), ['W6: decided on dollars | percent_tiebreak']);
});
Deno.test('W6: a manager who sold everything has $0.00: it beats a loss and loses to a gain', () => {
  const cash = (u: string, more: Partial<Game> = {}) => {
    const r = new Rubric(), b = season();
    b.events.push({ t: start(4) - DAY, user: u, symbol: u.toUpperCase(), kind: 'sell', qty: 10, price: 10, tie: 0 });
    edit(b, '4a', more);
    // a's stock closes the final's week a dollar down
    checkScores(r, b, { ...prices, weekEndPrice: (s: string, from: number, to: number) => (s === 'A' && to === end(4) ? 9 : prices.weekEndPrice(s, from, to)) } as World['prices']);
    return r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`);
  };
  assertEquals(cash('a'), []); // $0.00 against b's +$30.00
  const loss = { g1: -1000, p1: -10, g2: 0, p2: 0 };
  assertEquals(cash('b', { ...loss, winner: 'b' }), []);
  assertEquals(cash('b', { ...loss, winner: 'a', reason: 'team2_empty_auto_loss' })[0], 'W6: won by b, on dollars | won by a');
});

// ── W2, W5, W10 ──
/** In week 2, a also buys five D2 at $10 (closing at $10) and five D3 at $20 that they sell at $26. */
const traded = (b: SeasonBook, gain: number, percent: number) => {
  const buy = (symbol: string, price: number, t: number, kind: 'buy' | 'sell' = 'buy'): Event => ({ t, user: 'a', symbol, kind, qty: 5, price, tie: 1 });
  b.events.push(buy('D2', 8, start(2) + DAY), buy('D3', 20, start(2) + DAY), buy('D3', 26, start(2) + 2 * DAY, 'sell'), buy('D2', 10, start(2) + 5 * DAY, 'sell'));
  edit(b, '2a', { g1: gain * 100, p1: percent });
  for (const s of b.shots.slice(1)) s.table[0].gain = (10 + gain) * 100;
};
// A +20 on 100, D2 +10 on 40, D3 +30 on 100
Deno.test('W10: a manager who never had a stock has no percent, not even zero', () => {
  const never = (p: number | null) => {
    const r = new Rubric(), b = season();
    b.events = b.events.filter((e) => e.user !== 'd');
    for (const s of b.shots) for (const g of s.games) { if (g.t1 === 'd') g.p1 = p; if (g.t2 === 'd') g.p2 = p; }
    checkScores(r, b, prices);
    return { broke: r.violations.filter((v) => v.rule === 'W10').map((v) => `${v.expected} | ${v.found}`), looked: r.counts.get('W10') };
  };
  const whole = new Rubric();
  checkScores(whole, season(), prices);
  assertEquals(never(null), { broke: [], looked: whole.counts.get('W10') });
  assertEquals(never(0).broke, Array(3).fill('no percent | 0.0000%'));
});
Deno.test('W5, W2 and W10: a week with two stocks bought in it', () => {
  assertEquals(broken((b) => traded(b, 60, 25)), []);
  assertEquals(broken((b) => traded(b, 90, 90 / 340 * 100)), ['W10: 25.0000% | 26.4706%', 'W5: +$60.00 and 25.0000%, counting it once | +$90.00 and 26.4706%']);
  assertEquals(rules((b) => traded(b, 30, 30 / 140 * 100)), ['W10', 'W5', 'W2']); // D3 left out
  assertEquals(rules((b) => traded(b, 40, 40 / 140 * 100)), ['W10', 'W2']); // A, held since the draft, left out
  assertEquals(rules((b) => traded(b, 60, 60)), ['W10']); // the right dollars over part of the money
  assertEquals(rules((b) => traded(b, 60, 25.004)), []); // within half of one hundredth
  assertEquals(rules((b) => traded(b, 60, 25.006)), ['W10']);
});

// ── W3, W7, W8, W9 ──
Deno.test('W3 fails on a week scored at a later run than the first that nothing broke', () => {
  assertEquals(rules((b) => b.scoredAt.set('1a', run(1) + 45 * 60_000)), ['W3']);
  assertEquals(rules((b) => b.scoredAt.delete('4a')), ['W3']);
  const M = 60_000, broke = (o: { runs?: number[]; at?: number }) => (b: SeasonBook) => { for (const i of o.runs ?? [0]) b.runs[i].faulted = true; for (const id of ['1a', '1c']) { if (o.at === undefined) b.scoredAt.delete(id); else b.scoredAt.set(id, run(1) + o.at * M); } };
  assertEquals(rules(broke({ at: 45 })), [], 'a fault broke the first run, and the next one scored it');
  assertEquals(rules(broke({ at: 0 })), [], 'what broke in the first run did not stop it scoring');
  assertEquals(rules((b) => { broke({ at: 90 })(b); b.runs.splice(2, 0, { at: run(1) + 90 * M, n: 5.5, faulted: false }); }), ['W3'], 'nothing stood in the way of the second run');
  assertEquals(broken((b) => { broke({ at: 90 })(b); b.runs.splice(2, 0, { at: run(1) + 90 * M, n: 5.5, faulted: false }); })[0], `W3: scored at ${new Date(run(1) + 45 * M).toISOString()} | scored at ${new Date(run(1) + 90 * M).toISOString()}`);
});
Deno.test('W3: a scoring run before the closing prices are saved must skip the week, and that is no failure', () => {
  // the prices are saved only between the two scoring runs of week 1
  const later = (b: SeasonBook) => Object.assign(b.closes[0], { at: run(1) + 25 * 60_000, n: 4.5 });
  const both = (b: SeasonBook, t: number) => { for (const id of ['1a', '1c']) b.scoredAt.set(id, t); };
  assertEquals(rules((b) => { later(b); both(b, run(1) + 45 * 60_000); }), []);
  assertEquals(broken((b) => { later(b); both(b, run(1) + 45 * 60_000); b.scoredAt.set('1a', run(1)); }).length, 1); // scored without them
});
Deno.test('W3: the first week-end run that could read the prices must save them', () => {
  const late = (b: SeasonBook, faulted: boolean) => {
    b.closes.splice(0, 1, { at: run(1) - 10 * 60_000, n: 3, faulted, unsaved: [{ week: 1, user: 'a', symbol: 'A' }, { week: 1, user: 'c', symbol: 'C' }] }, { at: run(1) + 25 * 60_000, n: 4.5, faulted: false, unsaved: [] });
    for (const id of ['1a', '1c']) b.scoredAt.set(id, run(1) + 45 * 60_000);
  };
  assertEquals(rules((b) => late(b, false)), ['W3']);
  assertEquals(rules((b) => late(b, true)), []); // a run with no prices to read could not
  // the prices can be read ten minutes after the close, and that run came after five
  assertEquals(rules((b) => { late(b, false); b.wait = () => 10 * 60_000; for (const c of b.closes.slice(2)) c.at += 7 * 60_000; }), []);
  // one manager's price is missing: their game waits, and the week's other game does not
  assertEquals(rules((b) => { late(b, true); b.closes[0].unsaved.pop(); b.scoredAt.set('1c', run(1)); }), []);
  assertEquals(rules((b) => { late(b, true); b.closes[0].unsaved.pop(); }), ['W3']);
});
Deno.test('W2 and W3: a week caught unsaved by a change of hours is refused until they are put back, and then closed at once', () => {
  const M = 60_000, open = { week: 1, user: 'a', symbol: 'A' };
  // the prices failed at first (3), the hours were wrong for the second run (4.2) and right again for the third (4.5)
  const play = (o: { back?: number; second?: typeof open[]; third?: typeof open[]; faulted?: boolean } = {}) => (b: SeasonBook) => {
    b.closes.splice(0, 1, { at: run(1) - 10 * M, n: 3, faulted: o.faulted ?? true, unsaved: [open] }, { at: run(1) + 10 * M, n: 4.2, faulted: false, unsaved: o.second ?? [open] }, { at: run(1) + 25 * M, n: 4.5, faulted: false, unsaved: o.third ?? [] });
    b.caught = (start, at) => start < end(1) && at >= run(1) + 5 * M && at < (o.back ?? run(1) + 20 * M);
    b.scoredAt.set('1a', run(1) + 45 * M);
  };
  const only = (change: (b: SeasonBook) => void) => rules((b) => { change(b); b.scoredAt.set('1c', run(1)); });
  assertEquals(only(play()), []);
  assertEquals(only((b) => { play()(b); b.caught = () => false; }), ['W3']); // the hours were right: the second run had to save them
  assertEquals(only(play({ second: [] })), ['W2']); // saved on the wrong hours
  assertEquals(only(play({ faulted: false })), ['W3']); // before the change nothing stood in the way
  assertEquals(only((b) => { play({ third: [open] })(b); b.scoredAt.delete('1a'); }), ['W3']); // put back, and still not saved
  assertEquals(only((b) => { play({ back: Infinity, third: [open] })(b); b.scoredAt.delete('1a'); }), ['W3']); // never put back: a week late in the end
});
Deno.test('W2: nothing at all may be written for a week caught unsaved by a change of hours: no row, and no score', () => {
  const M = 60_000, open = { week: 1, user: 'a', symbol: 'A' };
  // the prices failed at first (3), the hours were wrong for the closing run (4.2) and the scoring run after it, and right again for the third (4.5)
  const play = (more: (b: SeasonBook) => void = () => {}, first = true) => rules((b) => {
    b.closes.splice(0, 1, ...(first ? [{ at: run(1) - 10 * M, n: 3, faulted: true, unsaved: [open] }] : []), { at: run(1) + 10 * M, n: 4.2, faulted: false, unsaved: [open] }, { at: run(1) + 25 * M, n: 4.5, faulted: false, unsaved: [] });
    b.caught = (start, at) => start < end(1) && at >= run(1) + 5 * M && at < run(1) + 20 * M;
    b.runs.splice(1, 0, { at: run(1) + 15 * M, n: 4.3, faulted: false });
    b.scoredAt.set('1a', run(1) + 45 * M); b.scoredAt.set('1c', run(1) + (first ? 0 : 45) * M);
    more(b);
  });
  assertEquals(play(), []);
  const row = (at: number, user = 'a', week = 1) => (b: SeasonBook) => { b.written = [{ at: run(1) + at * M, week, user, symbol: 'A' }]; };
  assertEquals(play(row(10)), ['W2'], 'a row of it was written while the hours differed');
  assertEquals([play(row(25)), play(row(-10)), play(row(10, 'a', 2)), play(row(10, 'c'))], [[], [], [], []], 'after they were put back, before they changed, another week, and a game that had its prices');
  assertEquals(play((b) => b.scoredAt.set('1a', run(1) + 15 * M)), ['W2'], 'a score while the hours differed');
  assertEquals(play((b) => b.scoredAt.set('1a', run(1) + 15 * M), false), ['W2'], 'and when no closing run had come before the change');
  // its prices were saved before the change: it is scored from them, on whatever hours
  assertEquals(rules((b) => { b.runs[0].faulted = true; b.caught = (start, at) => start < end(1) && at >= run(1) + 5 * M; for (const id of ['1a', '1c']) b.scoredAt.set(id, run(1) + 45 * M); }), []);
});
Deno.test('W3: a week-end run that comes only before the prices can be read is no run at all', () => {
  // five minutes after the close, when they can be read after ten; nothing is saved and nothing is scored
  assertEquals(rules((b) => { b.wait = () => 10 * 60_000; b.closes = b.closes.map((c) => ({ ...c, at: c.at + (c.n === 12 ? 0 : 7 * 60_000) })); for (const id of ['4a']) b.scoredAt.delete(id); }), ['W3']);
});
Deno.test('W3: a week scored a week late fails, even when its prices were saved late and it was the first run after that', () => {
  const lines = broken((b) => {
    b.closes.splice(0, 1, { at: run(1) - 10 * 60_000, n: 3, faulted: true, unsaved: [{ week: 1, user: 'a', symbol: 'A' }, { week: 1, user: 'c', symbol: 'C' }] }, { at: end(1) + 3 * DAY, n: 5.5, faulted: false, unsaved: [] });
    for (const id of ['1a', '1c']) b.scoredAt.set(id, run(2));
  });
  assertEquals(lines.length, 2);
  assertEquals(lines.every((x) => x.startsWith('W3: scored in the days after')), true);
});
Deno.test('W7 and W9: a table wrong after one week and right again later is still a finding', () => {
  assertEquals(broken((b) => { b.shots[0].table[0].wins = 2; }), ['W7: 1 won, 0 lost, 0 tied | 2 won, 0 lost, 0 tied']);
  assertEquals(broken((b) => { b.shots[0].table[0].gain = 1100; }), ['W9: +$10.00 | +$11.00']);
  assertEquals(broken((b) => { b.shots[2].table[1].gain = 2000; }), ['W9: +$0.00 | +$20.00']); // the semifinal added
  assertEquals(rules((b) => { b.shots[3].table.pop(); }), ['W7']);
});
Deno.test('W7 to W9: a run a fault kept from saving the standings may leave rows as they were, and nothing else', () => {
  // the playoffs wait for the standings, as they must
  const stale = (b: SeasonBook, blocked: boolean) => { b.shots[1].status = 'active'; b.shots[1].games = b.shots[1].games.filter((g) => !g.playoff); b.shots[1].table = structuredClone(b.shots[0].table); b.shots[1].blocked = blocked; };
  assert(rules((b) => stale(b, false)).includes('W7'), 'behind with nothing in the way');
  assertEquals(rules((b) => stale(b, true)), []);
  assert(rules((b) => { stale(b, true); b.shots[1].table[0].wins = 5; }).includes('W7'), 'neither right nor as it was');
  assert(rules((b) => { stale(b, true); b.shots[2].table = structuredClone(b.shots[0].table); }).includes('W7'), 'still behind at the next run');
  assert(rules((b) => { b.shots[0].table[0].wins = 0; b.shots[0].blocked = true; }).includes('W9') === false, 'its gain is right');
});
Deno.test('W8: no playoffs start and no season finishes while a fault keeps the standings behind', () => {
  const w8 = (hurt: (b: SeasonBook) => void) => {
    const r = new Rubric(), b = season();
    hurt(b);
    checkScores(r, b, prices);
    return { broke: r.violations.filter((v) => v.rule === 'W8').map((v) => v.what), notes: r.notes.filter((x) => x.startsWith('W8')) };
  };
  /** Run `i` left every row as it was before it. */
  const behind = (b: SeasonBook, i: number) => { b.shots[i].table = structuredClone(b.shots[i - 1].table); b.shots[i].blocked = true; };
  const early = (b: SeasonBook) => { for (const s of b.shots.slice(0, 2)) { s.status = 'active'; s.games = s.games.filter((g) => !g.playoff); } };
  const waits = w8((b) => { early(b); behind(b, 1); });
  assertEquals(waits.broke, [], 'they wait');
  assertEquals([waits.notes.length, waits.notes[0]?.startsWith('W8 order not judged for week 2 ')], [1, true]);
  const drawn = w8((b) => { const po = b.shots[1].games.filter((g) => g.playoff); early(b); b.shots[1].games.push(...structuredClone(po)); behind(b, 1); });
  assertEquals(drawn.broke, ['The playoffs started while the standings were behind the scored games.']);
  assertEquals(w8((b) => { early(b); b.shots[1].status = 'playoffs'; behind(b, 1); }).broke, drawn.broke, 'the status alone says so');
  assertEquals(w8((b) => { early(b); b.shots[1].status = 'completed'; behind(b, 1); }).broke, ['The season finished while the standings were behind the scored games.']);
});
Deno.test('W7: a bye is no result, and its gain counts', () => {
  const bye = (b: SeasonBook, more: Partial<Game> = {}) => {
    for (const s of b.shots) {
      s.games.push({ ...s.games[0], id: 'bye', t1: 'd', t2: null, g1: -1000, g2: null, p1: -10, p2: null, winner: null, tie: false, reason: 'bye_no_result', ...more });
      s.table[3].gain -= 1000;
    }
    b.scoredAt.set('bye', run(1));
  };
  assertEquals(broken((b) => bye(b)), []);
  assertEquals(broken((b) => bye(b, { winner: 'd' })), ['W7: no winner and no tie | won by d']);
});
Deno.test('W8: a wrong order is a finding, in the live table and in the saved one', () => {
  assertEquals(broken((b) => { b.shots[0].order = ['a', 'c', 'b', 'd']; }), ['W8: c, a, b, d | a, c, b, d']);
  assertEquals(broken((b) => { b.final!.frozen = ['b', 'a', 'c', 'd']; }), ['W8: a, c, b, d | b, a, c, d']);
});
Deno.test('W8: win rate, then head-to-head when every pair has met equally often, then season gain, then who joined first', () => {
  const m = ['a', 'b', 'c', 'd'].map(seat);
  const g = (t1: string, t2: string | null, g1: number, g2: number | null, winner: string | null) => ({ playoff: false, t1, t2, g1, g2, winner });
  // level on dollars and decided on percent: a win, not a tie
  assertEquals(rank([g('b', 'a', 100, 100, 'b'), g('c', 'd', 5, 5, null)], m), ['b', 'c', 'd', 'a']);
  const used = new Set<'head-to-head' | 'season gain' | 'join order'>();
  assertEquals(rank([g('a', 'b', 1, 9, 'b'), g('c', 'd', 1, 12, 'd'), g('a', 'd', 99, 1, 'a'), g('b', 'c', 1, 2, 'c')], m, used), ['a', 'd', 'b', 'c']); // not every pair has met
  assertEquals([...used], ['season gain']);
  assertEquals(rank([g('a', 'b', 1, 9, 'b'), g('c', 'a', 1, 99, 'a'), g('b', 'd', 1, 2, 'd')], m.slice(0, 2)), ['b', 'a']);
  // three level at two games each, all pairs met once and split in a ring: head-to-head separates nobody, so season gain does
  assertEquals(rank([g('a', 'b', 5, 1, 'a'), g('b', 'c', 9, 1, 'b'), g('c', 'a', 7, 1, 'c')], m.slice(0, 3)), ['b', 'c', 'a']);
  assertEquals(rank([], m, used), ['a', 'b', 'c', 'd']);
  assert(used.has('join order'));
});

// ── the playoffs and after ──
Deno.test('S1: seeds, number of teams, byes and who goes through', () => {
  const po = (b: SeasonBook, i: number, more: Partial<Game>) => { for (const s of b.shots.slice(1)) { const g = s.games.filter((x) => x.playoff)[i]; Object.assign(g, more); } };
  assertEquals(broken((b) => { po(b, 0, { s2: 3 }); po(b, 1, { s2: 4 }); })[0], 'S1: 1: a, 2: c, 3: b, 4: d | 1: a, 2: c, 3: d, 4: b');
  assertEquals(rules((b) => { b.playoffTeams = 3; }), ['S1']);
  assertEquals(broken((b) => { for (const g of b.shots[3].games) if (g.id === '4a') g.s2 = 2; }), ['S1: 1: a, 3: b | 1: a, 2: b']);
});
Deno.test('S3: champion, runner-up, the better-seeded semifinal loser, then the regular season', () => {
  const games = season().shots[3].games.filter((g) => g.playoff);
  assertEquals(finishedOrder(games, ['a', 'c', 'b', 'd']), ['b', 'a', 'c', 'd']);
  assertEquals(rules((b) => { b.final!.places = ['b', 'a', 'd', 'c'].map((user, i) => ({ user, place: i + 1 })); }), ['S3']);
  assertEquals(rules((b) => { b.final!.medals = false; }), ['S3']);
});
Deno.test('S4: who may leave, and when', () => {
  const leave = (user: string, at: number) => (b: SeasonBook) => { b.leaves.push({ user, at, ok: true }); b.members.find((m) => m.user === user)!.left = true; };
  assertEquals(rules(leave('b', DRAFT - 30 * 60_000)), ['S4']);
  assertEquals(rules((b) => { leave('b', DRAFT - 30 * 60_000)(b); b.draftDates.push({ at: DRAFT - 30 * 60_000, date: null }); }), ['S4']); // leaving clears the date
  assertEquals(rules(leave('b', DRAFT - 61 * 60_000)), []);
  assertEquals(rules(leave('b', start(3))), ['S4']);
  assertEquals(rules(leave('b', run(4) + DAY)), []);
  assertEquals(rules(leave('a', run(4) + 2 * DAY)), ['S4']); // the commissioner
  assertEquals(rules((b) => { leave('a', run(4) + 3 * DAY)(b); b.boss = 'c'; b.handovers.push({ user: 'a', at: run(4) + 2 * DAY, ok: true }); }), []);
  assertEquals(rules((b) => { b.members[1].left = true; }), ['S4']); // gone without ever asking
});
Deno.test('S5: only the commissioner renews, only a finished season, and its results stay', () => {
  assertEquals(rules((b) => { b.renewals[0].ok = true; }), ['S5']);
  assertEquals(rules((b) => { b.renewals[1].at = run(3); }), ['S5']);
  assertEquals(broken((b) => { b.results!.now.trades = 'z'; }), ['S5: the same rows as when it finished | different rows']);
});

Deno.test('the scenario can make two managers level to the cent, the one behind on percent ahead by a fraction, whatever they hold', () => {
  const check = (a: number[], b: number[]) => {
    const [x, y] = [a, b].map((h) => h.map((qty) => ({ qty }))), m = levelCents(x, y);
    const gain = (h: number[], move: number[]) => (h[0] * move[0] + h[1] * move[1]) / 100;
    const percent = (h: number[], move: number[], open: number) => shown(gain(h, move) / (h.reduce((n, q) => n + q, 0) * open / 100) * 100);
    const said = JSON.stringify([a, b, m]);
    assertEquals(shown(gain(a, m.a)), shown(gain(b, m.b)), said);
    assert(gain(a, m.a) > gain(b, m.b), said);
    assert(percent(a, m.a, m.openA) < percent(b, m.b, m.openB), said);
  };
  check([91.324201, 148.809524], [63.291139, 210.084034]);
  const few = [76.005168, 69.82265, 63.971341], many = [77.184316, 213.720881, 328.191664]; // scoring seed 441
  check(few, many);
  check(many, few);
  // $10,000 a stock, at any price from $10 to $400
  let n = 1;
  const qty = () => { n = n * 48271 % 2147483647; return Math.round(10_000 / (10 + n / 2147483647 * 390) * 1e6) / 1e6; };
  for (let i = 0; i < 300; i++) check([qty(), qty(), qty()], [qty(), qty(), qty()]);
});
