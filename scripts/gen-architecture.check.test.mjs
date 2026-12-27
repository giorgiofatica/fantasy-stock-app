/**
 * `node scripts/gen-architecture.mjs --check` must go stale when the CONTENT of a
 * migration changes, not only when a migration file is added or removed.
 *
 *   node --test scripts/gen-architecture.check.test.mjs
 *
 * WHY: sourceIndex.migrations used to hold file NAMES only. A review fix that added a
 * function inside a not-yet-applied migration (PR #705, 2026-12-09) left sourceHash
 * identical, so CI's "Architecture map is current" step stayed green over a map that
 * lacked the function. Node's test runner (not Deno) because this drives the real
 * generator as a subprocess and writes a temp tree, and CI's Deno step has neither
 * --allow-run nor --allow-write.
 *
 * The generator derives ROOT from its own location, so the test copies the script
 * (plus the small inputs it reads) into a throwaway root and never touches the real
 * docs/architecture/. The map is built in that root first, so "current" means "current
 * against the copy", whatever the real repo looks like.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

function scratchRoot() {
  const root = mkdtempSync(join(tmpdir(), 'arch-check-'));
  mkdirSync(join(root, 'scripts'));
  for (const f of ['gen-architecture.mjs', 'arch-call-sites.mjs', 'arch-index-claims.mjs', 'architecture-viewer.html']) {
    cpSync(join(REPO, 'scripts', f), join(root, 'scripts', f));
  }
  cpSync(join(REPO, 'supabase/migrations'), join(root, 'supabase/migrations'), { recursive: true });
  cpSync(join(REPO, 'supabase/config.toml'), join(root, 'supabase/config.toml'));
  cpSync(join(REPO, 'docs/architecture/db-snapshot.json'), join(root, 'docs/architecture/db-snapshot.json'), { recursive: true });
  return root;
}

const gen = (root, ...args) =>
  spawnSync(process.execPath, [join(root, 'scripts/gen-architecture.mjs'), ...args], { cwd: root, encoding: 'utf8' });

test('--check: current on an unchanged tree, stale after a migration body changes', (t) => {
  const root = scratchRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const built = gen(root);
  assert.equal(built.status, 0, `generate failed:\n${built.stderr}`);

  const clean = gen(root, '--check');
  assert.equal(clean.status, 0, `unchanged tree should be current:\n${clean.stderr}`);
  assert.match(clean.stdout, /is current/);

  // Same file NAME, new body: exactly what a review fix inside an unapplied migration does.
  const dir = join(root, 'supabase/migrations');
  const target = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().at(-1);
  const body = readFileSync(join(dir, target), 'utf8');
  writeFileSync(
    join(dir, target),
    body + '\nCREATE OR REPLACE FUNCTION public._arch_check_probe() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;\n',
  );

  const stale = gen(root, '--check');
  assert.equal(stale.status, 1, 'an edited migration body must make --check exit 1');
  assert.match(stale.stderr, /STALE/);
  assert.ok(stale.stderr.includes(`- migrations`) && stale.stderr.includes(`+ migrations`), `diff should show the old and new entry:\n${stale.stderr}`);
  assert.ok(stale.stderr.includes(target), 'diff should name the edited migration');

  // Regenerating absorbs the edit and --check goes back to current.
  assert.equal(gen(root).status, 0);
  assert.equal(gen(root, '--check').status, 0);
});

test('--check: a CRLF rewrite of an unchanged migration does not go stale', (t) => {
  const root = scratchRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gen(root).status, 0);

  const dir = join(root, 'supabase/migrations');
  const target = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().at(-1);
  const body = readFileSync(join(dir, target), 'utf8');
  writeFileSync(join(dir, target), body.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));

  assert.equal(gen(root, '--check').status, 0, 'line endings alone must not make the map stale');
});

// The map's OUTPUT can change while every source the index fingerprints stays the same:
// an edit to the generator itself (flow definitions, attribution rules), to
// annotations.json, or to a source line a flow anchor resolves against. Reproduced
// 2026-12-21 on fix/arch-weekly-scoring-anchors: a generator-only change with
// origin/main's architecture.json copied back over the regenerated one, and --check
// still said "current" with the same sourceHash. So --check also rebuilds the map and
// compares it with the committed one; "current" now means "regenerating would write the
// same map", which is the claim CI's step name makes.
test('--check: stale after a generator-only change, current again after regenerating', (t) => {
  const root = scratchRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gen(root).status, 0);
  assert.equal(gen(root, '--check').status, 0);

  const script = join(root, 'scripts/gen-architecture.mjs');
  const src = readFileSync(script, 'utf8');
  const before = "title: 'Join a league by code',";
  assert.ok(src.includes(before), 'probe flow title moved; update this test');
  writeFileSync(script, src.replace(before, "title: 'Join a league by invite code',"));

  const stale = gen(root, '--check');
  assert.equal(stale.status, 1, `a generator-only change must make --check exit 1:\n${stale.stdout}${stale.stderr}`);
  assert.match(stale.stderr, /STALE/);
  assert.match(stale.stderr, /flows/, `diff should name the section that changed:\n${stale.stderr}`);

  assert.equal(gen(root).status, 0);
  assert.equal(gen(root, '--check').status, 0, 'regenerating must make the map current again');
});

test('--check: stale after an annotations.json-only change', (t) => {
  const root = scratchRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gen(root).status, 0);
  const ann = join(root, 'docs/architecture/annotations.json');
  const a = JSON.parse(readFileSync(ann, 'utf8'));
  a['flow.join-by-code'] = 'probe annotation';
  writeFileSync(ann, JSON.stringify(a, null, 2) + '\n');

  const stale = gen(root, '--check');
  assert.equal(stale.status, 1, `an annotation change must make --check exit 1:\n${stale.stdout}${stale.stderr}`);
  assert.match(stale.stderr, /flows/);
});

test('--check: a generator change that does not change the map stays current', (t) => {
  const root = scratchRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gen(root).status, 0);
  const script = join(root, 'scripts/gen-architecture.mjs');
  writeFileSync(script, readFileSync(script, 'utf8') + '\n// a comment changes no output\n');
  const r = gen(root, '--check');
  assert.equal(r.status, 0, `output-neutral edit should stay current:\n${r.stderr}`);
});

// architecture.html is the second generated file: the viewer template with the map inlined.
// Comparing architecture.json alone left the page unexamined, so an edit to the template, or
// a merge that took one side's JSON and the other side's page, passed as "current"
// (STATUS item 90). The page must be what the template and the committed map produce.
test('--check: stale after a viewer-template-only change, current again after regenerating', (t) => {
  const root = scratchRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gen(root).status, 0);
  assert.equal(gen(root, '--check').status, 0);

  const tpl = join(root, 'scripts/architecture-viewer.html');
  writeFileSync(tpl, readFileSync(tpl, 'utf8') + '\n<!-- probe: a template edit -->\n');

  const stale = gen(root, '--check');
  assert.equal(stale.status, 1, `a template-only change must make --check exit 1:\n${stale.stdout}${stale.stderr}`);
  assert.match(stale.stderr, /architecture\.html is STALE/);

  assert.equal(gen(root).status, 0);
  assert.equal(gen(root, '--check').status, 0, 'regenerating must make the page current again');
});

test('--check: stale when the page was hand-edited or is missing', (t) => {
  const root = scratchRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gen(root).status, 0);
  const page = join(root, 'docs/architecture/architecture.html');
  const built = readFileSync(page, 'utf8');

  writeFileSync(page, built.replace('</body>', '<p>probe</p></body>'));
  assert.notEqual(readFileSync(page, 'utf8'), built, 'probe did not change the page; update this test');
  const edited = gen(root, '--check');
  assert.equal(edited.status, 1, `a hand-edited page must make --check exit 1:\n${edited.stdout}`);
  assert.match(edited.stderr, /architecture\.html is STALE/);

  rmSync(page);
  const missing = gen(root, '--check');
  assert.equal(missing.status, 1, `a missing page must make --check exit 1:\n${missing.stdout}`);
  assert.match(missing.stderr, /architecture\.html does not exist/);
});

test('--check: line endings alone do not make the page stale', (t) => {
  const root = scratchRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(gen(root).status, 0);
  const page = join(root, 'docs/architecture/architecture.html');
  writeFileSync(page, readFileSync(page, 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
  const r = gen(root, '--check');
  assert.equal(r.status, 0, `line endings alone must not make the page stale:\n${r.stderr}`);

  // The template too: the page's GENERATED banner is placed by matching the template's first lines.
  const tpl = join(root, 'scripts/architecture-viewer.html');
  writeFileSync(tpl, readFileSync(tpl, 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
  const r2 = gen(root, '--check');
  assert.equal(r2.status, 0, `a CRLF template must not make the page stale:\n${r2.stderr}`);
});
