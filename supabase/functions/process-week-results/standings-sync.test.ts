import { assertEquals } from 'jsr:@std/assert';
import { numeric, sameTotal, StandingsState } from './standings-sync.ts';

Deno.test('numeric: a number or its text; anything else is null, never 0', () => {
  assertEquals([12.5, '12.50', '-3', 0, '0.00'].map(numeric), [12.5, 12.5, -3, 0, 0]);
  assertEquals([null, undefined, '', ' ', 'x', 'NaN', NaN, Infinity, true, []].map(numeric), Array(10).fill(null));
});

Deno.test('sameTotal: equal to the hundredth in any form; an unreadable side is never equal', () => {
  for (const [a, b] of [[25.41, '25.41'], ['7', 7], [0, '-0.00'], [0.1 + 0.2, 0.3], ['1234567890.12', 1234567890.12]]) {
    assertEquals(sameTotal(a, b), true, `${a} ${b}`);
  }
  for (const [a, b] of [[25.41, 25.42], [-3, 3], [null, 0], [null, null], ['', 0]]) assertEquals(sameTotal(a, b), false, `${a} ${b}`);
});

Deno.test('StandingsState: a league nobody checked is a problem, and the newest check stands', () => {
  const s = new StandingsState();
  assertEquals(s.problem('L'), 'standings_not_checked');
  s.set('L', { ok: false, reason: 'standings_write_failed: x' });
  assertEquals(s.problem('L'), 'standings_write_failed: x');
  s.set('L', { ok: true, written: 2 });
  assertEquals([s.problem('L'), s.problem('other')], [null, 'standings_not_checked']);
});
