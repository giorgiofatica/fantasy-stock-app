/**
 * claimsStore: one per app session, shared by the Claims view, the rows on Available / Watching / Top movers and the stock sheet, so
 * a claim placed or cancelled in one shows in all. Keyed by league. Pure: the read and the three writes are injected.
 *
 * ONE WRITE AT A TIME per league: while one is in flight a second place, cancel or reorder is ignored (null), so a stale list can never
 * overwrite a newer one. A reorder is ONE `set_claim_order` call carrying the WHOLE list; it shows at once and goes back on any refusal.
 * A cancel waits for the server (a claim is money). After every write the list is read again: the server is the truth, and a claim the
 * run has resolved is simply gone (nothing is said about it).
 */
import { applyOrder, parsePendingClaims, removeClaim, type PendingClaim } from './claims';
import { parseClaimReply, placeRefusal, writeRefusal } from './refusals';

export interface ClaimsIo {
  /** The raw `{ data, error }` of the caller's pending claims in a league; may throw. */
  read(leagueId: string): Promise<{ data: unknown; error: unknown }>;
  place(leagueId: string, symbol: string, sellSymbol: string | null): Promise<{ data: unknown; error: unknown }>;
  cancel(leagueId: string, symbol: string): Promise<{ data: unknown; error: unknown }>;
  setOrder(leagueId: string, symbols: string[]): Promise<{ data: unknown; error: unknown }>;
}

export interface LeagueClaims {
  /** 'failed': the first read did not answer (never shown as "none pending"). */
  status: 'idle' | 'loading' | 'ready' | 'failed';
  claims: PendingClaim[];
  /** A write is in flight. */
  busy: boolean;
  /** The line a refused cancel or reorder shows above the list; cleared by the next write. */
  notice: string | null;
}

export const emptyClaims: LeagueClaims = { status: 'idle', claims: [], busy: false, notice: null };

export type PlaceOutcome = { ok: true } | { ok: false; line: string | null };

export interface ClaimsStore {
  peek(leagueId: string | null): LeagueClaims;
  subscribe(fn: () => void): () => void;
  /** Reads unless one is in flight or answered; `force` reads again. */
  load(leagueId: string, force?: boolean): Promise<void>;
  /** Null: a write is already in flight, nothing was sent. */
  place(leagueId: string, symbol: string, sellSymbol: string | null): Promise<PlaceOutcome | null>;
  cancel(leagueId: string, symbol: string): Promise<boolean | null>;
  /** `symbols` is the whole list in its new order. */
  reorder(leagueId: string, symbols: string[]): Promise<boolean | null>;
  clearNotice(leagueId: string): void;
}

export function createClaimsStore(io: ClaimsIo): ClaimsStore {
  const state = new Map<string, LeagueClaims>();
  const listeners = new Set<() => void>();
  const readSeq = new Map<string, number>();

  const get = (id: string): LeagueClaims => state.get(id) ?? emptyClaims;
  const set = (id: string, v: LeagueClaims) => {
    state.set(id, v);
    for (const fn of [...listeners]) fn();
  };
  /** Any read started before this is out of date. */
  const bump = (id: string) => readSeq.set(id, (readSeq.get(id) ?? 0) + 1);

  async function read(leagueId: string): Promise<void> {
    bump(leagueId);
    const seq = readSeq.get(leagueId);
    let claims: PendingClaim[] | null = null;
    try {
      const { data, error } = await io.read(leagueId);
      claims = error ? null : parsePendingClaims(data);
    } catch {
      claims = null;
    }
    if (readSeq.get(leagueId) !== seq) return;
    const cur = get(leagueId);
    // A failed read keeps what is known; with nothing known yet the league reads as failed.
    if (claims === null) set(leagueId, cur.status === 'ready' ? cur : { ...cur, status: 'failed' });
    else set(leagueId, { ...cur, status: 'ready', claims });
  }

  async function send(call: () => Promise<{ data: unknown; error: unknown }>): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      return parseClaimReply(await call());
    } catch {
      return { ok: false, reason: 'transport' };
    }
  }

  return {
    peek: (leagueId) => (leagueId ? get(leagueId) : emptyClaims),
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    async load(leagueId, force = false) {
      const cur = get(leagueId);
      if (!force && (cur.status === 'loading' || cur.status === 'ready')) return;
      // A write owns the list while it is in flight; it reads again itself when it settles.
      if (cur.busy) return;
      if (cur.status !== 'ready') set(leagueId, { ...cur, status: 'loading' });
      await read(leagueId);
    },
    async place(leagueId, symbol, sellSymbol) {
      if (get(leagueId).busy) return null;
      bump(leagueId);
      set(leagueId, { ...get(leagueId), busy: true, notice: null });
      const reply = await send(() => io.place(leagueId, symbol.toUpperCase(), sellSymbol));
      set(leagueId, { ...get(leagueId), busy: false });
      if (reply.ok) {
        await read(leagueId);
        return { ok: true };
      }
      const refusal = placeRefusal(reply.reason, { symbol: symbol.toUpperCase(), sellSymbol });
      if (refusal.reload) await read(leagueId);
      return { ok: false, line: refusal.line };
    },
    async cancel(leagueId, symbol) {
      if (get(leagueId).busy) return null;
      bump(leagueId);
      set(leagueId, { ...get(leagueId), busy: true, notice: null });
      const reply = await send(() => io.cancel(leagueId, symbol.toUpperCase()));
      const cur = get(leagueId);
      if (reply.ok) {
        set(leagueId, { ...cur, busy: false, claims: removeClaim(cur.claims, symbol) });
        await read(leagueId);
        return true;
      }
      const refusal = writeRefusal(reply.reason);
      set(leagueId, { ...cur, busy: false, notice: refusal.line });
      if (refusal.reload) await read(leagueId);
      return false;
    },
    async reorder(leagueId, symbols) {
      const before = get(leagueId);
      if (before.busy) return null;
      const next = applyOrder(before.claims, symbols);
      // Not the same claims, or nothing moved: nothing is sent.
      if (!next || next.every((c, i) => c.symbol === before.claims[i].symbol)) return null;
      bump(leagueId);
      set(leagueId, { ...before, claims: next, busy: true, notice: null });
      const reply = await send(() => io.setOrder(leagueId, symbols));
      if (reply.ok) {
        set(leagueId, { ...get(leagueId), busy: false });
        await read(leagueId);
        return true;
      }
      const refusal = writeRefusal(reply.reason);
      set(leagueId, { ...get(leagueId), claims: before.claims, busy: false, notice: refusal.line });
      if (refusal.reload) await read(leagueId);
      return false;
    },
    clearNotice(leagueId) {
      const cur = get(leagueId);
      if (cur.notice) set(leagueId, { ...cur, notice: null });
    },
  };
}
