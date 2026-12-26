// record-trade — server-side post-draft add/drop for the in-house simulator
// (Phase 3, DR-001 / SIMULATOR_MIGRATION_SPEC). Replaces the removed
// place-order broker path; TradeModal (mobile + web) submits here.
//
// ADD ('buy'): validates like a draft pick minus the turn check — symbol not
//   owned anywhere in the league, price + category eligibility fit an
//   unfilled slot (Phase 4: category checks LIVE), fill fits remaining budget
//   (budget_cap), roster not full — then fills at the current app-key quote.
//   Quantity is server-computed per stake mode (fractional for
//   fixed_notional); the client's quantity input is NOT trusted.
//
//   fixed_notional (2026-09-29): a buy reinvests the SALE PROCEEDS of the
//   slot it fills, not a fresh notional stake — see fixedNotionalFunding /
//   resolveFunding in ../_shared/draft-validation.ts and the migration header
//   at supabase/migrations/20261006000000_trades_funded_by_trade_id.sql. The
//   caller may name which of their own open sales to reinvest via
//   `sold_trade_id`; omitted = server default (oldest unclaimed, FIFO).
//
//   Slotted leagues (price_tiers / category; 2026-10-06, "Replace in the same
//   tier"): a buy must fit a FREE slot by its price and takes it (written to
//   trades.slot_id through record_trade_atomic); selling frees that stock's
//   slot; the tier is set by the ENTRY price and never moves. Refusal is
//   no_eligible_slot + `price` + `open_slots` (the slots that still have room).
//   See userSlotOccupancy in ../_shared/draft-validation.ts.
//
// DROP ('sell'): legal iff the caller's net position is > 0; always sells the
//   ENTIRE position at the current quote, freeing the symbol league-wide.
//
// SWAP ('swap', 2026-12-17; swap.ts, docs/plans/2026-12-17-sell-and-buy-in-one-go.md): sell one
//   holding and buy another stock on one confirm. { action:'swap', league_id, symbol, sell_symbol }:
//   `symbol` is the stock to BUY; the two must differ (400). Both happen or neither does. It passes
//   every gate a buy passes, in the same order (one unit of the minute limit), then: the caller holds
//   sell_symbol; both live prices; the sale, then the buy on the ledger after it; the market re-check;
//   both rows in ONE call to public.record_swap (20261227000000). Answers { ok, trade, sale, slot? },
//   `trade` being the buy, or the refused half's own refusal. Nothing else in the body is read.
//
// PREVIEW ('preview'): read-only. Returns the caller's fixed_notional funding
//   state for the league (open sale proceeds + unfilled-slot count + the
//   league's stake) so a client can build the "reinvest which sale?" picker
//   without re-deriving the walk itself. No vendor call, no write. Other
//   stake modes get an empty/zero shape back. For slotted leagues it also
//   returns `slots` (the caller's slot map: each slot + the symbols held in it
//   + free capacity), `unplaced`, and — given `price` — `would_fill` (the slot a
//   buy at that price would take, or null + `open_slots`).
//   LIST (2026-11-23, plan part 3 point 4): given `rows: [{symbol, price}]`
//   instead of `symbol`/`price`, it answers would_fill per row, only for
//   symbols on the caller's own watchlist in that league — preview-list.ts.
//   A request without `rows` takes exactly the single path above.
//   GATE + PACING (2026-11-23, plan part 3 point 7, preview-gate.ts): a preview
//   naming a stock the buy would refuse as not_draftable answers that refusal
//   and reads no category; one that does read a category (a stock named in a
//   league with a category slot) is paced 200/hour and 500/day per person, on
//   counters a buy or a sell never touches; past either it answers 200
//   {ok:false, reason:'preview_limited'} (not the per-minute 429 rate_limited). The list applies the gate per row.
//   SALE FIT (2026-12-01, plan part 3 point 13, sale-fit.ts): a single preview with
//   `sale_fit: true` (which then REQUIRES `symbol` and a positive JSON-number `price`, and refuses `rows`:
//   400 bad_request) also answers `sale_fit`: [{symbol, fits}] for every stock the caller
//   holds in the league, sorted by symbol, where `fits` = "if this were sold, a buy of
//   `symbol` would take a slot", judged AT THE PRICE GIVEN (client-supplied: the app sends
//   the last close; the run judges the real opening price) by the run's own sale + slot
//   steps. Slot fit only, like would_fill (not budget). null when the league has no slots.
//   It sits behind the same gate as would_fill and reads no category of its own: the named
//   stock's is the one readLedger already reads, and held stocks are placed by their
//   recorded slot or the heldEligibility already read. PACING (the Planner, 2026-12-01): in a
//   league with category slots it spends one unit of the hour/day pacing per DISTINCT
//   category among the caller's slots (min 1; flex counts none), all or nothing: any unit
//   refused -> preview_limited, any limiter error -> 500, no answer either way. A league with
//   no category slot reads no category and is not counted, as for would_fill.
//   Without `sale_fit: true` the body is exactly as before (no `sale_fit` key).
//   BUDGET FIT (2026-12-01, plan part 3 point 13 "A budget as well as slots", budget-fit.ts):
//   `budget_fit: true` (same requirements as sale_fit; optional `sell_symbol` + a JSON-number `sell_price`,
//   both or neither, neither = a claim paid from cash) also answers `budget_fit`: true/false =
//   this one claim fits the league's budget, judged AT THE PRICES GIVEN (both client-supplied:
//   the app sends each stock's last close) by the run's own sale step and the buy's own money
//   rule (decideTrade on an isolated ledger, budget-fit.ts). Money only; no amount is
//   returned. null ONLY when the league is not
//   budget_cap; a request it cannot judge (a price missing or unusable, half a sale) is a 400
//   bad_request, never null and never true. A named sale the caller does not hold: 200
//   {ok:false, reason:'not_owned'}.
//   It reads nothing the plain preview does not, so it adds no count.
//
// PRICE STATE (2026-12-18; docs/plans/2026-12-05-prices-in-the-added-hours-spec.md sections 4-5;
//   _shared/price-state.ts, live-price.ts): a buy, a sell and both halves of a swap fill only at a
//   live_trade or from_quotes price; a waiting stock answers 200 {ok:false, reason:'no_live_price',
//   symbol, last_trade_at} and nothing is written. Unless `regular` is in force the state is read again
//   right before each write. Under `regular` (prod today) every reply, read and write is as before.
//   A single preview naming a stock adds `price_state` {state, as_of, tradable} (or null) only while
//   another schedule is in force; then it is the one vendor call a preview makes.
//
// CLAIMS HOLD (Stocks tab part 3, workstream 6; claims-hold.ts): while a league's
//   claims are being processed at the open, a buy or a sell answers 200
//   {ok:false, reason:'claims_processing'}. Lifts by itself 10 minutes after the open.
//   While a claim waits for a price, a sale of the caller's claimed-for-sale stock answers
//   claim_locked. A buy of its stock is refused only when everything else has passed, right
//   before the write, as a stock with no price under the price rule at that moment
//   (decidePriceRule: `regular`, which includes the regular hours under another schedule,
//   no_price; else no_live_price).
//
// CONCURRENCY (2026-10-05): validation runs here in TS, but the INSERT is
//   record_trade_atomic — a league-wide lock + compare-and-swap of every
//   league-scoped input the validator read (trades/drafts id sets, rules,
//   slots). A request that loses a race re-reads and re-validates, so it gets
//   the right game refusal; trade_conflict only after MAX_ATTEMPTS losses.
//   See commit.ts and supabase/migrations/20261102000000_record_trade_atomic.sql.
//
// Mid-week scoring: NO new mechanism here. A buy lands as a plain trades row;
// snapshot-week-end's close.ts derives the entered_mid_week snapshot from
// exactly that row (weighted-average entry price over 'buy' rows), and
// holdings netting in the snapshot jobs handles sells. Reusing that path —
// rather than forking it — is a spec requirement.
//
// user_id: trades.user_id is UUID (auth.uid()), so bots ('bot-*', TEXT ids)
// cannot trade — only the authenticated caller trades, for themself.
//
// PRICE ROUNDING: trades.price is NUMERIC(10,2) — Postgres rounds it to
// cents on insert regardless of what JS sends. Sizing a fixed_notional
// quantity off the UNROUNDED Alpaca quote (the pre-fix behaviour) then leaves
// stored total_value slightly inconsistent with stored price × quantity — a
// few cents to a few dollars per trade on a cheap stock (CLAUDE.md, "verify
// the effect, not the status"). Fixed by rounding the fill price to cents
// ONCE, right after the quote, and using that rounded price for every
// downstream computation and for the insert.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  alpacaGetter,
  fetchPriceState,
  decidePriceRule,
  needsRecheck,
  type PriceContext,
  type PriceRead,
  readPriceContext,
  regularInForce,
} from '../_shared/price-state.ts';
import { fillAtState, PriceRefused } from './live-price.ts';
import { fetchEligibleCategoryIds, fetchEligibleCategoryIdsBatch } from '../_shared/category-eligibility.ts';
import { seasonEndFromMatchups, type SeasonMatchupRow, tradeRefusalReason } from './gate.ts';
import {
  fixedNotionalFunding,
  type TradeRow,
  unattributedHeldSymbols,
  validateTradeDrop,
} from '../_shared/draft-validation.ts';
import {
  commitWithRetry,
  decideTrade,
  type DraftRow,
  type Expectation,
  type LeagueRow,
  type LedgerState,
  readAllPages,
  type Reply,
  type SlotRow,
  slotPreview,
  slotsFromRows,
  type Step,
  type TradePlan,
  type TradeRequest,
  unhandled,
} from './commit.ts';
import { fetchDraftableAmong, fetchIsDraftable, paceCategoryPreview, previewRefusal } from './preview-gate.ts';
import { paceSaleFitPreview, saleFitPacingUnits } from './sale-fit-pacing.ts';
import { claimedBuyReply, readClaimsHold } from './claims-hold.ts';
import { parsePreviewRows, type PreviewRowAnswer, type PreviewRowRequest, previewRows } from './preview-list.ts';
import { saleFit, type SaleFitEntry } from './sale-fit.ts';
import { budgetFit } from './budget-fit.ts';
import { parseSwap, runSwap } from './swap.ts';
import {
  decideMarketGate,
  marketLabel,
  tradeGateResponse,
  fetchMarketWindow,
  type MarketGate,
  type MarketWindowRead,
} from '../_shared/market-hours.ts';

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  if (origin.endsWith('.vercel.app') && origin.startsWith('https://')) return true;
  if (origin.startsWith('http://localhost:')) return true;
  return false;
}
function getCorsHeaders(origin: string) {
  const allowedOrigin = isAllowedOrigin(origin) ? origin : 'https://fantasy-stock-app.vercel.app';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}
// Origin is threaded per-request (NOT module state): edge isolates interleave
// concurrent requests at await points, so module-level origin state could leak
// one request's allowed-origin CORS header onto another's response.
function jsonFor(origin: string) {
  return (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...getCorsHeaders(origin) },
    });
}

// ---- Market hours gate: fetchMarketWindow + decideMarketGate (_shared/market-hours.ts) read ONE
// row of public.trading_window_status(p_now) per request (20261218000000; build spec 2d).

// Fail-open rate limit (join-league pattern).
// deno-lint-ignore no-explicit-any
async function rateLimitOk(admin: any, userId: string, ip: string): Promise<boolean> {
  try {
    const calls = [
      admin.rpc('check_and_bump_rate_limit', { p_bucket: 'record-trade', p_subject: `user:${userId}`, p_limit: 30 }),
    ];
    if (ip) {
      calls.push(admin.rpc('check_and_bump_rate_limit', { p_bucket: 'record-trade', p_subject: `ip:${ip}`, p_limit: 60 }));
    }
    const results = await Promise.all(calls);
    return results.every((r) => r.data !== false);
  } catch {
    return true; // FAIL-OPEN
  }
}

// The league gate (gate.ts): draft done, season not finished by flag OR by date.
// The status-only check runs first so a refused league costs no matchups read.
// The matchups read is PAGINATED (readAllPages): a truncated read would be a
// season end drawn from a subset of the schedule. A read error is a 500, never
// "no season end": that would silently skip the date check. record_trade_atomic
// re-checks both facts under its lock, so this is the early refusal, not the
// guarantee.
async function leagueRefusal(
  // deno-lint-ignore no-explicit-any
  admin: any,
  leagueId: string,
  league: { draft_status: string | null; season_status: string | null },
): Promise<Step<null>> {
  const byStatus = tradeRefusalReason(league, null, new Date());
  if (byStatus) return { ok: false, reply: { status: 200, body: { ok: false, reason: byStatus } } };
  const res = await readAllPages<SeasonMatchupRow>((from, to) =>
    admin.from('matchups')
      .select('week_end, is_playoff', { count: 'exact' })
      .eq('league_id', leagueId)
      .order('id', { ascending: true })
      .range(from, to)
  );
  if (!res.ok) return { ok: false, reply: unhandled() };
  const refusal = tradeRefusalReason(league, seasonEndFromMatchups(res.rows), new Date());
  if (refusal) return { ok: false, reply: { status: 200, body: { ok: false, reason: refusal } } };
  return { ok: true, value: null };
}

const LEAGUE_COLUMNS = 'id, num_rounds, draft_status, season_status, stake_mode, budget_amount, notional_per_slot, allow_undraftable';

// Reads the league-scoped state the validator (and the CAS) work from. Every
// trades/drafts read is PAGINATED in a stable (created_at, id) order: an
// unranged read caps silently at PostgREST's max_rows, and a truncated ledger
// would both validate on partial state AND never match the RPC's count — a
// permanent trade_conflict (commit.ts readAllPages). `league` is passed in
// for the first attempt (already read up front) and re-read on retries,
// because the commissioner can change rules mid-season.
async function readLedger(
  // deno-lint-ignore no-explicit-any
  admin: any,
  leagueId: string,
  symbol: string,
  userId: string,
  withSlots: boolean,
  league: LeagueRow | null,
  /** Preview only: run right before the named symbol's category read, and only
   * when that read happens (preview-gate.ts paceCategoryPreview), given the
   * league's slot rows just read (a sale-fit preview's units come from them).
   * A refusal returns instead of reading. A buy passes nothing and is never counted. */
  beforeSymbolCategoryRead?: (slots: SlotRow[]) => Promise<Step<null>>,
): Promise<Step<LedgerState>> {
  if (!league) {
    const { data, error } = await admin.from('leagues').select(LEAGUE_COLUMNS).eq('id', leagueId).maybeSingle();
    if (error) return { ok: false, reply: unhandled() };
    if (!data) return { ok: false, reply: { status: 404, body: { ok: false, reason: 'league_not_found' } } };
    // Trading opens once the draft is done and closes with the season (by flag
    // or by date): leagueRefusal / gate.ts. record_trade_atomic re-checks under its lock.
    const gated = await leagueRefusal(admin, leagueId, data);
    if (!gated.ok) return gated;
    league = data as LeagueRow;
  }

  const picksRes = await readAllPages<DraftRow>((from, to) =>
    admin.from('drafts')
      .select('id, user_id, symbol, entry_price, quantity, pick_number, slot_id', { count: 'exact' })
      .eq('league_id', leagueId)
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(from, to)
  );
  if (!picksRes.ok) return { ok: false, reply: unhandled() };

  const tradesRes = await readAllPages<TradeRow>((from, to) =>
    admin.from('trades')
      .select('id, user_id, symbol, action, quantity, price, total_value, created_at, funded_by_trade_id, slot_id', { count: 'exact' })
      .eq('league_id', leagueId)
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(from, to)
  );
  if (!tradesRes.ok) return { ok: false, reply: unhandled() };
  // trades.user_id is UUID — normalize to string so every comparison against
  // drafts' TEXT user_id is string-vs-string (the documented cast footgun).
  const trades = tradesRes.rows.map((t) => ({ ...t, user_id: String(t.user_id) }));

  let slots: SlotRow[] | null = null;
  let eligibleCategories = new Set<string>();
  let heldEligibility: Map<string, Set<string>> | undefined;
  if (withSlots) {
    const { data: slotData, error: sErr } = await admin
      .from('league_draft_slots')
      .select('id, slot_index, slot_count, price_min, price_max, category_id')
      .eq('league_id', leagueId)
      .order('slot_index', { ascending: true });
    if (sErr) return { ok: false, reply: unhandled() };
    slots = (slotData ?? []) as SlotRow[];
    // Category eligibility only when this league has category slots.
    if (slots.some((s) => s.category_id != null)) {
      if (symbol) {
        if (beforeSymbolCategoryRead) {
          const paced = await beforeSymbolCategoryRead(slots);
          if (!paced.ok) return paced;
        }
        eligibleCategories = await fetchEligibleCategoryIds(admin, symbol);
      }
      // A caller's UNATTRIBUTED held positions (pre-fix trade buys, or a deleted
      // slot) are placed by entry price + category, so their eligibility is
      // needed too — at most num_rounds symbols, three reads total. Global
      // facts, not CAS'd, same as the buy symbol's own eligibility.
      const legacy = unattributedHeldSymbols(userId, slotsFromRows(slots), picksRes.rows, trades);
      if (legacy.length > 0) heldEligibility = await fetchEligibleCategoryIdsBatch(admin, legacy);
    }
  }

  return { ok: true, value: { league, picks: picksRes.rows, trades, slots, eligibleCategories, heldEligibility } };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin') || '';
  const json = jsonFor(origin);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: getCorsHeaders(origin) });
  if (req.method !== 'POST') return json({ ok: false, reason: 'method_not_allowed' }, 405);

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const PUBLISHABLE_KEY = Deno.env.get('SB_PUBLISHABLE_KEY')!;
  const SECRET_KEY = Deno.env.get('SB_SECRET_KEY_INTERNAL')!;
  const ALPACA_KEY = Deno.env.get('ALPACA_API_KEY') ?? '';
  const ALPACA_SECRET = Deno.env.get('ALPACA_API_SECRET') ?? '';

  const authed = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const admin = createClient(SUPABASE_URL, SECRET_KEY);

  try {
    const { data: auth } = await authed.auth.getUser();
    const user = auth?.user;
    // `?.id`, not just truthiness: supabase-js getUser() returns `data.user ?? data`, so a 200
    // with no user id yields a truthy user with id undefined (handler_auth_boundary.test.ts).
    if (!user?.id) return json({ ok: false, reason: 'not_authenticated' }, 401);

    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
    if (!(await rateLimitOk(admin, user.id, ip))) {
      return json({ ok: false, reason: 'rate_limited' }, 429);
    }

    const body = await req.json().catch(() => ({}));
    const leagueId = String(body.league_id ?? '').trim();
    const symbol = String(body.symbol ?? '').trim().toUpperCase();
    const action = String(body.action ?? '');
    // The actions that write trades: everything a buy must pass, a sell and a swap pass too.
    const isTrade = action === 'buy' || action === 'sell' || action === 'swap';

    // ---- Market hours gate ------------------------------------------------
    // Deliberately BEFORE leagueId/action/symbol validation: a bare
    // {"action":"buy"} answers purely off the wall clock and this one read
    // (market_closed, or calendar_unavailable, or — once past this gate —
    // bad_request) with no league lookup and no write. That ordering is what
    // lets a post-deploy check exercise the gate with no real league/session.
    // `gate` is also reused for the preview's fail-soft market label below,
    // and `marketReads` is reused again right before the insert (no second
    // DB read) to close the window between this check and the write.
    let marketReads: MarketWindowRead | null = null;
    let gate: MarketGate | null = null;
    if (isTrade || action === 'preview') {
      const gateNow = new Date();
      marketReads = await fetchMarketWindow(admin, gateNow);
      if (marketReads.readError) {
        if (isTrade) {
          return json({ ok: false, reason: 'calendar_unavailable' }, 503);
        }
        // preview: fall through with gate left null -> fail-soft market:null
      } else {
        gate = decideMarketGate(gateNow, marketReads.row);
        if (isTrade && !gate.open) {
          const resp = tradeGateResponse(gate);
          return json(resp.body, resp.status);
        }
      }
    }

    if (!leagueId || (!isTrade && action !== 'preview')) {
      return json({ ok: false, reason: 'bad_request' }, 400);
    }
    // preview needs no symbol — it reports the caller's funding state only.
    if ((action === 'buy' || action === 'sell') && !symbol) {
      return json({ ok: false, reason: 'bad_request' }, 400);
    }
    // A swap names two different stocks (swap.ts). Its `symbol` is the one to buy, as everywhere below.
    const swap = action === 'swap' ? parseSwap(body) : null;
    if (action === 'swap' && !swap) return json({ ok: false, reason: 'bad_request' }, 400);
    // The LIST preview (preview-list.ts): `rows` replaces the single `symbol` /
    // `price`, so a request naming both shapes is refused rather than guessed
    // at. Without `rows` nothing below changes for a preview.
    let listRows: PreviewRowRequest[] | null = null;
    if (action === 'preview' && body.rows !== undefined) {
      if (body.symbol != null || body.price != null) return json({ ok: false, reason: 'bad_request' }, 400);
      const parsed = parsePreviewRows(body.rows);
      if (!parsed.ok) return json({ ok: false, reason: 'bad_request' }, 400);
      listRows = parsed.rows;
    }
    // SALE FIT (sale-fit.ts) and BUDGET FIT (budget-fit.ts): opt-in on a SINGLE preview only, and
    // only for a named stock at a usable price, so every answer goes through the draftable gate
    // below and the same category read (and counter) as would_fill. A preview asking for either any
    // other way is refused (400), not ignored; a buy or a sell never reads these fields.
    // A JSON NUMBER only (Copilot on #662): Number() would turn true, "187.2" or [1] into a
    // price, and a malformed request would then spend pacing. Strict for these flagged paths
    // only; the plain preview's `price` (would_fill's probePrice below) is read as it always was.
    const usablePrice = (v: unknown): number | null => {
      if (typeof v !== 'number') return null;
      // Finite in cents too: 1e308 is finite but its cents are Infinity, and a fit judged on an
      // infinite price would be nonsense (the security review, 2026-12-01).
      return Number.isFinite(v) && Number.isFinite(v * 100) && Math.round(v * 100) > 0 ? v : null;
    };
    let saleFitPrice: number | null = null;
    let budgetFitAsk: { price: number; sell: { symbol: string; price: number } | null } | null = null;
    if (action === 'preview') {
      const bad = () => json({ ok: false, reason: 'bad_request' }, 400);
      for (const flag of [body.sale_fit, body.budget_fit]) {
        if (flag !== undefined && typeof flag !== 'boolean') return bad();
      }
      const anyFit = body.sale_fit === true || body.budget_fit === true;
      const p = usablePrice(body.price);
      if (anyFit && (listRows || !symbol || p == null)) return bad();
      if (body.sale_fit === true) saleFitPrice = p;
      // The sale a budget-fit claim names: both fields or neither (neither = paid from cash), and
      // only with budget_fit: true.
      const hasSell = body.sell_symbol !== undefined || body.sell_price !== undefined;
      if (hasSell && body.budget_fit !== true) return bad();
      if (body.budget_fit === true) {
        let sell: { symbol: string; price: number } | null = null;
        if (hasSell) {
          const sellSymbol = typeof body.sell_symbol === 'string' ? body.sell_symbol.trim().toUpperCase() : '';
          const sellPrice = usablePrice(body.sell_price);
          if (!sellSymbol || sellPrice == null) return bad();
          sell = { symbol: sellSymbol, price: sellPrice };
        }
        budgetFitAsk = { price: p!, sell };
      }
    }
    // fixed_notional only: which of the caller's own open sales a buy
    // reinvests. Validated as "actually one of theirs" by validateTradeAdd
    // (via resolveFunding), not here.
    const soldTradeId = body.sold_trade_id == null ? undefined : String(body.sold_trade_id).trim() || undefined;

    // ---- League + membership ----------------------------------------------
    const { data: league, error: lgErr } = await admin
      .from('leagues')
      .select(LEAGUE_COLUMNS)
      .eq('id', leagueId)
      .maybeSingle();
    if (lgErr) return json({ ok: false, reason: 'unhandled' }, 500);
    if (!league) return json({ ok: false, reason: 'league_not_found' }, 404);
    // Trading opens once the draft is done; before that the draft IS the
    // acquisition path.
    // 200: game-flow refusal (join-league pattern). season_completed: Run it back
    // (record-trade/gate.ts): a finished season is frozen, and trading closes with it.
    // A season also finishes BY DATE once its last scoring window closes, before
    // process-week-results sets the flag (gate.ts seasonEndFromMatchups).
    const gated = await leagueRefusal(admin, leagueId, league);
    if (!gated.ok) return json(gated.reply.body, gated.reply.status);

    const { data: member, error: memErr } = await admin
      .from('league_members')
      .select('user_id')
      .eq('league_id', leagueId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (memErr) return json({ ok: false, reason: 'unhandled' }, 500);
    if (!member) return json({ ok: false, reason: 'not_a_member' }, 403);

    // ---- The claims hold (claims-hold.ts) ------------------------------------
    // A buy, a sell or a swap waits while this league's claims are processed at the open
    // (200 claims_processing; lifts by itself at open + 10 minutes), and the caller's own sale of
    // a waiting claim's stock is refused (claim_locked). A buy of a stock whose claim waits for a
    // price is NOT refused here, only right before its write (claims-hold.ts says why). Fail-open
    // on a read error. The preview is never held.
    let buyWaits = false;
    if (action === 'buy' || action === 'sell' || action === 'swap') {
      const held = await readClaimsHold(admin, { leagueId, userId: user.id, action, symbol, sellSymbol: swap?.sellSymbol });
      if (held.refusal) return json(held.refusal);
      buyWaits = held.buyWaits;
    }

    // ---- Preview gate: the buy's own not_draftable refusal ------------------
    // A single preview naming a stock answers as the buy would (preview-gate.ts):
    // a stock the buy would refuse as not_draftable gets that refusal, BEFORE the
    // ledger read below, so its category is never read. Every league, slot-less
    // included. A read error is a 500, never a guess either way.
    if (action === 'preview' && symbol && !listRows) {
      const d = await fetchIsDraftable(admin, symbol);
      if (!d.ok) return json({ ok: false, reason: 'unhandled' }, 500);
      const refused = previewRefusal(d.isDraftable, league as LeagueRow);
      if (refused) return json(refused.body, refused.status);
    }

    // ---- Positions (+ slots/eligibility for a buy) --------------------------
    // Slots are read for a buy or a swap (to validate) and for a preview (to report the
    // caller's slot map / the slot a buy would fill); a sell never reads them.
    // A preview's category read of the named stock is paced (preview-gate.ts).
    const first = await readLedger(
      admin, leagueId, symbol, user.id, action !== 'sell', league as LeagueRow,
      // A sale-fit preview spends one unit per distinct category among the caller's slots (the
      // Planner's ruling, sale-fit-pacing.ts), all or nothing; any other preview, 1 (unchanged).
      action === 'preview'
        ? (slots) => saleFitPrice != null
          ? paceSaleFitPreview(admin, user.id, saleFitPacingUnits(slots))
          : paceCategoryPreview(admin, user.id)
        : undefined,
    );
    if (!first.ok) return json(first.reply.body, first.reply.status);
    const { picks, trades } = first.value;

    // ---- Preview (read-only; no vendor call, no write) ----------------------
    // Returns the caller's fixed_notional funding state so a client can build
    // a "reinvest which sale?" picker without re-deriving the walk. Other
    // stake modes get an empty/zero shape — this endpoint exists for
    // fixed_notional; there is nothing to preview elsewhere.
    if (action === 'preview') {
      // Additive, never blocking: preview has no fill price and no write.
      // null (fail-soft) when the calendar itself couldn't be read/decided —
      // see marketLabel's doc for why a guessed status is worse than none.
      const market = gate ? marketLabel(gate) : null;
      // Slotted leagues (price_tiers / category): the caller's slot map, and —
      // when the client sends the quote it is showing as `price` (+ `symbol`
      // for category leagues) — the slot a buy would fill. Advisory only.
      const probePrice = body.price == null ? undefined : Number(body.price);
      const slotInfo = slotPreview(first.value, user.id, probePrice);
      // LIST preview only: `rows`, appended last. Absent (the spread adds
      // nothing) for a single preview, whose body is unchanged.
      let listInfo: { rows?: Array<PreviewRowAnswer | null> } = {};
      if (listRows) {
        const answered = await previewRows(first.value, user.id, listRows, {
          // Under the CALLER's identity (the publishable-key client carrying
          // their token), through get_league_watchlist: the ONE definition of
          // "shown as saved" (20261209000000, re-created by 20261210500000).
          // It keys on auth.uid() and is_member, and leaves out a stock the
          // caller holds and a STALE row (picked, bought or sold since it was
          // saved), so a stranded row never counts as saved here (option A's
          // reviewer, 2026-11-23). The caller's WHOLE saved set in this league
          // comes back (at most 50 rows: the table's cap) with no symbol
          // filter, and previewRows keeps only what was asked: no requested
          // string is ever spliced into a filter, so every symbol the table
          // can hold ($, ^, =, ...) is answerable.
          savedAmong: async (_syms) => {
            const { data, error } = await authed.rpc('get_league_watchlist', { p_league_id: leagueId });
            if (error || !Array.isArray(data)) {
              console.error('record-trade: watchlist read error', (error as { code?: string } | null)?.code ?? 'not a list');
              return { ok: false as const };
            }
            return { ok: true as const, saved: new Set((data as Array<{ symbol: unknown }>).map((r) => String(r.symbol))) };
          },
          // Saved symbols only: the buy's draftable gate, per row (preview-gate.ts).
          draftableAmong: (syms) => fetchDraftableAmong(admin, syms),
          // Saved, gate-passing symbols only (previewRows' order). Throws on a read error -> 500.
          eligibilityFor: (syms) => fetchEligibleCategoryIdsBatch(admin, syms),
        });
        if (!answered.ok) return json(answered.reply.body, answered.reply.status);
        listInfo = { rows: answered.value };
      }
      // SALE FIT only when asked (`sale_fit: true`), appended last; absent otherwise, so the
      // body without the flag is byte-for-byte the old one. Pure, over the ledger just read.
      const nowIso = new Date().toISOString();
      const saleFitInfo: { sale_fit?: SaleFitEntry[] | null } = saleFitPrice == null
        ? {}
        : { sale_fit: saleFit(first.value, user.id, saleFitPrice, nowIso) };
      // BUDGET FIT only when asked (`budget_fit: true`), appended after sale_fit. A named sale the
      // caller does not hold gets the sell's own refusal (200 not_owned), as the run would fail it;
      // a buy refused for a reason that is not money (invalid_price) gets the buy's own refusal.
      let budgetFitInfo: { budget_fit?: boolean | null } = {};
      if (budgetFitAsk) {
        const b = budgetFit(first.value, user.id, symbol, budgetFitAsk.price, budgetFitAsk.sell, nowIso);
        if (!b.ok) return json({ ok: false, reason: b.reason });
        budgetFitInfo = { budget_fit: b.fits };
      }
      // PRICE STATE (price spec section 5: "Preview returns the state too, and never fills"): a single preview
      // naming a stock, appended last, ONLY while a schedule other than `regular` is in force. Under `regular`
      // (prod today) every stock is live_trade by rule (section 3), so the field is left out and the body is
      // byte for byte the old one, with no vendor call (preview's documented "no vendor call" holds). When
      // the window row could not be read, it is left out too (fail-soft, as `market: null`). Otherwise the
      // state is read (_shared/price-state.ts): { state, as_of, tradable }, or null when it could not be read.
      let priceStateInfo: { price_state?: { state: string; as_of: string | null; tradable: boolean } | null } = {};
      const windowRow = marketReads && !marketReads.readError ? marketReads.row : null;
      if (symbol && !listRows && windowRow && !regularInForce(windowRow)) {
        let state: { state: string; as_of: string | null; tradable: boolean } | null = null;
        if (ALPACA_KEY && ALPACA_SECRET) {
          const ctx = await readPriceContext(admin, new Date(), { windowRow, withCloses: false });
          const read = await fetchPriceState(symbol, ctx, new Date(), alpacaGetter(ALPACA_KEY, ALPACA_SECRET));
          if (read.ok) state = { state: read.value.state, as_of: read.value.asOf, tradable: read.value.tradable };
        }
        priceStateInfo = { price_state: state };
      }
      if (league.stake_mode !== 'fixed_notional') {
        return json({ ok: true, stake_mode: league.stake_mode ?? null, stake: null, unfilled_slots: 0, sources: [], market, ...slotInfo, ...listInfo, ...saleFitInfo, ...budgetFitInfo, ...priceStateInfo });
      }
      const notional = league.notional_per_slot == null ? 1000 : Number(league.notional_per_slot);
      const funding = fixedNotionalFunding(user.id, picks, trades);
      return json({
        ok: true,
        stake_mode: 'fixed_notional',
        stake: notional,
        unfilled_slots: funding.unfilledSlots,
        sources: funding.open.map((o) => ({ trade_id: o.tradeId, symbol: o.symbol, amount: o.amount })),
        market,
        ...slotInfo,
        ...listInfo,
        ...saleFitInfo,
        ...budgetFitInfo,
        ...priceStateInfo,
      });
    }

    if (!ALPACA_KEY || !ALPACA_SECRET) return json({ ok: false, reason: 'server_config_error' }, 500);

    // ---- The price state (price spec sections 4 and 5; live-price.ts) -------
    // Judged from the window row the gate above already read; under `regular` nothing more is read.
    // Any other schedule reads the calendar (the trading day's regular hours) and re-reads each state
    // right before the write.
    const priceGet = alpacaGetter(ALPACA_KEY, ALPACA_SECRET);
    const priceCtx: PriceContext = await readPriceContext(admin, new Date(), { windowRow: marketReads!.row, withCloses: false });
    const readPrice = (s: string): Promise<PriceRead> => fetchPriceState(s, priceCtx, new Date(), priceGet);
    const priceLog = (msg: string, detail?: unknown) => console.warn('record-trade:', msg, detail === undefined ? '' : JSON.stringify(detail));
    const reread = needsRecheck(priceCtx) ? readPrice : null;
    // Thrown by the write itself, so nothing else's refusal can differ for a claimed stock. Its
    // reason is judged then, not now: a request can cross 9:30 or 4:00 ET while it works.
    const claimedBuy = buyWaits ? (): Reply => claimedBuyReply(symbol, decidePriceRule(new Date(), priceCtx)) : null;

    // Market hours, re-decided right before each write (why: "Validate + record" below).
    const marketRecheck = (): Reply | null => {
      const recheckGate = decideMarketGate(new Date(), marketReads!.row);
      if (recheckGate.open) return null;
      const resp = tradeGateResponse(recheckGate);
      return { status: resp.status, body: resp.body as Record<string, unknown> };
    };

    // ---- Swap: sell one holding and buy another stock, both or neither (swap.ts) ----
    if (swap) {
      const reply = await runSwap({ leagueId, userId: user.id, ...swap }, {
        firstState: first.value,
        readState: () => readLedger(admin, leagueId, swap.symbol, user.id, true, null),
        fetchPrice: async (s) => {
          const r = await readPrice(s);
          return r.ok
            ? { price: r.value.price, state: r.value.state, asOf: r.value.asOf, tradable: r.value.tradable, source: r.value.source }
            : { price: null, error: r.error };
        },
        reread,
        claimedBuy,
        readDraftable: () => fetchIsDraftable(admin, swap.symbol),
        marketRecheck,
        commit: (args) => admin.rpc('record_swap', args),
        nowIso: () => new Date().toISOString(),
        log: (msg, detail) => console.warn('record-trade:', msg, detail === undefined ? '' : JSON.stringify(detail)),
      });
      return json(reply.body, reply.status);
    }

    // Sells validate ownership BEFORE the vendor call — an illegal drop must
    // not spend an Alpaca request. Buys need the price for bracket/budget
    // validation, so their order is fetch-then-validate.
    // (The commit loop below re-runs the same decision on this same state —
    // cheap and identical — and re-runs it on fresh state after a lost race.)
    if (action === 'sell') {
      const decision = validateTradeDrop(user.id, symbol, picks, trades);
      if (!decision.legal) return json({ ok: false, reason: decision.reason }); // 200: game-flow refusal
    }

    // ---- Price, by its state, then the write (live-price.ts fillAtState) ------
    // live_trade / from_quotes fill; waiting is 200 no_live_price; no price is 200 no_price, as before:
    // either refusal returns before anything below runs. The price is rounded to the cents trades.price
    // actually stores (NUMERIC(10,2)) BEFORE sizing or inserting anything — see the PRICE ROUNDING
    // header note. Unless `regular` is in force, the state is read again right before each write.
    const reply: Reply = await fillAtState(symbol, {
      readPrice,
      reread,
      marketRecheck,
      // Vendor error detail (step/HTTP status) is logged, never returned — it
      // would leak app-key auth/quota state to any authenticated caller.
      onNoPrice: (error) => console.error('no_price', symbol, JSON.stringify(error)),
      log: priceLog,
    }, async (fill, atWrite) => {
      const price = fill.price;
      // is_draftable gate (DR-001): a non-draftable BUY is refused unless the
      // commissioner set allow_undraftable. Missing symbols row => not draftable.
      // A global fact, read once (not part of the CAS — see the migration header).
      let isDraftable = true;
      if (action === 'buy') {
        const { data: symRow } = await admin
          .from('symbols').select('is_draftable').eq('symbol', symbol).maybeSingle();
        isDraftable = symRow?.is_draftable === true;
      }

      const request: TradeRequest = {
        action: action as 'buy' | 'sell',
        userId: user.id,
        symbol,
        price,
        isDraftable,
        soldTradeId,
      };

      // ---- Validate + record (atomic) ----------------------------------------
      // Each attempt: validate (validateTradeAdd/Drop), re-check market hours
      // right before the write, then record_trade_atomic, which inserts only if
      // the league's trades/drafts/rules/slots are exactly what was validated.
      //
      // The market re-check (#89) closes the window between the gate above and
      // the write: league/membership/position reads, the slot/category lookups,
      // and the Alpaca fill-price round trip can together take long enough to
      // cross a close (or an early close). Re-decides on a FRESH `now` but the
      // SAME already-read window row — no second DB read; past that interval's
      // end it refuses and never assumes the next window. marketReads is
      // guaranteed non-null and readError:false here: action is buy, sell or swap
      // (preview already returned above), which always fetches it, and a read
      // error would already have returned 503 at the gate above.
      //
      // This replaces the old "KNOWN RACE" (STATUS §4 item 10): the cross-user
      // same-symbol buy race, and the same-user double sell / double buy /
      // skipped-slot double buy, are all closed by the CAS. The
      // trades_funded_by_trade_id_unique index stays as a second layer.
      //
      // The price state is read again right before EACH write (atWritePrice; live-price.ts), unless
      // `regular` is in force: not tradable refuses (no_live_price, nothing written); tradable fills at THAT
      // read's price, decided again at it on the same ledger read. Under `regular`: the first price, as before.
      const priced = atWrite((f, state) => decideTrade({ ...request, price: f.price }, state));
      const committed: Reply = await commitWithRetry({
        readState: () => readLedger(admin, leagueId, symbol, user.id, action === 'buy', null),
        decide: priced.decide,
        marketRecheck,
        commit: priced.commit((plan: TradePlan, expect: Expectation, fills) => {
          if (claimedBuy) throw new PriceRefused(claimedBuy());
          return admin.rpc('record_trade_atomic', {
            p_league_id: leagueId,
            p_user_id: user.id, // auth identity, never client-supplied
            p_symbol: symbol,
            p_action: action,
            p_quantity: plan.quantity,
            p_price: fills[0].price,
            p_total_value: Math.round(fills[0].price * plan.quantity * 100) / 100,
            p_funded_by_trade_id: plan.fundedByTradeId,
            p_seen_trade_ids: expect.seenTradeIds,
            p_seen_draft_ids: expect.seenDraftIds,
            p_rules: expect.rules,
            p_slots: expect.slots,
            p_slot_id: plan.slotId, // slotted-league buy: the slot it takes (null otherwise)
          });
        }),
        log: (msg, detail) => console.warn('record-trade:', msg, detail === undefined ? '' : JSON.stringify(detail)),
      }, { firstState: first.value });

      if (committed.body.ok === true) {
        return { status: committed.status, body: { ...priced.finish(committed.body, (p) => p.slotId), price_source: priced.fills()[0].source } };
      }
      return committed;
    });
    return json(reply.body, reply.status);
  } catch (_e) {
    return json({ ok: false, reason: 'unhandled' }, 500);
  }
});
