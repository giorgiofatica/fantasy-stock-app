/**
 * Hermetic tests for ./run.ts: the bounded Expo calls and the OVERLAP claims.
 * No DB, no network: `admin` is an in-memory league_notifications that applies
 * every filter the code sends (eq / in / the stale-reclaim or()) truthfully, so
 * a claim that stops being conditional, or a reclaim cutoff that moves, shows
 * up as a second send. Expo and the token lookup are injected spies.
 *
 * WHY overlap matters now (2026-11-11): the handler answers 202 at once, so the
 * next minute's cron run is dispatched while this one may still be delivering.
 *
 * Run from repo root:
 *   deno test --allow-read --allow-env supabase/functions/draft-order-notify/run.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PUSH_TIMEOUT_MS } from '../_shared/notice-delivery.ts';
import type { PushMessage, PushSendResult } from '../_shared/push.ts';
import { EDGE_WALL_CLOCK_MAX_MS, MAX_PUSH_ATTEMPTS, MAX_ROW_HOLD_ESTIMATE_MS, nextPushStatus, reclaimExhausted, STALE_SENDING_MS } from './plan.ts';
import { runDraftOrderNotify } from './run.ts';

// ---------------------------------------------------------------------------
// In-memory PostgREST-ish client
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;

/** The one or() shape run.ts sends: pending, or sending with push_attempted_at < T. */
function orMatcher(expr: string): (r: Row) => boolean {
  const m = /^push_status\.eq\.pending,and\(push_status\.eq\.sending,push_attempted_at\.lt\.([^)]+)\)$/.exec(expr);
  if (!m) throw new Error(`fake: unsupported or(): ${expr}`);
  const cutoff = Date.parse(m[1]);
  return (r) =>
    r.push_status === 'pending' ||
    (r.push_status === 'sending' && typeof r.push_attempted_at === 'string' && Date.parse(r.push_attempted_at) < cutoff);
}

class Query {
  private filters: ((r: Row) => boolean)[] = [];
  private patch: Row | null = null;
  private lim = Infinity;
  private orderKey: string | null = null;
  private cols: string[] | null = null;
  constructor(private db: FakeDb, private table: string) {}
  select(cols?: string) { this.cols = cols ? cols.split(',').map((c) => c.trim()) : null; return this; }
  /** ONLY the selected columns come back, as from PostgREST: a column the code reads but forgot to select is
   * absent here too, not silently supplied by the whole stored row. */
  private project(r: Row): Row {
    return this.cols ? Object.fromEntries(this.cols.map((c) => [c, r[c]])) : { ...r };
  }
  update(patch: Row) { this.patch = patch; return this; }
  eq(col: string, v: unknown) { this.filters.push((r) => r[col] === v); return this; }
  in(col: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[col])); return this; }
  or(expr: string) { this.filters.push(orMatcher(expr)); return this; }
  order(col: string, _o?: unknown) { this.orderKey = col; return this; }
  limit(n: number) { this.lim = n; return this; }
  private exec(): { data: Row[]; error: null } {
    const rows = this.db.tables[this.table] ?? [];
    let hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.patch) {
      // Atomic per statement, like Postgres: match and write in one step.
      for (const r of hit) Object.assign(r, this.patch);
      this.db.writes.push({ table: this.table, patch: this.patch, matched: hit.length });
      return { data: hit.map((r) => this.project(r)), error: null };
    }
    if (this.orderKey) hit = [...hit].sort((a, b) => String(a[this.orderKey!]).localeCompare(String(b[this.orderKey!])));
    return { data: hit.slice(0, this.lim).map((r) => this.project(r)), error: null };
  }
  async maybeSingle() {
    await this.db.tick();
    const fault = this.patch ? this.db.updateFault?.(this.patch) : null;
    if (fault) return { data: null, error: fault }; // nothing written
    const readFault = this.patch ? null : this.db.readFault?.(this.table);
    if (readFault) return { data: null, error: readFault };
    const { data } = this.exec();
    return { data: data[0] ?? null, error: null };
  }
  then<T>(res: (v: { data: Row[]; error: null }) => T, rej?: (e: unknown) => unknown) {
    return this.db.selectGate().then(() => this.exec()).then(res, rej);
  }
}

class FakeDb {
  tables: Record<string, Row[]> = { league_notifications: [], leagues: [] };
  writes: { table: string; patch: Row; matched: number }[] = [];
  ctx = new Map<string, unknown>();
  /** Awaited before every notice SELECT resolves (lets a test line two runs up). */
  selectGate: () => Promise<void> = () => Promise.resolve();
  tick = () => Promise.resolve();
  /** Return an error object to fail an UPDATE with that patch (nothing is written). */
  updateFault: ((patch: Row) => unknown) | null = null;
  /** Return an error object to fail a single-row READ of that table. */
  readFault: ((table: string) => unknown) | null = null;
  from(t: string) { return new Query(this, t); }
  rpc(name: string, args?: { p_notice_id?: string }) {
    if (name === 'open_due_draft_rooms') return Promise.resolve({ data: 0, error: null });
    if (name === 'finalize_due_draft_orders') return Promise.resolve({ data: 0, error: null });
    if (name === 'draft_notice_context') return Promise.resolve({ data: this.ctx.get(args!.p_notice_id!) ?? null, error: null });
    throw new Error(`fake: unexpected rpc ${name}`);
  }
  row(id: string) { return this.tables.league_notifications.find((r) => r.id === id)!; }
}

const T0 = Date.parse('2026-11-11T19:00:00.000Z');
const LEAGUE = '00000000-0000-0000-0000-00000000000a';
const USER = '00000000-0000-0000-0000-0000000000u1';

/** A draft_started notice for a member at position 3, with its live context. */
function addDraftStarted(db: FakeDb, id: string, over: Row = {}) {
  db.tables.league_notifications.push({
    id, league_id: LEAGUE, user_id: USER, kind: 'draft_started', created_at: new Date(T0 - 60_000).toISOString(),
    subject_user_id: null, detail: null, push_status: 'pending', push_attempts: 0, push_attempted_at: null, ...over,
  });
  db.ctx.set(id, {
    kind: 'draft_started', league_id: LEAGUE, user_id: USER, created_at: new Date(T0).toISOString(), league_name: 'League A',
    draft_status: 'in_progress', draft_date: new Date(T0).toISOString(), draft_order_mode: 'random', is_member: true,
    is_commissioner: false, commissioner_name: 'Gio', position: 3, watch: null, postponement: null,
  });
}

function addRenewal(db: FakeDb, id: string) {
  db.tables.leagues.push({ id: LEAGUE, name: 'League A' });
  db.tables.league_notifications.push({
    id, league_id: LEAGUE, user_id: USER, kind: 'renewal_invite', created_at: new Date(T0 - 60_000).toISOString(),
    subject_user_id: null, detail: { commissioner_name: 'Gio', season_number: 2 }, push_status: 'pending',
    push_attempts: 0, push_attempted_at: null,
  });
}

interface Sent { token: string; msg: PushMessage; opts?: { timeoutMs?: number } }
function expo(result: PushSendResult | (() => Promise<PushSendResult>) = { sent: true }) {
  const sent: Sent[] = [];
  const fn = (token: string, msg: PushMessage, opts?: { timeoutMs?: number }) => {
    sent.push({ token, msg, opts });
    return typeof result === 'function' ? result() : Promise.resolve(result);
  };
  return { fn, sent };
}
const tokenOk = () => Promise.resolve({ token: 'ExponentPushToken[test]', enabled: true, lookupFailed: false });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Silence the run's own console.error lines (settle failed etc.) inside one test. */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const e = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = e; }
}

// ---------------------------------------------------------------------------
// 1. Every Expo call is bounded
// ---------------------------------------------------------------------------
Deno.test('draft-kind delivery passes { timeoutMs: PUSH_TIMEOUT_MS } to sendExpoPush', async () => {
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  const x = expo();
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 1);
  assertEquals(x.sent[0].opts, { timeoutMs: PUSH_TIMEOUT_MS });
  assertEquals(PUSH_TIMEOUT_MS, 4000);
  assertEquals(db.row('n1').push_status, 'sent');
  assertEquals(r.outcomes, { sent: 1 });
});

Deno.test('renewal-kind delivery (the second call site) passes { timeoutMs: PUSH_TIMEOUT_MS } too', async () => {
  const db = new FakeDb();
  addRenewal(db, 'r1');
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 1);
  assertEquals(x.sent[0].opts, { timeoutMs: PUSH_TIMEOUT_MS });
  assertEquals(db.row('r1').push_status, 'sent');
});

Deno.test('a timed-out push (expo_error, as _shared/push.ts reports it) takes the normal failed-send path', async () => {
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  const x = expo({ sent: false, reason: 'expo_error' });
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  // Attempt 1 of MAX_PUSH_ATTEMPTS: back to pending for the next tick, error recorded.
  assertEquals(db.row('n1').push_status, 'pending');
  assertEquals(db.row('n1').push_attempts, 1);
  assertEquals(db.row('n1').push_error, 'expo_error');
  assertEquals(r.outcomes, { retry_expo_error: 1 });

  // ...and the attempt budget still ends it as 'failed', not a forever-retry.
  for (let i = 2; i <= MAX_PUSH_ATTEMPTS; i++) {
    await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 + i * 60_000 });
  }
  assertEquals(db.row('n1').push_status, 'failed');
  assertEquals(x.sent.length, MAX_PUSH_ATTEMPTS);
});

// ---------------------------------------------------------------------------
// 2. Overlap: exactly one run claims a row
// ---------------------------------------------------------------------------
Deno.test('two runs that READ the same pending row at once: exactly one claims it and sends', async () => {
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  // Hold both runs' SELECTs until both have issued them, so each has the same
  // snapshot (pending, 0) in hand before either claims.
  let waiting = 0;
  const both = deferred<void>();
  db.selectGate = () => {
    if (++waiting === 2) both.resolve();
    return both.promise;
  };
  const x = expo();
  const deps = { admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 };
  const [a, b] = await Promise.all([runDraftOrderNotify(deps), runDraftOrderNotify(deps)]);
  assertEquals(x.sent.length, 1, `sent ${x.sent.length} times: the claim is not conditional`);
  const outcomes = [a.outcomes, b.outcomes].map((o) => JSON.stringify(o)).sort();
  assertEquals(outcomes, [JSON.stringify({ claim_lost: 1 }), JSON.stringify({ sent: 1 })]);
  assertEquals(db.row('n1').push_status, 'sent');
  assertEquals(db.row('n1').push_attempts, 1);
});

Deno.test('a second run while the first is mid-send (row in sending) does not see or claim it', async () => {
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  const hold = deferred<PushSendResult>();
  const x = expo(() => hold.promise);
  const first = runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  // Let the first run reach Expo (row claimed, held in 'sending').
  while (x.sent.length === 0) await new Promise((r) => setTimeout(r, 1));
  assertEquals(db.row('n1').push_status, 'sending');

  // The next minute's cron fires while the first still holds the row.
  const y = expo();
  const second = await runDraftOrderNotify({ admin: db, sendExpoPush: y.fn, getTargetToken: tokenOk, now: () => T0 + 60_000 });
  assertEquals(y.sent.length, 0);
  assertEquals(second.examined, 0);

  hold.resolve({ sent: true });
  await first;
  assertEquals(db.row('n1').push_status, 'sent');
});

// ---------------------------------------------------------------------------
// 3. Reclaim only after STALE_SENDING_MS, and that clears any live hold
// ---------------------------------------------------------------------------
/** A row a run claimed at T0 and never settled (the run died, or its settle failed). */
function strandedAt(db: FakeDb, id: string, claimedAt: number, attempts = 1) {
  addDraftStarted(db, id, { push_status: 'sending', push_attempts: attempts, push_attempted_at: new Date(claimedAt).toISOString() });
}

Deno.test('a sending row is NOT reclaimed before STALE_SENDING_MS, and IS reclaimed after it', async () => {
  for (const [age, reclaimed] of [[0, false], [MAX_ROW_HOLD_ESTIMATE_MS, false], [EDGE_WALL_CLOCK_MAX_MS, false], [STALE_SENDING_MS - 1, false], [STALE_SENDING_MS + 1, true]] as const) {
    const db = new FakeDb();
    strandedAt(db, 'n1', T0);
    const x = expo();
    await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 + age });
    assertEquals(x.sent.length, reclaimed ? 1 : 0, `age ${age} ms: reclaimed=${x.sent.length === 1}`);
    if (reclaimed) assertEquals(db.row('n1').push_attempts, 2, 'a reclaim is a new claim: attempts bumped');
  }
});

Deno.test('a live run holding a row for the full bounded time is not double-sent by an overlapping run', async () => {
  // Run A claims at T0 and its Expo call hangs for the whole hold estimate
  // (4 s cap + slow DB legs); run B fires at the end of that window.
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  const hold = deferred<PushSendResult>();
  const x = expo(() => hold.promise);
  const a = runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  while (x.sent.length === 0) await new Promise((r) => setTimeout(r, 1));
  const y = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: y.fn, getTargetToken: tokenOk, now: () => T0 + MAX_ROW_HOLD_ESTIMATE_MS + 1 });
  // And one at the wall-clock limit, the longest any live run can exist.
  await runDraftOrderNotify({ admin: db, sendExpoPush: y.fn, getTargetToken: tokenOk, now: () => T0 + EDGE_WALL_CLOCK_MAX_MS });
  assertEquals(y.sent.length, 0, 'an overlapping run reclaimed a row a live run still held');
  hold.resolve({ sent: true });
  await a;
  assertEquals(x.sent.length, 1);
  assertEquals(db.row('n1').push_status, 'sent');
});

Deno.test('STALE_SENDING_MS clears the hold bounds with margin (numbers)', () => {
  // Per row: claim + context + token reads + a 4 s-capped Expo call + settle.
  assert(MAX_ROW_HOLD_ESTIMATE_MS >= PUSH_TIMEOUT_MS + 6 * 1000, `per-row estimate ${MAX_ROW_HOLD_ESTIMATE_MS} ms`);
  assert(STALE_SENDING_MS >= 10 * MAX_ROW_HOLD_ESTIMATE_MS, `${STALE_SENDING_MS} vs per-row ${MAX_ROW_HOLD_ESTIMATE_MS}`);
  // Absolute: no invocation outlives the edge wall clock (400 s paid), however
  // slow its DB calls. Keep at least a minute over it for clock skew.
  assert(STALE_SENDING_MS >= EDGE_WALL_CLOCK_MAX_MS + 60_000, `${STALE_SENDING_MS} vs wall clock ${EDGE_WALL_CLOCK_MAX_MS}`);
});

// ---------------------------------------------------------------------------
// 4. A failed settle is at-least-once, never a storm
// ---------------------------------------------------------------------------
Deno.test('a failed settle leaves the row sending: re-sent once per STALE_SENDING_MS at most, then settles', async () => {
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  const x = expo();
  // The SETTLE fails (a transient write error); claims still succeed.
  let breakSettle = true;
  db.updateFault = (patch) => (breakSettle && patch.push_status !== 'sending' ? { code: '08006', message: 'stub' } : null);
  const deps = (t: number) => ({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => t });

  const r1 = await quiet(() => runDraftOrderNotify(deps(T0)));
  assertEquals(r1.outcomes, { settle_failed: 1 });
  assertEquals(db.row('n1').push_status, 'sending', 'a failed settle must leave the row reclaimable');
  assertEquals(x.sent.length, 1);

  // Every minute for the next 10 minutes: nothing re-sent.
  for (let m = 1; m * 60_000 < STALE_SENDING_MS; m++) await runDraftOrderNotify(deps(T0 + m * 60_000));
  assertEquals(x.sent.length, 1, 'a stuck row was re-sent before STALE_SENDING_MS');

  // After it: reclaimed once (at-least-once), and this time the settle lands.
  breakSettle = false;
  await runDraftOrderNotify(deps(T0 + STALE_SENDING_MS + 1));
  assertEquals(x.sent.length, 2);
  assertEquals(db.row('n1').push_status, 'sent');
  assertEquals(db.row('n1').push_attempts, 2);
});

// ---------------------------------------------------------------------------
// 5. The claim's version: BOTH halves of (push_status, push_attempts) matter
// ---------------------------------------------------------------------------
/** Gate the next two notice SELECTs so both runs read the same snapshot. */
function gateTwoReads(db: FakeDb) {
  let waiting = 0;
  const both = deferred<void>();
  db.selectGate = () => {
    if (++waiting === 2) both.resolve();
    return both.promise;
  };
}

Deno.test('two runs that READ the same STALE sending row at once: exactly one reclaims and sends', async () => {
  // The case overlap newly makes reachable. Status alone cannot decide it: both
  // claims would match 'sending' -> 'sending'. The attempt count does.
  const db = new FakeDb();
  strandedAt(db, 'n1', T0 - STALE_SENDING_MS - 1, 1);
  gateTwoReads(db);
  const x = expo();
  const deps = { admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 };
  const [a, b] = await Promise.all([runDraftOrderNotify(deps), runDraftOrderNotify(deps)]);
  assertEquals(x.sent.length, 1, `sent ${x.sent.length} times: the claim does not check push_attempts`);
  const outcomes = [a.outcomes, b.outcomes].map((o) => JSON.stringify(o)).sort();
  assertEquals(outcomes, [JSON.stringify({ claim_lost: 1 }), JSON.stringify({ sent: 1 })]);
  assertEquals(db.row('n1').push_attempts, 2);
  assertEquals(db.row('n1').push_status, 'sent');
});

Deno.test('a row SETTLED between a run\'s read and its claim is not claimed again (status half of the version)', async () => {
  // Run B reads the stale 'sending' row; before B claims, the row's owner
  // settles it 'sent' (a settle leaves push_attempts alone). The count alone
  // still matches; only the status eq stops a second push of a sent row.
  const db = new FakeDb();
  strandedAt(db, 'n1', T0 - STALE_SENDING_MS - 1, 1);
  let first = true;
  db.tick = () => {
    if (first) {
      first = false;
      Object.assign(db.row('n1'), { push_status: 'sent', push_error: null });
    }
    return Promise.resolve();
  };
  const x = expo();
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 0, 'a sent row was claimed and pushed again');
  assertEquals(r.outcomes, { claim_lost: 1 });
  assertEquals(db.row('n1').push_status, 'sent');
});

// ---------------------------------------------------------------------------
// 6. GUARD (a): a reclaim at the attempt cap settles 'failed' unsent
// ---------------------------------------------------------------------------
Deno.test('guard (a): a stale sending row that used its last attempt is settled failed WITHOUT a send', async () => {
  assertEquals(reclaimExhausted({ push_status: 'sending', push_attempts: MAX_PUSH_ATTEMPTS }), true);
  assertEquals(reclaimExhausted({ push_status: 'sending', push_attempts: MAX_PUSH_ATTEMPTS - 1 }), false);
  assertEquals(reclaimExhausted({ push_status: 'pending', push_attempts: MAX_PUSH_ATTEMPTS }), false);
  assertEquals(nextPushStatus('attempts_exhausted', MAX_PUSH_ATTEMPTS + 1), 'failed');

  const db = new FakeDb();
  strandedAt(db, 'n1', T0 - STALE_SENDING_MS - 1, MAX_PUSH_ATTEMPTS);
  strandedAt(db, 'n2', T0 - STALE_SENDING_MS - 1, MAX_PUSH_ATTEMPTS - 1);
  db.ctx.set('n2', db.ctx.get('n1'));
  const x = expo();
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 1, 'only the row under the cap is sent');
  assertEquals(db.row('n1').push_status, 'failed');
  assertEquals(db.row('n1').push_error, 'attempts_exhausted');
  assertEquals(db.row('n2').push_status, 'sent');
  assertEquals(r.outcomes, { failed: 1, sent: 1 });
});

Deno.test('guard (a): even if EVERY settle fails, a row is pushed at most MAX_PUSH_ATTEMPTS times, then ends failed', async () => {
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  const x = expo();
  let settlesWork = false;
  db.updateFault = (patch) => (!settlesWork && patch.push_status !== 'sending' ? { code: '08006', message: 'stub' } : null);
  // A run every 10 min + 1 ms for many windows: each reclaims the stuck row.
  for (let w = 0; w < MAX_PUSH_ATTEMPTS + 3; w++) {
    await quiet(() => runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 + w * (STALE_SENDING_MS + 1) }));
  }
  assertEquals(x.sent.length, MAX_PUSH_ATTEMPTS, `pushed ${x.sent.length} times`);
  // Once a settle can land again, the exhausted row ends 'failed', still unsent.
  settlesWork = true;
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 + 20 * STALE_SENDING_MS });
  assertEquals(x.sent.length, MAX_PUSH_ATTEMPTS);
  assertEquals(db.row('n1').push_status, 'failed');
  assertEquals(db.row('n1').push_error, 'attempts_exhausted');
});

// ---------------------------------------------------------------------------
// 7. GUARD (b): a settle lands only on the run's own claim
// ---------------------------------------------------------------------------
Deno.test('guard (b): a run whose row was re-claimed meanwhile does not overwrite the newer claim (settle_lost)', async () => {
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  const hold = deferred<PushSendResult>();
  const x = expo(() => hold.promise);
  const a = runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  while (x.sent.length === 0) await new Promise((r) => setTimeout(r, 1));
  assertEquals(db.row('n1').push_attempts, 1);
  // Another run's claim lands on the row (attempt 2) while A is still in Expo.
  Object.assign(db.row('n1'), { push_status: 'sending', push_attempts: 2, push_attempted_at: new Date(T0 + 1).toISOString() });
  hold.resolve({ sent: true });
  const r = await a;
  assertEquals(r.outcomes, { settle_lost: 1 }, 'a lost settle is its own outcome, not settle_failed');
  assertEquals(db.row('n1').push_status, 'sending', 'A overwrote a newer claim it does not own');
  assertEquals(db.row('n1').push_attempts, 2);
});

// ---------------------------------------------------------------------------
// 8. claim_won (20261211000000): the claim that FILLED, and nothing else
// ---------------------------------------------------------------------------
// T0 is 2026-11-11 14:00 ET, so a claim run on '2026-11-11' is "this morning".
const CLAIM_RUN_DATE = '2026-11-11';
const OTHER = '00000000-0000-0000-0000-0000000000u2';

/** A league_members row: active unless a test sets one of the two columns. */
const seatRow = (user: string): Row => ({ league_id: LEAGUE, user_id: user, hidden_at: null, deleted_at: null });
const seatOf = (db: FakeDb, user: string) => db.tables.league_members.find((m) => m.user_id === user)!;

/** A filled claim (AMGN, paid by selling DIS at $187.20), its buy, the seat, and its claim_won notice. */
function addClaimWon(db: FakeDb, id: string, o: { user?: string; claim?: Row; trade?: Row; detail?: Row; seat?: boolean } = {}) {
  const user = o.user ?? USER;
  const n = db.tables.league_notifications.length;
  const claimId = `00000000-0000-4000-8000-${String(100000000000 + n)}`;
  const buyId = `00000000-0000-4000-9000-${String(100000000000 + n)}`;
  (db.tables.claims ??= []).push({
    id: claimId, league_id: LEAGUE, user_id: user, symbol: 'AMGN', sell_symbol: 'DIS', funded_by: 'sale',
    status: 'won', run_date: CLAIM_RUN_DATE, buy_trade_id: buyId, ...o.claim,
  });
  (db.tables.trades ??= []).push({ id: buyId, league_id: LEAGUE, user_id: user, symbol: 'AMGN', action: 'buy', price: 187.2, ...o.trade });
  if (o.seat !== false) (db.tables.league_members ??= []).push(seatRow(user));
  db.tables.league_notifications.push({
    id, league_id: LEAGUE, user_id: user, kind: 'claim_won', created_at: new Date(T0 - 60_000).toISOString(),
    subject_user_id: null,
    // What commit_claims_run writes: the plan's detail + the trade facts + these keys.
    detail: { position: 1, slot: null, price: 187.2, claim_id: claimId, symbol: 'AMGN', sell_symbol: 'DIS', run_date: CLAIM_RUN_DATE, ...o.detail },
    push_status: 'pending', push_attempts: 0, push_attempted_at: null,
  });
  return { claimId, buyId };
}

/** A token per user, so a push to the wrong device is visible. */
function tokensByUser() {
  const asked: string[] = [];
  const fn = (_admin: unknown, userId: string) => {
    asked.push(userId);
    return Promise.resolve({ token: `ExponentPushToken[${userId}]`, enabled: true, lookupFailed: false });
  };
  return { fn, asked };
}

Deno.test('claim_won: the approved words, from the buy trade, to the claimant\'s own device, settled sent', async () => {
  const db = new FakeDb();
  addClaimWon(db, 'c1');
  const x = expo();
  const tk = tokensByUser();
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tk.fn as never, now: () => T0 });
  assertEquals(x.sent.length, 1);
  assertEquals(x.sent[0].token, `ExponentPushToken[${USER}]`);
  assertEquals(tk.asked, [USER]);
  assertEquals(x.sent[0].msg, {
    title: 'AMGN is yours',
    body: '$187.20 at the open · paid by selling DIS',
    data: { type: 'claim_won', screen: 'league', league_id: LEAGUE },
  });
  assertEquals(x.sent[0].opts, { timeoutMs: PUSH_TIMEOUT_MS });
  assertEquals(db.row('c1').push_status, 'sent');
  assertEquals(r.outcomes, { sent: 1 });
});

Deno.test('claim_won: the fill price is trades.price, never the notice\'s detail', async () => {
  const db = new FakeDb();
  addClaimWon(db, 'c1', { trade: { price: '201.05' }, detail: { price: 1, symbol: 'EVIL', sell_symbol: 'EVIL' } });
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 1);
  assertEquals([x.sent[0].msg.title, x.sent[0].msg.body], ['AMGN is yours', '$201.05 at the open · paid by selling DIS']);
});

Deno.test('claim_won: two claimants in one league each get only their own push', async () => {
  const db = new FakeDb();
  addClaimWon(db, 'c1');
  addClaimWon(db, 'c2', { user: OTHER, claim: { symbol: 'SHOP' }, trade: { symbol: 'SHOP', price: 142.8 } });
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokensByUser().fn as never, now: () => T0 });
  const got = x.sent.map((s) => [s.token, s.msg.title, s.msg.body]).sort();
  assertEquals(got, [
    [`ExponentPushToken[${USER}]`, 'AMGN is yours', '$187.20 at the open · paid by selling DIS'],
    [`ExponentPushToken[${OTHER}]`, 'SHOP is yours', '$142.80 at the open · paid by selling DIS'],
  ].sort());
});

Deno.test('claim_won: a notice pointing at ANOTHER manager\'s claim is never sent (skipped superseded)', async () => {
  const db = new FakeDb();
  const { claimId } = addClaimWon(db, 'c1', { user: OTHER });
  // A notice to USER that carries OTHER's claim id.
  db.tables.league_notifications.push({
    ...db.row('c1'), id: 'c-forged', user_id: USER, detail: { claim_id: claimId },
  });
  db.tables.league_members.push(seatRow(USER));
  const x = expo();
  const tk = tokensByUser();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tk.fn as never, now: () => T0 });
  assertEquals(db.row('c-forged').push_status, 'skipped');
  assertEquals(db.row('c-forged').push_error, 'superseded');
  assert(!tk.asked.includes(USER), 'USER\'s token was looked up for OTHER\'s claim');
  assertEquals(x.sent.map((s) => s.token), [`ExponentPushToken[${OTHER}]`], 'only OTHER\'s own notice is sent, to OTHER');
});

Deno.test('claim_won: no claim id, a lost claim, a buy that is not the claim\'s: skipped, nothing sent', async () => {
  for (const [why, setup] of [
    ['no claim_id in detail', (db: FakeDb) => addClaimWon(db, 'c1', { detail: { claim_id: undefined } })],
    ['claim_id not a uuid', (db: FakeDb) => addClaimWon(db, 'c1', { detail: { claim_id: 'x,or(1=1)' } })],
    ['claim status lost', (db: FakeDb) => addClaimWon(db, 'c1', { claim: { status: 'lost' } })],
    ['buy is a sell', (db: FakeDb) => addClaimWon(db, 'c1', { trade: { action: 'sell' } })],
    ['buy of another stock', (db: FakeDb) => addClaimWon(db, 'c1', { trade: { symbol: 'DIS' } })],
  ] as const) {
    const db = new FakeDb();
    setup(db);
    const x = expo();
    await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
    assertEquals(x.sent.length, 0, why);
    assertEquals([db.row('c1').push_status, db.row('c1').push_error], ['skipped', 'superseded'], why);
  }
});

Deno.test('claim_won: a manager who left the league is not told (skipped not_in_order)', async () => {
  const db = new FakeDb();
  addClaimWon(db, 'c1', { seat: false });
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 0);
  assertEquals([db.row('c1').push_status, db.row('c1').push_error], ['skipped', 'not_in_order']);
});

// A row is NOT a seat: a manager who left a finished league keeps it with hidden_at set, and a deleted
// account keeps it with deleted_at set (both refused by 20261211000000 claims_before_insert).
Deno.test('claim_won: an inactive seat is not told (hidden, deleted, both); a live one is', async () => {
  const at = new Date(T0 - 3_600_000).toISOString();
  for (const [why, patch, told] of [
    ['left a finished league (hidden_at)', { hidden_at: at }, false],
    ['deleted account (deleted_at)', { deleted_at: at }, false],
    ['both', { hidden_at: at, deleted_at: at }, false],
    ['live seat', {}, true],
  ] as const) {
    const db = new FakeDb();
    addClaimWon(db, 'c1');
    Object.assign(seatOf(db, USER), patch);
    const x = expo();
    const tk = tokensByUser();
    await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tk.fn as never, now: () => T0 });
    assertEquals(x.sent.length, told ? 1 : 0, why);
    assertEquals(tk.asked, told ? [USER] : [], `${why}: token lookup`);
    assertEquals([db.row('c1').push_status, db.row('c1').push_error], told ? ['sent', null] : ['skipped', 'not_in_order'], why);
  }
});

Deno.test('claim_won: a failed seat read is lookup_failed (retried), never read as "left the league"', async () => {
  const db = new FakeDb();
  addClaimWon(db, 'c1');
  db.readFault = (table) => table === 'league_members' ? { message: 'boom' } : null;
  const x = expo();
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 0);
  assertEquals([db.row('c1').push_status, db.row('c1').push_error], ['pending', 'lookup_failed']);
  assertEquals(r.outcomes, { retry_lookup_failed: 1 });
});

Deno.test('claim_won: a row left from an earlier day is not sent late (skipped superseded)', async () => {
  const db = new FakeDb();
  addClaimWon(db, 'c1', { claim: { run_date: '2026-11-10' } });
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 0);
  assertEquals([db.row('c1').push_status, db.row('c1').push_error], ['skipped', 'superseded']);
});

Deno.test('claim_won: a cash-paid fill is sent "$187.20 at the open" to the claimant, settled sent', async () => {
  const db = new FakeDb();
  addClaimWon(db, 'c1', { claim: { funded_by: 'cash', sell_symbol: null }, detail: { sell_symbol: null } });
  const x = expo();
  const tk = tokensByUser();
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tk.fn as never, now: () => T0 });
  assertEquals(x.sent.map((s) => [s.token, s.msg.title, s.msg.body]), [
    [`ExponentPushToken[${USER}]`, 'AMGN is yours', '$187.20 at the open'],
  ]);
  assertEquals([db.row('c1').push_status, db.row('c1').push_error], ['sent', null]);
  assertEquals(r.outcomes, { sent: 1 });
});

Deno.test('claim_won: paid by a sale with no stock sold: skipped inconsistent_claim, never worded as cash', async () => {
  const db = new FakeDb();
  addClaimWon(db, 'c1', { claim: { funded_by: 'sale', sell_symbol: null } });
  const x = expo();
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.length, 0);
  assertEquals([db.row('c1').push_status, db.row('c1').push_error], ['skipped', 'inconsistent_claim']);
  assertEquals(r.outcomes, { skipped: 1 });
});

Deno.test('claim_won alongside the existing kinds: each kind delivered as before, in one run', async () => {
  const db = new FakeDb();
  addDraftStarted(db, 'n1');
  addRenewal(db, 'r1');
  addClaimWon(db, 'c1');
  const x = expo();
  const r = await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  const byKind = Object.fromEntries(x.sent.map((s) => [String(s.msg.data?.type), [s.msg.title, s.msg.body]]));
  assertEquals(byKind, {
    draft_started: ['League A', 'The draft has started. You pick 3rd.'],
    renewal_invite: ['League A', byKind.renewal_invite[1]],
    claim_won: ['AMGN is yours', '$187.20 at the open · paid by selling DIS'],
  });
  assert(String(byKind.renewal_invite[1]).length > 0);
  assertEquals(r.outcomes, { sent: 3 });
  for (const id of ['n1', 'r1', 'c1']) assertEquals(db.row(id).push_status, 'sent', id);
});

// ---------------------------------------------------------------------------
// 6. Local time W2: a push names a time in the RECIPIENT's zone (push_tokens.time_zone)
//    DONE MEANS: "A push to a Pacific phone names a PT time; with no zone stored it names ET."
// ---------------------------------------------------------------------------
// The draft is Nov 11 7:00 PM EST (2026-11-12T00:00Z) = 4:00 PM PST.
const DRAFT_AT = '2026-11-12T00:00:00.000Z';

/** A draft_room_open notice: its words name the draft's start time. */
function addRoomOpen(db: FakeDb, id: string, user = USER) {
  db.tables.league_notifications.push({
    id, league_id: LEAGUE, user_id: user, kind: 'draft_room_open', created_at: new Date(T0 - 60_000).toISOString(),
    subject_user_id: null, detail: null, push_status: 'pending', push_attempts: 0, push_attempted_at: null,
  });
  db.ctx.set(id, {
    kind: 'draft_room_open', league_id: LEAGUE, user_id: user, created_at: new Date(T0).toISOString(), league_name: 'League A',
    draft_status: 'not_started', draft_date: DRAFT_AT, draft_order_mode: 'random', is_member: true, is_commissioner: false,
    commissioner_name: 'Gio', position: 3,
    watch: { draft_date: DRAFT_AT, blocked: false, blockers: [], room_opened_at: new Date(T0 - 60_000).toISOString() },
    postponement: null,
  });
}

/** The push_tokens row the zone is read from (the token itself comes from the injected getTargetToken). */
function addZoneRow(db: FakeDb, timeZone: unknown, user = USER) {
  (db.tables.push_tokens ??= []).push({ user_id: user, token: 'ExponentPushToken[test]', time_zone: timeZone });
}

async function roomOpenBody(setup: (db: FakeDb) => void): Promise<{ body: string | undefined; status: unknown; sent: number; outcomes: unknown }> {
  const db = new FakeDb();
  addRoomOpen(db, 'n1');
  setup(db);
  const x = expo();
  const r = await quiet(() => runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 }));
  return { body: x.sent[0]?.msg.body, status: db.row('n1').push_status, sent: x.sent.length, outcomes: r.outcomes };
}

Deno.test('a push to a Pacific phone names a PT time', async () => {
  const r = await roomOpenBody((db) => addZoneRow(db, 'America/Los_Angeles'));
  assertEquals(r.body, 'The draft room is open. You pick 3rd. The draft starts at 4:00 PM PT.');
  assertEquals([r.status, r.sent], ['sent', 1]);
});

Deno.test('with no zone stored the push names ET: no push_tokens row, or the column is NULL', async () => {
  const none = await roomOpenBody(() => {});
  assertEquals(none.body, 'The draft room is open. You pick 3rd. The draft starts at 7:00 PM ET.');
  const nul = await roomOpenBody((db) => addZoneRow(db, null));
  assertEquals(nul.body, 'The draft room is open. You pick 3rd. The draft starts at 7:00 PM ET.');
  assertEquals([none.status, nul.status], ['sent', 'sent']);
});

Deno.test('an invalid or unknown stored zone falls back to ET and the push still goes out', async () => {
  for (const bad of ['Mars/Olympus', 'not a zone', '', 7, 'America/Los_Angeles; drop table push_tokens']) {
    const r = await roomOpenBody((db) => addZoneRow(db, bad));
    assertEquals(r.body, 'The draft room is open. You pick 3rd. The draft starts at 7:00 PM ET.', JSON.stringify(bad));
    assertEquals(r.status, 'sent', JSON.stringify(bad));
  }
});

Deno.test('each recipient gets their OWN zone: two players in one league, one push each', async () => {
  const db = new FakeDb();
  const OTHER = '00000000-0000-0000-0000-0000000000u2';
  addRoomOpen(db, 'n1');
  addRoomOpen(db, 'n2', OTHER);
  addZoneRow(db, 'America/Los_Angeles');
  addZoneRow(db, 'Europe/London', OTHER);
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.map((s) => s.msg.body).sort(), [
    'The draft room is open. You pick 3rd. The draft starts at 12:00 AM GMT.',
    'The draft room is open. You pick 3rd. The draft starts at 4:00 PM PT.',
  ]);
});

Deno.test('a failed zone read retries the row: nothing is sent, and it is never worded as ET on a guess', async () => {
  const r = await roomOpenBody((db) => {
    addZoneRow(db, 'America/Los_Angeles');
    db.readFault = (table) => (table === 'push_tokens' ? { code: 'XX000', message: 'boom' } : null);
  });
  assertEquals([r.sent, r.status], [0, 'pending']);
  assertEquals(r.outcomes, { retry_lookup_failed: 1 });
});

/** A draft_postponed notice (judged at the room time, an hour before DRAFT_AT); `commissioner` picks the variant. */
function addPostponed(db: FakeDb, id: string, commissioner: boolean) {
  db.tables.league_notifications.push({
    id, league_id: LEAGUE, user_id: USER, kind: 'draft_postponed', created_at: new Date(T0 - 60_000).toISOString(),
    subject_user_id: null, detail: null, push_status: 'pending', push_attempts: 0, push_attempted_at: null,
  });
  db.ctx.set(id, {
    kind: 'draft_postponed', league_id: LEAGUE, user_id: USER, created_at: new Date(T0).toISOString(), league_name: 'League A',
    draft_status: 'not_started', draft_date: null, draft_order_mode: 'random', is_member: true, is_commissioner: commissioner,
    commissioner_name: 'Gio', position: null, watch: null,
    postponement: { stage: 'room', postponed_from: DRAFT_AT },
  });
}

Deno.test('draft_postponed: a failed zone read never holds back a MEMBER\'s push (no time in it); the commissioner\'s retries', async () => {
  for (const commissioner of [false, true]) {
    const db = new FakeDb();
    addPostponed(db, 'p1', commissioner);
    addZoneRow(db, 'America/Los_Angeles');
    const reads: string[] = [];
    db.readFault = (table) => { reads.push(table); return table === 'push_tokens' ? { code: 'XX000', message: 'boom' } : null; };
    const x = expo();
    const r = await quiet(() => runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 }));
    if (commissioner) {
      assertEquals([x.sent.length, db.row('p1').push_status], [0, 'pending']);
      assertEquals(r.outcomes, { retry_lookup_failed: 1 });
    } else {
      assertEquals(x.sent.map((s) => s.msg.body), ['The draft is postponed. Gio will pick a new time.']);
      assertEquals(db.row('p1').push_status, 'sent');
      assertEquals(reads.includes('push_tokens'), false, 'the member\'s zone is never read');
    }
  }
});

Deno.test('draft_postponed to a Pacific commissioner names the judged time in PT', async () => {
  const db = new FakeDb();
  addPostponed(db, 'p1', true);
  addZoneRow(db, 'America/Los_Angeles');
  const x = expo();
  await quiet(() => runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 }));
  assertEquals(x.sent.map((s) => s.msg.body), ["The draft is postponed: the league wasn't ready at 3:00 PM PT. Fix it, then pick a new time."]);
});

Deno.test('the column not existing yet (function deployed before db push) reads as ET, not as a failure', async () => {
  for (const code of ['42703', 'PGRST204']) {
    const r = await roomOpenBody((db) => {
      db.readFault = (table) => (table === 'push_tokens' ? { code, message: 'column push_tokens.time_zone does not exist' } : null);
    });
    assertEquals(r.body, 'The draft room is open. You pick 3rd. The draft starts at 7:00 PM ET.', code);
    assertEquals(r.status, 'sent', code);
  }
});

Deno.test('the zone is read ONLY for the kinds that name a time (draft_started and the other renewal kinds never read it)', async () => {
  let reads = 0;
  const spy = (_admin: unknown, _user: string) => { reads++; return Promise.resolve({ zone: 'America/Los_Angeles', lookupFailed: false }); };
  const db = new FakeDb();
  addDraftStarted(db, 's1');
  addRenewal(db, 'r1');
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, getRecipientZone: spy, now: () => T0 });
  assertEquals([x.sent.length, reads], [2, 0]);
  addRoomOpen(db, 'n1');
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, getRecipientZone: spy, now: () => T0 });
  assertEquals([x.sent.length, reads], [3, 1]);
});

Deno.test('season_set (a renewal kind that names a time) follows the recipient too', async () => {
  const db = new FakeDb();
  db.tables.leagues.push({ id: LEAGUE, name: 'League A' });
  db.tables.league_notifications.push({
    id: 'r9', league_id: LEAGUE, user_id: USER, kind: 'season_set', created_at: new Date(T0 - 60_000).toISOString(),
    subject_user_id: null, detail: { season_number: 2, draft_date: DRAFT_AT }, push_status: 'pending', push_attempts: 0, push_attempted_at: null,
  });
  addZoneRow(db, 'America/Los_Angeles');
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent[0].msg.body, 'Season 2 of League A is set. The draft is Wed, Nov 11 · 4:00 PM PT.');
});

Deno.test('the zone read selects ONLY time_zone, for the recipient\'s own row', async () => {
  const seen: { table: string; cols: string | undefined }[] = [];
  const db = new FakeDb();
  const from = db.from.bind(db);
  db.from = (t: string) => {
    const q = from(t);
    const sel = q.select.bind(q);
    q.select = (cols?: string) => { seen.push({ table: t, cols }); return sel(cols); };
    return q;
  };
  addRoomOpen(db, 'n1');
  addZoneRow(db, 'America/Los_Angeles');
  await runDraftOrderNotify({ admin: db, sendExpoPush: expo().fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(seen.filter((s) => s.table === 'push_tokens'), [{ table: 'push_tokens', cols: 'time_zone' }]);
});

// The read must carry `outcome`: without it a late fill is pushed as "at the open".
Deno.test('claim_won: the claim read selects outcome, so a late fill is pushed without "at the open"', async () => {
  const db = new FakeDb();
  const claimId = '44444444-4444-4444-8444-444444444444';
  db.tables.league_notifications.push({
    id: 'c1', league_id: LEAGUE, user_id: USER, kind: 'claim_won', created_at: new Date(T0 - 60_000).toISOString(),
    subject_user_id: null, detail: { claim_id: claimId }, push_status: 'pending', push_attempts: 0, push_attempted_at: null,
  });
  db.tables.claims = [{
    id: claimId, league_id: LEAGUE, user_id: USER, symbol: 'AMGN', sell_symbol: null, funded_by: 'cash', status: 'won',
    run_date: '2026-11-11', buy_trade_id: 't1', outcome: { fill: 'late' },
  }];
  db.tables.trades = [{ id: 't1', league_id: LEAGUE, user_id: USER, symbol: 'AMGN', action: 'buy', price: 187.2 }];
  db.tables.league_members = [{ league_id: LEAGUE, user_id: USER, hidden_at: null, deleted_at: null }];
  const x = expo();
  await runDraftOrderNotify({ admin: db, sendExpoPush: x.fn, getTargetToken: tokenOk, now: () => T0 });
  assertEquals(x.sent.map((s) => s.msg.body), ['$187.20']);
});
