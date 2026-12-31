/**
 * A WHOLE SEASON (not a test), stage 2 part 1: six managers create and join a league, the draft starts
 * by itself (one manager never picks), five regular weeks and a four-team playoff are played to a
 * champion, and every week the bots do what managers do: swap, sell, buy, claim (two on one stock),
 * cancel, reorder, try what they may not, try to leave, delete an account, renew.
 *
 * Every action goes through a door the app uses (the manager's own client, rules in force; edge
 * functions in-process); every job fires from the cron.job table on the sim clock.
 *
 * A bot action that does not end the way this scenario expects is recorded in `surprises` (the run
 * reports each as a failure under "ACT", which is a scenario expectation, not a RUBRIC.md rule).
 */
import { etWallClockToUtc } from '../../functions/_shared/week-window.ts';
import { etDate } from './price_world.ts';
import { halfDays, holidays, isSession } from './market_days.ts';
import { clock } from './boot.ts';
import { SYMBOLS, type World } from './world.ts';
import { brief, playDraft, WEEK_JOBS } from './scenario_one_league.ts';
import { SIM_PASSWORD } from './harness.ts';

export const SEASON_MANAGERS = [1, 2, 3, 4, 5, 6].map((i) => ({ id: `00000000-0000-4000-8000-00000000001${i}`, name: `mgr${i}` }));
export const SEASON_AFK = SEASON_MANAGERS[5];
/** Someone with an account who is in no league. */
export const OUTSIDER = { id: '00000000-0000-4000-8000-000000000099', name: 'outsider' };

const WEEK1 = '2027-01-04';
/**
 * Seasons on the real calendar (market_days.ts), by their first Monday; the draft is the Sunday before. Between them:
 * a week that opens on a Tuesday (the first of a season, and later ones with claims waiting), one that ends on a
 * Thursday, a day off inside a week, a half day that ends a week, and both clock changes, on the evening a week opens.
 */
export const FROM = { winter: '2027-01-11', spring: '2027-02-15', autumn: '2027-11-01' };
const H = 3_600_000, D = 24 * H;
export const REGULAR_WEEKS = 5;

export const SEASON_JOBS = (j: string, w: World) =>
  WEEK_JOBS(j, w) || j.startsWith('claims_') || j === 'heal_account_deletions' || j === 'crest_award_sweep' || j.startsWith('purge_');

export interface Surprise { what: string; expected: string; found: string; at: number; week?: number }
export interface SeasonFacts {
  /** Situations this season never reached. */ missing?: string[];
  leagueId: string;
  weeks: number[];
  steps: string[];
  surprises: Surprise[];
  /** Every bot action and how it ended, for the report's counts. */
  actions: Map<string, { ok: number; refused: number }>;
  deleted: string[];
  renewedLeagueId: string | null;
}

export type Reply = { data: unknown; error: unknown };
const okOf = (r: Reply) => !r.error && (r.data as { ok?: boolean; status?: string } | null)?.ok !== false
  && (r.data as { status?: string } | null)?.status !== 'refused' && r.data !== null;
const why = (r: Reply) => {
  const d = r.data as { reason?: string; status?: string } | null;
  return r.error ? String((r.error as { message?: string }).message ?? r.error) : d?.reason ?? d?.status ?? 'ok';
};

/** Record one bot action. `want`: it must go through, or it must be refused. */
export const makeAct = (facts: Pick<SeasonFacts, 'actions' | 'surprises'>, say: (t: string) => void, week: () => number) =>
  async (kind: string, label: string, want: 'ok' | 'refused', call: () => PromiseLike<Reply>) => {
    const r = await call();
    const ok = okOf(r);
    const c = facts.actions.get(kind) ?? { ok: 0, refused: 0 };
    c[ok ? 'ok' : 'refused']++;
    facts.actions.set(kind, c);
    say(`${label}: ${ok ? (brief(r.data) === 'no answer' ? 'ok' : brief(r.data)) : `refused (${why(r)})`}`);
    if (ok !== (want === 'ok')) {
      facts.surprises.push({ what: label, expected: want === 'ok' ? 'it goes through' : 'it is refused', found: ok ? 'it went through' : `refused: ${why(r)}`, at: clock.now(), week: week() || undefined });
    }
    return ok;
  };

export async function playSeason(w: World, from = WEEK1): Promise<SeasonFacts> {
  const WEEK1_MONDAY = Date.parse(`${from}T00:00:00Z`), DRAFT_AT = new Date(WEEK1_MONDAY - 9 * H).toISOString(); // Sunday 10:00 ET (11:00 in summer time)
  const facts: SeasonFacts = { leagueId: '', weeks: [], steps: [], surprises: [], actions: new Map(), deleted: [], renewedLeagueId: null };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  let week = 0;
  const rows = async <T>(sql: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(sql, p)).rows;

  const act = makeAct(facts, say, () => week);
  const invoke = (uid: string, fn: string, body: unknown) => () => w.as(uid).functions.invoke(fn, { body: body as Record<string, unknown> }) as PromiseLike<Reply>;
  const rpc = (uid: string, name: string, args: Record<string, unknown>) => () => w.as(uid).rpc(name, args) as unknown as PromiseLike<Reply>;

  // ── sign up, create, join ──────────────────────────────────────────────────────────────────
  clock.set(new Date(WEEK1_MONDAY - 10.5 * H).toISOString()); // half an hour before the draft room opens
  await w.seedMarket('2026-12-01', from === WEEK1 ? '2027-06-30' : '2028-03-31');
  for (const m of [...SEASON_MANAGERS, OUTSIDER]) await w.signUp(m.id, m.name);
  const boss = SEASON_MANAGERS[0];
  const created = await w.as(boss.id).from('leagues').insert({
    name: `Sim Season ${w.opts.seed}`, commissioner_id: boss.id, invite_code: 'SIMXXX', num_participants: SEASON_MANAGERS.length, num_rounds: 3,
    stake_mode: 'fixed_notional', notional_per_slot: 10000, allow_undraftable: false, league_type: 'matchup',
    duration_days: 30, num_weeks: REGULAR_WEEKS, playoff_teams: 4, draft_status: 'not_started', draft_date: DRAFT_AT,
  }).select().single();
  if (created.error || !created.data) throw new Error(`create league refused: ${created.error?.message}`);
  const league = created.data as { id: string; invite_code: string };
  facts.leagueId = league.id;
  const seat = await w.as(boss.id).from('league_members').insert({ league_id: league.id, user_id: boss.id, role: 'commissioner' });
  if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
  say(`${boss.name} creates the league (6 managers, 3 rounds, ${REGULAR_WEEKS} weeks, 4 playoff teams)`);
  for (const m of SEASON_MANAGERS.slice(1)) {
    await act('join', `${m.name} joins with the invite code`, 'ok', invoke(m.id, 'join-league', { code: league.invite_code }));
    if (m !== SEASON_MANAGERS[2]) continue;
    // before the draft order is set, a manager may leave, and come back
    await act('leave before the draft', `${m.name} leaves before the draft`, 'ok', invoke(m.id, 'leave-league', { action: 'leave', league_id: league.id }));
    await act('join', `${m.name} joins again`, 'ok', invoke(m.id, 'join-league', { code: league.invite_code }));
  }
  await act('join', `${OUTSIDER.name} tries to join the full league`, 'refused', invoke(OUTSIDER.id, 'join-league', { code: league.invite_code }));

  // ── the draft ───────────────────────────────────────────────────────────────────────────────
  await w.scheduler.runUntil(Date.parse(DRAFT_AT) + 30_000);
  await playDraft(w, league.id, SEASON_MANAGERS, SEASON_AFK.id, say);
  const status = (await rows<{ draft_status: string }>(`select draft_status from leagues where id = $1`, [league.id]))[0].draft_status;
  if (status !== 'completed') throw new Error(`the draft did not finish (status ${status})`);
  w.phase = 'season';
  say('draft over');

  // ── what the bots know (their own rows and the league's, read as the owner of the database) ──
  const alive = () => SEASON_MANAGERS.filter((m) => !facts.deleted.includes(m.id));
  const held = async (uid: string) => (await rows<{ symbol: string }>(
    `select symbol from (select symbol, quantity q from drafts where league_id = $1 and user_id = $2
       union all select symbol, case when action = 'sell' then -quantity else quantity end from trades where league_id = $1 and user_id::text = $2) x
     group by symbol having sum(q) > 0.000001 order by symbol`, [league.id, uid])).map((r) => r.symbol);
  const owned = async () => new Set((await Promise.all(alive().concat(SEASON_MANAGERS.filter((m) => facts.deleted.includes(m.id))).map((m) => held(m.id)))).flat());
  /** A stock nobody holds, chosen from the seed, the week and a salt. */
  const free = async (salt: number) => {
    const taken = await owned();
    const list = SYMBOLS.filter((s) => !taken.has(s));
    return list[(w.opts.seed * 7 + week * 13 + salt) % list.length];
  };
  const pick = (i: number) => alive()[(w.opts.seed + week + i) % alive().length];
  // the 23-hour day: from here on one stock somebody holds trades from 9:30 AM to 4:00 PM only
  const added = w.prices.hours === 'extended' ? w.prices.added : null, seen = (what: string, ok: boolean) => { if (!ok) (facts.missing ??= []).push(what); };
  let claimedByDay = '';
  if (added) {
    const all = [...(await owned())].sort(), quiet = all.filter((s) => added.kind(s) !== 'busy'), s = (quiet.length ? quiet : all)[w.opts.seed % (quiet.length || all.length)];
    added.shutFrom(s, clock.now());
    say(`${s} trades from 9:30 AM to 4:00 PM only`);
  }

  for (week = 1; week <= 12; week++) {
    const ms = await rows<{ n: number }>(`select count(*)::int n from matchups where league_id = $1 and week_number = $2`, [league.id, week]);
    if (ms[0].n === 0) break;
    facts.weeks.push(week);
    const monday = WEEK1_MONDAY + (week - 1) * 7 * D;
    say(`── week ${week} ──`);
    const edges = oddDays(monday);
    await go(monday + 15 * H + 30 * 60_000, edges); // past the open: week-start snapshot, claims
    await claimsOutcome(`week ${week} Monday`);

    if (w.prices.hours === 'extended') {
      // the 23-hour day, Tuesday 2:00 AM ET: a swap in the night, of two stocks with a live price
      await go(monday + D + 7 * H, edges);
      const live = (s: string) => w.prices.live(s, clock.now()), taken = await owned();
      const target = SYMBOLS.filter((s) => !taken.has(s)).find(live);
      let done = false;
      for (const m of [pick(3), pick(4), pick(5)]) {
        const mine = done ? undefined : (await held(m.id)).find(live);
        if (!mine || !target) continue;
        done = await act('swap in the night', `${m.name} swaps ${mine} for ${target} in the night`, 'ok', invoke(m.id, 'record-trade', { action: 'swap', league_id: league.id, symbol: target, sell_symbol: mine }));
      }
    }

    // Wednesday 11:00 ET: a swap, a sell; things a manager may not do
    await go(monday + 2 * D + 16 * H, edges);
    if (week === 2 && added) {
      // placed on the weekend on a stock that trades by day only: it waited through the night, and filled the first morning
      // the market opened: Monday, or Tuesday after a holiday
      const won = await rows<{ at: Date | string }>(`select at from sim_audit_claims where kind = 'claim' and league_id = $1 and now->>'symbol' = $2 and now->>'status' = 'won' and was->>'status' = 'pending'`, [league.id, claimedByDay]);
      seen('a claim on a stock that trades by day only, filled after 9:30 AM', won.some((x) => added.regular(new Date(x.at).getTime())));
    }
    const a = pick(0), b = pick(1), c = pick(2);
    {
      const mine = await held(a.id), target = await free(1);
      if (mine.length) await act('swap', `${a.name} swaps ${mine[0]} for ${target}`, 'ok', invoke(a.id, 'record-trade', { action: 'swap', league_id: league.id, symbol: target, sell_symbol: mine[0] }));
    }
    {
      const mine = await held(b.id);
      if (mine.length) await act('sell', `${b.name} sells ${mine[mine.length - 1]}`, 'ok', invoke(b.id, 'record-trade', { action: 'sell', league_id: league.id, symbol: mine[mine.length - 1] }));
    }
    {
      const theirs = await held(b.id), mine = await held(c.id), target = await free(2);
      if (theirs.length && mine.length) await act('buy owned', `${c.name} tries to swap for ${theirs[0]}, which ${b.name} holds`, 'refused', invoke(c.id, 'record-trade', { action: 'swap', league_id: league.id, symbol: theirs[0], sell_symbol: mine[0] }));
      if (theirs.length) await act('sell unheld', `${c.name} tries to sell ${theirs[0]}, which ${b.name} holds`, 'refused', invoke(c.id, 'record-trade', { action: 'sell', league_id: league.id, symbol: theirs[0] }));
      if (mine.length) await act('claim while open', `${c.name} tries to claim ${target} while the market is open`, 'refused', rpc(c.id, 'place_claim', { p_league_id: league.id, p_symbol: target, p_sell_symbol: mine[0] }));
    }

    // Thursday 12:00 ET (Friday morning if Thursday is a holiday): whoever has a free slot buys into it
    await go(isSession(etDate(monday + 3 * D + 17 * H)) ? monday + 3 * D + 17 * H : monday + 4 * D + 15.5 * H, edges);
    for (const m of alive()) {
      if (m.id === SEASON_AFK.id) continue;
      if ((await held(m.id)).length < 3) await act('buy', `${m.name} buys into a free slot`, 'ok', invoke(m.id, 'record-trade', { action: 'buy', league_id: league.id, symbol: await free(3 + Number(m.id.slice(-1))) }));
    }

    if (week === 2) {
      await act('leave mid-season', `${pick(3).id === boss.id ? alive()[1].name : pick(3).name} tries to leave`, 'refused', invoke(pick(3).id === boss.id ? alive()[1].id : pick(3).id, 'leave-league', { action: 'leave', league_id: league.id }));
      await act('commissioner leaves', `${boss.name} (commissioner) tries to leave`, 'refused', invoke(boss.id, 'leave-league', { action: 'leave', league_id: league.id }));
    }

    // Saturday 1:00 PM ET: the week is over and scored
    await go(monday + 5 * D + 17 * H, edges);
    say(`week ${week} closed`);

    if (week === 3) {
      const gone = SEASON_MANAGERS[4];
      const ok = await act('delete account', `${gone.name} deletes their account`, 'ok', invoke(gone.id, 'delete-account', { proof: { kind: 'password', password: SIM_PASSWORD } }));
      if (ok) facts.deleted.push(gone.id);
    }

    // Saturday afternoon: claims for Monday's open (market closed)
    await w.scheduler.runUntil(monday + 5 * D + 19 * H);
    const next = await rows<{ n: number }>(`select count(*)::int n from matchups where league_id = $1 and week_number = $2`, [league.id, week + 1]);
    if (next[0].n === 0) continue;
    const x = pick(0), y = pick(1), z = pick(2);
    const hot = await free(11), spare = await free(12);
    if (week === 1 && added) {
      const kept = await rows<{ symbol: string }>(`select distinct symbol from week_snapshots where league_id = $1 and week_number = 1 and week_start_price is not null and week_end_price is not null`, [league.id]);
      seen('a week with the first and last price of a stock that trades by day only', kept.some((r) => added.kind(r.symbol) === 'shut'));
      added.shutFrom(claimedByDay = hot, clock.now());
      say(`${hot} trades from 9:30 AM to 4:00 PM only`);
    }
    for (const m of [x, y]) {
      const mine = await held(m.id);
      if (mine.length) await act('claim', `${m.name} claims ${hot}, dropping ${mine[0]}`, 'ok', rpc(m.id, 'place_claim', { p_league_id: league.id, p_symbol: hot, p_sell_symbol: mine[0] }));
    }
    const zs = await held(z.id);
    if (zs.length > 1) {
      await act('claim', `${z.name} claims ${spare}, dropping ${zs[1]}`, 'ok', rpc(z.id, 'place_claim', { p_league_id: league.id, p_symbol: spare, p_sell_symbol: zs[1] }));
      const second = await free(14);
      await act('claim', `${z.name} claims ${second}, dropping ${zs[0]}`, 'ok', rpc(z.id, 'place_claim', { p_league_id: league.id, p_symbol: second, p_sell_symbol: zs[0] }));
      await act('claim order', `${z.name} puts ${second} ahead of ${spare}`, 'ok', rpc(z.id, 'set_claim_order', { p_league_id: league.id, p_symbols: [second, spare] }));
      if (week % 2 === 0) await act('cancel claim', `${z.name} cancels the claim on ${spare}`, 'ok', rpc(z.id, 'cancel_claim', { p_league_id: league.id, p_symbol: spare }));
    }
    await act('buy while closed', `${y.name} tries to buy while the market is closed`, 'refused', invoke(y.id, 'record-trade', { action: 'buy', league_id: league.id, symbol: await free(13) }));
    if (week === 1) {
      const zz = await held(z.id);
      for (let i = 0; i < 6; i++) {
        // five may wait at once (the two above count): the sixth is refused
        const waiting = (await rows<{ n: number }>(`select count(*)::int n from claims where league_id = $1 and user_id::text = $2 and status = 'pending'`, [league.id, z.id]))[0].n;
        const mineAlready = new Set((await rows<{ symbol: string }>(`select symbol from claims where league_id = $1 and user_id::text = $2 and status = 'pending'`, [league.id, z.id])).map((r) => r.symbol));
        const target = SYMBOLS.filter((s) => s !== hot && !mineAlready.has(s)).reverse()[i];
        if (!zz.length || (await owned()).has(target)) continue;
        await act('claim limit', `${z.name} claims ${target} with ${waiting} already waiting`, waiting >= 5 ? 'refused' : 'ok', rpc(z.id, 'place_claim', { p_league_id: league.id, p_symbol: target, p_sell_symbol: zz[0] }));
      }
    }
  }
  week = 0;

  // ── the season is over: run it back ─────────────────────────────────────────────────────────
  await act('renew by member', `${alive()[1].name} (not the commissioner) tries to run it back`, 'refused', rpc(alive()[1].id, 'renew_league', { p_league_id: league.id }));
  const renewed = await act('renew', `${boss.name} runs it back`, 'ok', rpc(boss.id, 'renew_league', { p_league_id: league.id }));
  if (renewed) {
    facts.renewedLeagueId = (await rows<{ id: string }>(`select id from leagues where previous_league_id = $1`, [league.id]))[0]?.id ?? null;
    if (facts.renewedLeagueId) {
      await act('renewal answer', `${alive()[1].name} is in for the new season`, 'ok', rpc(alive()[1].id, 'respond_to_renewal', { p_league_id: facts.renewedLeagueId, p_response: 'in' }));
      await act('renewal answer', `${alive()[2].name} sits the new season out`, 'ok', rpc(alive()[2].id, 'respond_to_renewal', { p_league_id: facts.renewedLeagueId, p_response: 'out' }));
    }
  }
  return facts;

  /** What managers try on the days of a week that are not ordinary ones. On the ordinary calendar there are none. */
  function oddDays(monday: number): Array<{ at: number; run: () => Promise<unknown> }> {
    const out: Array<{ at: number; run: () => Promise<unknown> }> = [], et = (d: string, t: string) => etWallClockToUtc(d, t).getTime();
    const sell = (kind: string, when: string, want: 'ok' | 'refused') => async () => {
      const m = pick(2), mine = await held(m.id);
      if (mine.length) await act(kind, `${m.name} ${want === 'ok' ? 'sells' : 'tries to sell'} ${mine[0]} ${when}`, want, invoke(m.id, 'record-trade', { action: 'sell', league_id: league.id, symbol: mine[0] }));
    };
    for (let i = 0; i < 5; i++) {
      const d = etDate(monday + i * D + 12 * H), eve = etDate(monday + (i - 1) * D + 12 * H);
      if (holidays().includes(d)) {
        out.push({ at: et(eve, '21:30'), run: sell('trade on a holiday', `the evening before the holiday (${d})`, 'refused') });
        out.push({ at: et(d, '12:00'), run: sell('trade on a holiday', `on the holiday (${d})`, 'refused') });
        out.push({ at: et(d, '12:01'), run: async () => {
          const m = pick(1), mine = await held(m.id), target = await free(21);
          const waiting = Number((await w.db.query<{ n: number }>(`select count(*)::int as n from claims where league_id = $1 and user_id = $2 and status = 'pending'`, [league.id, m.id])).rows[0].n);
          // someone with five claims waiting may not place a sixth (C7 counts those)
          if (mine.length && waiting < 5) await act('claim on a holiday', `${m.name} claims ${target}, dropping ${mine[0]}, on the holiday (${d})`, 'ok', rpc(m.id, 'place_claim', { p_league_id: league.id, p_symbol: target, p_sell_symbol: mine[0] }));
        } });
      }
      if (halfDays().includes(d)) {
        out.push({ at: et(d, '12:59') + 30_000, run: sell('sale before an early close', 'half a minute before the early close', 'ok') });
        out.push({ at: et(d, '13:00') + 30_000, run: sell('trade after an early close', 'half a minute after the early close', 'refused') });
        out.push({ at: et(d, '17:00') + 30_000, run: sell('trade after an early close', 'at 5:00:30 PM on the half day', 'refused') });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }
  /** Run the clock to `t`, stopping for what is tried on the way. */
  async function go(t: number, edges: Array<{ at: number; run: () => Promise<unknown> }>) {
    while (edges.length && edges[0].at < t) { const e = edges.shift()!; if (e.at > clock.now()) { await w.scheduler.runUntil(e.at); await e.run(); } }
    await w.scheduler.runUntil(t);
  }

  /** After an open: every claim has ended (or is still waiting for a price); say how. */
  async function claimsOutcome(when: string) {
    const c = await rows<{ status: string; n: number }>(`select status, count(*)::int n from claims where league_id = $1 and run_date <= $2 group by status order by status`,
      [facts.leagueId, new Date(clock.now()).toISOString().slice(0, 10)]);
    if (c.length) say(`claims after ${when}: ${c.map((x) => `${x.n} ${x.status}`).join(', ')}`);
  }
}
