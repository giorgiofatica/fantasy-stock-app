/**
 * Stage 1's one league (not a test): four managers sign up, one creates a league, three join with
 * its invite code, the draft starts by itself at its set time, three managers pick on their turn
 * and one never opens the app (so the pick clock runs out and the sweep auto-picks for them), then a
 * scored week plays out: week-start snapshot, a mid-week swap, a mid-week sale, a stock sold and bought
 * back, week-end snapshot, scoring. Every action goes through a door the app uses (the manager's own client, rules in force);
 * every job fires from the cron.job table on the sim clock.
 */
import { clock } from './boot.ts';
import { SYMBOLS, World } from './world.ts';
import { instant } from './price_world.ts';

export const MANAGERS = [1, 2, 3, 4].map((i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, name: `mgr${i}` }));
/** The manager who never opens the app: their picks come from the auto-pick. */
export const AFK = MANAGERS[3];

const DRAFT_AT = '2027-01-03T15:00:00Z'; // Sunday 10:00 ET
export const WEEK_JOBS = (j: string, w: World) =>
  j === 'draft_autopick_sweep' || (j === 'draft_order_notify' && w.phase === 'draft') ||
  /^snapshot-week-(start|end)/.test(j) || /^process-weekly-matchups/.test(j);

export interface OneLeagueFacts {
  leagueId: string;
  week: number;
  /** The scored week's window as stored on its matchups. */
  steps: string[];
  /** On the 23-hour day: answers that were not the ones the hours call for, and moves nobody could make. */
  surprises?: Array<{ what: string; expected: string; found: string; at: number; week?: number }>;
  missing?: string[];
}

/** A small deterministic shuffle of the symbol list, per manager, from the run's seed. */
function prefs(seed: number, uid: string): string[] {
  let h = seed ^ uid.charCodeAt(uid.length - 1) * 2654435761;
  const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0), (h % 100000) / 100000);
  return [...SYMBOLS].map((s) => [rnd(), s] as const).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
}

/** A reply in plain words, without the random ids a database invents (so one seed reads the same twice). */
export function brief(d: unknown): string {
  const x = (d ?? {}) as { ok?: boolean; reason?: string; trade?: { price?: number; action?: string; symbol?: string }; sale?: { price?: number } };
  if (x.ok === false) return `refused (${x.reason ?? 'no reason given'})`;
  const parts = [x.trade && `${x.trade.action} ${x.trade.symbol} at ${x.trade.price}`, x.sale && `sold at ${x.sale.price}`].filter(Boolean);
  return x.ok ? `ok${parts.length ? ` (${parts.join(', ')})` : ''}` : 'no answer';
}

/** The draft: every manager but `afk` picks on their turn; `afk` never shows up (the sweep auto-picks). */
export async function playDraft(w: World, leagueId: string, managers: Array<{ id: string; name: string }>, afk: string, say: (t: string) => void) {
  const status = async () => (await w.sqlOwner.query<{ draft_status: string }>(`select draft_status from leagues where id = $1`, [leagueId])).rows[0].draft_status;
  const wants = new Map(managers.map((m) => [m.id, prefs(w.opts.seed, m.id)]));
  for (let guard = 0; (await status()) === 'in_progress' && guard < 4000; guard++) {
    let picked = false;
    for (const m of managers) {
      if (m.id === afk) continue;
      const owned = new Set(((await w.as(m.id).from('drafts').select('symbol').eq('league_id', leagueId)).data ?? []).map((r: { symbol: string }) => r.symbol));
      const list = (await w.sqlOwner.query<{ symbol: string }>(`select symbol from drafts where league_id = $1`, [leagueId])).rows.map((r) => r.symbol);
      for (const s of list) owned.add(s);
      for (const s of wants.get(m.id)!) {
        if (owned.has(s)) continue;
        const r = await w.as(m.id).functions.invoke('validate-and-record-pick', { body: { league_id: leagueId, action: 'pick', symbol: s } });
        const reason = (r.data as { reason?: string } | null)?.reason;
        if (r.data && (r.data as { ok?: boolean }).ok) { say(`${m.name} picks ${s}`); picked = true; }
        // taken, or against the league's stake rule: try the next one on the list
        else if (['symbol_owned', 'over_budget', 'budget_reserve', 'no_eligible_slot', 'would_strand_slot'].includes(reason ?? '')) continue;
        break; // not their turn (or another refusal): stop trying symbols for this manager
      }
    }
    if (!picked) await w.scheduler.runUntil(clock.now() + 2_000);
  }
}

export interface PlayOpts {
  /** Called once the draft is over, just before Monday's week-start firings (a test may break the supplier here). */
  beforeWeekStart?: (w: World, leagueId: string, weekStartMs: number) => Promise<void>;
  /** Stop right after that hook returns (the caller drives the rest). */
  stopThere?: boolean;
}

export async function playOneLeague(w: World, po: PlayOpts = {}): Promise<OneLeagueFacts> {
  const steps: string[] = [];
  const say = (t: string) => { w.log.say(t); steps.push(t); };

  clock.set('2027-01-01T12:00:00Z'); // Friday 7:00 AM ET
  await w.seedMarket('2026-12-01', '2027-03-31');
  for (const m of MANAGERS) await w.signUp(m.id, m.name);
  say(`${MANAGERS.length} managers sign up`);

  // ── create the league as the commissioner (the app's own two inserts) ──────────────────────
  const boss = w.as(MANAGERS[0].id);
  const created = await boss.from('leagues').insert({
    name: `Sim League ${w.opts.seed}`, commissioner_id: MANAGERS[0].id, invite_code: 'SIMXXX', num_participants: 4, num_rounds: 3,
    stake_mode: 'fixed_notional', notional_per_slot: 10000, allow_undraftable: false, league_type: 'matchup',
    duration_days: 30, num_weeks: 4, playoff_teams: 2, draft_status: 'not_started', draft_date: DRAFT_AT,
  }).select().single();
  if (created.error || !created.data) throw new Error(`create league refused: ${created.error?.message}`);
  const league = created.data as { id: string; invite_code: string };
  const mem = await boss.from('league_members').insert({ league_id: league.id, user_id: MANAGERS[0].id, role: 'commissioner' });
  if (mem.error) throw new Error(`commissioner seat refused: ${mem.error.message}`);
  say(`${MANAGERS[0].name} creates "Sim League ${w.opts.seed}" (4 managers, 3 rounds, draft Sun 10:00 ET)`);

  for (const m of MANAGERS.slice(1)) {
    const r = await w.as(m.id).functions.invoke('join-league', { body: { code: league.invite_code } });
    say(`${m.name} joins with the invite code: ${brief(r.data)}`);
  }

  // ── the draft starts by itself; run the clock to its set time ───────────────────────────────
  await w.scheduler.runUntil(Date.parse(DRAFT_AT) + 30_000);
  const status = async () => (await w.sqlOwner.query<{ draft_status: string }>(`select draft_status from leagues where id = $1`, [league.id])).rows[0].draft_status;
  say(`draft status at 10:00:30 ET: ${await status()}`);

  await playDraft(w, league.id, MANAGERS, AFK.id, say);
  const picks = (await w.sqlOwner.query<{ n: number }>(`select count(*)::int n from drafts where league_id = $1`, [league.id])).rows[0].n;
  w.phase = 'season';
  say(`draft over: ${picks} picks, status ${await status()}`);

  // ── week 1: Monday's open, a mid-week swap and sale, Friday's close, scoring ───────────────
  const wk = (await w.sqlOwner.query<{ week_start: string; week_end: string }>(
    `select week_start, week_end from matchups where league_id = $1 and week_number = 1 limit 1`, [league.id])).rows[0];
  if (!wk) throw new Error('no week 1 matchups after the draft');
  const wkStart = instant(wk.week_start), wkEnd = instant(wk.week_end);
  say(`week 1 runs ${new Date(wkStart).toISOString()} to ${new Date(wkEnd).toISOString()}`);

  const added = w.prices.hours === 'extended' ? w.prices.added : null;
  await po.beforeWeekStart?.(w, league.id, wkStart);
  if (po.stopThere) return { leagueId: league.id, week: 1, steps };
  if (!added) await w.scheduler.runUntil(wkStart + 4 * 3_600_000); // through Monday's week-start firings

  // A trade the season depends on must really happen: a refused or failed request would leave the
  // ledger unchanged, the rules would still hold, and the run would report a clean season that never
  // exercised a mid-week trade. So the reply must be ok AND the trade rows must exist.
  const mustHaveTraded = async (r: { data: unknown; error: unknown }, uid: string, want: Array<[string, 'buy' | 'sell']>, what: string) => {
    const d = (r.data ?? {}) as { ok?: boolean };
    if (r.error || d.ok !== true) throw new Error(`scenario: ${what} did not go through (${r.error ? String((r.error as { message?: string }).message ?? r.error) : brief(r.data)})`);
    for (const [symbol, action] of want) {
      const n = (await w.sqlOwner.query<{ n: number }>(
        `select count(*)::int n from trades where league_id = $1 and user_id::text = $2 and symbol = $3 and action = $4`, [league.id, uid, symbol, action])).rows[0].n;
      if (n < 1) throw new Error(`scenario: ${what} answered ok but wrote no ${action} row for ${symbol}`);
    }
  };

  // ── the added hours: what a busy stock may do in the night, and what nothing may do from 4 AM to 9:30 AM ──
  const surprises: NonNullable<OneLeagueFacts['surprises']> = [], met = new Set<string>();
  const NEEDED = ['a sale of a busy stock in the night', 'a swap of two busy stocks in the night', 'a stock with no live price in the night'];
  /** Ask for a trade, and hold the answer to what the price world says of the hour and of both stocks. */
  const ask = async (m: { id: string; name: string }, body: { action: string; symbol: string | undefined; sell_symbol?: string }) => {
    if (!body.symbol) return false; // nothing left to sell: an earlier answer was wrong, and is reported
    const at = clock.now(), names = [body.sell_symbol, body.symbol].filter((s): s is string => !!s), label = `${m.name} asks to ${body.action} ${names.join(' for ')}`;
    const want = !w.prices.marketOpen(at) ? 'refused (market_closed)' : names.some((s) => !w.prices.live(s, at)) ? 'refused (no_live_price)' : 'ok';
    const r = await w.as(m.id).functions.invoke('record-trade', { body: { league_id: league.id, ...body } });
    const got = r.error ? `error: ${(r.error as Error).message}` : brief(r.data);
    say(`${label}: ${got}`);
    if (want === 'ok' ? !got.startsWith('ok') : got !== want) surprises.push({ what: `${label}.`, expected: want, found: got, at, week: 1 });
    return want === 'ok' && got.startsWith('ok');
  };
  const holds = async (uid: string) => [...(await w.sqlOwner.query<{ symbol: string }>(
    `select symbol from (select symbol, quantity q from drafts where league_id = $1 and user_id = $2
       union all select symbol, case action when 'sell' then -quantity else quantity end from trades where league_id = $1 and user_id::text = $2) x group by 1 having sum(q) > 0.000001 order by 1`, [league.id, uid])).rows].map((r) => r.symbol);
  if (added) {
    const until = (iso: string) => w.scheduler.runUntil(Date.parse(iso));
    const [m1, m2, m3, m4] = MANAGERS;
    const free = async () => { const all = new Set((await Promise.all(MANAGERS.map((m) => holds(m.id)))).flat()); return SYMBOLS.filter((s) => !all.has(s)); };
    await until('2027-01-04T01:59:30Z'); // Sunday 8:59:30 PM ET: half a minute before the week opens
    await ask(m1, { action: 'sell', symbol: (await holds(m1.id))[0] });
    await until('2027-01-04T02:00:30Z'); // half a minute after it
    for (const m of [m4, m3, m2, m1]) {
      const busy = (await holds(m.id)).find((s) => added.kind(s) === 'busy');
      if (busy && await ask(m, { action: 'sell', symbol: busy })) { met.add(NEEDED[0]); break; }
    }
    for (const m of MANAGERS) {
      const asleep = (await holds(m.id)).find((s) => !w.prices.live(s, clock.now()));
      if (asleep) { await ask(m, { action: 'sell', symbol: asleep }); met.add(NEEDED[2]); break; }
    }
    await until('2027-01-04T02:40:00Z'); // the draft stores nominal times, and the first week-start run puts the real ones in
    const real = (await w.sqlOwner.query<{ a: string; b: string }>(`select distinct week_start a, week_end b from matchups where league_id = $1 and week_number = 1`, [league.id])).rows.map((r) => `${new Date(instant(r.a)).toISOString()} to ${new Date(instant(r.b)).toISOString()}`).join(' and ');
    const want = `${new Date(added.window('2027-01-04')![0]).toISOString()} to ${new Date(added.window('2027-01-08')![1]).toISOString()}`;
    say(`week 1 now runs ${real}`);
    if (real !== want) surprises.push({ what: 'The scored week is not the trading week, Sunday 9 PM to Friday 8 PM.', expected: want, found: real, at: clock.now(), week: 1 });
    await until('2027-01-05T07:00:00Z'); // Tuesday 2 AM
    for (const m of [m4, m3, m2, m1]) {
      const mine = (await holds(m.id)).find((s) => added.kind(s) === 'busy'), other = (await free()).find((s) => added.kind(s) === 'busy');
      if (mine && other && await ask(m, { action: 'swap', symbol: other, sell_symbol: mine })) { met.add(NEEDED[1]); break; }
    }
    // 4:00 AM on the dot, 7:39 AM, half a minute before the regular open, half a minute after the regular close, and 7:59:30 PM: nothing has a live price
    for (const t of ['2027-01-05T09:00:00Z', '2027-01-05T12:39:00Z', '2027-01-05T14:29:30Z', '2027-01-05T21:00:30Z', '2027-01-06T00:59:30Z']) {
      await until(t);
      await ask(m2, { action: 'sell', symbol: (await holds(m2.id))[0] });
    }
    await until('2027-01-06T01:30:00Z'); // Tuesday 8:30 PM: the hour the market is closed between two days
    await ask(m2, { action: 'sell', symbol: (await holds(m2.id))[0] });
  }

  // Wednesday 11:00 ET: mgr1 swaps a holding for a stock nobody owns; Thursday: mgr2 sells one.
  await w.scheduler.runUntil(Date.parse('2027-01-06T16:00:00Z'));
  const held = async (uid: string) => added ? await holds(uid) : (await w.sqlOwner.query<{ symbol: string }>(
    `select symbol from drafts where league_id = $1 and user_id = $2 and symbol not in
       (select symbol from trades where league_id = $1 and user_id::text = $2 and action = 'sell')`, [league.id, uid])).rows.map((r) => r.symbol);
  const owned = async () => new Set((await w.sqlOwner.query<{ symbol: string }>(
    `select symbol from drafts where league_id = $1 union select symbol from trades where league_id = $1 and action = 'buy'`, [league.id])).rows.map((r) => r.symbol));
  {
    const mine = await held(MANAGERS[0].id);
    const taken = await owned();
    const target = SYMBOLS.find((s) => !taken.has(s))!;
    const r = await w.as(MANAGERS[0].id).functions.invoke('record-trade', { body: { action: 'swap', league_id: league.id, symbol: target, sell_symbol: mine[0] } });
    say(`${MANAGERS[0].name} swaps ${mine[0]} for ${target}: ${brief(r.data)}`);
    await mustHaveTraded(r, MANAGERS[0].id, [[mine[0], 'sell'], [target, 'buy']], `${MANAGERS[0].name}'s swap of ${mine[0]} for ${target}`);
  }
  // mgr3 sells a stock they held entering the week, and buys the same one back on Thursday: the app keeps
  // one snapshot row for it (its week-start row), and both lots are scored from the trades.
  const back = (await held(MANAGERS[2].id)).sort()[0];
  const trade = async (action: 'sell' | 'buy') => {
    const r = await w.as(MANAGERS[2].id).functions.invoke('record-trade', { body: { action, league_id: league.id, symbol: back } });
    say(`${MANAGERS[2].name} ${action === 'sell' ? 'sells' : 'buys back'} ${back}: ${brief(r.data)}`);
    await mustHaveTraded(r, MANAGERS[2].id, [[back, action]], `${MANAGERS[2].name}'s ${action} of ${back}`);
  };
  await trade('sell');
  await w.scheduler.runUntil(Date.parse('2027-01-07T17:00:00Z'));
  await trade('buy');
  {
    const mine = await held(MANAGERS[1].id);
    const r = await w.as(MANAGERS[1].id).functions.invoke('record-trade', { body: { action: 'sell', league_id: league.id, symbol: mine[0] } });
    say(`${MANAGERS[1].name} sells ${mine[0]}: ${brief(r.data)}`);
    await mustHaveTraded(r, MANAGERS[1].id, [[mine[0], 'sell']], `${MANAGERS[1].name}'s sale of ${mine[0]}`);
  }

  await w.scheduler.runUntil(Date.parse('2027-01-09T17:00:00Z')); // past Friday's close, scoring, and the Saturday heal
  say('week 1 closed and scored');
  return { leagueId: league.id, week: 1, steps, surprises, missing: added ? NEEDED.filter((x) => !met.has(x)) : [] };
}
