/** Many small leagues on today's hours, for the plays on which prices hang (not a test; hanging_play.ts plays them). */
import { clock } from './boot.ts';
import { World } from './world.ts';
import { playDraft } from './scenario_one_league.ts';
import { bookOf, TRADERS } from './scenario_trading.ts';

const MIN = 60_000;
export const MON = '2027-01-04', TUE = '2027-01-05';
const DRAFT_AT = '2027-01-03T15:00:00Z'; // Sunday 10:00 AM ET, every league
const LATER = '2027-01-03T17:00:00Z';

/** `n` equal-stakes leagues of the same four managers, drafted. `lastWaits`: the last one's draft has only just started, two hours after the others'. */
export async function manyLeagues(w: World, n: number, say: (t: string) => void, lastWaits = false): Promise<string[]> {
  clock.set('2027-01-03T08:30:00Z');
  await w.seedMarket('2026-12-01', '2027-03-31');
  for (const m of TRADERS) await w.signUp(m.id, m.name);
  const ids: string[] = [], boss = w.as(TRADERS[0].id);
  for (let i = 0; i < n; i++) {
    if (i && i % 8 === 0) clock.set(clock.now() + 65 * MIN); // the app lets one person join ten leagues an hour
    const made = await boss.from('leagues').insert({
      name: `Sim hanging ${i + 1}`, commissioner_id: TRADERS[0].id, invite_code: 'SIMXXX', num_participants: 4, num_rounds: 3,
      stake_mode: 'fixed_notional', notional_per_slot: 10000, allow_undraftable: false, league_type: 'matchup',
      duration_days: 30, num_weeks: 4, playoff_teams: 2, draft_status: 'not_started', draft_date: lastWaits && i === n - 1 ? LATER : DRAFT_AT,
    }).select().single();
    if (made.error || !made.data) throw new Error(`create league ${i + 1} refused: ${made.error?.message}`);
    const l = made.data as { id: string; invite_code: string };
    const seat = await boss.from('league_members').insert({ league_id: l.id, user_id: TRADERS[0].id, role: 'commissioner' });
    if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
    for (const m of TRADERS.slice(1)) {
      const r = await w.as(m.id).functions.invoke('join-league', { body: { code: l.invite_code } });
      if (!(r.data as { ok?: boolean } | null)?.ok) throw new Error(`${m.name} could not join league ${i + 1}: ${JSON.stringify(r.data ?? String(r.error))}`);
    }
    ids.push(l.id);
  }
  await w.scheduler.runUntil(Date.parse(DRAFT_AT) + 6_000);
  const drafted = lastWaits ? n - 1 : n;
  for (const id of ids.slice(0, drafted)) await playDraft(w, id, TRADERS, '', () => {});
  const done = (await w.sqlOwner.query<{ n: number }>(`select count(*)::int n from leagues where draft_status = 'completed'`)).rows[0].n;
  if (done !== drafted) throw new Error(`${done} of ${drafted} drafts finished`);
  say(`${drafted} leagues drafted`);
  if (lastWaits) await w.scheduler.runUntil(Date.parse(LATER) + 6_000);
  else w.phase = 'season';
  return ids;
}

/** One claim in every league, by the same manager: a free stock for one of theirs. */
export async function claimEverywhere(w: World, ids: string[]) {
  for (const id of ids) {
    const b = await bookOf(w, id), u = TRADERS[1].id;
    const r = await w.as(u).rpc('place_claim', { p_league_id: id, p_symbol: b.free[0], p_sell_symbol: b.of(u).stocks[0] });
    if (r.error || (r.data as { ok?: boolean } | null)?.ok === false) throw new Error(`claim refused: ${JSON.stringify(r.error ?? r.data)}`);
  }
}
