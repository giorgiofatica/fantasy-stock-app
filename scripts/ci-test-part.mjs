#!/usr/bin/env node
/**
 * The backend tests, dealt into equal parts so CI can run them side by side (.github/workflows/ci.yml, job `backend`).
 * No dependencies. Node built-ins only.
 *   node scripts/ci-test-part.mjs 1 3     # the files of part 1 of 3, one per line
 *   node scripts/ci-test-part.mjs --check # every file is in exactly one part, for the number of parts ci.yml runs
 *
 * It walks supabase/ for the names `deno test` itself picks up ({*_,*.,}test.{ts,tsx,mts,js,mjs,jsx,cjs,cts}), sorts them and
 * deals them in turn, so a new test file joins a part by itself: there is no list to keep. No files, or a part that does not
 * exist, is an error and never an empty pass.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_FILE = /^(?:.*[._])?test\.(?:ts|tsx|mts|js|mjs|jsx|cjs|cts)$/;
const SKIP_DIRS = new Set(['node_modules', '.git']);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : walk(join(dir, e.name));
    return e.isFile() && TEST_FILE.test(e.name) ? [relative(ROOT, join(dir, e.name)).split(sep).join('/')] : [];
  });
}

const fail = (why) => { console.error(`ci-test-part: ${why}`); process.exit(1); };
const files = walk(join(ROOT, 'supabase')).sort();
if (files.length === 0) fail('found no test files under supabase/');
const part = (k, of) => files.filter((_, i) => i % of === k - 1);

if (process.argv[2] === '--check') {
  const yml = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const listed = /^\s*part: \[([\d, ]+)\]$/m.exec(yml)?.[1].split(',').map(Number);
  const of = Number(/ci-test-part\.mjs "\$PART" (\d+)/.exec(yml)?.[1]);
  if (!listed || !of) fail('ci.yml does not name its parts the way this script reads them');
  if (listed.join() !== Array.from({ length: of }, (_, i) => i + 1).join()) fail(`ci.yml runs parts ${listed.join(', ')} of ${of}: some tests would not run`);
  const run = listed.flatMap((k) => part(k, of)).sort();
  if (run.join('\n') !== files.join('\n')) fail(`the parts run ${run.length} files, not the ${files.length} there are`);
  console.log(`ci-test-part: ${files.length} test files, each in exactly one of ${of} parts.`);
} else {
  const [k, of] = process.argv.slice(2).map(Number);
  if (!Number.isInteger(k) || !Number.isInteger(of) || k < 1 || k > of) fail('usage: ci-test-part.mjs <part> <of> | --check');
  const mine = part(k, of);
  if (mine.length === 0) fail(`part ${k} of ${of} has no files`);
  console.log(mine.join('\n'));
}
