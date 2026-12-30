/**
 * The checker (not a test), stage 2: the scoring and season rules of docs/testing/RUBRIC.md, W2, W3, W5 to
 * W10, S1 and S3 to S5, worded as the rubric words them.
 *
 * The winner, the table, the order and the seeds are each worked out again here from the written rules, never
 * by calling the app's own code. The one exception is S3's other side: the finished season's order is made on
 * the phone, so the phone's own code is run on what the server answers, and its result is what is checked.
 *
 * A picture of every league is kept after EVERY scoring run (`Shot`), so a table that was wrong in week 3 and
 * right again by the end is still a finding.
 */
import type { World } from './world.ts';
import { EDGE_READ } from './added_hours.ts';
import { readJobLeagues, type Unsaved, unsavedCloses } from './job_checks.ts';
import { type Event, events, type Lot, type Rubric, weekLots } from './rubric_checks.ts';

const H = 3_600_000;
/** A week is scored within a day or two of its close (a Friday holiday included), or else not before the next week's scoring. */
const WEEK_LATE = 4 * 24 * H;

export interface Game {
  id: string; week: number; playoff: boolean; round: number | null; pos: number | null;
  t1: string | null; t2: string | null; s1: number | null; s2: number | null;
  /** Stored gains (cents), percents, winner, tie and reason; gains are null until scored. */
  g1: number | null; g2: number | null; p1: number | null; p2: number | null;
  winner: string | null; tie: boolean; reason: string | null; start: number; end: number;
}
export interface TableRow { user: string; wins: number; losses: number; ties: number; gain: number }
/** One league as it stood just after a scoring run. */
export interface Shot { at: number; status: string; games: Game[]; table: TableRow[]; order: string[]; /** An injected fault kept this run from working out or saving the standings. */ blocked?: boolean }
export interface Call { at: number; user: string; ok: boolean }
export interface SeasonBook {
  league: string; playoffTeams: number; /** Every draft date the league has had, and when it was set. */ draftDates: Array<{ at: number; date: number | null }>; finishedAt: number | null; boss: string;
  /** Everyone in the league: when they joined, and whether they have left (they hid the league). */
  members: Array<{ user: string; joined: number; left: boolean }>;
  shots: Shot[];
  /** When each game's first score was written. */
  scoredAt: Map<string, number>;
  /** Every scoring run, in order. `n` counts scoring and week-end runs together: two may share a minute. */
  runs: Array<{ at: number; n: number; faulted: boolean }>;
  /** Every week-end run, and the closing prices of ended weeks still not saved after it. */
  closes: Array<{ at: number; n: number; faulted: boolean; unsaved: Unsaved[] }>;
  /** How long after a week's close its prices can first be read, by when the week began. */
  wait: (weekStart: number) => number;
  /** Were other hours in force at `at` than those the week that began then was traded on? Nothing may be written for it until they are put back. */
  caught: (weekStart: number, at: number) => boolean;
  /** Since the hours last changed: every row of saved prices that a job wrote, changed or took away, seen when the job was over. */
  written?: Array<{ at: number; week: number; user: string; symbol: string }>;
  events: Event[];
  leaves: Call[]; handovers: Call[]; renewals: Call[];
  /** The finished season's rows when it finished, and at the end of the run. */
  results: { then: Record<string, string>; now: Record<string, string> } | null;
  /** The saved order the server returns, and the places the phone makes of it. */
  final: { frozen: string[]; places: Array<{ user: string; place: number }>; medals: boolean } | null;
}

// ── what the rules say ────────────────────────────────────────────────────────────────────────
/** Whole cents, or whole hundredths of a percent: the figure a manager sees, half away from zero. */
export const shown = (x: number): number => { const n = Math.round(Math.abs(x) * 100); return n === 0 ? 0 : Math.sign(x) * n; };
const usd = (c: number) => `${c < 0 ? '-' : '+'}$${(Math.abs(c) / 100).toFixed(2)}`;
const pct = (h: number) => `${h < 0 ? '-' : '+'}${(Math.abs(h) / 100).toFixed(2)}%`;
const last4 = (u: string | null) => (u === null ? 'nobody' : u.slice(-4));

/** `stocks`: held at least one at some moment of the week. `cash`: sold everything before it, so $0.00 like any other. `none`: never had one in the league. */
export type Hand = 'stocks' | 'cash' | 'none';
export interface Side { user: string; cents: number; hundredths: number; hand: Hand; seed: number | null }
export interface Verdict { winner: string | null; tie: boolean; by: 'dollars' | 'percent' | 'tie' | 'seed' | 'no stocks' }

/** W6: who won, from the figures a manager sees. */
export function decide(a: Side, b: Side, playoff: boolean): Verdict {
  const level = (): Verdict => (playoff
    ? { winner: (a.seed ?? Infinity) < (b.seed ?? Infinity) ? a.user : b.user, tie: false, by: 'seed' }
    : { winner: null, tie: true, by: 'tie' });
  if (a.hand === 'none' && b.hand === 'none') return level();
  if (a.hand === 'none' || b.hand === 'none') return { winner: a.hand === 'none' ? b.user : a.user, tie: false, by: 'no stocks' };
  if (a.cents !== b.cents) return { winner: a.cents > b.cents ? a.user : b.user, tie: false, by: 'dollars' };
  if (a.hundredths !== b.hundredths) return { winner: a.hundredths > b.hundredths ? a.user : b.user, tie: false, by: 'percent' };
  return level();
}
/** The app's stored reasons, by the way a game was decided. */
const REASONS: Record<Verdict['by'], string[]> = {
  dollars: ['dollar_gain'], percent: ['percent_tiebreak'], tie: ['regular_season_true_tie', 'both_empty_tie'],
  seed: ['playoff_seed_tiebreak', 'both_empty_playoff_seed_tiebreak'], 'no stocks': ['team1_empty_auto_loss', 'team2_empty_auto_loss'],
};

/** What a table is made of: gains in cents, null until scored. */
export type Played = Pick<Game, 'playoff' | 't1' | 't2' | 'g1' | 'g2' | 'winner'>;
/** W7 and W9: each manager's results and season gain (cents) from the scored regular-season games. A bye is no result; its gain counts. */
export function tally(games: Played[], users: string[]): Map<string, TableRow> {
  const t = new Map(users.map((user) => [user, { user, wins: 0, losses: 0, ties: 0, gain: 0 }]));
  for (const g of games) {
    if (g.playoff || g.g1 === null) continue;
    for (const [u, gain] of [[g.t1, g.g1], [g.t2, g.g2]] as const) {
      const row = u === null ? undefined : t.get(u);
      if (!row) continue;
      row.gain += gain ?? 0;
      if (g.t2 === null) continue;
      if (g.winner === null) row.ties++;
      else if (g.winner === u) row.wins++;
      else row.losses++;
    }
  }
  return t;
}

/** Which steps of the ranking rule had to be used. */
export type Step = 'head-to-head' | 'season gain' | 'join order';
/**
 * W8: the ranking rule. Win rate (a tie is half a win, a bye is not a game); then, only when every pair of
 * the tied has met equally often, their results against each other; then season gain; then who joined first;
 * then the user id. Those still level after head-to-head are compared again among themselves.
 */
export function rank(games: Played[], members: Array<{ user: string; joined: number }>, used?: Set<Step>): string[] {
  const t = tally(games, members.map((m) => m.user));
  const joined = new Map(members.map((m) => [m.user, m.joined]));
  const met = games.filter((g) => !g.playoff && g.g1 !== null && g.t2 !== null);
  const plays = (g: Played, u: string) => g.t1 === u || g.t2 === u;
  const split = (us: string[], score: (u: string) => number): string[][] => {
    const by = new Map<number, string[]>();
    for (const u of us) { const s = Math.round(score(u) * 1e9) / 1e9; by.set(s, [...(by.get(s) ?? []), u]); }
    return [...by].sort((a, b) => b[0] - a[0]).map(([, g]) => g);
  };
  const settle = (us: string[]): string[] => {
    if (us.length === 1) return us;
    const inside = met.filter((g) => us.includes(g.t1!) && us.includes(g.t2!));
    const pairs = us.flatMap((a, i) => us.slice(i + 1).map((b) => inside.filter((g) => plays(g, a) && plays(g, b)).length));
    if (pairs[0] > 0 && pairs.every((n) => n === pairs[0])) {
      const parts = split(us, (u) => inside.reduce((n, g) => n + (!plays(g, u) ? 0 : g.winner === u ? 1 : g.winner === null ? 0.5 : 0), 0));
      if (parts.length > 1) { used?.add('head-to-head'); return parts.flatMap(settle); }
    }
    used?.add('season gain');
    if (new Set(us.map((u) => t.get(u)!.gain)).size < us.length) used?.add('join order');
    return [...us].sort((a, b) => t.get(b)!.gain - t.get(a)!.gain || joined.get(a)! - joined.get(b)! || (a < b ? -1 : 1));
  };
  return split(members.map((m) => m.user), (u) => {
    const r = t.get(u)!, n = r.wins + r.losses + r.ties;
    return n ? (r.wins + r.ties / 2) / n : 0;
  }).flatMap(settle);
}

/** S3: champion, the final's loser, the better-seeded semifinal loser, then everyone else as they finished the regular season. */
export function finishedOrder(playoffs: Game[], regular: string[]): string[] {
  const rounds = Math.max(...playoffs.map((g) => g.round ?? 0));
  const loser = (g: Game) => (g.winner === g.t1 ? g.t2 : g.t1)!;
  const final = playoffs.find((g) => g.round === rounds)!;
  const semis = playoffs.filter((g) => g.round === rounds - 1).map(loser).sort((a, b) => regular.indexOf(a) - regular.indexOf(b));
  const top = [final.winner!, loser(final), ...semis.slice(0, 1)];
  return [...top, ...regular.filter((u) => !top.includes(u))];
}

/** Situations that came up, by the simulator's own working-out: a rule whose hard case never came up was not tested on it. */
export type Met = 'percent' | 'hidden cents' | 'tie' | 'hidden percent' | 'seed' | 'cash' | 'bye' | 'playoff bye' | 'bought mid-week' | 'bought and sold in one week' | Step;

/** W10: half of one hundredth of a point. */
const PERCENT_TOLERANCE = 0.005 + 1e-9;
const gain = (ls: Lot[]) => ls.reduce((n, l) => n + l.qty * (l.out - l.cost), 0);
const basis = (ls: Lot[]) => ls.reduce((n, l) => n + l.qty * l.cost, 0);
const percentOf = (ls: Lot[]) => (basis(ls) > 0 ? gain(ls) / basis(ls) * 100 : 0);

export function checkScores(r: Rubric, b: SeasonBook, prices: World['prices'], met: Set<Met> = new Set()) {
  const fail = (rule: string, what: string, expected: string, found: string, more: { at?: number; week?: number; user?: string } = {}) =>
    r.fail({ rule, league: b.league, what, expected, found, ...more });
  // ── S4 and S5 ──
  const hands = b.handovers.filter((h) => h.ok).sort((x, y) => x.at - y.at);
  // at the very moment of a hand-over they are still the commissioner
  const bossAt = (t: number) => hands.find((h) => h.at >= t)?.user ?? b.boss;
  // the date as it stood just before: leaving clears it, so the date afterwards proves nothing
  const draftAt = (t: number) => b.draftDates.filter((d) => d.at < t).at(-1)?.date ?? null;
  const locked = (t: number) => { const d = draftAt(t); return d !== null && t >= d - H && (b.finishedAt === null || t < b.finishedAt); };
  for (const l of b.leaves) {
    const boss = bossAt(l.at) === l.user;
    if (!boss && !locked(l.at)) continue; // the rules let them go
    r.examined('S4');
    if (l.ok) fail('S4', boss ? 'The commissioner left the league without handing over.' : "A manager left between the hour before the draft and the season's end.", 'refused', 'they left', { user: l.user, at: l.at });
  }
  for (const m of b.members) {
    r.examined('S4');
    if (m.left && !b.leaves.some((l) => l.ok && l.user === m.user)) fail('S4', 'A manager is out of the league and never left it.', 'still a member', 'gone', { user: m.user });
  }
  for (const c of b.renewals) {
    r.examined('S5');
    if (c.ok && bossAt(c.at) !== c.user) fail('S5', 'Someone other than the commissioner renewed the league.', 'refused', 'renewed', { user: c.user, at: c.at });
    if (c.ok && (b.finishedAt === null || c.at < b.finishedAt)) fail('S5', 'A league was renewed before its season had finished.', 'refused', 'renewed', { user: c.user, at: c.at });
  }
  if (b.renewals.some((c) => c.ok) && b.results) {
    for (const [table, was] of Object.entries(b.results.then)) {
      r.examined('S5');
      if (b.results.now[table] !== was) fail('S5', `The finished season's rows in ${table} changed after it was renewed.`, 'the same rows as when it finished', 'different rows');
    }
  }

  // a season that stopped before its first scoring run has nothing more to judge
  const end = b.shots.at(-1);
  if (!end) return;
  const same = (a: string[], c: string[]) => a.length === c.length && a.every((x, i) => x === c[i]);
  const line = (us: string[]) => us.map(last4).join(', ');

  // ── W3: closing prices saved by the first week-end run that can read them, a score at the first scoring run after that ──
  const iso = (t: number) => new Date(t).toISOString();
  for (const g of end.games) {
    if (g.t1 === null || (g.playoff && g.t2 === null)) continue;
    const at = b.scoredAt.get(g.id), found = at === undefined ? 'never scored' : `scored at ${iso(at)}`;
    // never a week late, whatever broke in between
    if ((at ?? Math.max(0, ...b.runs.map((x) => x.at))) - g.end > WEEK_LATE) {
      r.examined('W3');
      fail('W3', `Week ${g.week}'s matchup was scored a week late.`, `scored in the days after ${iso(g.end)}`, found, { week: g.week, at: g.end });
      continue;
    }
    // this game's own two managers' prices: the other games of the week do not wait for them, nor it for theirs
    const lacks = (c: SeasonBook['closes'][number]) => c.unsaved.some((x) => x.week === g.week && (x.user === g.t1 || x.user === g.t2));
    const readable = (x: { at: number }) => x.at >= g.end + b.wait(g.start) && !b.caught(g.start, x.at);
    const wrong = b.closes.find((c, i) => b.caught(g.start, c.at) && !lacks(c) && i > 0 && lacks(b.closes[i - 1]));
    if (wrong) {
      r.examined('W2');
      fail('W2', `Week ${g.week}'s closing prices were saved while other hours were in force than those it was traded on.`, 'nothing written for it until the hours are put back', `saved at ${iso(wrong.at)}`, { week: g.week, at: wrong.at });
      continue;
    }
    // nothing else may be written for it either while its closing prices are not saved: no row of it, and no score
    const due = b.closes.filter((c) => c.at >= g.end + b.wait(g.start)), before = (t: number) => due.filter((c) => c.at < t).at(-1);
    const row = b.written?.find((x) => x.week === g.week && (x.user === g.t1 || x.user === g.t2) && b.caught(g.start, x.at) && (!before(x.at) || lacks(before(x.at)!)));
    const soon = at !== undefined && b.caught(g.start, at) && due.length > 0 && lacks(before(at) ?? due[0]);
    if (row || soon) {
      r.examined('W2');
      fail('W2', `Week ${g.week} was caught unsaved by a change of hours, and ${row ? `a row of its prices (${row.symbol})` : 'a score'} was written for it.`, 'nothing written for it until the hours are put back', `written at ${iso(row ? row.at : at!)}`, { week: g.week, at: row ? row.at : at });
      continue;
    }
    const can = b.closes.filter(readable), first = can.find((c) => !c.faulted), saved = can.find((c) => !lacks(c));
    if (at !== undefined && (!saved || at < saved.at)) {
      r.examined('W3');
      fail('W3', `Week ${g.week}'s matchup was scored before its closing prices were saved.`, saved ? `no score before ${iso(saved.at)}` : 'no score', found, { week: g.week, at });
      continue;
    }
    // two scoring runs have come since the prices could be read, and no week-end run: nobody is saving them
    const waited = b.runs.filter(readable);
    if (!can.length && waited.length >= 2) {
      r.examined('W3');
      fail('W3', `Week ${g.week}'s closing prices were not saved: no week-end run came that could read them.`, `a week-end run after ${iso(g.end + b.wait(g.start))}`, `none by ${iso(waited.at(-1)!.at)}`, { week: g.week, at: waited[1].at });
      continue;
    }
    if (!first) { if (can.length) r.notes.push(`W3 not judged for week ${g.week}: a fault broke every week-end run after it.`); continue; }
    r.examined('W3');
    if (lacks(first)) {
      fail('W3', `Week ${g.week}'s closing prices were not saved by the first week-end run that could read them.`, `saved at ${iso(first.at)}`, saved ? `saved at ${iso(saved.at)}` : 'never saved', { week: g.week, at: first.at });
      continue;
    }
    // the first scoring run that nothing broke; one that a fault did break may still have scored it
    const next = b.runs.findIndex((x) => x.n > saved!.n), i = b.runs.findIndex((x) => x.n > saved!.n && !x.faulted);
    if (next < 0) continue;
    if (i < 0) { if (at === undefined) r.notes.push(`W3 not judged for week ${g.week}'s score: a fault broke every scoring run after its closing prices were saved.`); continue; }
    if (at === undefined || at < b.runs[next].at || at >= (b.runs[i + 1]?.at ?? Infinity)) {
      fail('W3', `Week ${g.week}'s matchup was not scored at the first scoring run after its closing prices were saved.`, `scored at ${iso(b.runs[i].at)}`, found, { week: g.week, at: b.runs[i].at });
    }
  }

  // ── W2, W5, W6, W10: every scored game ──
  for (const g of end.games) {
    if (g.g1 === null || g.t1 === null) continue;
    const sides: Array<Side & { exact: number; percent: number }> = [];
    for (const [user, cents, percent, seed] of [[g.t1, g.g1, g.p1, g.s1], [g.t2, g.g2, g.p2, g.s2]] as const) {
      if (user === null || cents === null) continue;
      const lots = weekLots(prices, b.events, user, g.start, g.end);
      const hand: Hand = lots.length ? 'stocks' : b.events.some((e) => e.user === user && e.t < g.end) ? 'cash' : 'none';
      sides.push({ user, cents, hundredths: shown(percent ?? 0), hand, seed, exact: gain(lots), percent: percentOf(lots) });
      if (hand !== 'none') portfolio(g, user, cents, percent, lots);
      else {
        // never a stock in the league: no percent is stored, since 0 would stand in for nothing (process-week-results/outcome-record.ts)
        r.examined('W10');
        if (percent !== null) fail('W10', `A manager who never had a stock has a percent for week ${g.week}.`, 'no percent', `${percent.toFixed(4)}%`, { week: g.week, user, at: g.end });
      }
      if (hand === 'cash') met.add('cash');
    }
    if (g.t2 === null) {
      if (g.playoff) continue;
      met.add('bye');
      r.examined('W7');
      if (g.winner !== null || g.tie) fail('W7', `A bye in week ${g.week} was recorded as a result.`, 'no winner and no tie', g.tie ? 'a tie' : `won by ${last4(g.winner)}`, { week: g.week, user: g.t1 });
      continue;
    }
    if (sides.length < 2) continue; // scored for one side only: W1's
    r.examined('W6');
    const [x, y] = sides, stocks = x.hand === 'stocks' && y.hand === 'stocks';
    const v = decide(x, y, g.playoff);
    if (v.by === 'percent' || v.by === 'tie' || v.by === 'seed') met.add(v.by);
    // a lead in fractions nobody sees, that would have given the game to somebody else
    if (stocks && v.by !== 'dollars' && Math.abs(x.exact - y.exact) > 1e-6 && (x.exact > y.exact ? x : y).user !== v.winner) met.add('hidden cents');
    if (stocks && (v.by === 'tie' || v.by === 'seed') && Math.abs(x.percent - y.percent) > 1e-6 && (x.percent > y.percent ? x : y).user !== v.winner) met.add('hidden percent');
    const says = (w: string | null, tie: boolean) => (tie ? 'a tie' : `won by ${last4(w)}`);
    const figures = sides.map((s) => `${last4(s.user)} ${usd(s.cents)} (${pct(s.hundredths)}${s.seed ? `, seed ${s.seed}` : ''})`).join(' against ');
    if (g.winner !== v.winner || g.tie !== v.tie) {
      fail('W6', `Week ${g.week}'s matchup has the wrong result: ${figures}.`, `${says(v.winner, v.tie)}, on ${v.by}`, says(g.winner, g.tie), { week: g.week, at: g.end });
    } else if (!REASONS[v.by].includes(g.reason ?? '')) {
      fail('W6', `Week ${g.week}'s matchup is recorded as decided another way than it was: ${figures}.`, `decided on ${v.by}`, String(g.reason), { week: g.week, at: g.end });
    }
  }

  /** W2, W5 and W10: the stored dollars and percent of one manager's week are those of every share they held in it. */
  function portfolio(g: Game, user: string, cents: number, percent: number | null, lots: Lot[]) {
    const dollars = (ls: Lot[]) => Math.abs(gain(ls) - cents / 100) <= 0.005 + 1e-9;
    const fits = (ls: Lot[]) => dollars(ls) && percent !== null && Math.abs(percentOf(ls) - percent) <= PERCENT_TOLERANCE;
    const buys = [...new Set(lots.flatMap((l) => (l.buy === undefined ? [] : [l.buy])))];
    if (buys.length) met.add('bought mid-week');
    if (buys.some((i) => lots.every((l) => l.buy !== i || l.sold))) met.add('bought and sold in one week');
    r.examined('W2');
    r.examined('W5', buys.length);
    r.examined('W10');
    const where = { week: g.week, user, at: g.end };
    const found = `${usd(cents)} and ${percent === null ? 'no percent' : `${percent.toFixed(4)}%`}`;
    const whole = `${usd(shown(gain(lots)))} and ${percentOf(lots).toFixed(4)}%`;
    if (percent === null || Math.abs(percentOf(lots) - percent) > PERCENT_TOLERANCE) {
      fail('W10', `A manager's week ${g.week} percent is not their gain over the money put into that week's stocks.`, `${percentOf(lots).toFixed(4)}%`, percent === null ? 'no percent' : `${percent.toFixed(4)}%`, where);
    }
    if (dollars(lots)) return;
    for (const i of buys) {
      const its = lots.filter((l) => l.buy === i), twice = fits([...lots, ...its]);
      if (!twice && !fits(lots.filter((l) => l.buy !== i))) continue;
      fail('W5', `${its[0].symbol}, bought in week ${g.week}, counts ${twice ? 'twice' : 'not at all'} in that week's score.`, `${whole}, counting it once`, found, where);
      if (twice) return;
      break;
    }
    // which part was left out, when leaving some out explains both figures (few lots: every choice is tried)
    const n = Math.min(lots.length, 12), out = (m: number, i: number) => i < n && (m >> i & 1) === 1;
    let left: Lot[] = [];
    for (let m = 1; m < 1 << n && !left.length; m++) if (fits(lots.filter((_, i) => !out(m, i)))) left = lots.filter((_, i) => out(m, i));
    if (left.length) fail('W2', `A manager's week ${g.week} was scored without ${[...new Set(left.map((l) => l.symbol))].join(' and ')}.`, whole, found, where);
    // dollars that no missing part explains are W4's finding
  }

  // ── W7, W8, W9: the table after every scoring run ──
  const users = b.members.map((m) => m.user);
  const show = (x: Pick<TableRow, 'wins' | 'losses' | 'ties'>) => `${x.wins} won, ${x.losses} lost, ${x.ties} tied`;
  const NOTHING = { wins: 0, losses: 0, ties: 0 };
  for (const [i, s] of b.shots.entries()) {
    const t = tally(s.games, users);
    // A run whose standings an injected fault blocked may leave a manager's row as it was, and nothing else: whether
    // that was reported is J2's, whether it is repaired J3's. The next run that is not blocked must have it right.
    const before = s.blocked ? b.shots[i - 1]?.table ?? [] : [];
    const behind: string[] = [];
    for (const u of users) {
      const want = t.get(u)!, got = s.table.find((x) => x.user === u), was = before.find((x) => x.user === u);
      r.examined('W7');
      if (s.blocked && got && show(got) + got.gain !== show(want) + want.gain && show(got) + got.gain === (was ? show(was) + was.gain : show(NOTHING) + 0)) {
        behind.push(u);
        continue;
      }
      if (!got) { fail('W7', "A manager has no row in the league's standings.", show(want), 'no row', { user: u, at: s.at }); continue; }
      if (show(got) !== show(want)) fail('W7', "A manager's wins, losses and ties do not match their scored matchups.", show(want), show(got), { user: u, at: s.at });
      r.examined('W9');
      if (got.gain !== want.gain) {
        fail('W9', s.games.some((g) => g.playoff && g.g1 !== null) ? "A manager's season gain changed in the playoffs, or was not their regular season's total." : "A manager's season gain is not the total of their scored weeks.", usd(want.gain), usd(got.gain), { user: u, at: s.at });
      }
    }
    const steps = new Set<Step>(), want = rank(s.games, b.members, steps);
    if (s.games.some((g) => g.g1 !== null)) for (const x of steps) met.add(x);
    if (behind.length) {
      // an order over rows that are behind says nothing; but what is made of the standings cannot be undone
      const week = Math.max(...s.games.filter((g) => !g.playoff && g.g1 !== null).map((g) => g.week));
      r.notes.push(`W8 order not judged for week ${week} at ${new Date(s.at).toISOString()}: a fault kept the standings from being saved, and those of ${line(behind)} are as they were before the run.`);
      const started = (x?: Shot) => !!x && (x.status === 'playoffs' || x.games.some((g) => g.playoff)), done = (x?: Shot) => x?.status === 'completed', last = b.shots[i - 1];
      const due = s.games.every((g) => g.playoff || g.g1 !== null); // the regular season is over: a step could be taken
      if (due && !done(last)) r.examined('W8');
      const told = `the standings of ${line(behind)} are behind`;
      if (started(s) && !started(last)) fail('W8', 'The playoffs started while the standings were behind the scored games.', 'no playoffs yet', told, { at: s.at, week });
      if (done(s) && !done(last)) fail('W8', 'The season finished while the standings were behind the scored games.', 'not finished yet', told, { at: s.at, week });
      continue;
    }
    r.examined('W8');
    if (!same(s.order, want)) fail('W8', 'The standings are not in the order the ranking rule gives.', line(want), line(s.order), { at: s.at });
  }

  // ── S1: the bracket ──
  const drawn = b.shots.find((s) => s.games.some((g) => g.playoff));
  if (drawn) {
    r.examined('S1');
    const order = rank(drawn.games, b.members), rounds = Math.ceil(Math.log2(b.playoffTeams)), byes = 2 ** rounds - b.playoffTeams;
    if (byes) met.add('playoff bye');
    type Seed = [string, number | null];
    const slots = (gs: Game[]) => gs.flatMap((g): Seed[] => [...(g.t1 === null ? [] : [[g.t1, g.s1] as Seed]), ...(g.t2 === null ? [] : [[g.t2, g.s2] as Seed])]);
    const seeds = (xs: Seed[]) => [...xs].sort((x, y) => (x[1] ?? 99) - (y[1] ?? 99)).map(([u, s]) => `${s}: ${last4(u)}`).join(', ');
    const po = drawn.games.filter((g) => g.playoff), want = order.slice(0, b.playoffTeams).map((u, i): Seed => [u, i + 1]);
    // before any playoff game is scored, the filled places are exactly the seeds
    if (po.every((g) => g.g1 === null) && seeds(slots(po)) !== seeds(want)) {
      fail('S1', `The playoffs were not seeded from the final standings with ${b.playoffTeams} teams.`, seeds(want), seeds(slots(po)), { at: drawn.at });
    }
    const rested = want.slice(0, byes), opening = slots(po.filter((g) => g.round === 1)).map(([u]) => u), last = Math.max(...po.map((g) => g.round ?? 0));
    if (last !== rounds || rested.some(([u]) => opening.includes(u))) {
      fail('S1', 'The bracket does not have the rounds and first-round byes its number of teams gives.', `${rounds} rounds, byes for ${line(rested.map(([u]) => u)) || 'nobody'}`, `${last} rounds, round 1 played by ${line(opening)}`, { at: drawn.at });
    }
    const played = end.games.filter((g) => g.playoff);
    for (let round = 2; round <= rounds; round++) {
      const before = played.filter((g) => g.round === round - 1);
      if (before.some((g) => g.winner === null)) break;
      r.examined('S1');
      const due = [...before.map((g): Seed => [g.winner!, g.winner === g.t1 ? g.s1 : g.s2]), ...(round === 2 ? rested : [])];
      const got = slots(played.filter((g) => g.round === round));
      if (seeds(got) !== seeds(due)) fail('S1', `Playoff round ${round} is not played by the winners of the round before${round === 2 && byes ? ' and the seeds with a bye' : ''}, each with their own seed.`, seeds(due), seeds(got));
    }
  }

  // ── S3: the finished season's order ──
  const po = end.games.filter((g) => g.playoff);
  if (b.finishedAt !== null && b.final && po.length && po.every((g) => g.winner !== null)) {
    const regular = rank(end.games, b.members), want = finishedOrder(po, regular);
    r.examined('W8');
    if (!same(b.final.frozen, regular)) fail('W8', "The finished season's saved standings are not in the order the ranking rule gives.", line(regular), line(b.final.frozen));
    r.examined('S3');
    const got = [...b.final.places].sort((x, y) => x.place - y.place).map((x) => x.user);
    if (!same(got, want) || !b.final.medals) {
      fail('S3', "The finished season does not put the champion first, the final's loser second and the better-seeded semifinal loser third.", line(want), `${line(got)}${b.final.medals ? '' : ' (no medals)'}`);
    }
  }
}

// ── reading it all ────────────────────────────────────────────────────────────────────────────
const RESULTS = ['matchups', 'league_standings', 'league_seasons', 'drafts', 'trades', 'week_snapshots'];
const time = (v: string | null) => (v === null ? null : Date.parse(v));
const n = (v: string | null) => (v === null ? null : Number(v));

/** Takes a picture of every league after each scoring run. Create it before the season is played. */
export class ScoreTape {
  shots = new Map<string, Shot[]>();
  runs: Array<{ at: number; n: number; faulted: boolean }> = [];
  private closes: Array<{ at: number; n: number; faulted: boolean; unsaved: Map<string, Unsaved[]> }> = [];
  private count = 0;
  private results = new Map<string, Record<string, string>>();
  private blocks = 0;
  /** Every row of saved prices as it last was, from the first change of hours on, and what the jobs did to them since. */
  private rows: Map<string, { league: string; week: number; user: string; symbol: string; is: string }> | null = null;
  private written: Array<{ league: string; at: number; week: number; user: string; symbol: string }> = [];
  private async priceRows() {
    const rows = (await this.w.sqlOwner.query<{ k: string; league: string; week: string; user: string; symbol: string; is: string }>(`select id::text k, league_id::text league, week_number::text week, user_id::text "user", symbol,
      (to_jsonb(x) - 'updated_at')::text "is" from week_snapshots x`)).rows;
    return new Map(rows.map(({ k, week, ...x }) => [k, { ...x, week: Number(week) }]));
  }
  private async noteWritten(at: number) {
    const was = this.rows!, now = this.rows = await this.priceRows();
    for (const k of new Set([...was.keys(), ...now.keys()])) {
      if (was.get(k)?.is === now.get(k)?.is) continue;
      const { league, week, user, symbol } = (now.get(k) ?? was.get(k))!;
      this.written.push({ league, at, week, user, symbol });
    }
  }
  constructor(private w: World) {
    w.beforeHours.push(async () => { this.rows ??= await this.priceRows(); });
    w.afterJob.push(async (j) => {
      if (j.kind !== 'handler') return;
      if (this.rows && ['snapshot-week-start', 'snapshot-week-end', 'process-week-results'].includes(j.fn!)) await this.noteWritten(j.at);
      if (j.fn === 'snapshot-week-end') {
        const unsaved = new Map<string, Unsaved[]>();
        for (const l of await readJobLeagues(this.w)) unsaved.set(l.id, unsavedCloses(l, j.at, this.w.prices.addedFor));
        this.closes.push({ at: j.at, n: ++this.count, faulted: j.faulted === true, unsaved });
      }
      if (j.fn !== 'process-week-results') return;
      this.runs.push({ at: j.at, n: ++this.count, faulted: j.faulted === true });
      const blocks = this.w.dbFaults.reduce((n, f) => n + (f.standings ? f.hits : 0), 0);
      await this.look(j.at, blocks > this.blocks);
      this.blocks = blocks;
    });
  }
  private async rowsOf(league: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const t of RESULTS) {
      const x = (await this.w.sqlOwner.query<{ j: string | null }>(`select string_agg(j, e'\\n' order by j) j from (select to_jsonb(x)::text j from public.${t} x where league_id = $1) y`, [league])).rows[0];
      out[t] = x.j ?? '';
    }
    return out;
  }
  private async look(at: number, blocked: boolean) {
    const q = async <T>(sql: string, p: unknown[] = []) => (await this.w.sqlOwner.query<T>(sql, p)).rows;
    for (const l of await q<{ id: string; status: string }>(`select id, season_status status from leagues l where exists (select 1 from matchups m where m.league_id = l.id) order by id`)) {
      const games = (await q<Record<string, string | null>>(`select id, week_number::text week, coalesce(is_playoff, false)::text playoff, playoff_round_number::text round, bracket_position::text pos,
          team1_user_id::text t1, team2_user_id::text t2, team1_seed::text s1, team2_seed::text s2, team1_gain::text g1, team2_gain::text g2, team1_percent_gain::text p1, team2_percent_gain::text p2,
          winner_user_id::text winner, coalesce(is_tie, false)::text tie, outcome_reason reason, week_start::text a, week_end::text b
        from matchups where league_id = $1 order by week_number, playoff_round_number, bracket_position, team1_user_id`, [l.id])).map((g): Game => ({
        id: g.id!, week: Number(g.week), playoff: g.playoff === 'true', round: n(g.round), pos: n(g.pos), t1: g.t1, t2: g.t2, s1: n(g.s1), s2: n(g.s2),
        g1: g.g1 === null ? null : shown(Number(g.g1)), g2: g.g2 === null ? null : shown(Number(g.g2)), p1: n(g.p1), p2: n(g.p2),
        winner: g.winner, tie: g.tie === 'true', reason: g.reason, start: time(g.a)!, end: time(g.b)!,
      }));
      const table = (await q<Record<string, string>>(`select user_id::text u, wins::text w, losses::text l, ties::text t, points_for::text g from league_standings where league_id = $1`, [l.id]))
        .map((x): TableRow => ({ user: x.u, wins: Number(x.w), losses: Number(x.l), ties: Number(x.t), gain: shown(Number(x.g)) }));
      const order = (await q<{ u: string }>(`select user_id::text u from league_standings_ranked($1::uuid) order by rank`, [l.id])).map((x) => x.u);
      this.shots.set(l.id, [...(this.shots.get(l.id) ?? []), { at, status: l.status, games, table, order, blocked }]);
      if (l.status === 'completed' && !this.results.has(l.id)) this.results.set(l.id, await this.rowsOf(l.id));
    }
  }

  async book(league: string): Promise<SeasonBook> {
    const { w } = this;
    const q = async <T>(sql: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(sql, p)).rows;
    const l = (await q<{ boss: string; teams: number; done: string | null }>(
      `select commissioner_id::text boss, playoff_teams teams, (select s.completed_at::text from league_seasons s where s.id = l.current_season_id) done from leagues l where id = $1`, [league]))[0];
    const members = (await q<{ user: string; joined: string; left: boolean }>(
      `select user_id::text "user", joined_at::text joined, hidden_at is not null "left" from league_members where league_id = $1 order by joined_at, user_id`, [league])).map((m) => ({ ...m, joined: Date.parse(m.joined) }));
    const scoredAt = new Map((await q<{ id: string; at: string }>(
      `select a.matchup_id::text id, min(a.at)::text at from sim_audit_matchup a join matchups m on m.id = a.matchup_id where m.league_id = $1 and a.new_gain1 is not null group by 1`, [league])).map((x) => [x.id, Date.parse(x.at)]));
    const draftDates = (await q<{ at: string; d: string | null }>(`select at::text at, draft_date::text d from sim_audit_draft_date where league_id = $1 order by id`, [league])).map((x) => ({ at: Date.parse(x.at), date: time(x.d) }));
    const door = (action: string): Call[] => w.doorCalls.filter((c) => {
      const body = c.req as { action?: string; league_id?: string } | undefined;
      return c.fn === 'leave-league' && body?.action === action && body.league_id === league;
    }).map((c) => ({ at: c.at, user: c.user, ok: (c.res as { ok?: boolean } | undefined)?.ok === true }));
    // "already_renewed" made nothing: only an answer that names a new league did
    const renewals = w.rpcCalls.filter((c) => c.fn === 'renew_league' && c.req.p_league_id === league).map((c): Call => {
      const res = c.res as { status?: string; league_id?: string } | null | undefined;
      return { at: c.at, user: c.user, ok: !!res?.league_id && res.status !== 'already_renewed' };
    });
    const then = this.results.get(league), finishedAt = time(l.done);
    return {
      league, playoffTeams: l.teams, draftDates, finishedAt, boss: l.boss, members, shots: this.shots.get(league) ?? [], scoredAt, runs: this.runs,
      closes: this.closes.map((c) => ({ ...c, unsaved: c.unsaved.get(league) ?? [] })), wait: (start) => w.prices.addedFor(start) ? EDGE_READ : 0, caught: w.prices.caught, written: this.written.filter((x) => x.league === league),
      events: await events(w, league), leaves: door('leave'), handovers: door('transfer'), renewals,
      results: then ? { then, now: await this.rowsOf(league) } : null, final: finishedAt === null ? null : await finalOrder(w, league, l.boss),
    };
  }
}

/** The places League > History shows a manager: what the server answers them, put in order by the phone's own code. */
async function finalOrder(w: World, league: string, uid: string): Promise<SeasonBook['final']> {
  const lib = new URL('../../../apps/mobile/lib/', import.meta.url);
  const text = (await Promise.all(['playoffs.ts', 'game/finalStandings.ts', 'game/history.ts'].map((f) => Deno.readTextFile(new URL(f, lib))))).join('\n');
  // one module instead of three: Deno cannot follow the app's imports, which name no file ending
  const phone = await import(`data:application/typescript;charset=utf-8,${encodeURIComponent(text.replace(/^import [^;]*;$/gm, ''))}`);
  const seasons = await w.as(uid).rpc('get_league_history', { p_league_id: league });
  const games = await w.as(uid).rpc('get_season_matchups', { p_league_id: league });
  if (seasons.error || games.error) throw new Error(`a manager cannot read the finished season: ${(seasons.error ?? games.error)!.message}`);
  const season = phone.historySeasons(seasons.data).find((s: { leagueId: string }) => s.leagueId === league);
  if (!season) return { frozen: [], places: [], medals: false };
  const { places, medals } = phone.historyStandings(season, games.data);
  return {
    frozen: season.standings.map((s: { user_id: string }) => s.user_id), medals,
    places: places.map((p: { standing: { user_id: string }; place: number }) => ({ user: p.standing.user_id, place: p.place })),
  };
}
