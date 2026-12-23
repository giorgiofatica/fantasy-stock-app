/**
 * The claim rules of docs/testing/RUBRIC.md (not a test): C1 to C8.
 *
 * A league's claims are replayed from `sim_audit_claims` (world.ts), which keeps what the app's own tables
 * overwrite: every change to a claim and every state of the claim order, in the order they happened. Each
 * run is worked out again here from the written rules (docs/PRODUCT_RULES.md, "The waiver wire: daily
 * claims", and docs/plans/2026-11-18-stocks-tab.md, points 9 and 10), the picks and trades, and the price
 * world. It never calls claims-run/plan.ts: a check that shared its code would agree with its mistakes.
 *
 * `checkClaims` and `checkBlind` are pure, so claim_checks.test.ts can hand them broken rows.
 */
import type { World } from './world.ts';
import type { Rubric } from './rubric_checks.ts';
import { type Ledger, type LedgerRow, slotTakes } from './trading_checks.ts';

export interface Claim {
  id: string; user: string; symbol: string; sell: string | null; runDate: string; status: string; reason: string | null;
  /** The claim's place in its manager's own list while it waits (1 = first). */
  order: number | null;
  buy: string | null; sale: string | null;
}
export type ClaimEvent =
  | { at: number; claim: Claim | null; was: Claim | null }
  /** The whole claim order, front first. */
  | { at: number; line: string[] };
export interface Game { week: number; playoff: boolean; t1: string; t2: string | null; g1: number | null; g2: number | null; winner: string | null; /** When it was scored. */ at: number | null }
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
}
/** A place_claim or cancel_claim call a manager's own client made. */
export interface ClaimCall {
  at: number; user?: string; fn: string; symbol: string; ok: boolean; reason?: string;
  /** A placed claim's answer: how many claims it says wait, and all of it but that number and the claim's own values. */
  pending?: number; shape?: string;
}
/** What the checks ask of the price world. */
export interface ClaimTape {
  marketOpen(ms: number): boolean;
  /** The session on at `ms`. */
  sessionAt(ms: number): { date: string; open: number } | null;
  /** The first session that opens after `ms`. */
  nextSession(ms: number): { date: string; open: number };
  /** The stock's first real price of that day's session. A price of zero, or one that rounds to it, is none. */
  firstPrice(symbol: string, date: string): { at: number; price: number } | null;
  /** Did an injected fault break a request for this stock's price in [from, to]? */
  readBroken(symbol: string, from: number, to: number): boolean;
}

const MIN = 60_000;
/** A run fires each minute; the opening minute's price is there one minute after the open. */
const RUN_BY = 2 * MIN;
/** The longest a league's claims may wait for a price: the ten minutes trading is held (PRODUCT_RULES, 2026-11-23). */
const HOLD = 10 * MIN;
/** `failed` reasons this file works out for itself: allowed only when true at that claim's turn (RUBRIC.md, the C6 note). */
const WORKED_OUT = ['symbol_owned', 'not_owned', 'roster_full', 'no_proceeds', 'proceeds_unavailable', 'over_budget', 'no_eligible_slot'];
/** Never a reason to end a claim: without a real price it keeps waiting. */
const NEVER = ['no_price', 'invalid_price'];
/** Allowed when true, but not worked out here. */
const UNCHECKED = ['not_draftable', 'draft_not_completed', 'season_completed'];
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
    reason: x.reason as string | null, order: x.claim_order == null ? null : Number(x.claim_order), buy: x.buy_trade_id as string | null, sale: x.sell_trade_id as string | null,
  });
  const ev = await q<{ at: string; kind: string; now: Record<string, unknown> | null; was: Record<string, unknown> | null; line: string[] | null }>(
    `select at, kind, now, was, line from sim_audit_claims where league_id = $1 order by id`);
  const games = await q<Record<string, unknown>>(
    `select m.week_number week, coalesce(m.is_playoff, false) playoff, m.team1_user_id::text t1, m.team2_user_id::text t2, m.team1_gain g1, m.team2_gain g2, m.winner_user_id::text winner,
            (select max(a.at) from sim_audit_matchup a where a.matchup_id = m.id) at from matchups m where m.league_id = $1`);
  const n = (v: unknown) => (v == null ? null : Number(v));
  return {
    leagueId: L, ledger, gone, end,
    events: ev.map((e) => e.kind === 'line' ? { at: Date.parse(e.at), line: e.line ?? [] } : { at: Date.parse(e.at), claim: claim(e.now), was: claim(e.was) }),
    draftOrder: (await q<{ u: string }>(`select user_id::text u from league_draft_order where league_id = $1 order by position`)).map((x) => x.u),
    members: (await q<{ u: string; j: string }>(`select user_id::text u, joined_at j from league_members where league_id = $1`)).map((x) => ({ user: x.u, joined: Date.parse(x.j) })),
    games: games.map((g) => ({ week: Number(g.week), playoff: g.playoff === true, t1: String(g.t1), t2: g.t2 as string | null, g1: n(g.g1), g2: n(g.g2), winner: g.winner as string | null, at: g.at == null ? null : Date.parse(String(g.at instanceof Date ? g.at.toISOString() : g.at)) })),
    weeks: Number((await q<{ n: number }>(`select num_weeks n from leagues where id = $1`))[0].n),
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

// ── the standings, from the written rule (supabase/migrations/20261011000000_league_standings_ranked.sql, THE RULE) ──
/**
 * Best first: win percentage (a tie is half a win, a bye is no result); then the games among the tied
 * managers, if every pair of them met equally often, starting over inside each group that splits; then the
 * season's dollar gain; then who joined first. The larger dollar gain wins a
 * game; one level on dollars can still be won on percent, so there the stored winner is read.
 */
export function standings(games: Game[], members: ClaimBook['members'], throughWeek: number): string[] {
  const reg = games.filter((g) => !g.playoff && g.week <= throughWeek && g.g1 !== null);
  const met = reg.filter((g) => g.t2 !== null);
  const points = (g: Game, u: string) => (cents(g.g1!) !== cents(g.g2!) ? Number((g.g1! > g.g2!) === (g.t1 === u)) : g.winner === null ? 0.5 : Number(g.winner === u));
  const playedBy = (u: string) => met.filter((g) => g.t1 === u || g.t2 === u);
  const pct = (u: string) => { const gs = playedBy(u); return gs.length ? gs.reduce((s, g) => s + points(g, u), 0) / gs.length : 0; };
  const gain = (u: string) => reg.reduce((s, g) => s + (g.t1 === u ? cents(g.g1!) : g.t2 === u ? cents(g.g2!) : 0), 0);
  const joined = new Map(members.map((m) => [m.user, m.joined]));
  const groups = (us: string[], score: (u: string) => number): string[][] => {
    const by = new Map<number, string[]>();
    for (const u of us) { const k = Math.round(score(u) * 1e9); by.set(k, [...(by.get(k) ?? []), u]); }
    return [...by].sort((a, b) => b[0] - a[0]).map(([, v]) => v);
  };
  const untie = (us: string[]): string[] => {
    if (us.length < 2) return us;
    const among = met.filter((g) => us.includes(g.t1) && us.includes(g.t2!));
    const pairs = us.flatMap((a, i) => us.slice(i + 1).map((b) => among.filter((g) => [g.t1, g.t2].includes(a) && [g.t1, g.t2].includes(b)).length));
    if (pairs[0] > 0 && pairs.every((n) => n === pairs[0])) {
      const split = groups(us, (u) => among.filter((g) => g.t1 === u || g.t2 === u).reduce((s, g) => s + points(g, u), 0));
      if (split.length > 1) return split.flatMap(untie);
    }
    return [...us].sort((a, b) => gain(b) - gain(a) || joined.get(a)! - joined.get(b)! || (a < b ? -1 : 1));
  };
  return groups(members.map((m) => m.user), pct).flatMap(untie);
}

// ── one run, worked out from the rules ─────────────────────────────────────────────────────
interface Holding { qty: number; slot: string | null }
interface Verdict { claim: Claim; status: 'won' | 'lost' | 'failed' | 'void' | 'waiting'; why: string; /** For `failed`: every reason that was true. */ reasons: string[] }

/** What a manager holds, has spent and has sold but not spent, from the rows before `t`. */
function replay(L: Ledger, t: number) {
  const held = new Map<string, Map<string, Holding>>(), spent = new Map<string, number>(), sales = new Map<string, LedgerRow[]>();
  const of = (u: string) => held.get(u) ?? held.set(u, new Map()).get(u)!;
  const paid = new Set(L.rows.filter((e) => e.t < t && e.fundedBy).map((e) => e.fundedBy!));
  for (const e of L.rows) {
    if (e.t >= t) continue;
    spent.set(e.user, (spent.get(e.user) ?? 0) + (e.kind === 'sell' ? -1 : 1) * e.qty * e.price);
    if (e.kind === 'sell') {
      of(e.user).delete(e.symbol);
      if (!paid.has(e.id)) sales.set(e.user, [...(sales.get(e.user) ?? []), e]);
    } else of(e.user).set(e.symbol, { qty: e.qty, slot: e.slot });
  }
  return { of, spent, sales, ownerOf: (s: string) => [...held].find(([, h]) => h.has(s))?.[0] };
}

/**
 * Who gets what: the manager nearest the front who still has a claim waiting has the first claim in their
 * own list judged; one that fills sends them to the back at once; a claim that cannot be filled is passed over.
 * A claim `unknown` answers for ended for a reason this file cannot check, so it is passed over: what comes after
 * it is worked out as if that reason was true.
 */
export function workOut(L: Ledger, claims: Claim[], line: string[], t: number, price: (s: string) => number | null, unknown: (c: Claim) => boolean = () => false): { verdicts: Verdict[]; line: string[] } {
  const st = replay(L, t);
  const queue = [...line, ...[...new Set(claims.map((c) => c.user))].filter((u) => !line.includes(u)).sort()];
  const lists = new Map(queue.map((u) => [u, claims.filter((c) => c.user === u).sort((a, b) => (a.order ?? 99) - (b.order ?? 99))]));
  const wonBy = new Map<string, string>(), usedSale = new Set<string>();
  const verdicts: Verdict[] = [];
  for (let u = queue.find((x) => lists.get(x)!.length); u; u = queue.find((x) => lists.get(x)!.length)) {
    const c = lists.get(u)!.shift()!;
    const end = (status: Verdict['status'], why: string, reasons: string[] = []) => { verdicts.push({ claim: c, status, why, reasons }); };
    const mine = st.of(u);
    if (c.sell && usedSale.has(`${u}|${c.sell}`)) { end('void', `the sale of ${c.sell} already paid for an earlier claim`); continue; }
    if (wonBy.has(c.symbol)) { end('lost', `${wonBy.get(c.symbol)!.slice(-2)} was served first`); continue; }
    if (unknown(c)) { end('failed', 'for a reason not checked here'); continue; }
    const p = price(c.symbol), sp = c.sell ? price(c.sell) : 0;
    if (p === null || sp === null) { end('waiting', `${p === null ? c.symbol : c.sell} has no price yet`); continue; }
    // every refusal that is true of this buy, not only the first: the app may name any of them
    const no = new Map<string, string>();
    if (st.ownerOf(c.symbol)) no.set('symbol_owned', `${c.symbol} already has an owner`);
    const drop = c.sell ? mine.get(c.sell) : undefined;
    if (c.sell && !drop) no.set('not_owned', `they no longer hold ${c.sell}`);
    const left = new Map(mine);
    if (c.sell) left.delete(c.sell);
    const brings = drop ? cents(drop.qty * sp) / 100 : 0;
    const freed = st.sales.get(u) ?? [];
    let qty = 1, slot: string | null = null;
    if (left.size >= L.rounds) no.set('roster_full', 'the roster is full');
    if (L.mode === 'fixed_notional') {
      const cash = c.sell ? brings : freed[0]?.total;
      // `proceeds_unavailable` is about a sale the buy named, and a claim names none but its own: never true here
      if (cash === undefined) no.set('no_proceeds', 'no sale pays for it');
      else qty = cash / p;
    } else if (L.mode === 'budget_cap' && cents((st.spent.get(u) ?? 0) - brings + p) > cents(L.budget ?? 0)) {
      no.set('over_budget', `it costs ${usd(p)}, over their budget`);
    }
    if (L.slots.length) {
      const free = L.slots.find((s) => slotTakes(s, p) && [...left.values()].filter((h) => h.slot === s.id).length < s.count);
      if (free) slot = free.id;
      else no.set('no_eligible_slot', `no free slot takes a stock at ${usd(p)}`);
    }
    if (no.size) { end('failed', [...new Set(no.values())].join(', and '), [...no.keys()]); continue; }
    end('won', 'first in line who could have it');
    if (c.sell) { mine.delete(c.sell); usedSale.add(`${u}|${c.sell}`); } else if (L.mode === 'fixed_notional') st.sales.set(u, freed.slice(1));
    mine.set(c.symbol, { qty, slot });
    st.spent.set(u, (st.spent.get(u) ?? 0) - brings + qty * p);
    wonBy.set(c.symbol, u);
    queue.splice(queue.indexOf(u), 1);
    queue.push(u);
  }
  return { verdicts, line: queue };
}

// ── C1, C2, C4 to C8 ───────────────────────────────────────────────────────────────────────
export function checkClaims(r: Rubric, B: ClaimBook, calls: ClaimCall[], tape: ClaimTape) {
  const league = B.leagueId;
  const fail = (rule: string, at: number, what: string, expected: string, found: string, user?: string) => r.fail({ rule, league, user, at, what, expected, found });
  const broken = (cs: Claim[], from: number, to: number) => cs.some((c) => [c.symbol, c.sell].some((x) => x && tape.readBroken(x, from, to)));
  const firstPrice = (x: string, date: string) => { const p = tape.firstPrice(x, date); return p && cents(p.price) > 0 ? p : null; };
  const waiting = new Map<string, Claim>();
  const placed: Array<{ at: number; user: string; symbol: string; /** claims this manager then had waiting */ mine: number; /** other managers waiting for the same stock */ others: number }> = [];
  const trades = new Map(B.ledger.rows.map((e) => [e.id, e]));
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
      const n = [...waiting.values()].filter((c) => c.user === claim.user).length;
      placed.push({ at: e.at, user: claim.user, symbol: claim.symbol, mine: n, others: [...waiting.values()].filter((c) => c.user !== claim.user && c.symbol === claim.symbol).length });
      r.examined('C7');
      if (n > 5) fail('C7', e.at, 'A manager had more than five claims waiting.', 'at most 5', String(n), claim.user);
      continue;
    }
    if (was && !claim) {
      gone(e.at, was);
      waiting.delete(was.id);
      continue;
    }
    if (!was || !claim) continue;
    if (was.status !== 'pending') {
      if (claim.status !== was.status) fail('C6', e.at, `The claim on ${claim.symbol} ended twice.`, `${was.status}, for good`, claim.status, claim.user);
      continue;
    }
    if (claim.status === 'pending') {
      if (claim.runDate !== was.runDate) {
        r.examined('C2');
        const s = tape.nextSession(Date.parse(`${was.runDate}T00:00:00Z`));
        if (!broken([claim], s.open, s.open + HOLD)) fail('C2', e.at, `The claim on ${claim.symbol} did not run on its day and was moved.`, `run at the opening on ${was.runDate}`, `moved to ${claim.runDate}`, claim.user);
      }
      waiting.set(claim.id, claim);
      continue;
    }
    if (claim.status === 'cancelled') { r.examined('C6'); waiting.delete(claim.id); continue; }

    // ── a run: everything that ended at this one moment ────────────────────────────────────────
    const ended = new Map<string, Claim>();
    let j = i, after: string[] | null = null;
    for (; j < B.events.length && B.events[j].at === e.at; j++) {
      const x = B.events[j];
      if ('line' in x) after = x.line; // the last one is what the run left
      // (a claim still waiting here only moved up its manager's list)
      else if (x.was?.status === 'pending' && x.claim && x.claim.status !== 'pending') {
        if (x.claim.reason === 'missed_run') { missed(x.at, x.claim); waiting.delete(x.claim.id); } else ended.set(x.claim.id, x.claim);
      }
      else if (x.was && !x.claim) gone(x.at, x.was);
    }
    // (with nothing but claims whose day passed there was no run, so a new order here is judged like any other)
    if (ended.size) run(e.at, ended, after ?? line ?? []);
    else if (after) orderSet(e.at, after);
    for (const id of ended.keys()) waiting.delete(id);
    line = after ?? line;
    i = j - 1;
  }

  // nothing may still wait once its opening has passed
  for (const c of waiting.values()) {
    r.examined('C6');
    const s = tape.nextSession(Date.parse(`${c.runDate}T00:00:00Z`));
    if (B.end >= s.open + RUN_BY && !broken([c], s.open, B.end) && [c.symbol, c.sell].every((x) => !x || firstPrice(x, c.runDate))) {
      fail('C6', B.end, `The claim on ${c.symbol} is still waiting after its opening, for no reason the rules name.`, `ended at the opening on ${c.runDate}`, 'still waiting', c.user);
    }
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
  /** Its day passed without a run. Nobody has ruled how such a claim ends (C6's note), so its ending is not judged; the run that never came is C2's. */
  function missed(at: number, c: Claim) {
    notJudged(at, c);
    r.examined('C2');
    const s = tape.nextSession(Date.parse(`${c.runDate}T00:00:00Z`));
    if (!broken([c], s.open, s.open + HOLD)) fail('C2', at, `The claim on ${c.symbol} did not run on its day.`, `run at the opening on ${c.runDate}`, 'no run that day', c.user);
  }
  function notJudged(at: number, c: Claim) {
    r.notes.push(`C6 was not judged for the claim on ${c.symbol} that ended ${c.status} (${c.reason}) at ${iso(at)}: ${UNCHECKED.includes(c.reason ?? '') ? 'this check cannot tell whether that was so' : 'the rules do not say whether a claim may end that way'}.`);
  }
  function run(at: number, ended: Map<string, Claim>, now: string[]) {
    const claims = [...ended.keys()].map((id) => waiting.get(id)!).filter(Boolean);
    const s = tape.sessionAt(at);
    // C2: at its day's opening, unless a price the league needs was late
    r.examined('C2', ended.size);
    const wants = [...new Set(claims.flatMap((c) => [c.symbol, c.sell]).filter((x): x is string => !!x))];
    if (!s) return fail('C2', at, `${ended.size} claims were processed while the market was closed.`, 'claims run when the market opens', iso(at));
    const prices = new Map(wants.map((x) => [x, firstPrice(x, s.date)]));
    const late = wants.some((x) => (prices.get(x)?.at ?? Infinity) > s.open + HOLD) || broken(claims, s.open, at);
    const by = late ? s.open + HOLD + RUN_BY : Math.max(s.open, ...wants.map((x) => prices.get(x)!.at)) + RUN_BY;
    if (at > by) fail('C2', at, `${ended.size} claims were processed long after the opening.`, `by ${iso(by)}`, iso(at));
    for (const c of claims) if (c.runDate !== s.date) fail('C2', at, `The claim on ${c.symbol} ran on the wrong day.`, c.runDate, s.date, c.user);
    // C6: every claim due is in the run
    for (const c of waiting.values()) {
      if (c.runDate > s.date || ended.has(c.id)) continue;
      fail('C6', at, `The claim on ${c.symbol} was left out of its run.`, 'ended with the others', 'still waiting', c.user);
    }
    // C4: the order the run started from
    const week = scoredThrough(at);
    if (week > resetThrough) {
      const want = resetTo(week);
      fail('C4', at, `Claims ran before the order was reset after week ${week}.`, short(want), short(line ?? []));
      resetThrough = week;
    }
    // C4 and C6: who got what
    const unknown = (c: Claim) => { const got = ended.get(c.id)!; return got.status === 'failed' && UNCHECKED.includes(got.reason ?? ''); };
    const mine = workOut(B.ledger, claims, line ?? [], at, (x) => { const p = prices.get(x); return p && p.at <= at ? p.price : null; }, unknown);
    r.examined('C4', mine.verdicts.length);
    const off = mine.verdicts.filter((v) => {
      const got = ended.get(v.claim.id)!, why = got.reason ?? '';
      return got.status !== v.status || (v.status === 'failed' && (NEVER.includes(why) || (WORKED_OUT.includes(why) && !v.reasons.includes(why))));
    });
    const unruled = mine.verdicts.filter((v) => !off.includes(v) && v.status === 'failed' && !WORKED_OUT.includes(ended.get(v.claim.id)!.reason ?? ''));
    for (const v of unruled) notJudged(at, ended.get(v.claim.id)!);
    r.examined('C6', mine.verdicts.length - unruled.length);
    if (off.length) {
      // the first one is the cause; the ones after it may only follow from it
      const v = off[0], got = ended.get(v.claim.id)!;
      const order = ['won', 'lost'].includes(v.status) && ['won', 'lost'].includes(got.status);
      fail(order ? 'C4' : 'C6', at, `The claim on ${v.claim.symbol} did not end as the rules say${off.length > 1 ? ` (and ${off.length - 1} after it)` : ''}.`, `${v.status}: ${v.why}`, `${got.status}${got.reason ? `: ${got.reason}` : ''}`, v.claim.user);
    } else {
      if (!same(now, mine.line)) fail('C4', at, 'The claim order after the run is not the order the fills left.', short(mine.line), short(now));
    }
    // C5 and C8, claim by claim
    const paid = new Set([...ended.values()].filter((c) => c.status === 'won' && c.sale).map((c) => c.sale!));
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
        const t = id ? trades.get(id) : undefined, p = prices.get(sym);
        if (!t || !p || cents(t.price) !== cents(p.price)) {
          fail('C8', at, `A claim's ${side} of ${sym} did not fill at the stock's first price of the session.`, p ? `${usd(p.price)}, its price at ${iso(p.at)}` : 'no fill: it had no price', t ? usd(t.price) : 'no trade', c.user);
        }
      }
    }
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
