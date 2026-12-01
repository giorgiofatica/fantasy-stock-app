/**
 * 20261213000001 re-creates league_members_freeze_leaver: it must be 20261125000001's body with ONLY the crest added
 * (frozen_crest_id handled exactly as frozen_avatar), and its trigger's column list gains only frozen_crest_id.
 * league_participant_display_name's re-creation is checked by OUTPUT instead (crests_security.pglite.test.ts runs the
 * old body beside the new one over every branch), since it became a wrapper over league_participant_mark.
 *
 *   deno test --frozen --allow-read supabase/tests/crests_freeze_body.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { readMigration } from './full_chain.ts';

const SRC = '20261125000001_deleted_seat_and_label.sql';
const NEW = '20261213000001_crests_worn_and_freeze.sql';
const body = (sql: string) => {
  const i = sql.indexOf('create or replace function public.league_members_freeze_leaver(');
  return sql.slice(i, sql.indexOf('\n$$;', i) + 4);
};

Deno.test('20261213000001: the freeze trigger is its source plus only the crest', async () => {
  const src = body(await readMigration(SRC));
  let got = body(await readMigration(NEW));
  // The one changed statement, put back as it was.
  const changed = `      select p.username, p.avatar, p.worn_crest_id   -- 20261213000001: + worn_crest_id
        into new.frozen_username, new.frozen_avatar, new.frozen_crest_id
        from public.user_profiles p where p.id = new.user_id::uuid;`;
  const original = `      select p.username, p.avatar into new.frozen_username, new.frozen_avatar
        from public.user_profiles p where p.id = new.user_id::uuid;`;
  assert(got.includes(changed), 'the snapshot select gains worn_crest_id');
  got = got.replace(changed, original);
  // Every other added line is marked and only assigns frozen_crest_id.
  const added = got.split('\n').filter((l) => l.includes('20261213000001'));
  assertEquals(added.length, 4);
  assert(added.every((l) => /new\.frozen_crest_id\s*:=/.test(l)), added.join('\n'));
  got = got.split('\n').filter((l) => !l.includes('20261213000001')).join('\n');
  assertEquals(got, src);
});

Deno.test('20261213000001: the freeze trigger column list gains only frozen_crest_id', async () => {
  const neu = await readMigration(NEW);
  assert(neu.includes('before insert or update of hidden_at, deleted_at, frozen_username, frozen_avatar, frozen_crest_id, frozen_at'));
  assert((await readMigration(SRC)).includes('before insert or update of hidden_at, deleted_at, frozen_username, frozen_avatar, frozen_at'));
});
