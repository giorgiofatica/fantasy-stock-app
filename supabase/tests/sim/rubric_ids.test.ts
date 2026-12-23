/** The report names every rule it did not check, so its list of ids must be RUBRIC.md's. */
import { assertEquals } from 'jsr:@std/assert';
import { RUBRIC_IDS } from './report.ts';

Deno.test("the reporter knows every rule id in docs/testing/RUBRIC.md", async () => {
  const md = await Deno.readTextFile(new URL('../../../docs/testing/RUBRIC.md', import.meta.url));
  const found = [...md.matchAll(/^\|\s*([DOCWSJP]\d+)\s*\|/gm)].map((m) => m[1]);
  assertEquals([...RUBRIC_IDS].sort(), found.sort());
});
