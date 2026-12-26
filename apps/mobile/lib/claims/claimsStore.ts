/**
 * claimsStore: one per app session, shared by the Claims view, the rows on Available / Watching / Top movers and the stock sheet, so
 * a claim placed or cancelled in one shows in all. Keyed by league. Pure: the read and the three writes are injected.
 *
 * ONE WRITE AT A TIME per league: while one is in flight a second place, cancel or reorder is ignored (null), so a stale list can never
 * overwrite a newer one. A reorder is ONE `set_claim_order` call carrying the WHOLE list; it shows at once and goes back on any refusal.
 * A cancel waits for the server (a claim is money). After every write the list is read again: the server is the truth, and a claim the
 * run has resolved is simply gone (nothing is said about it).
 *
 * THE LIST IS THE CALLER'S OWN (RLS), so it belongs to whoever is signed in. `identity` says who that is RIGHT NOW (the live session's user,
 * published the instant a session appears or ends). The moment it differs from the identity the list was read under, everything is dropped
 * and every read or write still in flight is ignored when it lands: a second manager on the same phone never sees the first one's claims
 * or drops, and a failed refresh has nothing old to fall back on.
 *
 * A write that WENT IN but whose read-after failed twice leaves the list `stale`: it may be missing the new claim. `load` reads a stale list
 * again, so the next mount, focus or reload puts it right.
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
  /** A write went in, but the list could not be read again: the list may be missing it. The next `load` reads again. */
  stale: boolean;
}

export const emptyClaims: LeagueClaims = { status: 'idle', claims: [], busy: false, notice: null, stale: false };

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

/**
 * `identity`: who is signed in right now (null = nobody). The default never changes, for a store that has no sign-in (tests, the capture seam).
 * `onSettled`: a read no longer holds a claim this list did (your own cancel is taken off before its read): it filled or ended on the server.
 */
export function createClaimsStore(io: ClaimsIo, identity: () => string | null = () => null, onSettled: (leagueId: string) => void = () => {}): ClaimsStore {
  const state = new Map<string, LeagueClaims>();
  const listeners = new Set<() => void>();
  const readSeq = new Map<string, number>();
  /** The identity the held lists were read under; undefined until the first call. */
  let owner: string | null | undefined;
  /** Counts identity changes: a read or a write that started in an earlier epoch is somebody else's and is dropped when it lands. */
  let epoch = 0;

  const get = (id: string): LeagueClaims => state.get(id) ?? emptyClaims;
  const set = (id: string, v: LeagueClaims) => {
    state.set(id, v);
    for (const fn of [...listeners]) fn();
  };
  /** Any read started before this is out of date. */
  const bump = (id: string) => readSeq.set(id, (readSeq.get(id) ?? 0) + 1);
  /** Every call that reads or writes starts here: if the signed-in person changed, the previous person's lists are dropped first. */
  function sync(): void {
    const who = identity();
    if (owner === undefined) {
      owner = who;
      return;
    }
    if (who === owner) return;
    owner = who;
    epoch += 1;
    state.clear();
    for (const fn of [...listeners]) fn();
  }
  /** Whether the lists held belong to whoever is signed in now (a render reads this; it never changes anything). */
  const mine = () => owner === undefined || identity() === owner;

  /** Reads the list again. True when this read is settled (applied, or overtaken by a newer read or another person); false when it FAILED. */
  async function read(leagueId: string): Promise<boolean> {
    const e = epoch;
    bump(leagueId);
    const seq = readSeq.get(leagueId);
    let claims: PendingClaim[] | null = null;
    try {
      const { data, error } = await io.read(leagueId);
      claims = error ? null : parsePendingClaims(data);
    } catch {
      claims = null;
    }
    if (e !== epoch || readSeq.get(leagueId) !== seq) return true;
    const cur = get(leagueId);
    // A failed read keeps what is known; with nothing known yet the league reads as failed.
    if (claims === null) {
      set(leagueId, cur.status === 'ready' ? cur : { ...cur, status: 'failed' });
      return false;
    }
    set(leagueId, { ...cur, status: 'ready', claims, stale: false });
    const now = new Set(claims.map((c) => c.symbol));
    if (cur.claims.some((c) => !now.has(c.symbol))) onSettled(leagueId);
    return true;
  }

  /** The read after a write that went in, tried twice. The list is stale until ANY read lands (also when a newer read overtakes this one and fails), so the next load reads it. */
  async function reconcile(leagueId: string): Promise<void> {
    set(leagueId, { ...get(leagueId), stale: true });
    const e = epoch;
    if (await read(leagueId) || e !== epoch) return;
    await read(leagueId);
  }

  async function send(call: () => Promise<{ data: unknown; error: unknown }>): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      return parseClaimReply(await call());
    } catch {
      return { ok: false, reason: 'transport' };
    }
  }

  return {
    peek: (leagueId) => (leagueId && mine() ? get(leagueId) : emptyClaims),
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    async load(leagueId, force = false) {
      sync();
      const cur = get(leagueId);
      if (!force && (cur.status === 'loading' || (cur.status === 'ready' && !cur.stale))) return;
      // A write owns the list while it is in flight; it reads again itself when it settles.
      if (cur.busy) return;
      if (cur.status !== 'ready') set(leagueId, { ...cur, status: 'loading' });
      await read(leagueId);
    },
    async place(leagueId, symbol, sellSymbol) {
      sync();
      const e = epoch;
      if (get(leagueId).busy) return null;
      bump(leagueId);
      set(leagueId, { ...get(leagueId), busy: true, notice: null });
      const reply = await send(() => io.place(leagueId, symbol.toUpperCase(), sellSymbol));
      if (e !== epoch) return null;
      set(leagueId, { ...get(leagueId), busy: false });
      if (reply.ok) {
        await reconcile(leagueId);
        return { ok: true };
      }
      const refusal = placeRefusal(reply.reason, { symbol: symbol.toUpperCase(), sellSymbol });
      if (refusal.reload) await reconcile(leagueId);
      return { ok: false, line: refusal.line };
    },
    async cancel(leagueId, symbol) {
      sync();
      const e = epoch;
      if (get(leagueId).busy) return null;
      bump(leagueId);
      set(leagueId, { ...get(leagueId), busy: true, notice: null });
      const reply = await send(() => io.cancel(leagueId, symbol.toUpperCase()));
      if (e !== epoch) return null;
      const cur = get(leagueId);
      if (reply.ok) {
        set(leagueId, { ...cur, busy: false, claims: removeClaim(cur.claims, symbol) });
        await reconcile(leagueId);
        return true;
      }
      const refusal = writeRefusal(reply.reason);
      set(leagueId, { ...cur, busy: false, notice: refusal.line });
      if (refusal.reload) await reconcile(leagueId);
      return false;
    },
    async reorder(leagueId, symbols) {
      sync();
      const e = epoch;
      const before = get(leagueId);
      if (before.busy) return null;
      const next = applyOrder(before.claims, symbols);
      // Not the same claims, or nothing moved: nothing is sent.
      if (!next || next.every((c, i) => c.symbol === before.claims[i].symbol)) return null;
      bump(leagueId);
      set(leagueId, { ...before, claims: next, busy: true, notice: null });
      const reply = await send(() => io.setOrder(leagueId, symbols));
      if (e !== epoch) return null;
      if (reply.ok) {
        set(leagueId, { ...get(leagueId), busy: false });
        await reconcile(leagueId);
        return true;
      }
      const refusal = writeRefusal(reply.reason);
      set(leagueId, { ...get(leagueId), claims: before.claims, busy: false, notice: refusal.line });
      if (refusal.reload) await reconcile(leagueId);
      return false;
    },
    clearNotice(leagueId) {
      sync();
      const cur = get(leagueId);
      if (cur.notice) set(leagueId, { ...cur, notice: null });
    },
  };
}
