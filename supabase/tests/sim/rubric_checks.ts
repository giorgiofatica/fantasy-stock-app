/**
 * The checker (not a test): stage 1's five rules of docs/testing/RUBRIC.md, W1, W4, J1, O7 and O1,
 * worded as the rubric words them. Each check reads the database the run left (and the price world's
 * own tape) and records how many things it examined and every violation it found.
 *
 * A check never trusts the app's own arithmetic: W4 recomputes every manager's weekly dollar gain
 * from the price world and the trade list alone (see `expectedWeekGain`).
 */
import type { World } from './world.ts';
import type { JobRun } from './scheduler.ts';
import { instant } from './price_world.ts';

export const RULES: Record<string, string> = {
  W1: 'Every matchup is scored exactly once.',
  W4: "Each manager's weekly dollar gain equals the simulator's own separate calculation from the price world and the trade list.",
  J1: 'Every job run ends with an ending status. None is left at `running`.',
  J2: 'A job that left work undone is never recorded as a success, and a retry it booked then runs.',
  O7: "Each manager's holdings equal their draft picks plus buys minus sells.",
  O1: 'A stock has at most one owner in a league, at every moment.',
  O2: 'A manager can sell only a stock they hold, and a sell is the whole position.',
  O3: "A buy follows the league's stake rule: Equal stakes spends exactly the sold slot's proceeds; a budget league buys one share and never goes over budget; a price-tier buy fits a free slot by its price.",
  O4: "No buy or sell goes through without a current price. When the missing price is what stops it, the refusal says the stock has no live price; when another rule stops it first, the refusal is that rule's.",
  O5: "A buy or sell a manager makes fills at the price world's price for that stock at the moment of the write. A claim's trades are C8's.",
  O6: 'A buy or sell goes through only inside the trading hours in force; outside them it is refused.',
  O8: "A roster never holds more stocks than the league's slots.",
  C1: 'A claim can be placed only while the market is closed.',
  C2: "A day's claims run when its trading window opens under the hours in force. A claim that waits is tried again every minute while that window is open, and ends in the first run in which the rules let it. No claim is settled while the market is closed.",
  C3: 'A manager cannot learn who else has claimed a stock, or how many have.',
  C4: 'When two managers claim one stock, the one earlier in the claim order gets it. The order starts as reverse draft order, a winner goes to the back, and after each scored week it resets to reverse standings.',
  C5: 'When a claim loses, the stock that would have paid for it is not sold.',
  C6: 'No claim goes missing. Each one is won, lost, failed, void, cancelled, or still waiting, and it ends that way only when the rules give that ending for what was true when the run reached it.',
  C7: 'A manager has at most five claims waiting.',
  C8: "A claim that fills in the opening run on the regular hours fills at each stock's opening price that day, whichever minute the run writes it. Every other fill, in the evening opening run or for a claim that waited, is at each stock's price in the run that fills it, the buy and the sale from the same run: a live quote outside the regular session, and inside it a price from that day's regular session. Never a price from before that session, and never a last trade at night.",
  C9: "While a claim waits for a price, its stock's or its sale's, nobody in its league can buy the stock it claims. While a claim waits for any reason, its manager cannot sell the stock that pays for it. A claim that waits only behind its own manager's earlier claim blocks no buy.",
  C10: "While a manager's earlier claim waits, no later claim of theirs costs it its fill. The later one runs when it leaves the manager's holdings, slots, cash and unspent proceeds no worse for the claims that wait, or when there is clearly room for every one of them as well. Otherwise it waits, and it is not failed.",
  C11: 'The Claims report lists every claim that was won, once, under the New York date of the moment it filled, and lists no other claim. A date is offered only if a claim filled on it.',
  C12: "What the Claims report shows for a claim, the stock and shares it bought and their price, and the same for a stock it sold, is what that claim's own trades record.",
  C13: "The Claims report lists a date's claims in the order they were served: within one run the order the run filled them, and an earlier run before a later one.",
  W2: 'Every manager is scored on their whole portfolio, never on part of it.',
  W3: "A week's closing prices are saved by the first week-end run that can read them, and the week is scored at the first scoring run after that. Never a week late.",
  W5: "A stock bought mid-week counts once in that week's score.",
  W6: "The matchup's winner is the manager with the larger dollar gain, compared in cents as a manager sees them. Level on dollars, the higher percent gain wins, compared at the two decimals the app prints. Level on both, a regular-season week is a tie and a playoff week goes to the higher seed. A manager who never had a stock in the league loses to one who has. A manager holding only cash is scored at $0.00 like any other.",
  W7: "Standings add up: each manager's wins, losses and ties equal their scored matchups, and a bye is no result.",
  W8: 'The standings order equals the ranking rule worked out separately.',
  W9: "Season gain is the regular season's total and does not change in the playoffs.",
  W10: "Each manager's weekly percent gain is their dollar gain divided by the money put into that week's stocks, times 100. The stored figure and the simulator's own separate calculation differ by no more than half of one hundredth of a point. A manager who never had a stock in the league has no stored percent.",
  S1: 'The playoffs are seeded from the final standings, with the number of teams the commissioner set.',
  S3: "The finished season's order puts the champion first, the final's loser second, and the better-seeded semifinal loser third.",
  S4: "A manager cannot leave between the hour before the draft and the season's end; a commissioner cannot leave at all without handing over.",
  S5: "Only the commissioner can renew a finished league, and the finished season's results do not change when they do.",
  D1: 'A draft whose league has at least 4 managers starts by itself at its set time. A league that is not ready when its room would open, an hour before, is postponed then: everyone is told and it does not start.',
  D2: 'Every draft that starts finishes with every slot of every manager filled. A missed turn is auto-picked.',
  D3: "Once a manager's clock has run out (2 seconds' grace), their own pick is refused and the auto-pick takes the turn.",
  D4: 'An auto-pick obeys every league rule a manual pick does.',
  D5: 'In a budget league no pick costs more than the budget left, and a draft is never stuck.',
  D6: "Picks are made in the order the league's draft-order mode sets, reversing each round.",
  D7: "An auto-pick takes the first stock in the manager's queue that is legal. With none, it takes the legal stock with the largest market cap.",
  D8: "When a turn's clock runs out, the auto-pick is made within 4 seconds. A turn that waited on a price outage is filled within 20 seconds of prices coming back. A turn with no stock that fits waits.",
  D9: "A manager's own pick is never refused for having no price at a moment when the app can price that stock for an auto-pick.",
  D10: "Every draft pick, a manager's own or an auto-pick, is made at the stock's price at that moment under the hours in force, never at an older price standing in for it.",
  P1: "A manager cannot change another manager's picks, trades, claims or settings.",
  P2: "Someone who is not in a league cannot read that league's data.",
  P3: 'Someone signed out can read nothing but what the invite preview shows.',
  P4: 'A commissioner-only action is refused for everyone else.',
  J3: 'Nothing is refused forever: once its cause is gone, work left undone is done within two firings of its job.',
  J4: 'After its faults end, a season has the same scores, standings and champion as the same season without them.',
  J5: 'No handler answers with a server error unless a fault was injected for it.',
  J6: "No scheduled job's own SQL fails unless a fault was injected for it.",
  S2: "Every season ends: a champion and a runner-up are recorded, and they are the final's winner and loser.",
  ACT: 'Every bot action ends as the scenario expects (a scenario expectation, not a RUBRIC.md rule).',
  GATE: 'The simulator could answer every request as production would (a simulator expectation, not a RUBRIC.md rule).',
  CLOSE: "A stock held at the week's close has a closing price on its snapshot row (a simulator expectation, not a RUBRIC.md rule).",
  READ: 'The app trusts every price answer for many stocks that is as the supplier sends it (a simulator expectation, not a RUBRIC.md rule).',
};
export const STAGE1_RULES = ['W1', 'W4', 'J1', 'O7', 'O1'];

export interface Violation {
  rule: string;
  /** One plain sentence: what broke. */
  what: string;
  expected: string;
  found: string;
  league?: string;
  week?: number;
  user?: string;
  /** Sim time of the thing (ms), for the failure page. */
  at?: number;
  /** The known failure of the 23-hour day it is an instance of (known_failures.ts). */
  known?: string;
  /** The steps just before it (filled by the runner). */
  before?: string[];
}

export class Rubric {
  counts = new Map<string, number>();
  violations: Violation[] = [];
  /** Rules that could not be checked as worded, and why (for the Planner, not a pass). */
  notes: string[] = [];
  examined(rule: string, n = 1) { this.counts.set(rule, (this.counts.get(rule) ?? 0) + n); }
  fail(v: Violation) { this.violations.push(v); }
  /** Status rows already reported as stuck (job_name + run_date): every later job run sees the same row, report it once. */
  stuck = new Set<string>();
  /** W4: signed gap (stored gain minus the separate calculation) for every manager-week. */
  w4Gaps: number[] = [];
  /** The same gap with the calculation rounded to cents first (the stored column is numeric(12,2)). */
  w4CentGaps: number[] = [];
}

/**
 * W4 tolerance in dollars (docs/testing/RUBRIC.md, W4): the stored gain may differ from the UNROUNDED
 * separate calculation by no more than half a cent (the column is numeric(12,2)) plus a float allowance.
 * A gap above this is a finding.
 */
export const W4_TOLERANCE = 0.005 + 1e-9;
const num = (v: unknown) => Number(v);
const near = (a: number, b: number, tol = 0.02) => Math.abs(a - b) <= tol;
const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

// ── J1 ────────────────────────────────────────────────────────────────────────────────────────
/**
 * Run after a job's handler has answered and its background work has finished: no cron_job_status row
 * written by this run may still say `running`. Called after every handler run, and once at the end
 * for every row (a row left at `running` by an earlier run is the same violation).
 */
const WRITERS = new Map<string, boolean>();
/** Does this function write a cron_job_status row on every run? Read from its own source (it runs in runJob), so a new job needs no list. */
export function keepsStatus(fn: string): boolean {
  if (!WRITERS.has(fn)) {
    const dir = new URL(`../../functions/${fn}/`, import.meta.url);
    WRITERS.set(fn, [...Deno.readDirSync(dir)].some((f) => /(?<!\.test)\.ts$/.test(f.name) && /\brunJob\s*[<(]/.test(Deno.readTextFileSync(new URL(f.name, dir)))));
  }
  return WRITERS.get(fn)!;
}

export async function checkJobEnded(w: World, r: Rubric, job: string, fn: string | undefined, since: number) {
  // A status-writing function's run must leave the job's row for the day (one row per job per UTC
  // day, ../../functions/_shared/job-status-io.ts) at a terminal status. A later no-op run the same
  // day KEEPS the earlier row by design (the same-day overwrite rule), so "this run wrote nothing" is
  // fine; "the day has no row at all" is not: a run whose status writes were lost has no ending status.
  // another run of the same job may still be waiting for a price (hanging.ts): its row is not final yet
  const going = (f: string) => w.hanging?.runs.some((x) => x.fn === f && x.ended === undefined) ?? false;
  if (fn !== undefined && keepsStatus(fn)) {
    const day = new Date(since).toISOString().split('T')[0];
    const today = (await w.sqlOwner.query<{ status: string }>(
      `select status from cron_job_status where job_name = $1 and run_date = $2`, [fn, day])).rows;
    r.examined('J1');
    if (!today.some((x) => x.status !== 'running') && !going(fn)) {
      r.fail({
        rule: 'J1', at: since,
        what: `Job ${job} (${fn}) ended and its status row for ${day} is ${today.length ? 'not at an ending status' : 'missing'}.`,
        expected: `a status row for ${fn} on ${day} at a terminal status (success, failed, or retrying)`,
        found: today.length ? `status ${today.map((x) => x.status).join(', ')}` : 'no status row for the day',
      });
    }
  }
  const rows = (await w.sqlOwner.query<{ job_name: string; run_date: string; status: string; updated_at: string; error_message: string | null }>(
    `select job_name, run_date::text, status, updated_at, error_message from cron_job_status where status = 'running'`)).rows;
  r.examined('J1');
  for (const row of rows) {
    if (going(row.job_name)) continue;
    const key = `${row.job_name}|${row.run_date}`;
    if (r.stuck.has(key)) continue;
    r.stuck.add(key);
    r.fail({
      rule: 'J1', at: since,
      what: `Job ${job} (${fn ?? 'sql'}) ended and left its status row for ${row.job_name} on ${row.run_date} at running (first seen here; later runs see the same row and are not listed again).`,
      expected: 'a terminal status (success, failed, or retrying)', found: `status running, last updated ${row.updated_at}`,
    });
  }
}

// ── O1 and O7 ─────────────────────────────────────────────────────────────────────────────────
export interface Event { t: number; user: string; symbol: string; kind: 'pick' | 'buy' | 'sell'; qty: number; price: number; tie: number }

export async function events(w: World, leagueId: string): Promise<Event[]> {
  const d = (await w.sqlOwner.query<{ t: string; user_id: string; symbol: string; quantity: string; entry_price: string }>(
    `select coalesce(recorded_at, created_at) t, user_id, symbol, quantity, entry_price from drafts where league_id = $1`, [leagueId])).rows;
  const t = (await w.sqlOwner.query<{ t: string; user_id: string; symbol: string; action: string; quantity: string; price: string }>(
    `select created_at t, user_id::text user_id, symbol, action, quantity, price from trades where league_id = $1`, [leagueId])).rows;
  return [
    ...d.map((x): Event => ({ t: instant(x.t), user: x.user_id, symbol: x.symbol, kind: 'pick', qty: num(x.quantity), price: num(x.entry_price), tie: 1 })),
    // at the same instant a sell comes before a buy (a swap writes both at one time)
    ...t.map((x): Event => ({ t: instant(x.t), user: x.user_id, symbol: x.symbol, kind: x.action === 'sell' ? 'sell' : 'buy', qty: num(x.quantity), price: num(x.price), tie: x.action === 'sell' ? 0 : 1 })),
  ].sort((a, b) => a.t - b.t || a.tie - b.tie);
}

/** O1: replay every acquisition and sale in time order; a stock may never have two owners. */
export async function checkOneOwner(w: World, r: Rubric, leagueId: string) {
  // symbol -> user -> shares held. A manager owns a stock while their balance is positive, so a
  // partial sale leaves them the owner (selling 1 of 10 shares does not free the stock).
  const held = new Map<string, Map<string, number>>();
  for (const e of await events(w, leagueId)) {
    r.examined('O1');
    const byUser = held.get(e.symbol) ?? new Map<string, number>();
    held.set(e.symbol, byUser);
    if (e.kind === 'sell') {
      const left = (byUser.get(e.user) ?? 0) - e.qty;
      if (left > 1e-6) byUser.set(e.user, left);
      else byUser.delete(e.user);
      continue;
    }
    const others = [...byUser].filter(([u, q]) => u !== e.user && q > 1e-6).map(([u]) => u);
    if (others.length > 0) {
      r.fail({
        rule: 'O1', league: leagueId, user: e.user, at: e.t,
        what: `${e.symbol} was acquired by a second manager while another still held it.`,
        expected: 'at most one owner of the stock', found: `owned by ${others.join(', ')}, then ${e.kind === 'pick' ? 'picked' : 'bought'} by ${e.user}`,
      });
    }
    byUser.set(e.user, (byUser.get(e.user) ?? 0) + e.qty);
  }
}

/**
 * O7: for each manager, the holdings the app's own records show (its portfolio ledger as that manager
 * reads it, and the week's snapshot rows) equal the picks plus buys minus sells added up separately
 * from the raw draft and trade rows.
 */
/** `gone`: the seats whose account was deleted. They cannot sign in, so their ledger is read as another member sees it. */
export async function checkHoldings(w: World, r: Rubric, leagueId: string, weekNumber: number, uids: string[], gone: string[] = []) {
  const ev = await events(w, leagueId);
  const net = (uid: string, until = Infinity) => {
    const m = new Map<string, number>();
    for (const e of ev) {
      if (e.user !== uid || e.t >= until) continue;
      m.set(e.symbol, (m.get(e.symbol) ?? 0) + (e.kind === 'sell' ? -e.qty : e.qty));
    }
    for (const [k, v] of m) if (Math.abs(v) < 1e-6) m.delete(k);
    return m;
  };
  const show = (m: Map<string, number>) => [...m].sort().map(([s, q]) => `${s} x${q.toFixed(4)}`).join(', ') || '(nothing)';
  const same = (a: Map<string, number>, b: Map<string, number>) => a.size === b.size && [...a].every(([s, q]) => near(b.get(s) ?? NaN, q, 1e-4));

  const wk = (await w.sqlOwner.query<{ week_start: string; week_end: string }>(
    `select week_start, week_end from matchups where league_id = $1 and week_number = $2 limit 1`, [leagueId, weekNumber])).rows[0];
  const weekStart = instant(wk.week_start), weekEnd = instant(wk.week_end);
  // Snapshot rows exist to score a week, so they are compared only for managers with a matchup in it
  // (in a playoff week the others have none). The ledger is compared for everyone.
  const playing = new Set((await w.sqlOwner.query<{ u: string }>(
    `select u::text u from matchups, lateral (values (team1_user_id), (team2_user_id)) t(u) where league_id = $1 and week_number = $2 and u is not null`, [leagueId, weekNumber])).rows.map((x) => x.u));

  for (const uid of uids) {
    // (1) the ledger the manager's own client reads (rules in force)
    const reader = gone.includes(uid) ? uids.find((u) => !gone.includes(u)) ?? uid : uid;
    const led = await w.as(reader).rpc('get_portfolio_ledger', { p_league_id: leagueId });
    const act = ((led.data as { activity?: Array<{ user_id: string; symbol: string; action: string | null; kind: string; quantity: string }> } | null)?.activity ?? [])
      .filter((a) => a.user_id === uid);
    const fromLedger = new Map<string, number>();
    for (const a of act) {
      const q = num(a.quantity);
      fromLedger.set(a.symbol, (fromLedger.get(a.symbol) ?? 0) + (a.kind === 'trade' && a.action === 'sell' ? -q : q));
    }
    for (const [k, v] of fromLedger) if (Math.abs(v) < 1e-6) fromLedger.delete(k);
    r.examined('O7');
    const raw = net(uid);
    if (!same(raw, fromLedger)) {
      r.fail({ rule: 'O7', league: leagueId, user: uid, what: "A manager's portfolio ledger does not equal their picks plus buys minus sells.", expected: show(raw), found: show(fromLedger) });
    }

    if (!playing.has(uid)) continue;
    // (2) the week's snapshot rows: what was held entering the week, plus what was bought in it
    const snaps = (await w.sqlOwner.query<{ symbol: string; quantity: string; entered_mid_week: boolean; week_end_price: string | null }>(
      `select symbol, quantity, entered_mid_week, week_end_price from week_snapshots where league_id = $1 and user_id = $2 and week_number = $3`, [leagueId, uid, weekNumber])).rows;
    const atStart = net(uid, weekStart);
    const expectStart = new Map(atStart);
    const gotStart = new Map(snaps.filter((s) => !s.entered_mid_week).map((s) => [s.symbol, num(s.quantity)] as const));
    r.examined('O7');
    if (!same(expectStart, gotStart)) {
      r.fail({ rule: 'O7', league: leagueId, week: weekNumber, user: uid, what: "A manager's week-start snapshot does not equal what they held entering the week.", expected: show(expectStart), found: show(gotStart) });
    }
    // The mid-week rows: what is held at the close and was not held entering the week, in the shares held
    // at the close. The app keeps ONE row per stock and week, so a stock held entering the week, sold, and
    // bought back has its week-start row (compared just above) and no second one; a stock bought and sold
    // again inside the week has none. Either way its trades are scored from the trade list (W4).
    const atEnd = net(uid, weekEnd + 1);
    const boughtMid = new Map([...atEnd].filter(([symbol]) => !atStart.has(symbol)));
    const gotMid = new Map(snaps.filter((s) => s.entered_mid_week).map((s) => [s.symbol, num(s.quantity)] as const));
    r.examined('O7');
    if (!same(boughtMid, gotMid)) {
      r.fail({ rule: 'O7', league: leagueId, week: weekNumber, user: uid, what: "A manager's mid-week purchases are not what their week's snapshot rows show.", expected: show(boughtMid), found: show(gotMid) });
    }
    // CLOSE: a stock bought back is valued at the close from its week-start row, so that row must carry the
    // price. Not asked of a stock whose own price request an injected fault broke in the day after that close.
    for (const s of snaps) {
      if (!atEnd.has(s.symbol) || w.prices.readBroken(s.symbol, weekEnd, weekEnd + 86_400_000)) continue;
      r.examined('CLOSE');
      if (!(num(s.week_end_price ?? 0) > 0)) {
        r.fail({ rule: 'CLOSE', league: leagueId, week: weekNumber, user: uid, what: `${s.symbol} was held at the week's close and its snapshot row has no closing price.`, expected: 'a closing price above zero', found: String(s.week_end_price) });
      }
    }
  }
}

// ── W4 ────────────────────────────────────────────────────────────────────────────────────────
/**
 * The simulator's own weekly dollar gain for a manager, from the price world and the raw rows only.
 *   held entering the week (net of everything before the open): gain = qty x (close - open price),
 *     or qty x (sale price - open price) if sold during the week;
 *   bought during the week: gain = qty x (close - the purchase price), or (sale - purchase) if sold.
 * Under today's hours `open` is the first session's opening minute and `close` the last session's closing
 * minute; on the 23-hour day they are the week's first and last trade (price_world.ts).
 */
export function expectedWeekGain(w: World, ev: Event[], uid: string, weekStart: number, weekEnd: number): number {
  return weekLots(w.prices, ev, uid, weekStart, weekEnd).reduce((sum, l) => sum + l.qty * (l.out - l.cost), 0);
}

/** Shares one manager held in a week: what they went in at, and what they came out at (a sale, or the close). */
export interface Lot { symbol: string; qty: number; cost: number; out: number; sold: boolean; /** Which of the week's buys these are; none for shares held at the open. */ buy?: number }
export function weekLots(prices: World['prices'], ev: Event[], uid: string, weekStart: number, weekEnd: number): Lot[] {
  const lots: Array<{ symbol: string; qty: number; cost: number; sold?: number; buy?: number }> = [];
  let buys = 0;
  const held = new Map<string, number>();
  for (const e of ev) {
    if (e.user !== uid || e.t >= weekStart) continue;
    held.set(e.symbol, (held.get(e.symbol) ?? 0) + (e.kind === 'sell' ? -e.qty : e.qty));
  }
  for (const [symbol, qty] of held) if (qty > 1e-6) lots.push({ symbol, qty, cost: prices.weekStartPrice(symbol, weekStart) });
  for (const e of ev) {
    if (e.user !== uid || e.t < weekStart || e.t > weekEnd) continue;
    if (e.kind === 'sell') {
      // A sale closes only the shares it sells, oldest lot first; a lot sold in part is split into
      // the sold shares (at the sale price) and the rest (still valued at the close). The week's
      // dollar gain does not depend on which lot is sold: every lot's cost is subtracted either way.
      let left = e.qty;
      for (let i = 0; i < lots.length && left > 1e-9; i++) {
        const l = lots[i];
        if (l.symbol !== e.symbol || l.sold !== undefined) continue;
        if (l.qty > left + 1e-9) {
          lots.splice(i + 1, 0, { ...l, qty: l.qty - left });
          l.qty = left;
        }
        l.sold = e.price;
        left -= l.qty;
      }
    } else {
      lots.push({ symbol: e.symbol, qty: e.qty, cost: e.price, buy: buys++ });
    }
  }
  return lots.map((l) => ({ ...l, out: l.sold ?? prices.weekEndPrice(l.symbol, weekStart, weekEnd), sold: l.sold !== undefined }));
}

export async function checkWeekGains(w: World, r: Rubric, leagueId: string, weekNumber: number) {
  const ev = await events(w, leagueId);
  const ms = (await w.sqlOwner.query<{ id: string; team1_user_id: string; team2_user_id: string | null; team1_gain: string | null; team2_gain: string | null; week_start: string; week_end: string }>(
    `select id, team1_user_id, team2_user_id, team1_gain, team2_gain, week_start, week_end from matchups where league_id = $1 and week_number = $2`, [leagueId, weekNumber])).rows;
  for (const m of ms) {
    for (const [uid, got] of [[m.team1_user_id, m.team1_gain], [m.team2_user_id, m.team2_gain]] as const) {
      if (!uid) continue;
      r.examined('W4');
      if (got === null) continue; // an unscored matchup is W1's finding, not W4's
      const exp = expectedWeekGain(w, ev, uid, instant(m.week_start), instant(m.week_end));
      r.w4Gaps.push(num(got) - exp);
      r.w4CentGaps.push(num(got) - Math.round(exp * 100) / 100);
      if (!near(exp, num(got), W4_TOLERANCE)) {
        r.fail({
          rule: 'W4', league: leagueId, week: weekNumber, user: uid, at: instant(m.week_end),
          what: `A manager's week ${weekNumber} dollar gain differs from the simulator's own calculation.`,
          expected: `$${money(exp)} (from the price world and the trade list)`, found: `$${money(num(got))} (stored on the matchup)`,
        });
      }
    }
  }
}

// ── W1 ────────────────────────────────────────────────────────────────────────────────────────
/**
 * W1: every matchup whose week has ended is scored, and scored once. Evidence: the audit table the
 * simulator's database carries (a trigger that records every write of a matchup's gains), and the
 * standings (they are incremented per scored matchup, so a second scoring shows as a count that is
 * too high): the wins, losses and ties of the league must add to two per scored matchup.
 */
export async function checkScoredOnce(w: World, r: Rubric, leagueId: string, now: number) {
  const ms = (await w.sqlOwner.query<{ id: string; week_number: number; team1_gain: string | null; team2_gain: string | null; week_end: string; team2_user_id: string | null; is_playoff: boolean | null }>(
    `select id, week_number, team1_gain, team2_gain, week_end, team2_user_id, is_playoff from matchups where league_id = $1`, [leagueId])).rows;
  const audit = (await w.sqlOwner.query<{ matchup_id: string; n: number; rewrites: number }>(
    `select matchup_id, count(*)::int n, count(*) filter (where old_gain1 is not null)::int rewrites from sim_audit_matchup group by matchup_id`)).rows;
  const byId = new Map(audit.map((a) => [a.matchup_id, a]));
  let scored = 0;
  for (const m of ms) {
    if (instant(m.week_end) >= now) continue; // its week has not ended
    r.examined('W1');
    const a = byId.get(m.id);
    if (m.team1_gain === null) {
      r.fail({ rule: 'W1', league: leagueId, week: m.week_number, what: `Week ${m.week_number}'s matchup was never scored although its week ended.`, expected: 'scored once', found: 'not scored' });
      continue;
    }
    if (m.team2_user_id !== null && m.team2_gain === null) {
      r.fail({ rule: 'W1', league: leagueId, week: m.week_number, what: `Week ${m.week_number}'s matchup was scored for one side only.`, expected: 'both sides scored', found: 'team 1 scored, team 2 not' });
      continue;
    }
    // standings count regular-season results only
    if (m.team2_user_id !== null && m.is_playoff !== true) scored++;
    if (a && (a.n > 1 || a.rewrites > 0)) {
      r.fail({ rule: 'W1', league: leagueId, week: m.week_number, what: `Week ${m.week_number}'s matchup was written more than once.`, expected: 'one scoring write', found: `${a.n} writes, ${a.rewrites} of them over an earlier score` });
    }
  }
  const st = (await w.sqlOwner.query<{ games: string }>(
    `select coalesce(sum(wins + losses + ties), 0)::text games from league_standings where league_id = $1`, [leagueId])).rows[0];
  r.examined('W1');
  if (!near(num(st.games), scored * 2, 1e-9)) {
    r.fail({ rule: 'W1', league: leagueId, what: 'The standings count a different number of results than there are scored matchups.', expected: `${scored * 2} results (two per scored matchup)`, found: `${st.games} results in the standings` });
  }
}

// ── J5 ────────────────────────────────────────────────────────────────────────────────────────
/** J5: a handler run answered with a server error although no fault was injected. */
export function checkNoServerError(r: Rubric, job: string, fn: string, status: number, at: number, faulted: boolean) {
  r.examined('J5');
  if (status >= 500 && !faulted) {
    r.fail({ rule: 'J5', at, what: `${job === 'app call' ? `A manager's call to ${fn}` : `Job ${job} (${fn})`} answered with a server error and no fault was injected.`, expected: 'a status under 500', found: `HTTP ${status}` });
  }
}

// ── S2 ────────────────────────────────────────────────────────────────────────────────────────
/**
 * S2: the season's record (league_seasons) has a champion and a runner-up, and they are the winner and
 * the loser of the final. The final is the matchup of the last playoff round in bracket position 1.
 */
export async function checkSeasonEnded(w: World, r: Rubric, leagueId: string) {
  r.examined('S2');
  const fail = (what: string, expected: string, found: string) => r.fail({ rule: 'S2', league: leagueId, what, expected, found });
  const final = (await w.sqlOwner.query<{ team1_user_id: string; team2_user_id: string; winner_user_id: string | null }>(
    `select team1_user_id, team2_user_id, winner_user_id from matchups where league_id = $1 and is_playoff
      order by playoff_round_number desc, bracket_position asc limit 1`, [leagueId])).rows[0];
  if (!final) return fail('The season has no final.', 'a final matchup', 'no playoff matchup');
  const rec = (await w.sqlOwner.query<{ champion_user_id: string | null; runner_up_user_id: string | null }>(
    `select champion_user_id::text, runner_up_user_id::text from league_seasons where league_id = $1`, [leagueId])).rows[0];
  if (!rec?.champion_user_id || !rec.runner_up_user_id) return fail('No champion and runner-up are recorded for the finished season.', 'both recorded', JSON.stringify(rec ?? null));
  if (!final.winner_user_id) return fail('The final has no winner.', 'a winner', 'none');
  if (![final.team1_user_id, final.team2_user_id].includes(final.winner_user_id)) {
    return fail("The final's winner did not play in it.", `${final.team1_user_id} or ${final.team2_user_id}`, final.winner_user_id);
  }
  const loser = final.winner_user_id === final.team1_user_id ? final.team2_user_id : final.team1_user_id;
  if (rec.champion_user_id !== final.winner_user_id || rec.runner_up_user_id !== loser) {
    fail("The recorded champion and runner-up are not the final's winner and loser.", `${final.winner_user_id} then ${loser}`, `${rec.champion_user_id} then ${rec.runner_up_user_id}`);
  }
}

// ── GATE ──────────────────────────────────────────────────────────────────────────────────────
/** GATE (a simulator expectation, not a RUBRIC.md rule): see Rest.gaps in harness.ts. One violation per different gap. */
export function checkGateway(r: Rubric, rest: { calls: string[]; gaps: string[] }) {
  r.examined('GATE', rest.calls.length);
  const times = new Map<string, number>();
  for (const g of rest.gaps) times.set(g, (times.get(g) ?? 0) + 1);
  for (const [gap, n] of times) {
    r.fail({ rule: 'GATE', what: 'The simulator could not answer a request as production would.', expected: 'every request is answered', found: `${gap} (${n} time${n === 1 ? '' : 's'})` });
  }
}

// ── READ ──────────────────────────────────────────────────────────────────────────────────────
/**
 * READ (a simulator expectation, not a RUBRIC.md rule): the week jobs of the 23-hour day read many stocks at once, and one by
 * one when they do not trust the answer. The prices come out the same, so only the run's own count shows it. No play sends a
 * spoiled answer, so there is no excuse for one.
 */
export function checkReadsTrusted(r: Rubric, run: { job: string; fn?: string; at: number; distrusted?: number }) {
  if (run.distrusted === undefined) return;
  r.examined('READ');
  if (run.distrusted) r.fail({ rule: 'READ', at: run.at, what: `Job ${run.job} (${run.fn}) did not trust a price answer for many stocks and read them one by one.`, expected: 'every answer trusted', found: `${run.distrusted} not trusted` });
}

// ── J6 ────────────────────────────────────────────────────────────────────────────────────────
/**
 * J6: no scheduled job's own SQL fails, whether the job is only SQL or its SQL posts to a handler (what
 * the handler then answers is J5's). The scheduler records a failed command and goes on, as pg_cron
 * does, so it has to be looked for here. One violation per job, with how often it failed.
 *
 * NOT COVERED: the rule's "unless a fault was injected for it". Nothing in the simulator injects a fault
 * into a job's SQL today (price_world.ts faults are the supplier's only), so every failure is reported.
 * An injector added later must be exempted here for the jobs and times it touched, no more.
 */
export function checkSqlJobs(r: Rubric, runs: JobRun[]) {
  const byJob = new Map<string, { n: number; bad: JobRun[] }>();
  for (const x of runs) {
    r.examined('J6');
    const e = byJob.get(x.job) ?? { n: 0, bad: [] };
    e.n++;
    if (x.kind === 'sql' && x.note?.startsWith('FAILED')) e.bad.push(x);
    byJob.set(x.job, e);
  }
  for (const [job, { n, bad }] of byJob) {
    if (!bad.length) continue;
    r.fail({ rule: 'J6', at: bad[0].at, what: `The scheduled job ${job} failed with a database error.`, expected: 'its SQL runs without an error',
      found: `${bad.length} of ${n} runs failed: ${bad[0].note!.replace(/^FAILED: /, '')}` });
  }
}
