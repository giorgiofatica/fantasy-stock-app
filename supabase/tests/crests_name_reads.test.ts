/**
 * 20261216000006: the six name reads are 20261119000001's bodies VERBATIM plus the crest, and strictly additive.
 *
 *   deno test --frozen --allow-read supabase/tests/crests_name_reads.test.ts
 *
 * For each function: drop every line marked "20261216000006" from the new body, drop the trailing comma that the
 * additions put on the line before them, and the result must equal the source body exactly (with "create function"
 * for the dropped-and-recreated ones). And for RETURNS TABLE: the source's columns are a PREFIX of the new columns,
 * in the same order and type, so the live 1.3.0 app reads exactly what it read before.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { readMigration } from './full_chain.ts';

const SRC = '20261119000001_frozen_leaver_names_callers.sql';
const NEW = '20261216000006_crests_name_reads.sql';
const FUNCS = ['get_league_display_names', 'get_home_summary', 'get_season_result', 'get_renewal_roster',
  'get_league_history', 'get_season_matchups'];

const bodyOf = (sql: string, fn: string) => {
  const m = sql.match(new RegExp(`create (?:or replace )?function public\\.${fn}\\(`));
  assert(m && m.index !== undefined, `${fn} not found`);
  return sql.slice(m.index, sql.indexOf('\n$$;\n', m.index) + 4);
};
const normalise = (s: string) =>
  s.replace(/^create function/, 'create or replace function')
    // get_league_display_names' one-line RETURNS TABLE gains its column in place (checked by columns() below).
    .replace('is_bot boolean, crest_id text)', 'is_bot boolean)')
    .split('\n').filter((l) => !l.includes('20261216000006'))
    .map((l) => l.replace(/,\s*$/, '').replace(/\s+$/, '')).join('\n');
const columns = (body: string) => {
  const m = body.match(/returns table\s*\(([\s\S]*?)\)\s*\nlanguage/);
  return m ? m[1].split(',').map((c) => c.replace(/--.*$/gm, '').trim().split(/\s+/).slice(0, 2).join(' ')).filter(Boolean) : null;
};

Deno.test('20261216000006: each read is its source plus only the marked crest lines', async () => {
  const src = await readMigration(SRC);
  const neu = await readMigration(NEW);
  for (const fn of FUNCS) {
    const a = bodyOf(src, fn), b = bodyOf(neu, fn);
    assertEquals(normalise(b), normalise(a), `${fn}: anything but the marked crest additions changed`);
    assert(b.includes('league_participant_crest('), `${fn} returns the crest`);
    const ca = columns(a), cb = columns(b);
    if (ca) {
      assertEquals(cb!.slice(0, ca.length), ca, `${fn}: existing columns keep name, type and order`);
      assert(cb!.slice(ca.length).every((c) => c.endsWith(' text') && c.includes('crest_id')), `${fn}: only crest columns, last`);
    }
  }
});

Deno.test('20261216000006: every crest comes from the same (league, id) as the name beside it', async () => {
  const neu = (await readMigration(NEW)).split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
  const crestCalls = [...neu.matchAll(/league_participant_crest\(([^,]+), ([^)]+\))?/g)].map((m) => m[1].trim());
  for (const league of crestCalls) assert(['p_league_id', 'l.id'].includes(league), `crest league argument ${league}`);
  for (const fn of FUNCS) {
    const b = bodyOf(neu, fn);
    const nameLeagues = new Set([...b.matchAll(/league_participant_display_name\(([^,]+),/g)].map((m) => m[1].trim()));
    const crestLeagues = new Set([...b.matchAll(/league_participant_crest\(([^,]+),/g)].map((m) => m[1].trim()));
    assertEquals(crestLeagues, nameLeagues, `${fn}: same league scope as the names`);
  }
});

Deno.test('20261216000006: grants restated for authenticated only, after every drop', async () => {
  const neu = await readMigration(NEW);
  for (const fn of FUNCS) {
    assert(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated, service_role;`).test(neu), fn);
    assert(new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated;`).test(neu), fn);
  }
  assertEquals((neu.match(/^drop function if exists/gm) ?? []).length, 5, 'five RETURNS TABLE reads are dropped and created');
});

Deno.test('20261216000007: get_home_league and get_portfolio_ledger are their sources plus only the marked crest key', async () => {
  const neu = await readMigration('20261216000007_crests_more_name_reads.sql');
  for (const [fn, file] of [['get_home_league', '20261126000000_get_home_league_result.sql'],
    ['get_portfolio_ledger', '20261113000000_get_portfolio_ledger.sql']]) {
    const a = bodyOf(await readMigration(file), fn), b = bodyOf(neu, fn);
    // The added key moves a ',' / ')' onto the line before it, so both sides drop trailing ',' and ')'.
    const strip = (x: string) => x.split('\n').filter((l) => !l.includes('20261216000007'))
      .map((l) => l.replace(/[,)\s]+$/, '')).join('\n');
    assertEquals(strip(b), strip(a), `${fn}: anything but the marked crest key changed`);
    const added = b.split('\n').filter((l) => l.includes('20261216000007'));
    assertEquals(added.length, 1, fn);
    assert(/'crest_id',\s+dn\.crest_id/.test(added[0]), `${fn}: the crest comes from the SAME dn row as the name: ${added[0]}`);
    assert(new RegExp(`revoke all on function public\\.${fn}\\(uuid\\) from public, anon, authenticated, service_role;`).test(neu));
    assert(new RegExp(`grant execute on function public\\.${fn}\\(uuid\\) to authenticated;`).test(neu));
  }
});
