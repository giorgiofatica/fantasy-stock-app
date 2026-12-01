/**
 * 20261213000006: the six name reads are 20261119000001's bodies VERBATIM plus the crest, and strictly additive.
 *
 *   deno test --frozen --allow-read supabase/tests/crests_name_reads.test.ts
 *
 * For each function: drop every line marked "20261213000006" from the new body, drop the trailing comma that the
 * additions put on the line before them, and the result must equal the source body exactly (with "create function"
 * for the dropped-and-recreated ones). And for RETURNS TABLE: the source's columns are a PREFIX of the new columns,
 * in the same order and type, so the live 1.3.0 app reads exactly what it read before.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { readMigration } from './full_chain.ts';

const SRC = '20261119000001_frozen_leaver_names_callers.sql';
const NEW = '20261213000006_crests_name_reads.sql';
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
    .split('\n').filter((l) => !l.includes('20261213000006'))
    .map((l) => l.replace(/,\s*$/, '').replace(/\s+$/, '')).join('\n');
const columns = (body: string) => {
  const m = body.match(/returns table\s*\(([\s\S]*?)\)\s*\nlanguage/);
  return m ? m[1].split(',').map((c) => c.replace(/--.*$/gm, '').trim().split(/\s+/).slice(0, 2).join(' ')).filter(Boolean) : null;
};

Deno.test('20261213000006: each read is its source plus only the marked crest lines', async () => {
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

Deno.test('20261213000006: every crest comes from the same (league, id) as the name beside it', async () => {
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

Deno.test('20261213000006: grants restated for authenticated only, after every drop', async () => {
  const neu = await readMigration(NEW);
  for (const fn of FUNCS) {
    assert(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated, service_role;`).test(neu), fn);
    assert(new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated;`).test(neu), fn);
  }
  assertEquals((neu.match(/^drop function if exists/gm) ?? []).length, 5, 'five RETURNS TABLE reads are dropped and created');
});
