/**
 * The judging half of the access checks on small, hand-made rows (no database, so the default `deno test supabase/`
 * runs it): what counts as the league's own words, as a write that got through, and as a change nobody had a right to.
 */
import { assertEquals } from 'jsr:@std/assert';
import { type Actor, altered, changesOf, EDGE, endingOf, leaks, ownerOf, type Row, type Scene, secretsOf, trespass, triers, turnedAway } from './access_rules.ts';

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const [LEAGUE, ELSEWHERE, BOSS, ANN, BOB, RIVAL] = [1, 2, 11, 12, 13, 14].map(id);
const scene = { leagues: [LEAGUE], people: [{ id: BOSS, name: 'boss_1' }, { id: ANN, name: 'ann_2' }, { id: BOB, name: 'bob_3' }] };
const boss: Actor = { kind: 'commissioner', id: BOSS, name: 'boss_1' }, bob: Actor = { kind: 'manager', id: BOB, name: 'bob_3' };
const rival: Actor = { kind: 'outsider', id: RIVAL, name: 'rival' }, nobody: Actor = { kind: 'signed out', id: null, name: 'Nobody' };

Deno.test("a league's own words are its ids, names and codes, and not what it shares with others", () => {
  const all = new Map<string, Row[]>([
    ['leagues', [{ id: LEAGUE, name: 'Closed League', invite_code: 'ABC123', draft_status: 'completed' }, { id: ELSEWHERE, name: 'Elsewhere', invite_code: 'ZZZ999', draft_status: 'completed' }]],
    ['trades', [{ league_id: LEAGUE, user_id: ANN, symbol: 'SAA' }]],
  ]);
  const secrets = secretsOf(all, scene);
  assertEquals(['Closed League', 'ABC123', LEAGUE, ANN, 'ann_2'].map((w) => secrets.has(w)), [true, true, true, true, true]);
  assertEquals(['completed', 'SAA', 'Elsewhere', 'ZZZ999', ELSEWHERE].map((w) => secrets.has(w)), [false, false, false, false, false]);
  assertEquals(leaks({ rows: [{ note: 'ann_2 joined Closed League' }] }, secrets).sort(), ['Closed League', 'ann_2']);
  assertEquals(leaks({ error: `no league ${LEAGUE}` }, secrets, { league_id: LEAGUE }), [], 'what they sent themselves tells them nothing');
  assertEquals(leaks({ found: false }, secrets), []);
});

Deno.test('a write that only a value stopped had already got past the lock', () => {
  assertEquals(endingOf({ rows: 1 }), 'through');
  assertEquals(endingOf({ rows: 0 }), 'refused', 'the row rules hide the row, so nothing is changed and nothing is said');
  assertEquals(endingOf({ rows: 0, error: { code: '42501' } }), 'refused');
  assertEquals(endingOf({ rows: 0, error: { code: 'P0001' } }), 'refused');
  assertEquals(endingOf({ rows: 0, error: { code: '23505', constraint: 'drafts_pkey' } }), 'through');
  assertEquals(endingOf({ rows: 0, error: { code: '23502', column: 'symbol' } }), 'through');
  assertEquals(endingOf({ rows: 0, error: { code: '23514' } }), 'refused', 'a trigger said it, not a constraint');
  assertEquals(endingOf({ rows: 0, error: { code: '22P02' } }), 'not tried');
});

Deno.test('another value is never the same value', () => {
  for (const [type, v] of [['text', 'a'], ['int4', 3], ['numeric', '2.5'], ['bool', true], ['uuid', ANN], ['timestamptz', '2027-01-03T15:00:00Z'], ['jsonb', { a: 1 }], ['_text', [ANN]]] as Array<[string, unknown]>) {
    const other = altered(type, v, BOB, 0);
    assertEquals(other !== undefined && JSON.stringify(other) !== JSON.stringify(v), true, type);
  }
  assertEquals(altered('tsvector', 'x', BOB, 0), undefined, 'an unknown kind is reported, not guessed');
});

Deno.test('whose row it is', () => {
  assertEquals([ownerOf('trades', { user_id: ANN, league_id: LEAGUE }), ownerOf('user_profiles', { id: ANN }), ownerOf('matchups', { league_id: LEAGUE, winner_id: ANN })], [ANN, ANN, null]);
});

Deno.test('a changed row is seen as it was and as it is, and an equal one not at all', () => {
  const was = new Map<string, Row[]>([['t', [{ a: 1 }, { a: 1 }, { a: 2 }]]]);
  assertEquals(changesOf(was, new Map([['t', [{ a: 1 }, { a: 1 }, { a: 2 }]]])), []);
  assertEquals(changesOf(was, new Map([['t', [{ a: 1 }, { a: 1 }, { a: 3 }]]])).map((c) => [c.how, c.row.a]), [['added', 3], ['gone', 2]]);
  assertEquals(changesOf(was, new Map([['t', [{ a: 1 }, { a: 2 }]]])).map((c) => [c.how, c.row.a]), [['gone', 1]], 'one of two equal rows');
});

Deno.test('a change is judged by whose it is and who made it', () => {
  const rules = (who: Actor, table: string, row: Row, how: 'added' | 'gone' = 'added') => trespass(who, [{ table, row, how }], scene).map((t) => t.rule);
  const annsTrade = { league_id: LEAGUE, user_id: ANN, symbol: 'SAA' };
  assertEquals([rules(bob, 'trades', annsTrade), rules(boss, 'trades', annsTrade), rules(rival, 'trades', annsTrade), rules(nobody, 'trades', annsTrade)], [['P1'], ['P1'], ['P1'], ['P1']], 'a trade is its manager\'s, whoever else asks');
  assertEquals(rules(bob, 'trades', { ...annsTrade, user_id: BOB }), [], 'their own');
  assertEquals([rules(bob, 'leagues', { id: LEAGUE }), rules(boss, 'leagues', { id: LEAGUE }), rules(rival, 'leagues', { id: ELSEWHERE })], [['P4'], [], []]);
  assertEquals([rules(bob, 'league_members', { league_id: LEAGUE, user_id: ANN }, 'gone'), rules(boss, 'league_members', { league_id: LEAGUE, user_id: ANN }, 'gone')], [['P1'], []], 'a commissioner runs the league');
  assertEquals([rules(bob, 'rate_limit_counters', { subject: `user:${ANN}` }), rules(bob, 'league_notifications', { league_id: LEAGUE, user_id: ANN })], [[], []], 'a counter, and a message sent');
});

Deno.test('a manager who leaves takes their place in the draft order along, and nothing else', () => {
  const left = { table: 'league_members', row: { league_id: LEAGUE, user_id: BOB }, how: 'gone' as const };
  const moved = { table: 'league_draft_order', row: { league_id: LEAGUE, user_id: ANN, position: 2 }, how: 'added' as const };
  assertEquals(trespass(bob, [left, moved], scene), []);
  assertEquals(trespass(bob, [moved], scene).map((t) => t.rule), ['P4']);
  assertEquals(trespass(bob, [left, moved, { table: 'claims', row: { league_id: LEAGUE, user_id: ANN }, how: 'gone' }], scene).map((t) => t.rule), ['P1']);
});

Deno.test('every edge function has something to be asked', () => {
  const there = [...Deno.readDirSync(new URL('../../functions/', import.meta.url))].filter((e) => e.isDirectory && !/^[_.]/.test(e.name)).map((e) => e.name).sort();
  assertEquals(there, Object.keys(EDGE).sort());
});

Deno.test("the commissioner tries every ask that names another manager, and never their own action", () => {
  const s: Scene = { ...scene, moment: '', league: LEAGUE, signedOut: nobody, outsiders: [rival], manager: bob, victim: { kind: 'manager', id: ANN, name: 'ann_2' }, commissioner: boss };
  const by = (kind: Actor['kind']) => Object.entries(EDGE).flatMap(([fn, asks]) => (typeof asks === 'string' ? [] : asks).filter((a) => triers(a, s, 'SAA').some((w) => w.kind === kind)).map((a) => `${fn}: ${a.label}`));
  const all = by('signed out');
  assertEquals(by('outsider'), all);
  assertEquals(all.filter((a) => !by('manager').includes(a)), ['leave-league: make another manager leave']);
  assertEquals(by('commissioner'), all.filter((a) => /another manager|join with the league's id/.test(a)));
  assertEquals(by('commissioner').length, 12);
});

Deno.test("a commissioner's action is refused for who somebody is, not for when they ask", () => {
  assertEquals([401, 403].map((status) => turnedAway({ status })), [true, true]);
  assertEquals(turnedAway({ status: 200, data: { ok: false, reason: 'not_commissioner' } }), true, 'said in words');
  assertEquals(turnedAway({ error: { code: '42501', message: 'permission denied' } }), true);
  // the same person may come back when the time is right
  assertEquals(turnedAway({ status: 200, data: { ok: false, reason: 'draft_date_not_reached' } }), false);
  assertEquals(turnedAway({ status: 409, data: { ok: false, reason: 'already_started' } }), false);
  assertEquals(turnedAway({ data: [{ status: 'refused', reason: 'season_not_complete' }] }), false);
  assertEquals(turnedAway({ error: { code: 'P0001', message: 'draft_in_progress' } }), false);
  assertEquals(turnedAway({ data: [] }), false);
});
