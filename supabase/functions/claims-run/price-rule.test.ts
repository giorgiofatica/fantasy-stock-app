// Which price rule a pass uses (price-rule.ts), held to the test a live buy uses.
import { assertEquals } from 'jsr:@std/assert';
import { decidePriceRule } from '../_shared/price-state.ts';
import { currentPriceRule, priceRule, readRunSchedule } from './price-rule.ts';

// Tue 2026-12-15: the regular session is 14:30Z to 21:00Z. Under `extended` its window is Mon 9 PM ET to Tue 8 PM ET.
const DAY = '2026-12-15';
const REPLY = { regular_open_at: '2026-12-15T14:30:00+00:00', regular_close_at: '2026-12-15T21:00:00+00:00' };
const INSTANTS = [
  '2026-12-15T02:00:00Z', '2026-12-15T02:00:01Z', '2026-12-15T08:59:59Z', '2026-12-15T09:00:00Z', '2026-12-15T14:29:59.999Z',
  '2026-12-15T14:30:00Z', '2026-12-15T14:32:00Z', '2026-12-15T18:00:00Z', '2026-12-15T20:59:59.999Z', '2026-12-15T21:00:00Z',
  '2026-12-16T00:59:59Z',
];

Deno.test('price rule: equal to decidePriceRule at every instant of the fixture, both schedules', () => {
  const seen = new Set<string>();
  for (const schedule of ['regular', 'extended']) {
    const s = readRunSchedule({ ...REPLY, schedule })!;
    for (const t of INSTANTS) {
      const now = new Date(t);
      const live = decidePriceRule(now, {
        // deno-lint-ignore no-explicit-any
        row: { status: 'open', schedule, trading_day: DAY } as any,
        calendar: [{ date: DAY, openEt: '09:30', closeEt: '16:00' }],
      });
      const mine = currentPriceRule(s, now.getTime());
      assertEquals(mine === 'today' ? 'regular' : 'data', live, `${schedule} ${t}`);
      assertEquals(priceRule('wait', s, now.getTime()), mine);
      assertEquals(priceRule('open', s, now.getTime()), schedule === 'regular' ? 'opening_print' : mine);
      seen.add(`${schedule} ${mine}`);
    }
  }
  assertEquals([...seen].sort(), ['extended night', 'extended today', 'regular today']);
});

Deno.test('a claims_run_day reply without the schedule or the regular session is unreadable: no rule is guessed', () => {
  const good = { ...REPLY, schedule: 'extended' };
  assertEquals(readRunSchedule(good), { schedule: 'extended', regularOpenMs: Date.parse(REPLY.regular_open_at), regularCloseMs: Date.parse(REPLY.regular_close_at) });
  for (const bad of [
    { schedule: undefined }, { schedule: null }, { schedule: '' }, { regular_open_at: null }, { regular_close_at: null }, { regular_open_at: 'soon' },
    { regular_close_at: undefined }, { regular_open_at: REPLY.regular_close_at, regular_close_at: REPLY.regular_open_at },
  ]) assertEquals(readRunSchedule({ ...good, ...bad }), null, JSON.stringify(bad));
});
