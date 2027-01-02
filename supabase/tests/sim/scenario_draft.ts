/**
 * SIX DRAFTS (not a test), stage 2 part 4: what the other scenarios' drafts never reach.
 *   1. a saved order: the commissioner arranges it, tries again after the lock, and a manager picks one
 *      second after their clock ran out (inside the grace) and later half a second past the grace;
 *   2. a budget with no room to spare: everyone reaches for the dearest stock they may still take, and the
 *      manager who is away left a queue that starts with one they can't afford;
 *   3. price ranges and a category, with two managers who never show up: one left a queue that runs out, one none;
 *   4. Manual order never saved, and no prices at all while a missed turn waits: that manager left a queue of two
 *      stocks, so once prices are back the first is due. On their next missed turn only the requests for one stock
 *      at a time fail, and the manager after them can't pick until those are back; their last turn takes the largest.
 *      On the 23-hour day the missed turn waits for them, so they fail once more while a manager is there to pick:
 *      refused for having no price, then taken once they are back;
 *   5. three managers, an hour before: postponed, then a fourth joins, a new time is set and it starts;
 *   6. a price range no stock is in: postponed, and it stays unstarted.
 * One after the other on a Sunday, each started by the sweep at its own time.
 */
import { clock } from './boot.ts';
import type { QuoteTest } from './added_hours.ts';
import { SYMBOLS, type World } from './world.ts';
import { type Fault, marketCap } from './price_world.ts';
import { SWEEP } from './scheduler.ts';
import { makeAct, type Reply, type Surprise } from './scenario_season.ts';
import { choiceAt, deadlineOf, type DraftBook, GRACE_MS, orderOf, pickerAt, readDraft } from './draft_checks.ts';

export const DRAFTERS = [1, 2, 3, 4, 5].map((i) => ({ id: `00000000-0000-4000-8000-00000000003${i}`, name: `mgr${i}` }));
const PICK_SECONDS = 30;
const day = (hhmm: string) => `2027-01-03T${hhmm}:00Z`; // a Sunday

/** Quotes that fail one test only, and one that passes though it is for a handful of shares. */
const QUOTE_TESTS: Array<{ test: QuoteTest | 'handful'; name: string }> = [
  { test: 'wide', name: 'a night pick of a stock whose quote is only too wide' },
  { test: 'old', name: 'a night pick of a stock whose quote is only too old' },
  { test: 'empty', name: 'a night pick of a stock whose quote has nothing on one side' },
  { test: 'handful', name: 'a night pick of a stock whose quote is for a handful of shares' },
];

export interface DraftFacts {
  leagueId: string; leagueIds: string[]; weeks: number[]; steps: string[]; surprises: Surprise[];
  actions: Map<string, { ok: number; refused: number }>; missing: string[]; notPlayed: string[];
  drafts: Array<{ book: DraftBook; now: number }>;
}
type Who = { id: string; name: string };

export async function playDrafts(w: World): Promise<DraftFacts> {
  const facts: DraftFacts = { leagueId: '', leagueIds: [], weeks: [], steps: [], surprises: [], actions: new Map(), missing: [], notPlayed: [], drafts: [] };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  const act = makeAct(facts, say, () => 0);
  const met = new Set<string>();
  const seed = w.opts.seed;
  const until = (ms: number) => w.scheduler.runUntil(ms);
  const invoke = (m: Who, fn: string, body: Record<string, unknown>) => w.as(m.id).functions.invoke(fn, { body }) as PromiseLike<Reply>;
  const rpc = (m: Who, fn: string, args: Record<string, unknown>) => w.as(m.id).rpc(fn, args) as unknown as PromiseLike<Reply>;
  const sql = async <T>(text: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(text, p)).rows;

  clock.set(day('12:30')); // Sunday 7:30 AM ET
  w.prices.spreadPrices(SYMBOLS);
  await w.seedMarket('2026-12-01', '2027-03-31');
  for (const m of DRAFTERS) await w.signUp(m.id, m.name);
  // a third of the stocks are in one category; three may not be drafted at all
  const category = (await sql<{ id: string }>(`select id::text from categories order by slug limit 1`))[0].id;
  const inCategory = SYMBOLS.filter((_, i) => (i + seed) % 3 === 0);
  for (const s of inCategory) await sql(`insert into symbol_category_overrides (symbol, category_id, justification) values ($1, $2, 'simulator')`, [s, category]);
  const barred = [0, 1, 2].map((i) => SYMBOLS[(seed * 7 + i * 17) % SYMBOLS.length]);
  await sql(`update symbols set is_draftable = false where symbol = any($1)`, [barred]);

  const boss = DRAFTERS[0];
  const priceNow = (s: string) => w.prices.priceAt(s, clock.now());
  // the largest companies are the ones over $140 outside the category: in "price ranges" they fit one slot only, so
  // on every seed an auto-pick meets a larger company it may not take. Larger still are the three nobody may draft
  const cap = new Map(SYMBOLS.map((s) => [s, marketCap(seed, s)]));
  for (const s of SYMBOLS) {
    if (!barred.includes(s) && (priceNow(s) <= 140 || inCategory.includes(s))) continue;
    cap.set(s, (barred.includes(s) ? 3e12 : 1e12) + (cap.get(s) ?? 0));
    await sql(`update symbols set market_cap = $2 where symbol = $1`, [s, cap.get(s)]);
  }
  // five stocks in a category of their own, for the four managers of "price ranges" (the app wants a tenth to spare
  // before it starts a draft). One manager may take a second; after that, whoever takes a second one leaves somebody
  // with a slot no stock can fill. Too dear for its two priced slots, which need their own stocks, and the
  // smallest companies there are, so that nobody takes one by size.
  const rare = (await sql<{ id: string }>(`select id::text from categories order by slug offset 1 limit 1`))[0].id;
  const scarce = SYMBOLS.filter((s) => !barred.includes(s) && !inCategory.includes(s) && priceNow(s) > 154).slice(0, 5);
  if (scarce.length < 5) throw new Error(`only ${scarce.length} stocks for the category of five`);
  for (const [i, s] of scarce.entries()) {
    cap.set(s, 1_000 + i);
    await sql(`update symbols set market_cap = $2 where symbol = $1`, [s, cap.get(s)]);
    await sql(`insert into symbol_category_overrides (symbol, category_id, justification) values ($1, $2, 'simulator')`, [s, rare]);
  }
  const cheapFirst = () => SYMBOLS.filter((s) => !barred.includes(s)).map(priceNow).sort((a, b) => a - b);

  async function open(name: string, at: string, seats: Who[], rounds: number, rules: Record<string, unknown>, slots: Array<Record<string, unknown>> = []) {
    const made = await w.as(boss.id).from('leagues').insert({
      name: `Sim draft: ${name}`, commissioner_id: boss.id, invite_code: 'SIMXXX', num_participants: Math.max(4, seats.length), num_rounds: rounds,
      allow_undraftable: false, league_type: 'matchup', duration_days: 30, num_weeks: 4, playoff_teams: 2, pick_seconds: PICK_SECONDS,
      draft_status: 'not_started', draft_date: at, ...rules,
    }).select().single();
    if (made.error || !made.data) throw new Error(`create "${name}" refused: ${made.error?.message}`);
    const l = made.data as { id: string; invite_code: string };
    const seat = await w.as(boss.id).from('league_members').insert({ league_id: l.id, user_id: boss.id, role: 'commissioner' });
    if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
    if (slots.length) {
      const r = await w.as(boss.id).from('league_draft_slots').insert(slots.map((s, i) => ({ league_id: l.id, slot_index: i, slot_count: 1, price_min: null, price_max: null, category_id: null, ...s })));
      if (r.error) throw new Error(`slots of "${name}" refused: ${r.error.message}`);
    }
    for (const m of seats.slice(1)) await act('join', `${m.name} joins "${name}"`, 'ok', () => invoke(m, 'join-league', { code: l.invite_code }));
    return { ...l, name, at: Date.parse(at), seats };
  }
  type League = Awaited<ReturnType<typeof open>>;
  const status = async (l: League) => (await sql<{ s: string }>(`select draft_status s from leagues where id = $1`, [l.id]))[0].s;
  const pick = (l: League, m: Who, symbol: string) => invoke(m, 'validate-and-record-pick', { league_id: l.id, action: 'pick', symbol });

  /** Play a started draft: whoever is up picks from `list` until one is taken; managers in `away` never do. */
  async function play(l: League, away: Who[], list: (m: Who, free: string[]) => string[], before?: (n: number, m: Who, end: number) => Promise<boolean>, pause = 3_000) {
    if (await status(l) !== 'in_progress') throw new Error(`"${l.name}" did not start (status ${await status(l)})`);
    for (let guard = 0; guard < 600; guard++) {
      const b = await readDraft(w, l.id);
      if (b.status !== 'in_progress') { say(`"${l.name}" draft over: ${b.picks.length} picks`); return; }
      const n = b.picks.length + 1, m = l.seats.find((x) => x.id === pickerAt(orderOf(b), n))!;
      if (n > l.seats.length * b.rounds) { await until(clock.now() + 2_000); continue; }
      if (await before?.(n, m, deadlineOf(b, n))) continue;
      if (away.includes(m)) { await until(clock.now() + 2_000); continue; }
      const taken = new Set(b.picks.map((p) => p.symbol));
      let done = false, again = false;
      for (const s of list(m, SYMBOLS.filter((x) => !taken.has(x) && !barred.includes(x)))) {
        const answer = await pick(l, m, s), d = (answer.data ?? {}) as { ok?: boolean; reason?: string };
        // an answer that is an error carries its reason in the reply itself: 429 is the app's 60 tries a minute
        if (answer.error) d.reason = `status ${(answer.error as unknown as { context?: { status?: number } }).context?.status ?? 'unknown'}`;
        if (d.ok) { say(`${m.name} picks ${s} ("${l.name}", pick ${n})`); done = true; break; }
        // no price just now, and the supplier is failing: they wait a moment and try again, if it is still their turn
        if (d.reason === 'no_price' && w.prices.downUntil(clock.now(), clock.now()) != null) { say(`${m.name} gets no price for ${s} ("${l.name}", pick ${n})`); met.add('a manager who tries again once prices are back'); await until(clock.now() + 5_000); again = true; break; }
        if (d.reason === 'over_budget') met.add('a pick over the budget');
        if (d.reason === 'budget_reserve') met.add('a pick that leaves too little for the other slots');
        // the app says it is somebody else's turn: they pick, as they would in the room (D6 judges it)
        if (d.reason === 'not_your_turn') {
          for (const x of l.seats) if (x !== m && ((await pick(l, x, s)).data as { ok?: boolean } | null)?.ok) { say(`${x.name} picks ${s} ("${l.name}", pick ${n}) on ${m.name}'s turn`); done = true; break; }
          if (done) break;
        }
        if (!['over_budget', 'budget_reserve', 'no_eligible_slot', 'would_strand_slot', 'symbol_owned'].includes(d.reason ?? '')) throw new Error(`"${l.name}": ${m.name}'s pick of ${s} was refused (${d.reason})`);
      }
      if (again) continue;
      if (!done) throw new Error(`"${l.name}": ${m.name} could take no stock at all at pick ${n}`);
      await until(clock.now() + pause); // a few seconds go by before the next manager picks
    }
    throw new Error(`"${l.name}" never finished`);
  }
  /** Note what the auto-picks of a finished draft had to do: follow a queue, step over a stock, fall back to the largest. */
  async function meetChoices(l: League) {
    const b = await readDraft(w, l.id), queued = new Set<string>();
    for (const p of b.picks.filter((x) => x.source.startsWith('auto_'))) {
      const c = choiceAt(b, w.prices, b.seats, p.n, p.at);
      if (c.from === 'queue') { met.add("an auto-pick from a manager's queue"); queued.add(p.user); }
      if (c.from === 'queue' && c.passed.some((s) => !b.picks.some((x) => x.n < p.n && x.symbol === s))) met.add('a queued stock that may not be taken');
      if (c.strands.length) met.add('a stock that would leave another manager a slot nothing can fill');
      if (c.from === 'largest') met.add(queued.has(p.user) ? 'an auto-pick after the queue ran out' : 'an auto-pick with no queue');
      if (c.from === 'largest' && c.passed.length) met.add('a larger company that may not be taken');
      if (c.from === 'largest' && !b.slots.length && b.stake === 'fixed_notional') met.add('the largest company of all is one nobody may draft'); // any price fits here, so only the bar is in the way
    }
  }
  /** Stocks by the size of the company, smallest first: a queue of these is never what "the largest" would take. */
  const smallFirst = () => SYMBOLS.filter((s) => !barred.includes(s) && !scarce.includes(s)).sort((a, b) => (cap.get(a) ?? 0) - (cap.get(b) ?? 0) || (a < b ? -1 : 1));
  const saveQueue = (l: League, m: Who, symbols: string[]) => act('save a draft queue', `${m.name} saves a queue of ${symbols.length} ("${l.name}")`, 'ok', () => rpc(m, 'set_draft_queue', { p_league_id: l.id, p_symbols: symbols }));
  /** A manager's own order of preference, from the seed. */
  const liking = (m: Who, free: string[]) => { const k = seed * 31 + Number(m.id.slice(-2)) * 17; return [...free].sort((a, b) => ((SYMBOLS.indexOf(a) * 37 + k) % 61) - ((SYMBOLS.indexOf(b) * 37 + k) % 61) || (a < b ? -1 : 1)); };
  const stakes = { stake_mode: 'fixed_notional', notional_per_slot: 10000 };

  // ── the six leagues ─────────────────────────────────────────────────────────────────────────
  const four = DRAFTERS.slice(0, 4);
  const saved = await open('saved order', day('15:00'), four, 4, { ...stakes, draft_order_mode: 'manual' });
  // as little as 5 managers with 5 slots each can be given: what the app itself keeps back for a full roster
  const c = cheapFirst(), budget = Math.ceil(c.slice(20, 25).reduce((a, b) => a + b, 0)) + 1;
  const tight = await open('tight budget', day('16:30'), DRAFTERS, 5, { stake_mode: 'budget_cap', budget_amount: budget });
  const ranges = await open('price ranges', day('18:00'), four, 5, { stake_mode: 'price_tiers' }, [{ price_max: 80 }, { price_min: 80, price_max: 140 }, { category_id: category }, { category_id: rare }, {}]);
  const unsaved = await open('order never saved', day('19:30'), four, 3, { ...stakes, draft_order_mode: 'manual' });
  const short = await open('three managers', day('21:00'), four.slice(0, 3), 3, stakes);
  const empty = await open('a range no stock is in', day('21:00'), four, 3, { stake_mode: 'price_tiers' }, [{ price_min: 5000 }, {}, {}]);
  w.cannotStart.set(empty.id, 'no stock is in one of its price ranges');

  // ── 1. the saved order ──────────────────────────────────────────────────────────────────────
  const mine = [four[2], four[0], four[3], four[1]].map((m) => m.id); // never the commissioner first
  const turned = [...mine.slice(seed % 4), ...mine.slice(0, seed % 4)];
  await act('set the draft order', `${boss.name} arranges the order`, 'ok', () => rpc(boss, 'set_draft_order', { p_league_id: saved.id, p_user_ids: turned }));
  await until(saved.at - 40 * 60_000);
  await act('set the draft order', `${boss.name} tries to change it once the room is open`, 'refused', () => rpc(boss, 'set_draft_order', { p_league_id: saved.id, p_user_ids: [...turned].reverse() }));
  await until(saved.at + 10_000);
  await play(saved, [], liking, async (n, m, end) => {
    if (n === 2) {
      const other = four.find((x) => x !== m)!;
      await act('pick out of turn', `${other.name} tries to pick on ${m.name}'s turn`, 'refused', () => pick(saved, other, liking(other, SYMBOLS)[0]));
      return false;
    }
    if (n !== 5 && n !== 7) return false;
    // The sweep takes a turn from the moment its clock runs out, and fires every 2 seconds. To let a manager who is late
    // try first it is held back from that moment, as if its run came late: for pick 5 while the grace lasts, for pick 7 a second longer
    const again = end + GRACE_MS + (n === 5 ? 0 : 1_000);
    w.scheduler.stops.push({ job: SWEEP, from: end, to: again, hits: 0 });
    for (const at of [end - 500, end + GRACE_MS / 2, ...(n === 5 ? [] : [end + GRACE_MS + 500])]) await until(at);
    if (n === 5) return false;
    const free = liking(m, SYMBOLS.filter((s) => !barred.includes(s)));
    const taken = new Set((await readDraft(w, saved.id)).picks.map((p) => p.symbol));
    if (taken.size !== n - 1) throw new Error(`"${saved.name}": pick ${n} was made before the late pick could be tried`);
    await act('pick too late', `${m.name} picks two and a half seconds late`, 'refused', () => pick(saved, m, free.find((s) => !taken.has(s))!));
    met.add('a pick after the grace');
    await until(again + 2_000); // held no longer: the sweep has to fire by now, and that run, not a later one, takes the turn
    const fired = w.scheduler.runs.find((r) => r.job === SWEEP && r.kind === 'handler' && r.at >= again);
    const made = (await readDraft(w, saved.id)).picks.find((p) => p.n === n);
    if (!fired || !made?.source.startsWith('auto_') || made.at !== fired.at) throw new Error(`"${saved.name}": the sweep ${fired ? 'fired again and did not make' : 'did not fire again to make'} pick ${n}`);
    return true;
  });
  const done = await readDraft(w, saved.id), fifth = done.picks.find((p) => p.n === 5)!;
  if (!fifth.source.startsWith('auto_') && fifth.at > deadlineOf(done, 5)) met.add('a pick inside the two seconds of grace'); // D3 judges that it was no later

  // ── 2. the budget with no room to spare ─────────────────────────────────────────────────────
  // a stock they can't afford, then two small and cheap ones
  const affordable = smallFirst().filter((s) => priceNow(s) < budget / 5);
  await saveQueue(tight, DRAFTERS[4], [[...SYMBOLS].sort((a, b) => priceNow(b) - priceNow(a))[0], ...affordable.slice(0, 2)]);
  await until(tight.at + 10_000);
  say(`the budget is $${budget} for five stocks`);
  // every fourth stock from the dearest down, then whatever is cheapest: a person does not try sixty stocks in a
  // turn, and the app turns a manager away after sixty tries in a minute
  await play(tight, [DRAFTERS[4]], (_m, free) => {
    const dear = [...free].sort((a, b) => priceNow(b) - priceNow(a) || (a < b ? -1 : 1));
    return [...dear.filter((_, i) => i % 4 === 0), ...dear.reverse()];
  }, undefined, 10_000);

  await meetChoices(tight);

  // ── 3. price ranges and a category ──────────────────────────────────────────────────────────
  // a stock nobody may draft, a small company of the lowest range, one of the next, and two of the five scarce ones:
  // the first of those fills their own slot for it, the second would leave another manager's slot empty for good
  const priced = (lo: number, hi: number) => smallFirst().filter((s) => priceNow(s) > lo && priceNow(s) < hi && !inCategory.includes(s));
  const small = [...priced(0, 75).slice(0, 1), ...priced(85, 135).slice(0, 1)];
  await saveQueue(ranges, four[1], [barred[0], ...small, ...scarce.slice(0, 2)]);
  await until(ranges.at + 10_000);
  // nobody else reaches for the queued stocks. The commissioner takes two scarce ones first thing, which is one more
  // than their share; the other manager who is there leaves theirs for the last round
  await play(ranges, [four[1], four[3]], (m, free) => {
    const spare = scarce.slice(3).filter((s) => free.includes(s)), last = SYMBOLS.length - barred.length - free.length >= 4 * four.length;
    if (m === boss && spare.length) return spare;
    return liking(m, free.filter((s) => !small.includes(s) && scarce.includes(s) === (last && m !== boss)));
  });
  await meetChoices(ranges);
  if ((await readDraft(w, ranges.id)).picks.some((p) => p.source.startsWith('auto_') && p.slot && inCategory.includes(p.symbol))) met.add('an auto-pick of a stock in the category');

  // ── 4. the order never saved, and no prices while a missed turn waits ───────────────────────
  const wishes = smallFirst().slice(4, 6), wish = wishes[0];
  await saveQueue(unsaved, four[2], wishes);
  await until(unsaved.at + 10_000);
  // nobody else reaches for the queued stocks
  const notWish = (m: Who, free: string[]) => liking(m, free.filter((s) => !wishes.includes(s)));
  let partial: Fault | undefined, blip: Fault | undefined, own: Fault | undefined;
  const long = w.prices.hours === 'extended', ONE = /\/stocks\/(?!snapshots)[^/]+\/(trades|quotes|bars)/; // the requests for one stock
  /** An outage never begins at the instant a pick was made: nobody could tell afterwards which came first. */
  const clear = async () => { if ((await readDraft(w, unsaved.id)).picks.at(-1)?.at === clock.now()) await until(clock.now() + 1_000); };
  await play(unsaved, [four[2]], notWish, async (n, m, end) => {
    if (m !== four[2]) {
      // no price for anything, for a few seconds, just as a manager who is there picks: they try again
      if (!blip) { await clear(); w.prices.faults.push(blip = { kind: 'refuse', from: clock.now(), to: clock.now() + 8_000 }); }
      // no other request gives this pick its price outside the regular session
      if (long && partial && !own && clock.now() >= partial.to) {
        await clear();
        w.prices.faults.push(own = { kind: 'refuse', from: clock.now(), to: clock.now() + 8_000, match: ONE });
      }
      return false;
    }
    if (met.has('a missed turn with no prices')) {
      // the second time: a price for one stock can't be had for 20 seconds, prices for many at once still can
      // (when somebody else is next, so that a manager who is there meets it too)
      if (!partial && end > clock.now() && pickerAt(orderOf(await readDraft(w, unsaved.id)), n + 1) !== m.id) w.prices.faults.push(partial = { kind: 'refuse', from: end - 1_000, to: end + 20_000, match: ONE });
      return false;
    }
    // the supplier is down from just before the clock runs out until a minute after
    w.prices.faults.push({ kind: 'refuse', from: end - 1_000, to: end + 60_000 });
    await until(end + 50_000);
    const b = await readDraft(w, unsaved.id);
    if (b.picks.length !== n - 1) facts.surprises.push({ what: `a turn with no prices was filled (pick ${n})`, expected: 'it waits', found: b.picks[n - 1]?.symbol ?? 'a pick', at: clock.now() });
    await act('pick too late', `${m.name} picks while the missed turn waits for prices`, 'refused', () => pick(unsaved, m, liking(m, SYMBOLS)[0]));
    met.add('a missed turn with no prices');
    say(`prices come back (pick ${n})`);
    return true;
  });
  {
    await meetChoices(unsaved);
    const b = await readDraft(w, unsaved.id), p = b.picks.find((x) => x.source.startsWith('auto_'));
    if (p && w.prices.downUntil(deadlineOf(b, p.n), p.at) != null && choiceAt(b, w.prices, b.seats, p.n, p.at).take[0] === wish) met.add('a queued stock whose price was out when the turn was missed');
    const during = (f: Fault) => b.calls.filter((c) => c.at >= f.from && c.at < f.to && (c.ok || c.reason === 'no_price'));
    const refusedThenTaken = (f: Fault) => { const cs = during(f); return cs.length > 0 && cs.every((c) => !c.ok && b.calls.some((x) => x.ok && x.user === c.user && x.at >= f.to && x.at < f.to + PICK_SECONDS * 1000)); };
    for (const c of long && own ? during(own).filter((x) => x.ok) : []) facts.surprises.push({ what: `a manager's own pick of ${c.symbol} was taken outside the regular session while no request for that stock answered`, expected: 'refused: no_price', found: 'the pick was made', at: c.at });
    if (long ? own && refusedThenTaken(own) : partial && during(partial).length) met.add("a manager's own pick while only the prices of one stock at a time fail");
    if (partial && b.picks.some((x) => x.user === four[2].id && x.source.startsWith('auto_') && deadlineOf(b, x.n) === partial!.from + 1_000)) met.add('a missed turn while only the prices of one stock at a time fail');
  }

  // ── 5 and 6. the two that cannot start ──────────────────────────────────────────────────────
  await until(short.at + 10_000);
  for (const l of [short, empty]) {
    const b = await readDraft(w, l.id);
    facts.drafts.push({ book: b, now: clock.now() });
    if (b.postponed) met.add(l === short ? 'a draft postponed for too few managers' : 'a draft postponed for its rules');
    say(`"${l.name}": ${b.postponed ? 'postponed' : b.status}`);
  }
  const late = four[3], next = Date.parse(w.prices.hours === 'extended' ? '2027-01-04T03:00:00Z' : '2027-01-04T01:00:00Z'); // 8:00 PM ET, or 10:00 PM with the night market open
  short.seats = four;
  await act('join', `${late.name} joins "${short.name}"`, 'ok', () => invoke(late, 'join-league', { code: short.invite_code }));
  const moved = await w.as(boss.id).from('leagues').update({ draft_date: new Date(next).toISOString() }).eq('id', short.id).select().single();
  if (moved.error) throw new Error(`a new draft time was refused: ${moved.error.message}`);
  say(`${boss.name} sets a new time`);
  await until(next + 10_000);
  // at night, a stock whose quote fails one test only is wanted before any other, once for each test: its price is its
  // last trade, and the middle of that quote is another one (D10 tells them apart). A quote for a handful of shares is
  // the other way round: its middle is the price, and its last trade another one
  const misses = (test: QuoteTest | 'handful', free: string[], t: number) => free.filter((s) => {
    const added = w.prices.added, x = added.failsOnly(s, t), middle = test === 'handful' ? (added.handful(s, t) ? added.live(s, t) : null) : x?.test === test ? x : null;
    return !!middle && Math.round(middle.price * 100) !== Math.round((added.lastReal(s, t)?.price ?? NaN) * 100);
  });
  const wanted = (free: string[]) => (long ? QUOTE_TESTS : []).filter((q) => !met.has(q.name)).flatMap((q) => misses(q.test, free, clock.now()));
  const seen = async () => { for (const p of (await readDraft(w, short.id)).picks) for (const q of long ? QUOTE_TESTS : []) if (misses(q.test, [p.symbol], p.at).length) met.add(q.name); };
  await play(short, [], (m, free) => [...wanted(liking(m, free)), ...liking(m, free)], async (_n, _m, end) => {
    await seen();
    if (!long || QUOTE_TESTS.every((q) => met.has(q.name))) return false;
    const taken = new Set((await readDraft(w, short.id)).picks.map((p) => p.symbol));
    if (wanted(SYMBOLS.filter((s) => !taken.has(s) && !barred.includes(s))).length || end - clock.now() < 10_000) return false;
    await until(clock.now() + 3_000); // none this minute: they think a little longer
    return true;
  });
  await seen();
  met.add('a postponed draft that then starts');

  const NEEDED = [...(long ? QUOTE_TESTS.map((q) => q.name) : []), 'a pick inside the two seconds of grace', 'a pick after the grace', 'a pick over the budget', 'a pick that leaves too little for the other slots', 'an auto-pick of a stock in the category',
    "an auto-pick from a manager's queue", 'a queued stock that may not be taken', 'a stock that would leave another manager a slot nothing can fill', 'an auto-pick after the queue ran out', 'an auto-pick with no queue', 'a larger company that may not be taken', 'the largest company of all is one nobody may draft',
    'a missed turn with no prices', 'a queued stock whose price was out when the turn was missed', 'a missed turn while only the prices of one stock at a time fail', 'a manager who tries again once prices are back', "a manager's own pick while only the prices of one stock at a time fail", 'a draft postponed for too few managers', 'a draft postponed for its rules', 'a postponed draft that then starts'];
  facts.missing.push(...NEEDED.filter((x) => !met.has(x)).map((x) => `the situation "${x}"`));
  facts.leagueIds = [saved, tight, ranges, unsaved, short].map((l) => l.id);
  facts.leagueId = facts.leagueIds[0];
  w.phase = 'season';
  return facts;
}
