/**
 * The database inside the simulator (PGlite 0.2) hands each reply over in a buffer of 16 MB. A larger one runs over its
 * memory: a little too large and it still answers, and is damaged from then on; more and it dies on the spot, or when it
 * is shut down. So a reply that comes near the limit ends the season with a message that names the statement.
 */
import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { limitReplies, REPLY_LIMIT } from './world.ts';

for (const [mb, ok] of [[14, true], [17, false], [24, false]] as const) {
  Deno.test({ sanitizeResources: false, sanitizeOps: false, name: `a reply of ${mb} MB ${ok ? 'is read' : 'is refused, by name, and nothing is asked of that database again'}` }, async () => {
    const db = new PGlite();
    limitReplies(db);
    await db.exec(`create table big as select g id, repeat(md5(g::text), 32) x from generate_series(1, ${mb * 1024}) g`);
    const read = () => db.query<{ id: number }>('select id, x from big order by id');
    if (ok) assertEquals((await read()).rows.length, mb * 1024);
    else {
      await assertRejects(read, Error, 'select id, x from big order by id');
      await assertRejects(() => db.query('select 1'), Error, 'select id, x from big order by id');
    }
    await db.close(); // never a crash that takes the season's report with it
  });
}
Deno.test('the limit is under the size at which the damage starts', () => assertEquals(REPLY_LIMIT < 16 * 1024 * 1024, true));
