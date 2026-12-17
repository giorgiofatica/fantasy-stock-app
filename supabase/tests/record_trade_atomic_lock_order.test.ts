/**
 * record_trade_atomic must take the league row (FOR KEY SHARE) BEFORE the advisory lock 'record-trade:' (20261226000000).
 * Its trades INSERT takes that key share through the foreign key trades.league_id -> leagues, and
 * complete_league_season holds the league FOR UPDATE and then asks for 'record-trade:'. With the advisory lock first,
 * the two could deadlock (40P01). PGlite has one connection and cannot race two transactions, so the order is pinned on
 * the migration text, in the LATEST migration that defines each function (a later re-creation has to keep the order).
 *
 * It also takes an inventory: every function whose latest body takes 'record-trade:' is one of the two known holders,
 * and every function that calls record_trade_atomic takes the league key share first. A new holder or caller fails
 * here until its lock order is checked and it is added.
 *
 *   deno test --allow-read supabase/tests/record_trade_atomic_lock_order.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';

const DIR = new URL('../migrations/', import.meta.url);
const files = [...Deno.readDirSync(DIR)]
  .filter((e) => e.isFile && /^\d{14}_.*\.sql$/.test(e.name))
  .map((e) => e.name)
  .sort();

/** name -> { file, body } of the LATEST definition, line comments stripped. */
function latestBodies(): Map<string, { file: string; body: string }> {
  const out = new Map<string, { file: string; body: string }>();
  const DEF = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi;
  for (const file of files) {
    const sql = Deno.readTextFileSync(new URL(file, DIR));
    for (const m of sql.matchAll(DEF)) {
      const after = m.index! + m[0].length;
      const tag = /\$([a-z_]*)\$/i.exec(sql.slice(after));
      if (!tag) continue;
      const open = after + tag.index + tag[0].length;
      const close = sql.indexOf(tag[0], open);
      if (close < 0) continue;
      out.set(m[1].toLowerCase(), { file, body: sql.slice(open, close).replace(/--.*$/gm, '') });
    }
  }
  return out;
}

const BODIES = latestBodies();
const get = (fn: string) => {
  const b = BODIES.get(fn);
  assert(b, `no migration defines ${fn}`);
  return b;
};

const LEAGUE_KEY_SHARE = 'perform 1 from public.leagues l where l.id = p_league_id for key share;';
const TRADE_KEY = /pg_advisory_xact_lock\(hashtextextended\('record-trade:'/i;
const ANY_LOCK = /pg_advisory_xact_lock|for (key share|share|update|no key update)\b/i;

Deno.test('the latest record_trade_atomic is 20261226000000 or later', () => {
  const { file } = get('record_trade_atomic');
  assert(file >= '20261226000000', `latest definition is in ${file}`);
});

Deno.test('record_trade_atomic: the league key share, then record-trade:, then the reads, then the trades insert', () => {
  const b = get('record_trade_atomic').body;
  const league = b.indexOf(LEAGUE_KEY_SHARE);
  const key = b.search(TRADE_KEY);
  const read = b.search(/from leagues l\s+where l\.id = p_league_id;/);
  const insert = b.indexOf('insert into trades (');
  assert(league >= 0 && key >= 0 && read >= 0 && insert >= 0, `present: league ${league}, key ${key}, read ${read}, insert ${insert}`);
  assert(league < key && key < read && read < insert, 'order: league key share < record-trade: < league read < insert');
  // The league row is the FIRST lock of any kind: complete_league_season holds it FOR UPDATE and then wants the key.
  assertEquals(b.search(ANY_LOCK), b.indexOf('for key share', league), 'the league key share is the first lock taken');
  // Exactly one league lock, and never a stronger one (FOR KEY SHARE does not block plain UPDATEs of leagues).
  assertEquals(b.match(/from (public\.)?leagues\b[^;]*for (key share|share|update|no key update)/gi)?.length, 1);
  assert(!/for (share|update|no key update)\b/i.test(b), 'no stronger row lock anywhere in the body');
  // Nothing before the key share reads a table (the early refusals check arguments; jsonb_array_elements is a function).
  assertEquals(b.search(/\bfrom (public\.)?[a-z_]+\b(?!\s*\()|insert into|update [a-z_.]+ set|delete from/i), b.indexOf('from public.leagues', league),
    'the key share is the first statement that reads a table');
});

Deno.test('complete_league_season: the league FOR UPDATE, then record-trade: (the same order)', () => {
  const { file, body: b } = get('complete_league_season');
  assert(file >= '20261226000000', `latest complete_league_season is in ${file}`);
  const row = b.indexOf('SELECT * INTO v_league FROM leagues WHERE id = p_league_id FOR UPDATE;');
  const key = b.search(TRADE_KEY);
  const write = b.indexOf("SET season_status = 'completed'");
  assert(row >= 0 && key >= 0 && write >= 0, `present: row ${row}, key ${key}, write ${write}`);
  assert(row < key && key < write, 'order: league row < record-trade: < season write');
  assertEquals(b.search(ANY_LOCK), b.indexOf('FOR UPDATE', row), 'the league row is the first lock taken');
});

Deno.test("inventory: 'record-trade:' is taken only by record_trade_atomic and complete_league_season", () => {
  const holders = [...BODIES].filter(([, v]) => TRADE_KEY.test(v.body)).map(([k]) => k).sort();
  assertEquals(holders, ['complete_league_season', 'record_trade_atomic'],
    'a new holder of record-trade: must take the league row before it; check it, then add it here');
});

Deno.test('inventory: every caller of record_trade_atomic takes the league key share before calling it', () => {
  const callers = [...BODIES].filter(([k, v]) => k !== 'record_trade_atomic' && /"?record_trade_atomic"?\s*\(/.test(v.body));
  assertEquals(callers.map(([k]) => k).sort(), ['commit_claims_run', 'record_swap'], 'a new caller must be checked and added here');
  for (const [fn, { body: b }] of callers) {
    const league = b.indexOf(LEAGUE_KEY_SHARE);
    const call = b.search(/"?record_trade_atomic"?\s*\(/);
    assert(league >= 0 && league < call, `${fn}: league key share at ${league}, call at ${call}`);
    assertEquals(b.search(ANY_LOCK), b.indexOf('for key share', league), `${fn}: the league key share is its first lock`);
  }
});
