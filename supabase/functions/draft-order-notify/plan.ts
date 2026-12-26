import {
  renewalInviteBody,
  renewalRemovedBody,
  renewalReplyBody,
  seasonSetBody,
} from '../_shared/renewal-copy.ts';
import { formatLocalDate, formatLocalTime, MARKET_ZONE } from '../_shared/local-time.ts';

/**
 * Pure decisions for draft-order-notify — no DB, no network, hermetically
 * tested in plan.test.ts.
 *
 * The notices (league_notifications rows) are created in SQL, in the same
 * transaction as their event (20261111000000: the room opening, the start, a
 * postponement, a league becoming at risk). This function only DELIVERS them:
 * pending -> sending -> sent | no_device | skipped | failed. The words are
 * built HERE, at send time, from verified rows (draft_notice_context), so a
 * position or a name is never stale and nothing caller-supplied reaches a push.
 *
 * #67's 'draft_order_set' is no longer pushed (its rows are in-app records,
 * marked skipped at insert); its message lives on as the room-open push.
 */

/** Bounds per invocation; the cron re-fires each minute for the rest. */
export const MAX_PUSHES_PER_RUN = 50;
/** A transient failure (lookup error, Expo non-ok) is retried this many times
 * in total, one attempt per tick, before the row settles as 'failed'. */
export const MAX_PUSH_ATTEMPTS = 3;
/** A row stuck in 'sending' this long (the function died mid-send) is
 * reclaimable. Must match draft_order_notify_due()'s and
 * draft_room_notices_due()'s interval in SQL ('10 minutes').
 *
 * OVERLAP INVARIANT (2026-11-11, respond-fast): runs can now overlap (the 202
 * ends the cron's request at once, so next minute's post is dispatched while
 * this run still works). A LIVE run's claimed row must therefore never look
 * stale to an overlapping run, or it would be reclaimed and sent twice. So
 * STALE_SENDING_MS must exceed the longest a live run can hold one claimed
 * row. Two bounds, and the constant clears both with margin:
 *   - per row: claim + context/token reads + ONE Expo call capped at
 *     PUSH_TIMEOUT_MS (4 s) + settle. MAX_ROW_HOLD_ESTIMATE_MS below.
 *   - absolute: no invocation outlives EDGE_WALL_CLOCK_MAX_MS, whatever its
 *     DB calls do (supabase-js reads have no timeout of their own).
 * Tested in run.test.ts ("STALE_SENDING_MS clears the hold bounds"). */
export const STALE_SENDING_MS = 10 * 60 * 1000;

/** The edge runtime's wall-clock limit for one invocation, response and
 * waitUntil work together: 400 s on paid plans (150 s on free). The upper
 * bound of ANY live run, so of any claimed row's hold. */
export const EDGE_WALL_CLOCK_MAX_MS = 400 * 1000;

/** A generous per-row hold, from the claim's push_attempted_at stamp to the
 * settle landing: 8 DB round trips at most (claim, then draft_notice_context or
 * the league lookup, or for claim_won the claims row, its buy and the seat, then
 * up to 3 token reads, settle; a time-naming kind adds ONE push_tokens zone
 * read in their place, so 7 on that path: local time W2) at a pessimistic 5 s each, plus the 4 s Expo cap
 * = 44 s. Typical is under 1 s. A floor STALE_SENDING_MS must clear, not a
 * timeout anything enforces. */
export const MAX_ROW_HOLD_ESTIMATE_MS = 8 * 5_000 + 4_000;

export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/** The market's zone. The claim's trading day (easternDate) is MARKET logic, never display: it stays Eastern for every
 * recipient. (Display times use the recipient's zone, below.) */
export const PUSH_TIME_ZONE = MARKET_ZONE;

/**
 * Times in a push, in the RECIPIENT's zone (local time W2; plan docs/plans/2026-11-10-local-time-zone.md decision 6): each
 * returns the time ending in its zone label ("7:00 PM ET", "4:00 PM PT", "5:30 AM GMT+5:30"). `zone` is the recipient's
 * stored zone, read by ./recipient-zone.ts; the default is Eastern ("ET"), the push before local times and the push to a phone
 * with no zone on file. An unknown zone formats as Eastern too (_shared/local-time.ts displayZone). An unreadable instant
 * THROWS RangeError, as Intl did before local times: run.ts catches it, the row retries and settles 'failed', and no push ever
 * goes out with a hole where the time should be. The formatting itself is _shared/local-time.ts: h23 pinned, named parts,
 * ASCII spaces (Hermes rule, memory: hermes-intl-formattoparts).
 */

function mustRead(text: string | null): string {
  if (text === null) throw new RangeError('Invalid time value');
  return text;
}

/** "7:00 PM ET": time only. */
export function formatDraftTime(iso: string, zone: string = MARKET_ZONE): string {
  return mustRead(formatLocalTime(iso, zone));
}

/** "Sat 6:00 PM ET": weekday and time (the at-risk deadline). */
export function formatWeekdayTime(iso: string, zone: string = MARKET_ZONE): string {
  return mustRead(formatLocalTime(iso, zone, { weekday: true }));
}

/** "Sun, Oct 4 · 7:00 PM ET": the full draft time (the time-set push). */
export function formatDraftDateTime(iso: string, zone: string = MARKET_ZONE): string {
  const date = formatLocalDate(iso, zone);
  const time = formatLocalTime(iso, zone);
  return mustRead(date && time ? `${date} · ${time}` : null);
}

/** The notice kinds whose words name a time, so the only ones that need the recipient's zone read (run.ts reads it for these
 * and no other: one fewer round trip per row, inside MAX_ROW_HOLD_ESTIMATE_MS). 'draft_started' and 'claim_won' name none;
 * renewal kinds other than 'season_set' name none. 'draft_postponed' names one only in the commissioner's variant: see
 * noticeNamesATime, which run.ts uses for the generic notices once the context says who the recipient is. */
export const ZONED_KINDS: readonly string[] = [
  'draft_room_open',
  'draft_at_risk',
  'draft_at_risk_reminder',
  'draft_postponed',
  'draft_time_set',
  'season_set',
];

/** Does this notice's push name a time (so the recipient's zone matters)? */
export function namesATime(kind: string): boolean {
  return ZONED_KINDS.includes(kind);
}

/** For a notice whose context is known: does the message THIS recipient gets name a time? 'draft_postponed' tells the
 * commissioner when the league was judged ("wasn't ready at 7:00 PM ET") and tells a member only that the draft moved, so a
 * member's notice needs no zone, and a failed zone read must not hold back a push that has no time in it (PR #703 review). */
export function noticeNamesATime(ctx: Pick<NoticeContext, 'kind' | 'is_commissioner'>): boolean {
  if (ctx.kind === 'draft_postponed') return !!ctx.is_commissioner;
  return namesATime(ctx.kind);
}

/** Run it back notice kinds (20261115000001). Copy: _shared/renewal-copy.ts, the
 * 3c prompt's "Run it back" section (design @ 3244d02). */
export const RENEWAL_KINDS = ['renewal_invite', 'renewal_reply', 'renewal_nudge', 'renewal_removed', 'season_set'] as const;
export type RenewalKind = (typeof RENEWAL_KINDS)[number];
// Selected alongside DELIVERED_KINDS (and CLAIM_KINDS) in run.ts. 'draft_order_set' is NOT
// included here or anywhere else in this file: it is retired from push (see
// the header comment), and reviving it into a select would resurrect it.

export interface RenewalNotice {
  kind: RenewalKind;
  leagueName: string;
  leagueId: string;
  /** league_notifications.detail: the event as it happened, written at event time. */
  detail: Record<string, unknown>;
}

/** The push for a renewal notice, built SERVER-SIDE from the stored detail only.
 * Every string comes from _shared/renewal-copy.ts; `zone` is the recipient's (only 'season_set' names a time). Returns null for an unknown
 * kind (the caller settles that row as skipped). */
export function renewalNoticeMessage(n: RenewalNotice, zone: string = MARKET_ZONE) {
  const d = n.detail;
  const season = Number(d.season_number) || 0;
  const data = { type: n.kind, screen: 'league', league_id: n.leagueId };
  const num = (v: unknown) => Number(v) || 0;
  switch (n.kind) {
    case 'renewal_invite':
    case 'renewal_nudge':
      return {
        title: n.leagueName,
        body: renewalInviteBody({ commissioner: String(d.commissioner_name ?? 'The commissioner'), season }),
        data,
      };
    case 'renewal_reply':
      return {
        title: n.leagueName,
        body: renewalReplyBody({
          name: String(d.subject_name ?? 'A player'),
          response: d.response === 'in' ? 'in' : 'out',
          season,
          running: num(d.in),
          out: num(d.out),
          noReply: num(d.pending),
        }),
        data,
      };
    case 'renewal_removed':
      return {
        title: n.leagueName,
        body: renewalRemovedBody({ commissioner: String(d.commissioner_name ?? 'The commissioner'), season, league: n.leagueName }),
        data,
      };
    case 'season_set':
      return {
        title: n.leagueName,
        body: seasonSetBody({
          league: n.leagueName,
          season,
          draftDate: typeof d.draft_date === 'string' ? d.draft_date : null,
          zone,
        }),
        data,
      };
    default:
      return null;
  }
}

// ===========================================================================
// Claims (20261211000000): the ONE claim notice, 'claim_won', to the claimant
// whose claim FILLED at the open. A claim that did not go through gets no
// notification and no message (Giorgio, 2026-11-23, docs/PRODUCT_RULES.md), and
// the schema's CHECK has no kind for one, so this list can never grow a
// "lost" or "failed" entry without a migration AND a ruling.
//
// COPY, VERBATIM (PRODUCT_RULES 2026-11-23, board #call-claims-order: "The claim
// that fills keeps its approved words"): title "AMGN is yours", body "$187.20 at
// the open · paid by selling DIS". A claim paid from CASH (budget leagues:
// claims.funded_by = 'cash', no sale) is the same line with the half that is not
// true left off: "$187.20 at the open" (Stocks tab plan, point 12, 2026-11-30:
// the Planner's reading, a cut of approved words and no new ones). Funding that
// contradicts itself (a sale with no stock sold, or cash with one) is never
// worded as either: it settles 'skipped', push_error 'inconsistent_claim'.
//
// WHEN: "A claim that fills sends a notification the next morning" (2026-11-23).
// The run is at the open, so the push goes as soon as the row exists; a row
// still undelivered after the run's own Eastern day (an outage, or rows written
// before this function knew the kind) is NOT sent late: "at the open" a day or
// more after the open would mislead. It settles 'skipped' ('superseded').
// ===========================================================================

export const CLAIM_KINDS = ['claim_won'] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

/** The claims row, read at send time by the claim_id the notice carries. */
export interface ClaimRow {
  id: string;
  league_id: string;
  user_id: string;
  symbol: string;
  sell_symbol: string | null;
  funded_by: string;
  status: string;
  run_date: string;
  buy_trade_id: string | null;
  /** What the claims commit recorded. It writes `fill` on every win: 'open' from the opening pass, 'late'
   * from a later one. */
  outcome?: { fill?: unknown } | null;
}

/** The claim's buy (claims.buy_trade_id -> trades), the ONLY source of the fill price. */
export interface ClaimBuyTrade {
  id: string;
  league_id: string;
  user_id: string;
  symbol: string;
  action: string;
  price: number | string;
}

export interface ClaimWonFacts {
  /** The notice row's own recipient and league. */
  row: { league_id: string; user_id: string };
  claim: ClaimRow | null;
  trade: ClaimBuyTrade | null;
  /** The recipient's seat is ACTIVE: a league_members row with hidden_at and deleted_at both NULL. */
  isMember: boolean;
  now: Date;
}

export type ClaimWonDecision =
  | { send: true; message: { title: string; body: string; data: Record<string, string> } }
  | { send: false; outcome: 'not_in_order' | 'superseded' | 'inconsistent_claim' };

/** "$187.20", "$1,234.50": US dollars, always two decimals. */
export function formatUsd(n: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(n);
}

/** The Eastern calendar date of an instant, "YYYY-MM-DD" (a claim's run_date is its trading day, an Eastern date). */
export function easternDate(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: PUSH_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(d);
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The approved words for a claim that filled. `sellSymbol` is the stock the claim sold, or null
 * for a claim paid from cash. `atOpen`: the commit recorded an opening fill; "at the open" is said only
 * then, so a fill nothing vouches for never claims it. Every argument is a server-read value. */
export function claimWonMessage(symbol: string, price: number, sellSymbol: string | null, leagueId: string, atOpen: boolean) {
  const filled = atOpen ? `${formatUsd(price)} at the open` : formatUsd(price);
  return {
    title: `${symbol} is yours`,
    body: sellSymbol === null ? filled : `${filled} · paid by selling ${sellSymbol}`,
    // 'league' opens the League tab (apps/mobile lib/shell/notificationRoute.ts), where the
    // claims report lives (board #call-league-activity). Data only, never shown.
    data: { type: 'claim_won', screen: 'league', league_id: leagueId },
  };
}

/**
 * What to send for a claim_won notice, or why not. Nothing comes from the
 * notice's own detail but the claim id that found these rows: the claim, its
 * buy and the fill price are read fresh, and every one of them must belong to
 * the notice's own recipient and league, or nothing is sent.
 */
export function decideClaimWon(f: ClaimWonFacts): ClaimWonDecision {
  const c = f.claim;
  const t = f.trade;
  // The claim must be this recipient's, in this league, and FILLED with a recorded buy.
  if (!c || c.user_id !== f.row.user_id || c.league_id !== f.row.league_id || c.status !== 'won' || !c.buy_trade_id) {
    return { send: false, outcome: 'superseded' };
  }
  // The buy must be that claim's own: same id, same buyer, same league, same stock, a buy.
  if (
    !t || t.id !== c.buy_trade_id || String(t.user_id) !== c.user_id || t.league_id !== c.league_id ||
    t.symbol !== c.symbol || t.action !== 'buy'
  ) {
    return { send: false, outcome: 'superseded' };
  }
  const price = Number(t.price);
  if (!Number.isFinite(price) || price <= 0) return { send: false, outcome: 'superseded' };
  if (!f.isMember) return { send: false, outcome: 'not_in_order' };
  // "The next morning": the run's own day, never later. Dropped only when the Eastern date of now is
  // LATER than run_date (20261219000000: run_date is the claim's TRADING DAY). Under `regular` a won
  // claim cannot exist before its own run, which is on its run date, so this is the old "equals" at
  // every instant; under `extended` Monday's run is at Sunday 21:00, and its pushes go that evening.
  // ISO dates compare as strings, so a run_date that is not one is refused (fail closed, as "equals" was).
  if (typeof c.run_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.run_date)) return { send: false, outcome: 'superseded' };
  if (easternDate(f.now) > c.run_date) return { send: false, outcome: 'superseded' };
  // The two shapes claims_funding_shape allows. Anything else is bad data: choosing words for it
  // would tell the manager something about their sale that the row cannot back up.
  const paidBySale = c.funded_by === 'sale' && !!c.sell_symbol;
  const paidFromCash = c.funded_by === 'cash' && c.sell_symbol === null;
  if (!paidBySale && !paidFromCash) return { send: false, outcome: 'inconsistent_claim' };
  return { send: true, message: claimWonMessage(c.symbol, price, c.sell_symbol, c.league_id, c.outcome?.fill === 'open') };
}

export type DeliveryOutcome =
  | 'sent'
  | 'inconsistent_claim' // claim_won whose funded_by and sell_symbol disagree: bad data, never worded
  | 'no_token' // no device registered, or notifications turned off
  | 'not_in_order' // left the league (or never in the order) since the notice was created
  | 'unknown_kind' // a kind this function does not deliver: never retried
  | 'superseded' // the event no longer holds (fixed, rescheduled, started): saying it would be wrong
  | 'lookup_failed'
  | 'expo_error'
  | 'expo_ticket_error'
  // A stale 'sending' row whose LAST allowed attempt was already claimed (the
  // run died, or its settle failed, after a send that may have gone out):
  // settled 'failed' WITHOUT sending, so no row is ever pushed more than
  // MAX_PUSH_ATTEMPTS times, whatever keeps failing. See reclaimExhausted.
  | 'attempts_exhausted';

export type PushStatus = 'pending' | 'sent' | 'no_device' | 'skipped' | 'failed';

/**
 * Is this row a RECLAIM of a 'sending' row that has already used its last
 * attempt? (2026-11-11: runs can now overlap, and a failed settle leaves a row
 * 'sending' to be reclaimed after STALE_SENDING_MS. Without this cap a row
 * whose settle failed every time would be re-sent every 10 minutes forever.)
 * `row` is the snapshot the run READ, before its own claim.
 */
export function reclaimExhausted(row: { push_status: string; push_attempts: number }): boolean {
  return row.push_status === 'sending' && Number(row.push_attempts) >= MAX_PUSH_ATTEMPTS;
}

/** Where a claimed row settles. `attempts` INCLUDES the one just made. A
 * transient failure goes back to 'pending' (the next tick retries) until the
 * attempt budget is spent; a definitive outcome settles immediately. */
export function nextPushStatus(outcome: DeliveryOutcome, attempts: number): PushStatus {
  switch (outcome) {
    case 'sent': return 'sent';
    case 'no_token': return 'no_device';
    case 'not_in_order': return 'skipped';
    case 'unknown_kind': return 'skipped';
    case 'superseded': return 'skipped';
    case 'inconsistent_claim': return 'skipped';
    case 'attempts_exhausted': return 'failed';
    default: return attempts >= MAX_PUSH_ATTEMPTS ? 'failed' : 'pending';
  }
}

// ===========================================================================
// Draft auto-start pushes (20261111000000). COPY: the Design Lead's strings,
// VERBATIM (board #call-auto-start: 6cd10b8 / PR #128; blocker clauses from the
// strings box, PR #135). Lines the board does not cover are marked NEW COPY.
// ===========================================================================

/** The kinds this function delivers (and the only ones it selects). */
export const DELIVERED_KINDS = [
  'draft_room_open',
  'draft_started',
  'draft_at_risk',
  'draft_at_risk_reminder',
  'draft_postponed',
  'draft_time_set',
] as const;
export type DeliveredKind = typeof DELIVERED_KINDS[number];

/** A 'draft_time_set' notice waits until the time has been unchanged this long
 * (each change re-stamps the pending row's created_at), so rapid edits coalesce
 * into ONE push carrying the final time. */
export const TIME_SET_QUIET_MS = 2 * 60 * 1000;

/** Fairness (security review M1): at most this many pushes per league per run,
 * so one noisy league can't use the whole MAX_PUSHES_PER_RUN budget. */
export const MAX_PUSHES_PER_LEAGUE_PER_RUN = 20;

/** Round-robin the oldest-first candidates across leagues, capped per league,
 * then cut to `max`. Each league's own order is kept. */
export function fairOrder<T extends { league_id: string }>(rows: T[], max: number, perLeague = MAX_PUSHES_PER_LEAGUE_PER_RUN): T[] {
  const byLeague = new Map<string, T[]>();
  for (const r of rows) {
    const q = byLeague.get(r.league_id) ?? [];
    if (q.length < perLeague) q.push(r);
    byLeague.set(r.league_id, q);
  }
  const out: T[] = [];
  const queues = [...byLeague.values()];
  for (let i = 0; out.length < max && queues.some((q) => i < q.length); i++) {
    for (const q of queues) if (i < q.length && out.length < max) out.push(q[i]);
  }
  return out;
}

/** The push title: the league's name (commissioner free text), with control
 * characters removed and capped (security review L2). */
export function pushTitle(name: string | null): string {
  // deno-lint-ignore no-control-regex
  const clean = (name ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Your league';
  return clean.length > 60 ? `${clean.slice(0, 59)}…` : clean;
}

/** Is this pending notice still inside its debounce window (not yet sendable)? */
export function isDebouncing(kind: string, createdAt: string, now: Date): boolean {
  return kind === 'draft_time_set' && now.getTime() - new Date(createdAt).getTime() < TIME_SET_QUIET_MS;
}

/** draft_notice_context's shape (20261111000000), read at send time. */
export interface NoticeContext {
  kind: string;
  league_id: string;
  user_id: string;
  created_at: string;
  league_name: string | null;
  draft_status: string | null;
  draft_date: string | null;
  draft_order_mode: string | null;
  is_member: boolean;
  is_commissioner: boolean;
  commissioner_name: string | null;
  position: number | null;
  told_time_before?: boolean;
  watch: { draft_date: string; blocked: boolean; blockers: unknown; room_opened_at: string | null } | null;
  postponement: { postponed_from: string; stage: string; reason: string; blockers: unknown } | null;
}

/** The first blocker, as a whole clause ("{first blocker}" in the board copy;
 * every line is the board's, PR #135, unless marked NEW COPY). */
export function blockerReason(blockers: unknown): string {
  const first = Array.isArray(blockers) && blockers.length > 0 ? blockers[0] as Record<string, unknown> : null;
  const code = first ? String(first.code ?? '') : '';
  switch (code) {
    case 'roster_reconfirm_required': {
      const names = Array.isArray(first!.departed)
        ? (first!.departed as Array<Record<string, unknown>>).map((d) => String(d.name ?? '')).filter(Boolean)
        : [];
      if (names.length === 1) return `${names[0]} left the league`;
      if (names.length === 2) return `${names[0]} and ${names[1]} left the league`;
      if (names.length > 2) return `${names.length} managers left the league`;
      return 'a manager left the league'; // NEW COPY (a confirmation row with no readable names)
    }
    case 'playoff_teams_exceeds_members': {
      const p = Number(first!.playoffTeams);
      const m = Number(first!.members);
      if (Number.isFinite(p) && Number.isFinite(m) && p > 0) return `${p} playoff teams, but ${m} teams are in`;
      return 'there are more playoff teams than teams'; // the counts aren't known (a refusal under the lock)
    }
    case 'not_enough_members': return 'fewer than 4 teams have joined';
    case 'slots_infeasible': return "some slots can't be filled";
    case 'budget_infeasible': return "the budget can't fill every roster";
    case 'no_stake_mode': return "the league's stakes aren't set";
    case 'invalid_playoff_teams': return "the number of playoff teams isn't set";
    case 'renewal_replies_pending': return 'not every Season 1 player has answered';
    default: return 'something in League settings needs fixing';
  }
}

const ROOM_LEAD_MS = 60 * 60 * 1000;
const roomTime = (draftDate: string) => new Date(new Date(draftDate).getTime() - ROOM_LEAD_MS).toISOString();

export type NoticeDecision =
  | { send: true; message: { title: string; body: string; data: Record<string, string> } }
  | { send: false; outcome: 'not_in_order' | 'superseded' };

/**
 * What to send for one notice — or why not. Every "why not" re-checks that the
 * event still holds, so nobody is told something that stopped being true
 * between the event and the send (a fixed league, a new time, a started draft).
 * Every time in the words is in `zone`, the RECIPIENT's, and ends in its label.
 */
export function decideNotice(ctx: NoticeContext, zone: string = MARKET_ZONE): NoticeDecision {
  const title = pushTitle(ctx.league_name);
  const data = { type: ctx.kind, screen: 'draft', league_id: ctx.league_id };
  const send = (body: string): NoticeDecision => ({ send: true, message: { title, body, data } });
  if (!ctx.is_member) return { send: false, outcome: 'not_in_order' };
  const notStarted = (ctx.draft_status ?? 'not_started') === 'not_started';
  const currentWatch = !!ctx.watch && !!ctx.draft_date && ctx.watch.draft_date === ctx.draft_date;

  switch (ctx.kind) {
    case 'draft_room_open': {
      // The room opened for THIS draft time and the draft is still ahead.
      if (!notStarted || ctx.postponement || !currentWatch || !ctx.watch!.room_opened_at) {
        return { send: false, outcome: 'superseded' };
      }
      if (ctx.position == null) return { send: false, outcome: 'not_in_order' };
      return send(
        `The draft room is open. You pick ${ordinal(Number(ctx.position))}. The draft starts at ${formatDraftTime(ctx.draft_date!, zone)}.`,
      );
    }
    case 'draft_started': {
      if (notStarted) return { send: false, outcome: 'superseded' };
      if (ctx.position == null) return { send: false, outcome: 'not_in_order' };
      return send(`The draft has started. You pick ${ordinal(Number(ctx.position))}.`);
    }
    case 'draft_at_risk':
    case 'draft_at_risk_reminder': {
      // Still the commissioner, still blocked for the CURRENT time, still ahead.
      if (!ctx.is_commissioner || !notStarted || ctx.postponement || !currentWatch || !ctx.watch!.blocked) {
        return { send: false, outcome: 'superseded' };
      }
      const room = roomTime(ctx.draft_date!);
      if (ctx.kind === 'draft_at_risk_reminder') {
        return send(`One hour left to fix your league. If it isn't ready by ${formatDraftTime(room, zone)}, the draft is postponed.`);
      }
      return send(
        `The draft room can't open yet: ${blockerReason(ctx.watch!.blockers)}. Fix it before ${formatWeekdayTime(room, zone)}, or the draft is postponed.`,
      );
    }
    case 'draft_postponed': {
      if (!ctx.postponement || !notStarted) return { send: false, outcome: 'superseded' }; // a new time is set already
      if (ctx.is_commissioner) {
        // "wasn't ready at": the moment it was judged (the room time, or the start time).
        const judged = ctx.postponement.stage === 'start'
          ? ctx.postponement.postponed_from
          : roomTime(ctx.postponement.postponed_from);
        return send(`The draft is postponed: the league wasn't ready at ${formatDraftTime(judged, zone)}. Fix it, then pick a new time.`);
      }
      const who = ctx.commissioner_name ?? 'The commissioner'; // board: the members' fallback name
      return send(`The draft is postponed. ${who} will pick a new time.`);
    }
    case 'draft_time_set': {
      // Worded from the CURRENT time (the debounce coalesces edits); nothing if
      // it was cleared, postponed or started since.
      if (!notStarted || ctx.postponement || !ctx.draft_date) return { send: false, outcome: 'superseded' };
      const when = formatDraftDateTime(ctx.draft_date, zone);
      // Design Lead (proposed form): "The draft is now {Sun, Oct 4 · 7:00 PM ET}."
      // NEW COPY (first-set variant, flagged): "The draft is set for {…}."
      return send(ctx.told_time_before ? `The draft is now ${when}.` : `The draft is set for ${when}.`);
    }
    default:
      return { send: false, outcome: 'superseded' };
  }
}
