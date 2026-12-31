/**
 * The claim rules of docs/testing/RUBRIC.md (not a test): C1 to C10.
 *
 * A league's claims are replayed from `sim_audit_claims` (world.ts), which keeps what the app's own tables
 * overwrite: every change to a claim and every state of the claim order, in the order they happened. Every
 * minute the job ran is worked out again by claim_model.ts, from the written rules, the picks and trades, and the
 * price world: a claim that ended when it had to wait is a fault, and so is one that waited when it had to end.
 *
 * `checkClaims` and `checkBlind` are pure, so claim_checks.test.ts can hand them broken rows.
 */
import type { World } from './world.ts';
import type { Rubric } from './rubric_checks.ts';
import { instant } from './price_world.ts';
import { type Ledger, NO_PRICE, type TradeCall } from './trading_checks.ts';
import { byEvening, type Claim, type ClaimTape, type Found, HOLD, OPENING_WAIT, replay, runPrice, type Verdict, type Why, workOut } from './claim_model.ts';
export type { Claim, ClaimTape } from './claim_model.ts';
import { rank, shown } from './score_checks.ts';

/** `id`: its place among all that was written, which says whose run wrote it when two share a minute. */
export type ClaimEvent = { id?: number; at: number } & (
  | { claim: Claim | null; was: Claim | null }
  /** The whole claim order, front first. */
  | { line: string[] });
export interface Game { week: number; playoff: boolean; t1: string; t2: string | null; /** Gains in cents. */ g1: number | null; g2: number | null; winner: string | null; /** When it was scored. */ at: number | null }
export interface ClaimBook {
  leagueId: string;
  events: ClaimEvent[];
  ledger: Ledger;
  /** First pick first. */
  draftOrder: string[];
  /** Every seat, with when it was taken. */
  members: Array<{ user: string; joined: number }>;
  /** Seats whose account was deleted: their waiting claims go with the account. */
  gone: string[];
  games: Game[];
  /** Regular-season weeks. */
  weeks: number;
  /** The moment the run stopped. */
  end: number;
  /** Stocks that left the list of those that can be bought in this league, and when. */
  offList?: Map<string, number>;
  /** The close of the last playoff week there is, once there is a bracket: the season is over from then on. */
  over?: number;
}
/** A place_claim or cancel_claim call a manager's own client made. */
export interface ClaimCall {
  at: number; user?: string; fn: string; symbol: string; ok: boolean; reason?: string;
  /** A placed claim's answer: how many claims it says wait, and all of it but that number and the claim's own values. */
  pending?: number; shape?: string;
}
const MIN = 60_000;
/** `failed` reasons this file works out for itself: allowed only when true at that claim's turn (RUBRIC.md, the C6 note). */
const WORKED_OUT = ['symbol_owned', 'not_draftable', 'not_owned', 'roster_full', 'no_proceeds', 'proceeds_unavailable', 'over_budget', 'no_eligible_slot'];
/** Never a reason to end a claim: without a real price it keeps waiting. */
const NEVER = ['no_price', 'invalid_price'];
/** `failed` because the league is not in a season. A claim needs a finished draft, so the first is never true of one. */
const SEASON = ['draft_not_completed', 'season_completed'];
/**
 * What a live buy or swap may be refused for besides the claims rules (record-trade's own answers), and only when it is true.
 * Any other answer to a buy of a stock somebody claimed is a fault: claims are blind, so a new word there needs looking at
 * before it is added here.
 */
const REFUSALS = [...SEASON, 'market_closed', 'league_not_found', 'not_a_member', 'not_owned', 'symbol_owned', 'not_draftable', 'roster_full', 'over_budget', 'no_eligible_slot', 'no_proceeds',
  'proceeds_unavailable', 'invalid_price', 'trade_conflict'];
const cents = (n: number) => Math.round(n * 100);
const usd = (n: number) => `$${n.toFixed(2)}`;
const iso = (ms: number) => new Date(ms).toISOString();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const short = (xs: string[]) => xs.map((x) => x.slice(-2)).join(', ');

// ── reading the run ─────────────────────────────────────────────────────────────────────────
export async function readClaims(w: World, ledger: Ledger, gone: string[], end: number): Promise<ClaimBook> {
  const L = ledger.leagueId;
  const q = async <T>(sql: string) => (await w.sqlOwner.query<T>(sql, [L])).rows;
  const claim = (x: Record<string, unknown> | null): Claim | null => x && ({
    id: String(x.id), user: String(x.user_id), symbol: String(x.symbol), sell: x.sell_symbol as string | null, runDate: String(x.run_date), status: String(x.status),
    reason: x.reason as string | null, stage: x.stage as string | undefined, order: x.claim_order == null ? null : Number(x.claim_order), buy: x.buy_trade_id as string | null, sale: x.sell_trade_id as string | null,
  });
  // in parts: a claim that waits through the nights is written every minute, and a whole season of that is more than one reply can hold
  type Row = { id: string; at: string; kind: string; now: Record<string, unknown> | null; was: Record<string, unknown> | null; line: string[] | null };
  const ev: Row[] = [];
  for (let more = true; more;) {
    const part = (await w.sqlOwner.query<Row>(`select e.id::text id, e.at, e.kind, e.now, e.was, e.line from sim_audit_claims e where e.league_id = $1 and e.id > $2 order by e.id limit 2000`, [L, ev.at(-1)?.id ?? 0])).rows;
    ev.push(...part);
    more = part.length === 2000;
  }
  const games = await q<Record<string, unknown>>(
    `select m.week_number week, coalesce(m.is_playoff, false) playoff, m.team1_user_id::text t1, m.team2_user_id::text t2, m.team1_gain g1, m.team2_gain g2, m.winner_user_id::text winner,
            (select max(a.at) from sim_audit_matchup a where a.matchup_id = m.id) at from matchups m where m.league_id = $1`);
  const c = (v: unknown) => (v == null ? null : shown(Number(v)));
  return {
    leagueId: L, ledger, gone, end,
    events: ev.map((e) => e.kind === 'line' ? { id: Number(e.id), at: instant(e.at), line: e.line ?? [] } : { id: Number(e.id), at: instant(e.at), claim: claim(e.now), was: claim(e.was) }),
    draftOrder: (await q<{ u: string }>(`select user_id::text u from league_draft_order where league_id = $1 order by position`)).map((x) => x.u),
    members: (await q<{ u: string; j: string }>(`select user_id::text u, joined_at j from league_members where league_id = $1`)).map((x) => ({ user: x.u, joined: instant(x.j) })),
    games: games.map((g) => ({ week: Number(g.week), playoff: g.playoff === true, t1: String(g.t1), t2: g.t2 as string | null, g1: c(g.g1), g2: c(g.g2), winner: g.winner as string | null, at: g.at == null ? null : instant(g.at) })),
    weeks: Number((await q<{ n: number }>(`select num_weeks n from leagues where id = $1`))[0].n),
    over: ((x) => (x.end !== null && x.bracket ? instant(x.end) : undefined))((await q<{ end: string | null; bracket: boolean }>(`select max(week_end) "end", coalesce(bool_or(is_playoff), false) bracket from matchups where league_id = $1`))[0]),
    offList: (await q<{ any: boolean }>(`select allow_undraftable "any" from leagues where id = $1`))[0].any ? undefined : w.offList,
  };
}

/** The place_claim and cancel_claim calls the managers' own clients made in this league. */
export function claimCalls(w: World, leagueId: string): ClaimCall[] {
  return w.rpcCalls.filter((c) => ['place_claim', 'cancel_claim'].includes(c.fn) && c.req.p_league_id === leagueId).map((c) => {
    const r = (c.res ?? {}) as { ok?: boolean; reason?: string; pending?: number; claim?: Record<string, unknown> };
    const { pending, claim, ...rest } = r;
    return { at: c.at, user: c.user, fn: c.fn, symbol: String(c.req.p_symbol), ok: r.ok === true, reason: r.reason, pending, shape: JSON.stringify([rest, Object.keys(claim ?? {}).sort()]) };
  });
}

// ── the standings ─────────────────────────────────────────────────────────────────────────────
/** Best first, after a week: the ranking rule of score_checks.ts (W8), the only copy of it. */
export function standings(games: Game[], members: ClaimBook['members'], throughWeek: number): string[] {
  return rank(games.filter((g) => g.week <= throughWeek), members);
}

// ── C1, C2, C4 to C8, C10 ───────────────────────────────────────────────────────────────────
/** A claim that waited, from the run that left it waiting to the one that did not. */
export interface Wait { claim: Claim; why: Why; from: number; to: number }
/**
 * One firing of the claims job. `able`: nothing injected kept it from doing its work. `refused`: it turned the call away, and nothing
 * injected made it: it is judged like any run, and it settled and tried nothing. `no`: its place among all the runs of all jobs.
 * `wrote`: the last change to a claim before it, and the last once it was over; what came in between is its own.
 */
export interface ClaimRun { at: number; able: boolean; refused?: boolean; no?: number; wrote?: [number, number] }
/**
 * How long a claim that was tried at `from` may go untried (C2's note): until the claims job next fires, or until its check calls the
 * function, which it does once nobody has tried for five minutes. `stops`: what a scenario kept still, and when; for that long and no longer.
 */
export function untriedFor(stops: Array<{ job?: string; fn?: string; from: number; to: number }>): (from: number) => number {
  const fires = (job: string, t: number) => {
    let at = Math.ceil(t / MIN) * MIN;
    for (let s; (s = stops.find((x) => x.job === job && at >= x.from && at < x.to));) at = Math.ceil(s.to / MIN) * MIN;
    return at;
  };
  return (from) => Math.max(MIN, Math.min(fires('claims_run', from + 1), fires('claims_run_check', from + 5 * MIN)) - from);
}
/** What the walk through a league's claims found out, for the rules of live trades (C9, O4) and of the job (J2, J3). */
export interface Walk {
  leagueId: string;
  /** Per run (its `no`, or its time), the claims it had to end, or to move to the day's line, and left as they were. */
  undone: Map<number, string[]>;
  waits: Wait[];
  /** Per trading day with claims due, when its first run settled the league: until then every trade in it is held. */
  settled: Map<string, number>;
  /** Every claim's time as a waiting one, and the day it was due. */
  pending: Array<{ id: string; runDate: string; from: number; to: number }>;
  /** What was so at a moment, for a refusal that says it: the season was over, a stock had left the list, a manager had a seat. */
  over(at: number): boolean;
  offList(at: number): (symbol: string) => boolean;
  seated(user: string | undefined, at: number): boolean;
}
export function checkClaims(
  r: Rubric, B: ClaimBook, calls: ClaimCall[], tape: ClaimTape,
  /** Every firing of the claims job (default: one a minute, each able). */ runs?: ClaimRun[],
  /** How long a waiting claim that was tried at this moment may go untried: a minute, and longer while the job stands still (C2's note). */ every: (from: number) => number = () => MIN,
): Walk {
  const league = B.leagueId;
  const fail = (rule: string, at: number, what: string, expected: string, found: string, user?: string) => r.fail({ rule, league, user, at, what, expected, found });
  const legs = (c: Claim) => [c.symbol, c.sell].filter((x): x is string => !!x);
  /** The job's runs in the order they came, and the first that has not been worked out. */
  const list = runs ?? minutes();
  let next = 0;
  /** Every sale that paid for a claim, and when each trade of a claim was written: a second run in the same minute starts from what the first one filled. */
  const paid = new Set(B.events.flatMap((e) => (!('line' in e) && e.claim?.status === 'won' && e.claim.sale ? [e.claim.sale] : [])));
  const filled = new Map<string, number>();
  const ledger = (at: number): Ledger => [...filled.values()].includes(at) ? { ...B.ledger, rows: B.ledger.rows.map((x) => (filled.get(x.id) === at ? { ...x, t: at - 1 } : x)) } : B.ledger;
  /** The run that has just left a claim `waiting` that was not: the opening that settled the league. */
  let began: ClaimRun | undefined;
  const broken = (cs: Claim[], from: number, to: number) => cs.some((c) => legs(c).some((x) => tape.readBroken(x, from, to)));
  const waiting = new Map<string, Claim>();
  const placed: Array<{ at: number; user: string; symbol: string; /** claims this manager then had waiting */ mine: number; /** other managers waiting for the same stock */ others: number }> = [];
  const trades = new Map(B.ledger.rows.map((e) => [e.id, e]));
  const over = (at: number) => at > (B.over ?? Infinity), offList = (at: number) => (s: string) => (B.offList?.get(s) ?? Infinity) <= at;
  const seated = (u: string | undefined, at: number) => B.members.some((m) => m.user === u && m.joined <= at);
  const walk: Walk = { leagueId: league, undone: new Map(), waits: [], settled: new Map(), pending: [], over, offList, seated };
  const hold = (c: Claim, at: number) => { walk.pending.push({ id: c.id, runDate: c.runDate, from: at, to: Infinity }); };
  const release = (id: string, at: number) => { const p = walk.pending.findLast((x) => x.id === id); if (p && p.to === Infinity) p.to = at; };
  /** The waits still going on, by claim. */
  const open = new Map<string, Wait>();
  /** Days with a run that could settle claims; days whose lateness has been reported (what follows from it is not another fault). */
  const ran = new Set<string>(), told = new Set<string>();
  /** For a claim that waited: the later claims of the same manager that filled in the meantime (C10). */
  const overtaken = new Map<string, Array<{ at: number; claim: Claim }>>();
  let line: string[] | null = null;
  /** The last week the order was reset after. */
  let resetThrough = 0;
  /** The last week whose every matchup, and every earlier week's, was scored by `at`. */
  const scoredThrough = (at: number) => {
    let done = 0;
    for (const wk of [...new Set(B.games.map((g) => g.week))].sort((a, b) => a - b)) {
      if (!B.games.filter((g) => g.week === wk).every((g) => g.at !== null && g.at <= at)) break;
      done = wk;
    }
    return done;
  };
  const resetTo = (week: number) => standings(B.games, B.members, Math.min(week, B.weeks)).reverse();

  for (let i = 0; i < B.events.length; i++) {
    const e = B.events[i];
    idle((x) => (x.wrote && e.id !== undefined ? x.wrote[1] < e.id : x.at < e.at));
    /** The run that wrote this. */
    const by = wroteIt(list[next], e) ? list[next] : undefined;
    if ('line' in e) { orderSet(e.at, e.line); continue; }
    const { claim, was } = e;
    if (!was && claim) {
      // placed
      r.examined('C1');
      if (tape.marketOpen(e.at)) fail('C1', e.at, `A claim on ${claim.symbol} was placed while the market was open.`, 'claims only while the market is closed', `placed at ${iso(e.at)}`, claim.user);
      r.examined('C2');
      const next = tape.nextSession(e.at);
      if (claim.runDate !== next.date) fail('C2', e.at, `A claim on ${claim.symbol} was set for the wrong day.`, `the next opening, ${next.date}`, claim.runDate, claim.user);
      waiting.set(claim.id, claim);
      hold(claim, e.at);
      const n = [...waiting.values()].filter((c) => c.user === claim.user).length;
      placed.push({ at: e.at, user: claim.user, symbol: claim.symbol, mine: n, others: [...waiting.values()].filter((c) => c.user !== claim.user && c.symbol === claim.symbol).length });
      r.examined('C7');
      if (n > 5) fail('C7', e.at, 'A manager had more than five claims waiting.', 'at most 5', String(n), claim.user);
      continue;
    }
    if (was && !claim) {
      gone(e.at, was);
      drop(was.id, e.at);
      continue;
    }
    if (!was || !claim) continue;
    if (was.status !== 'pending') {
      if (claim.status !== was.status) fail('C6', e.at, `The claim on ${claim.symbol} ended twice.`, `${was.status}, for good`, claim.status, claim.user);
      continue;
    }
    if (claim.status === 'pending') {
      if (claim.runDate !== was.runDate) { carried(e.at, was, claim); release(claim.id, e.at); hold(claim, e.at); }
      if (by && was.stage !== 'waiting' && claim.stage === 'waiting') began = by;
      waiting.set(claim.id, claim);
      continue;
    }
    if (claim.status === 'cancelled') {
      r.examined('C6');
      const s = tape.sessionAt(e.at);
      if (s && claim.runDate <= s.date) fail('C6', e.at, `The claim on ${claim.symbol} was cancelled after its opening.`, 'no cancel once its day has opened', `cancelled at ${iso(e.at)}`, claim.user);
      drop(claim.id, e.at);
      continue;
    }

    // ── a run: everything one run ended, or all that ended at one moment outside any ───────────────
    const ended = new Map<string, Claim>();
    let j = i, after: string[] | null = null;
    for (; j < B.events.length && B.events[j].at === e.at && (by?.wrote ? wroteIt(by, B.events[j]) : !(list[next]?.wrote && wroteIt(list[next], B.events[j]))); j++) {
      const x = B.events[j];
      if ('line' in x) after = x.line; // the last one is what the run left
      // (a claim still waiting here only moved up its manager's list)
      else if (x.was?.status === 'pending' && x.claim && x.claim.status !== 'pending') {
        if (x.claim.reason === 'missed_run') { missed(x.at, x.claim); drop(x.claim.id, x.at); } else ended.set(x.claim.id, x.claim);
      }
      else if (x.was && !x.claim) gone(x.at, x.was);
    }
    // (with nothing but claims whose day passed there was no run, so a new order here is judged like any other)
    if (ended.size) {
      if (runs && !by) fail('C2', e.at, `${ended.size} claims ended and no run of the job ended them.`, 'a claim ends in a run of the claims job', [...ended.values()].map((c) => `${c.symbol} ${c.status}`).join(', '));
      run(e.at, ended, after ?? line ?? [], by);
      for (const c of ended.values()) for (const id of [c.buy, c.sale]) if (id) filled.set(id, e.at);
      if (by?.wrote) next++;
      else while (next < list.length && !list[next].wrote && list[next].at <= e.at) next++;
    }
    else if (after) orderSet(e.at, after);
    for (const id of ended.keys()) drop(id, e.at);
    // a claim the run left waiting may have moved up its manager's list
    for (const x of B.events.slice(i, j)) if (!('line' in x) && x.claim?.status === 'pending' && waiting.has(x.claim.id)) waiting.set(x.claim.id, x.claim);
    line = after ?? line;
    i = j - 1;
  }
  idle((x) => x.at < B.end);
  for (const w of open.values()) walk.waits.push({ ...w, to: B.end });
  // C2: from one try to the next, and from the last one to the close
  const slow = new Set<string>();
  if (runs) for (const w of walk.waits) {
    const close = tape.sessionAt(w.from)?.close;
    if (close === undefined || slow.has(w.claim.id)) continue;
    r.examined('C2');
    const to = Math.min(w.to, close, B.end), tries = [w.from, ...runs.filter((x) => !x.refused && x.at > w.from && x.at < to).map((x) => x.at), to];
    const k = tries.findIndex((at, n) => n > 0 && at - tries[n - 1] > every(tries[n - 1]));
    if (k < 0) continue;
    slow.add(w.claim.id);
    fail('C2', tries[k], `The claim on ${w.claim.symbol} waited longer than it may for its next try.`, `a try within ${every(tries[k - 1]) / MIN} minutes of ${iso(tries[k - 1])}`, `none until ${iso(tries[k])}`, w.claim.user);
  }

  // what the managers asked for, against what was kept
  const contested: ClaimCall[] = [], alone = new Set<string | undefined>();
  for (const c of calls) {
    if (c.fn !== 'place_claim') continue;
    if (tape.marketOpen(c.at)) {
      r.examined('C1');
      if (c.ok || c.reason !== 'claim_market_open') fail('C1', c.at, `A manager asked to claim ${c.symbol} while the market was open.`, 'refused: claim_market_open', c.ok ? 'it went through' : `refused: ${c.reason}`, c.user);
    }
    if (!c.ok) continue;
    r.examined('C6');
    const k = placed.findIndex((p) => p.user === c.user && p.symbol === c.symbol && p.at <= c.at && p.at > c.at - 1000);
    if (k < 0) fail('C6', c.at, `A manager was told their claim on ${c.symbol} was placed, and no claim was kept.`, 'a waiting claim', 'none', c.user);
    else {
      // C3: the answer counts the manager's own claims, and reads the same whoever else wants the stock
      const [p] = placed.splice(k, 1);
      r.examined('C3');
      if (c.pending !== undefined && c.pending !== p.mine) fail('C3', c.at, `The answer to a claim on ${c.symbol} counted claims that are not the manager's own.`, `${p.mine} waiting`, String(c.pending), c.user);
      if (p.others) contested.push(c);
      else alone.add(c.shape);
    }
  }
  if (alone.size) for (const c of contested) if (!alone.has(c.shape)) fail('C3', c.at, `The answer to a claim on ${c.symbol} differs when someone else wants the stock too.`, [...alone].join(' or '), String(c.shape), c.user);
  return walk;

  function drop(id: string, at: number) { waiting.delete(id); stop(id, at); release(id, at); }
  function stop(id: string, at: number) { const w = open.get(id); if (w) { walk.waits.push({ ...w, to: at }); open.delete(id); } }
  /** What a run left waiting, and for what. */
  function keep(at: number, verdicts: Verdict[], stays: (c: Claim) => boolean) {
    for (const v of verdicts) {
      if (v.status !== 'waiting' || !stays(v.claim)) { stop(v.claim.id, at); continue; }
      r.examined('C2');
      const w = open.get(v.claim.id);
      if (w?.why === v.wait) continue;
      stop(v.claim.id, at);
      open.set(v.claim.id, { claim: v.claim, why: v.wait!, from: at, to: at });
    }
  }
  /** The prices a run at `at` finds. Read once: a claim's buy and its sale are priced from the same run. */
  function pricesAt(at: number, day: { date: string; open: number }, opening: boolean) {
    const seen = new Map<string, Found | null>();
    return (x: string) => { let p = seen.get(x); if (p === undefined) seen.set(x, p = tape.leftOut?.(x, at) ? null : runPrice(tape, x, at, day, opening)); return p; };
  }

  /** With no list of runs: one a minute. */
  function minutes(): ClaimRun[] {
    const from = Math.ceil((B.events[0]?.at ?? B.end) / MIN) * MIN;
    return Array.from({ length: Math.max(0, Math.ceil((B.end - from) / MIN)) }, (_, k) => ({ at: from + k * MIN, able: true }));
  }
  function wroteIt(x: ClaimRun | undefined, e: ClaimEvent) { return !!x && (x.wrote && e.id !== undefined ? x.wrote[0] < e.id && e.id <= x.wrote[1] : x.at === e.at); }
  /** The runs that came first and ended nothing: did the rules leave them nothing to end? */
  function idle(first: (x: ClaimRun) => boolean) { for (; next < list.length && first(list[next]); next++) if (waiting.size) look(list[next]); }
  /** Did this run leave the stock unread, or was its read broken? */
  function unread(x: string, at: number, opening: boolean, no: number | undefined, claims: Claim[]) {
    if (tape.leftOut?.(x, at)) return false; // that is an answer: the stock has no price
    return tape.readBroken(x, at, at, no) || !!tape.leftUnread?.(x, at, opening, { run: no, stocks: claims.flatMap(legs) });
  }
  /** C2: the 9:30 opening settles nobody while a claimed stock has no price yet (three minutes), or could not be read (ten). */
  function tooSoon(at: number, s: { date: string; open: number }, claims: Claim[], price: (x: string) => Found | null, got: (x: string) => boolean, what: string) {
    if (byEvening(tape, s)) return;
    const all = claims.flatMap(legs), lacks = at < s.open + OPENING_WAIT ? all.find((x) => !price(x)) : undefined, failed = at < s.open + HOLD ? all.find((x) => !got(x)) : undefined;
    if (!lacks && !failed) return;
    fail('C2', at, 'The opening settled claims while the whole league had to wait.', failed ? `nothing before ${iso(s.open + HOLD)}: ${failed} could not be read` : `nothing before ${iso(s.open + OPENING_WAIT)}: ${lacks} has no price yet`, what);
    told.add(s.date);
  }
  /** What the rules make of these claims at `at`. Once the season is over every one of them ends for that, whatever its price. */
  function judged(at: number, claims: Claim[], price: (x: string) => number | null, L = ledger(at)): { verdicts: Verdict[]; line: string[] } {
    if (over(at)) return { verdicts: claims.map((claim) => ({ claim, status: 'failed', why: 'the season is over', reasons: ['season_completed'] })), line: line ?? [] };
    return workOut(L, claims, line ?? [], at, price, (x) => tape.savedPrice(x, at), offList(at));
  }
  function look(x: ClaimRun) {
    const { at, able, no } = x;
    const s = tape.sessionAt(at);
    if (!s) return;
    const left = (c: Claim) => { walk.undone.set(no ?? at, [...(walk.undone.get(no ?? at) ?? []), `${c.user.slice(-4)}'s claim for ${c.symbol}, due ${c.runDate}, is still waiting`]); };
    // a claim whose day is over has to be back in line for this one
    if (at > s.open + 2 * MIN) {
      const olds = [...waiting.values()].filter((c) => c.runDate < s.date), old = olds[0];
      olds.forEach(left);
      if (old && able && !told.has(`old ${s.date}`)) { told.add(`old ${s.date}`); fail('C2', at, `The claim on ${old.symbol} found no price on its day and was never moved to the next one.`, `due on ${s.date}`, `still due on ${old.runDate}`, old.user); }
    }
    const due = [...waiting.values()].filter((c) => c.runDate === s.date);
    if (!due.length) return;
    const opening = !walk.settled.has(s.date), price = pricesAt(at, s, opening);
    const early = opening && !byEvening(tape, s) && !over(at) && at < s.open + OPENING_WAIT && due.some((c) => legs(c).some((x) => !price(x)));
    let { verdicts } = early ? { verdicts: [] } : judged(at, due, (x) => (tape.leftUnread?.(x, at, opening, { run: no, stocks: due.flatMap(legs) }) ? null : price(x)?.price ?? null)); // (what a cap leaves for the next run is not undone; what a failed read leaves is)
    for (const v of verdicts) if (v.status !== 'waiting') left(v.claim);
    if (!able) return;
    const got = (x: string) => !unread(x, at, opening, no, due);
    // it ended nothing, and yet it settled the league: its claims wait one by one from now on, and live trading is open again
    if (opening && began === x) { tooSoon(at, s, due, price, got, 'every claim was left waiting'); if (told.has(s.date)) { ran.add(s.date); walk.settled.set(s.date, at); return; } }
    if (!over(at) && due.some((c) => legs(c).some((x) => !got(x)))) {
      // the 9:30 opening is held for a read that failed
      if (opening && !byEvening(tape, s) && at < s.open + HOLD) { for (const c of due) stop(c.id, at); return; }
      // any other run goes on: only a claim whose own stock could not be read waits for it, and keeps its place
      ({ verdicts } = judged(at, due, (x) => got(x) ? price(x)?.price ?? null : null));
    }
    if (!x.refused) ran.add(s.date);
    r.examined('C2');
    if (early) return;
    if (opening && !x.refused) walk.settled.set(s.date, at);
    const v = verdicts.find((x) => x.status !== 'waiting');
    if (v && !told.has(s.date)) {
      told.add(s.date);
      fail(v.status === 'won' ? 'C2' : 'C6', at, `The claim on ${v.claim.symbol} was still waiting after a run that had to end it.`, `${v.status} at ${iso(at)}: ${v.why}`, 'still waiting', v.claim.user);
    } else if (x.refused) return; // it looked at no claim: what waited still waits for its next try
    else if (opening && x.wrote && began !== x && !told.has(s.date)) {
      // every claim has to wait, and nothing holds the opening back: from now on they wait one by one, and the league trades again
      told.add(s.date);
      fail('C2', at, 'The opening did not settle its claims, though nothing held it back.', `every claim left waiting for itself at ${iso(at)}`, 'the whole league still waits');
    }
    keep(at, verdicts, () => true);
  }

  /** A claim moved to another day: only when its own is over. That nothing ended it on the way is `look`'s to judge. */
  function carried(at: number, was: Claim, now: Claim) {
    r.examined('C2');
    stop(was.id, at);
    const s = tape.nextSession(Date.parse(`${was.runDate}T00:00:00Z`)), over = tape.sessionAt(s.open)?.close ?? s.open;
    const next = tape.sessionAt(at)?.date ?? tape.nextSession(at).date;
    // the job tried that day, and something planted kept every try from its work: then moving the claim is right (C6's note)
    const tried = runs?.filter((x) => x.at >= s.open && x.at < over) ?? [], lost = tried.length > 0 && tried.every((x) => !x.able);
    if (at < over) fail('C2', at, `The claim on ${was.symbol} was moved to another day before its own was over.`, `tried until ${iso(over)}`, `moved at ${iso(at)}`, was.user);
    else if (!ran.has(was.runDate) && !lost && !broken([was], s.open, over)) fail('C2', at, `The claim on ${was.symbol} did not run on its day and was moved.`, `run at the opening on ${was.runDate}`, `moved to ${now.runDate}`, was.user);
    if (now.runDate !== next) fail('C2', at, `The claim on ${was.symbol} was moved to the wrong day.`, `the next opening, ${next}`, now.runDate, was.user);
  }
  function gone(at: number, c: Claim) {
    r.examined('C6');
    if (!B.gone.includes(c.user)) fail('C6', at, `The claim on ${c.symbol} was deleted.`, 'every claim kept, with how it ended', `a ${c.status} claim is gone`, c.user);
  }
  /** A claim order written outside a run: the first one, or a weekly reset. */
  function orderSet(at: number, next: string[]) {
    r.examined('C4');
    if (line === null) {
      const want = [...B.draftOrder].reverse();
      if (!same(next, want)) fail('C4', at, 'The claim order did not start as the reverse of the draft order.', short(want), short(next));
    } else {
      const week = scoredThrough(at), due = week > resetThrough;
      const want = due ? resetTo(week) : line;
      if (!same(next, want)) fail('C4', at, due ? `The claim order was not reset to reverse standings after week ${week}.` : 'The claim order changed with no claim filled and no week scored.', short(want), short(next));
      if (due) resetThrough = week;
    }
    line = next;
  }
  /** It ended because its day passed without a run. Such a claim moves to the next opening, whatever kept the run away (C6's note); the run that never came is C2's. */
  function missed(at: number, c: Claim) {
    r.examined('C6');
    fail('C6', at, `The claim on ${c.symbol} ended because its day passed with no run.`, 'moved to the next opening', `${c.status}: ${c.reason}`, c.user);
    r.examined('C2');
    const s = tape.nextSession(Date.parse(`${c.runDate}T00:00:00Z`));
    if (!told.has(c.runDate) && !broken([c], s.open, s.open + HOLD)) fail('C2', at, `The claim on ${c.symbol} did not run on its day.`, `run at the opening on ${c.runDate}`, 'no run that day', c.user);
  }
  function notJudged(at: number, c: Claim) {
    r.notes.push(`C6 was not judged for the claim on ${c.symbol} that ended ${c.status} (${c.reason}) at ${iso(at)}: the rules do not say whether a claim may end that way.`);
  }

  /** A run that ended claims. */
  function run(at: number, ended: Map<string, Claim>, now: string[], by?: ClaimRun) {
    const s = tape.sessionAt(at);
    r.examined('C2', ended.size);
    if (!s) return fail('C2', at, `${ended.size} claims were processed while the market was closed.`, 'claims run while the market is open', iso(at));
    ran.add(s.date);
    for (const id of ended.keys()) { const c = waiting.get(id); if (c && c.runDate !== s.date) fail('C2', at, `The claim on ${c.symbol} ran on the wrong day.`, c.runDate, s.date, c.user); }
    const claims = [...waiting.values()].filter((c) => c.runDate === s.date || ended.has(c.id));
    const opening = !walk.settled.has(s.date);
    if (opening) walk.settled.set(s.date, at);
    const price = pricesAt(at, s, opening);
    // C4: the order the run started from
    const week = scoredThrough(at);
    if (week > resetThrough) {
      const want = resetTo(week);
      fail('C4', at, `Claims ran before the order was reset after week ${week}.`, short(want), short(line ?? []));
      resetThrough = week;
    }
    // C2, C4, C6, C8 and C10: who got what, and who had to wait
    // a request that failed: that the app has the price shows only in a claim it filled
    const got = (x: string) => !unread(x, at, opening, by?.no, claims) || [...ended.values()].some((c) => c.status === 'won' && legs(c).includes(x));
    const saved = (x: string) => tape.savedPrice(x, at), priced = (x: string) => (got(x) ? price(x)?.price ?? null : null);
    // (a league whose season is over has no price to wait for: its claims end at once)
    if (opening && !over(at)) tooSoon(at, s, claims, price, got, `${ended.size} claims ended`);
    const mine = judged(at, claims, priced);
    r.examined('C4', mine.verdicts.length);
    const off = mine.verdicts.filter((v) => {
      const e = ended.get(v.claim.id), why = e?.reason ?? '';
      if (over(at)) return e?.status !== 'failed' || why !== 'season_completed'; // that one ending, and no other word for it
      return (e?.status ?? 'waiting') !== v.status || (v.status === 'failed' && (NEVER.includes(why) || ([...WORKED_OUT, ...SEASON].includes(why) && !v.reasons.includes(why))));
    });
    const unruled = mine.verdicts.filter((v) => !off.includes(v) && v.status === 'failed' && ![...WORKED_OUT, ...SEASON].includes(ended.get(v.claim.id)!.reason ?? ''));
    for (const v of unruled) notJudged(at, ended.get(v.claim.id)!);
    r.examined('C6', mine.verdicts.length - unruled.length);
    if (off.length) {
      // the first one is the cause; the ones after it may only follow from it
      const v = off[0], e = ended.get(v.claim.id);
      fail(ruleOf(v, e), at, `The claim on ${v.claim.symbol} did not end as the rules say${off.length > 1 ? ` (and ${off.length - 1} after it)` : ''}.`,
        `${v.status}: ${v.why}`, e ? `${e.status}${e.reason ? `: ${e.reason}` : ''}` : 'still waiting', v.claim.user);
      told.add(s.date);
    } else if (!same(now, mine.line)) fail('C4', at, 'The claim order after the run is not the order the fills left.', short(mine.line), short(now));
    // C10 from what came of it: a claim that failed for want of what a later one of the same manager took
    for (const e of ended.values()) {
      const took = overtaken.get(e.id);
      if (!took) continue;
      overtaken.delete(e.id);
      r.examined('C10');
      if (!['failed', 'void'].includes(e.status) || over(at)) continue;
      // their own trade in between, or a price beyond twice the saved one, is not the later claim's doing
      const rows = new Set(took.flatMap((x) => [x.claim.buy, x.claim.sale])), p = price(e.symbol)?.price ?? null, was = saved(e.symbol);
      if (B.ledger.rows.some((x) => x.user === e.user && !x.claim && x.t > took[0].at && x.t < at) || p === null || (B.ledger.mode === 'budget_cap' && (was === null || p > 2 * was))) continue;
      const alone = judged(at, [{ ...e, status: 'pending' }], priced, { ...B.ledger, rows: ledger(at).rows.filter((x) => !rows.has(x.id)) }).verdicts[0];
      if (alone.status === 'won') fail('C10', at, `A later claim of the same manager cost their claim on ${e.symbol} its fill.`, `won: without ${took.map((x) => x.claim.symbol).join(' and ')} it would have`, `${e.status}: ${e.reason}`, e.user);
    }
    for (const w of [...ended.values()].filter((c) => c.status === 'won')) {
      const place = (c: Claim) => waiting.get(c.id)?.order ?? c.order ?? 99;
      // an earlier claim that fills is the manager's higher choice: what it takes is not taken by a later one
      for (const [id, took] of overtaken) { const c = waiting.get(id); if (c && c.user === w.user && place(w) < place(c) && took.length) overtaken.delete(id); }
      for (const c of claims) if (c.user === w.user && !ended.has(c.id) && place(c) < place(w)) overtaken.set(c.id, [...(overtaken.get(c.id) ?? []), { at, claim: w }]);
      if (claims.some((c) => c.user === w.user && !ended.has(c.id) && place(c) < place(w))) r.examined('C10');
    }
    keep(at, mine.verdicts, (c) => !ended.has(c.id));
    // C5 and C8, claim by claim
    for (const c of ended.values()) {
      if (c.status !== 'won') {
        if (!c.sell) continue;
        r.examined('C5');
        const sold = B.ledger.rows.find((x) => x.kind === 'sell' && x.t === at && x.user === c.user && x.symbol === c.sell && !paid.has(x.id));
        if (sold || c.sale) fail('C5', at, `The claim on ${c.symbol} was ${c.status}, and ${c.sell}, which would have paid for it, was sold.`, `${c.sell} kept`, 'sold', c.user);
        continue;
      }
      for (const [side, sym, id] of [['buy', c.symbol, c.buy], ['sale', c.sell, c.sale]] as const) {
        if (!sym) continue;
        r.examined('C8');
        const t = id ? trades.get(id) : undefined, p = price(sym);
        if (!p && off.some((v) => v.claim.id === c.id)) continue; // named above: it had to wait
        if (!t || !p || cents(t.price) !== cents(p.price)) {
          fail('C8', at, `A claim's ${side} of ${sym} did not fill at ${opening && !byEvening(tape, s) ? "the stock's opening price" : "the stock's price in that run"}.`, p ? `${usd(p.price)}, its price at ${iso(p.at)}` : 'no fill: it had no price', t ? usd(t.price) : 'no trade', c.user);
        }
      }
    }
  }
}
/** Which rule a claim broke that did not come out as the rules say. */
function ruleOf(v: Verdict, got: Claim | undefined): string {
  if (!got) return v.status === 'won' ? 'C2' : 'C6';
  if (v.status !== 'waiting') return ['won', 'lost'].includes(v.status) && ['won', 'lost'].includes(got.status) ? 'C4' : 'C6';
  if (got.status === 'lost') return 'C4'; // someone was served ahead of a claim that waits
  if (v.wait === 'own_claim' && ['won', 'failed'].includes(got.status) && ![...NEVER, ...SEASON].includes(got.reason ?? '')) return 'C10';
  return got.status !== 'won' ? 'C6' : v.wait === 'price' ? 'C8' : 'C4';
}

// ── C9 ──────────────────────────────────────────────────────────────────────────────────────
/** The live trades of a league against the claims that waited in it. Returns how many buys, and how many sales, a claim alone stopped. */
export function checkBlocks(r: Rubric, L: Ledger, calls: TradeCall[], walk: Walk, tape: ClaimTape): { buys: number; sales: number } {
  const tried = { buys: 0, sales: 0 };
  const on = (w: Wait, at: number) => at > w.from && at < w.to;
  const claimed = (s: string, at: number) => walk.waits.find((w) => w.why === 'price' && w.claim.symbol === s && on(w, at));
  const pays = (u: string | undefined, s: string, at: number) => walk.waits.find((w) => w.claim.user === u && w.claim.sell === s && on(w, at));
  for (const e of L.rows) {
    if (e.kind === 'pick' || e.claim) continue;
    const w = e.kind === 'buy' ? claimed(e.symbol, e.t) : pays(e.user, e.symbol, e.t);
    if (!w) continue; // no claim in its way: nothing of C9 was tried
    r.examined('C9');
    r.fail({ rule: 'C9', league: L.leagueId, user: e.user, at: e.t, what: `A ${e.kind} of ${e.symbol} went through while a claim ${e.kind === 'buy' ? 'on it waited for a price' : 'it pays for waited'}.`, expected: 'refused', found: 'it went through' });
  }
  let blank = 0;
  for (const c of calls) {
    if (c.ok) continue;
    const buys = c.action === 'sell' ? undefined : c.symbol, sells = c.action === 'swap' ? c.sellSymbol : c.action === 'sell' ? c.symbol : undefined;
    const label = c.action === 'swap' ? `swap ${c.sellSymbol} for ${c.symbol}` : `${c.action} ${c.symbol}`, answer = `refused: ${c.reason ?? `HTTP ${c.status}`}`;
    const s = tape.sessionAt(c.at), settled = s ? walk.settled.get(s.date) : undefined;
    if (c.reason === 'claims_processing') {
      // the league's hold: only for a league with claims due that day, for at most ten minutes, and until they are settled
      r.examined('O4');
      const due = !!s && walk.pending.some((p) => p.runDate <= s.date && p.from <= c.at && c.at <= p.to);
      if (!due) r.fail({ rule: 'O4', league: L.leagueId, user: c.user, at: c.at, what: `A manager asked to ${label} and was told that claims are being processed, in a league with none to process.`, expected: 'an answer about this trade', found: answer });
      else if (c.at >= s.open + HOLD || (settled !== undefined && c.at > settled)) r.fail({ rule: 'O4', league: L.leagueId, user: c.user, at: c.at, what: `A manager asked to ${label} after the league's claims were settled.`, expected: sells && pays(c.user, sells, c.at) ? 'refused: claim_locked' : 'an answer about this trade', found: answer });
      continue;
    }
    if (!s) continue;
    const reg = tape.regular(s.date);
    if (sells && pays(c.user, sells, c.at)) {
      r.examined('C9');
      if (c.reason === 'claim_locked') tried.sales++;
      else r.fail({ rule: 'C9', league: L.leagueId, user: c.user, at: c.at, what: `A manager asked to ${label} while ${sells} pays for a claim of theirs that waits.`, expected: 'refused: claim_locked', found: answer });
      continue;
    }
    if (c.reason === 'claim_locked') r.fail({ rule: 'C3', league: L.leagueId, user: c.user, at: c.at, what: `A manager asked to ${label} and was told of a claim that is not theirs.`, expected: 'an answer that names no claim', found: answer });
    if (!buys || !claimed(buys, c.at)) continue;
    // the block answers last, and as a stock without a price would be answered at that hour. An answer another rule gave
    // first is no trial of it, but it has to be such a rule's answer, and true
    if (!NO_PRICE.includes(c.reason ?? '')) {
      // (a server error, or a manager's 31st call in a minute, is answered before the stock is looked at)
      const other = c.status >= 500 || (c.status === 429 && c.reason === 'rate_limited'), lie = !other && REFUSALS.includes(c.reason ?? '') && !so(c, buys, sells);
      r.examined('C3');
      if (lie || !(other || REFUSALS.includes(c.reason ?? ''))) r.fail({ rule: 'C3', league: L.leagueId, user: c.user, at: c.at, what: `The refusal to ${label} is ${lie ? 'not true' : 'one no other rule gives'}, so it tells of the claim.`, expected: 'what a stock nobody claimed would be answered', found: answer });
      continue;
    }
    // refused only because of the claim, or for want of a price it did not have anyway? Only the first tries the rule
    if ([buys, sells].every((x) => !x || (tape.tradable?.(x, c.at) ?? true))) r.examined('C9'), tried.buys++; else blank++;
    const word = c.at >= reg.open && c.at < reg.close ? 'no_price' : 'no_live_price';
    if (c.reason !== word) r.fail({ rule: 'C3', league: L.leagueId, user: c.user, at: c.at, what: `The refusal to ${label} is not the one a stock without a price gets at that hour, so it tells of the claim.`, expected: `refused: ${word}`, found: answer });
  }
  if (blank) r.notes.push(`${blank} refused buys of a claimed stock are not counted for C9: a stock in them had no price then, so they would have been refused with no claim on it.`);
  return tried;

  /** Is what this refusal says true of the trade at that moment, with the market open? Worked out as a claim for the same trade would be. */
  function so(c: TradeCall, buys: string, sells: string | undefined): boolean {
    if (c.reason === 'season_completed') return walk.over(c.at);
    if (c.reason === 'not_a_member') return !walk.seated(c.user, c.at);
    const then = L.rows.filter((e) => Math.abs(e.t - c.at) < 1000);
    // another write got in between: whoever's and of whatever stock, for the app compares every trade of the league. It takes three; one is enough here
    if (c.reason === 'trade_conflict') return then.length > 0;
    // the sale the manager named is not theirs to spend, or a buy of their own took the money at that very moment
    if (c.reason === 'proceeds_unavailable') {
      const theirs = replay(L, c.at).sales.get(c.user ?? '') ?? [];
      return L.mode === 'fixed_notional' && !sells && (then.some((e) => e.kind === 'buy' && e.user === c.user) || (!!c.sale && !theirs.some((e) => e.id === c.sale)));
    }
    const asked: Claim = { id: '', user: c.user ?? '', symbol: buys, sell: sells ?? null, runDate: '', status: 'pending', reason: null, order: 1, buy: null, sale: null };
    const price = (x: string) => ((tape.tradable?.(x, c.at) ?? true) ? tape.priceAt(x, c.at) : null);
    return workOut(L, [asked], [], c.at, price, undefined, walk.offList(c.at)).verdicts[0].reasons.includes(c.reason ?? '');
  }
}
/** Every live trade was asked for once, and every trade of a claim belongs to that one claim (C6). */
export function checkOneTradeEach(r: Rubric, L: Ledger, B: ClaimBook, calls: TradeCall[]) {
  const asked = calls.filter((c) => c.ok).flatMap((c) => c.action === 'swap' ? [{ ...c, action: 'sell', symbol: c.sellSymbol! }, { ...c, action: 'buy' }] : [c]);
  const won = new Map<string, number>();
  for (const e of B.events) if (!('line' in e) && e.claim?.status === 'won' && e.was?.status === 'pending') for (const id of [e.claim.buy, e.claim.sale]) if (id) won.set(id, (won.get(id) ?? 0) + 1);
  for (const e of L.rows) {
    if (e.kind === 'pick') continue;
    r.examined('C6');
    const n = won.get(e.id) ?? 0, k = asked.findIndex((c) => c.user === e.user && c.action === e.kind && c.symbol === e.symbol && Math.abs(c.at - e.t) < 1000);
    if (n === 1 && e.claim) continue;
    if (n === 0 && k >= 0) { asked.splice(k, 1); continue; }
    r.fail({ rule: 'C6', league: L.leagueId, user: e.user, at: e.t, what: `A ${e.kind} of ${e.symbol} belongs to no request and to no one claim.`, expected: 'one accepted trade, or one claim that won', found: n ? `${n} claims` : 'neither' });
  }
}

// ── C3 ──────────────────────────────────────────────────────────────────────────────────────
/** Everything one manager could read, before and after another manager did something with a claim. */
export interface Blind { at: number; league: string; reader: string; did: string; before: Map<string, string>; after: Map<string, string> }
/** A reply a manager's own client was given. */
export interface Reply { at: number; user?: string; what: string; body: string }

export function checkBlind(r: Rubric, books: ClaimBook[], looks: Blind[], replies: Reply[]) {
  for (const l of looks) {
    r.examined('C3');
    for (const [what, was] of l.before) {
      const now = l.after.get(what);
      if (now !== was) r.fail({ rule: 'C3', league: l.league, user: l.reader, at: l.at, what: `What a manager can read in ${what} changed when ${l.did}.`, expected: was.slice(0, 160), found: String(now).slice(0, 160) });
    }
  }
  // no reply may carry another manager's claim, unless it had been filled by then (what filled is public)
  const owner = new Map<string, string>(), filled = new Map<string, number>();
  for (const b of books) for (const e of b.events) if (!('line' in e) && e.claim) { owner.set(e.claim.id, e.claim.user); if (e.claim.status === 'won' && !filled.has(e.claim.id)) filled.set(e.claim.id, e.at); }
  for (const p of replies) {
    if (!p.user) continue;
    r.examined('C3');
    for (const id of p.body.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? []) {
      const by = owner.get(id);
      if (!by || by === p.user || p.at >= (filled.get(id) ?? Infinity)) continue;
      r.fail({ rule: 'C3', user: p.user, at: p.at, what: `The answer to ${p.what} carried another manager's claim.`, expected: 'no trace of it', found: `a claim of ${by.slice(-2)}` });
      break;
    }
  }
}
