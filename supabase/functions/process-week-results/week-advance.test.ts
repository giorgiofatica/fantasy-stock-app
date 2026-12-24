import { assert, assertEquals } from 'jsr:@std/assert';
import {
  advanceAfterBatch,
  type AdvanceDeps,
  advanceCurrentWeek,
  type BatchRow,
  decideMissedWeekAdvance,
  healMissedWeekAdvances,
  isMatchupScored,
  readLeagueWeek,
  readWeekRows,
  weekCompletion,
  type WeekRow,
} from './week-advance.ts';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const scored = (id: string): WeekRow => ({ id, team2_user_id: 'b', team1_gain: 1.5, team2_gain: -0.5 });
const unscored = (id: string): WeekRow => ({ id, team2_user_id: 'b', team1_gain: null, team2_gain: null });
const halfScored = (id: string): WeekRow => ({ id, team2_user_id: 'b', team1_gain: 1.5, team2_gain: null });
const byeScored = (id: string): WeekRow => ({ id, team2_user_id: null, team1_gain: 2, team2_gain: null });
const byeUnscored = (id: string): WeekRow => ({ id, team2_user_id: null, team1_gain: null, team2_gain: null });

// ---------------------------------------------------------------------------
// A hand-rolled supabase-js stand-in (same approach as season-completion.test.ts).
// Every terminal call resolves to { data, error } and never throws, like the
// real client (CLAUDE.md "Success signals" #5).
// ---------------------------------------------------------------------------

type Res = { data: unknown; error: { message?: string } | null };

interface FakeConfig {
  /** leagues .single() re-read, per league id. */
  leagueRow?: (id: string) => Res;
  /** leagues list read (heal pass). */
  leagueList?: () => Res;
  /** matchups of one league-week. */
  weekRows?: (leagueId: string, week: number) => Res;
  /** leagues current_week update. Default: CAS against `state`. */
  update?: (leagueId: string, from: number) => Res;
}

interface Call { table: string; op: string; filters: Record<string, unknown>; payload?: unknown; columns?: string }

/**
 * Like PostgREST, return ONLY the selected columns. Without this a fixture row
 * carries every key whatever the query asked for, so a column dropped from a
 * select string (e.g. is_playoff, which the playoff rule keys on) would go
 * unnoticed: in prod the key would simply be absent and the guard blind.
 */
function project(res: Res, columns: string | undefined): Res {
  if (res.error || columns === undefined || columns.trim() === '*' || res.data == null) return res;
  const keep = columns.split(',').map((c) => c.trim()).filter(Boolean);
  const pick = (row: unknown) =>
    row && typeof row === 'object'
      ? Object.fromEntries(keep.filter((k) => k in row).map((k) => [k, (row as Record<string, unknown>)[k]]))
      : row;
  return { ...res, data: Array.isArray(res.data) ? res.data.map(pick) : pick(res.data) };
}

function fakeSupabase(cfg: FakeConfig, state: Record<string, number> = {}) {
  const calls: Call[] = [];
  const updates = () => calls.filter((c) => c.op === 'update');
  return {
    calls,
    updates,
    state,
    from(table: string) {
      const call: Call = { table, op: 'select', filters: {} };
      calls.push(call);
      const resolveNow = (): Res => {
        if (table === 'leagues' && call.op === 'update') {
          const id = call.filters['id'] as string;
          const from = call.filters['current_week'] as number;
          if (cfg.update) return cfg.update(id, from);
          if (state[id] === from) {
            state[id] = from + 1;
            return { data: [{ id }], error: null };
          }
          return { data: [], error: null };
        }
        if (table === 'leagues' && call.op === 'single') {
          return cfg.leagueRow ? cfg.leagueRow(call.filters['id'] as string) : { data: null, error: { message: 'no fixture' } };
        }
        if (table === 'leagues') return cfg.leagueList ? cfg.leagueList() : { data: [], error: null };
        if (table === 'matchups') {
          return cfg.weekRows
            ? cfg.weekRows(call.filters['league_id'] as string, call.filters['week_number'] as number)
            : { data: [], error: null };
        }
        return { data: null, error: { message: `unexpected table ${table}` } };
      };
      // deno-lint-ignore no-explicit-any
      const b: any = {
        select(cols?: string) { call.columns = cols; return b; },
        eq(col: string, v: unknown) { call.filters[col] = v; return b; },
        in(col: string, v: unknown) { call.filters[`${col}:in`] = v; return b; },
        not(col: string, op: string, v: unknown) { call.filters[`${col}:not.${op}`] = v; return b; },
        update(payload: unknown) { call.op = 'update'; call.payload = payload; return b; },
        single() { call.op = 'single'; return Promise.resolve(project(resolveNow(), call.columns)); },
        then(res: (v: Res) => unknown, rej?: (e: unknown) => unknown) {
          return Promise.resolve(project(resolveNow(), call.columns)).then(res, rej);
        },
      };
      return b;
    },
  };
}

function deps(over: Partial<AdvanceDeps> = {}) {
  const log: string[] = [];
  const d: AdvanceDeps = {
    transitionAfterRegularSeason: (_s, id) => { log.push(`transition:${id}`); return Promise.resolve({ ok: true }); },
    completeLeagueSeason: (_s, id, champ) => { log.push(`complete:${id}:${champ}`); return Promise.resolve({ ok: true }); },
    ...over,
  };
  return { d, log };
}

const regularBatch: BatchRow[] = [{ id: 'm1', is_playoff: false, team1_user_id: 'a', team2_user_id: 'b' }];

function args(over: Partial<Parameters<typeof advanceAfterBatch>[1]> = {}) {
  return {
    leagueId: 'L',
    weekNumber: 3,
    numWeeks: 10,
    playoffTeams: 4,
    batch: regularBatch,
    winnerOf: () => 'a',
    playoffWeeksFor: (p: number | null) => (p === 4 ? 2 : null),
    standingsProblem: null,
    ...over,
  };
}

const leagueAt = (week: number | null, status = 'active') => (): Res => ({
  data: { current_week: week, season_status: status }, error: null,
});

/** Silence the function's own console output inside a test. */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const { log, error } = console;
  console.log = () => {};
  console.error = () => {};
  try { return await fn(); } finally { console.log = log; console.error = error; }
}

// ---------------------------------------------------------------------------
// isMatchupScored / weekCompletion — the both-halves predicate
// ---------------------------------------------------------------------------

Deno.test('isMatchupScored: both halves written -> scored', () => {
  assert(isMatchupScored(scored('x')));
});

Deno.test('isMatchupScored: team1 written, team2 NOT, real opponent -> NOT scored (the partial state)', () => {
  assertEquals(isMatchupScored(halfScored('x')), false);
});

Deno.test('isMatchupScored: a scored bye (team2 NULL, team2_gain NULL by design) -> scored', () => {
  assert(isMatchupScored(byeScored('x')));
});

Deno.test('isMatchupScored: nothing written -> not scored, bye or not', () => {
  assertEquals(isMatchupScored(unscored('x')), false);
  assertEquals(isMatchupScored(byeUnscored('x')), false);
});

Deno.test('weekCompletion: a half-written non-bye matchup keeps the week open, and is named', () => {
  const c = weekCompletion([scored('a'), halfScored('h'), byeScored('bye')]);
  assertEquals(c, { complete: false, total: 3, unscored: 1, halfScored: ['h'], playoffWithoutOpponent: [] });
});

Deno.test('weekCompletion: a scored bye does not keep the week open', () => {
  assertEquals(weekCompletion([scored('a'), byeScored('bye')]).complete, true);
});

Deno.test('weekCompletion: a week with no rows is NOT complete (absence is not evidence)', () => {
  assertEquals(weekCompletion([]).complete, false);
});

// ---------------------------------------------------------------------------
// Playoff rows: a NULL team2 is a placeholder, never a bye
// (bye = team2_user_id IS NULL AND NOT is_playoff, playoff-progression.ts)
// ---------------------------------------------------------------------------

const po = (row: WeekRow, round = 1): WeekRow => ({ ...row, is_playoff: true, playoff_round_number: round });
/** Round-2 row: the bye seed waiting for its feeder's winner (no gain). */
const placeholder = (id: string): WeekRow => po({ id, team1_user_id: 'seed1', team2_user_id: null, team1_gain: null, team2_gain: null }, 2);
/** Pre-DEFECT 4 walkover shape: a result with no opponent. isByeWeek is false on a
 * playoff row, so the old scorer wrote team2_gain too; both variants are covered. */
const legacyWalkover = (id: string, team2Gain: number | null): WeekRow =>
  po({ id, team1_user_id: 'seed1', team2_user_id: null, team1_gain: 3, team2_gain: team2Gain }, 2);

Deno.test('isMatchupScored: a playoff row with no opponent is NEVER scored, gain or not', () => {
  assertEquals(isMatchupScored(placeholder('p')), false);
  assertEquals(isMatchupScored(legacyWalkover('w', 0)), false);
  assertEquals(isMatchupScored(legacyWalkover('w', null)), false);
});

Deno.test('isMatchupScored: a playoff row with both teams and both gains is scored', () => {
  assert(isMatchupScored(po(scored('s'))));
  assertEquals(isMatchupScored(po(halfScored('h'))), false);
});

Deno.test('weekCompletion: a playoff placeholder with no opponent and no gain holds the week open', () => {
  const c = weekCompletion([po(scored('s'), 2), placeholder('p')]);
  assertEquals(c.complete, false);
  assertEquals(c.playoffWithoutOpponent, []); // waiting, not refused
});

Deno.test('weekCompletion: a legacy playoff result with no opponent holds the week open and is named', () => {
  const c = weekCompletion([po(scored('s'), 2), legacyWalkover('w', 0)]);
  assertEquals(c.complete, false);
  assertEquals(c.playoffWithoutOpponent, ['w']);
});

Deno.test('decideMissedWeekAdvance: a legacy playoff walkover is REFUSED by name, a placeholder waits', () => {
  const ctx = { seasonStatus: 'playoffs', currentWeek: 12, numWeeks: 10, playoffWeeks: 3 };
  assertEquals(decideMissedWeekAdvance(ctx, [po(scored('s'), 2), legacyWalkover('w', 0)]), {
    kind: 'refuse', reason: 'week_playoff_result_without_opponent: week 12 matchups w',
  });
  assertEquals(decideMissedWeekAdvance(ctx, [po(scored('s'), 2), placeholder('p')]), { kind: 'wait' });
  // No legitimately scored no-opponent playoff row exists (isScoreableNow never
  // selects one): a fully played round still advances.
  assertEquals(decideMissedWeekAdvance(ctx, [po(scored('a'), 2), po(scored('b'), 2)]), { kind: 'advance' });
});

Deno.test('advanceAfterBatch: a playoff week holding a legacy walkover or a placeholder does not advance', async () => {
  for (const extra of [legacyWalkover('w', 0), placeholder('p')]) {
    const sb = fakeSupabase({
      leagueRow: leagueAt(11, 'playoffs'),
      weekRows: () => ({ data: [po(scored('s1')), extra], error: null }),
    }, { L: 11 });
    const { d } = deps();
    const batch: BatchRow[] = [{ id: 's1', is_playoff: true, playoff_round_number: 1, team1_user_id: 'a', team2_user_id: 'b' }];
    await quiet(() => advanceAfterBatch(sb, args({ weekNumber: 11, batch }), d));
    assertEquals(sb.updates(), [], `advanced past ${extra.id}`);
    assertEquals(sb.state.L, 11);
  }
});

Deno.test('healMissedWeekAdvances: a regular bye still never blocks; a playoff placeholder does', async () => {
  const sb = fakeSupabase({
    leagueList: () => ({
      data: [
        { id: 'R', season_status: 'active', current_week: 3, num_weeks: 10, playoff_teams: 4 },
        { id: 'P', season_status: 'playoffs', current_week: 11, num_weeks: 10, playoff_teams: 8 },
      ],
      error: null,
    }),
    weekRows: (l, w) => ({
      data: l === 'R'
        ? (w === 3 ? [scored('m'), byeScored('bye')] : [unscored('n')])
        : [po(scored('q1')), placeholder('p')],
      error: null,
    }),
  }, { R: 3, P: 11 });
  const refusals = await quiet(() => healMissedWeekAdvances(sb, null, () => 3));
  assertEquals(refusals, []);
  assertEquals(sb.state, { R: 4, P: 11 });
});

// ---------------------------------------------------------------------------
// DB helpers — every { error } is checked
// ---------------------------------------------------------------------------

Deno.test('readLeagueWeek: a failed read is a refusal, never current_week = 1', async () => {
  const sb = fakeSupabase({ leagueRow: () => ({ data: null, error: { message: 'boom' } }) });
  assertEquals(await readLeagueWeek(sb, 'L'), { ok: false, reason: 'week_advance_league_read_failed: boom' });
});

Deno.test('readLeagueWeek: a NULL current_week is a refusal, never a default week', async () => {
  const sb = fakeSupabase({ leagueRow: leagueAt(null) });
  assertEquals((await readLeagueWeek(sb, 'L')).ok, false);
});

Deno.test('readWeekRows: a failed read is a refusal, never "none remaining"', async () => {
  const sb = fakeSupabase({ weekRows: () => ({ data: null, error: { message: 'timeout' } }) });
  assertEquals(await readWeekRows(sb, 'L', 3), { ok: false, reason: 'week_advance_matchups_read_failed: timeout' });
});

Deno.test('readWeekRows: selects every column the scored-predicate and the heal key on', async () => {
  const sb = fakeSupabase({ weekRows: () => ({ data: [], error: null }) });
  await readWeekRows(sb, 'L', 3);
  const cols = (sb.calls[0].columns ?? '').split(',').map((c) => c.trim());
  for (const c of ['id', 'is_playoff', 'playoff_round_number', 'team1_gain', 'team2_user_id', 'team2_gain']) {
    assert(cols.includes(c), `readWeekRows does not select ${c}: ${sb.calls[0].columns}`);
  }
});

Deno.test('readWeekRows: a playoff walkover is still seen as a playoff row through the real select (no blind guard)', async () => {
  // The fake returns only selected columns; were is_playoff dropped from the
  // select, this row would come back without it and read as a regular bye.
  const sb = fakeSupabase({
    weekRows: () => ({
      data: [{ id: 'w', is_playoff: true, playoff_round_number: 2, team1_user_id: 's', team2_user_id: null, team1_gain: 3, team2_gain: 0 }],
      error: null,
    }),
  });
  const read = await readWeekRows(sb, 'L', 12);
  assert(read.ok);
  if (read.ok) {
    assertEquals(weekCompletion(read.rows).complete, false);
    assertEquals(weekCompletion(read.rows).playoffWithoutOpponent, ['w']);
  }
});

Deno.test('advanceCurrentWeek: compare-and-set on the week read; a write error is a refusal', async () => {
  const ok = fakeSupabase({}, { L: 3 });
  assertEquals(await advanceCurrentWeek(ok, 'L', 3), { ok: true, advanced: true });
  assertEquals(ok.updates()[0].filters, { id: 'L', current_week: 3 });
  assertEquals(ok.updates()[0].payload, { current_week: 4 });

  const moved = fakeSupabase({}, { L: 4 });
  assertEquals(await advanceCurrentWeek(moved, 'L', 3), { ok: true, advanced: false });

  const bad = fakeSupabase({ update: () => ({ data: null, error: { message: 'denied' } }) });
  assertEquals(await advanceCurrentWeek(bad, 'L', 3), { ok: false, reason: 'week_advance_write_failed: denied' });
});

// ---------------------------------------------------------------------------
// advanceAfterBatch — the in-loop path the handler runs after scoring a batch
// ---------------------------------------------------------------------------

Deno.test('advanceAfterBatch: a FAILED remaining-matchups read does not advance and is reported (not a clean success)', async () => {
  const sb = fakeSupabase({
    leagueRow: leagueAt(3),
    weekRows: () => ({ data: null, error: { message: 'statement timeout' } }),
  }, { L: 3 });
  const { d, log } = deps();
  const refusals = await quiet(() => advanceAfterBatch(sb, args(), d));
  assertEquals(refusals, [{ league_id: 'L', week_number: 3, reason: 'week_advance_matchups_read_failed: statement timeout' }]);
  assertEquals(sb.updates(), []);
  assertEquals(sb.state.L, 3);
  assertEquals(log, []);
});

Deno.test('advanceAfterBatch: a failed read in a playoff FINAL week does not complete the season', async () => {
  const sb = fakeSupabase({
    leagueRow: leagueAt(12, 'playoffs'),
    weekRows: () => ({ data: null, error: { message: 'boom' } }),
  }, { L: 12 });
  const { d, log } = deps();
  const refusals = await quiet(() => advanceAfterBatch(sb, args({
    weekNumber: 12,
    batch: [{ id: 'final', is_playoff: true, playoff_round_number: 2, team1_user_id: 'a', team2_user_id: 'b' }],
  }), d));
  assertEquals(refusals.length, 1);
  assertEquals(log, []);
  assertEquals(sb.updates(), []);
});

Deno.test('advanceAfterBatch: a FAILED league read does not advance (and never assumes week 1)', async () => {
  const sb = fakeSupabase({
    leagueRow: () => ({ data: null, error: { message: 'conn reset' } }),
    weekRows: () => ({ data: [scored('m1')], error: null }),
  }, { L: 1 });
  const { d } = deps();
  const refusals = await quiet(() => advanceAfterBatch(sb, args({ weekNumber: 1 }), d));
  assertEquals(refusals, [{ league_id: 'L', week_number: 1, reason: 'week_advance_league_read_failed: conn reset' }]);
  assertEquals(sb.updates(), []);
  assertEquals(sb.calls.filter((c) => c.table === 'matchups'), []);
});

Deno.test('advanceAfterBatch: a half-written non-bye matchup keeps the week open (no advance)', async () => {
  const sb = fakeSupabase({
    leagueRow: leagueAt(3),
    weekRows: () => ({ data: [scored('m1'), halfScored('m2')], error: null }),
  }, { L: 3 });
  const { d } = deps();
  const refusals = await quiet(() => advanceAfterBatch(sb, args(), d));
  assertEquals(refusals, []);
  assertEquals(sb.updates(), []);
  assertEquals(sb.state.L, 3);
});

Deno.test('advanceAfterBatch: a scored bye (team2 NULL) does not keep the week open', async () => {
  const sb = fakeSupabase({
    leagueRow: leagueAt(3),
    weekRows: () => ({ data: [scored('m1'), byeScored('bye')], error: null }),
  }, { L: 3 });
  const { d } = deps();
  const refusals = await quiet(() => advanceAfterBatch(sb, args(), d));
  assertEquals(refusals, []);
  assertEquals(sb.state.L, 4);
});

Deno.test('advanceAfterBatch: the normal all-scored mid-season week advances by exactly one', async () => {
  const sb = fakeSupabase({
    leagueRow: leagueAt(3),
    weekRows: () => ({ data: [scored('m1'), scored('m2')], error: null }),
  }, { L: 3 });
  const { d, log } = deps();
  const refusals = await quiet(() => advanceAfterBatch(sb, args(), d));
  assertEquals(refusals, []);
  assertEquals(sb.state.L, 4);
  assertEquals(sb.updates().length, 1);
  assertEquals(log, []);
});

Deno.test('advanceAfterBatch: a failed advance WRITE is reported, never logged as advanced', async () => {
  const sb = fakeSupabase({
    leagueRow: leagueAt(3),
    weekRows: () => ({ data: [scored('m1')], error: null }),
    update: () => ({ data: null, error: { message: 'rls' } }),
  });
  const { d } = deps();
  const refusals = await quiet(() => advanceAfterBatch(sb, args(), d));
  assertEquals(refusals, [{ league_id: 'L', week_number: 3, reason: 'week_advance_write_failed: rls' }]);
});

Deno.test('advanceAfterBatch: an unscored game keeps the week open (no advance, no refusal)', async () => {
  const sb = fakeSupabase({
    leagueRow: leagueAt(3),
    weekRows: () => ({ data: [scored('m1'), unscored('m2')], error: null }),
  }, { L: 3 });
  const { d } = deps();
  assertEquals(await quiet(() => advanceAfterBatch(sb, args(), d)), []);
  assertEquals(sb.state.L, 3);
});

Deno.test('advanceAfterBatch: batch is not the current week -> nothing (a stale earlier week never advances)', async () => {
  const sb = fakeSupabase({ leagueRow: leagueAt(4), weekRows: () => ({ data: [scored('m1')], error: null }) }, { L: 4 });
  const { d } = deps();
  assertEquals(await quiet(() => advanceAfterBatch(sb, args({ weekNumber: 3 }), d)), []);
  assertEquals(sb.updates(), []);
});

Deno.test('advanceAfterBatch: last regular week calls the transition, never advances directly', async () => {
  const sb = fakeSupabase({ leagueRow: leagueAt(10), weekRows: () => ({ data: [scored('m1')], error: null }) }, { L: 10 });
  const { d, log } = deps();
  assertEquals(await quiet(() => advanceAfterBatch(sb, args({ weekNumber: 10 }), d)), []);
  assertEquals(log, ['transition:L']);
  assertEquals(sb.updates(), []);
});

Deno.test('advanceAfterBatch: scored final completes the season with this run\'s winner; a failed completion is reported', async () => {
  const final: BatchRow = { id: 'final', is_playoff: true, playoff_round_number: 2, team1_user_id: 'a', team2_user_id: 'b' };
  const sb = fakeSupabase({ leagueRow: leagueAt(12, 'playoffs'), weekRows: () => ({ data: [scored('final')], error: null }) }, { L: 12 });
  const ok = deps();
  assertEquals(await quiet(() => advanceAfterBatch(sb, args({ weekNumber: 12, batch: [final], winnerOf: () => 'b' }), ok.d)), []);
  assertEquals(ok.log, ['complete:L:b']);
  assertEquals(sb.updates(), []);

  const bad = deps({ completeLeagueSeason: () => Promise.resolve({ ok: false, reason: 'complete_league_season_failed: x' }) });
  const refusals = await quiet(() => advanceAfterBatch(sb, args({ weekNumber: 12, batch: [final] }), bad.d));
  assertEquals(refusals, [{ league_id: 'L', week_number: 12, reason: 'complete_league_season_failed: x' }]);
});

Deno.test('advanceAfterBatch: standings that are behind stop the playoffs starting and the season finishing, never a mid-season advance', async () => {
  const standingsProblem = 'standings_write_failed: x';
  const lastWeek = fakeSupabase({ leagueRow: leagueAt(10), weekRows: () => ({ data: [scored('m1')], error: null }) }, { L: 10 });
  const a = deps();
  assertEquals(await quiet(() => advanceAfterBatch(lastWeek, args({ weekNumber: 10, standingsProblem }), a.d)),
    [{ league_id: 'L', week_number: 10, reason: 'playoffs_not_started_standings_behind: standings_write_failed: x' }]);
  const final: BatchRow = { id: 'final', is_playoff: true, playoff_round_number: 2, team1_user_id: 'a', team2_user_id: 'b' };
  const finals = fakeSupabase({ leagueRow: leagueAt(12, 'playoffs'), weekRows: () => ({ data: [scored('final')], error: null }) }, { L: 12 });
  assertEquals(await quiet(() => advanceAfterBatch(finals, args({ weekNumber: 12, batch: [final], standingsProblem }), a.d)),
    [{ league_id: 'L', week_number: 12, reason: 'season_not_completed_standings_behind: standings_write_failed: x' }]);
  assertEquals([a.log, lastWeek.updates(), finals.updates()], [[], [], []]);
  const mid = fakeSupabase({ leagueRow: leagueAt(3), weekRows: () => ({ data: [scored('m1')], error: null }) }, { L: 3 });
  assertEquals(await quiet(() => advanceAfterBatch(mid, args({ standingsProblem }), a.d)), []);
  assertEquals(mid.state.L, 4);
});

Deno.test('advanceAfterBatch: a scored final with no winner is reported, never completed or silently skipped', async () => {
  const final: BatchRow = { id: 'final', is_playoff: true, playoff_round_number: 2, team1_user_id: 'a', team2_user_id: 'b' };
  const sb = fakeSupabase({ leagueRow: leagueAt(12, 'playoffs'), weekRows: () => ({ data: [scored('final')], error: null }) }, { L: 12 });
  const { d, log } = deps();
  const refusals = await quiet(() => advanceAfterBatch(sb, args({ weekNumber: 12, batch: [final], winnerOf: () => undefined }), d));
  assertEquals(refusals, [{ league_id: 'L', week_number: 12, reason: 'finals_no_winner: matchup final' }]);
  assertEquals(log, []);
  assertEquals(sb.updates(), []);
});

Deno.test('advanceAfterBatch: a non-final playoff round advances', async () => {
  const sb = fakeSupabase({ leagueRow: leagueAt(11, 'playoffs'), weekRows: () => ({ data: [scored('s1'), scored('s2')], error: null }) }, { L: 11 });
  const { d } = deps();
  const batch: BatchRow[] = [{ id: 's1', is_playoff: true, playoff_round_number: 1, team1_user_id: 'a', team2_user_id: 'b' }];
  assertEquals(await quiet(() => advanceAfterBatch(sb, args({ weekNumber: 11, batch }), d)), []);
  assertEquals(sb.state.L, 12);
});

// ---------------------------------------------------------------------------
// decideMissedWeekAdvance / healMissedWeekAdvances — the refusal is recoverable
// ---------------------------------------------------------------------------

const active = (currentWeek: number) => ({ seasonStatus: 'active', currentWeek, numWeeks: 10, playoffWeeks: 2 });

Deno.test('decideMissedWeekAdvance: branch table', () => {
  assertEquals(decideMissedWeekAdvance(active(3), [scored('a')]), { kind: 'advance' });
  assertEquals(decideMissedWeekAdvance(active(3), [scored('a'), byeScored('b')]), { kind: 'advance' });
  assertEquals(decideMissedWeekAdvance(active(3), [scored('a'), unscored('u')]), { kind: 'wait' });
  assertEquals(decideMissedWeekAdvance(active(3), []), { kind: 'wait' });
  assertEquals(decideMissedWeekAdvance(active(10), [scored('a')]), { kind: 'owned_elsewhere' });
  assertEquals(decideMissedWeekAdvance(active(3), [halfScored('h')]).kind, 'refuse');
  const po = { seasonStatus: 'playoffs', currentWeek: 11, numWeeks: 10, playoffWeeks: 2 };
  assertEquals(decideMissedWeekAdvance(po, [{ ...scored('s'), is_playoff: true, playoff_round_number: 1 }]), { kind: 'advance' });
  assertEquals(decideMissedWeekAdvance(po, [{ ...scored('f'), is_playoff: true, playoff_round_number: 2 }]), { kind: 'owned_elsewhere' });
  assertEquals(decideMissedWeekAdvance({ ...po, playoffWeeks: null }, [{ ...scored('s'), is_playoff: true, playoff_round_number: 1 }]), { kind: 'owned_elsewhere' });
});

Deno.test('healMissedWeekAdvances: a league stranded behind scored weeks catches up, then stops at the first open week', async () => {
  const sb = fakeSupabase({
    leagueList: () => ({ data: [{ id: 'L', season_status: 'active', current_week: 3, num_weeks: 10, playoff_teams: 4 }], error: null }),
    weekRows: (_l, w) => ({ data: w <= 4 ? [scored(`m${w}`)] : [unscored(`m${w}`)], error: null }),
  }, { L: 3 });
  const refusals = await quiet(() => healMissedWeekAdvances(sb, null, () => 2));
  assertEquals(refusals, []);
  assertEquals(sb.state.L, 5);
});

Deno.test('healMissedWeekAdvances: a failed week read is a refusal and writes nothing', async () => {
  const sb = fakeSupabase({
    leagueList: () => ({ data: [{ id: 'L', season_status: 'active', current_week: 3, num_weeks: 10, playoff_teams: 4 }], error: null }),
    weekRows: () => ({ data: null, error: { message: 'boom' } }),
  }, { L: 3 });
  const refusals = await quiet(() => healMissedWeekAdvances(sb, null, () => 2));
  assertEquals(refusals, [{ league_id: 'L', week_number: 3, reason: 'week_advance_matchups_read_failed: boom' }]);
  assertEquals(sb.updates(), []);
});

Deno.test('healMissedWeekAdvances: a failed leagues read is a refusal (the run is never clean)', async () => {
  const sb = fakeSupabase({ leagueList: () => ({ data: null, error: { message: 'down' } }) });
  const refusals = await quiet(() => healMissedWeekAdvances(sb, null, () => 2));
  assertEquals(refusals, [{ reason: 'week_advance_heal_leagues_read_failed: down' }]);
});

Deno.test('healMissedWeekAdvances: a half-written week is refused and named, never advanced', async () => {
  const sb = fakeSupabase({
    leagueList: () => ({ data: [{ id: 'L', season_status: 'active', current_week: 3, num_weeks: 10, playoff_teams: 4 }], error: null }),
    weekRows: () => ({ data: [scored('m1'), halfScored('m2')], error: null }),
  }, { L: 3 });
  const refusals = await quiet(() => healMissedWeekAdvances(sb, null, () => 2));
  assertEquals(refusals, [{ league_id: 'L', week_number: 3, reason: 'week_half_scored: week 3 matchups m2' }]);
  assertEquals(sb.updates(), []);
});

Deno.test('healMissedWeekAdvances: leaves the last regular week and the final to their own heals', async () => {
  const sb = fakeSupabase({
    leagueList: () => ({
      data: [
        { id: 'R', season_status: 'active', current_week: 10, num_weeks: 10, playoff_teams: 4 },
        { id: 'F', season_status: 'playoffs', current_week: 12, num_weeks: 10, playoff_teams: 4 },
      ],
      error: null,
    }),
    weekRows: (l) => ({
      data: l === 'R' ? [scored('m')] : [{ ...scored('f'), is_playoff: true, playoff_round_number: 2 }],
      error: null,
    }),
  }, { R: 10, F: 12 });
  const refusals = await quiet(() => healMissedWeekAdvances(sb, null, () => 2));
  assertEquals(refusals, []);
  assertEquals(sb.updates(), []);
});

Deno.test('healMissedWeekAdvances: scopes the leagues read to live matchup leagues (and the filter, when given)', async () => {
  const sb = fakeSupabase({ leagueList: () => ({ data: [], error: null }) });
  await quiet(() => healMissedWeekAdvances(sb, 'L1', () => 2));
  assertEquals(sb.calls[0].filters, {
    league_type: 'matchup',
    'season_status:in': ['active', 'playoffs'],
    'current_week:not.is': null,
    id: 'L1',
  });
});
