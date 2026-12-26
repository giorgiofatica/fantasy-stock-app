import { parseSlotShape, type SlotShape } from './tierContract';
import { functionOk, readFunctionRefusal } from '../functionRefusal';
/**
 * recordTradeOutcome: turns one record-trade call into a single outcome the
 * screens can act on. supabase-js resolves every result as { data, error }
 * (CLAUDE.md success-signal #5): a 200 refusal comes back as data, and a
 * non-2xx comes back as an error whose context is the Response, so the body
 * is read from there. A 503 calendar_unavailable keeps the review open
 * (it is not a failed trade). A transport failure is 'network', never 'ok'.
 */
export type RecordTradeOutcome =
  /** `sale`: only a swap's reply has one (the sold half; `trade` is the buy). Kept as the server sent it: readTradeFill decides whether it is usable. */
  | { kind: 'ok'; trade: unknown; sale?: unknown }
  /** `symbol`: the stock a no_price or no_live_price refusal is about (a swap has two, and the line must name the right one). */
  | { kind: 'refused'; reason: string; symbol?: string; marketReason?: string; nextOpenAt?: string | null; tier?: { price: number | null; openSlots: SlotShape[] } }
  | { kind: 'unavailable' }
  | { kind: 'network' };

interface RecordTradeBody {
  ok?: unknown;
  trade?: unknown;
  sale?: unknown;
  symbol?: unknown;
  reason?: unknown;
  market_reason?: unknown;
  next_open_at?: unknown;
}

function refusedFrom(body: RecordTradeBody, reason: string): RecordTradeOutcome {
  if (reason === 'no_eligible_slot') {
    // The contract's refusal carries the open slots (validated; a malformed list is dropped, never guessed).
    const raw = (body as { open_slots?: unknown }).open_slots;
    const openSlots = Array.isArray(raw) ? raw.map(parseSlotShape) : [];
    const price = typeof (body as { price?: unknown }).price === 'number' ? (body as { price: number }).price : null;
    return { kind: 'refused', reason, tier: { price, openSlots: openSlots.every((x) => x !== null) ? (openSlots as SlotShape[]) : [] } };
  }
  if (reason === 'calendar_unavailable') return { kind: 'unavailable' };
  // 'unhandled' is a server fault: the trade may or may not have been written.
  if (reason === 'unhandled') return { kind: 'network' };
  const out: RecordTradeOutcome = { kind: 'refused', reason };
  // Only the two price refusals name a stock worth keeping: either half of a swap can be the one with no price.
  if ((reason === 'no_price' || reason === 'no_live_price') && typeof body.symbol === 'string' && body.symbol) out.symbol = body.symbol;
  if (typeof body.market_reason === 'string') out.marketReason = body.market_reason;
  if ('next_open_at' in body) out.nextOpenAt = typeof body.next_open_at === 'string' ? body.next_open_at : null;
  return out;
}

/**
 * On readFunctionRefusal (lifted from this file, PR #143): it reads the same
 * { data, error } shape and the same Response-on-context path, so this keeps
 * only the trade-specific mapping on top. One narrow case changed: a 2xx
 * { ok: false } with no reason string used to fall to a generic refusal; it
 * now reads as 'unhandled' the same way a server-sent reason:'unhandled'
 * does, so it lands on network (unconfirmed) instead — a stricter default,
 * since the body is malformed and the outcome is genuinely unknown.
 */
export async function readRecordTradeOutcome(result: { data: unknown; error: unknown }): Promise<RecordTradeOutcome> {
  const r = await readFunctionRefusal(result.data, result.error);
  if (r.transport) return { kind: 'network' };

  if (functionOk(r)) {
    const body = r.body as RecordTradeBody;
    if (body.ok === true) return 'sale' in body && body.sale !== undefined ? { kind: 'ok', trade: body.trade, sale: body.sale } : { kind: 'ok', trade: body.trade };
    return { kind: 'refused', reason: 'unhandled' };
  }

  const reason = r.reason as string;
  const body = r.body as RecordTradeBody;
  // A non-2xx 5xx that isn't the calendar's 503 is a server fault: it may have written. Unconfirmed.
  if (typeof r.status === 'number' && r.status >= 500 && reason !== 'calendar_unavailable') {
    return { kind: 'network' };
  }
  return refusedFrom(body, reason);
}
