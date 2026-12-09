/**
 * PARITY: _shared/local-time.ts (the server's copy, used to word a push in the RECIPIENT's zone) against
 * apps/mobile/lib/time/localTime.ts (what the phone prints). Plan docs/plans/2026-11-10-local-time-zone.md: "the same label
 * table as mobile, parity-tested". A push that says "4:00 PM PT" and a screen that says "4:00 PM PT" must come from the same
 * rule, so this test imports BOTH and fails when their tables or any output differ.
 *
 * It also pins pushZone (what a stored value becomes): null, '', a number or a name the runtime does not know all read as ET.
 *
 * Run: deno test --frozen --allow-read --allow-env supabase/functions/_shared/local-time.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import * as server from './local-time.ts';
import * as mobile from '../../../apps/mobile/lib/time/localTime.ts';

// Both US changeover weeks (2026: Mar 8 spring forward, Nov 1 fall back) on either side, the UK's changeovers, a winter and a
// summer day, and midnight and noon edges, so a label that depends on the instant (London GMT / GMT+1) is exercised.
const INSTANTS = [
  '2026-01-15T14:30:00Z', '2026-03-08T06:59:00Z', '2026-03-08T07:00:00Z', '2026-03-08T07:30:00Z', '2026-03-29T00:59:00Z',
  '2026-03-29T01:00:00Z', '2026-07-01T04:00:00Z', '2026-10-10T23:00:00Z', '2026-10-25T00:59:00Z', '2026-10-25T01:00:00Z',
  '2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', '2026-12-01T00:30:00Z', '2027-01-24T00:00:00Z', '2026-06-15T12:00:00Z',
];
const ZONES = [
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage',
  'Pacific/Honolulu', 'America/Adak', 'America/Indiana/Indianapolis', 'US/Pacific', 'EST5EDT',
  'Europe/London', 'Europe/Paris', 'Asia/Kolkata', 'Asia/Kathmandu', 'Asia/Tokyo', 'Australia/Adelaide', 'America/St_Johns',
  'America/Sao_Paulo', 'UTC',
  // not zones the runtime knows: both sides must fall back to the market's zone alike
  'Mars/Olympus', '', 'not a zone',
];

Deno.test('the US label tables are identical (ET, CT, MT, PT, AKT, HT; Arizona, Indiana and the old US/* names included)', () => {
  assertEquals(server.US_ZONE_LABELS, mobile.US_ZONE_LABELS);
  assertEquals(new Set(Object.values(server.US_ZONE_LABELS)), new Set(['ET', 'CT', 'MT', 'PT', 'AKT', 'HT']));
});

Deno.test('the market zone and the zone checks agree', () => {
  assertEquals(server.MARKET_ZONE, mobile.MARKET_ZONE);
  for (const z of ZONES) {
    assertEquals(server.isKnownZone(z), mobile.isKnownZone(z), JSON.stringify(z));
    assertEquals(server.displayZone(z), mobile.displayZone(z), JSON.stringify(z));
  }
});

Deno.test('every output agrees over every zone and instant: label, time (with and without weekday), date, when, offset', () => {
  let n = 0;
  for (const z of ZONES) {
    for (const i of INSTANTS) {
      const at = z + ' ' + i;
      assertEquals(server.zoneLabel(z, i), mobile.zoneLabel(z, i), 'zoneLabel ' + at);
      assertEquals(server.formatLocalTime(i, z), mobile.formatLocalTime(i, z), 'time ' + at);
      assertEquals(server.formatLocalTime(i, z, { weekday: true }), mobile.formatLocalTime(i, z, { weekday: true }), 'weekday time ' + at);
      assertEquals(server.formatLocalDate(i, z), mobile.formatLocalDate(i, z), 'date ' + at);
      assertEquals(server.formatLocalWhen(i, z), mobile.formatLocalWhen(i, z), 'when ' + at);
      assertEquals(server.zoneOffsetMinutes(z, i), mobile.zoneOffsetMinutes(z, i), 'offset ' + at);
      n++;
    }
  }
  assert(n >= 300);
});

Deno.test("the server's own spot checks: the pushes the plan promises", () => {
  const T = '2026-10-10T23:00:00Z'; // Sat 7:00 PM EDT
  assertEquals(server.formatLocalTime(T, 'America/Los_Angeles'), '4:00 PM PT');
  assertEquals(server.formatLocalTime(T, 'America/New_York'), '7:00 PM ET');
  assertEquals(server.formatLocalTime(T, 'Asia/Kolkata'), '4:30 AM GMT+5:30');
  assertEquals(server.formatLocalTime('2026-01-15T14:30:00Z', 'Europe/London'), '2:30 PM GMT');
  assertEquals(server.formatLocalTime('2026-07-01T04:00:00Z', 'Europe/London'), '5:00 AM GMT+1');
  assertEquals(server.formatLocalTime(T, 'America/Phoenix'), '4:00 PM MT'); // Arizona: MT, no daylight saving
  assertEquals(server.formatLocalTime(T, 'Pacific/Honolulu'), '1:00 PM HT');
});

Deno.test('pushZone: a stored value becomes a zone the formatter can use; anything else is ET', () => {
  assertEquals(server.pushZone('America/Los_Angeles'), 'America/Los_Angeles');
  assertEquals(server.pushZone('Asia/Kolkata'), 'Asia/Kolkata');
  for (const stored of [null, undefined, '', 'Mars/Olympus', 'not a zone', 7, {}, [], 'America/Los_Angeles; drop table push_tokens']) {
    assertEquals(server.pushZone(stored), 'America/New_York', JSON.stringify(stored));
  }
  // and the label that results for a push with no usable zone is ET
  assertEquals(server.formatLocalTime('2026-10-10T23:00:00Z', server.pushZone(null)), '7:00 PM ET');
});

Deno.test('plain ASCII spaces only: no narrow no-break space before AM/PM, whatever ICU gives', () => {
  for (const z of ZONES) {
    for (const i of INSTANTS) {
      const s = server.formatLocalWhen(i, z) ?? '';
      assertEquals(/[  ]/.test(s), false, z + ' ' + i);
    }
  }
});
