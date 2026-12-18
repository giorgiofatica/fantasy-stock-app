/**
 * node --test scripts/arch-index-claims.test.mjs
 * Hermetic: imports the pure module, plus one subprocess build against an OLD snapshot.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scanClaims, scanDrops, liveClaims, gradeClaims } from './arch-index-claims.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const weekSnap = (extra = {}) => ({ name: 'week_snapshots', ...extra });
const claim = scanClaims('supabase/functions/x/index.ts',
  "await sb.from('week_snapshots').upsert(rows, { onConflict: 'league_id,user_id,week_number,symbol' });");

test('scanner: finds TS onConflict, SQL ON CONFLICT, CREATE UNIQUE INDEX; drop retires the index claim', () => {
  assert.equal(claim[0].table, 'week_snapshots');
  assert.deepEqual(claim[0].cols, ['league_id', 'user_id', 'week_number', 'symbol']);
  const sql = scanClaims('supabase/migrations/1.sql',
    'create unique index if not exists u1 on public.matchups (league_id, week_number, team1_user_id);\n' +
    'insert into public.t (a,b) values (1,2) on conflict (a, b) do nothing;');
  assert.deepEqual(sql.map((c) => c.kind).sort(), ['create_unique_index', 'on_conflict']);
  const drops = scanDrops('supabase/migrations/2.sql', 'drop index if exists u1;');
  assert.equal(liveClaims(sql, drops).length, 1);
});

test('(a) OLD snapshot without index keys -> nothing graded, everything "unexamined"', () => {
  const r = gradeClaims(claim, [weekSnap()]);
  assert.equal(r.rows.length, 0);
  assert.equal(r.checked, 0);
  assert.equal(r.captured, false);
  assert.equal(r.unexamined.length, 1);
  assert.match(r.unexamined[0].reason, /no index data/);
});

test('(b) snapshot with index data but no matching unique index -> drift row', () => {
  const r = gradeClaims(claim, [weekSnap({
    uniqueConstraints: [{ name: 'week_snapshots_pkey', columns: ['id'] }],
    indexes: [{ name: 'idx_ws_league', unique: false, columns: ['league_id'] }],
  })]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].severity, 'high');
  assert.equal(r.checked, 1);
});

test('(c) matching unique index (any column order) or constraint -> no row', () => {
  const idx = gradeClaims(claim, [weekSnap({ uniqueConstraints: [], indexes: [
    { name: 'u', unique: true, columns: ['symbol', 'week_number', 'user_id', 'league_id'], partial: false }] })]);
  assert.equal(idx.rows.length, 0); assert.equal(idx.checked, 1);
  const con = gradeClaims(claim, [weekSnap({ indexes: [], uniqueConstraints: [
    { name: 'c', columns: ['league_id', 'user_id', 'week_number', 'symbol'] }] })]);
  assert.equal(con.rows.length, 0);
});

test('a partial unique index does not satisfy a plain ON CONFLICT', () => {
  const r = gradeClaims(claim, [weekSnap({ uniqueConstraints: [], indexes: [
    { name: 'u', unique: true, columns: ['league_id', 'user_id', 'week_number', 'symbol'], partial: true }] })]);
  assert.equal(r.rows.length, 1);
});

test('generator on the committed (old) snapshot says "not examined", never clean', () => {
  const root = mkdtempSync(join(tmpdir(), 'arch-idx-'));
  try {
    mkdirSync(join(root, 'scripts'));
    for (const f of ['gen-architecture.mjs', 'arch-call-sites.mjs', 'arch-index-claims.mjs', 'architecture-viewer.html'])
      cpSync(join(REPO, 'scripts', f), join(root, 'scripts', f));
    cpSync(join(REPO, 'supabase'), join(root, 'supabase'), { recursive: true });
    cpSync(join(REPO, 'apps'), join(root, 'apps'), { recursive: true, filter: (s) => !s.includes('node_modules') });
    mkdirSync(join(root, 'docs/architecture'), { recursive: true });
    const snap = JSON.parse(readFileSync(join(REPO, 'docs/architecture/db-snapshot.json'), 'utf8'));
    for (const t of snap.tables) { delete t.indexes; delete t.uniqueConstraints; }
    writeFileSync(join(root, 'docs/architecture/db-snapshot.json'), JSON.stringify(snap));
    const b = spawnSync(process.execPath, [join(root, 'scripts/gen-architecture.mjs')], { cwd: root, encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const doc = JSON.parse(readFileSync(join(root, 'docs/architecture/architecture.json'), 'utf8'));
    assert.equal(doc.indexCoverage.captured, false);
    assert.equal(doc.indexCoverage.checked, 0);
    assert.ok(doc.indexCoverage.unexamined > 0);
    assert.ok(doc.unverified.some((u) => u.scope === 'dbSnapshot.indexes' && /not examined/i.test(u.reason)));
    assert.ok(!doc.drift.some((d) => d.field === 'unique_index'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
