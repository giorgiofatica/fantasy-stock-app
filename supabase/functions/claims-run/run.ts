// claims-run's run: which leagues, in what order, and what the job reports. The I/O is injected
// (deps.ts wires the real clients), so run.test.ts drives every path hermetically.
//
// A league's first pass of the trading day is its OPEN pass (it writes the claims_runs row); every later
// one that day is a WAIT pass, over the claims the open pass left waiting. One post does both.
//
// PRICES. The 9:30 opening (`regular`) reads the opening print league by league, on every attempt, as it
// always has. Every other pass reads ONCE, before its league loop, for all its leagues' stocks
// (readPassPrices), so one stock has one price in a pass and a sale is priced from the same read as its buy.
//
// PER LEAGUE, at most MAX_ATTEMPTS rounds of: read (claims_run_state + the ledger), price, plan
// (plan.ts), commit (commit_claims_run: ONE transaction, all or nothing). A commit that refuses tells
// us why, and the next round re-reads and re-plans:
//   already_ran                  another overlapping run committed this league: done, not an error.
//   window_closed                the window closed under a wait pass: nothing written, the claims are
//                                carried to the next opening. Not an error, not work.
//   claims_changed/order_changed a cancel, a reorder (claim_order), another pass or the weekly reset
//                                landed between read and commit.
//   step_refused + ledger_changed  a live trade or a rule edit landed: re-read, re-validate.
//   step_refused + season_completed | draft_not_completed | league_not_found
//                                every due claim fails with that reason (the buy path's own refusal).
//   step_refused + any other refusal (not_a_member, proceeds_unavailable, ...)
//                                that ONE claim fails with it; the rest are re-planned.
//   bad_plan                     our bug: the league is reported failed and retried next minute.
// One league's failure never stops another's (CLAUDE.md, partial-state family: per participant).
//
// WHAT THE JOB REPORTS (CLAUDE.md "success signals"): runJob writes one 'running' and one terminal
// status on every path, a throw included. work = the claims this run ENDED; a claim still waiting is not
// work, so a pass that ends none never replaces a same-day failure or an earlier result (job-status.ts).
//   success "market not open" / "no claims due" (work 0)   nothing to do, nothing waiting
//   success "committed N; deferred D ... waiting W claims" how many wait, and why
//   failed  "... failed L"                                 any league failed (read, commit, bug)
//   failed  "... late"                                     an OPEN pass committed after the hold lifted
//                                                          (open + 10 min): the plan says a late run
//                                                          is surfaced, not hidden
//   failed  "... price reads failed" / "... reads behind"  a stock a waiting claim needs: its read
//                                                          failed, or a cap has left it unread 5 minutes.
//                                                          The claims wait; the fault is ours
// A deferred league (a price not printed yet) is not a failure: the next minute's post retries it,
// and the hold keeps live trading closed meanwhile, for at most 10 minutes.
// Verify by DATA, never by this status: claims_runs has a row per league-day, with its wait passes and bad
// passes; a claim due that day is terminal or stage 'waiting'; trades holds the winners' rows.
import { type JobRun, type JobStatusWriter, runJob } from '../_shared/run-job.ts';
import { Q_AGE_MS } from '../_shared/price-state.ts';
import { type DraftRow, type LeagueRow, type SlotRow } from '../record-trade/commit.ts';
import { type TradeRow } from '../_shared/draft-validation.ts';
import {
  type CurrentPriceRequest, type CurrentPrices, type LeagueReads, newReadBudget, type PriceFact, readOrder, stocksOf, type WaitDetail, waitDetail,
} from './current-price.ts';
import { type ClaimRow, type CommitPlan, HOLD_MS, type OrderRow, planLeague, type WaitReason } from './plan.ts';
import { currentPriceRule, type Pass, priceRule, type RunSchedule } from './price-rule.ts';

export { HOLD_MS };

export const MAX_ATTEMPTS = 4;

/** Refusals from record_trade_atomic that close the WHOLE league, not one claim. */
export const LEAGUE_REFUSALS = new Set(['season_completed', 'draft_not_completed', 'league_not_found']);

export type R<T> = { ok: true; value: T } | { ok: false; error: string };

export interface RunDay {
  open: boolean;
  sessionDate: string | null;
  /** The window's opening instant. */
  sessionOpenMs: number | null;
  /** Leagues with claims due and no pass yet today. */
  due: string[];
  /** Leagues whose open pass has run and that still have claims due. */
  waiting: string[];
  /** The schedule and the regular session. Never null on an open day (deps.ts fails the read). */
  schedule: RunSchedule | null;
}

export interface LeagueState {
  alreadyRan: boolean;
  claims: ClaimRow[];
  order: OrderRow[];
  /** What the league's last pass of the day left (current-price.ts). */
  detail?: Partial<WaitDetail>;
}

export interface Ledger {
  league: LeagueRow;
  seasonEnd: Date | null;
  picks: DraftRow[];
  trades: TradeRow[];
  slots: SlotRow[];
  draftable: Set<string>;
  eligibility: Map<string, Set<string>>;
  heldEligibility?: Map<string, Set<string>>;
  /** Budget leagues: PlanInput.savedPrices. Empty when the read failed (then nothing is known to have room). */
  savedPrices?: Map<string, number>;
}

export interface Prices {
  prices: Map<string, number>;
  /** symbol -> where its price came from and when. */
  facts?: Map<string, PriceFact>;
  /** Symbols whose price REQUEST failed (not "no price"): never read as a missing price early. */
  fetchFailed: Set<string>;
  /** Symbols nobody asked for: a cap, or a claim that arrived after the pass's read. Not "no price" either. */
  notRead?: Set<string>;
}

export type CommitReply =
  | { ok: true; won: number; lost: number; failed: number; missed: number; void?: number }
  | { ok: false; reason: string; refusal?: string; claim_id?: string; detail?: unknown };

export interface RunDeps {
  now(): Date;
  runDay(): Promise<R<RunDay>>;
  leagueState(leagueId: string, runDate: string): Promise<R<LeagueState>>;
  ledger(leagueId: string, claims: ClaimRow[]): Promise<R<Ledger>>;
  /** The 9:30 opening's prices. */
  prices(symbols: string[], sessionDate: string, sessionOpenMs: number): Promise<R<Prices>>;
  /** Every other pass's. */
  currentPrices(req: CurrentPriceRequest): Promise<R<CurrentPrices>>;
  commit(leagueId: string, runDate: string, plan: CommitPlan): Promise<R<CommitReply>>;
  log?: (msg: string, detail?: unknown) => void;
}

/** What a pass left undone for one league. */
interface Left {
  waiting: Record<WaitReason, number>;
  /** When its longest waiting claim began to wait. */
  oldestMs: number | null;
  /** Stocks its waiting claims need: the read failed; a cap has left it unread too long. */
  readsFailed: string[];
  readsBehind: string[];
}

export type LeagueResult =
  | ({ league_id: string; result: 'committed'; pass: Pass; won: number; lost: number; failed: number; missed: number; void: number; late: boolean } & Left)
  | { league_id: string; result: 'already_ran' | 'nothing_pending' | 'closed' }
  | { league_id: string; result: 'deferred'; missing: string[]; readsFailed: string[] }
  | { league_id: string; result: 'failed'; error: string };

export interface RunResult extends Record<string, unknown> {
  ok: boolean;
  session_date: string | null;
  leagues: LeagueResult[];
}

/** One pass's prices, as every league of the pass sees them. */
interface PassPrices extends Prices {
  readAtMs: number;
}
type PricesFor = (claims: ClaimRow[]) => Promise<PassPrices>;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The 9:30 opening: the opening print, read for one league on every attempt. */
function openingPrices(deps: RunDeps, leagueId: string, day: { date: string; openMs: number }): PricesFor {
  return async (claims) => {
    const symbols = stocksOf(claims);
    const readAtMs = deps.now().getTime();
    const pr = await deps.prices(symbols, day.date, day.openMs);
    if (pr.ok) return { ...pr.value, readAtMs };
    // What a missing or failed price does is decided in ONE place, plan.ts onMissingPrice: a failed
    // request makes every symbol "request failed", never "no price".
    deps.log?.('price read failed', { league_id: leagueId, error: pr.error });
    return { prices: new Map(), fetchFailed: new Set(symbols), readAtMs };
  };
}

/**
 * Every other pass: ONE read of the current price, for all the stocks of all its leagues, the ones the
 * last pass left unread first. Reused by every league and every attempt, with one exception: a live quote
 * counts for Q_AGE_MS. When a league is about to be planned with one older than that, all its quoted stocks
 * are read again (all, so that a sale and its buy still come from one read).
 */
async function readPassPrices(deps: RunDeps, schedule: RunSchedule, leagues: LeagueReads[]): Promise<PricesFor> {
  const budget = newReadBudget();
  const readAtMs = deps.now().getTime();
  const got = { prices: new Map<string, number>(), facts: new Map<string, PriceFact>(), fetchFailed: new Set<string>(), notRead: new Set<string>() };
  const asked = new Set<string>();
  const read = async (symbols: string[]) => {
    if (symbols.length === 0) return;
    let r: R<CurrentPrices>;
    try {
      r = await deps.currentPrices({ symbols, rule: currentPriceRule(schedule, deps.now().getTime()), sessionOpenMs: schedule.regularOpenMs, budget });
    } catch (e) {
      r = { ok: false, error: errorText(e) };
    }
    if (!r.ok) deps.log?.('price read failed', { stocks: symbols.length, error: r.error });
    for (const s of symbols) {
      asked.add(s);
      for (const old of Object.values(got)) old.delete(s);
      if (!r.ok || r.value.fetchFailed.has(s)) got.fetchFailed.add(s);
      else if (r.value.notRead.has(s)) got.notRead.add(s);
      else if (r.value.prices.has(s)) {
        got.prices.set(s, r.value.prices.get(s)!);
        got.facts.set(s, r.value.facts.get(s)!);
      }
    }
  };
  await read(readOrder(leagues, readAtMs));
  return async (claims) => {
    const symbols = stocksOf(claims);
    const quoted = symbols.filter((s) => got.facts.get(s)?.source === 'quote_mid');
    const nowMs = deps.now().getTime();
    if (quoted.some((s) => nowMs - (got.facts.get(s)!.atMs ?? 0) > Q_AGE_MS)) await read(quoted);
    return { ...got, notRead: new Set([...got.notRead, ...symbols.filter((s) => !asked.has(s))]), readAtMs };
  };
}

export async function runLeague(
  deps: RunDeps, leagueId: string, day: { date: string; openMs: number },
  how: { pass: Pass; schedule: RunSchedule; pricesFor: PricesFor; /** The state the pass's price read was made from: the first attempt's. */ state?: LeagueState },
): Promise<LeagueResult> {
  const forced = new Map<string, string>();
  let forcedLeague: string | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const st: R<LeagueState> = attempt === 1 && how.state ? { ok: true, value: how.state } : await deps.leagueState(leagueId, day.date);
    if (!st.ok) return { league_id: leagueId, result: 'failed', error: `state: ${st.error}` };
    if (how.pass === 'open' && st.value.alreadyRan) return { league_id: leagueId, result: 'already_ran' };
    if (st.value.claims.length === 0) return { league_id: leagueId, result: 'nothing_pending' };
    const { claims, order } = st.value;

    const ld = await deps.ledger(leagueId, claims);
    if (!ld.ok) return { league_id: leagueId, result: 'failed', error: `ledger: ${ld.error}` };

    const got: PassPrices = forcedLeague ? { prices: new Map(), fetchFailed: new Set(), readAtMs: deps.now().getTime() } : await how.pricesFor(claims);

    const nowMs = deps.now().getTime();
    const planned = planLeague({
      ...ld.value,
      runDate: day.date,
      pass: how.pass,
      rule: priceRule(how.pass, how.schedule, nowMs),
      sessionOpenMs: day.openMs,
      nowMs,
      claims,
      order,
      prices: got.prices,
      facts: got.facts,
      fetchFailed: got.fetchFailed,
      forced,
      forcedLeague,
    });
    if (planned.kind === 'defer') {
      return { league_id: leagueId, result: 'deferred', missing: planned.missing, readsFailed: planned.missing.filter((s) => got.fetchFailed.has(s)) };
    }

    const why = new Map(planned.plan.outcomes.filter((o) => o.status === 'wait').map((o) => [o.claim_id, o.why!]));
    const waiting = claims.filter((c) => why.has(c.id));
    const left = waitDetail({ claims, detail: st.value.detail ?? {} }, waiting, got, got.readAtMs);
    const c = await deps.commit(leagueId, day.date, {
      ...planned.plan,
      pass: how.pass,
      ...(how.pass === 'wait' ? { bad_pass: left.failed.length + left.behind.length > 0 } : {}),
      ...(how.pass === 'wait' || waiting.length > 0 ? { wait_detail: left.detail } : {}),
    });
    if (!c.ok) return { league_id: leagueId, result: 'failed', error: `commit: ${c.error}` };
    const reply = c.value;
    if (reply.ok) {
      const count = (w: WaitReason) => [...why.values()].filter((x) => x === w).length;
      return {
        league_id: leagueId, result: 'committed', pass: how.pass,
        won: reply.won, lost: reply.lost, failed: reply.failed, missed: reply.missed, void: reply.void ?? 0,
        late: how.pass === 'open' && deps.now().getTime() >= day.openMs + HOLD_MS,
        waiting: { price: count('price'), claim_ahead: count('claim_ahead'), own_claim: count('own_claim') },
        oldestMs: waiting.length ? Math.min(...waiting.map((w) => (w.waiting_since ? Date.parse(w.waiting_since) : nowMs))) : null,
        readsFailed: left.failed, readsBehind: left.behind,
      };
    }
    deps.log?.(`commit refused on attempt ${attempt}/${MAX_ATTEMPTS}`, { league_id: leagueId, ...reply });
    switch (reply.reason) {
      case 'already_ran':
        return { league_id: leagueId, result: 'already_ran' };
      case 'window_closed':
        return { league_id: leagueId, result: 'closed' };
      case 'claims_changed':
      case 'order_changed':
        continue;
      case 'step_refused': {
        const refusal = reply.refusal ?? 'unhandled';
        if (refusal === 'ledger_changed') continue;
        if (LEAGUE_REFUSALS.has(refusal)) {
          forcedLeague = refusal;
          continue;
        }
        if (!reply.claim_id || forced.has(reply.claim_id)) {
          return { league_id: leagueId, result: 'failed', error: `step refused: ${refusal}` };
        }
        forced.set(reply.claim_id, refusal);
        continue;
      }
      default:
        return { league_id: leagueId, result: 'failed', error: `commit refused: ${reply.reason}` };
    }
  }
  return { league_id: leagueId, result: 'failed', error: `no commit after ${MAX_ATTEMPTS} attempts` };
}

/** One league, and whatever it throws is its own. */
async function guarded(leagueId: string, run: () => Promise<LeagueResult>): Promise<LeagueResult> {
  try {
    return await run();
  } catch (e) {
    return { league_id: leagueId, result: 'failed', error: errorText(e) };
  }
}

/** The passes that share one read: every wait pass, and the open passes of an evening opening. */
async function sharedPasses(
  deps: RunDeps, leagues: Array<{ id: string; pass: Pass }>, day: { date: string; openMs: number }, schedule: RunSchedule,
): Promise<LeagueResult[]> {
  if (leagues.length === 0) return [];
  // The states first: they say which stocks to read, and which of them the last pass left unread.
  const states = new Map<string, R<LeagueState>>();
  for (const { id } of leagues) {
    try {
      states.set(id, await deps.leagueState(id, day.date));
    } catch (e) {
      states.set(id, { ok: false, error: errorText(e) });
    }
  }
  const readable = leagues.flatMap(({ id, pass }) => {
    const st = states.get(id)!;
    return st.ok && !(pass === 'open' && st.value.alreadyRan) ? [{ claims: st.value.claims, detail: st.value.detail ?? {} }] : [];
  });
  const pricesFor = await readPassPrices(deps, schedule, readable);
  const out: LeagueResult[] = [];
  for (const { id, pass } of leagues) {
    const st = states.get(id)!;
    out.push(st.ok
      ? await guarded(id, () => runLeague(deps, id, day, { pass, schedule, pricesFor, state: st.value }))
      : { league_id: id, result: 'failed', error: `state: ${st.error}` });
  }
  return out;
}

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

export async function runClaims(deps: RunDeps): Promise<JobRun<RunResult>> {
  const out: RunResult = { ok: false, session_date: null, leagues: [] };
  const read = await deps.runDay();
  if (!read.ok) {
    return { outcome: { status: 'failed', attempt: 1, message: `run day read failed: ${read.error}` }, response: out };
  }
  const { open, sessionDate, sessionOpenMs, due, waiting, schedule } = read.value;
  out.session_date = sessionDate;
  if (!open || !sessionDate || sessionOpenMs == null) {
    out.ok = true;
    return { outcome: { status: 'success', attempt: 1, work: 0, message: 'market not open' }, response: out };
  }
  if (!schedule) {
    return { outcome: { status: 'failed', attempt: 1, message: 'run day read failed: no schedule' }, response: out };
  }
  if (due.length === 0 && waiting.length === 0) {
    out.ok = true;
    return { outcome: { status: 'success', attempt: 1, work: 0, message: 'no claims due' }, response: out };
  }

  const day = { date: sessionDate, openMs: sessionOpenMs };
  // The wait passes start one league further on each minute, so a run the platform stops partway does not
  // leave the same leagues out every time.
  const from = waiting.length ? Math.floor(deps.now().getTime() / 60_000) % waiting.length : 0;
  const waits = [...waiting.slice(from), ...waiting.slice(0, from)].map((id) => ({ id, pass: 'wait' as const }));
  if (schedule.schedule === 'regular') {
    // The 9:30 opening first: live trading is held until each of these commits.
    for (const id of due) {
      out.leagues.push(await guarded(id, () => runLeague(deps, id, day, { pass: 'open', schedule, pricesFor: openingPrices(deps, id, day) })));
    }
    out.leagues.push(...await sharedPasses(deps, waits, day, schedule));
  } else {
    out.leagues.push(...await sharedPasses(deps, [...due.map((id) => ({ id, pass: 'open' as const })), ...waits], day, schedule));
  }

  const committed = out.leagues.filter((l) => l.result === 'committed');
  const failed = out.leagues.filter((l) => l.result === 'failed');
  const deferred = out.leagues.filter((l) => l.result === 'deferred');
  const late = committed.filter((l) => l.late);
  const ended = (l: typeof committed[number]) => l.won + l.lost + l.failed + l.missed + l.void;
  const did = committed.filter((l) => l.pass === 'open' || ended(l) > 0); // a wait pass that ends nothing is only the heartbeat
  const stillWaiting = committed.filter((l) => l.oldestMs !== null);
  const sum = (of: (l: typeof committed[number]) => number) => committed.reduce((n, l) => n + of(l), 0);
  const { price, claim_ahead, own_claim } = { price: sum((l) => l.waiting.price), claim_ahead: sum((l) => l.waiting.claim_ahead), own_claim: sum((l) => l.waiting.own_claim) };
  const readsFailed = new Set([...committed, ...deferred].flatMap((l) => l.readsFailed)).size;
  const readsBehind = new Set(committed.flatMap((l) => l.readsBehind)).size;
  const message = `committed ${did.length}; deferred ${deferred.length}; failed ${failed.length}` +
    (late.length ? `; late ${late.length} (after the hold lifted)` : '') +
    ` of ${due.length + waiting.length} due` +
    (stillWaiting.length
      ? `; waiting ${price + claim_ahead + own_claim} claims in ${stillWaiting.length} leagues ` +
        `(price ${price}, claim ahead ${claim_ahead}, own claim ${own_claim}; oldest since ${hhmm(Math.min(...stillWaiting.map((l) => l.oldestMs!)))} UTC)`
      : '') +
    (readsFailed ? `; price reads failed: ${readsFailed} stocks` : '') +
    (readsBehind ? `; price reads behind: ${readsBehind} stocks` : '');
  out.ok = failed.length === 0 && late.length === 0 && readsFailed === 0 && readsBehind === 0;
  return {
    outcome: { status: out.ok ? 'success' : 'failed', attempt: 1, work: sum(ended), message },
    response: out,
  };
}

export function runClaimsJob(deps: RunDeps, write: JobStatusWriter): Promise<RunResult> {
  return runJob<RunResult>({
    attempt: 1,
    write,
    body: () => runClaims(deps),
    onThrow: (e): Promise<JobRun<RunResult>> => {
      const name = e instanceof Error ? e.name : 'error';
      return Promise.resolve({
        outcome: { status: 'failed', attempt: 1, message: `unhandled: ${name}` },
        response: { ok: false, session_date: null, leagues: [], error: name },
      });
    },
  });
}
