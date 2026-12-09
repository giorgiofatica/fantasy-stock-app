/**
 * Local time W2 (20261223000000): push_tokens.time_zone, against REAL Postgres (PGlite = Postgres 16 in WASM).
 * NOT hermetic: the first run fetches npm:@electric-sql/pglite. Run instructions: supabase/tests/README.md.
 *
 * The F8 migration (20261017000000) and the new one are loaded VERBATIM, on the same replica F8's test uses (Supabase's
 * default per-role table grants simulated, so the anon revoke is proven rather than assumed).
 *
 * What it proves:
 *   - the column is nullable with no default; the CHECK is SHAPE-ONLY and inline (no function, so no grant surface and no
 *     tzdata dependency: an IMMUTABLE constraint, Orchestrator ruling 2026-12-09);
 *   - the cross-build contract: an OLD build's token upsert (no time_zone in the payload) KEEPS a stored zone, a new
 *     build's upsert with a zone sets it, an explicit null clears it, and a new row without one is NULL;
 *   - malformed strings are refused 23514 (check_violation), real zone names of every shape are accepted;
 *   - owner-only: another user reads and writes none of it; anon reaches nothing; the table is not published;
 *   - docs/security/2026-12-23-push-tokens-time-zone-checks.sql runs as documented (A2/B/B2/C empty or as stated, D = PASS).
 */
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';

const ROOT = new URL('../../', import.meta.url);
const F8 = 'supabase/migrations/20261017000000_f8_push_tokens_relocation.sql';
const MIGRATION = 'supabase/migrations/20261223000000_push_tokens_time_zone.sql';
const CHECKS_URL = new URL('../../docs/security/2026-12-23-push-tokens-time-zone-checks.sql', import.meta.url);

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

const SCHEMA = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create table user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text, expo_push_token text, notifications_enabled boolean default true);
alter table user_profiles enable row level security;
create publication supabase_realtime;
alter publication supabase_realtime add table user_profiles;
`;

// deno-lint-ignore no-explicit-any
type Row = any;

Deno.test({
  name: 'push_tokens.time_zone on real Postgres (PGlite)',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows as Row[];
    const as = async <T>(role: string, sub: string | null, fn: () => Promise<T>): Promise<T> => {
      await db.exec(`set role ${role}`);
      await db.exec(`select set_config('request.jwt.claim.sub', '${sub ?? ''}', false)`);
      try { return await fn(); } finally { await db.exec('reset role').catch(() => {}); }
    };
    const refusedCode = async (fn: () => Promise<unknown>): Promise<string> => {
      try { await fn(); } catch (e) { return String((e as { code?: string }).code ?? (e as Error).message); }
      return 'accepted';
    };
    // The statement PostgREST sends for supabase-js .upsert(row, { onConflict: 'user_id' }): only the payload's columns are SET.
    const oldBuildUpsert = (user: string, token: string) => as('authenticated', user, () => q(
      `insert into push_tokens (user_id, token, updated_at) values ($1, $2, now())
       on conflict (user_id) do update set token = excluded.token, updated_at = excluded.updated_at`, [user, token]));
    const newBuildUpsert = (user: string, token: string, zone: string | null) => as('authenticated', user, () => q(
      `insert into push_tokens (user_id, token, updated_at, time_zone) values ($1, $2, now(), $3)
       on conflict (user_id) do update set token = excluded.token, updated_at = excluded.updated_at, time_zone = excluded.time_zone`,
      [user, token, zone]));
    const zoneOf = async (user: string) => (await q(`select time_zone from push_tokens where user_id = $1`, [user]))[0]?.time_zone;

    await db.exec(SCHEMA);
    await db.exec(`insert into auth.users (id) values ('${A}'), ('${B}')`);
    await db.exec(await Deno.readTextFile(new URL(F8, ROOT)));
    // A token that exists BEFORE the migration (a build-17 phone): its zone must read NULL afterwards.
    await db.exec(`insert into push_tokens (user_id, token) values ('${B}', 'ExponentPushToken[bbbb]')`);
    await db.exec(await Deno.readTextFile(new URL(MIGRATION, ROOT)));

    await t.step('the column is nullable text with no default; an existing row reads NULL', async () => {
      const col = await q(`select data_type, is_nullable, column_default from information_schema.columns
        where table_name = 'push_tokens' and column_name = 'time_zone'`);
      assertEquals(col, [{ data_type: 'text', is_nullable: 'YES', column_default: null }]);
      assertEquals(await zoneOf(B), null);
    });

    await t.step('the constraint is inline and shape-only: no function in it, none created, no timezone_names', async () => {
      const c = await q(`select pg_get_constraintdef(oid) as def, contype from pg_constraint
        where conrelid = 'public.push_tokens'::regclass and conname = 'push_tokens_time_zone_shape'`);
      assertEquals(c.length, 1);
      assertEquals(c[0].contype, 'c');
      assert(c[0].def.includes('char_length(time_zone) <= 64'), c[0].def);
      assert(!/timezone_names/i.test(c[0].def), 'no tzdata dependency');
      const fns = await q(`select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and proname ilike '%time_zone%'`);
      assertEquals(fns, [], 'no function for the constraint to call');
    });

    await t.step('the cross-build contract: a first save with no zone is NULL; an OLD build never wipes a stored zone', async () => {
      await oldBuildUpsert(A, 'ExponentPushToken[a1]'); // build 17: no time_zone key
      assertEquals(await zoneOf(A), null);
      await newBuildUpsert(A, 'ExponentPushToken[a1]', 'America/Los_Angeles'); // build 18
      assertEquals(await zoneOf(A), 'America/Los_Angeles');
      await oldBuildUpsert(A, 'ExponentPushToken[a2]'); // the same account signs in on an old build: token refresh only
      assertEquals(await zoneOf(A), 'America/Los_Angeles', 'the old build left the zone alone');
      assertEquals((await q(`select token from push_tokens where user_id = $1`, [A]))[0].token, 'ExponentPushToken[a2]');
    });

    await t.step('a new build can change the zone, and an explicit null clears it (the phone omits the key instead when unreadable)', async () => {
      await newBuildUpsert(A, 'ExponentPushToken[a2]', 'Asia/Kolkata');
      assertEquals(await zoneOf(A), 'Asia/Kolkata');
      await newBuildUpsert(A, 'ExponentPushToken[a2]', null);
      assertEquals(await zoneOf(A), null);
    });

    await t.step('real zone names of every shape are accepted', async () => {
      for (const z of [
        'America/Los_Angeles', 'America/Argentina/Buenos_Aires', 'America/Indiana/Indianapolis', 'America/Port-au-Prince',
        'Asia/Kolkata', 'Asia/Kathmandu', 'Etc/GMT+5', 'Etc/GMT-14', 'US/Pacific', 'EST5EDT', 'UTC', 'GMT', 'Pacific/Honolulu',
      ]) {
        assertEquals(await refusedCode(() => newBuildUpsert(A, 'ExponentPushToken[a2]', z)), 'accepted', z);
        assertEquals(await zoneOf(A), z);
      }
    });

    await t.step('malformed strings are refused 23514 and the stored zone is untouched', async () => {
      await newBuildUpsert(A, 'ExponentPushToken[a2]', 'Europe/London');
      for (const bad of [
        '', ' ', 'Europe London', 'America/New_York; drop table push_tokens', "America/New_York'--", '/America/New_York',
        'America//New_York', 'America/New_York/', '1America/New_York', 'America/New_York\n', 'A'.repeat(65), '🕐/Clock',
      ]) {
        assertEquals(await refusedCode(() => newBuildUpsert(A, 'ExponentPushToken[a2]', bad)), '23514', JSON.stringify(bad));
      }
      assertEquals(await zoneOf(A), 'Europe/London');
      // 64 characters is the longest allowed.
      assertEquals(await refusedCode(() => newBuildUpsert(A, 'ExponentPushToken[a2]', 'A'.repeat(64))), 'accepted');
    });

    await t.step('the shape check is not a name check: an unknown but well-formed name is stored (the server falls back to ET for it)', async () => {
      assertEquals(await refusedCode(() => newBuildUpsert(A, 'ExponentPushToken[a2]', 'Mars/Olympus')), 'accepted');
      assertEquals(await zoneOf(A), 'Mars/Olympus');
      await newBuildUpsert(A, 'ExponentPushToken[a2]', 'America/Los_Angeles');
    });

    await t.step('owner-only: B cannot read or change A\'s zone', async () => {
      const seen = await as('authenticated', B, () => q(`select user_id::text, time_zone from push_tokens`));
      assertEquals(seen.map((r: Row) => r.user_id), [B]);
      const upd = await as('authenticated', B, () => db.query(`update push_tokens set time_zone = 'Asia/Tokyo' where user_id = $1`, [A]));
      assertEquals(upd.affectedRows, 0);
      assertEquals(await zoneOf(A), 'America/Los_Angeles');
    });

    await t.step('anon reaches nothing: no table privilege at all, and push_tokens is not published', async () => {
      await assertRejects(() => as('anon', null, () => q(`select time_zone from push_tokens`)), Error, 'permission denied');
      const grants = await q(`select privilege_type from information_schema.role_table_grants where table_name = 'push_tokens' and grantee = 'anon'`);
      assertEquals(grants, []);
      const pub = await q(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by tablename`);
      assertEquals(pub.map((r: Row) => r.tablename), ['user_profiles']);
    });

    await t.step('the migration is re-runnable (IF NOT EXISTS / DROP IF EXISTS): a second apply changes nothing', async () => {
      await db.exec(await Deno.readTextFile(new URL(MIGRATION, ROOT)));
      assertEquals(await zoneOf(A), 'America/Los_Angeles');
    });

    await t.step('the checks file reads as documented: A2/B/B2/C come back as stated, the effect block ends in PASS', async () => {
      const sql = await Deno.readTextFile(CHECKS_URL);
      const doAt = sql.search(/^do \$effect\$/m);
      assert(doAt > 0, 'the checks file has an effect block');
      const stripComments = (x: string) => x.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
      const stmts = stripComments(sql.slice(0, doAt)).split(/;\s*\n/).map((x) => x.trim()).filter(Boolean);
      assertEquals(stmts.length, 6, 'A (column), A (constraint), A2, B, B2, C');
      const [colQ, conQ, a2, b, b2, c] = stmts;
      assertEquals((await q(colQ)).length, 1);
      assertEquals((await q(conQ)).length, 1);
      assertEquals(await q(a2), [], 'A2: zero rows');
      assertEquals(await q(b), [], 'B: anon and PUBLIC hold nothing');
      const policies = await q(b2);
      assertEquals(policies.length, 4, 'the four F8 owner-only policies');
      assertEquals(policies.every((r: Row) => r.relrowsecurity === true), true);
      assertEquals(await q(c), [], 'C: not published');
      await db.exec(`insert into push_tokens (user_id, token) values ('${A}', 'x') on conflict (user_id) do nothing`);
      let msg = '';
      try { await db.exec(sql.slice(doAt).trim()); } catch (e) { msg = (e as Error).message; }
      await db.exec('rollback; reset role;').catch(() => {});
      assert(msg.startsWith('PASS: PUSH TOKEN TIME ZONE EFFECT TEST'), msg);
      assertEquals(await zoneOf(A), 'America/Los_Angeles', 'the effect block rolled back');
    });
  },
});
