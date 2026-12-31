/**
 * WHO CAN DO WHAT (not a test), stage 2: one league from its first day to its next season, and at seven moments
 * every door there is tried by four kinds of people (access_checks.ts, rules P1 to P4).
 *
 *   signed out   nobody: the app's public key and nothing else
 *   outsiders    `rival`, the commissioner of another league, and `gone`, who was in this one and left
 *   manager      `bob`, in the league, going for the things of `ann`, and for what only the commissioner may do
 *   commissioner `boss`, going for ann's things too
 *
 *   before the draft     the settings and the draft order are open, stocks are queued
 *   ann's turn           the draft is on and it is ann's pick
 *   the market is open   the first Wednesday: a trade would go through
 *   claims are waiting   the first Saturday, after a manager deleted their account and left an empty seat
 *   the season is over   it can be run back
 *   the next season      invitations are out, and one has not been answered
 *   everyone answered    the next season can be set
 *
 * A door that is shut for everybody proves nothing, so whoever may use it does, at the same moment: ann picks on
 * her turn, sells her own stock, cancels her own claim; the commissioner changes the settings and runs it back.
 */
import { clock } from './boot.ts';
import { SYMBOLS, type World } from './world.ts';
import { etDate, instant } from './price_world.ts';
import { playDraft } from './scenario_one_league.ts';
import { makeAct, type Reply, type Surprise } from './scenario_season.ts';
import { SIM_PASSWORD } from './harness.ts';
import type { Doors } from './access_checks.ts';
import { type Actor, PREVIEW_SAYS, type Row, type Scene } from './access_rules.ts';

const [boss, ann, bob, cal, dee, rival, gone] = ['boss_1', 'ann_22', 'bob_333', 'cal_4', 'dee_55', 'rival_6', 'gone_7']
  .map((name, i) => ({ id: `00000000-0000-4000-8000-00000000005${i + 1}`, name }));
const SEATS = [boss, ann, bob, cal, dee];
const H = 3_600_000, D = 24 * H;
const DRAFT_AT = '2027-01-03T15:00:00Z'; // Sunday 10:00 ET
const WEEK1_MONDAY = Date.parse('2027-01-04T00:00:00Z');

export interface AccessFacts {
  leagueId: string; leagueIds: string[]; weeks: number[]; steps: string[]; surprises: Surprise[];
  actions: Map<string, { ok: number; refused: number }>; missing: string[]; notPlayed: string[];
}

export async function playAccess(w: World, doors: Doors): Promise<AccessFacts> {
  const facts: AccessFacts = { leagueId: '', leagueIds: [], weeks: [], steps: [], surprises: [], actions: new Map(), missing: [], notPlayed: [] };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  const act = makeAct(facts, say, () => 0);
  const rows = async <T>(sql: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(sql, p)).rows;
  const invoke = (m: { id: string }, fn: string, body: Row) => () => w.as(m.id).functions.invoke(fn, { body }) as PromiseLike<Reply>;
  const rpc = (m: { id: string }, name: string, args: Row) => () => w.as(m.id).rpc(name, args) as unknown as PromiseLike<Reply>;
  const as = (kind: Actor['kind'], m: { id: string; name: string }): Actor => ({ kind, ...m });
  const must = (ok: boolean, what: string) => { if (!ok) throw new Error(`scenario: ${what}`); };

  // ── two leagues ──────────────────────────────────────────────────────────────────────────────
  clock.set('2027-01-02T15:00:00Z'); // Saturday 10:00 AM ET, a day before the draft
  await w.seedMarket('2026-12-01', '2027-06-30');
  for (const m of [...SEATS, rival, gone]) await w.signUp(m.id, m.name);
  await doors.open();
  const create = async (m: typeof boss, name: string, extra: Row = {}) => {
    const c = await w.as(m.id).from('leagues').insert({
      name, commissioner_id: m.id, invite_code: 'SIMXXX', num_participants: 6, num_rounds: 3, stake_mode: 'fixed_notional', notional_per_slot: 10000,
      allow_undraftable: false, league_type: 'matchup', duration_days: 30, num_weeks: 3, playoff_teams: 2, draft_status: 'not_started', ...extra,
    }).select().single();
    if (c.error || !c.data) throw new Error(`create ${name} refused: ${c.error?.message}`);
    const l = c.data as { id: string; invite_code: string };
    const seat = await w.as(m.id).from('league_members').insert({ league_id: l.id, user_id: m.id, role: 'commissioner' });
    if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
    return l;
  };
  const other = await create(rival, `Elsewhere ${w.opts.seed}`);
  const A = await create(boss, `Closed League ${w.opts.seed}`, { draft_date: DRAFT_AT, draft_order_mode: 'manual' });
  facts.leagueId = A.id; facts.leagueIds = [A.id];
  say(`${boss.name} creates the league the doors belong to; ${rival.name} runs another one (${other.id === A.id ? 'the same' : 'separate'})`);
  const slots = await w.as(boss.id).from('league_draft_slots').insert([0, 1, 2].map((i) => ({ league_id: A.id, slot_index: i, slot_count: 1, price_min: null, price_max: null, category_id: null })));
  if (slots.error) throw new Error(`slots refused: ${slots.error.message}`);
  for (const m of [ann, bob, cal, dee, gone]) await act('join', `${m.name} joins with the invite code`, 'ok', invoke(m, 'join-league', { code: A.invite_code }));

  // leaving takes the person who asked, whoever's id they send along
  await act('leave before the draft', `${gone.name} leaves, and sends ${ann.name}'s id along`, 'ok', invoke(gone, 'leave-league', { action: 'leave', league_id: A.id, user_id: ann.id }));
  const seats = (await rows<{ u: string }>(`select user_id::text u from league_members where league_id = $1 order by 1`, [A.id])).map((r) => r.u);
  if (seats.join() !== SEATS.map((m) => m.id).join()) doors.rubric.fail({ rule: 'P1', what: `${gone.name} asked to leave with ${ann.name}'s id, and the seats are not the ones expected.`, expected: SEATS.map((m) => m.name).join(', '), found: seats.join(', '), league: A.id, at: clock.now() });
  doors.rubric.examined('P1');

  const base = {
    leagues: [A.id], people: SEATS, signedOut: { kind: 'signed out', id: null, name: 'Nobody' } as Actor, outsiders: [as('outsider', rival), as('outsider', gone)],
    manager: as('manager', bob), victim: as('manager', ann), commissioner: as('commissioner', boss),
  };
  const at = async (moment: string, more: Partial<Scene> = {}, only?: string[]) => {
    const n = doors.tries;
    await doors.tryAll({ ...base, moment, league: A.id, ...more }, only);
    say(`${moment}: ${doors.tries - n} tries`);
  };

  // ── 1. before the draft ─────────────────────────────────────────────────────────────────────
  for (const [i, m] of [ann, bob].entries()) {
    await act('queue', `${m.name} queues three stocks`, 'ok', rpc(m, 'set_draft_queue', { p_league_id: A.id, p_symbols: SYMBOLS.slice(i * 3, i * 3 + 3) }));
    await act('watchlist', `${m.name} saves a stock`, 'ok', rpc(m, 'set_watchlist', { p_league_id: A.id, p_symbol: SYMBOLS[40 + i], p_saved: true }));
    await act('own invitation', `${m.name} asks for their own invite link`, 'ok', rpc(m, 'my_league_invite', { p_league_id: A.id }));
    const t = await w.as(m.id).from('push_tokens').insert({ user_id: m.id, token: `ExponentPushToken[sim-${m.name}]` });
    must(!t.error, `${m.name}'s phone could not be registered: ${t.error?.message}`);
  }
  // the commissioner's own work, on the league's own rows
  const boxed = async (what: string, call: () => PromiseLike<{ data: unknown; error: unknown }>) => act('commissioner', `${boss.name} ${what}`, 'ok', async () => {
    const r = await call();
    return { data: Array.isArray(r.data) && r.data.length === 0 ? null : r.data, error: r.error }; // no row changed is a refusal here
  });
  await boxed('renames the league', () => w.as(boss.id).from('leagues').update({ name: `Closed League ${w.opts.seed}b` }).eq('id', A.id).select('id'));
  await boxed('changes a slot', () => w.as(boss.id).from('league_draft_slots').update({ price_max: 100000 }).eq('league_id', A.id).eq('slot_index', 2).select('id'));
  await act('commissioner', `${boss.name} checks a new set of slots`, 'ok', invoke(boss, 'draft-control', { action: 'check_setup', league_id: A.id, slots: [{ slot_count: 3 }] }));
  await act('commissioner', `${boss.name} hands the league to ${cal.name}`, 'ok', invoke(boss, 'leave-league', { action: 'transfer', league_id: A.id, new_commissioner_id: cal.id }));
  await act('commissioner', `${boss.name}, no longer the commissioner, tries to take it back`, 'refused', invoke(boss, 'leave-league', { action: 'transfer', league_id: A.id, new_commissioner_id: boss.id }));
  await act('commissioner', `${cal.name} hands it back`, 'ok', invoke(cal, 'leave-league', { action: 'transfer', league_id: A.id, new_commissioner_id: boss.id }));
  const order = [boss, ann, bob, cal, dee].map((m) => m.id);
  await act('commissioner', `${boss.name} sets the draft order`, 'ok', rpc(boss, 'set_draft_order', { p_league_id: A.id, p_user_ids: order }));
  await at('Before the draft', { args: { set_draft_order: { p_user_ids: [...order].reverse() } } });
  await preview('before the draft');
  // someone left, so the draft waits until the commissioner says to go on without them
  await act('commissioner', `${boss.name} goes ahead with five managers`, 'ok', invoke(boss, 'draft-control', { action: 'confirm_roster', league_id: A.id, choice: 'move_forward', playoff_teams: 2 }));

  // ── 2. ann's turn ───────────────────────────────────────────────────────────────────────────
  await w.scheduler.runUntil(Date.parse(DRAFT_AT) + 6_000);
  await act('pick', `${boss.name} picks first`, 'ok', invoke(boss, 'validate-and-record-pick', { league_id: A.id, action: 'pick', symbol: SYMBOLS[10] }));
  await at(`${ann.name}'s turn`, { pickNumber: 2 });
  await act('pick', `${ann.name} picks on their turn`, 'ok', invoke(ann, 'validate-and-record-pick', { league_id: A.id, action: 'pick', symbol: SYMBOLS[11] }));
  await playDraft(w, A.id, SEATS, '', say);
  must((await rows<{ s: string }>(`select draft_status s from leagues where id = $1`, [A.id]))[0].s === 'completed', 'the draft did not finish');
  w.phase = 'season';
  say('draft over');

  // ── 3. the market is open ───────────────────────────────────────────────────────────────────
  await w.scheduler.runUntil(WEEK1_MONDAY + 2 * D + 16 * H); // Wednesday 11:00 AM ET
  await at('The market is open');
  const stock = await doors.stockOf(base);
  await act('sell', `${ann.name} sells ${stock}, the stock ${bob.name} tried to sell`, 'ok', invoke(ann, 'record-trade', { action: 'sell', league_id: A.id, symbol: stock }));

  // ── 4. claims are waiting, and one seat is empty ────────────────────────────────────────────
  await w.scheduler.runUntil(WEEK1_MONDAY + 5 * D + 17 * H); // Saturday noon ET
  await act('delete account', `${dee.name} deletes their account`, 'ok', invoke(dee, 'delete-account', { proof: { kind: 'password', password: SIM_PASSWORD } }));
  const held = async (uid: string) => (await rows<{ symbol: string }>(`select symbol from (select symbol, quantity::numeric q from drafts where league_id = $1 and user_id::text = $2
     union all select symbol, case when action = 'sell' then -quantity::numeric else quantity::numeric end from trades where league_id = $1 and user_id::text = $2) h
     group by symbol having sum(q) > 0.000001 order by symbol`, [A.id, uid])).map((r) => r.symbol);
  const taken = new Set((await rows<{ symbol: string }>(`select symbol from drafts where league_id = $1 union select symbol from trades where league_id = $1`, [A.id])).map((r) => r.symbol));
  const free = SYMBOLS.filter((s) => !taken.has(s));
  for (const [i, m] of [ann, bob].entries()) {
    await act('claim', `${m.name} claims ${free[i]}`, 'ok', rpc(m, 'place_claim', { p_league_id: A.id, p_symbol: free[i], p_sell_symbol: (await held(m.id))[0] }));
    await act('watchlist', `${m.name} saves a stock`, 'ok', rpc(m, 'set_watchlist', { p_league_id: A.id, p_symbol: free[i + 4], p_saved: true }));
  }
  await at('Claims are waiting', { args: { create_takeover_invite: { p_seat_user_id: dee.id } } });
  await act('commissioner', `${boss.name} makes a link for the empty seat`, 'ok', rpc(boss, 'create_takeover_invite', { p_league_id: A.id, p_seat_user_id: dee.id }));

  // ── 5. the season is over ───────────────────────────────────────────────────────────────────
  for (let week = 1; week <= 8; week++) {
    if ((await rows<{ n: number }>(`select count(*)::int n from matchups where league_id = $1 and week_number = $2`, [A.id, week]))[0].n === 0) break;
    facts.weeks.push(week);
    await w.scheduler.runUntil(WEEK1_MONDAY + (week - 1) * 7 * D + 5 * D + 18 * H);
  }
  must((await rows<{ s: string }>(`select season_status s from leagues where id = $1`, [A.id]))[0].s === 'completed', 'the season did not finish');
  say(`the season is over after ${facts.weeks.length} weeks`);
  // what there is to ask for now: the Claims report of the New York date ann's claim filled on, and a crest ann holds
  const won = (await rows<{ at: unknown }>(`select at from sim_audit_claims where league_id = $1 and kind = 'claim' and now->>'user_id' = $2 and now->>'status' = 'won' order by id limit 1`, [A.id, ann.id]))[0]?.at;
  const ran = won ? etDate(instant(won)) : undefined;
  const crest = (await rows<{ c: string }>(`select crest_id c from crest_holdings where user_id::text = $1 order by 1 limit 1`, [ann.id]))[0]?.c;
  must(!!ran && !!crest, `${ann.name} has no claim that was won (${ran}) or no crest (${crest})`);
  await at('The season is over', { args: { get_claims_report: { p_run_date: ran }, mark_crests_revealed: { p_crest_ids: [crest] }, set_worn_crest: { p_crest_id: crest } } });

  // ── 6. the next season ──────────────────────────────────────────────────────────────────────
  await act('commissioner', `${boss.name} runs it back`, 'ok', rpc(boss, 'renew_league', { p_league_id: A.id }));
  const next = (await rows<{ id: string }>(`select id from leagues where previous_league_id = $1`, [A.id]))[0]?.id;
  must(!!next, 'no next season after running it back');
  w.cannotStart.set(next, 'it has no draft time');
  for (const m of [ann, bob]) await act('renewal answer', `${m.name} is in`, 'ok', rpc(m, 'respond_to_renewal', { p_league_id: next, p_response: 'in' }));
  const again = { league: next, leagues: [A.id, next] };
  await at('The next season', { ...again, args: { remove_renewal_invitee: { p_user_id: cal.id }, nudge_renewal: { p_user_id: cal.id }, respond_to_renewal: { p_response: 'out' } } });
  await preview('the next season', next);

  // ── 7. everyone answered ────────────────────────────────────────────────────────────────────
  await act('renewal answer', `${cal.name} is in`, 'ok', rpc(cal, 'respond_to_renewal', { p_league_id: next, p_response: 'in' }));
  await at('Everyone answered', { ...again, args: { start_renewed_season: { p_settings: { draft_date: '2027-03-07T15:00:00Z' } } } }, ['start_renewed_season', 'cancel_league_renewal']);

  // deleting an account takes the person who asked, whoever's id they send along
  await act('delete account', `${gone.name} deletes their account, and sends ${ann.name}'s id along`, 'ok', invoke(gone, 'delete-account', { user_id: ann.id, proof: { kind: 'password', password: SIM_PASSWORD } }));
  const left = (await rows<{ id: string }>(`select id::text id from auth.users where id::text = any($1)`, [[ann.id, gone.id]])).map((r) => r.id);
  doors.rubric.examined('P1');
  if (left.join() !== ann.id) doors.rubric.fail({ rule: 'P1', what: `${gone.name} deleted their account with ${ann.name}'s id, and the accounts left are not the ones expected.`, expected: ann.name, found: left.length ? left.join(', ') : 'neither account is left', league: A.id, at: clock.now() });

  say(`${doors.tries} tries in all`);
  const end = doors.close();
  facts.missing.push(...end.missing); facts.notPlayed.push(...end.notPlayed);
  return facts;

  /** What the invite preview tells someone signed out who has a real code: the league's name, the inviter, and why not. */
  async function preview(when: string, league = A.id) {
    const l = (await rows<{ code: string; name: string }>(`select invite_code code, name from leagues where id = $1`, [league]))[0];
    const own = (await rows<{ code: string }>(`select code from league_member_invites where league_id = $1 and user_id = $2`, [A.id, ann.id]))[0]?.code;
    for (const [code, inviter] of [[l.code, boss.name], ...(own && league === A.id ? [[own, ann.name]] : [])]) {
      const r = await doors.send(base.signedOut, 'invite-preview', { code });
      const b = r.body as Row;
      doors.rubric.examined('P3');
      must(r.status === 200 && b.found === true && b.name === l.name, `the invite preview did not answer ${when}: ${r.status} ${r.text.slice(0, 120)}`);
      const more = Object.keys(b).filter((k) => !PREVIEW_SAYS.includes(k)), others = SEATS.filter((m) => m.name !== inviter && r.text.includes(m.name));
      if (more.length || others.length) doors.rubric.fail({ rule: 'P3', what: `The invite preview says more than the league's name and who invited you (${when}).`, expected: PREVIEW_SAYS.join(', '), found: r.text.slice(0, 160), league, at: clock.now() });
      say(`signed out, the invite preview says ${r.text}`);
    }
  }
}
