/**
 * The Claims report (not a test): C11, C12, C13 and P2's part of it (docs/testing/RUBRIC.md), judged by what the server
 * answers the people of a league: `get_claims_report_days`, the dates there are, and `get_claims_report`, one date.
 *
 * What a report should say is worked out from `sim_audit_claims` (world.ts), which holds when each claim was won
 * and in what order, and from the trades that claim names; never from the times or the count in the app's own claims table.
 *
 * The reads run as each person inside a transaction that is undone, not through the gateway: they are the simulator's
 * own, so they leave no trace in what the managers did and read (C3 judges that), and no planned fault breaks them.
 */
import type { World } from './world.ts';
import type { Rubric } from './rubric_checks.ts';
import { clock } from './boot.ts';
import { etDate, instant } from './price_world.ts';

export interface Side { symbol: string; qty: number; price: number }
/** A claim that was won, when, and the trades it made (null: there is none by that id). */
export interface Won { id: string; user: string; symbol: string; /** The stock the claim named to pay for it. */ sell: string | null; at: number; buy: Side | null; sale: Side | null }
export interface ReportRow { user_id: string; symbol: string; quantity: number | null; price: number | null; sell_symbol: string | null; sell_quantity: number | null; sell_price: number | null }
/** What one person was answered. `member`: they have a seat in the league now. */
export interface Reading { user: string; member: boolean; days: string[]; rows: Map<string, ReportRow[]>; error?: string }

const side = (x: Side) => `${x.qty} ${x.symbol} at $${x.price}`;
const bought = (y: ReportRow) => `${y.quantity} ${y.symbol} at $${y.price}`;
const sold = (y: ReportRow) => (y.sell_symbol === null && y.sell_quantity === null && y.sell_price === null ? 'nothing' : `${y.sell_quantity} ${y.sell_symbol} at $${y.sell_price}`);
/** What a claim's line has to say, from its trades. */
const says = (c: Won) => ({
  buy: c.buy ? side(c.buy) : 'a buy, and there is no such trade',
  sale: c.sell === null ? 'nothing' : c.sale ? side(c.sale) : `a sale of ${c.sell}, and there is no such trade`,
});

/** `won`: in the order the claims were filled. `said`: the faults already told, so that one is told once however many people and moments show it. */
export function checkReport(r: Rubric, league: string, won: Won[], readings: Reading[], at: number, said: Set<string>) {
  const fail = (rule: string, what: string, expected: string, found: string, user?: string) => {
    if (said.has(`${rule}|${league}|${what}`)) return;
    said.add(`${rule}|${league}|${what}`);
    r.fail({ rule, league, user, at, what, expected, found });
  };
  const filled = new Set(won.map((c) => etDate(c.at)));
  for (const x of readings) {
    const by = `(asked by …${x.user.slice(-2)})`;
    if (!x.member) {
      if (!won.length) continue; // being shown nothing proves nothing where there is nothing to see
      r.examined('P2');
      const lines = [...x.rows.values()].flat().length;
      if (x.days.length || lines) fail('P2', `Someone with no seat in the league (…${x.user.slice(-2)}) reads its Claims report.`, 'no date and no line', `${x.days.length} dates, ${lines} lines`, x.user);
      continue;
    }
    r.examined('C11');
    if (x.error) { fail('C11', 'The Claims report cannot be read.', 'an answer', `${x.error} ${by}`, x.user); continue; }
    for (const day of new Set([...filled, ...x.days])) {
      const n = x.days.filter((d) => d === day).length, once = filled.has(day);
      if (n !== (once ? 1 : 0)) fail('C11', `The Claims report's list of dates has ${day} ${n} times.`, once ? 'once: a claim filled on it' : 'not at all: no claim filled on it', `${x.days.join(', ') || 'no date'} ${by}`, x.user);
    }
    for (const day of new Set([...filled, ...x.rows.keys()])) {
      const left = [...(x.rows.get(day) ?? []).entries()], those = won.filter((c) => etDate(c.at) === day);
      const place = new Map<Won, number>();
      const take = (c: Won, fits: (y: ReportRow) => boolean) => { const i = left.findIndex(([, y]) => fits(y)); if (i < 0) return; const [at, y] = left.splice(i, 1)[0]; place.set(c, at); return y; };
      const theirs = (c: Won) => (y: ReportRow) => y.user_id === c.user && y.symbol === c.symbol;
      r.examined('C11', Math.max(1, those.length));
      // a claim whose line is just as its trades say takes that line first: one stock can be won twice on one date
      const still = those.filter((c) => !take(c, (y) => theirs(c)(y) && bought(y) === says(c).buy && sold(y) === says(c).sale));
      r.examined('C12', those.length - still.length);
      for (const c of still) {
        const name = `${c.symbol}, won by …${c.user.slice(-2)} at ${new Date(c.at).toISOString()}`, y = take(c, theirs(c));
        if (!y) { fail('C11', `The Claims report of ${day} has no line for ${name}.`, `it is listed under ${day}, the New York date it filled`, `${x.rows.get(day)?.length ?? 0} lines, none of them it ${by}`, c.user); continue; }
        r.examined('C12');
        fail('C12', `The Claims report's line for ${name} is not what its trades record.`, `bought ${says(c).buy}; sold ${says(c).sale}`, `bought ${bought(y)}; sold ${sold(y)}`, c.user);
      }
      // C13: the lines that are some claim's, in the order they are listed, against the order those claims were filled
      const listed = those.filter((c) => place.has(c)), shown = [...listed].sort((a, b) => place.get(a)! - place.get(b)!);
      const order = (cs: Won[]) => cs.map((c) => `${c.symbol} (…${c.user.slice(-2)})`).join(', ');
      if (listed.length > 1) r.examined('C13', listed.length - 1);
      if (listed.some((c, i) => c !== shown[i])) fail('C13', `The Claims report of ${day} does not list its claims in the order they were filled.`, order(listed), `${order(shown)} ${by}`, x.user);
      for (const [, y] of left) fail('C11', `The Claims report of ${day} lists ${y.symbol} for …${y.user_id.slice(-2)}, and no claim of theirs for it filled then.`, 'only claims that were won, each once, under the New York date it filled', `${bought(y)} ${by}`, y.user_id);
    }
  }
}

/**
 * Read a league's report as everybody who has or had a seat in it and as somebody who never did, and judge it.
 * `since`: only the dates from that moment's on (while a season is played: the rest was judged then, and is again at its end).
 */
export async function judgeReport(w: World, r: Rubric, league: string, said: Set<string>, since = -Infinity) {
  const q = async <T>(sql: string) => (await w.sqlOwner.query<T>(sql, [league])).rows;
  // every end of a claim in the order they came (an index of its own: a claim that waits is written every minute)
  const ends = await q<{ id: string; user: string; symbol: string; status: string; sell: string | null; buy: string | null; sale: string | null; at: unknown }>(
    `select now->>'id' id, now->>'user_id' "user", now->>'symbol' symbol, now->>'status' status, now->>'sell_symbol' sell, now->>'buy_trade_id' buy, now->>'sell_trade_id' sale, at
       from sim_audit_claims where league_id = $1 and now->>'status' <> 'pending' order by sim_audit_claims.id`);
  const due = (await q<{ d: string | null }>(`select distinct run_date::text d from claims where league_id = $1`)).flatMap((x) => x.d ?? []);
  if (!ends.length && !due.length) return;
  // the dates asked for: every one on which any claim ended or was due, so that one that was not won, or still waits, would be seen under it
  const first = since === -Infinity ? '' : etDate(since), late = (day: string) => day >= first;
  const dates = [...new Set([etDate(clock.now()), ...ends.map((e) => etDate(instant(e.at))), ...due])].filter(late).sort();
  const claims = ends.filter((e, i) => e.status === 'won' && ends.findIndex((x) => x.id === e.id && x.status === 'won') === i);
  const trades = new Map((await q<{ id: string; symbol: string; qty: string; price: string }>(`select id::text id, symbol, quantity::text qty, price::text price from trades where league_id = $1`))
    .map((t) => [t.id, { symbol: t.symbol, qty: Number(t.qty), price: Number(t.price) }]));
  const won = claims.map((c): Won => ({ id: c.id, user: c.user, symbol: c.symbol, sell: c.sell, at: instant(c.at), buy: trades.get(c.buy ?? '') ?? null, sale: trades.get(c.sale ?? '') ?? null }));
  const seats = await q<{ user: string; member: boolean }>(
    `select m.user_id::text "user", u.id is not null and m.hidden_at is null and m.deleted_at is null member
       from league_members m left join auth.users u on u.id::text = m.user_id::text where m.league_id = $1
      union all select '00000000-0000-4000-8000-00000000dead', false order by 1`);
  const readings: Reading[] = [];
  for (const { user, member } of seats) readings.push({ user, member, ...await answers(w, league, user, dates) });
  // the list of dates is always whole: one from before `since` is left out here only if a claim did fill on it
  const early = new Set(won.map((c) => etDate(c.at)).filter((d) => !late(d)));
  for (const x of readings) if (x.member) x.days = x.days.filter((d) => !early.has(d));
  checkReport(r, league, won.filter((c) => late(etDate(c.at))), readings, clock.now(), said);
}

/** Both reads as this person: the list of dates, and each of `dates` whether it is in the list or not. */
async function answers(w: World, league: string, user: string, dates: string[]): Promise<Pick<Reading, 'days' | 'rows' | 'error'>> {
  return await w.rest.exclusive(async () => {
    await w.db.exec('begin');
    try {
      await w.db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, role: 'authenticated', aud: 'authenticated' })]);
      await w.db.exec('set local role authenticated');
      const days = (await w.db.query<{ d: string }>(`select run_date::text d from public.get_claims_report_days($1)`, [league])).rows.map((x) => x.d);
      const lines = await w.db.query<{ d: string; rows: ReportRow[] }>(
        `select d::text d, (select coalesce(jsonb_agg(to_jsonb(x) order by x.ordinality), '[]'::jsonb) from public.get_claims_report($1, d) with ordinality x) rows from unnest($2::date[]) d`, [league, dates]);
      return { days, rows: new Map(lines.rows.map((x) => [x.d, x.rows])) };
    } catch (e) {
      return { days: [], rows: new Map(), error: String((e as Error).message ?? e) };
    } finally {
      await w.db.exec('rollback');
    }
  });
}
