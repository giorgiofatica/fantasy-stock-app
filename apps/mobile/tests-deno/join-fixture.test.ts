/**
 * Join a league (3f): the dev-only fixture seam is INERT outside a dev build.
 * The gate is the pure resolveJoinFixture(isDev, raw); the one file that reads
 * `__DEV__` and EXPO_PUBLIC_JOIN_FIXTURE (lib/join/devFixture.ts) does nothing
 * but call it. These tests pin both halves.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { FIXTURE_DEADLINE_MS, FIXTURE_LIST_LATE_MS, fixtureHangs, fixtureListLate, JOIN_FIXTURES, resolveJoinFixture } from '../lib/join/joinFixtureGate.ts';
import devFixtureSource from '../lib/join/devFixture.ts' with { type: 'text' };
import joinScreenSource from '../app/join-league.tsx' with { type: 'text' };

Deno.test('outside dev, EVERY value resolves to null (a release build can never turn a fixture on)', () => {
  for (const f of JOIN_FIXTURES) assertEquals(resolveJoinFixture(false, f), null, f);
  assertEquals(resolveJoinFixture(false, undefined), null);
  assertEquals(resolveJoinFixture(false, ''), null);
  assertEquals(resolveJoinFixture(false, 'garbage'), null);
});

Deno.test('in dev, only a recognised flag value turns a fixture on', () => {
  for (const f of JOIN_FIXTURES) assertEquals(resolveJoinFixture(true, f), f);
  assertEquals(resolveJoinFixture(true, undefined), null);
  assertEquals(resolveJoinFixture(true, ''), null);
  assertEquals(resolveJoinFixture(true, 'garbage'), null);
  assertEquals(resolveJoinFixture(true, 'PREVIEW'), null); // case-sensitive: no near-misses
});

Deno.test('the one reader passes __DEV__ itself, so nothing else can enable the fixture', () => {
  assertEquals(
    /export const JOIN_FIXTURE = resolveJoinFixture\(__DEV__, process\.env\.EXPO_PUBLIC_JOIN_FIXTURE\);/.test(devFixtureSource),
    true,
  );
  // Nobody else reads the env var or fakes the gate.
  assertEquals(joinScreenSource.includes('EXPO_PUBLIC_JOIN_FIXTURE'), false);
  assertEquals(joinScreenSource.includes("from '@/lib/join/devFixture'"), true);
});

Deno.test('the screen takes the fixture path ONLY through JOIN_FIXTURE (null in a release)', () => {
  // Every branch that skips the network or the league refresh is keyed on it.
  const branches = joinScreenSource.match(/if \(JOIN_FIXTURE\b|JOIN_FIXTURE \?|JOIN_FIXTURE === /g) ?? [];
  assertEquals(branches.length >= 4, true);
  // The two real calls are still there for the non-fixture path.
  assertEquals(joinScreenSource.includes("invoke('preview-league'"), true);
  assertEquals(joinScreenSource.includes("invoke('join-league'"), true);
});

// ── Workstream 2's recovered-state fixtures ─────────────────────────────────

Deno.test('hang fixtures: only the FIRST attempt of the named call hangs; the retry answers', () => {
  assert(fixtureHangs('preview_hangs', 'preview', 0));
  assert(!fixtureHangs('preview_hangs', 'preview', 1));
  assert(!fixtureHangs('preview_hangs', 'join', 0));
  assert(fixtureHangs('join_hangs', 'join', 0));
  assert(!fixtureHangs('join_hangs', 'join', 1));
  assert(!fixtureHangs('join_hangs', 'preview', 0));
  for (const f of JOIN_FIXTURES) {
    if (f === 'preview_hangs' || f === 'join_hangs') continue;
    assert(!fixtureHangs(f, 'preview', 0) && !fixtureHangs(f, 'join', 0), f);
  }
});

Deno.test('list_late is the only fixture that holds the league list back', () => {
  for (const f of JOIN_FIXTURES) assertEquals(fixtureListLate(f), f === 'list_late', f);
});

Deno.test('the new fixtures are dev-only like the rest, and their clocks are short enough to capture', () => {
  for (const f of ['preview_hangs', 'join_hangs', 'list_late']) {
    assertEquals(resolveJoinFixture(false, f), null);
    assertEquals(resolveJoinFixture(true, f), f);
  }
  assert(FIXTURE_DEADLINE_MS <= 5000 && FIXTURE_LIST_LATE_MS <= 8000);
});
